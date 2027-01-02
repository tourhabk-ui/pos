/**
 * «Даты» в каталоге (01.01.2027): тур подходит, если весь помещается в поездку.
 * Правило — вызовом, экран — рендером; SQL — tests/integration/public-tour-gate.pg.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: async () => false }));
const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: db }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { parseTrip, tourForTrip, tripLabel, tripWindow, type TripTour } from '@/lib/tours/trip-window';
import { GET } from '@/app/api/hub/marketplace/tours/trip/route';
import { NextRequest } from 'next/server';

const TRIP = { from: '2027-07-10', to: '2027-07-20' };
const FIRST = '2027-01-02';
const tour = (over: Partial<TripTour> = {}): TripTour => ({
  duration_type: 'day', multi_day_count: null, duration_hours: 8,
  season_start: '2027-06-01', season_end: '2027-09-30',
  keeps_schedule: true, free: [], closed: [], full: [], ...over,
});
const long = { duration_type: 'multi_day', multi_day_count: 5, duration_hours: null };

describe('tourForTrip — помещается ли тур в поездку', () => {
  it('календарь: первая свободная дата, с которой тур успевает закончиться', () => {
    expect(tourForTrip(tour({ free: ['2027-07-12', '2027-07-15'] }), TRIP, FIRST)).toEqual({ date: '2027-07-12' });
    expect(tourForTrip(tour({ ...long, free: ['2027-07-16'] }), TRIP, FIRST)).toEqual({ date: '2027-07-16' });
    expect(tourForTrip(tour({ ...long, free: ['2027-07-17'] }), TRIP, FIRST)).toBeNull();
  });
  it('день приезда — только если другого выезда в поездку нет', () => {
    expect(tourForTrip(tour({ free: ['2027-07-10', '2027-07-11'] }), TRIP, FIRST)).toEqual({ date: '2027-07-11' });
    expect(tourForTrip(tour({ free: ['2027-07-10'] }), TRIP, FIRST)).toEqual({ date: '2027-07-10' });
    // Вторая дата уже вне сезона: форма заявки её из ссылки не возьмёт.
    expect(tourForTrip(tour({ free: ['2027-07-10', '2027-07-11'], season_end: '2027-07-10' }), TRIP, FIRST)).toEqual({ date: '2027-07-10' });
    expect(tourForTrip(tour({ free: ['2027-07-11'], season_end: '2027-07-10' }), TRIP, FIRST)).toEqual({ date: '2027-07-11' });
  });
  it('календарь без свободных дат в эти дни — не подходит; не знаем, есть ли календарь, — тоже', () => {
    expect(tourForTrip(tour(), TRIP, FIRST)).toBeNull();
    expect(tourForTrip(tour({ keeps_schedule: null }), TRIP, FIRST)).toBeNull();
  });
  it('«в любой день сезона»: строка с местами — не выезд по расписанию', () => {
    expect(tourForTrip(tour({ keeps_schedule: false, free: ['2027-07-12'] }), TRIP, FIRST)).toEqual({ date: null });
    // Вне сезона — только день, который оператор открыл сам.
    const winter = { from: '2027-02-10', to: '2027-02-12' };
    expect(tourForTrip(tour({ keeps_schedule: false, free: ['2027-02-11'] }), winter, FIRST)).toEqual({ date: null });
    expect(tourForTrip(tour({ keeps_schedule: false }), winter, FIRST)).toBeNull();
  });
  it('без календаря — по сезону, дату подтверждает оператор', () => {
    const free = { keeps_schedule: false };
    expect(tourForTrip(tour(free), TRIP, FIRST)).toEqual({ date: null });
    expect(tourForTrip(tour({ ...free, season_start: '2027-08-01' }), TRIP, FIRST)).toBeNull();
    expect(tourForTrip(tour({ ...free, season_start: null, season_end: null }), TRIP, FIRST)).toEqual({ date: null });
  });
  it('сезон прошёл: те же месяцы — можно спросить, другие — нет', () => {
    const past = { keeps_schedule: false, season_start: '2026-07-01', season_end: '2026-09-30' };
    expect(tourForTrip(tour(past), TRIP, FIRST)).toEqual({ date: null });
    expect(tourForTrip(tour(past), { from: '2027-01-10', to: '2027-01-15' }, FIRST)).toBeNull();
  });
  it('закрытые и занятые дни выездом не называются', () => {
    const days = ['2027-07-10', '2027-07-11'];
    const two = { from: days[0], to: days[1] };
    expect(tourForTrip(tour({ keeps_schedule: false, closed: days }), two, FIRST)).toBeNull();
    expect(tourForTrip(tour({ keeps_schedule: false, full: days }), two, FIRST)).toBeNull();
    expect(tourForTrip(tour({ ...long, free: ['2027-07-12'], closed: ['2027-07-14'] }), TRIP, FIRST)).toBeNull();
  });
  it('тур длиннее поездки и поездка, где выезжать уже поздно, — не подходят', () => {
    expect(tourForTrip(tour({ ...long, keeps_schedule: false }), { from: '2027-07-10', to: '2027-07-13' }, FIRST)).toBeNull();
    expect(tourForTrip(tour({ keeps_schedule: false }), TRIP, '2027-07-21')).toBeNull();
  });
});

describe('даты поездки', () => {
  it('перевёрнутые, прошедшие, выдуманные и слишком длинные — не поездка', () => {
    expect(tripWindow('2027-07-10', '2027-07-20', '2027-01-01')).toEqual(TRIP);
    expect(tripWindow('2027-07-20', '2027-07-10', '2027-01-01')).toBeNull();
    expect(tripWindow('2026-07-10', '2026-07-20', '2027-01-01')).toBeNull();
    expect(tripWindow('2027-02-30', '2027-03-02', '2027-01-01')).toBeNull();
    expect(tripWindow('2027-03-01', '2027-06-01', '2027-01-01')).toBeNull();
    expect(tripWindow('2028-07-10', '2028-07-20', '2027-01-01')).toBeNull();
    expect(parseTrip('2027-07-10_2027-07-20', '2027-01-01')).toEqual(TRIP);
    expect(parseTrip("1'_2_3", '2027-01-01')).toBeNull();
  });
  it('подпись — словами', () => {
    expect(tripLabel(TRIP)).toBe('10–20 июля');
    expect(tripLabel({ from: '2027-06-28', to: '2027-07-05' })).toBe('28 июня – 5 июля');
    expect(tripLabel({ from: '2027-07-10', to: '2027-07-10' })).toBe('10 июля');
  });
});

const today = kamchatkaDate(new Date());
const from = shiftDate(today, 30);
const to = shiftDate(today, 40);
const out = shiftDate(today, 33);

describe('GET /api/hub/marketplace/tours/trip', () => {
  const call = (q: string) => GET(new NextRequest(`http://x/api/hub/marketplace/tours/trip?${q}`));
  beforeEach(() => { db.query.mockReset(); });

  it('отдаёт id и дату выезда, без числа мест', async () => {
    db.query.mockResolvedValue({ rows: [
      { id: '1', ...tour({ free: [out] }) },
      { id: '2', ...tour({ keeps_schedule: false, season_start: null, season_end: null }) },
      { id: '3', ...tour() },
    ] });
    const res = await call(`from=${from}&to=${to}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, from, to, tours: { '1': out, '2': null } });
  });
  it('неверные даты — 400 без запроса к базе; отказ базы — 503, а не пустой список', async () => {
    expect((await call(`from=${to}&to=${from}`)).status).toBe(400);
    expect((await call('from=a')).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.query.mockRejectedValue(Object.assign(new Error('нет связи'), { code: '08006' }));
    expect((await call(`from=${from}&to=${to}`)).status).toBe(503);
    expect(log.mock.calls.flat().join(' ')).toContain('SQLSTATE=08006');
    log.mockRestore();
  });
});

type MpTour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];
const card = (id: number, title: string): MpTour => ({
  id, slug: `tour-${id}`, title, description: '', short_description: null, base_price: 1000, price_old: null,
  price_unit: 'per_person', activity_type: 'volcano', location_type: 'volcano', location_name: null, tour_image: null,
  operator_name: 'Оператор', operator_id: 'op', operator_verified: false, operator_slug: 'op', operator_public: true,
  bookings_count: 0, duration_hours: 8, duration_type: 'day', multi_day_count: null, difficulty: null, included: [],
  season_start: null, season_end: null, has_availability: false, nearest_free_date: null,
});
const TOURS = [card(1, 'По заявке'), card(2, 'С датой'), card(3, 'Не подходит')];
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((t) => TOURS.some((x) => x.title === t));

describe('каталог с датами поездки — рендером', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    window.history.replaceState(null, '', '/catalog');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const answer = (trip: () => Promise<unknown>) => fetchMock.mockImplementation((url: unknown) =>
    String(url).includes('/tours/trip') ? trip() : Promise.resolve({ ok: false, status: 401, json: async () => ({}) }));
  const open = () => render(<MarketplaceClient initialTours={TOURS} initialTotal={3} initialKey="" summary={null} />);
  const choose = (a: string, b: string) => {
    fireEvent.click(screen.getByTestId('trip-dates-button'));
    fireEvent.change(screen.getByLabelText('Приезд'), { target: { value: a } });
    fireEvent.change(screen.getByLabelText('Отъезд'), { target: { value: b } });
    fireEvent.click(screen.getByRole('button', { name: 'Показать туры' }));
  };

  it('остаются подходящие, с датой — первыми; ссылка несёт дату, даты — в адресе', async () => {
    answer(async () => ({ ok: true, status: 200, json: async () => ({ tours: { 1: null, 2: out } }) }));
    open();
    choose(from, to);
    await waitFor(() => expect(titles()).toEqual(['С датой', 'По заявке']));
    expect(screen.getByTestId('catalog-order-note').textContent).toContain('туры с открытой датой в эти дни стоят первыми');
    expect(screen.getByTestId('trip-summary').textContent).toContain('1 тур с открытой датой; ещё 1 тур — дату подтвердит оператор');
    expect(screen.getByRole('link', { name: 'С датой' }).getAttribute('href')).toBe(`/catalog/tours/tour-2?date=${out}`);
    expect(screen.getByRole('link', { name: 'По заявке' }).getAttribute('href')).toBe('/catalog/tours/tour-1');
    // Сортировка по цене — выбор человека: о порядке по датам тогда не говорим.
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_asc' } });
    expect(screen.getByTestId('catalog-order-note').textContent).not.toContain('стоят первыми');
    await waitFor(() => expect(window.location.search).toContain(`trip=${from}_${to}`));
    fireEvent.click(screen.getByTestId('trip-dates-button'));
    fireEvent.click(screen.getByRole('button', { name: 'Убрать даты' }));
    await waitFor(() => expect(titles()).toHaveLength(3));
  });
  it('«Назад» из тура: список на даты стоит сразу, без пустого места и нового запроса', async () => {
    const back = shiftDate(to, 1);
    answer(async () => ({ ok: true, status: 200, json: async () => ({ tours: { 1: null, 2: out } }) }));
    open();
    choose(from, back);
    await waitFor(() => expect(titles()).toEqual(['С датой', 'По заявке']));
    await waitFor(() => expect(window.location.search).toContain(`trip=${from}_${back}`));
    cleanup();
    const asked = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/tours/trip')).length;
    const before = asked();
    open();
    expect(titles()).toEqual(['С датой', 'По заявке']);
    expect(asked()).toBe(before);
    // Ответ старше пяти минут — места могли уйти: спрашиваем снова.
    cleanup();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
    open();
    await waitFor(() => expect(asked()).toBe(before + 1));
    now.mockRestore();
  });
  it('даты не загрузились — туры на месте, сбой назван, есть «Повторить»', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    open();
    choose(from, shiftDate(to, 2)); // свои даты: ответ на прошлые помнится
    expect(await screen.findByText(/Даты туров не загрузились/)).toBeTruthy();
    expect(titles()).toHaveLength(3);
    expect(screen.queryByTestId('trip-summary')).toBeNull();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy();
    log.mockRestore();
  });
  it('отъезд раньше приезда — слова под полями, запроса нет', () => {
    answer(async () => ({ ok: true, json: async () => ({ tours: {} }) }));
    open();
    choose(to, from);
    expect(screen.getByRole('alert').textContent).toContain('Отъезд раньше приезда');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/tours/trip'))).toBe(false);
  });
});
