/**
 * Google Analytics 4 (G-B4F2T667N9) — подключение, согласие и CSP.
 *
 * Сторожа судят то, что делает код: номер один, тег идёт только через
 * шлюз согласия (реестр + ThirdPartyScripts), CSP пропускает ровно нужные
 * хосты Google, `window.gtag` из lead-tracking получает событие.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GA4_CONFIG_OPTIONS,
  GA4_DATA_LAYER,
  GA4_MEASUREMENT_ID,
  GA4_TAG_URL,
  ga4InitScript,
  ga4PageView,
} from '@/lib/analytics/ga4';
import { THIRD_PARTIES, loadDecision } from '@/lib/legal/third-party-registry';
import { trackLeadEvent, LEAD_EVENTS } from '@/lib/analytics/lead-tracking';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) return walk(abs);
    return /\.(ts|tsx)$/.test(name) ? [abs] : [];
  });
}
const SOURCES = ['app', 'lib', 'components'].flatMap((d) => walk(join(ROOT, d)))
  .map((abs) => ({ rel: relative(ROOT, abs), src: readFileSync(abs, 'utf8') }));

describe('номер потока — один', () => {
  it('Measurement ID — G-B4F2T667N9', () => {
    expect(GA4_MEASUREMENT_ID).toBe('G-B4F2T667N9');
    expect(GA4_TAG_URL).toBe('https://www.googletagmanager.com/gtag/js?id=G-B4F2T667N9&l=gaDataLayer');
  });

  it('номер записан только в lib/analytics/ga4.ts', () => {
    const copies = SOURCES
      .filter((f) => f.rel !== 'lib/analytics/ga4.ts' && /G-B4F2T667N9/.test(f.src))
      .map((f) => f.rel);
    expect(copies, 'второй источник Measurement ID').toEqual([]);
  });

  it('gtag("config") зовётся только из ga4InitScript', () => {
    const configs = SOURCES
      .filter((f) => f.rel !== 'lib/analytics/ga4.ts' && /gtag\(\s*['"]config['"]/.test(f.src))
      .map((f) => f.rel);
    expect(configs).toEqual([]);
  });
});

describe('инициализация', () => {
  const script = ga4InitScript();

  it('свой dataLayer — у Метрики остаётся dataLayer', () => {
    expect(GA4_DATA_LAYER).not.toBe('dataLayer');
    expect(script).toContain(`window.${GA4_DATA_LAYER}.push(arguments)`);
    expect(script).not.toMatch(/window\.dataLayer/);
  });

  it('автопросмотр и рекламные сигналы выключены', () => {
    expect(GA4_CONFIG_OPTIONS.send_page_view).toBe(false);
    expect(GA4_CONFIG_OPTIONS.allow_google_signals).toBe(false);
    expect(GA4_CONFIG_OPTIONS.allow_ad_personalization_signals).toBe(false);
    expect(script).toContain('"send_page_view":false');
    expect(script).toContain(`gtag("config","${GA4_MEASUREMENT_ID}"`);
  });

  it('скрипт исполняется: заводит gtag и кладёт js, config и первый page_view в очередь', () => {
    const win: Record<string, unknown> = {};
    const doc = { referrer: 'https://example.org/', title: 'T' };
    const loc = { href: 'https://vedarai.ru/catalog' };
    // В браузере `window.gtag` виден как голый `gtag`; здесь — через with.
    new Function('window', 'document', 'location', `with (window) { ${script} }`)(win, doc, loc);
    expect(typeof win.gtag).toBe('function');
    const queue = (win[GA4_DATA_LAYER] as unknown[][]).map((a) => Array.from(a as ArrayLike<unknown>));
    expect(queue.map((c) => c[0])).toEqual(['js', 'config', 'event']);
    expect(queue[1]).toEqual(['config', GA4_MEASUREMENT_ID, { ...GA4_CONFIG_OPTIONS }]);
    expect(queue[2]).toEqual(['event', 'page_view', {
      page_location: 'https://vedarai.ru/catalog',
      page_referrer: 'https://example.org/',
      page_title: 'T',
    }]);
  });
});

describe('просмотр при переходе внутри приложения', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('нет gtag — нет хита и нет ошибки', () => {
    vi.stubGlobal('window', {});
    expect(() => ga4PageView('https://vedarai.ru/a', null)).not.toThrow();
  });

  it('page_view уходит с адресом, referrer и заголовком', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    vi.stubGlobal('document', { title: 'Каталог' });
    ga4PageView('https://vedarai.ru/catalog', 'https://vedarai.ru/');
    expect(gtag).toHaveBeenCalledWith('event', 'page_view', {
      page_location: 'https://vedarai.ru/catalog',
      page_referrer: 'https://vedarai.ru/',
      page_title: 'Каталог',
    });
  });

  it('событие воронки из lead-tracking доходит до window.gtag', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    trackLeadEvent({ ...LEAD_EVENTS.CLICK_LEAD_BUTTON, route_id: '7' });
    expect(gtag).toHaveBeenCalledWith('event', 'click_lead_button', expect.objectContaining({
      event_category: 'cta',
      route_id: '7',
    }));
  });
});

describe('согласие: GA4 идёт через тот же шлюз, что и Метрика', () => {
  const ga = THIRD_PARTIES.find((t) => t.id === 'GoogleAnalytics');

  it('запись в реестре: аналитика, не реклама, США, host тега', () => {
    expect(ga).toBeDefined();
    expect(ga!.consentCategory).toBe('analytics');
    expect(ga!.isAdvertising).toBe(false);
    expect(ga!.jurisdiction).toBe('US');
    expect(ga!.host).toBe('www.googletagmanager.com');
    expect(ga!.en.title).toBeTruthy();
  });

  it('без согласия не грузится; с согласием на аналитику — грузится', () => {
    expect(loadDecision(ga!, { analytics: false, advertising: false }).load).toBe(false);
    expect(loadDecision(ga!, { analytics: false, advertising: true }).load).toBe(false);
    expect(loadDecision(ga!, { analytics: true, advertising: false }).load).toBe(true);
  });

  it('тег монтируется только из ThirdPartyScripts, под shouldTrackPath', () => {
    const users = SOURCES.filter((f) => /ga4InitScript|GA4_TAG_URL|googletagmanager\.com\/gtag/.test(f.src)).map((f) => f.rel);
    expect(users.sort()).toEqual(['components/legal/ThirdPartyScripts.tsx', 'lib/analytics/ga4.ts']);
    const tps = read('components/legal/ThirdPartyScripts.tsx');
    const branch = tps.slice(tps.indexOf("id === 'GoogleAnalytics'"));
    expect(branch.slice(0, 400)).toMatch(/if \(!shouldTrackPath\(pathname\)\) return null;/);
    expect(branch.slice(0, 900)).toMatch(/strategy="afterInteractive"/);
  });

  it('layout не грузит Google мимо согласия', () => {
    expect(read('app/layout.tsx')).not.toMatch(/googletagmanager|google-analytics|gtag/);
  });
});

describe('CSP пропускает GA4 и ничего лишнего', () => {
  /**
   * Источники директивы по-настоящему, без комментариев: в middleware.ts —
   * из `const <имя>Src = "…"`, в next.config.js — из строк заголовка CSP
   * (`key: 'Content-Security-Policy', value: \`…\``, берётся политика страниц
   * с Метрикой).
   */
  function sources(file: string, name: 'script' | 'connect' | 'frame'): string[] {
    const src = read(file);
    if (file === 'middleware.ts') {
      const m = src.match(new RegExp(`const ${name}Src = "([^"]*)"`));
      return m ? m[1]!.split(/\s+/) : [];
    }
    const values = [...src.matchAll(/key: 'Content-Security-Policy', value: `([^`]+)`/g)]
      .map((m) => m[1]!)
      .filter((v) => v.includes('mc.yandex.ru'));
    expect(values.length, 'политика страниц с Метрикой найдена').toBe(1);
    const d = values[0]!.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}-src `));
    return d ? d.split(/\s+/).slice(1) : [];
  }

  it.each(['middleware.ts', 'next.config.js'])('%s: хосты Google в script-src и connect-src', (f) => {
    expect(sources(f, 'script')).toContain('https://www.googletagmanager.com');
    const connect = sources(f, 'connect');
    for (const host of [
      'https://www.google-analytics.com',
      'https://*.google-analytics.com',
      'https://*.analytics.google.com',
      'https://www.googletagmanager.com',
    ]) {
      expect(connect, `${f}: connect-src без ${host}`).toContain(host);
    }
  });

  it.each(['middleware.ts', 'next.config.js'])('%s: Google не в frame-src и не открыт шире нужного', (f) => {
    expect(sources(f, 'frame').filter((t) => /google/.test(t))).toEqual([]);
    const script = sources(f, 'script').filter((t) => /google/.test(t));
    expect(script).toEqual(['https://www.googletagmanager.com']);
    const connect = sources(f, 'connect').filter((t) => /google/.test(t));
    expect(connect.sort()).toEqual([
      'https://*.analytics.google.com',
      'https://*.google-analytics.com',
      'https://www.google-analytics.com',
      'https://www.googletagmanager.com',
    ]);
  });
});
