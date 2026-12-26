/**
 * Пилот Accept: text/markdown для четырёх страниц Ведара (26.12.2026).
 * Парсер Accept, Vary, middleware (включая защиту внутреннего пути) и route handler.
 */
import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import {
  MARKDOWN_INTERNAL_HEADER,
  MARKDOWN_PILOT_PATHS,
  appendVaryAccept,
  wantsMarkdown,
} from '@/lib/seo/markdown-negotiation';
import { buildPilotMarkdown } from '@/lib/seo/markdown-pages';
import { middleware, config as middlewareConfig } from '@/middleware';
import { GET, HEAD } from '@/app/api/internal/markdown/route';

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

  it.each([...MARKDOWN_PILOT_PATHS])('запрос Markdown на %s переписывается на внутренний путь со служебным заголовком', async (path) => {
    const res = await middleware(req(path, { headers: { accept: 'text/markdown' } }));
    const target = rewriteTarget(res);
    expect(target).toBeTruthy();
    const url = new URL(target!);
    expect(url.pathname).toBe('/api/internal/markdown');
    expect(url.searchParams.get('path')).toBe(path);
    expect(res.headers.get(`x-middleware-request-${MARKDOWN_INTERNAL_HEADER}`)).toBe('1');
  });

  it('клиентский служебный заголовок на HTML-запросе не превращает его в Markdown', async () => {
    const res = await middleware(req('/fish', { headers: { accept: BROWSER_ACCEPT, [MARKDOWN_INTERNAL_HEADER]: '1' } }));
    expect(rewriteTarget(res)).toBeNull();
  });

  it('RSC-запрос на пилотную страницу не переписывается', async () => {
    const res = await middleware(req('/fish', { headers: { accept: 'text/markdown', rsc: '1' } }));
    expect(rewriteTarget(res)).toBeNull();
  });

  it('POST на пилотную страницу не переписывается', async () => {
    const res = await middleware(req('/fish', { method: 'POST', headers: { accept: 'text/markdown' } }));
    expect(rewriteTarget(res)).toBeNull();
  });

  const direct: Array<[string, Record<string, string>]> = [
    ['/api/internal/markdown?path=/fish', {}],
    ['/api/internal/markdown?path=/fish', { [MARKDOWN_INTERNAL_HEADER]: '1', accept: 'text/markdown' }],
    ['/api/internal/markdown', { [MARKDOWN_INTERNAL_HEADER]: '1' }],
    ['/api/internal/markdown/', { [MARKDOWN_INTERNAL_HEADER]: '1' }],
    ['/api/internal/markdown/fish', { [MARKDOWN_INTERNAL_HEADER]: '1' }],
  ];
  it.each(direct)('прямой запрос %s → 404', async (path, headers) => {
    const res = await middleware(req(path, { headers }));
    expect(res.status).toBe(404);
    expect(rewriteTarget(res)).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBeNull();
  });

  it('прямой HEAD на внутренний путь → 404', async () => {
    const res = await middleware(req('/api/internal/markdown?path=/fish', { method: 'HEAD', headers: { [MARKDOWN_INTERNAL_HEADER]: '1' } }));
    expect(res.status).toBe(404);
  });
});

describe('route handler /api/internal/markdown', () => {
  it.each([...MARKDOWN_PILOT_PATHS])('%s отдаёт непустой Markdown с нужными заголовками и без noindex', async (path) => {
    const res = await GET(req(`/api/internal/markdown?path=${encodeURIComponent(path)}`, {
      headers: { [MARKDOWN_INTERNAL_HEADER]: '1' },
    }));
    expect(res.status).toBe(200);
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

  it('без ?path= берёт пилотный путь из адреса запроса (так Next отдаёт внутренний rewrite)', async () => {
    const res = await GET(req('/fish/forel', { headers: { [MARKDOWN_INTERNAL_HEADER]: '1' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('link')).toBe('<https://vedarai.ru/fish/forel>; rel="canonical"');
  });

  it('без ?path= и с адресом вне белого списка → 404', async () => {
    const res = await GET(req('/api/internal/markdown', { headers: { [MARKDOWN_INTERNAL_HEADER]: '1' } }));
    expect(res.status).toBe(404);
  });

  it('HEAD отдаёт те же заголовки без тела', async () => {
    const res = await HEAD(req('/api/internal/markdown?path=/fish/forel', { method: 'HEAD', headers: { [MARKDOWN_INTERNAL_HEADER]: '1' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('без служебного заголовка → 404', async () => {
    const res = await GET(req('/api/internal/markdown?path=/fish'));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('путь вне белого списка → 404', async () => {
    for (const p of ['/fish/chavycha', '/catalog', '', '/fish/']) {
      const res = await GET(req(`/api/internal/markdown?path=${encodeURIComponent(p)}`, { headers: { [MARKDOWN_INTERNAL_HEADER]: '1' } }));
      expect(res.status).toBe(404);
    }
  });

  it('в Markdown Авачинского нет живой цены и метки {{tour_price}}', async () => {
    const md = buildPilotMarkdown('/voshozhdenie-na-avachinskij-vulkan') ?? '';
    expect(md).toContain('# Восхождение на Авачинский вулкан');
    expect(md).toContain('## Частые вопросы');
    expect(md).not.toContain('{{');
    expect(md).toContain('указана на странице https://vedarai.ru/voshozhdenie-na-avachinskij-vulkan:');
    expect(md).not.toContain('стоит см.');
  });
});
