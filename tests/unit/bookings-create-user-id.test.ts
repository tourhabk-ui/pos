/**
 * tests/unit/bookings-create-user-id.test.ts
 *
 * POST /api/hub/bookings/create — booking-БАГ: user_id никогда не проставлялся
 * при создании брони, из-за чего lib/recommendations/engine.ts всегда получал
 * пустую историю и показывал одинаковый fallback всем пользователям.
 * Контракт: user_id брони — аккаунт сессии. Гостевого чек-аута нет с 14.12
 * (вход обязателен, tests/unit/lead-login-gate.test.ts).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const clientQueryMock = vi.fn();
vi.mock('@/lib/database', () => ({
  transaction: (cb: (client: { query: (...args: unknown[]) => unknown }) => unknown) =>
    cb({ query: (...args: unknown[]) => clientQueryMock(...args) }),
}));

const poolQueryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...args: unknown[]) => poolQueryMock(...args) },
}));

const rateCheckMock = vi.fn(() => true);
vi.mock('@/lib/rate-limit', () => ({
  createRateLimiter: () => ({ check: (ip: string) => rateCheckMock(ip) }),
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
  available_slots: 10,
};

function mockHappyPathQueries() {
  clientQueryMock.mockImplementation((sql: string) => {
    if (sql.includes('FROM operator_tours')) return Promise.resolve({ rows: [TOUR_ROW] });
    // Календарь и занятость приходят одним запросом по дням диапазона (14.09).
    // Календарь не заполнен, занятости нет — свободный день.
    if (sql.includes('generate_series')) {
      return Promise.resolve({ rows: [{ date: '2099-01-01', occupied: '0', available_slots: null, is_cancelled: null }] });
    }
    if (sql.includes('INSERT INTO operator_bookings')) return Promise.resolve({ rows: [{ id: 42 }] });
    // Цена брони считается правилами `tour_pricing_rules` (27.09,
    // lib/tours/honest-price): бронь читает их и занятость даты клиентом ТОЙ
    // ЖЕ транзакции. Правил нет и слота нет — цена остаётся ценой оператора,
    // то есть прежнее поведение этих проверок.
    if (sql.includes('FROM tour_pricing_rules')) return Promise.resolve({ rows: [] });
    // Ступени цены по размеру группы (миграция 1173): у тестового тура их нет.
    if (sql.includes('FROM tour_price_tiers')) return Promise.resolve({ rows: [] });
    if (sql.includes('v_tour_daily_occupancy')) return Promise.resolve({ rows: [] });
    // Повторная бронь того же аккаунта (слово владельца 16.11): живой брони
    // этого человека на тот же тур и день в сцене нет.
    if (sql === OWN_LIVE_BOOKING_SQL) return Promise.resolve({ rows: [] });
    throw new Error('unexpected SQL: ' + sql);
  });
  poolQueryMock.mockResolvedValue({ rows: [{ name: 'Operator', telegram_chat_id: null, max_chat_id: null, uon_api_key: null }] });
}

function postReq(body: unknown, headers: Record<string, string> = {}): NextRequest {
  const req = new Request('http://localhost/api/hub/bookings/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  // NextRequest augments Request with .cookies — plain Request doesn't have it.
  (req as unknown as { cookies: { get: () => undefined } }).cookies = { get: () => undefined };
  return req as unknown as NextRequest;
}

const VALID_BODY = {
  tour_id: 1,
  tourist_name: 'Иван Иванов',
  tourist_phone: '+79991234567',
  pd_consent: true,
  tourist_email: 'guest@example.com',
  participants_count: 2,
  booking_date: '2099-01-01',
};


/**
 * Значение колонки `user_id` в вызове INSERT — по имени колонки, не по месту
 * в массиве. Позиция параметра менялась (последним стал metadata), и проверка
 * «последний параметр» ловила бы не то поле, продолжая при этом зеленеть.
 */
function insertedValueOf(column: string): unknown {
  const call = clientQueryMock.mock.calls.find(([sql]) =>
    String(sql).includes('INSERT INTO operator_bookings'));
  expect(call, 'INSERT в operator_bookings не вызван').toBeTruthy();
  const [sql, params] = call as [string, unknown[]];

  const columns = /INSERT INTO operator_bookings\s*\(([^)]*)\)/i.exec(sql)?.[1];
  const values  = /VALUES\s*\(([^)]*)\)/i.exec(sql)?.[1];
  expect(columns, 'не разобран список колонок INSERT').toBeTruthy();
  expect(values, 'не разобран список значений INSERT').toBeTruthy();

  const names  = columns!.split(',').map(s => s.trim());
  const slots  = values!.split(',').map(s => s.trim());
  expect(names.length, 'колонок и значений разное число').toBe(slots.length);

  const at = names.indexOf(column);
  expect(at, `колонки ${column} нет в INSERT`).toBeGreaterThanOrEqual(0);
  const n = Number(/^\$(\d+)/.exec(slots[at]!)?.[1]);
  expect(Number.isFinite(n), `значение ${column} — не параметр: ${slots[at]}`).toBe(true);
  return params[n - 1];
}

beforeEach(() => {
  vi.clearAllMocks();
  rateCheckMock.mockReturnValue(true);
  mockHappyPathQueries();
});

describe('POST /api/hub/bookings/create — user_id linkage', () => {
  it('заголовок — подпись канала согласия: форма записана словом из словаря, чужое значение — «api»', async () => {
    const insertParams = (): unknown[] => {
      const call = clientQueryMock.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO operator_bookings'));
      return (call?.[1] as unknown[] | undefined) ?? [];
    };
    for (const [client, source] of [['selection', 'selection'], ['kuzmich', 'kuzmich-page'], ['kuzmich-widget', 'kuzmich-widget']] as const) {
      clientQueryMock.mockClear();
      mockHappyPathQueries();
      const res = await POST(postReq(VALID_BODY, { 'X-Vedar-Client': client }));
      expect(res.status, client).toBe(200);
      expect(insertParams(), client).toContain(source);
    }
    // Строка от клиента в базу как есть не попадает: колонка VARCHAR(64), а
    // подделанный заголовок может быть любым.
    clientQueryMock.mockClear();
    mockHappyPathQueries();
    const spoof = 'x'.repeat(200);
    const res = await POST(postReq(VALID_BODY, { 'X-Vedar-Client': spoof }));
    expect(res.status).toBe(200);
    expect(insertParams()).toContain('api');
    expect(insertParams()).not.toContain(spoof);
  });

  it('вошедший без почты — бронь создаётся: у него есть каналы аккаунта', async () => {
    const { tourist_email: _drop, ...noEmail } = VALID_BODY;
    void _drop;
    const res = await POST(postReq(noEmail));
    expect(res.status).toBe(200);
  });

  it('аккаунт сессии пишется в INSERT', async () => {
    const res = await POST(postReq(VALID_BODY));
    expect(res.status).toBe(200);
    expect(insertedValueOf('user_id')).toBe('u-test');
  });
});
