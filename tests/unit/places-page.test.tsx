/**
 * Раздел «Места» (/places) на едином движке фасетов (Фаза 2A):
 * SSR-страница загружает компактный список всех мест (kind=place),
 * передаёт начальное состояние фасетов клиенту, строит JSON-LD ссылки
 * на /places/[id] и закрывает любые query-параметры (кроме ?page=N) через
 * catalogQueryRobotsMeta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Suspense, type ReactElement } from 'react';

const queryMock = vi.fn();
vi.mock('@/lib/routes/catalog-query', () => ({
  queryCatalogForPage: (...args: unknown[]) => queryMock(...args),
}));

import PlacesPage, { generateMetadata } from '@/app/places/page';

function findByProp(node: unknown, prop: string): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  const el = node as ReactElement & { props?: Record<string, unknown> };
  if (el.props && prop in el.props) return el.props;
  const children = el.props?.children;
  const arr = Array.isArray(children) ? children : [children];
  for (const c of arr) {
    const found = findByProp(c, prop);
    if (found) return found;
  }
  return null;
}

/** Список внутри <Suspense> уходит в конец ответа: до него человек видит подвал (30.12, CLS 1–3 на /places). */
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

describe('/places SSR page', () => {
  beforeEach(() => queryMock.mockReset());

  it('запрашивает каталог с kind=place и передаёт клиенту allPlaces и JSON-LD на /places/', async () => {
    queryMock.mockResolvedValue({
      items: [{ id: 'p1', title: 'Вулкан Горелый', kind: 'place', category: 'vulkani', description: '', lat: 52.5, lng: 158.0 }],
      meta: { total: 1, pages: 1, withToursCount: 0 },
    });

    const tree = await PlacesPage({ searchParams: Promise.resolve({}) });

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls[0][0]).toMatchObject({ kind: 'place', page: 1 });

    const clientProps = findByProp(tree, 'allPlaces');
    expect(clientProps?.allPlaces).toHaveLength(1);
    expect(clientProps?.initialError).toBe(false);

    const htmls: string[] = [];
    collectHtml(tree, htmls);
    const jsonld = htmls.join(' ');
    expect(jsonld).toContain('/places/p1');
    expect(jsonld).not.toContain('/routes/p1');
  });

  it('список мест — в самой странице, а не за границей ожидания', async () => {
    queryMock.mockResolvedValue({ items: [], meta: { total: 0, pages: 1, withToursCount: 0 } });
    expect(insideSuspense(await PlacesPage({ searchParams: Promise.resolve({}) }), 'allPlaces')).toBe(false);
  });

  it('пустой каталог: клиент получает пустой список без ошибки', async () => {
    queryMock.mockResolvedValue({ items: [], meta: { total: 0, pages: 1, withToursCount: 0 } });

    const tree = await PlacesPage({ searchParams: Promise.resolve({}) });
    const clientProps = findByProp(tree, 'allPlaces');
    expect(clientProps?.initialError).toBe(false);
    expect(clientProps?.allPlaces).toEqual([]);

    const htmls: string[] = [];
    collectHtml(tree, htmls);
    expect(htmls.join(' ')).not.toContain('ItemList');
  });

  it('парсит location_type и zone в initialState клиента', async () => {
    queryMock.mockResolvedValue({
      items: [
        { id: 'p1', title: 'Вулкан Авачинский', kind: 'place', category: 'vulkani', locationType: 'volcano', zone: 'avachinsky', description: '', lat: 53.2, lng: 158.8 },
      ],
      meta: { total: 1, pages: 1, withToursCount: 0 },
    });

    const tree = await PlacesPage({
      searchParams: Promise.resolve({ location_type: 'volcano', zone: 'avachinsky', page: '2' }),
    });
    const clientProps = findByProp(tree, 'initialState');
    expect((clientProps?.initialState as { multi?: Record<string, string[]> })?.multi).toEqual({
      zone: ['avachinsky'],
      location_type: ['volcano'],
    });
  });

  it('generateMetadata: noindex,follow и canonical /places для любого query кроме одиночного ?page=N', async () => {
    const bare = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(bare.robots).toBeUndefined();
    expect(bare.alternates?.canonical).toBe('https://vedarai.ru/places');

    const paged = await generateMetadata({ searchParams: Promise.resolve({ page: '2' }) });
    expect(paged.robots).toBeUndefined();
    expect(paged.alternates?.canonical).toBe('https://vedarai.ru/places?page=2');

    const filtered = await generateMetadata({ searchParams: Promise.resolve({ zone: 'avachinsky' }) });
    expect(filtered.robots).toEqual({ index: false, follow: true });
    expect(filtered.alternates?.canonical).toBe('https://vedarai.ru/places');

    const utm = await generateMetadata({ searchParams: Promise.resolve({ utm_source: 'vk' }) });
    expect(utm.robots).toEqual({ index: false, follow: true });
    expect(utm.alternates?.canonical).toBe('https://vedarai.ru/places');
  });
});
