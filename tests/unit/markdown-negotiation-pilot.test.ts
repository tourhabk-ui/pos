/**
 * Пилот Accept: text/markdown для четырёх страниц Ведара (26.12.2026).
 * Парсер Accept, Vary и middleware: прямой Markdown-ответ (хотфикс 500 после
 * #4673 — без rewrite на внутренний route handler) и 404 бывшего внутреннего пути.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { NextRequest } from 'next/server';
import {
  MARKDOWN_PILOT_PATHS,
  appendVaryAccept,
  wantsMarkdown,
} from '@/lib/seo/markdown-negotiation';
import { buildPilotMarkdown } from '@/lib/seo/markdown-pages';
import { MARKDOWN_PILOT_BODIES, pilotMarkdownBody } from '@/lib/seo/markdown-pilot-bodies';
import { middleware, config as middlewareConfig } from '@/middleware';

const BROWSER_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';

function h(init: Record<string, string> = {}) {
  return new Headers(init);
}

describe('wantsMarkdown: таблица Accept', () => {
  const yes: Array<[string, string, Record<string, string>]> = [
    ['явный text/markdown', 'GET', { accept: 'text/markdown' }],
    ['markdown с charset', 'GET', { accept: 'text/markdown; charset=utf-8' }],
    ['markdown выше html', 'GET', { accept: 'text/markdown;q=0.9, text/html;q=0.8' }],
    ['markdown выше html браузерного вида', 'GET', { accept: 'text/markdown, text/html;q=0.5' }],
    ['markdown выше xhtml', 'GET', { accept: 'text/markdown, application/xhtml+xml;q=0.2' }],
    ['регистр не важен', 'GET', { accept: 'Text/Markdown' }],
    ['HEAD с markdown', 'HEAD', { accept: 'text/markdown' }],
  ];
  it.each(yes)('Markdown: %s', (_n, method, headers) => {
    expect(wantsMarkdown({ method, headers: h(headers) })).toBe(true);
  });

  const no: Array<[string, string, Record<string, string>]> = [
    ['равные q', 'GET', { accept: 'text/markdown;q=0.8, text/html;q=0.8' }],
    ['равные q без параметров', 'GET', { accept: 'text/markdown, text/html' }],
    ['markdown с меньшим q', 'GET', { accept: 'text/markdown;q=0.5, text/html' }],
    ['markdown q=0', 'GET', { accept: 'text/markdown;q=0' }],
    ['браузер', 'GET', { accept: BROWSER_ACCEPT }],
    ['text/html', 'GET', { accept: 'text/html' }],
    ['*/*', 'GET', { accept: '*/*' }],
    ['text/*', 'GET', { accept: 'text/*' }],
    ['markdown наравне с */*', 'GET', { accept: 'text/markdown, */*' }],
    ['markdown наравне с text/*', 'GET', { accept: 'text/markdown, text/*' }],
    ['пустой Accept', 'GET', { accept: '' }],
    ['Accept отсутствует', 'GET', {}],
    ['POST', 'POST', { accept: 'text/markdown' }],
    ['PUT', 'PUT', { accept: 'text/markdown' }],
    ['rsc', 'GET', { accept: 'text/markdown', rsc: '1' }],
    ['next-router-state-tree', 'GET', { accept: 'text/markdown', 'next-router-state-tree': '%5B%5D' }],
    ['next-router-prefetch', 'GET', { accept: 'text/markdown', 'next-router-prefetch': '1' }],
    ['next-router-segment-prefetch', 'GET', { accept: 'text/markdown', 'next-router-segment-prefetch': '/_tree' }],
    ['next-url', 'GET', { accept: 'text/markdown', 'next-url': '/fish' }],
    ['text/x-component', 'GET', { accept: 'text/markdown, text/x-component' }],
    ['только text/x-component', 'GET', { accept: 'text/x-component' }],
  ];
  it.each(no)('HTML: %s', (_n, method, headers) => {
    expect(wantsMarkdown({ method, headers: h(headers) })).toBe(false);
  });
});

describe('appendVaryAccept', () => {
  it('пустой Vary → Accept', () => {
    expect(appendVaryAccept(null)).toBe('Accept');
    expect(appendVaryAccept('')).toBe('Accept');
  });

  it('сохраняет ключи RSC и Accept-Encoding', () => {
    const existing = 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding';
    expect(appendVaryAccept(existing)).toBe(`${existing}, Accept`);
  });

  it('не дублирует Accept без учёта регистра', () => {
    expect(appendVaryAccept('rsc, accept')).toBe('rsc, accept');
    expect(appendVaryAccept('ACCEPT, Accept-Encoding')).toBe('ACCEPT, Accept-Encoding');
    expect(appendVaryAccept('Accept')).toBe('Accept');
  });

  it('Accept-Encoding не считается Accept', () => {
    expect(appendVaryAccept('Accept-Encoding')).toBe('Accept-Encoding, Accept');
  });
});

function req(path: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`https://vedarai.ru${path}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
  });
}

function rewriteTarget(res: Response): string | null {
  return res.headers.get('x-middleware-rewrite');
}

describe('middleware: пилот markdown', () => {
  it('matcher содержит ровно четыре пилотных пути и /api/:path*', () => {
    const m = middlewareConfig.matcher as string[];
    for (const p of MARKDOWN_PILOT_PATHS) expect(m).toContain(p);
    expect(m).toContain('/api/:path*');
    expect(m.filter((x) => x.startsWith('/fish'))).toEqual(['/fish', '/fish/forel']);
  });

  it.each([...MARKDOWN_PILOT_PATHS])('HTML-запрос на %s не переписывается и получает Vary с Accept', async (path) => {
    const res = await middleware(req(path, { headers: { accept: BROWSER_ACCEPT } }));
    expect(rewriteTarget(res)).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
    const vary = res.headers.get('vary') ?? '';
    expect(vary.split(',').map((s) => s.trim().toLowerCase())).toContain('accept');
  });

  it.each([...MARKDOWN_PILOT_PATHS])('запрос Markdown на %s отдаёт Markdown прямо из middleware, без rewrite', async (path) => {
    const res = await middleware(req(path, { headers: { accept: 'text/markdown' } }));
    expect(res.status).toBe(200);
    expect(rewriteTarget(res)).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBeNull();
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const vary = (res.headers.get('vary') ?? '').split(',').map((s) => s.trim().toLowerCase());
    for (const key of ['rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-router-segment-prefetch', 'accept-encoding', 'accept']) {
      expect(vary.filter((v) => v === key)).toHaveLength(1);
    }
    expect(res.headers.get('link')).toBe(`<https://vedarai.ru${path}>; rel="canonical"`);
    expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate, proxy-revalidate');
    expect(res.headers.get('surrogate-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    const body = await res.text();
    expect(body.length).toBeGreaterThan(500);
    expect(body.startsWith('# ')).toBe(true);
    expect(body).toContain(`Каноническая страница: https://vedarai.ru${path}`);
    expect(body).not.toMatch(/\{\{/);
    expect(body).not.toMatch(/\]\(\//);
    expect(body).toBe(buildPilotMarkdown(path));
  });

  it('за прокси с X-Forwarded-Proto: https Markdown тоже отдаётся напрямую, без rewrite', async () => {
    for (const path of MARKDOWN_PILOT_PATHS) {
      const res = await middleware(
        new NextRequest(`https://localhost:3001${path}`, {
          headers: { accept: 'text/markdown', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'vedarai.ru', host: 'localhost:3001' },
        }),
      );
      expect(res.status).toBe(200);
      expect(rewriteTarget(res)).toBeNull();
      expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    }
  });

  it('HEAD с Markdown отдаёт те же заголовки без тела', async () => {
    const res = await middleware(req('/fish/forel', { method: 'HEAD', headers: { accept: 'text/markdown' } }));
    expect(res.status).toBe(200);
    expect(rewriteTarget(res)).toBeNull();
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('бывший служебный заголовок от клиента на HTML-запросе не превращает его в Markdown', async () => {
    const res = await middleware(req('/fish', { headers: { accept: BROWSER_ACCEPT, 'x-vedar-internal-md': '1' } }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('content-type') ?? '').not.toContain('text/markdown');
  });

  it('RSC-запрос на пилотную страницу получает обычный HTML', async () => {
    const res = await middleware(req('/fish', { headers: { accept: 'text/markdown', rsc: '1' } }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('content-type') ?? '').not.toContain('text/markdown');
  });

  it('POST на пилотную страницу получает обычный HTML', async () => {
    const res = await middleware(req('/fish', { method: 'POST', headers: { accept: 'text/markdown' } }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('content-type') ?? '').not.toContain('text/markdown');
  });

  const direct: Array<[string, Record<string, string>]> = [
    ['/api/internal/markdown?path=/fish', {}],
    ['/api/internal/markdown?path=/fish', { 'x-vedar-internal-md': '1', accept: 'text/markdown' }],
    ['/api/internal/markdown', { 'x-vedar-internal-md': '1' }],
    ['/api/internal/markdown/', { 'x-vedar-internal-md': '1' }],
    ['/api/internal/markdown/fish', { 'x-vedar-internal-md': '1' }],
  ];
  it.each(direct)('прямой запрос %s → 404', async (path, headers) => {
    const res = await middleware(req(path, { headers }));
    expect(res.status).toBe(404);
    expect(rewriteTarget(res)).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBeNull();
  });

  it('прямой HEAD на внутренний путь → 404', async () => {
    const res = await middleware(req('/api/internal/markdown?path=/fish', { method: 'HEAD', headers: { 'x-vedar-internal-md': '1' } }));
    expect(res.status).toBe(404);
  });
});

describe('содержимое Markdown пилотных страниц', () => {
  it('в Markdown Авачинского нет живой цены и метки {{tour_price}}', () => {
    const md = buildPilotMarkdown('/voshozhdenie-na-avachinskij-vulkan') ?? '';
    expect(md).toContain('# Восхождение на Авачинский вулкан');
    expect(md).toContain('## Частые вопросы');
    expect(md).not.toContain('{{');
    expect(md).toContain('указана на странице https://vedarai.ru/voshozhdenie-na-avachinskij-vulkan:');
    expect(md).not.toContain('стоит см.');
  });

  it('путь вне пилота не собирается', () => {
    for (const p of ['/fish/chavycha', '/catalog', '', '/fish/']) {
      expect(buildPilotMarkdown(p)).toBeNull();
    }
  });
});

describe('копия Markdown для Edge middleware', () => {
  it('содержит ровно четыре пилотных пути', () => {
    expect(Object.keys(MARKDOWN_PILOT_BODIES).sort()).toEqual([...MARKDOWN_PILOT_PATHS].sort());
  });

  it.each([...MARKDOWN_PILOT_PATHS])('%s: копия побайтно совпадает с buildPilotMarkdown', (path) => {
    expect(pilotMarkdownBody(path)).toBe(buildPilotMarkdown(path));
  });

  it('путь вне пилота → null', () => {
    for (const p of ['/fish/chavycha', '/catalog', '', '/fish/', 'toString']) {
      expect(pilotMarkdownBody(p)).toBeNull();
    }
  });

  it('middleware не импортирует markdown-pages и тексты посадочных', () => {
    const src = readFileSync(join(process.cwd(), 'middleware.ts'), 'utf8');
    expect(src).not.toMatch(/markdown-pages/);
    expect(src).not.toMatch(/lib\/landings/);
  });
});
