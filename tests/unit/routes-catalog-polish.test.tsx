// @vitest-environment jsdom
/**
 * Каталог маршрутов /routes: шесть доработок 13.12 (владелец через Эскиза).
 *
 *  1. порядок выдачи — маршруты с кадром выше, без кадра — компактная карточка;
 *  2. статьи-посёлки «Камчатского лексикона» без цифр маршрута в списке не стоят;
 *  3. рамка фото 16:10 с обрезкой (вертикальный снимок не раздувает карточку);
 *  4. плоская шапка, абзац с источниками — под списком открытым текстом,
 *     сортировка «по длине/по сложности» вместо цены тура;
 *  5. сырой английский ключ вида (`wildlife`) переведён;
 *  6. пагинация в одну строку «‹ 1 2 3 … 16 ›».
 *
 * SQL проверяется по тексту запроса (мок базы); исполнение на настоящем
 * PostgreSQL — tests/integration/catalog-routes-polish.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/lib/database', () => ({ query: (...args: unknown[]) => queryMock(...args) }));
vi.mock('@/components/layout/Header', () => ({
  Header: ({ flat }: { flat?: boolean }) => <header data-testid="hdr" data-flat={flat ? '1' : '0'} />,
}));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, busy: false, localOnly: false, error: null, toggle: () => {} }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
let currentSearch = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams(currentSearch),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import RoutesPageClient from '@/app/routes/_RoutesPageClient';
import RoutePathCard from '@/components/routes/RoutePathCard';
import CatalogPagination from '@/components/routes/CatalogPagination';
import type { RouteItem } from '@/components/routes/RouteCard';
import { CatalogQuerySchema, queryCatalog, excludeArticleTwinsSql, routeHasPhotoSql, difficultyRankSql, routeLengthSql } from '@/lib/routes/catalog-query';
import { compactPageSlots } from '@/lib/seo/catalog-paging';
import { ACTIVITY_LABELS, activityLabel, knownActivityLabel } from '@/lib/tours/labels';
import { ACTIVITY_ICONS } from '@/lib/tours/activity-icons';
import { ROUTES_VOLCANO_LINKS, ROUTES_VOLCANO_SOURCES } from '@/lib/seo/routes-volcano-lead';

const route = (over: Partial<RouteItem> = {}): RouteItem => ({
  id: '22222222-2222-4222-8222-222222222222', kind: 'route', urlSlug: 'vulkan-gorelyj',
  category: 'trekking', title: 'Вулкан Горелый', description: '', lat: null, lng: null,
  difficulty: 'medium', durationDays: null, ...over,
});

beforeEach(() => {
  currentSearch = '';
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string) =>
    Promise.resolve(/COUNT\(\*\)::int AS total/.test(String(sql)) ? { rows: [{ total: 0 }] } : { rows: [], rowCount: 0 }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const sqls = () => queryMock.mock.calls.map(([sql]) => String(sql));
const orderOf = (sql: string) => sql.split('ORDER BY').pop()!;

describe('1. порядок выдачи: маршруты с кадром — выше', () => {
  it('recommended: маршрут без кадра — в конец первым ключом, дальше прежний порядок и id как последний ключ', async () => {
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route', sort: 'recommended', exclude_articles: 'true' }));
    const order = orderOf(sqls()[0]);
    const photoKey = order.indexOf("ark.kind = 'route' AND NOT");
    const richness = order.indexOf("payload->>'difficulty'");
    expect(photoKey).toBeGreaterThan(-1);
    expect(photoKey).toBeLessThan(richness);
    expect(order).toMatch(/ark\.title ASC,\s*ark\.id ASC\s*LIMIT/);
    // Регулярное выражение — один обратный слеш в самом SQL, а не два.
    expect(order).toContain(String.raw`~ '^\s*(https?://|/)'`);
  });

  it('«есть кадр» — все пути, которыми каталог кладёт обложку: свой, точки пути, payload, снимок тура', () => {
    const sql = routeHasPhotoSql();
    expect(sql).toContain('ari.route_id IS NOT NULL');
    expect(sql).toContain('wp.photo_id IS NOT NULL');
    expect(sql).toMatch(/ark\.payload->'photos'/);
    expect(sql).toMatch(/ark\.payload->>'cover_image'/);
    expect(sql).toContain('operator_tours ot');
    expect(sql).toContain('unnest(ot.photos)');
  });

  it('карточка без кадра — компактная: ни пустой плашки 16:10, ни картинки; мини-значок и подпись рода', () => {
    const { container } = render(<RoutePathCard route={route({ activityType: 'trekking', distanceKm: 9.5 })} />);
    expect(container.querySelector('[data-route-card-compact]')).not.toBeNull();
    expect(container.querySelector('[class*="aspect-"]')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toContain('Треккинг');
    expect(container.querySelector('a a')).toBeNull();
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/routes/vulkan-gorelyj');
  });
});

describe('2. статьи-посёлки не в списке маршрутов', () => {
  it('условие: статья-двойник kl-* без длины и сложности отсекается; скалярное — стоит и в запросе счёта', async () => {
    const cond = excludeArticleTwinsSql('ark');
    expect(cond).toContain("kar.slug LIKE 'kl-%'");
    expect(cond).toContain('COALESCE(kar.distance_km, 0) <= 0');
    expect(cond).toMatch(/NULLIF\(btrim\(kar\.difficulty\), ''\)/);
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route', exclude_articles: 'true' }));
    const [data, count] = sqls();
    expect(data).toContain(cond);
    expect(count).toContain(cond);
  });

  it('без параметра выдача прежняя (API, планировщик, MCP)', async () => {
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route' }));
    for (const sql of sqls()) expect(sql).not.toContain("LIKE 'kl-%'");
  });

  it('двойник с записанной длиной или сложностью — настоящий маршрут, условие его не режет', () => {
    const cond = excludeArticleTwinsSql('ark');
    // отсекается только при ОБОИХ «не записано» (AND), любое записанное цифрой — остаётся
    expect(cond.match(/AND COALESCE\(kar\.distance_km, 0\) <= 0\s+AND COALESCE\(NULLIF/)).not.toBeNull();
  });

  it('клиент и сервер просят статьи убрать только у маршрутов', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: [], meta: { total: 0, page: 1, pages: 1 } }),
      { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    currentSearch = 'sort=length_asc';
    await act(async () => { render(<RoutesPageClient initialItems={[]} initialMeta={{ total: 0, pages: 1 }} initialError={false} initialKey="" />); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.includes('exclude_articles=true') && u.includes('kind=route') && u.includes('sort=length_asc'))).toBe(true);
    const page = (await import('node:fs')).readFileSync('app/routes/(list)/page.tsx', 'utf-8');
    expect(page).toMatch(/kind === 'route' \? \{ exclude_articles: 'true' as const \}/);
  });
});

describe('3. рамка фото 16:10', () => {
  it('рамка с aspect-[16/10] и overflow-hidden, снимок абсолютный с object-cover — вертикальный кадр не растягивает карточку', () => {
    const { container } = render(<RoutePathCard route={route({ imageUrl: '/api/images/route/vachkazhec', title: 'Горный массив Вачкажец' })} />);
    const frame = container.querySelector('a');
    expect(frame?.className).toContain('aspect-[16/10]');
    expect(frame?.className).toContain('overflow-hidden');
    const img = container.querySelector('img');
    expect(img?.className).toContain('absolute');
    expect(img?.className).toContain('inset-0');
    expect(img?.className).toContain('object-cover');
  });
});

describe('4. плоская шапка, абзац внизу, сортировка', () => {
  const items = [route({ imageUrl: '/api/images/route/x' }), route({ id: '3', urlSlug: 'b', title: 'Б' })];
  async function show() {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: items, meta: { total: 2, page: 1, pages: 1 } }),
      { headers: { 'content-type': 'application/json' } })));
    let out!: ReturnType<typeof render>;
    await act(async () => { out = render(<RoutesPageClient initialItems={items} initialMeta={{ total: 2, pages: 1 }} initialError={false} initialKey="" />); });
    return out.container;
  }

  it('Header flat, один <main>, один <h1> 24 px; вкладок «Раздел каталога» нет', async () => {
    const c = await show();
    expect(c.querySelector('[data-testid="hdr"]')?.getAttribute('data-flat')).toBe('1');
    expect(c.querySelectorAll('main')).toHaveLength(1);
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(c.querySelector('h1')?.className).toContain('text-2xl');
    expect(c.querySelector('nav[aria-label="Раздел каталога"]')).toBeNull();
    expect(c.querySelector('[data-testid="routes-toolbar"]')).not.toBeNull();
  });

  it('абзац «Источники: KVERT…» — не на первом экране: после карточек и пагинации, открытый, не в <details>', async () => {
    const c = await show();
    const lead = c.querySelector('[data-lead-answer]')!;
    expect(lead).not.toBeNull();
    expect(lead.closest('details')).toBeNull();
    expect(c.querySelector('[data-routes-top] [data-lead-answer]')).toBeNull();
    const lastCard = [...c.querySelectorAll('article')].pop()!;
    expect(lastCard.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lead.textContent).toContain('Источники:');
    expect(lead.textContent).toContain('KVERT');
    for (const l of ROUTES_VOLCANO_LINKS) expect(lead.querySelector(`a[href="${l.href}"]`)).not.toBeNull();
    expect(ROUTES_VOLCANO_LINKS.map((l) => l.href)).toEqual(['/voshozhdenie-na-avachinskij-vulkan', '/places']);
    for (const s of ROUTES_VOLCANO_SOURCES.filter((x) => x.href)) expect(lead.querySelector(`a[href="${s.href}"]`)).not.toBeNull();
  });

  it('и в первом серверном HTML абзац и ссылки на месте', () => {
    const html = renderToStaticMarkup(<RoutesPageClient initialItems={items} initialMeta={{ total: 2, pages: 1 }} initialError={false} initialKey="" />);
    expect(html).toContain('data-lead-answer');
    expect(html).toContain('href="/voshozhdenie-na-avachinskij-vulkan"');
    expect(html).toContain('href="/places"');
    expect(html).not.toContain('<details');
    expect(html.indexOf('data-lead-answer')).toBeGreaterThan(html.lastIndexOf('<article'));
  });

  it('сортировка: «Цена тура» нет; есть «По длине» и «По сложности» в обе стороны', async () => {
    const c = await show();
    const select = c.querySelector('select[aria-label="Сортировка маршрутов"]') as HTMLSelectElement;
    const opts = [...select.options].map((o) => [o.value, o.textContent]);
    expect(opts.some(([, t]) => /Цена/.test(t ?? ''))).toBe(false);
    expect(opts).toEqual(expect.arrayContaining([
      ['length_asc', 'По длине: короче'], ['length_desc', 'По длине: длиннее'],
      ['difficulty_asc', 'По сложности: проще'], ['difficulty_desc', 'По сложности: сложнее'],
    ]));
  });

  it('выбор «По длине: длиннее» уходит в запрос каталога', async () => {
    const c = await show();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();
    const select = c.querySelector('select[aria-label="Сортировка маршрутов"]') as HTMLSelectElement;
    await act(async () => { fireEvent.change(select, { target: { value: 'length_desc' } }); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const url = String((fetchMock.mock.calls.at(-1) as unknown[])[0]);
    expect(url).toContain('sort=length_desc');
    expect(url).toContain('kind=route');
  });

  it('?sort=difficulty_asc из адреса выбирает пункт; неизвестное значение — «Рекомендуемые»', async () => {
    currentSearch = 'sort=difficulty_asc';
    let c = await show();
    expect((c.querySelector('select[aria-label="Сортировка маршрутов"]') as HTMLSelectElement).value).toBe('difficulty_asc');
    cleanup();
    currentSearch = 'sort=price_desc';
    c = await show();
    expect((c.querySelector('select[aria-label="Сортировка маршрутов"]') as HTMLSelectElement).value).toBe('recommended');
  });

  it('SQL: длина и сложность — по записанному, «не знаем» — в конец в обе стороны; схема принимает значения', async () => {
    for (const s of ['length_asc', 'length_desc', 'difficulty_asc', 'difficulty_desc']) {
      expect(CatalogQuerySchema.parse({ sort: s }).sort).toBe(s);
    }
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route', sort: 'length_asc' }));
    expect(orderOf(sqls()[0])).toMatch(/^\s*CASE WHEN krl\.distance_km > 0 THEN krl\.distance_km END ASC NULLS LAST, ark\.title ASC, ark\.id ASC/);
    queryMock.mockClear();
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route', sort: 'length_desc' }));
    expect(orderOf(sqls()[0])).toMatch(/DESC NULLS LAST, ark\.title ASC, ark\.id ASC/);
    queryMock.mockClear();
    await queryCatalog(CatalogQuerySchema.parse({ kind: 'route', sort: 'difficulty_desc' }));
    expect(orderOf(sqls()[0])).toContain(difficultyRankSql('ark', 'krl'));
    expect(orderOf(sqls()[0])).toMatch(/END DESC NULLS LAST, ark\.title ASC, ark\.id ASC/);
    expect(routeLengthSql('krl')).toContain('distance_km > 0');
  });

  it('ступень сложности: те же написания и та же оговорка «лёгкий опровергнут цифрами», что на карточке', () => {
    const sql = difficultyRankSql('ark', 'krl');
    expect(sql).toMatch(/THEN 1/);
    expect(sql).toMatch(/THEN 4/);
    expect(sql).toContain("LIKE 'лег%'");
    expect(sql).toContain("LIKE 'экстрем%'");
    expect(sql).toMatch(/distance_km, 0\) >= 10 OR COALESCE\(krl\.elevation_gain_m, 0\) >= 400\) THEN NULL/);
  });
});

describe('4б. карточка маршрута со снимком без визуальной плашки типа на фото (макет 02-routes-stalo)', () => {
  it('на снимке нет плашки типа (absolute bottom-2 left-2); сложность под названием остаётся', () => {
    const { container } = render(<RoutePathCard route={route({ title: 'Авачинский перевал', activityType: 'trekking', difficulty: 'easy', distanceKm: 5, durationDays: 1, imageUrl: '/x' })} />);
    expect(container.querySelector('.bottom-2.left-2')).toBeNull();
    expect(container.querySelector('[data-testid="route-card-difficulty"]')?.textContent).toBe('Лёгкий');
    expect(container.querySelector('.sr-only')?.textContent).toBe('Треккинг');
  });
});

describe('5. сырой английский ключ вида переведён', () => {
  it('wildlife — «Дикая природа» в словаре, значок есть, подпись на карточке русская', () => {
    expect(ACTIVITY_LABELS.wildlife).toBe('Дикая природа');
    expect(activityLabel('wildlife')).toBe('Дикая природа');
    expect(knownActivityLabel('wildlife')).toBe('Дикая природа');
    expect(ACTIVITY_ICONS.wildlife).toBeDefined();
    const { container } = render(<RoutePathCard route={route({ title: 'Курильское озеро', activityType: 'wildlife', imageUrl: '/x' })} />);
    expect(container.textContent).toContain('Дикая природа');
    expect(container.textContent).not.toMatch(/wildlife/i);
  });

  it('вид, которого нет в словаре, на карточку сырым не идёт — «Маршрут»', () => {
    const { container } = render(<RoutePathCard route={route({ activityType: 'esoteric', category: 'vulkani' })} />);
    expect(container.textContent).toContain('Маршрут');
    expect(container.textContent).not.toMatch(/esoteric|vulkani/);
  });
});

describe('6. пагинация в одну строку', () => {
  it('слоты: до 5 страниц — все; дальше — «1 2 3 … N», «1 … P … N», «1 … N-2 N-1 N»', () => {
    expect(compactPageSlots(1, 1)).toEqual([]);
    expect(compactPageSlots(2, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(compactPageSlots(1, 16)).toEqual([1, 2, 3, 'gap', 16]);
    expect(compactPageSlots(3, 16)).toEqual([1, 2, 3, 'gap', 16]);
    expect(compactPageSlots(8, 16)).toEqual([1, 'gap', 8, 'gap', 16]);
    expect(compactPageSlots(14, 16)).toEqual([1, 'gap', 14, 15, 16]);
    expect(compactPageSlots(16, 16)).toEqual([1, 'gap', 14, 15, 16]);
    expect(compactPageSlots(99, 16)).toEqual([1, 'gap', 14, 15, 16]);
    for (let p = 1; p <= 40; p++) expect(compactPageSlots(p, 40).length).toBeLessThanOrEqual(5);
  });

  it('16 страниц — одна строка «‹ 1 2 3 … 16 ›»: flex-nowrap, кнопки не меньше 44 px, aria-current и подписи', () => {
    const onPage = vi.fn();
    const { container } = render(<CatalogPagination page={1} pages={16} hrefFor={(p) => `/routes?page=${p}`} onPage={onPage} />);
    const nav = container.querySelector('nav[aria-label="Страницы каталога"]')!;
    expect(nav.className).toContain('flex-nowrap');
    expect(nav.className).not.toContain('flex-wrap');
    // Обычный набор (с sm); узкий набор для экранов до sm — отдельной проверкой ниже.
    const wideText = [...nav.children].filter((el) => !el.className.split(' ').includes('sm:hidden')).map((el) => el.textContent).join('');
    expect(wideText.replace(/\s/g, '')).toBe('123…16');
    const interactive = [...nav.querySelectorAll('a, span[aria-current], span[aria-disabled]')];
    for (const el of interactive) {
      expect(el.className).toContain('h-11');
      expect(el.className).toContain('min-w-11');
    }
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe('1');
    expect(nav.querySelector('[aria-label="Предыдущая страница"]')?.getAttribute('aria-disabled')).toBe('true');
    const next = nav.querySelector('a[aria-label="Следующая страница"]') as HTMLAnchorElement;
    expect(next.getAttribute('href')).toBe('/routes?page=2');
    const p16 = nav.querySelector('a[aria-label="Страница 16"]') as HTMLAnchorElement;
    expect(p16.getAttribute('href')).toBe('/routes?page=16');
    fireEvent.click(p16);
    expect(onPage).toHaveBeenCalledWith(16);
  });

  it('одной страницы нет — навигации нет; на последней «вперёд» отключено', () => {
    expect(render(<CatalogPagination page={1} pages={1} hrefFor={() => '/'} onPage={() => {}} />).container.querySelector('nav')).toBeNull();
    cleanup();
    const { container } = render(<CatalogPagination page={16} pages={16} hrefFor={(p) => `/routes?page=${p}`} onPage={() => {}} />);
    expect(container.querySelector('[aria-label="Следующая страница"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(container.querySelector('a[aria-label="Предыдущая страница"]')?.getAttribute('href')).toBe('/routes?page=15');
  });

  it('каталог рисует её под сеткой: ссылки в серверном HTML', () => {
    const html = renderToStaticMarkup(<RoutesPageClient initialItems={[route()]} initialMeta={{ total: 380, pages: 16 }} initialError={false} initialKey="" />);
    expect(html).toContain('data-testid="catalog-pagination"');
    expect(html).toMatch(/href="\/routes\?page=2"/);
    expect(html).toMatch(/href="\/routes\?page=16"/);
    expect(html).not.toMatch(/href="\/routes\?page=9"/);
  });
});

describe('Bugbot 13.12: шесть замечаний к каталогу', () => {
  it('статьи-двойники: сложность — как на карточке, колонка или metadata.difficulty', () => {
    const cond = excludeArticleTwinsSql('ark');
    expect(cond).toMatch(/COALESCE\(NULLIF\(btrim\(kar\.difficulty\), ''\),\s*NULLIF\(btrim\(kar\.metadata->>'difficulty'\), ''\)\) IS NULL/);
  });

  it('статьи-двойники: проверяется та же живая строка, что во VIEW (COALESCE(ark_id, id), не слита, видима)', () => {
    const cond = excludeArticleTwinsSql('ark');
    expect(cond).toContain('COALESCE(kar.ark_id, kar.id) = ark.id');
    expect(cond).not.toContain('kar.id = ark.id OR kar.ark_id = ark.id');
    expect(cond).toContain('kar.merged_into_id IS NULL');
    expect(cond).toContain('kar.is_visible = TRUE');
  });

  it('/places: серверный запасной список маршрутов тоже без статей-двойников', async () => {
    const places = (await import('node:fs')).readFileSync('app/places/page.tsx', 'utf-8');
    const call = places.slice(places.indexOf('routeFallback = (await queryCatalogForPage('));
    expect(call.slice(0, call.indexOf(')'))).toContain("exclude_articles: 'true'");
  });

  it('список мест: «по длине»/«по сложности» из адреса — «Рекомендуемые» и в клиенте, и на сервере /routes', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: [], meta: { total: 0, page: 1, pages: 1 } }),
      { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    currentSearch = 'kind=place&sort=length_asc';
    await act(async () => { render(<RoutesPageClient initialItems={[]} initialMeta={{ total: 0, pages: 1 }} initialError={false} initialKey="" />); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.includes('kind=place'))).toBe(true);
    expect(urls.some((u) => /sort=(length|difficulty)_/.test(u))).toBe(false);
    const select = document.querySelector('select[aria-label="Сортировка маршрутов"]') as HTMLSelectElement;
    expect(select.value).toBe('recommended');
    expect([...select.options].some((o) => o.value === select.value)).toBe(true);
    cleanup();

    // /places (lockedKind) — то же
    currentSearch = 'sort=difficulty_desc';
    await act(async () => { render(<RoutesPageClient lockedKind="place" initialItems={[]} initialMeta={{ total: 0, pages: 1 }} initialError={false} initialKey="" />); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const urls2 = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls2.some((u) => /sort=(length|difficulty)_/.test(u))).toBe(false);

    const page = (await import('node:fs')).readFileSync('app/routes/(list)/page.tsx', 'utf-8');
    expect(page).toMatch(/kind === 'place' && ROUTES_ONLY_SORTS\.includes\(requestedSort\) \? 'recommended' : requestedSort/);
  });

  it('список маршрутов: «по длине» из адреса остаётся', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: [], meta: { total: 0, page: 1, pages: 1 } }),
      { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    currentSearch = 'sort=length_desc';
    await act(async () => { render(<RoutesPageClient initialItems={[]} initialMeta={{ total: 0, pages: 1 }} initialError={false} initialKey="" />); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.includes('sort=length_desc') && u.includes('kind=route'))).toBe(true);
  });

  it('узкий экран: не больше трёх номеров — две стрелки и три номера по 44 px помещаются в 288 px',
    async () => {
      const { narrowPageSlots } = await import('@/lib/seo/catalog-paging');
      for (let pages = 2; pages <= 40; pages++) {
        for (let p = 1; p <= pages; p++) {
          const slots = narrowPageSlots(p, pages);
          expect(slots.filter((s) => s !== 'gap').length).toBeLessThanOrEqual(3);
          expect(slots).toContain(p);
          const nums = slots.filter((s): s is number => s !== 'gap');
          expect([...nums].sort((a, b) => a - b)).toEqual(nums);
          expect(new Set(nums).size).toBe(nums.length);
        }
      }
      expect(narrowPageSlots(2, 5)).toEqual([1, 2, 'gap', 5]);
      expect(narrowPageSlots(3, 5)).toEqual([1, 'gap', 3, 'gap', 5]);
      expect(narrowPageSlots(5, 5)).toEqual([1, 'gap', 4, 5]);
      expect(narrowPageSlots(1, 3)).toEqual([1, 2, 3]);
      // 2·44 + 3·44 + 2·20 («…») + зазоры 2 px = 264 ≤ 288
      expect(2 * 44 + 3 * 44 + 2 * 20 + 6 * 2).toBeLessThanOrEqual(320 - 2 * 16);
    });

  it('пагинация: узкий набор до sm, обычный с sm; скрытый набор — display:none', () => {
    const { container } = render(<CatalogPagination page={2} pages={5} hrefFor={(p) => `/routes?page=${p}`} onPage={() => {}} />);
    const nav = container.querySelector('nav[aria-label="Страницы каталога"]')!;
    const narrow = [...nav.children].filter((el) => el.className.split(' ').includes('sm:hidden'));
    const wide = [...nav.children].filter((el) => el.className.split(' ').includes('hidden') && el.className.split(' ').includes('sm:inline-flex'));
    expect(narrow.map((el) => el.textContent).join('')).toBe('12…5');
    expect(wide.map((el) => el.textContent).join('')).toBe('12345');
    for (const el of wide) expect(el.className.split(' ')).not.toContain('inline-flex');
    for (const el of [...narrow, ...wide]) {
      expect(el.className).toContain('h-11');
    }
    expect(nav.className).toContain('flex-nowrap');
  });

  it('компактная карточка: значок того же рода, что подпись — неизвестный activityType уступает известной category', () => {
    const iconOf = (props: Partial<RouteItem>) => {
      const { container } = render(<RoutePathCard route={route(props)} />);
      const svg = container.querySelector('[data-route-card-compact] svg')!;
      const cls = svg.getAttribute('class') ?? '';
      const label = container.querySelector('[data-route-card-compact] .text-xs')?.textContent;
      cleanup();
      return { cls, label };
    };
    const known = iconOf({ activityType: 'trekking', category: 'trekking' });
    const fallbackCat = iconOf({ activityType: 'esoteric-unknown', category: 'trekking' });
    expect(fallbackCat.label).toBe(known.label);
    const iconClasses = (cls: string) => cls.split(' ').filter((c) => c.startsWith('lucide')).sort().join(' ');
    expect(iconClasses(fallbackCat.cls)).toBe(iconClasses(known.cls));
    expect(iconClasses(known.cls)).toContain('mountain');
  });
});

describe('Bugbot 13.12, второй круг', () => {
  it('пагинация: у узкого и широкого наборов разные ключи — при смене страницы номера не путаются и не дублируются', () => {
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')); });
    const hrefFor = (p: number) => `/routes?page=${p}`;
    const { container, rerender } = render(<CatalogPagination page={2} pages={5} hrefFor={hrefFor} onPage={() => {}} />);
    for (const p of [3, 5, 1, 4, 2]) rerender(<CatalogPagination page={p} pages={5} hrefFor={hrefFor} onPage={() => {}} />);
    for (const p of [1, 3, 8, 14, 16]) rerender(<CatalogPagination page={p} pages={16} hrefFor={hrefFor} onPage={() => {}} />);
    spy.mockRestore();
    expect(errors.filter((e) => /same key|unique "key"/i.test(e))).toEqual([]);
    const nav = container.querySelector('nav[aria-label="Страницы каталога"]')!;
    const narrow = [...nav.children].filter((el) => el.className.split(' ').includes('sm:hidden')).map((el) => el.textContent).join('');
    const wide = [...nav.children].filter((el) => el.className.split(' ').includes('sm:inline-flex')).map((el) => el.textContent).join('');
    expect(narrow).toBe('1…1516');
    expect(wide).toBe('1…141516');
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(2);
  });
});
