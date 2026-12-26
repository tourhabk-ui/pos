/**
 * Почему страниц нет в поиске Яндекса: загруженные минус те, что в поиске.
 * Судится вызовом переписи с подставной сетью и строками сводки.
 */
import { describe, expect, it } from 'vitest';
import { webmasterCensus, type Fetcher } from '@/lib/seo/webmaster-census';
import { censusDigest, censusOutcome } from '@/lib/seo/webmaster-census-report';
import { notInSearch, notInSearchDigest, publicPath, sectionOf, type PageLoader } from '@/lib/seo/webmaster-excluded';

const SITE = 'https://vedarai.ru';
const KEY = 'aB3dE5fG7hJ9kL1mN3pQ5';
const UUID = '3f2b8c1e-9a4d-4c7b-8e21-5d6f7a8b9c0d';

const found = Array.from({ length: 150 }, (_, i) => `/fish/found-${i}`);
const loaded = [
  ...found.map((p) => ({ url: SITE + p, http_code: 200 })),
  { url: `${SITE}/old`, http_code: 404 },
  { url: `${SITE}/moved`, http_code: 301 },
  { url: `${SITE}/catalog?activity_type=bears`, http_code: 200 },
  { url: `${SITE}/catalog?activity_type=heli`, http_code: 200 },
  { url: `${SITE}/places/${UUID}`, http_code: 200 },
  { url: `${SITE}/places/gorely`, http_code: 200 },
  { url: `${SITE}/requests/${KEY}`, http_code: 200 },
  { url: `${SITE}/confirm?token=${KEY}`, http_code: 200 },
  { url: `${SITE}/booking-success/1234`, http_code: 200 },
  { url: `${SITE}/about`, http_code: 200 },
];
const events = [
  { url: `${SITE}/about`, event: 'REMOVED_FROM_SEARCH', event_date: '2026-12-20', excluded_url_status: 'LOW_QUALITY' },
  { url: `${SITE}/about`, event: 'REMOVED_FROM_SEARCH', event_date: '2026-12-01', excluded_url_status: 'DUPLICATE' },
  { url: `${SITE}/fish/found-3`, event: 'REMOVED_FROM_SEARCH', event_date: '2026-12-01', excluded_url_status: 'DUPLICATE' },
  { url: `${SITE}/long-gone`, event: 'REMOVED_FROM_SEARCH', event_date: '2026-11-01', excluded_url_status: 'HTTP_ERROR' },
  { url: `${SITE}/fish/found-1`, event: 'APPEARED_IN_SEARCH', event_date: '2026-12-01' },
];

function api(fail = false): Fetcher {
  return async (url) => {
    const u = new URL(url);
    const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
    const list = (all: unknown[]) => {
      const from = Number(u.searchParams.get('offset') ?? 0);
      const limit = Number(u.searchParams.get('limit'));
      return limit > 100 ? json(400, { error_code: 'LIMIT' }) : json(200, { count: all.length, samples: all.slice(from, from + limit) });
    };
    if (u.pathname.endsWith('/user')) return json(200, { user_id: 7 });
    if (u.pathname.endsWith('/hosts')) return json(200, { hosts: [{ host_id: 'https:vedarai.ru:443', ascii_host_url: `${SITE}/`, verified: true }] });
    if (u.pathname.endsWith('/indexing/samples')) return fail ? json(500, { error_code: 'X' }) : list(loaded);
    if (u.pathname.endsWith('/in-search/samples')) return list(found.map((p) => ({ url: SITE + p })));
    if (u.pathname.endsWith('/events/samples')) return list(events);
    return json(200, { count: 0, queries: [] });
  };
}

async function run(fail = false) {
  const opened: string[] = [];
  const loadPage: PageLoader = async (url) => {
    opened.push(url);
    const robots = url.includes('activity_type') ? '<meta name="robots" content="noindex, follow">' : '';
    const canonical = url.includes(UUID) ? `<link rel="canonical" href="${SITE}/places/gorely">` : '';
    return { status: 200, headers: { get: () => null }, text: async () => `<html><head>${robots}${canonical}</head></html>` };
  };
  const r = await webmasterCensus({ env: { YANDEX_WEBMASTER_TOKEN: 't' }, fetcher: api(fail), today: '2026-12-26', days: 90, topQueries: 10, loadPage });
  return { r, opened, text: censusDigest(r, { topQueries: 10, examples: 5 }).join('\n') };
}

describe('почему страниц нет в поиске', () => {
  it('читает списки целиком и считает только загруженные, которых в поиске нет', async () => {
    const { r } = await run();
    if (!r.not_in_search?.ok) throw new Error('раздел не прочитался');
    const d = r.not_in_search.data;
    expect(d.loaded).toEqual({ total: 160, read: 160 });
    expect(d.in_search).toEqual({ total: 150, read: 150 });
    expect(d.pages).toBe(10);
    expect(d.removed_not_loaded).toBe(1);
    expect(Object.fromEntries(d.by_reason.map((x) => [String(x.reason), x.count])))
      .toEqual({ null: 7, 'ответ роботу 404': 1, 'ответ роботу 301': 1, LOW_QUALITY: 1 });
  });

  it('где причина не названа — говорит, что стоит на самой странице', async () => {
    const { text } = await run();
    expect(text).toContain('| Яндекс не назвал | 7 |');
    expect(text).toContain('- /catalog?activity_type: открыто 2 — запрет индексации (noindex) — 2');
    expect(text).toMatch(/- \/places\/\*: открыто 2 — .*каноническая ссылка на другую страницу — 1/);
  });

  it('адреса с ключами не открывает и в журнал не печатает', async () => {
    const { opened, text } = await run();
    expect(opened.some((u) => u.includes(KEY) || u.includes('1234'))).toBe(false);
    expect(text).not.toContain('1234');
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(UUID);
    expect(text).toContain('- /requests/*: не открывались — в адресе может быть ключ');
  });

  it('страницы ?page=N открываются; неполный список загруженных назван неполным', async () => {
    const opened: string[] = [];
    const get = async (path: string) => {
      if (path.includes('/indexing/')) return { count: 5, samples: [{ url: `${SITE}/routes?page=2`, http_code: 200 }, { url: `${SITE}/request?id=77`, http_code: 200 }] };
      if (path.includes('/events/')) return { count: 1, samples: [{ url: `${SITE}/gone`, event: 'REMOVED_FROM_SEARCH' }] };
      return { count: 0, samples: [] };
    };
    const d = await notInSearch(get, '/h', async (url) => { opened.push(url); return { status: 200, headers: { get: () => null }, text: async () => '<html></html>' }; });
    expect(opened).toEqual([`${SITE}/routes?page=2`]);
    const text = notInSearchDigest(d).join('\n');
    expect(text).toContain('прочитано 2 из 5');
    expect(text).toContain('список прочитан не весь');
  });

  it('список загруженных не прочитался — сказано словами, прогон жёлтый', async () => {
    const { r, text } = await run(true);
    expect(text).toContain('### Почему страниц нет в поиске\n**Не прочиталось** — HTTP 500');
    expect(censusOutcome(r).level).toBe('warning');
  });

  it('адрес для журнала: слова видны, значения параметров, номера и ключи — нет', () => {
    expect(publicPath(`${SITE}/places/ozero-derzhavina`)).toBe('/places/ozero-derzhavina');
    expect(publicPath(`${SITE}/tours/${UUID}?utm=${KEY}`)).toBe('/tours/{…}?utm');
    expect(publicPath(`${SITE}/booking-success/1234`)).toBe('/booking-success/{…}');
    expect(publicPath(`${SITE}/confirm?token=${KEY}`)).toBe('/confirm?token');
    expect(sectionOf(`${SITE}/`)).toBe('/');
    expect(sectionOf(`${SITE}/catalog/tours/x`)).toBe('/catalog/tours/*');
  });
});
