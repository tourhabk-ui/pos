// @vitest-environment jsdom
/**
 * /routes: обстановка у вулканов под списком — из живой сводки, а не датой в
 * тексте (слово владельца 27.12: «исправь старые даты и на странице маршрутов»).
 * Страница вызывается целиком, база подменена: судится то, что видит человек.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query }, query }));
vi.mock('@/lib/search/routes-party-query', () => ({
  queryCatalogWithRouteParty: vi.fn(async () => ({ items: [], meta: { total: 0, pages: 1 } })),
}));
vi.mock('@/lib/search/tour-query-match', () => ({ findToursForQueryCounted: vi.fn(async () => ({ tours: [], total: 0 })) }));
vi.mock('@/lib/parks/list', () => ({ listActiveParks: vi.fn(async () => []) }));
vi.mock('@/lib/routes/live-categories', () => ({ listLiveCategories: vi.fn(async () => []) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/routes',
}));

import RoutesPage from '@/app/routes/(list)/page';
import { ROUTES_VOLCANO_NOW } from '@/lib/seo/routes-volcano-lead';

const NAMES: Record<string, string> = {
  'vulkan-avachinskij': 'Вулкан Авачинский', 'vulkan-gorelyj': 'Вулкан Горелый', 'vulkan-mutnovskij': 'Вулкан Мутновский',
};
const ALERTS: Record<string, string[]> = {
  'vulkan-avachinskij': [],
  'vulkan-gorelyj': ['Закрыты природные парки: «Южно-Камчатский»'],
  'vulkan-mutnovskij': ['Вулкан Мутновский: не приближаться'],
};

const row = (slug: string) => ({
  slug, name: NAMES[slug], zone: null, is_open: true,
  recommender_status: ALERTS[slug].length ? 'red' : 'green', status_reason: ALERTS[slug].length ? 'place_alert' : null,
  active_alerts: ALERTS[slug], alert_message: null, updated_at: new Date().toISOString(), linked_volcanoes: null,
});

async function block(): Promise<HTMLElement> {
  const tree = await RoutesPage({ searchParams: Promise.resolve({}) });
  let c!: HTMLElement;
  await act(async () => { c = render(tree).container; });
  const el = c.querySelector<HTMLElement>('[data-lead-answer] [data-volcano-now]');
  if (!el) throw new Error('блока обстановки нет');
  return el;
}

beforeEach(() => {
  query.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: [], meta: { total: 0, pages: 1 } }))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/routes — обстановка у вулканов', () => {
  it('у каждого вулкана своя живая строка со ссылкой на карточку; дат руками нет', async () => {
    query.mockImplementation(async (_sql: string, params: unknown[]) => ({
      rows: (params[0] as string[]).map(row),
    }));
    const el = await block();
    const items = [...el.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/^Авачинский\. .*отдельных запретов.*не проверка дороги и тропы/);
    expect(items[1]).toMatch(/^Горелый\. .*Южно-Камчатский/);
    expect(items[2]).toMatch(/^Мутновский\. .*не приближаться/);
    for (const v of ROUTES_VOLCANO_NOW) expect(el.querySelector(`a[href="/places/${v.slug}"]`)).not.toBeNull();
    expect(el.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(el.closest('[data-lead-answer]')?.textContent).not.toMatch(/12 ноября|минтуризма на/);
  });

  it('база не ответила — «не знаем» один раз, страница цела', async () => {
    query.mockRejectedValue(Object.assign(new Error('down'), { code: '57P01' }));
    const el = await block();
    expect(el.textContent?.match(/мы не знаем/g)).toHaveLength(1);
    expect(el.querySelectorAll('li')).toHaveLength(0);
  });

  it('об одном вулкане записи нет — у него «не знаем», у остальных ответ', async () => {
    query.mockImplementation(async (_sql: string, params: unknown[]) => ({
      rows: (params[0] as string[]).filter((s) => s !== 'vulkan-gorelyj').map(row),
    }));
    const items = [...(await block()).querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(items[1]).toMatch(/^Горелый\. .*мы не знаем/);
    expect(items[2]).toContain('не приближаться');
  });
});
