/**
 * Даты тура пишутся одним выражением (аудит 15.10, 1.15, P3-14). На настоящем
 * PostgreSQL.
 *
 * До 1.15 блокировка диапазона дат делала по запросу на каждую дату разом
 * (`Promise.all`, до 366 штук) — в пул на 20 соединений, который делят SOS,
 * брони и кроны: остальные запросы ждали свободного соединения дольше 5 с и
 * получали отказ. Открытие дат шло циклом по запросу на дату без транзакции:
 * отказ на середине оставлял половину дат открытой.
 *
 * Теперь и то и другое — одно выражение `INSERT … SELECT FROM unnest(…)`.
 * Мок ответил бы на любой SQL, поэтому здесь судится сам запрос: вывод типов
 * параметров (42P08 — «inconsistent types deduced», CLAUDE.md §4), повтор
 * даты во входе, цена без права цен, повторное открытие заблокированной даты
 * и число обращений к базе на блокировку года.
 *
 * Своя база `tour_availability_batch_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const { operatorId } = vi.hoisted(() => ({ operatorId: 'b1500000-0000-4000-8000-000000000001' }));
vi.mock('@/lib/operators/team-access', async (orig) => ({
  ...(await orig<typeof import('@/lib/operators/team-access')>()),
  requireOperatorTeam: vi.fn(async () => ({
    userId: 'b1500000-0000-4000-8000-0000000000aa', role: 'operator', partnerId: operatorId,
    access: { kind: 'owner', partnerId: operatorId },
  })),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[tour-availability-batch.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'tour_availability_batch_test';

withPg('даты тура одним выражением (P3-14)', () => {
  let pool: import('pg').Pool;
  let tourId = '';

  interface DateRow { date: string; available_slots: number; price: string | null; is_cancelled: boolean; reason: string | null }
  async function rows(): Promise<DateRow[]> {
    const r = await pool.query<DateRow>(
      `SELECT date::text AS date, available_slots, base_price_override::text AS price, is_cancelled,
              cancellation_reason AS reason
         FROM tour_availability WHERE operator_tour_id = $1 ORDER BY date`,
      [tourId],
    );
    return r.rows;
  }

  function call(method: 'POST' | 'DELETE', body: unknown): NextRequest {
    return new NextRequest('http://localhost/api/operator/calendar/block', {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Тест Даты', 'operator', '{}'::jsonb, 'test-p314-operator', TRUE, TRUE, 'active')`,
      [operatorId],
    );
    const t = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty, is_active, is_published)
       VALUES ($1, 'P314 тур', 'p314-tour', 'hiking', 5000, 'per_person', 1, 10, 8, 'easy', TRUE, TRUE)
       RETURNING id::text`,
      [operatorId],
    );
    tourId = t.rows[0].id;
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end();
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('открытие дат: одно выражение, повтор даты во входе — берётся последний', async () => {
    const { addAvailability } = await import('@/lib/api/operator-tours');
    await addAvailability(BigInt(tourId), [
      { date: '2027-07-01', available_slots: 5, price_override: 7000 },
      { date: '2027-07-02', available_slots: 6 },
      { date: '2027-07-01', available_slots: 8, price_override: 7500 },
    ], true, operatorId);
    expect(await rows()).toEqual([
      { date: '2027-07-01', available_slots: 8, price: '7500.00', is_cancelled: false, reason: null },
      { date: '2027-07-02', available_slots: 6, price: null, is_cancelled: false, reason: null },
    ]);
  });

  it('без права цен повторное открытие места меняет, цену даты — нет', async () => {
    const { addAvailability } = await import('@/lib/api/operator-tours');
    await addAvailability(BigInt(tourId), [{ date: '2027-07-01', available_slots: 3 }], false, operatorId);
    const d = (await rows()).find((r) => r.date === '2027-07-01');
    expect(d).toMatchObject({ available_slots: 3, price: '7500.00' });
  });

  it('блокировка года: 366 дат — один запрос записи, все закрыты с причиной', async () => {
    const dbPool = await import('@/lib/db-pool');
    const spy = vi.spyOn(dbPool.pool, 'query');
    const { POST } = await import('@/app/api/operator/calendar/block/route');
    const res = await POST(call('POST', { tourId: Number(tourId), startDate: '2028-01-01', endDate: '2028-12-31', reason: 'Межсезонье' }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { blockedDates: number } }).data.blockedDates).toBe(366);
    // Проверка владения и одна запись — не 366 запросов в пул на 20 соединений.
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    spy.mockRestore();

    const year = (await rows()).filter((r) => r.date.startsWith('2028-'));
    expect(year).toHaveLength(366);
    expect(year.every((r) => r.is_cancelled && r.reason === 'Межсезонье')).toBe(true);
  });

  it('блокировка закрывает уже открытую дату, повторное открытие — открывает её снова', async () => {
    const { POST } = await import('@/app/api/operator/calendar/block/route');
    const res = await POST(call('POST', { tourId: Number(tourId), startDate: '2027-07-02', endDate: '2027-07-02' }));
    expect(res.status).toBe(200);
    expect((await rows()).find((r) => r.date === '2027-07-02')).toMatchObject({ is_cancelled: true, reason: 'Заблокировано оператором', available_slots: 6 });

    const { addAvailability } = await import('@/lib/api/operator-tours');
    await addAvailability(BigInt(tourId), [{ date: '2027-07-02', available_slots: 4 }], true, operatorId);
    expect((await rows()).find((r) => r.date === '2027-07-02')).toMatchObject({ is_cancelled: false, reason: null, available_slots: 4 });
  });

  it('снятие блокировки: дата с местами открыта снова, дата без мест — убрана, как до блокировки', async () => {
    const { addAvailability } = await import('@/lib/api/operator-tours');
    await addAvailability(BigInt(tourId), [{ date: '2028-03-10', available_slots: 5 }], true, operatorId);
    const { POST, DELETE } = await import('@/app/api/operator/calendar/block/route');
    await POST(call('POST', { tourId: Number(tourId), startDate: '2028-03-10', endDate: '2028-03-10' }));
    expect((await rows()).find((r) => r.date === '2028-03-10')).toMatchObject({ is_cancelled: true, available_slots: 5 });

    const res = await DELETE(call('DELETE', { tourId: Number(tourId), startDate: '2028-03-01', endDate: '2028-03-31' }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { unblocked: number } }).data.unblocked).toBe(31);
    const march = (await rows()).filter((r) => r.date.startsWith('2028-03-'));
    expect(march).toEqual([{ date: '2028-03-10', available_slots: 5, price: null, is_cancelled: false, reason: null }]);
  });

  it('дверь компании (1608): календарь записывает её открытой дате, закрытие — нет; снятие блокировки — только датам, которые были закрыты', async () => {
    const door = async (date: string) => (await pool.query<{ via: string | null }>(
      `SELECT company_opened_via AS via FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`, [tourId, date])).rows[0]?.via;
    const insert = (date: string, closed: boolean) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled) VALUES ($1, $2::date, 5, $3)`, [tourId, date, closed]);
    const calendar = await import('@/app/api/operator/calendar/route');
    const save = (body: Record<string, unknown>) => calendar.POST(new NextRequest('http://localhost/api/operator/calendar', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tourId: Number(tourId), ...body }),
    }));
    expect((await save({ date: '2029-05-01', availableSlots: 5, isBlocked: true })).status).toBe(200);
    expect(await door('2029-05-01')).toBeNull();
    expect((await save({ date: '2029-05-01', availableSlots: 5 })).status).toBe(200);
    expect(await door('2029-05-01')).toBe('cabinet');
    // Закрыла после — запись о том, что открывала, осталась.
    expect((await save({ date: '2029-05-01', availableSlots: 5, isBlocked: true })).status).toBe(200);
    expect(await door('2029-05-01')).toBe('cabinet');

    await insert('2029-05-10', true);
    await insert('2029-05-11', false);
    const { DELETE } = await import('@/app/api/operator/calendar/block/route');
    expect((await DELETE(call('DELETE', { tourId: Number(tourId), startDate: '2029-05-10', endDate: '2029-05-11' }))).status).toBe(200);
    expect([await door('2029-05-10'), await door('2029-05-11')]).toEqual(['cabinet', null]);

    // Снятая дата: снятие блокировки её не возвращает и двери не ставит, сохранение даты — возвращает.
    await insert('2029-05-12', true);
    await pool.query(`UPDATE tour_availability SET deleted_at = NOW() WHERE operator_tour_id = $1 AND date = '2029-05-12'`, [tourId]);
    const none = await DELETE(call('DELETE', { tourId: Number(tourId), startDate: '2029-05-12', endDate: '2029-05-12' }));
    expect(((await none.json()) as { data: { unblocked: number } }).data.unblocked).toBe(0);
    expect(await door('2029-05-12')).toBeNull();
    expect((await save({ date: '2029-05-12', availableSlots: 5 })).status).toBe(200);
    const back = await pool.query(
      `SELECT deleted_at, company_opened_via FROM tour_availability WHERE operator_tour_id = $1 AND date = '2029-05-12'`, [tourId]);
    expect(back.rows).toEqual([{ deleted_at: null, company_opened_via: 'cabinet' }]);
  });

  it('календарь занятости: «Открыть снова» открывает закрытый день и записывает дверь', async () => {
    const { openPlainDay } = await import('@/lib/tours/closures/service');
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled) VALUES ($1, '2029-06-01', 5, TRUE)`, [tourId]);
    expect((await openPlainDay({ partnerIds: [operatorId], userId: null, via: 'miniapp' }, [tourId], '2029-06-01', '2029-05-01')).outcome).toBe('opened');
    const { rows: r } = await pool.query(
      `SELECT is_cancelled, company_opened_via FROM tour_availability WHERE operator_tour_id = $1 AND date = '2029-06-01'`, [tourId]);
    expect(r).toEqual([{ is_cancelled: false, company_opened_via: 'miniapp' }]);
  });

  it('открытая дата без мест в базу не пишется (CHECK slots_valid после 1307)', async () => {
    await expect(pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled) VALUES ($1, '2029-01-01', 0, FALSE)`,
      [tourId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('как подтвердится заявка: канал и дата последнего слова оператора о датах (#4478)', async () => {
    const { readHowConfirmed } = await import('@/lib/bookings/how-confirmed');
    const t = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty, is_active, is_published)
       VALUES ($1, 'Тур 4478', 'tour-4478', 'hiking', 5000, 'per_person', 1, 10, 8, 'easy', TRUE, TRUE)
       RETURNING id::text`,
      [operatorId],
    );
    const id = t.rows[0].id;
    expect(await readHowConfirmed(id)).toEqual({ kind: 'operator', reach: 'none', hasCalendar: false, datesConfirmedOn: null });

    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1::bigint, CURRENT_DATE + 30, 5)`, [id]);
    await pool.query(`UPDATE partners SET max_chat_id = 990001 WHERE id = $1`, [operatorId]);
    // Черновик и отказ — не слово о датах: считается только исполненное открытие.
    const proposal = (status: string, usedAt: string | null, result: string) => pool.query(
      `INSERT INTO operator_chat_date_proposals (partner_id, chat_id, tour_id, dates, seats, status, outcome, expires_at, used_at)
       VALUES ($1, 990001, $2::bigint, ARRAY[CURRENT_DATE + 30], 5, $3, $4::jsonb, NOW(), $5::timestamptz)`,
      [operatorId, id, status, usedAt ? JSON.stringify({ perDate: [{ date: '2027-07-01', result }] }) : null, usedAt]);
    await proposal('refused', '2026-12-20T00:00:00Z', 'opened');
    await proposal('done', '2026-12-19T00:00:00Z', 'past');
    expect(await readHowConfirmed(id)).toEqual({ kind: 'operator', reach: 'channel', hasCalendar: true, datesConfirmedOn: null });

    // 13:00 UTC — на Камчатке уже следующий день.
    await proposal('done', '2026-12-10T13:00:00Z', 'opened');
    expect(await readHowConfirmed(id)).toMatchObject({ datesConfirmedOn: '11.12.2026' });

    await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE id = $1::bigint`, [id]);
    expect(await readHowConfirmed(id)).toEqual({ kind: 'unknown' });
  });

  it('автоподтверждение: день Ведара в любом месте тура и оператор без чата — нет (пункт 2.2 плана)', async () => {
    const { autoConfirmAllowed } = await import('@/lib/bookings/auto-confirm');
    const u = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash) VALUES ('p22@example.test', 'Оператор 2.2', 'operator', 'x') RETURNING id::text`);
    await pool.query(`UPDATE partners SET user_id = $2::uuid, max_chat_id = 990001 WHERE id = $1`, [operatorId, u.rows[0].id]);
    await pool.query(`INSERT INTO operator_settings (user_id, auto_confirm_bookings) VALUES ($1::uuid, TRUE)`, [u.rows[0].id]);
    const t = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, multi_day_count, difficulty, is_active, is_published)
       VALUES ($1, 'Тур 2.2', 'tour-p22', 'hiking', 5000, 'per_person', 1, 10, 72, 3, 'easy', TRUE, TRUE)
       RETURNING id::text`,
      [operatorId],
    );
    const id = Number(t.rows[0].id);
    const open = (date: string, origin: string | null) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, slots_origin) VALUES ($1::bigint, $2::date, 10, $3)`, [id, date, origin]);
    await open('2027-07-10', null);
    await open('2027-07-20', null);
    await open('2027-07-22', 'platform_capacity');
    await open('2027-07-25', 'platform_capacity');

    expect(await autoConfirmAllowed(id, '2027-07-10')).toBe(true);   // дни 2–3 без строк календаря
    expect(await autoConfirmAllowed(id, '2027-07-20')).toBe(false);  // метка на последнем дне
    expect(await autoConfirmAllowed(id, '2027-07-25')).toBe(false);  // метка на дне выезда
    expect(await autoConfirmAllowed(id, '2027-07-11')).toBe(false);  // выезда в расписании нет

    // Оператор сам изменил число мест — метка снята триггером 1543, дата его.
    await pool.query(`UPDATE tour_availability SET available_slots = 7 WHERE operator_tour_id = $1::bigint AND date = '2027-07-25'`, [id]);
    expect(await autoConfirmAllowed(id, '2027-07-25')).toBe(true);

    await pool.query(`UPDATE partners SET max_chat_id = NULL WHERE id = $1`, [operatorId]);
    expect(await autoConfirmAllowed(id, '2027-07-10')).toBe(false);
  });
});
