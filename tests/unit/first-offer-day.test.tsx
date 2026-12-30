/** Первый предлагаемый день: сегодня по Камчатке, с 18:00 — завтра. SQL на настоящей базе — live-seats-kamchatka-today.pg. */
// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIRST_OFFER_DAY_SQL, LAST_OFFER_HOUR, firstOfferDay } from '@/lib/dates/first-offer-day';
import {
  FREE_DATES_SQL, NEAR_FREE_DATES_SQL, TOURS_ON_DATE_SQL, maxFreeSpotsSql, nearestFreeDateInWindowSql, nearestFreeDateSql,
} from '@/lib/tours/nearest-free-date';
import { TOUR_SLOTS_DATES_SQL, VEDAR_OPEN_DATES_SQL } from '@/lib/tours/tour-slots';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/calendar',
  useSearchParams: () => new URLSearchParams(),
}));
const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

describe('первый предлагаемый день', () => {
  afterEach(() => { vi.useRealTimers(); query.mockReset(); });

  it('час в SQL тот же, что в коде', () => {
    expect(FIRST_OFFER_DAY_SQL).toContain(`INTERVAL '${24 - LAST_OFFER_HOUR} hours'`);
  });

  it.each([
    ['2026-12-30T05:59:59Z', '2026-12-30', '17:59 — ещё сегодня'],
    ['2026-12-30T06:00:00Z', '2026-12-31', '18:00 — уже завтра'],
    ['2026-12-30T11:59:59Z', '2026-12-31', '23:59'],
    ['2026-12-30T12:00:00Z', '2026-12-31', 'полночь: новый день сегодняшний'],
    ['2026-12-31T06:00:00Z', '2027-01-01', 'через год'],
  ])('%s → %s (%s)', (at, day) => {
    expect(firstOfferDay(Date.parse(at))).toBe(day);
  });

  const call = async (path: string) => {
    const { NextRequest } = await import('next/server');
    query.mockResolvedValue({ rows: [] });
    const req = new NextRequest(`http://localhost${path}`);
    return path.startsWith('/api/availability/day')
      ? (await import('@/app/api/availability/day/route')).GET(req)
      : (await import('@/app/api/availability/route')).GET(req);
  };

  it.each([
    ['2026-12-30T05:00:00Z', '2026-12-30', true],
    ['2026-12-30T07:00:00Z', '2026-12-31', false],
  ])('календарь дат в %s начинается с %s', async (at, from, dayAsked) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) });
    expect((await call('/api/availability?month=2026-12')).status).toBe(200);
    expect(query.mock.calls.map((c) => (c[1] as unknown[])[0])).toContain(from);
    query.mockReset();
    expect((await call('/api/availability/day?date=2026-12-30')).status).toBe(200);
    expect(query.mock.calls.length > 0).toBe(dayAsked);
  });

  it.each([
    ['2026-12-31T05:00:00Z', '2026-12'],
    ['2026-12-31T07:00:00Z', '2027-01'],
  ])('страница /calendar в %s открывается на месяце %s', async (at, month) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) });
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ success: true, days: [], activities: [] }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { default: CalendarClient } = await import('@/app/calendar/_CalendarClient');
    render(createElement(CalendarClient));
    await waitFor(() => expect(fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith('/api/availability?')).at(0)).toContain(`month=${month}`));
    // Назад от первого предлагаемого месяца не листается, предложенный день открыт, прошлый — нет.
    const button = (name: RegExp | string) => [...document.querySelectorAll('button')].find((b) => typeof name === 'string'
      ? b.textContent?.trim().startsWith(name) && /^\d+/.test(b.textContent.trim()) : name.test(b.getAttribute('aria-label') ?? ''))!;
    await waitFor(() => expect(button('15')).toBeTruthy());
    expect(button(/^Предыдущий месяц/).disabled).toBe(true);
    expect(button(month === '2026-12' ? '31' : '1').disabled).toBe(false);
    if (month === '2026-12') expect(button('30').disabled).toBe(true);
    cleanup();
    vi.unstubAllGlobals();
  });

  // Час у базы не подменить: днём прогон на PostgreSQL не отличит «сегодня» от
  // первого предлагаемого дня, поэтому выражение сверяется здесь.
  it.each([
    ['ближайшая дата', nearestFreeDateSql('ot')],
    ['число мест впереди', maxFreeSpotsSql('ot')],
    ['дата в окне поездки', nearestFreeDateInWindowSql('ot', '$1', '$2')],
    ['даты кнопками', FREE_DATES_SQL],
    ['даты рядом с отказанной', NEAR_FREE_DATES_SQL],
    ['другие компании на дату', TOURS_ON_DATE_SQL],
    ['календарь карточки тура', TOUR_SLOTS_DATES_SQL],
    ['даты Ведара', VEDAR_OPEN_DATES_SQL],
  ])('%s — с первого предлагаемого дня', (_name, sql) => {
    expect(sql).toContain(FIRST_OFFER_DAY_SQL);
  });
});
