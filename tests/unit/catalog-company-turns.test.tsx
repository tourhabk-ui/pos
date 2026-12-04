/**
 * #3988 (аудит сайта 01.12, пункт 1): каталог и посадочные идут кругом
 * компаний, как get_tours и каталог Кузьмича, — и подпись на странице это
 * называет (CLAUDE.md §0: правило порядка называется туристу словами).
 *
 * На телефоне 01.12 среди первых 24 карточек каталога 23 были одной
 * компании: у неё много туров с местами на сегодня, и правило 1в тур за
 * туром ставило их подряд. Теперь внутри каждой ступени правила 1в — по
 * одному туру от компании за круг (`orderOffersByCompanyTurns`).
 *
 * Сторож держит связку «список кругом ↔ подпись про круг» поведением
 * (решение владельца 13.10): порядок — вызовом настоящей выдачи на
 * подменённой базе, подпись — рендером той же страницы.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { LandingTours } from '@/components/landings/LandingContent';
import { QueryLandingView } from '@/components/seo/QueryLanding';
import { orderMarketplaceTours, queryMarketplaceTours } from '@/lib/search/tour-search';
import { MarketplaceToursQuerySchema } from '@/lib/search';
import { loadLandingTours as loadBlockTours, LANDING_TOURS_MAX, type LandingBlockTour } from '@/lib/landings/tours';
import { LANDINGS } from '@/lib/landings/landings';
import { loadLandingTours as loadQueryLandingTours, type LandingTourRow } from '@/lib/seo/query-landings-data';
import { landingByKey } from '@/lib/seo/query-landings';
import { compareTourOffers, offerTier, OFFER_ORDER_NOTE, OFFER_ORDER_NOTE_TURNS } from '@/lib/tours/offer-order';

afterEach(() => {
  cleanup();
  poolQuery.mockReset();
});

const DAY = '2026-12-01';
const TURNS_WORDS = /компании идут по кругу, по одному туру за круг/;

type Row = {
  id: number; operator_id: string; base_price: number | null;
  nearest_free_date: string | null; any_day_open: boolean | null;
};
const r = (id: number, operator_id: string, nearest_free_date: string | null, extra: Partial<Row> = {}): Row => ({
  id, operator_id, base_price: 10000 + id, nearest_free_date, any_day_open: null, ...extra,
});

/**
 * Свойство круга: два тура одной компании подряд внутри ступени — только
 * когда в этой ступени дальше нет туров других компаний.
 */
function turnsViolations<T>(list: readonly T[], firm: (t: T) => string, tier: (t: T) => number): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (firm(a) !== firm(b) || tier(a) !== tier(b)) continue;
    const others = list.slice(i + 1).filter((x) => tier(x) === tier(a) && firm(x) !== firm(a));
    if (others.length > 0) out.push(`${i}: ${firm(a)} подряд, а у ${firm(others[0])} туры этой ступени ещё есть`);
  }
  return out;
}
const tierOfRow = (x: Row) => offerTier({ id: x.id, nearestFreeDate: x.nearest_free_date, anyDayOpen: x.any_day_open });

/** Случай 01.12: у одной компании 23 тура с местами на сегодня, у остальных — по одному-два с другими датами. */
const AUDIT_ROWS: Row[] = [
  ...Array.from({ length: 23 }, (_, i) => r(100 + i, 'laguna', DAY)),
  r(200, 'shatun', '2026-12-03'), r(201, 'shatun', '2026-12-09'),
  r(210, 'yahont', '2026-12-05'),
  r(220, 'gamma', null, { any_day_open: true }), r(221, 'gamma', null, { any_day_open: true }),
  r(230, 'beta', null), r(231, 'laguna', null), r(232, 'delta', null),
];

describe('каталог: правило 1в кругом компаний (orderMarketplaceTours)', () => {
  it('три компании, у одной пять туров на одну дату — первые три карточки от трёх разных компаний', () => {
    const rows = [
      r(1, 'laguna', DAY), r(2, 'laguna', DAY), r(3, 'laguna', DAY), r(4, 'laguna', DAY), r(5, 'laguna', DAY),
      r(6, 'shatun', '2026-12-04'), r(7, 'yahont', '2026-12-10'),
    ];
    const got = orderMarketplaceTours(rows, 'recommended', DAY);
    expect(got.slice(0, 3).map((x) => x.operator_id)).toEqual(['laguna', 'shatun', 'yahont']);
    expect(got.slice(3).map((x) => x.operator_id)).toEqual(['laguna', 'laguna', 'laguna', 'laguna']);
    expect(turnsViolations(got, (x) => x.operator_id, tierOfRow)).toEqual([]);
  });

  it('ступени правила 1в не перемешаны: выезды, затем «в любой день сезона», затем остальные', () => {
    const got = orderMarketplaceTours(AUDIT_ROWS, 'recommended', DAY);
    const tiers = got.map(tierOfRow);
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    expect(got).toHaveLength(AUDIT_ROWS.length);
    expect(new Set(got.map((x) => x.id)).size).toBe(AUDIT_ROWS.length);
  });

  it('случай 01.12: среди первых 24 — каждая компания со свободными местами, одна компания подряд только в хвосте ступени', () => {
    const got = orderMarketplaceTours(AUDIT_ROWS, 'recommended', DAY);
    expect(got.slice(0, 3).map((x) => x.operator_id)).toEqual(['laguna', 'shatun', 'yahont']);
    expect(turnsViolations(got, (x) => x.operator_id, tierOfRow)).toEqual([]);
    expect(got.slice(0, 24).filter((x) => x.operator_id === 'laguna').length).toBeLessThan(23);
  });

  it('сортировка по цене — тот же порядок, что до круга: цена, равные цены — правилом 1в тур за туром', () => {
    const rows = [...AUDIT_ROWS.map((x, i) => ({ ...x, base_price: i % 3 === 0 ? 9000 : 15000 })), r(300, 'omega', null, { base_price: null })];
    const rule = compareTourOffers(DAY);
    const key = (x: Row) => ({ id: x.id, nearestFreeDate: x.nearest_free_date, anyDayOpen: x.any_day_open });
    for (const dir of [1, -1] as const) {
      const before = [...rows].sort((a, b) => {
        if ((a.base_price === null) !== (b.base_price === null)) return a.base_price === null ? 1 : -1;
        if (a.base_price !== null && b.base_price !== null && a.base_price !== b.base_price) return (a.base_price - b.base_price) * dir;
        return rule(key(a), key(b));
      });
      const got = orderMarketplaceTours(rows, dir === 1 ? 'price_asc' : 'price_desc', DAY);
      expect(got.map((x) => x.id)).toEqual(before.map((x) => x.id));
    }
  });
});

describe('выдача каталога и подпись на странице — одна связка', () => {
  async function listing(params: Record<string, unknown>) {
    poolQuery.mockResolvedValue({ rows: AUDIT_ROWS.map((x) => ({ ...x, title: `Тур ${x.id}` })), rowCount: AUDIT_ROWS.length });
    return queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ ...params, day: DAY }));
  }

  it('выдача по умолчанию идёт кругом, и страница называет круг', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T03:00:00Z'));
    try {
      const page = await listing({ limit: 100 });
      expect(turnsViolations(page.tours, (x) => x.operator_id, (x) => offerTier({ id: x.id, nearestFreeDate: x.nearest_free_date, anyDayOpen: x.any_day_open ?? null }))).toEqual([]);
      expect(page.tours.slice(0, 3).map((x) => x.operator_id)).toEqual(['laguna', 'shatun', 'yahont']);

      const key = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });
      render(<MarketplaceClient initialTours={[]} initialTotal={0} initialKey={key} summary={null} />);
      const note = screen.getByTestId('catalog-order-note');
      expect(note.textContent).toContain(OFFER_ORDER_NOTE_TURNS.ru);
      expect(note.textContent).toMatch(TURNS_WORDS);
      expect(note.textContent).not.toContain(OFFER_ORDER_NOTE.ru);
    } finally { vi.useRealTimers(); }
  });

  it('«Показать ещё» продолжает тот же порядок: страницы складываются в выдачу без повторов и пропусков', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T03:00:00Z'));
    try {
      const full = (await listing({ limit: 100 })).tours.map((x) => x.id);
      const pages: number[] = [];
      for (let offset = 0; offset < full.length; offset += 7) {
        pages.push(...(await listing({ limit: 7, offset })).tours.map((x) => x.id));
      }
      expect(pages).toEqual(full);
      expect(new Set(pages).size).toBe(AUDIT_ROWS.length);
    } finally { vi.useRealTimers(); }
  });
});

describe('посадочные: туры кругом компаний, подпись называет круг', () => {
  const landingRow = (x: Row): LandingTourRow & LandingBlockTour => ({
    id: String(x.id), slug: `t-${x.id}`, title: `Тур ${x.id}`, base_price: '10000', price_unit: 'per_person', duration_hours: '10',
    operator_id: x.operator_id, operator_name: `Компания ${x.operator_id}`, operator_slug: null, operator_public: true,
    season_start: '2026-06-01', season_end: '2027-09-30', next_open_date: x.nearest_free_date, any_day_open: x.any_day_open,
    activity_type: 'bears', location_name: null,
  });
  const firmOf = (t: { operator_id?: string | null }) => String(t.operator_id);
  const tierOfLanding = (t: { id: string; next_open_date: string | null; any_day_open: boolean | null }) =>
    offerTier({ id: t.id, nearestFreeDate: t.next_open_date, anyDayOpen: t.any_day_open });

  it('блок туров посадочной: восемь мест кругом, а не одна компания; под блоком — подпись про круг', async () => {
    poolQuery.mockResolvedValue({ rows: AUDIT_ROWS.map(landingRow) });
    const tours = await loadBlockTours('turns-test', { kind: 'all' });
    expect(tours).not.toBeNull();
    expect(tours!).toHaveLength(LANDING_TOURS_MAX);
    expect(tours!.slice(0, 3).map(firmOf)).toEqual(['laguna', 'shatun', 'yahont']);
    expect(turnsViolations(tours!, firmOf, tierOfLanding)).toEqual([]);

    const base = LANDINGS.find((l) => l.tours.kind !== 'none');
    expect(base).toBeDefined();
    const html = renderToStaticMarkup(<LandingTours landing={{ ...base!, tours: { kind: 'all' } }} tours={tours} />);
    expect(html).toContain(OFFER_ORDER_NOTE_TURNS.ru);
    expect(html).toMatch(TURNS_WORDS);
  });

  it('посадочная запроса: список кругом, подпись про круг на языке страницы', async () => {
    poolQuery.mockResolvedValue({ rows: AUDIT_ROWS.map(landingRow) });
    const tours = await loadQueryLandingTours('bears', false);
    expect(tours).not.toBeNull();
    expect(tours!.slice(0, 3).map(firmOf)).toEqual(['laguna', 'shatun', 'yahont']);
    expect(turnsViolations(tours!, firmOf, tierOfLanding)).toEqual([]);
    const html = renderToStaticMarkup(<QueryLandingView landing={landingByKey('ru-bears')} tours={tours} />);
    expect(html).toContain(OFFER_ORDER_NOTE_TURNS.ru);
  });
});
