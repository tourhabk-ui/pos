/**
 * Страница тура и кабинет оператора говорят о туре «любая дата» то же, что
 * карточка каталога (слово владельца 02.12 «1»; витрина —
 * tests/unit/tour-any-date-line.test.tsx).
 *
 * Страница считает строку тем же правилом (`acceptsAnyDate`): календарь
 * спрашивается у базы (`tourKeepsSchedule`), не прочитался — строки нет.
 * Форма заявки ставит строку и в виде «спросить места», и в обычной форме.
 * Подсказка оператору «Не указано» больше не обещает «даты по запросу»: у
 * тура без расписания и сезона турист видит «любую дату».
 *
 * Судится вызовом страницы и рендером формы и кабинета (правило 13.10).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/62',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('notFound'); },
  permanentRedirect: () => { throw new Error('redirect'); },
}));

import BookingFormClient from '@/components/marketplace/BookingFormClient';
import TourScheduleKind from '@/components/operator/Tours/TourScheduleKind';
import { ANY_DATE_LINE } from '@/lib/tours/request-window';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const YEAR = new Date().getUTCFullYear();

describe('страница тура передаёт признак «любая дата» форме', () => {
  const TOUR = {
    id: 62, slug: null, title: 'Восхождение', description: 'Подъём с гидом.', short_description: null,
    base_price: '11000', price_old: null, price_unit: 'person', activity_type: 'volcano', location_type: 'volcano',
    location_name: 'Вулкан', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
    pickup_details: null, cancellation_policy: null, tour_image: null, photos: [], max_participants: 15,
    min_participants: null, duration_hours: '10', duration_type: 'day', multi_day_count: null, difficulty: 'medium',
    included: null, not_included: null, what_to_bring: null,
    seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Оператор',
    operator_id: 'p-1', operator_contacts: null, main_place_id: null,
  };

  async function cardProps(season: { season_start: string | null; season_end: string | null }, keeps: boolean | null) {
    vi.resetModules();
    vi.doMock('@/lib/tours/tour-detail-query', () => ({
      loadTourCard: async () => ({ tour: { ...TOUR, ...season }, byId: false }),
      getTourReviews: async () => [],
    }));
    vi.doMock('@/lib/tours/open-dates', () => ({ countTourDates: async () => ({ recorded: 0, open: 0 }), availabilityFromDates: () => undefined, offerAvailability: () => null }));
    vi.doMock('@/lib/partners/reach', () => ({ reachForTour: async () => null }));
    vi.doMock('@/lib/places/place-tours', () => ({ loadPlaceOffersForTour: async () => null }));
    vi.doMock('@/lib/seo/tour-structured-data', () => ({ buildTourStructuredData: () => ({}) }));
    vi.doMock('@/lib/zh/content', () => ({ zhTourAlternatePath: async () => null }));
    const keepsCalls: number[] = [];
    vi.doMock('@/lib/seat-requests/service', () => ({ tourKeepsSchedule: async (id: number) => { keepsCalls.push(id); return keeps; } }));
    const Card = vi.fn(() => null);
    vi.doMock('@/app/catalog/tours/[id]/_TourDetailClient', () => ({ default: Card }));
    const { default: Page } = await import('@/app/catalog/tours/[id]/page');
    render(await Page({ params: Promise.resolve({ id: '62' }) }));
    expect(Card).toHaveBeenCalled();
    expect(keepsCalls).toEqual([62]);
    return (Card.mock.calls[0] as unknown as [{ anyDate: boolean }])[0];
  }
  const NO_SEASON = { season_start: null, season_end: null };
  const LAST_YEAR = { season_start: `${YEAR - 1}-06-01`, season_end: `${YEAR - 1}-09-15` };
  const NEXT_YEAR = { season_start: `${YEAR + 1}-06-01`, season_end: `${YEAR + 1}-09-15` };

  beforeEach(() => { query.mockResolvedValue({ rows: [] }); });

  it('календаря нет, сезона нет или он прошёл — «любая дата»', async () => {
    expect((await cardProps(NO_SEASON, false)).anyDate).toBe(true);
    expect((await cardProps(LAST_YEAR, false)).anyDate).toBe(true);
  });

  it('календарь есть, не прочитан или сезон впереди — нет', async () => {
    expect((await cardProps(NO_SEASON, true)).anyDate).toBe(false);
    expect((await cardProps(NO_SEASON, null)).anyDate).toBe(false);
    expect((await cardProps(NEXT_YEAR, false)).anyDate).toBe(false);
  });
});

describe('форма заявки рисует строку', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/slots')) return { ok: true, json: async () => ({ success: true, slots: [] }) };
      throw new Error(`unexpected fetch: ${url}`);
    }));
  });

  it('обычная форма — строка у поля даты', async () => {
    const { container } = render(<BookingFormClient tourId={27} basePrice={13000} anyDate />);
    await waitFor(() => expect(container.querySelector('[data-any-date]')).not.toBeNull());
    const line = container.querySelector('[data-any-date]')!;
    expect(line.textContent).toBe(`${ANY_DATE_LINE}.`);
    const dateLabel = container.querySelector('label[for="booking-date"]')!;
    expect(dateLabel.parentElement!.contains(line)).toBe(true);
  });

  it('вид «спросить места у оператора» — строка тоже есть', () => {
    const { container } = render(<BookingFormClient tourId={27} basePrice={13000} askSeatsFirst anyDate />);
    expect(container.querySelector('[data-any-date]')!.textContent).toBe(`${ANY_DATE_LINE}.`);
  });

  it('без признака — строки нет', async () => {
    const { container } = render(<BookingFormClient tourId={27} basePrice={13000} />);
    await waitFor(() => expect(container.querySelector('label[for="booking-date"]')).not.toBeNull());
    expect(container.querySelector('[data-any-date]')).toBeNull();
    expect(container.textContent).not.toContain(ANY_DATE_LINE);
  });
});

describe('кабинет оператора: подсказка «Не указано»', () => {
  it('не обещает «даты по запросу» и называет любую дату без сезона', () => {
    const { container } = render(<TourScheduleKind value="" onChange={() => {}} seasonStart="" seasonEnd="" />);
    const text = container.textContent ?? '';
    expect(text).not.toContain('даты по запросу');
    expect(text).toContain('если сезон не записан или прошёл — на любую дату. Места подтверждаете вы.');
  });
});
