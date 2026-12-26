/**
 * Страницы 404, дубли и редиректы: что отвечают сейчас и откуда на них ведёт
 * сайт. Судится вызовом с подставным сайтом и строками сводки.
 */
import { describe, expect, it } from 'vitest';
import { cardPath, notInSearch, notInSearchDigest, type PageLoader } from '@/lib/seo/webmaster-excluded';

const SITE = 'https://vedarai.ru';
const KEY = 'aB3dE5fG7hJ9kL1mN3pQ5';
const a = (href: string) => `<a class="x" href="${href}">x</a>`;

type Page = { status?: number; location?: string; cache?: string; html?: string };
function site(pages: Record<string, Page>, broken: string[] = []): PageLoader {
  return async (url) => {
    const path = url.replace(SITE, '');
    if (broken.includes(path)) throw new Error('timeout');
    const p = pages[path] ?? { status: 404 };
    return { status: p.status ?? 200, headers: { get: (n) => (n === 'location' ? p.location ?? null : n === 'cache-control' ? p.cache ?? null : null) }, text: async () => p.html ?? '' };
  };
}

const SITEMAP = ['/', '/catalog', '/places/gorely', '/places/gone-listed'];
const pages: Record<string, Page> = {
  '/sitemap.xml': { html: SITEMAP.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('') },
  '/': { html: a('/catalog/tours/gone') + a('/places/42?utm=1') },
  '/catalog': { html: a(`${SITE}/catalog/tours/gone/#photos`) },
  '/places/gorely': { html: `<link rel="canonical" href="${SITE}/places/gorely">${a('/places/gorely')}` },
  '/places/42': { status: 308, location: '/places/gorely' },
  '/places/twin': { html: `<link rel="canonical" href="${SITE}/places/gorely">` },
};

const loaded = [
  { url: `${SITE}/catalog/tours/gone`, http_code: 404 },
  { url: `${SITE}/places/42`, http_code: 308 },
  { url: `${SITE}/places/twin`, http_code: 200 },
  { url: `${SITE}/places/weak`, http_code: 200 },
  { url: `${SITE}/requests/${KEY}`, http_code: 404 },
  { url: `${SITE}/catalog?open_filters=1`, http_code: 404 },
];
const events = [
  { url: `${SITE}/places/twin`, event: 'REMOVED_FROM_SEARCH', excluded_url_status: 'DUPLICATE' },
  { url: `${SITE}/places/weak`, event: 'REMOVED_FROM_SEARCH', excluded_url_status: 'LOW_QUALITY' },
];
const get = async (path: string) => {
  const list = path.includes('/indexing/') ? loaded : path.includes('/events/') ? events : [];
  return { count: list.length, samples: list };
};

async function run(load: PageLoader, findLinks: string | undefined = `${SITE}/`) {
  const d = await notInSearch(get, '/h', load, { findLinks });
  return { d, text: notInSearchDigest(d).join('\n') };
}

describe('страницы 404, дубли и редиректы', () => {
  it('у каждой — причина, сегодняшний ответ, карта сайта и страницы со ссылкой', async () => {
    const { text } = await run(site(pages, []));
    expect(text).toContain('| /catalog/tours/gone | ответ роботу 404 | 404 | нет | 2: /, /catalog |');
    // Ссылка на /places/42 стоит с меткой ?utm — это та же страница.
    expect(text).toContain('| /places/42 | ответ роботу 308 | 308 → /places/gorely | нет | 1: / |');
    expect(text).toMatch(/\| \/places\/twin \| DUPLICATE \| 200, каноническая \/places\/gorely \| нет \|/);
    expect(text).toContain('открылись не страницей (1): /places/gone-listed — 404');
    expect(text).toContain('(LOW_QUALITY): /places/weak.');
  });

  it('«ссылок нет» — только когда обойдена вся карта сайта', async () => {
    const whole = { ...pages, '/places/gone-listed': { html: '' } };
    expect((await run(site(whole))).text).toMatch(/\/places\/twin .* \| нет \| нет \|/);
    expect((await run(site(whole, ['/catalog']))).text).toMatch(/\/places\/twin .* \| нет \| не найдено, обойдено не всё \|/);
    const partial = { ...whole, '/sitemap.xml': { ...pages['/sitemap.xml'], cache: 'no-store' } };
    const cut = (await run(site(partial))).text;
    expect(cut).toContain('Карта сайта пришла неполной');
    expect(cut).toMatch(/\/places\/twin .* \| не найдено, обойдено не всё \|/);
  });

  it('карта сайта не прочиталась — так и сказано, а не «нет»', async () => {
    const { d, text } = await run(site(pages, ['/sitemap.xml']));
    expect(d.lost?.crawl).toBeNull();
    expect(text).toContain('Карта сайта не прочиталась');
    expect(text).toMatch(/\/places\/twin .* \| не прочитано \| не искали \|/);
  });

  it('адрес с возможным ключом назван без ключа и не открывается; без просьбы обхода нет', async () => {
    const opened: string[] = [];
    const base = site(pages);
    const load: PageLoader = (url) => { opened.push(url); return base(url); };
    const { text } = await run(load);
    expect(text).not.toContain(KEY);
    expect(text).toContain('| /requests/{…} | ответ роботу 404 | не открывали: в адресе может быть ключ |');
    expect(text).toContain('| /catalog?open_filters | ответ роботу 404 | не открывали: в адресе может быть ключ |');
    expect(opened.some((u) => u.includes(KEY) || u.includes('open_filters'))).toBe(false);
    opened.length = 0;
    const plain = await notInSearch(get, '/h', load);
    expect(plain.lost).toBeUndefined();
    expect(opened).not.toContain(`${SITE}/sitemap.xml`);
  });

  it('адрес карточки виден целиком, значения параметров — нет', () => {
    expect(cardPath(`${SITE}/places/42?token=${KEY}`)).toBe('/places/42?token');
    expect(cardPath(`${SITE}/requests/${KEY}`)).toBe('/requests/{…}');
  });
});
