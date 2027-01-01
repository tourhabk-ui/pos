/**
 * Правило сборки «общие части — из макета, а не из чужой страницы»
 * (scripts/next-shared-chunks-plugin.js, 30.12). До него статья грузила
 * 447 КБ скриптов: в них была вся главная.
 *
 * Здесь — само правило вызовом. Что оно держится на собранном сайте, судит
 * шаг CI `scripts/check-foreign-chunks.mjs`.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import plugin from '../../scripts/next-shared-chunks-plugin.js';
import nextConfig from '../../next.config.js';

const { pointToLayout, foreignPage, SharedChunksPlugin } = plugin;

const LAYOUT = ['1', 'static/chunks/1-aaaa.js', '9', 'static/chunks/app/layout-bbbb.js'];
const HOME = ['1', 'static/chunks/1-aaaa.js', '5', 'static/chunks/app/page-cccc.js'];
const ARTICLES = ['7', 'static/chunks/app/articles/page-dddd.js'];
const CATALOG = ['8', 'static/chunks/app/catalog/(list)/page-eeee.js'];
const mod = (id: number, chunks: string[]) => ({ id, name: '*', chunks, async: false });
const shared = [
  { name: 'app/layout', ids: new Set(['100', '200']), chunks: LAYOUT },
  { name: 'app/hub/layout', ids: new Set(['300']), chunks: ['6', 'static/chunks/app/hub/layout-ffff.js'] },
];

describe('общие части сайта берутся из макета', () => {
  it('скрипт подвала у статьи указывает на макет, а не на главную; своё и чужое без макета не тронуто', () => {
    const manifest = {
      clientModules: {
        footer: mod(100, HOME),
        own: mod(200, ARTICLES),
        homeOnly: mod(999, HOME),
        hubOnly: mod(300, HOME),
      },
    };
    expect(pointToLayout(manifest, 'app/articles/page', shared)).toBe(1);
    expect(manifest.clientModules.footer.chunks).toEqual(LAYOUT);
    expect(manifest.clientModules.own.chunks).toEqual(ARTICLES);
    expect(manifest.clientModules.homeOnly.chunks).toEqual(HOME);
    // Макет кабинета над статьёй не стоит: его кусков у неё нет.
    expect(manifest.clientModules.hubOnly.chunks).toEqual(HOME);
  });

  it('страница глубже: карточка тура не тянет каталог', () => {
    const manifest = { clientModules: { footer: mod(100, CATALOG) } };
    expect(pointToLayout(manifest, 'app/catalog/tours/[id]/page', shared)).toBe(1);
    expect(manifest.clientModules.footer.chunks).toEqual(LAYOUT);
  });

  it('экран загрузки списка стоит над списком, а не над карточкой рядом', () => {
    const loading = { name: 'app/routes/(list)/loading', ids: new Set(['400']), chunks: ['4', 'static/chunks/app/routes/(list)/loading-9999.js'] };
    const run = (page: string) => {
      const manifest = { clientModules: { skeleton: mod(400, HOME) } };
      pointToLayout(manifest, page, [...shared, loading]);
      return manifest.clientModules.skeleton.chunks;
    };
    expect(run('app/routes/(list)/page')).toEqual(loading.chunks);
    expect(run('app/routes/[id]/page')).toEqual(HOME);
  });

  it('у главной и у страницы с [id] свои куски чужими не считаются', () => {
    expect(foreignPage(HOME, 'app/page')).toBeNull();
    expect(foreignPage(['3', 'static/chunks/app/places/%5Bid%5D/page-1111.js'], 'app/places/[id]/page')).toBeNull();
    expect(foreignPage(HOME, 'app/articles/page')).toBe('app/page');
  });

  it('правило стоит в сборке сайта — в браузерной части и не в режиме разработки', () => {
    const run = (isServer: boolean, dev: boolean) => {
      const config = { resolve: {}, module: { rules: [] as unknown[] }, plugins: [] as unknown[], externals: [] };
      (nextConfig as unknown as { webpack: (c: unknown, o: unknown) => unknown }).webpack(config, { isServer, dev });
      return config.plugins.some((p) => (p as object).constructor.name === SharedChunksPlugin.name);
    };
    expect(run(false, false)).toBe(true);
    expect(run(true, false)).toBe(false);
    expect(run(false, true)).toBe(false);
  });
});

describe('проверка собранного сайта (шаг CI)', () => {
  /** Подложенная сборка: макет с модулем 100 и одна страница, чей список называет `chunks`. */
  function check(manifest: string | null, layoutFiles = ['static/chunks/app/layout-bbbb.js']) {
    const dir = mkdtempSync(join(tmpdir(), 'foreign-chunks-'));
    mkdirSync(join(dir, 'static/chunks/app'), { recursive: true });
    mkdirSync(join(dir, 'server/app/articles'), { recursive: true });
    writeFileSync(join(dir, 'app-build-manifest.json'), JSON.stringify({ pages: { '/layout': layoutFiles } }));
    writeFileSync(join(dir, 'static/chunks/app/layout-bbbb.js'), '(self.webpackChunk_N_E=self.webpackChunk_N_E||[]).push([[9],{100:(e,t,n)=>{t.x=1},200:function(e){}}]);');
    if (manifest !== null) writeFileSync(join(dir, 'server/app/articles/page_client-reference-manifest.js'), manifest);
    const r = spawnSync('node', ['scripts/check-foreign-chunks.mjs', dir], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout };
  }
  const list = (chunks: string[], own = ARTICLES) => 'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["/articles/page"]='
    + JSON.stringify({ clientModules: { 'components/layout/FooterGroupsSync.tsx': mod(100, chunks), 'app/articles/_Own.tsx': mod(700, own) } });

  it('общая часть из макета — зелёный; из главной — красный с именем страницы', () => {
    expect(check(list(LAYOUT)).code).toBe(0);
    const bad = check(list(HOME));
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('app/articles/page: components/layout/FooterGroupsSync.tsx тянет app/page');
  });

  it('нечего или нечем проверять — «не смог проверить», а не зелёный', () => {
    for (const r of [check(null), check('формат сменился'), check(list(LAYOUT), []), check(list(LAYOUT, LAYOUT))]) {
      expect(r.code).toBe(1);
      expect(r.out).toContain('НЕ СМОГ ПРОВЕРИТЬ');
    }
  });

  it('шаг стоит в CI после сборки', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    expect(ci.indexOf('run: node scripts/check-foreign-chunks.mjs .next')).toBeGreaterThan(ci.indexOf('npm run build'));
  });
});
