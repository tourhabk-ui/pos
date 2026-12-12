/**
 * «Число мест назвал Ведар» — кабинет оператора на сайте (метка 1543, план
 * броней, пункт 0.8, сторона оператора).
 *
 * Оператору число мест не прячем: это места его тура. На дате с меткой рядом
 * с числом — пометка `VEDAR_SEATS_OPERATOR_TAG`, под списком — одно
 * объяснение `VEDAR_SEATS_OPERATOR_NOTE`; на дате оператора — ни пометки, ни
 * объяснения. Четыре экрана — рендером с ответом их роута: расписание тура,
 * календарь (ячейка месяца, легенда, панель дня), ближайшие выезды на главной
 * кабинета, свободные даты. Что роуты отдают метку с настоящей базы — сцена
 * «кабинет оператора на сайте» в tests/integration/tour-dates-open.pg.test.ts.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import React from 'react';

import { VEDAR_SEATS_OPERATOR_NOTE, VEDAR_SEATS_OPERATOR_TAG } from '@/lib/tours/seats-origin';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ id: '51' }),
  usePathname: () => '/hub/operator',
  useSearchParams: () => new URLSearchParams(),
}));

import EditTourClient from '@/app/hub/operator/tours/[id]/_EditTourClient';
import CalendarPageClient from '@/app/hub/operator/calendar/_CalendarPageClient';
import OperatorDashboardClient from '@/app/hub/operator/_OperatorDashboardClient';
import FreeDatesPanel from '@/app/hub/operator/calendar/_FreeDatesPanel';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

/** Ответ по началу адреса; остальное — отказ (карточки рядом — не предмет). */
function serve(routes: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
    const u = String(url);
    const hit = Object.keys(routes).find((k) => u.startsWith(k));
    return hit ? json(routes[hit]) : json({ success: false }, 404);
  }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('слова оператору', () => {
  it('пометка и объяснение называют Ведара и то, что делать, если число другое', () => {
    expect(VEDAR_SEATS_OPERATOR_TAG).toBe('число назвал Ведар');
    expect(VEDAR_SEATS_OPERATOR_NOTE).toContain(`«${VEDAR_SEATS_OPERATOR_TAG}»`);
    expect(VEDAR_SEATS_OPERATOR_NOTE).toMatch(/поставил Ведар по вместимости тура, а не вы/);
    expect(VEDAR_SEATS_OPERATOR_NOTE).toMatch(/в расписании тура/);
    // То же число метку не снимает (триггер 1543 судит смену числа) — слова
    // этого не обещают и говорят прямо (ревью B2-3a).
    expect(VEDAR_SEATS_OPERATOR_NOTE).toMatch(/То же число пометку не снимает\./);
    // Кто открыл дату, слова не говорят: закрыть и снова открыть её может
    // оператор, а число остаётся Ведара.
    expect(VEDAR_SEATS_OPERATOR_NOTE).not.toMatch(/открыл/);
  });
});

describe('расписание тура в кабинете', () => {
  const TOUR = {
    id: '51', title: 'Сплав по Быстрой', short_description: null, description: null,
    location_type: 'river', activity_type: 'rafting', location_name: 'Быстрая',
    latitude: null, longitude: null, base_price: 15000, price_old: null, price_unit: 'per_person',
    max_participants: 8, min_participants: null, duration_hours: 8, duration_type: 'day', multi_day_count: null,
    season_start: '2099-06-01', season_end: '2099-09-30', seasonal_only: false, difficulty: null, weather_dependent: true,
    is_active: true, is_published: true, included: [], not_included: [], what_to_bring: [],
    cancellation_policy: null, pickup_type: null, pickup_details: null,
    photos: [], tour_image: null, program: null, safety_notes: null, video_clips: [],
    photo_credits: {}, on_storefront: true, schedule_kind: 'departures',
  };
  const slot = (id: string, date: string, slots: number, vedar: boolean | undefined) => ({
    id, date, available_slots: slots, booked_slots: 1, base_price_override: null, ...(vedar === undefined ? {} : { vedar_seats: vedar }),
  });
  const serveTour = (data: unknown[]) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes('/availability')) return json({ success: true, data, closed_days: [] });
      if (u.includes('/api/hub/operator/tours/51')) return json({ success: true, data: TOUR });
      return json({ success: false }, 404);
    }));
  };
  const rowOf = (text: RegExp) => screen.getAllByText(text)[0]!.closest('div.flex.items-center.gap-3') as HTMLElement;

  it('дата Ведара — число и пометка, дата оператора — только число; объяснение одно под списком', async () => {
    serveTour([slot('a', '2099-07-10', 8, true), slot('b', '2099-07-12', 5, false), slot('c', '2099-07-14', 6, undefined)]);
    render(<EditTourClient />);
    await screen.findByText('1/8 мест');
    expect(within(rowOf(/^1\/8 мест$/)).getByTestId('vedar-seats-tag').textContent).toBe(VEDAR_SEATS_OPERATOR_TAG);
    expect(within(rowOf(/^1\/5 мест$/)).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(within(rowOf(/^1\/6 мест$/)).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.getAllByTestId('vedar-seats-tag')).toHaveLength(1);
    expect(screen.getByTestId('vedar-seats-note').textContent).toBe(VEDAR_SEATS_OPERATOR_NOTE);
  });

  it('дат Ведара нет — ни пометки, ни объяснения', async () => {
    serveTour([slot('b', '2099-07-12', 5, false)]);
    render(<EditTourClient />);
    await screen.findByText('1/5 мест');
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });
});

describe('календарь кабинета', () => {
  // Часы стоят: «сегодня» — 15 июля 2099, 16-е того же месяца впереди и
  // открыто для нажатия. Подделан только Date — таймеры ожидания настоящие.
  const freeze = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2099, 6, 15, 12));
  };
  const av = (tour: string, slots: number, booked: number, vedar: boolean) => ({
    tour_id: tour, tour_title: tour, available_slots: slots, booked_slots: booked, weather_status: 'ok', is_cancelled: false, vedar_seats: vedar,
  });
  const serveMonth = (byDate: Record<string, unknown[]>) => serve({
    '/api/hub/operator/me': { success: true, data: { kind: 'owner', perms: { can_edit_prices: true, can_cancel_bookings: true } } },
    '/api/hub/operator/bookings-calendar': {
      success: true, bookings_by_date: {}, availability_by_date: byDate,
      summary: { total: 0, new: 0, confirmed: 0, completed: 0, cancelled: 0, revenue: 0 }, money_hidden: false,
    },
  });
  const cellOf = (container: HTMLElement, day: number) =>
    [...container.querySelectorAll('button')].find((b) => b.querySelector('span')?.textContent === String(day))!;

  it('сноска и пометка — у дня с датой Ведара; соседний день с датами оператора — без них, легенда одна на месяц', async () => {
    freeze();
    serveMonth({
      '2099-07-15': [av('Тур Ведара', 8, 2, true), av('Тур оператора', 5, 1, false)],
      '2099-07-16': [av('Второй тур оператора', 6, 1, false)],
    });
    const { container } = render(<CalendarPageClient />);
    await waitFor(() => expect(screen.getByText('Всего')).toBeTruthy());
    const cell15 = cellOf(container, 15);
    const cell16 = cellOf(container, 16);
    expect(cell15.textContent).toContain('3/13');
    expect(within(cell15).getByTestId('vedar-seats-mark').textContent).toBe('*');
    expect(cell16.textContent).toContain('1/6');
    expect(within(cell16).queryByTestId('vedar-seats-mark')).toBeNull();
    expect(container.querySelectorAll('[data-testid="vedar-seats-mark"]')).toHaveLength(1);
    expect(screen.getByTestId('vedar-seats-legend').textContent).toMatch(/назвал Ведар, а не вы/);

    fireEvent.click(cell15);
    await waitFor(() => expect(screen.getByText('Тур Ведара')).toBeTruthy());
    const rowV = screen.getByText('Тур Ведара').parentElement!;
    const rowO = screen.getByText('Тур оператора').parentElement!;
    expect(within(rowV).getByText('2/8')).toBeTruthy();
    expect(within(rowV).getByTestId('vedar-seats-tag').textContent).toBe(VEDAR_SEATS_OPERATOR_TAG);
    expect(within(rowO).getByText('1/5')).toBeTruthy();
    expect(within(rowO).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.getByTestId('vedar-seats-note').textContent).toBe(VEDAR_SEATS_OPERATOR_NOTE);

    // День только с датами оператора: в панели ни пометки, ни объяснения,
    // хотя в месяце дата Ведара есть.
    fireEvent.click(cell16);
    await waitFor(() => expect(screen.getByText('Второй тур оператора')).toBeTruthy());
    expect(screen.queryByText('Тур Ведара')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });

  it('дат Ведара в месяце нет — ни сноски, ни легенды, ни пометки, ни объяснения', async () => {
    freeze();
    serveMonth({ '2099-07-15': [av('Тур оператора', 5, 1, false)] });
    const { container } = render(<CalendarPageClient />);
    await waitFor(() => expect(screen.getByText('Всего')).toBeTruthy());
    const cell = cellOf(container, 15);
    expect(cell.textContent).toContain('1/5');
    expect(within(cell).queryByTestId('vedar-seats-mark')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-legend')).toBeNull();
    fireEvent.click(cell);
    await waitFor(() => expect(screen.getByText('Тур оператора')).toBeTruthy());
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });
});

describe('ближайшие выезды на главной кабинета', () => {
  const DASH = (upcoming: unknown[]) => ({
    moneyHidden: true,
    metrics: {
      totalTours: 0, activeTours: 0, totalBookings: 0, pendingBookings: 0,
      confirmedBookings: 0, completedBookings: 0, cancelledBookings: 0,
      totalRevenue: null, monthlyRevenue: null, paidRevenue: null, paidRevenueMonth: null,
      averageRating: null, totalReviews: 0, newLeadsToday: 0, newLeadsWeek: 0, unprocessedLeads: 0,
    },
    recentBookings: [], topTours: [], revenueChart: [], bookingsChart: [], upcomingTours: upcoming,
  });
  const up = (name: string, capacity: number, vedar: boolean | undefined) => ({
    tourId: name, tourName: name, date: '2099-07-10', bookingsCount: 2, capacity, ...(vedar === undefined ? {} : { vedarSeats: vedar }),
  });
  const cardOf = (name: string) => screen.getByText(name).parentElement as HTMLElement;

  it('выезд на дате Ведара — число и пометка, на дате оператора — только число; объяснение одно', async () => {
    serve({ '/api/operator/dashboard': { success: true, data: DASH([up('Тур Ведара', 8, true), up('Тур оператора', 5, false), up('Старый ответ', 6, undefined)]) } });
    render(<OperatorDashboardClient />);
    await screen.findByText('Тур Ведара');
    expect(within(cardOf('Тур Ведара')).getByText(/2\/8/)).toBeTruthy();
    expect(within(cardOf('Тур Ведара')).getByTestId('vedar-seats-tag').textContent).toBe(`· ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(within(cardOf('Тур оператора')).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(within(cardOf('Старый ответ')).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.getByTestId('vedar-seats-note').textContent).toBe(VEDAR_SEATS_OPERATOR_NOTE);
  });

  it('выездов на датах Ведара нет — объяснения нет', async () => {
    serve({ '/api/operator/dashboard': { success: true, data: DASH([up('Тур оператора', 5, false)]) } });
    render(<OperatorDashboardClient />);
    await screen.findByText('Тур оператора');
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });
});

describe('свободные даты (вкладка календаря)', () => {
  // Поля — как отдаёт GET /api/operator/calendar; группа тура по умолчанию не ограничивает.
  const a = (tourId: string, date: string, remaining: number, vedar: boolean, closed = false,
    over: { availableSlots?: number; bookedSpots?: number; maxGroupSize?: number | null } = {}) => ({
    tourId, date, availableSlots: over.availableSlots ?? remaining, bookedSpots: over.bookedSpots ?? 0,
    maxGroupSize: over.maxGroupSize ?? null, remainingSlots: remaining, vedarSeats: vedar, isCancelled: closed,
  });
  const servePanel = (availability: unknown[]) => serve({
    '/api/hub/operator/me': { success: true, data: { kind: 'owner', perms: { can_edit_prices: true, can_cancel_bookings: true } } },
    '/api/hub/operator/tours': { success: true, data: [{ id: 1, title: 'Все даты Ведара' }, { id: 2, title: 'Часть дат Ведара' }, { id: 3, title: 'Даты оператора' }] },
    '/api/operator/calendar': { success: true, data: { availability } },
  });
  const rowOf = (title: string) => screen.getByText(title).closest('div.flex.items-center.gap-3') as HTMLElement;

  it('у тура только с датами Ведара — пометка; с частью — «часть дат»; без них — ничего; объяснение одно', async () => {
    servePanel([
      a('1', '2099-07-10', 8, true), a('1', '2099-07-11', 8, true),
      a('2', '2099-07-10', 6, true), a('2', '2099-07-12', 4, false),
      // Дата Ведара без свободных мест в сумму и в счёт дней не входит.
      a('3', '2099-07-10', 5, false), a('3', '2099-07-11', 0, true),
    ]);
    render(<FreeDatesPanel />);
    await screen.findByText('Все даты Ведара');
    // Над пометкой — сумма свободных мест; пометка называет даты, а не эту сумму.
    expect(within(rowOf('Все даты Ведара')).getByText('свободно 16')).toBeTruthy();
    expect(within(rowOf('Все даты Ведара')).getByTestId('vedar-seats-tag').textContent).toBe(`на всех датах всего мест — ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(within(rowOf('Часть дат Ведара')).getByText('свободно 10')).toBeTruthy();
    expect(within(rowOf('Часть дат Ведара')).getByTestId('vedar-seats-tag').textContent).toBe(`на 1 из 2 дат всего мест — ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(within(rowOf('Даты оператора')).getByText('свободно 5')).toBeTruthy();
    expect(within(rowOf('Даты оператора')).queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.getByTestId('vedar-seats-note').textContent).toBe(VEDAR_SEATS_OPERATOR_NOTE);
  });

  it('дат Ведара нет — ни пометки, ни объяснения', async () => {
    servePanel([a('3', '2099-07-10', 5, false)]);
    render(<FreeDatesPanel />);
    await screen.findByText('Даты оператора');
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });

  it('«свободно» — как туристу: не больше группы тура и за вычетом занятых, а не места календаря минус брони', async () => {
    servePanel([
      // Дата на 12 мест у тура с группой до 8, занято 2: туристу свободно 6, а не 10.
      a('3', '2099-07-10', 10, false, false, { availableSlots: 12, bookedSpots: 2, maxGroupSize: 8 }),
      // Занято всё, что видит турист (8 из 8), хотя календарь говорит «12 − 8 = 4»: даты нет в счёте.
      a('3', '2099-07-11', 4, false, false, { availableSlots: 12, bookedSpots: 8, maxGroupSize: 8 }),
    ]);
    render(<FreeDatesPanel />);
    await screen.findByText('Даты оператора');
    expect(within(rowOf('Даты оператора')).getByText('свободно 6')).toBeTruthy();
    expect(within(rowOf('Даты оператора')).queryByText('свободно 10')).toBeNull();
  });

  it('закрытая дата Ведара не на продаже — ни в счёт мест, ни в пометку, ни в объяснение (ревью B2-3a)', async () => {
    servePanel([
      // Оператор закрыл все даты Ведара и открыл свою — закрытие места не
      // трогает, и метка у закрытых дат остаётся.
      a('2', '2099-07-10', 6, true, true), a('2', '2099-07-11', 6, true, true), a('2', '2099-07-12', 4, false),
    ]);
    render(<FreeDatesPanel />);
    await screen.findByText('Часть дат Ведара');
    expect(within(rowOf('Часть дат Ведара')).getByText('свободно 4')).toBeTruthy();
    expect(screen.queryByTestId('vedar-seats-tag')).toBeNull();
    expect(screen.queryByTestId('vedar-seats-note')).toBeNull();
  });
});
