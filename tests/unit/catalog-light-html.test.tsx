/**
 * @vitest-environment jsdom
 *
 * Каталог не возит в первом HTML тексты, которых карточка не показывает (31.12).
 * Описания 77 туров были третью веса страницы. Держит три вещи: фильтры отвечают
 * как по полному туру, поиск по-прежнему находит слово из описания, а отказ
 * дочитать описания назван (§4.0), а не выдан за «туров нет».
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { buildCatalogFacetSpecs, matchCatalogTourSearch, toCatalogTour } from '@/lib/search/catalog-facets';
import { createEmptyFacetState, evaluateFacets } from '@/lib/search/facets';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
  useSearchParams: () => new URLSearchParams(),
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
}));
const served = vi.hoisted(() => ({ tours: [] as object[] }));
vi.mock('@/lib/search', async (orig) => ({
  ...(await orig<object>()),
  queryMarketplaceToursForPage: async () => ({ tours: served.tours, total: served.tours.length, day: null }),
  queryCatalogSummaryForPage: async () => null,
}));
vi.mock('@/lib/landings/tours', async (orig) => ({ ...(await orig<object>()), loadPublicTours: async () => null }));
vi.mock('@/lib/safety/access-now-load', () => ({ landingWithAccessNow: async (landing: unknown) => ({ landing }) }));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import CatalogPage from '@/app/catalog/(list)/page';

const base = {
  slug: null, base_price: 9000, price_old: null, price_unit: 'person', activity_type: 'trekking', location_type: 'volcano',
  location_name: null, tour_image: null, operator_name: 'Оператор', operator_id: 'p-1', bookings_count: 0,
  duration_hours: 8, duration_type: 'single_day', multi_day_count: null, season_start: null, season_end: null,
};
const FULL = [
  { ...base, id: 1, title: 'Вулкан Горелый', description: 'По пути — водопад Спокойный.', short_description: null, difficulty: 'medium', included: ['Трансфер', 'Обед'] },
  { ...base, id: 2, title: 'Берег океана', description: 'Прогулка для всей семьи.', short_description: 'С детьми', difficulty: null, included: null },
  { ...base, id: 3, title: 'Восхождение', description: 'Только 18+.', short_description: null, difficulty: 'easy', included: ['Гид'] },
];
const LIGHT = FULL.map(toCatalogTour);

const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal('fetch', fetchMock); window.history.replaceState(null, '', '/catalog'); });
afterEach(() => { cleanup(); fetchMock.mockReset(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = () => render(<MarketplaceClient initialTours={LIGHT} initialTotal={3} initialKey="k" summary={null} />);
const search = (text: string) => {
  const input = screen.getByRole('searchbox');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest('form')!);
};
const titles = () => FULL.map((t) => t.title).filter((t) => screen.queryAllByText(t).length > 0);

describe('первый HTML каталога — без текстов, которых не видно', () => {
  it('в туре для страницы нет описаний и списка включённого', () => {
    for (const t of LIGHT) expect(Object.keys(t)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(description|short_description|included)$/)]));
  });

  it('страница отдаёт клиенту облегчённые туры, а разметка для поиска описание сохраняет', async () => {
    served.tours = FULL;
    const page = (await CatalogPage({})) as React.ReactElement<{ children: React.ReactNode }>;
    const parts = React.Children.toArray(page.props.children).filter(React.isValidElement) as React.ReactElement<Record<string, unknown>>[];
    expect(parts.find((p) => p.type === MarketplaceClient)?.props.initialTours).toEqual(LIGHT);
    const markup = parts.filter((p) => p.type === 'script').map((p) => (p.props.dangerouslySetInnerHTML as { __html: string }).__html).join('');
    expect(markup).toContain('водопад Спокойный');
  });

  it('каждый вариант каждого фильтра отбирает те же туры, что по полному туру', () => {
    const ids = (tours: Parameters<typeof buildCatalogFacetSpecs>[0], patch: object) =>
      evaluateFacets(tours, buildCatalogFacetSpecs(tours), { ...createEmptyFacetState('recommended'), ...patch }, matchCatalogTourSearch).filtered.map((t) => t.id);
    let narrowed = 0;
    for (const spec of buildCatalogFacetSpecs(FULL)) {
      const values = spec.options ?? spec.deriveOptions?.(FULL) ?? [];
      const patches = spec.kind === 'boolean' ? [{ booleans: { [spec.id]: true } }]
        : spec.kind === 'multi' ? values.map((o) => ({ multi: { [spec.id]: [o.value] } }))
          : spec.kind === 'single' ? values.map((o) => ({ single: { [spec.id]: o.value } }))
            : spec.kind === 'exclude' ? values.map((o) => ({ exclude: [o.value] })) : [];
      for (const patch of patches) {
        const full = ids(FULL, patch);
        expect(ids(LIGHT, patch), JSON.stringify(patch)).toEqual(full);
        if (full.length > 0 && full.length < 3) narrowed++;
      }
    }
    expect(narrowed).toBeGreaterThan(4);
  });
});

describe('снимок шапки на телефоне', () => {
  it('полосе под накидкой не названа полная ширина экрана', () => {
    const { container } = show();
    const phone = container.querySelector('source[media="(max-width: 640px)"]')!;
    const vw = Number(/^(\d+)vw$/.exec(phone.getAttribute('sizes') ?? '')?.[1]);
    const widths = [...phone.getAttribute('srcset')!.matchAll(/ (\d+)w/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    const taken = (css: number, dpr: number) => widths.find((w) => w >= (css * vw / 100) * dpr);
    for (const css of [360, 390, 412, 430]) expect(taken(css, 3), String(css)).toBe(640);
  });
});

describe('поиск по описанию', () => {
  it('без поиска ничего не дочитывает; слово из описания находит тур, и до ответа «туров нет» не сказано', async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => { answer = r; }));
    show();
    await act(async () => { await Promise.resolve(); });
    expect(fetchMock).not.toHaveBeenCalled();

    search('спокойный');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Туров по этому запросу нет')).toBeNull();
    expect(screen.getByText('Ищем в описаниях…')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/0 из 3|Показать 0/);
    await act(async () => { answer(Response.json({ tours: FULL, total: 3 })); });
    await waitFor(() => expect(titles()).toEqual(['Вулкан Горелый']));
    expect(screen.getByText('1 из 3 туров')).toBeTruthy();

    search('семьи');
    await waitFor(() => expect(titles()).toEqual(['Берег океана']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('описания не пришли — сказано, где искали; название при этом находится', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    show();
    search('горелый');
    expect(await screen.findByText(/Описания туров не загрузились: поиск прошёл только по названиям/)).toBeTruthy();
    expect(titles()).toEqual(['Вулкан Горелый']);
  });
});
