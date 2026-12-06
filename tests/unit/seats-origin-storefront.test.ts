/**
 * Дата, которую открыл Ведар, а не оператор (метка 1543, план броней, пункт
 * 0.8, часть «витрины и публичные API»): число мест на ней не уходит ни в
 * браузер, ни в публичный ответ — вместо него слова из lib/tours/seats-origin.
 *
 * Судит вызов на подменённой базе — каждое место, где число уходило:
 *  - карточка маршрута (сборка для страницы и /api/routes/[id]);
 *  - календарь /calendar: месяц и день;
 *  - /api/tours/[id]/availability, /api/public/now, маршруты компании;
 *  - поиск туров в кабинете агента-партнёра;
 *  - текст отказа гейта брони («Доступно: N»).
 * Число на дате без метки остаётся, и решение гейта от метки не зависит.
 * Кнопки «Изменить дату» в чате — tests/unit/my-trip-date.test.ts; страницы
 * рендером — seats-origin-storefront-render.test.tsx; SQL на настоящей базе —
 * сцена «число мест назвал Ведар» в tests/integration/public-tour-gate.pg.test.ts.
 *
 * Не сделано и названо: блок «Свободные места» в промпте Кузьмича
 * (lib/telegram/operator-availability) — файл в зоне §7, правка отдельным PR
 * по слову владельца; сторона оператора и OCTO — следующие части пункта 0.8.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ pool: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => h.pool(...a) } }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => h.db(...a) }));
vi.mock('@/lib/auth/middleware', () => ({
  requireAgent: vi.fn().mockResolvedValue({ userId: 'u-agent', role: 'agent' }),
}));
vi.mock('@/lib/planner/intelligence', async (orig) => ({
  ...(await orig<typeof import('@/lib/planner/intelligence')>()),
  fetchForecastDays: vi.fn().mockResolvedValue({ ok: false, reason: 'подменено в тесте' }),
}));
vi.mock('@/lib/observability/swallowed', () => ({ logSwallowedFailure: vi.fn() }));

import { loadRouteDetail } from '@/lib/routes/route-detail';
import { GET as monthRoute } from '@/app/api/availability/route';
import { GET as dayRoute } from '@/app/api/availability/day/route';
import { GET as tourAvailability } from '@/app/api/tours/[id]/availability/route';
import { GET as publicNow } from '@/app/api/public/now/route';
import { GET as operatorRoutes } from '@/app/api/operators/[slug]/routes/route';
import { GET as findTours } from '@/app/api/agent/find-tours/route';
import { assertDaysOpen, ReserveError, type TourDay } from '@/lib/bookings/reserve';
import {
  SLOTS_ORIGIN_PLATFORM, VEDAR_SEATS_DATE_TEXT, VEDAR_SEATS_SHORT_TEXT, VEDAR_SEATS_TAG, VEDAR_SEATS_TOURIST_NOTE, vedarSeatsWords,
} from '@/lib/tours/seats-origin';

/** Число мест, которое назвал Ведар: его не должно быть ни в одном ответе. */
const VEDAR_N = 47;
const req = (url: string) => new NextRequest(url);

beforeEach(() => { h.pool.mockReset(); h.db.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('слова для витрины', () => {
  it('метка — пометка и строка для формы, без чисел; без метки — null', () => {
    expect(vedarSeatsWords(true)).toEqual({ tag: VEDAR_SEATS_TAG, dateNote: VEDAR_SEATS_DATE_TEXT });
    expect(vedarSeatsWords(false)).toBeNull();
    expect(vedarSeatsWords(null)).toBeNull();
    expect(vedarSeatsWords(undefined)).toBeNull();
    for (const t of [VEDAR_SEATS_TAG, VEDAR_SEATS_DATE_TEXT, VEDAR_SEATS_SHORT_TEXT, VEDAR_SEATS_TOURIST_NOTE]) {
      expect(t).not.toMatch(/\d/);
    }
  });
});

describe('карточка маршрута: ближайшая дата с меткой', () => {
  const ROUTE_ROW = {
    id: 'r-1', route_dedupe_key: 'r', route_id: null, category: 'route', location_type: null,
    activity_type: 'trekking', title: 'Бухты', description: 'Морем', lat: '52.5', lng: '158.0',
    source_url: null, source_name: null, payload: {}, created_at: '2026-01-01', kuzmich_review: null,
    has_real_image: false, kr_id: 'r-1', kr_ark_id: null,
  };
  const offer = (id: number) => ({
    tour_id: id, tour_name: `Тур ${id}`, tour_short_desc: null, tour_price_base: 9000, price_old: null,
    price_unit: 'per_person', tour_duration_hours: 8, duration_type: 'single_day', multi_day_count: null,
    tour_difficulty: 'medium', max_group_size: 10, min_group_size: 1, tour_rating: null, tour_review_count: null,
    included: [], season_start: null, season_end: null, operator_id: `p-${id}`, operator_name: `Компания ${id}`,
    operator_slug: null, operator_rating: null, operator_review_count: null, operator_verified: false,
    tour_image: null, operator_hero_image: null, operator_public: true,
  });
  type Offer = { tourId: number; nextDeparture: string | null; nextSlots: number | null; nextVedarSeats?: unknown; datesState?: string };

  async function offers(vedar: Record<string, boolean>): Promise<Offer[]> {
    h.db.mockImplementation((sql: string) => {
      if (sql.includes('FROM agent_route_knowledge')) return Promise.resolve({ rows: [ROUTE_ROW] });
      if (sql.includes('FROM v_route_marketplace')) return Promise.resolve({ rows: [offer(1), offer(2)] });
      return Promise.resolve({ rows: [] });
    });
    h.pool.mockImplementation((sql: string, params?: unknown[]) => {
      if (sql.includes('nearest_free_vedar')) {
        const ids = (params?.[0] as string[]) ?? [];
        return Promise.resolve({ rows: ids.map((id) => ({
          id, nearest_free_date: '2027-07-18', nearest_free_seats: vedar[id] ? VEDAR_N : 3, nearest_free_vedar: vedar[id] === true,
        })) });
      }
      return Promise.resolve({ rows: [] });
    });
    const r = (await loadRouteDetail('r-1', { explain: false, countView: false })) as unknown as { data?: { offers?: Offer[] }; offers?: Offer[] };
    return (r.data ?? r).offers ?? [];
  }

  it('дата с меткой — числа нет, есть слова; дата оператора — число как прежде', async () => {
    const list = await offers({ '1': true });
    const marked = list.find((o) => o.tourId === 1)!;
    const plain = list.find((o) => o.tourId === 2)!;
    expect(marked.nextDeparture).toBe('2027-07-18');
    expect(marked.nextSlots).toBeNull();
    expect(marked.nextVedarSeats).toEqual({ tag: VEDAR_SEATS_TAG, dateNote: VEDAR_SEATS_DATE_TEXT });
    expect(JSON.stringify(marked)).not.toContain(String(VEDAR_N));
    expect(plain.nextSlots).toBe(3);
    expect(plain.nextVedarSeats).toBeNull();
  });

  it('метка не меняет порядок карточек: тот же итог с меткой и без', async () => {
    const a = (await offers({})).map((o) => o.tourId);
    const b = (await offers({ '1': true, '2': true })).map((o) => o.tourId);
    expect(b).toEqual(a);
  });
});

describe('календарь /calendar', () => {
  it('месяц: в дне есть тур с меткой — суммы мест нет; день без метки — сумма', async () => {
    h.pool.mockImplementation((sql: string) => {
      if (sql.includes('GROUP BY ta.date')) {
        return Promise.resolve({ rows: [
          { date: '2099-07-18', tour_count: '2', free_slots: String(VEDAR_N + 4), vedar_seats: true, price_from: '9000', activities: ['boat'], operators: '2' },
          { date: '2099-07-19', tour_count: '1', free_slots: '4', vedar_seats: false, price_from: '9000', activities: ['boat'], operators: '1' },
        ] });
      }
      return Promise.resolve({ rows: [] });
    });
    const body = await (await monthRoute(req('http://localhost/api/availability?month=2099-07'))).json() as { days: Array<{ date: string; freeSlots: number | null }> };
    expect(body.days.map((d) => [d.date, d.freeSlots])).toEqual([['2099-07-18', null], ['2099-07-19', 4]]);
    expect(JSON.stringify(body)).not.toContain(String(VEDAR_N + 4));
    expect(String(h.pool.mock.calls[0]![0])).toMatch(/BOOL_OR\(ta\.slots_origin IS NOT DISTINCT FROM 'platform_capacity'\)/);
  });

  it('день: у тура с меткой нет ни одного из трёх чисел, есть слова и предел группы', async () => {
    const row = (id: string, vedar: boolean) => ({
      tour_id: id, title: `Тур ${id}`, description: null, activity_type: 'boat', location_name: null,
      base_price: '9000', price_override: null, price_unit: 'per_person', duration_hours: '8', duration_type: null,
      max_participants: 12, min_participants: 1, group_size_unlimited: false,
      available_slots: vedar ? VEDAR_N : 10, booked_slots: 2, free_slots: vedar ? VEDAR_N - 2 : 8, vedar_seats: vedar,
      weather_status: 'ok', operator_id: 'p1', operator_name: 'Компания', operator_verified: true,
      operator_slug: null, operator_public: null, operator_rating: null, operator_review_count: 0, tags: [],
    });
    h.pool.mockResolvedValueOnce({ rows: [row('1', true), row('2', false)] });
    const body = await (await dayRoute(req('http://localhost/api/availability/day?date=2099-07-18'))).json() as {
      tours: Array<{ tourId: number; availableSlots: number | null; bookedSlots: number | null; freeSlots: number | null; maxParticipants: number; vedarSeats: unknown }>;
    };
    const t1 = body.tours.find((t) => t.tourId === 1)!;
    const t2 = body.tours.find((t) => t.tourId === 2)!;
    expect([t1.availableSlots, t1.bookedSlots, t1.freeSlots]).toEqual([null, null, null]);
    expect(t1.vedarSeats).toEqual({ tag: VEDAR_SEATS_TAG, dateNote: VEDAR_SEATS_DATE_TEXT });
    expect(t1.maxParticipants).toBe(12);
    expect(JSON.stringify(t1)).not.toMatch(new RegExp(`\\b(${VEDAR_N}|${VEDAR_N - 2})\\b`));
    expect([t2.availableSlots, t2.bookedSlots, t2.freeSlots]).toEqual([10, 2, 8]);
    expect(t2.vedarSeats).toBeNull();
  });
});

describe('/api/tours/[id]/availability', () => {
  it('дата с меткой — spotsLeft null и слова; дата без метки и без строки календаря — число', async () => {
    h.db.mockImplementation((sql: string) => {
      if (sql.includes('FROM operator_tours')) {
        return Promise.resolve({ rows: [{ id: 51, name: 'Бухты', max_group_size: VEDAR_N, min_group_size: 1, price: '9000', is_active: true, season_start: null, season_end: null, duration_type: null, duration_hours: null, multi_day_count: null }] });
      }
      if (sql.includes('slots_origin')) {
        return Promise.resolve({ rows: [{ d: '2099-07-18', closed: false, vedar: true }, { d: '2099-07-19', closed: false, vedar: false }] });
      }
      if (sql.includes('date_series')) {
        return Promise.resolve({ rows: ['2099-07-18', '2099-07-19', '2099-07-20'].map((d) => ({ date: d, booked: 0, max_capacity: VEDAR_N, spots_left: String(VEDAR_N), status: 'available' })) });
      }
      return Promise.resolve({ rows: [] });
    });
    const res = await tourAvailability(req('http://localhost/api/tours/51/availability?startDate=2099-07-18&endDate=2099-07-20'), { params: Promise.resolve({ id: '51' }) });
    const body = await res.json() as { data: { availability: Array<{ date: string; available: boolean; spotsLeft: number | null; seatsNote?: string }> } };
    const by = new Map(body.data.availability.map((a) => [a.date, a]));
    expect(by.get('2099-07-18')).toMatchObject({ available: true, spotsLeft: null, seatsNote: VEDAR_SEATS_TAG });
    // Дата оператора и дата без строки календаря — прежнее правило, без пометки.
    expect(by.get('2099-07-19')).toMatchObject({ available: true, spotsLeft: VEDAR_N });
    expect(by.get('2099-07-19')!.seatsNote).toBeUndefined();
    expect(by.get('2099-07-20')!.seatsNote).toBeUndefined();
  });
});

describe('/api/public/now: ближайший выезд', () => {
  it('выезд на дате с меткой — slots null и слова; без метки — число', async () => {
    h.pool.mockResolvedValueOnce({ rows: [{ departure_date: '2099-07-18', tour_name: 'Бухты', operator_name: 'Лагуна', available_slots: VEDAR_N, vedar_seats: true }] });
    const marked = await (await publicNow()).json() as { data: { nextDeparture: { slots: number | null; seatsNote?: string } | null } };
    expect(marked.data.nextDeparture).toMatchObject({ slots: null, seatsNote: VEDAR_SEATS_TAG });
    expect(JSON.stringify(marked.data.nextDeparture)).not.toContain(String(VEDAR_N));

    h.pool.mockResolvedValueOnce({ rows: [{ departure_date: '2099-07-18', tour_name: 'Бухты', operator_name: 'Компания', available_slots: 5, vedar_seats: false }] });
    const plain = await (await publicNow()).json() as { data: { nextDeparture: { slots: number | null; seatsNote?: string } | null } };
    expect(plain.data.nextDeparture?.slots).toBe(5);
    expect(plain.data.nextDeparture?.seatsNote).toBeUndefined();
  });
});

describe('/api/operators/[slug]/routes: ближайший выезд маршрута', () => {
  it('дата с меткой — nextSlots null и слова; без метки — число вьюхи', async () => {
    const row = (id: number, vedar: boolean | null) => ({
      id, title: `Маршрут ${id}`, category: 'route', description: '', lat: null, lng: null, difficulty: null,
      duration_days: null, tour_name: 'Тур', tour_price_base: '9000', price_old: null, price_unit: 'per_person',
      tour_duration_hours: null, duration_type: null, multi_day_count: null, tour_image: null, operator_hero_image: null,
      next_departure_date: '2099-07-18', next_departure_slots: vedar ? VEDAR_N : 6, next_departure_vedar: vedar,
    });
    h.pool.mockResolvedValueOnce({ rows: [row(1, true), row(2, false), row(3, null)] });
    const res = await operatorRoutes(req('http://localhost/api/operators/laguna/routes'), { params: Promise.resolve({ slug: 'laguna' }) });
    const body = await res.json() as { data: Array<{ id: number; nextSlots: number | null; nextSeatsNote?: string }> };
    const by = new Map(body.data.map((r) => [r.id, r]));
    expect(by.get(1)).toMatchObject({ nextSlots: null, nextSeatsNote: VEDAR_SEATS_TAG });
    expect(JSON.stringify(by.get(1))).not.toContain(String(VEDAR_N));
    expect(by.get(2)).toMatchObject({ nextSlots: 6 });
    expect(by.get(2)!.nextSeatsNote).toBeUndefined();
    // Строки календаря нет (метка не прочиталась соединением) — прежнее число, без пометки.
    expect(by.get(3)).toMatchObject({ nextSlots: 6 });
  });
});

describe('/api/agent/find-tours: кабинет агента-партнёра', () => {
  const row = (id: number, vedar: boolean) => ({
    tour_id: id, title: `Тур ${id}`, description: null, activity_type: 'boat', duration_hours: 8, max_participants: 12,
    difficulty: null, season_start: null, season_end: null, operator_id: 'p1', operator_name: 'Компания', operator_phone: null,
    available_date: '2099-07-18', available_spots: vedar ? VEDAR_N : 5, vedar_seats: vedar, price: '9000', price_unit: 'per_person',
    multi_day_count: null, any_day_open: false,
  });

  it('строка с меткой — без числа, со словами; объяснение одно; служебной метки в ответе нет', async () => {
    h.db.mockResolvedValueOnce({ rows: [row(1, true), row(2, false), row(3, true)] });
    const body = await (await findTours(req('http://localhost/api/agent/find-tours?date=2099-07-18&group_size=2'))).json() as {
      data: Array<Record<string, unknown>>; meta: { seats_note_explain?: string };
    };
    const by = new Map(body.data.map((r) => [r.tour_id, r]));
    expect(by.get(1)).toMatchObject({ available_spots: null, seats_note: VEDAR_SEATS_TAG, max_participants: 12 });
    expect(by.get(3)).toMatchObject({ available_spots: null, seats_note: VEDAR_SEATS_TAG });
    expect(by.get(2)).toMatchObject({ available_spots: 5 });
    expect(by.get(2)).not.toHaveProperty('seats_note');
    for (const r of body.data) expect(r).not.toHaveProperty('vedar_seats');
    expect(JSON.stringify(body.data)).not.toContain(String(VEDAR_N));
    expect(body.meta.seats_note_explain).toBe(VEDAR_SEATS_TOURIST_NOTE);
    // Отбор по группе — прежний: гейт брони считает места тем же числом.
    expect(String(h.db.mock.calls[0]![0])).toMatch(/- occ\.taken\) >= \$3/);
  });

  it('меток нет — объяснения нет', async () => {
    h.db.mockResolvedValueOnce({ rows: [row(2, false)] });
    const body = await (await findTours(req('http://localhost/api/agent/find-tours?date=2099-07-18'))).json() as { meta: Record<string, unknown> };
    expect(body.meta).not.toHaveProperty('seats_note_explain');
  });
});

describe('гейт брони: текст отказа на дате с меткой', () => {
  const day = (over: Partial<TourDay>): TourDay => ({ date: '2099-07-18', occupied: '6', available_slots: 8, is_cancelled: false, ...over });
  const refusal = (d: TourDay, participants: number): ReserveError | null => {
    try {
      assertDaysOpen([d], { participants, maxParticipants: 8, durationDays: 1 });
      return null;
    } catch (e) {
      if (e instanceof ReserveError) return e;
      throw e;
    }
  };

  it('места не хватает — отказ тот же, но без «Доступно: N»; без метки — с числом', () => {
    const marked = refusal(day({ slots_origin: SLOTS_ORIGIN_PLATFORM }), 4);
    const plain = refusal(day({ slots_origin: null }), 4);
    expect(marked?.code).toBe('NO_SLOTS');
    expect(plain?.code).toBe('NO_SLOTS');
    expect(marked?.message).toBe(`Недостаточно мест на эту дату. ${VEDAR_SEATS_SHORT_TEXT}`);
    expect(marked?.message).not.toMatch(/\d/);
    expect(plain?.message).toBe('Недостаточно мест на эту дату. Доступно: 2, запрашивается: 4.');
  });

  it('решение гейта от метки не зависит: группа входит — нет отказа, мест нет — «Нет свободных мест»', () => {
    expect(refusal(day({ slots_origin: SLOTS_ORIGIN_PLATFORM }), 2)).toBeNull();
    const full = refusal(day({ slots_origin: SLOTS_ORIGIN_PLATFORM, occupied: '8' }), 1);
    expect(full?.code).toBe('NO_SLOTS');
    expect(full?.message).toBe('Нет свободных мест на эту дату.');
  });

  it('многодневный тур — дата названа, числа мест нет', () => {
    let msg = '';
    try {
      assertDaysOpen([day({ date: '2099-07-17', occupied: '0' }), day({ slots_origin: SLOTS_ORIGIN_PLATFORM })], { participants: 4, maxParticipants: 8, durationDays: 2 });
    } catch (e) { msg = e instanceof Error ? e.message : ''; }
    expect(msg).toBe(`Недостаточно мест на 2099-07-18. ${VEDAR_SEATS_SHORT_TEXT}`);
  });
});
