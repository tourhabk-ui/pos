/**
 * Узкие роуты мини-приложения: GET /api/miniapp/my-trip и
 * POST /api/miniapp/voucher (набор v2 Эскиза; решения владельца 06.12).
 *
 * Сторож держит:
 *  - вход — только подписанная initData и только существующий аккаунт по
 *    users.telegram_id / users.max_user_id; аккаунт здесь не создаётся и не
 *    привязывается (ни INSERT, ни UPDATE);
 *  - только свои брони (b.user_id = аккаунт подписи);
 *  - числа участников, сумм и ПД туриста в JSON нет; они только в PDF;
 *  - телефон оператора — только у подтверждённой брони;
 *  - ничего не кэшируется: Cache-Control: private, no-store.
 * Подпись в тесте собрана независимо от модуля — по документации MAX и Telegram.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: db.query }));
const pdf = vi.hoisted(() => ({ gen: vi.fn(async () => Buffer.from('%PDF-1.4 test')) }));
vi.mock('@/lib/pdf/booking-voucher', () => ({ generateBookingVoucherPDF: pdf.gen }));
// Обстановка — без сети: судья отвечает «не проверил» (источники не поднялись).
vi.mock('@/lib/trips/situation-store', () => ({
  liveSources: () => { throw new Error('нет сети в тесте'); },
  situationFor: vi.fn(),
}));

import { GET as myTrip } from '@/app/api/miniapp/my-trip/route';
import { POST as voucher } from '@/app/api/miniapp/voucher/route';
import {
  MINIAPP_BOOKINGS_SQL, MINIAPP_USER_SQL, MINIAPP_VOUCHER_SQL, cleanPhone, loadMiniappTrip, tripState, voucherAllowed,
} from '@/lib/miniapp/my-trip';
import { kamchatkaToday } from '@/lib/seat-requests/core';

const TG_TOKEN = 'tg-test-token-07-12';
const MAX_TOKEN = 'max-test-token-07-12';
const USER_ID = '11111111-2222-3333-4444-555555555555';

function sign(token: string, userId = 4242, authDate = Math.floor(Date.now() / 1000) - 5): string {
  const fields: Record<string, string> = { auth_date: String(authDate), query_id: 'q1', user: JSON.stringify({ id: userId, first_name: 'Тест' }) };
  const line = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', key).update(line).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

let ipSeq = 0;
function req(url: string, init: { headers?: Record<string, string>; method?: string; body?: string } = {}) {
  // Свой адрес на каждый запрос — лимит частоты роута не мешает тестам.
  ipSeq += 1;
  return new Request(url, { ...init, headers: { 'x-real-ip': `10.0.0.${ipSeq % 250}`, 'x-forwarded-for': `10.0.${ipSeq}.1`, ...(init.headers ?? {}) } }) as unknown as import('next/server').NextRequest;
}
const tg = (initData = sign(TG_TOKEN)) => ({ 'x-vedar-init-data': initData, 'x-vedar-platform': 'telegram' });
const max = (initData = sign(MAX_TOKEN)) => ({ 'x-vedar-init-data': initData, 'x-vedar-platform': 'max' });

const TODAY = kamchatkaToday();
const plus = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Ответ базы на SQL по виду запроса. */
function routeDb(bookings: unknown[], users: unknown[] = [{ id: USER_ID }], voucherRows: unknown[] = []) {
  db.query.mockImplementation(async (sql: string) => {
    if (sql === MINIAPP_USER_SQL.telegram || sql === MINIAPP_USER_SQL.max) return { rows: users };
    if (sql === MINIAPP_BOOKINGS_SQL) return { rows: bookings };
    if (sql === MINIAPP_VOUCHER_SQL) return { rows: voucherRows };
    return { rows: [] };
  });
}

beforeEach(() => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TG_TOKEN);
  vi.stubEnv('MAX_BOT_TOKEN', MAX_TOKEN);
  db.query.mockReset();
  pdf.gen.mockClear();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('вход по подписи мессенджера', () => {
  it('без подписи — 401, база не тронута', async () => {
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip'));
    expect(res.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('подделка, чужой токен, чужая платформа, устаревшая подпись — 401', async () => {
    for (const h of [
      tg(sign('другой-токен')),
      tg(sign(MAX_TOKEN)), // подпись MAX не годится для Telegram
      max(sign(TG_TOKEN)),
      tg(sign(TG_TOKEN, 4242, Math.floor(Date.now() / 1000) - 3600)),
      tg(sign(TG_TOKEN).replace('4242', '4243')),
    ]) {
      const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: h }));
      expect(res.status).toBe(401);
    }
    expect(db.query).not.toHaveBeenCalled();
  });

  it('нет токена бота — 503 not_configured, а не «ок»', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '');
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ outcome: 'not_configured' });
  });

  it('аккаунт ищется по users.telegram_id / users.max_user_id id из подписи', async () => {
    routeDb([]);
    await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg(sign(TG_TOKEN, 777)) }));
    expect(db.query).toHaveBeenCalledWith(MINIAPP_USER_SQL.telegram, [777]);
    expect(MINIAPP_USER_SQL.telegram).toMatch(/telegram_id = \$1/);
    expect(MINIAPP_USER_SQL.max).toMatch(/max_user_id = \$1/);
    db.query.mockClear();
    await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: max(sign(MAX_TOKEN, 888)) }));
    expect(db.query).toHaveBeenCalledWith(MINIAPP_USER_SQL.max, [888]);
  });

  it('аккаунта нет — unlinked, брони не читаются, аккаунт не создаётся', async () => {
    routeDb([{ id: 'x' }], []);
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: 'unlinked' });
    const sqls = db.query.mock.calls.map((c) => String(c[0]));
    expect(sqls).toEqual([MINIAPP_USER_SQL.telegram]);
    expect(sqls.join('\n')).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });

  it('два аккаунта с одним id — не угадываем, unlinked', async () => {
    routeDb([], [{ id: 'a' }, { id: 'b' }]);
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }));
    expect(await res.json()).toEqual({ outcome: 'unlinked' });
  });

  it('модуль и роуты ничего не пишут в базу', () => {
    for (const f of ['lib/miniapp/my-trip.ts', 'app/api/miniapp/my-trip/route.ts', 'app/api/miniapp/voucher/route.ts']) {
      const src = readFileSync(join(process.cwd(), f), 'utf-8');
      expect(src, f).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i);
    }
  });
});

describe('только свои брони, без числа участников и сумм', () => {
  const bookings = [
    { id: '101', date: plus(10), status: 'confirmed', tour_id: 5, tour: 'Зимняя рыбалка', operator_phone: '+7 (415) 200-00-01' },
    { id: '102', date: plus(20), status: 'new', tour_id: 6, tour: 'Вулкан', operator_phone: null },
  ];

  it('брони читаются по аккаунту подписи; SQL не берёт participants, суммы и ПД туриста', async () => {
    routeDb(bookings);
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const call = db.query.mock.calls.find((c) => c[0] === MINIAPP_BOOKINGS_SQL)!;
    expect(call[1]![0]).toBe(USER_ID);
    expect(MINIAPP_BOOKINGS_SQL).toMatch(/WHERE b\.user_id = \$1::uuid/);
    expect(MINIAPP_BOOKINGS_SQL).not.toMatch(/participants|price|tourist_name|tourist_phone|tourist_email/);
  });

  it('в JSON нет числа участников, сумм и ФИО — даже если база их вернула бы', async () => {
    routeDb(bookings.map((b) => ({ ...b, participants: 7, final_price: 99000, tourist_name: 'Иван Иванов', tourist_phone: '+79990000000' })));
    const res = await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }));
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/participants|travellers|price|99000|Иван|79990000000/);
  });

  it('телефон оператора — только у подтверждённой брони', async () => {
    routeDb(bookings);
    const body = await (await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: tg() }))).json();
    const [confirmed, waiting] = body.items;
    expect(confirmed).toMatchObject({ ref: '101', state: 'confirmed', operatorPhone: '+7 (415) 200-00-01', voucher: true });
    expect(waiting.state).toBe('waiting');
    expect('operatorPhone' in waiting).toBe(false);
    expect(waiting.voucher).toBe(false);
    // SQL сам не отдаёт номер неподтверждённой брони.
    expect(MINIAPP_BOOKINGS_SQL).toMatch(/CASE WHEN b\.booking_status = 'confirmed'\s+THEN/);
  });

  it('прошедшая бронь: ваучера нет (confirmed и completed), у сегодняшней и будущей — есть', async () => {
    expect(voucherAllowed('confirmed', plus(-1), TODAY)).toBe(false);
    expect(voucherAllowed('completed', plus(-30), TODAY)).toBe(false);
    expect(voucherAllowed('confirmed', TODAY, TODAY)).toBe(true);
    expect(voucherAllowed('completed', TODAY, TODAY)).toBe(true);
    expect(voucherAllowed('confirmed', plus(5), TODAY)).toBe(true);
    expect(voucherAllowed('confirmed', null, TODAY)).toBe(true);
    for (const st of ['new', 'pending', 'pending_payment', 'cancelled', 'no_show', null]) expect(voucherAllowed(st, plus(5), TODAY)).toBe(false);

    const rows = [
      { id: '1', date: plus(-1), status: 'confirmed', tour_id: 1, tour: 'Прошлый', operator_phone: null },
      { id: '2', date: plus(-9), status: 'completed', tour_id: 2, tour: 'Давний', operator_phone: null },
      { id: '3', date: TODAY, status: 'confirmed', tour_id: 3, tour: 'Сегодня', operator_phone: null },
    ];
    const query = vi.fn(async () => ({ rows }));
    const trip = await loadMiniappTrip(USER_ID, { query: query as never, judge: null });
    expect(trip.outcome).toBe('ok');
    const byRef = Object.fromEntries((trip as { items: Array<{ ref: string; voucher: boolean }> }).items.map((i) => [i.ref, i.voucher]));
    expect(byRef).toEqual({ '1': false, '2': false, '3': true });
  });

  it('номер, который не похож на телефон, не отдаётся', async () => {
    expect(cleanPhone('звоните в офис')).toBeNull();
    expect(cleanPhone('+7 415 200-00-01')).toBe('+7 415 200-00-01');
    expect(cleanPhone('12')).toBeNull();
  });

  it('состояния: день тура, подтверждена, ждём оператора, закрыта', () => {
    expect(tripState('confirmed', TODAY, TODAY)).toBe('day');
    expect(tripState('confirmed', plus(3), TODAY)).toBe('confirmed');
    for (const s of ['new', 'pending', 'pending_payment']) expect(tripState(s, plus(3), TODAY)).toBe('waiting');
    for (const s of ['cancelled', 'completed', 'no_show', null, 'что-то']) expect(tripState(s, plus(3), TODAY)).toBe('closed');
  });

  it('дата раньше сегодняшней — бронь закрыта при любом статусе, день тура остаётся днём', () => {
    expect(tripState('confirmed', plus(-1), TODAY)).toBe('closed');
    expect(tripState('confirmed', plus(-30), TODAY)).toBe('closed');
    expect(tripState('new', plus(-1), TODAY)).toBe('closed');
    expect(tripState('pending_payment', plus(-2), TODAY)).toBe('closed');
    expect(tripState('confirmed', TODAY, TODAY)).toBe('day');
    expect(tripState('new', TODAY, TODAY)).toBe('waiting');
    // без даты прежнее поведение: подтверждённая остаётся подтверждённой
    expect(tripState('confirmed', null, TODAY)).toBe('confirmed');
  });

  it('прошедшая подтверждённая бронь + новая заявка: прошедшая закрыта, без телефона оператора, с честным текстом', async () => {
    const query = vi.fn(async (sql: string) => (sql === MINIAPP_BOOKINGS_SQL
      ? { rows: [
        { id: '202', date: plus(14), status: 'new', tour_id: 6, tour: 'Новая заявка: вулкан', operator_phone: null },
        { id: '201', date: plus(-20), status: 'confirmed', tour_id: 5, tour: 'Старая поездка', operator_phone: '+7 (415) 200-00-01' },
      ] }
      : { rows: [] })) as never;
    const trip = await loadMiniappTrip(USER_ID, { query, judge: null });
    if (trip.outcome !== 'ok') throw new Error('ожидались брони');
    const old = trip.items.find((i) => i.ref === '201')!;
    const fresh = trip.items.find((i) => i.ref === '202')!;
    expect(old.state).toBe('closed');
    expect(old.operatorPhone).toBeUndefined();
    expect(old.human).toBe('Дата поездки прошла.');
    expect(old.situation).toEqual({ kind: 'none' });
    expect(fresh.state).toBe('waiting');
    expect(fresh.operatorPhone).toBeUndefined();
    // число участников и сумма по-прежнему не уходят в JSON
    expect(JSON.stringify(trip)).not.toMatch(/participants|total_price|final_price/);
  });

  it('прошедшая завершённая и отменённая бронь держат свои слова, не «дата прошла»', async () => {
    const query = vi.fn(async (sql: string) => (sql === MINIAPP_BOOKINGS_SQL
      ? { rows: [
        { id: '1', date: plus(-5), status: 'completed', tour_id: 5, tour: 'А', operator_phone: null },
        { id: '2', date: plus(-5), status: 'cancelled', tour_id: 5, tour: 'Б', operator_phone: null },
      ] }
      : { rows: [] })) as never;
    const trip = await loadMiniappTrip(USER_ID, { query, judge: null });
    if (trip.outcome !== 'ok') throw new Error('ожидались брони');
    expect(trip.items.map((i) => i.human)).toEqual(['Поездка завершена.', 'Бронь отменена.']);
    expect(trip.items.every((i) => i.state === 'closed')).toBe(true);
  });

  it('обстановка: дальше 5 дней — «покажем ближе», в окне без источников — «не проверил», не «спокойно»', async () => {
    const query = vi.fn(async (sql: string) => (sql === MINIAPP_BOOKINGS_SQL
      ? { rows: [
        { id: '1', date: plus(30), status: 'confirmed', tour_id: 5, tour: 'Далеко', operator_phone: null },
        { id: '2', date: plus(1), status: 'confirmed', tour_id: 5, tour: 'Скоро', operator_phone: null },
      ] }
      : { rows: [{ tour_id: 5, title: 'Скоро', operator_id: 'p', activity_type: null, location_type: null, zone: null, lat: null, lng: null }] })) as never;
    const trip = await loadMiniappTrip(USER_ID, { query, judge: null });
    if (trip.outcome !== 'ok') throw new Error('ожидались брони');
    expect(trip.items[0]!.situation).toEqual({ kind: 'later', days: 5 });
    expect(trip.items[1]!.situation).toEqual({ kind: 'unchecked' });
  });

  it('броней нет — none', async () => {
    routeDb([]);
    const body = await (await myTrip(req('https://vedarai.ru/api/miniapp/my-trip', { headers: max() }))).json();
    expect(body).toEqual({ outcome: 'none' });
  });
});

describe('ваучер: полный PDF только владельцу', () => {
  const post = (h: Record<string, string>, body: unknown) => voucher(req('https://vedarai.ru/api/miniapp/voucher', {
    method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));

  it('без подписи — 401, файла нет', async () => {
    const res = await post({}, { ref: '101' });
    expect(res.status).toBe(401);
    expect(pdf.gen).not.toHaveBeenCalled();
  });

  it('чужая, неподтверждённая или несуществующая бронь — одинаковый 404', async () => {
    routeDb([], [{ id: USER_ID }], []);
    for (const ref of ['101', 'op-101', 'abc', '']) {
      const res = await post(tg(), { ref });
      expect(res.status).toBe(404);
    }
    expect(pdf.gen).not.toHaveBeenCalled();
    expect(MINIAPP_VOUCHER_SQL).toMatch(/b\.user_id = \$2::uuid/);
    expect(MINIAPP_VOUCHER_SQL).toMatch(/booking_status IN \('confirmed', 'completed'\)/);
    const call = db.query.mock.calls.find((c) => c[0] === MINIAPP_VOUCHER_SQL)!;
    expect(call[1]).toEqual(['101', USER_ID, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
  });

  it('своя подтверждённая — PDF без кэша; число участников уходит только в PDF', async () => {
    routeDb([], [{ id: USER_ID }], [{
      id: '101', date: plus(10), participants: 3, total_price: '45000', status: 'confirmed',
      payment_status: 'pending', tour_name: 'Зимняя рыбалка', operator_name: 'ООО Тест',
    }]);
    const res = await post(tg(), { ref: '101' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(pdf.gen).toHaveBeenCalledWith(expect.objectContaining({ id: '101', participants: 3, totalPrice: 45000 }));
  });

  it('прошлая поездка: сервер не отдаёт ваучер — запрос несёт сегодняшний день Камчатки, SQL отсекает прошлые даты', async () => {
    // Правило живёт в SQL (`booking_date >= $3`), а не только в скрытой кнопке.
    expect(MINIAPP_VOUCHER_SQL).toMatch(/\(b\.booking_date IS NULL OR b\.booking_date >= \$3::date\)/);
    // Та же «база», что у настоящего SQL: бронь с датой раньше $3 не возвращается.
    const rows = [
      { id: '101', date: plus(-1), participants: 2, total_price: '1', status: 'confirmed', payment_status: null, tour_name: 'Прошлый', operator_name: null },
      { id: '102', date: TODAY, participants: 2, total_price: '1', status: 'confirmed', payment_status: null, tour_name: 'Сегодня', operator_name: null },
    ];
    db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql === MINIAPP_USER_SQL.telegram) return { rows: [{ id: USER_ID }] };
      if (sql === MINIAPP_VOUCHER_SQL) {
        return { rows: rows.filter((r) => r.id === params![0] && (r.date === null || r.date >= String(params![2]))) };
      }
      return { rows: [] };
    });
    const past = await post(tg(), { ref: '101' });
    expect(past.status).toBe(404);
    expect(pdf.gen).not.toHaveBeenCalled();
    const today = await post(tg(), { ref: '102' });
    expect(today.status).toBe(200);
  });

  it('номер брони — в теле, не в адресе: роут не читает query-параметры', () => {
    const src = readFileSync(join(process.cwd(), 'app/api/miniapp/voucher/route.ts'), 'utf-8');
    expect(src).not.toMatch(/searchParams/);
    expect(src).toMatch(/export async function POST/);
    expect(src).not.toMatch(/export async function GET/);
  });
});
