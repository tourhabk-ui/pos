/**
 * /routes: адреса в JSON-LD ItemList — ЧПУ карточки, а не UUID (GSC 01.12).
 * По UUID карточка отвечает 308, а Google по ссылкам из разметки находил
 * UUID-копии и выбирал их главными вместо ЧПУ из sitemap
 * (/places/kurilskoe-ozero → /places/630819da-…, «Duplicate, Google chose
 * different canonical than user»). Нет ЧПУ — адрес по id, как было.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Suspense, type ReactElement } from 'react';

const queryMock = vi.fn();
vi.mock('@/lib/routes/catalog-query', () => ({
  queryCatalogForPage: (...args: unknown[]) => queryMock(...args),
}));
vi.mock('@/lib/search/tour-query-match', () => ({
  findToursForQueryCounted: vi.fn(async () => ({ tours: [], total: 0 })),
}));
vi.mock('@/lib/parks/list', () => ({ listActiveParks: vi.fn(async () => []) }));
vi.mock('@/lib/routes/live-categories', () => ({ listLiveCategories: vi.fn(async () => []) }));

import RoutesPage from '@/app/routes/(list)/page';

const UUID_RE = /\/(?:places|routes)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** Список внутри <Suspense> уходит в конец ответа: до него человек видит подвал (30.12, CLS 1–3 на /places, та же обёртка была на /routes). */
function insideSuspense(node: unknown, prop: string, inside = false): boolean | null {
  if (!node || typeof node !== 'object') return null;
  const el = node as ReactElement & { props?: Record<string, unknown> };
  if (el.props && prop in el.props) return inside;
  const children = el.props?.children;
  for (const c of Array.isArray(children) ? children : [children]) {
    const found = insideSuspense(c, prop, inside || el.type === Suspense);
    if (found !== null) return found;
  }
  return null;
}

function collectHtml(node: unknown, out: string[]): void {
  if (!node || typeof node !== 'object') return;
  const el = node as ReactElement & { props?: Record<string, unknown> };
  const html = el.props?.dangerouslySetInnerHTML as { __html?: string } | undefined;
  if (html?.__html) out.push(html.__html);
  const children = el.props?.children;
  const arr = Array.isArray(children) ? children : [children];
  for (const c of arr) collectHtml(c, out);
}

async function itemListUrls(sp: Record<string, string>): Promise<string[]> {
  const tree = await RoutesPage({ searchParams: Promise.resolve(sp) });
  const htmls: string[] = [];
  collectHtml(tree, htmls);
  const ld = htmls.map((h) => JSON.parse(h)).find((j) => j['@type'] === 'ItemList');
  expect(ld).toBeTruthy();
  // Путь без домена: домен берётся из NEXT_PUBLIC_SITE_URL окружения.
  return (ld.itemListElement as { url: string }[]).map((e) => new URL(e.url).pathname);
}

const PLACE_UUID = '630819da-48d1-4bb8-99c9-3b190d6ae26c';
const ROUTE_UUID = 'af034b69-fbd2-4ed2-bb6e-2b805f26835d';
const NO_SLUG_UUID = '4665abb2-7b6f-44eb-91f6-589b1603215c';

describe('/routes JSON-LD ItemList — адреса по ЧПУ', () => {
  beforeEach(() => queryMock.mockReset());

  it('список маршрутов — в самой странице, а не за границей ожидания', async () => {
    queryMock.mockResolvedValue({ items: [], meta: { total: 0, pages: 1 } });
    expect(insideSuspense(await RoutesPage({ searchParams: Promise.resolve({}) }), 'initialItems')).toBe(false);
  });

  it('маршрут и место с ЧПУ — без UUID в адресе; без ЧПУ — по id', async () => {
    queryMock.mockResolvedValue({
      items: [
        { id: ROUTE_UUID, urlSlug: 'visitkamchatka-kuril-lake', kind: 'route', title: 'Курильское озеро' },
        { id: NO_SLUG_UUID, urlSlug: null, kind: 'route', title: 'Ручей Черемшанка' },
      ],
      meta: { total: 2, pages: 1 },
    });
    const urls = await itemListUrls({});
    expect(urls[0]).toBe('/routes/visitkamchatka-kuril-lake');
    expect(urls[0]).not.toMatch(UUID_RE);
    expect(urls[1]).toBe(`/routes/${NO_SLUG_UUID}`);
  });

  it('?kind=place: место с ЧПУ — /places/{slug}, не UUID', async () => {
    queryMock.mockResolvedValue({
      items: [{ id: PLACE_UUID, urlSlug: 'kurilskoe-ozero', kind: 'place', title: 'Курильское озеро' }],
      meta: { total: 1, pages: 1 },
    });
    const urls = await itemListUrls({ kind: 'place' });
    expect(urls).toEqual(['/places/kurilskoe-ozero']);
    expect(urls.some((u) => UUID_RE.test(u))).toBe(false);
  });
});
