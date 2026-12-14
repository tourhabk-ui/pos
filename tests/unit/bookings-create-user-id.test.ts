/**
 * tests/unit/bookings-create-user-id.test.ts
 *
 * POST /api/hub/bookings/create — booking-БАГ: user_id никогда не проставлялся
 * при создании брони, из-за чего lib/recommendations/engine.ts всегда получал
 * пустую историю и показывал одинаковый fallback всем пользователям.
 * Контракт: авторизованный юзер → user_id пишется; гость (без токена) →
 * user_id = null, поведение не меняется (гостевой чек-аут остаётся рабочим).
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

// getUserFromRequest (не голый verifyToken) — с P1-фиксом отзыва сессии
// (аудит 28.08) роут сверяет ещё и user_sessions, поэтому мокается сама
// точка входа, а не низкоуровневая verifyToken.
const getUserFromRequestMock = vi.fn();
vi.mock('@/lib/auth/jwt', () => ({
  getUserFromRequest: (req: unknown) => getUserFromRequestMock(req),
}));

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
  it('гость без почты — 400 на поле tourist_email, бронь не создаётся (владелец 04.10)', async () => {
    getUserFromRequestMock.mockResolvedValue(null);
    const { tourist_email: _drop, ...noEmail } = VALID_BODY;
    void _drop;
    const res = await POST(postReq(noEmail));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: 'tourist_email' });
    expect(clientQueryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO operator_bookings'))).toBe(false);
  });

  it('внешний гость без pd_consent — 400 на поле pd_consent, бронь не создаётся (01.11)', async () => {
    getUserFromRequestMock.mockResolvedValue(null);
    const { pd_consent: _drop, ...noConsent } = VALID_BODY;
    void _drop;
    const res = await POST(postReq(noConsent));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: 'pd_consent' });
    expect(clientQueryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO operator_bookings'))).toBe(false);
  });

  it('заголовок своей поверхности больше не пропуск: аноним без галочки — 400 на любой из пяти (06.11)', async () => {
    // До 06.11 X-Vedar-Client пропускал анонима без согласия, и виджет Кузьмича
    // с подборкой /p/[code] писали имя и телефон без галочки; подделать
    // заголовок мог кто угодно.
    getUserFromRequestMock.mockResolvedValue(null);
    const { pd_consent: _drop, ...noConsent } = VALID_BODY;
    void _drop;
    for (const client of ['tour-form', 'cart', 'kuzmich', 'kuzmich-widget', 'selection']) {
      clientQueryMock.mockClear();
      const res = await POST(postReq(noConsent, { 'X-Vedar-Client': client }));
      expect(res.status, client).toBe(400);
      expect(await res.json(), client).toMatchObject({ field: 'pd_consent' });
      expect(clientQueryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO operator_bookings')), client).toBe(false);
    }
  });

  it('заголовок — подпись канала согласия: форма записана словом из словаря, чужое значение — «api»', async () => {
    getUserFromRequestMock.mockResolvedValue(null);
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
    getUserFromRequestMock.mockResolvedValue({ userId: 'user-123', email: 'a@b.com', role: 'tourist' });
    const { tourist_email: _drop, ...noEmail } = VALID_BODY;
    void _drop;
    const res = await POST(postReq(noEmail, { Authorization: 'Bearer faketoken' }));
    expect(res.status).toBe(200);
  });

  it('авторизованный юзер → user_id пишется в INSERT', async () => {
    getUserFromRequestMock.mockResolvedValue({ userId: 'user-123', email: 'a@b.com', role: 'tourist' });

    const res = await POST(postReq(VALID_BODY, { Authorization: 'Bearer faketoken' }));
    expect(res.status).toBe(200);

    expect(insertedValueOf('user_id')).toBe('user-123');
  });

  it('гость без токена → user_id = null, бронь всё равно создаётся', async () => {
    getUserFromRequestMock.mockResolvedValue(null);

    const res = await POST(postReq(VALID_BODY));
    expect(res.status).toBe(200);

    expect(insertedValueOf('user_id')).toBeNull();
  });

  it('невалидный/просроченный/отозванный токен → user_id = null (fail-open, не 401)', async () => {
    // getUserFromRequest сам решает «нет» и для битой подписи, и для
    // валидной подписи с отозванной (signout) сессией — оба случая роуту
    // видны одинаково: null.
    getUserFromRequestMock.mockResolvedValue(null);

    const res = await POST(postReq(VALID_BODY, { Authorization: 'Bearer expired' }));
    expect(res.status).toBe(200);

    expect(insertedValueOf('user_id')).toBeNull();
  });
});
