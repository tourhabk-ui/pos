/**
 * tests/unit/bookings-create-capacity.test.ts
 *
 * POST /api/hub/bookings/create — гейткипер уважает календарь оператора
 * (унификация моделей вместимости, карта функционала):
 * - нет строки tour_availability на дату → поведение как раньше
 *   (календарь опционален, cap = max_participants);
 * - is_cancelled → 422 DATE_BLOCKED, INSERT не вызывается;
 * - available_slots < max_participants → эффективный cap по календарю.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const clientQueryMock = vi.fn();
vi.mock('@/lib/database', () => ({
  transaction: (cb: (client: { query: (...args: unknown[]) => unknown }) => unknown) =>
    cb({ query: (...args: unknown[]) => clientQueryMock(...args) }),
}));

vi.mock('@/lib/db-pool', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }) },
}));

vi.mock('@/lib/rate-limit', () => ({
  createRateLimiter: () => ({ check: () => true }),
  getTrustedClientIp: () => '10.0.0.1',
}));

vi.mock('@/lib/notifications/operator-booking', () => ({
  notifyNewBooking: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/notifications/email-service', () => ({
  emailService: { sendEmail: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/lib/integrations/uon', () => ({
  createUonRequest: vi.fn().mockResolvedValue(null),
}));
// Токен формы живой: что без него брони нет, судит booking-direct-call-auto-confirm.test.ts (#4477).
vi.mock('@/lib/bookings/form-token', () => ({ claimBookingFormToken: vi.fn(async () => 'ok' as const) }));

import { POST } from '@/app/api/hub/bookings/create/route';
import { OWN_LIVE_BOOKING_SQL } from '@/lib/bookings/reserve';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


const TOUR_ROW = {
  operator_id: 'op-1',
  title: 'Восхождение на Авачинский',
  base_price: 5000,
  max_participants: 10,
  available_slots: null,
  // Однодневный тур: диапазон гейта — ровно одна дата, как и было до 14.09,
  // когда многодневность в этот модуль ещё не приехала.
  multi_day_count: null,
  duration_hours: 8,
};

interface CalendarRow { available_slots: number; is_cancelled: boolean; closed_by?: string | null }

/**
 * Календарь и занятость приходят ОДНИМ запросом по дням диапазона (14.09):
 * раньше их было два — отдельный `FROM tour_availability` и отдельный счёт
 * `already_booked` по равенству дат. Смысл случаев ниже не изменился, поэтому
 * прежние аргументы `calendar`/`alreadyBooked` сохранены и разворачиваются в
 * строку одного дня.
 */
function mockQueries(opts: { calendar: CalendarRow[]; alreadyBooked?: string }) {
  const slot = opts.calendar[0] ?? null;
  const day = {
    date: '2099-01-01',
    occupied: opts.alreadyBooked ?? '0',
    available_slots: slot ? slot.available_slots : null,
    is_cancelled: slot ? slot.is_cancelled : null,
    closed_by: slot ? slot.closed_by ?? null : null,
  };
  clientQueryMock.mockImplementation((sql: string) => {
    if (sql.includes('FROM operator_tours')) return Promise.resolve({ rows: [TOUR_ROW] });
    if (sql.includes('generate_series')) return Promise.resolve({ rows: [day] });
    if (sql.includes('INSERT INTO operator_bookings')) return Promise.resolve({ rows: [{ id: 42 }] });
    // Цена брони считается правилами `tour_pricing_rules` (27.09,
    // lib/tours/honest-price): бронь читает их и занятость даты клиентом ТОЙ
    // ЖЕ транзакции. Правил нет и слота нет — цена остаётся ценой оператора,
    // то есть прежнее поведение этих проверок.
    if (sql.includes('FROM tour_pricing_rules')) return Promise.resolve({ rows: [] });
    // Ступени цены по размеру группы (миграция 1173): у тестового тура их нет.
    if (sql.includes('FROM tour_price_tiers')) return Promise.resolve({ rows: [] });
    if (sql.includes('v_tour_daily_occupancy')) return Promise.resolve({ rows: [] });
    // Повторная бронь того же аккаунта (16.11): живой брони этого человека нет.
    if (sql === OWN_LIVE_BOOKING_SQL) return Promise.resolve({ rows: [] });
    throw new Error('unexpected SQL: ' + sql);
  });
}

function postReq(participants: number): NextRequest {
  const req = new Request('http://localhost/api/hub/bookings/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tour_id: 1,
      tourist_name: 'Иван Иванов',
      tourist_phone: '+79991234567',
      pd_consent: true,
  tourist_email: 'guest@example.com',
      participants_count: participants,
      booking_date: '2099-01-01',
    }),
  });
  (req as unknown as { cookies: { get: () => undefined } }).cookies = { get: () => undefined };
  return req as unknown as NextRequest;
}

function insertCalled(): boolean {
  return clientQueryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO operator_bookings'));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/hub/bookings/create — календарь оператора', () => {
  it('нет строки календаря → бронь проходит, cap = max_participants (как раньше)', async () => {
    mockQueries({ calendar: [] });
    const res = await POST(postReq(2));
    expect(res.status).toBe(200);
    expect(insertCalled()).toBe(true);
  });

  it('дата заблокирована оператором (is_cancelled) → 422 DATE_BLOCKED, INSERT не вызван', async () => {
    mockQueries({ calendar: [{ available_slots: 10, is_cancelled: true }] });
    const res = await POST(postReq(2));
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.error).toContain('закрыл приём заявок');
    // Код отказа — рядом со словами (этап 6б): по нему форма различает отказы.
    expect(json.code).toBe('DATE_BLOCKED');
    expect(json.created).toBe(false);
    expect(insertCalled()).toBe(false);
  });

  it('дату закрыл Ведар (closed_by = platform) → 422 DATE_CLOSED_BY_PLATFORM со своими словами, INSERT не вызван', async () => {
    mockQueries({ calendar: [{ available_slots: 10, is_cancelled: true, closed_by: 'platform' }] });
    const res = await POST(postReq(2));
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.code).toBe('DATE_CLOSED_BY_PLATFORM');
    expect(json.created).toBe(false);
    expect(json.error).toContain('закрыл Ведар по описанию тура — оператор её не закрывал');
    expect(json.error).not.toContain('Оператор закрыл');
    expect(insertCalled()).toBe(false);
  });

  it('календарь ограничивает: available_slots=3 < max_participants=10, занято 2 → 2 участника отклонены', async () => {
    mockQueries({ calendar: [{ available_slots: 3, is_cancelled: false }], alreadyBooked: '2' });
    const res = await POST(postReq(2));
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.error).toContain('Недостаточно мест');
    expect(json.error).not.toMatch(/\d/);
    expect(insertCalled()).toBe(false);
  });

  it('календарь ограничивает, но место есть: занято 2 из 3 → 1 участник проходит', async () => {
    mockQueries({ calendar: [{ available_slots: 3, is_cancelled: false }], alreadyBooked: '2' });
    const res = await POST(postReq(1));
    expect(res.status).toBe(200);
    expect(insertCalled()).toBe(true);
  });

  it('запрос больше лимита календаря → MAX_EXCEEDED с эффективным капом', async () => {
    mockQueries({ calendar: [{ available_slots: 3, is_cancelled: false }] });
    const res = await POST(postReq(5));
    const json = await res.json();

    expect(res.status).toBe(422);
    expect(json.error).toContain('Превышено максимальное число участников');
    expect(json.error).not.toMatch(/\d/);
    expect(insertCalled()).toBe(false);
  });
});
