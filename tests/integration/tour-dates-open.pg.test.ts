/**
 * Общая запись дат тура (lib/tours/availability-open.ts) — на настоящем
 * PostgreSQL (22.10, «Открой даты словами», этап B).
 *
 * Мок ответил бы на любой SQL, а здесь всё решает сервер:
 *   - занятость по БРОНЯМ, а не по счётчику `booked_slots` (он растёт только
 *     при оплате, а оплата выключена с 05.10): бронь на дате без строки
 *     календаря и середина многодневной брони;
 *   - порядок с гейтом брони: запись дат берёт `FOR NO KEY UPDATE` на строке
 *     тура, гейт — `FOR UPDATE`; бронь, начатая раньше, видна записи, а бронь,
 *     начатая позже, ждёт и видит новые места. Это проверяется настоящими
 *     двумя соединениями и ожиданием блокировки в `pg_stat_activity`;
 *   - повтор, в том числе одновременный: одна запись, второй видит «уже
 *     открыта»;
 *   - владение и удаление тура; скрытый тур (кабинет пишет, чат и помощник —
 *     отказ «скрыт», а не «не найден»); сезон; прошедшие и дальние даты, и
 *     горизонт — тем же днём через год, что у витрины (високосный год);
 *     закрытые даты (кабинет открывает, чат и помощник — нет), в том числе
 *     закрытые ДРУГИМ писателем без блокировки тура между чтением и записью;
 *     цена даты без права цен; снятие `deleted_at`, причины и
 *     `is_cancelled IS NULL`;
 *   - ручная бронь оператора (`POST /api/hub/operator/bookings`) берёт
 *     `FOR SHARE` на строке тура: запись дат ждёт её и не ставит места ниже
 *     записанных (ревью 22.10 — без замка она шла параллельно и ставила 5
 *     мест при 7 записанных);
 *   - цена даты: владелец с правом цен, открывая места без цены, цену даты не
 *     стирает;
 *   - помощник кабинета (`OperatorAgency.addSlots`) целиком, через настоящее
 *     ядро: без числа мест — вопрос и ни одной записи, умолчания 10 нет;
 *     «заблокируй/скрой/стоп слоты на …», вопрос и дни недели — ни строки
 *     календаря, ни задачи ядра; «A и B» — ровно две даты.
 *
 * Своя база `tour_dates_open_test` — копия шаблона схемы (baseline +
 * миграции). Запуск ТРЕБУЕТ базы: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db.
 * Без неё файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const { operatorA, operatorB } = vi.hoisted(() => ({
  operatorA: 'd0e10000-0000-4000-8000-00000000000a',
  operatorB: 'd0e10000-0000-4000-8000-00000000000b',
}));

// Кабинет помощника — оператор A (вход и права команды здесь не предмет).
// Гард кабинета на сайте — настоящий; сцена «кабинет оператора и метка 1543»
// подставляет своего владельца на время своих вызовов.
vi.mock('@/lib/operators/team-access', async (orig) => {
  const real = await orig<typeof import('@/lib/operators/team-access')>();
  return {
    ...real,
    operatorAccess: vi.fn(async () => ({ kind: 'owner', partnerId: operatorA })),
    requireOperatorTeam: vi.fn(real.requireOperatorTeam),
  };
});

// Ручная бронь оператора: вход — оператор A (сам вход здесь не предмет), и
// уведомление оператору в мессенджер из теста не уходит.
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireOperator: vi.fn(async () => ({ userId: 'd0e10000-0000-4000-8000-0000000000aa', role: 'operator', email: 'op-a@example.test' })),
}));
vi.mock('@/lib/notifications/operator-booking', () => ({ notifyNewBooking: vi.fn(async () => undefined) }));
// Заявка-вопрос (этап 6б) пишется настоящим createLeadDetailed: уведомление
// администратору из теста не уходит.
vi.mock('@/lib/notifications/telegram-channel', async (orig) => ({
  ...(await orig<typeof import('@/lib/notifications/telegram-channel')>()),
  notifyAdminNewLead: vi.fn(async () => undefined),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[tour-dates-open.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'tour_dates_open_test';
/** «Сегодня» для проверок прошлого, горизонта и сезона — фиксированное. */
const TODAY = '2026-10-22';

withPg('общая запись дат тура на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let mod: typeof import('@/lib/tours/availability-open');
  const tour: Record<'plain' | 'season' | 'multi' | 'foreign' | 'off' | 'deleted' | 'lock' | 'agent', string> = {
    plain: '', season: '', multi: '', foreign: '', off: '', deleted: '', lock: '', agent: '',
  };

  interface DateRow {
    date: string; slots: number; booked: number; price: string | null;
    is_cancelled: boolean | null; reason: string | null; deleted: boolean; updated_at: string;
  }
  async function row(tourId: string, date: string): Promise<DateRow | undefined> {
    const r = await pool.query<DateRow>(
      `SELECT date::text AS date, available_slots AS slots, booked_slots AS booked,
              base_price_override::text AS price, is_cancelled, cancellation_reason AS reason,
              (deleted_at IS NOT NULL) AS deleted, updated_at::text AS updated_at
         FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`,
      [tourId, date],
    );
    return r.rows[0];
  }

  async function addTour(operatorId: string, title: string, extra: Partial<Record<string, unknown>> = {}): Promise<string> {
    const cols = {
      operator_id: operatorId, title, slug: `t-${title.replace(/\W+/g, '-').toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`,
      activity_type: 'hiking', base_price: 5000, price_unit: 'per_person', min_participants: 1, max_participants: 10,
      duration_hours: 8, difficulty: 'easy', is_active: true, is_published: true, ...extra,
    };
    const keys = Object.keys(cols);
    const r = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id::text`,
      Object.values(cols),
    );
    return r.rows[0]!.id;
  }

  async function book(tourId: string, start: string, end: string | null, people: number, status = 'new'): Promise<void> {
    await pool.query(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, participants, booking_status)
       VALUES ($1, $2::date, $3::date, $4, $5)`,
      [tourId, start, end, people, status],
    );
  }

  /** Ждёт, пока чьё-то соединение встанет на блокировку (или выходит по сроку). */
  async function someoneWaitsOnLock(ms = 3000): Promise<boolean> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const r = await pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (Number(r.rows[0]!.n) > 0) return true;
      await new Promise((res) => setTimeout(res, 50));
    }
    return false;
  }

  /** Ждёт, пока на блокировках будут стоять хотя бы n соединений. */
  async function waitersOnLock(n: number, ms = 3000): Promise<boolean> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const r = await pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if (Number(r.rows[0]!.n) >= n) return true;
      await new Promise((res) => setTimeout(res, 50));
    }
    return false;
  }

  const chat = (tourId: string, dates: string[], slots: number, today = TODAY) => ({
    operatorId: operatorA, tourId, rows: dates.map((date) => ({ date, slots })),
    mayPrice: false, inactiveTour: 'refuse' as const, companyDoor: null, skipExisting: true, closedDates: 'keep' as const, today, enforceSeason: true,
  });
  const cabinet = (tourId: string, dates: string[], slots: number, extra: { mayPrice?: boolean; price?: number; skipExisting?: boolean } = {}) => ({
    operatorId: operatorA, tourId, rows: dates.map((date) => ({ date, slots, price: extra.price ?? null })),
    mayPrice: extra.mayPrice ?? false, inactiveTour: 'write' as const, companyDoor: 'cabinet' as const, skipExisting: extra.skipExisting ?? false, closedDates: 'reopen' as const,
  });

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 6 });
    // Функция, гейт брони и ядро ходят пулом приложения — ему тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    for (const [id, slug] of [[operatorA, 'dates-op-a'], [operatorB, 'dates-op-b']]) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`,
        [id, `Оператор ${slug}`, slug],
      );
    }
    tour.plain = await addTour(operatorA, 'Вулкан Горелый');
    tour.season = await addTour(operatorA, 'Летняя рыбалка', { season_start: '2027-05-01', season_end: '2027-09-30' });
    tour.multi = await addTour(operatorA, 'Пять дней', { duration_type: 'multi_day', multi_day_count: 5, duration_hours: 120 });
    tour.foreign = await addTour(operatorB, 'Чужой тур');
    tour.off = await addTour(operatorA, 'Выключенный', { is_active: false });
    tour.deleted = await addTour(operatorA, 'Удалённый');
    await pool.query(`UPDATE operator_tours SET deleted_at = NOW() WHERE id = $1`, [tour.deleted]);
    tour.lock = await addTour(operatorA, 'Блокировка');
    tour.agent = await addTour(operatorA, 'Помощник', { season_start: '2027-05-01', season_end: '2027-09-30' });

    mod = await import('@/lib/tours/availability-open');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('занятость — по броням: дата без строки, бронь на 9 при booked_slots = 0, мест 8 — отказ, строки нет', async () => {
    await book(tour.plain, '2027-06-10', null, 9);
    const out = await mod.openTourDates(chat(tour.plain, ['2027-06-10'], 8));
    expect(out).toMatchObject({ ok: true, written: 0, perDate: [{ date: '2027-06-10', result: 'refused_booked', taken: 9 }] });
    expect(await row(tour.plain, '2027-06-10')).toBeUndefined();

    // Отменённая бронь места не держит.
    await book(tour.plain, '2027-06-11', null, 9, 'cancelled');
    const free = await mod.openTourDates(chat(tour.plain, ['2027-06-11'], 8));
    expect(free).toMatchObject({ ok: true, perDate: [{ date: '2027-06-11', result: 'opened' }] });
  });

  it('многодневная бронь занимает свою середину: с 3-го на 5 дней, 5-е при местах меньше записанных — отказ', async () => {
    await book(tour.multi, '2027-08-03', '2027-08-07', 6);
    const out = await mod.openTourDates(cabinet(tour.multi, ['2027-08-05', '2027-08-09'], 4));
    expect(out).toMatchObject({
      ok: true, written: 1,
      perDate: [
        { date: '2027-08-05', result: 'refused_booked', taken: 6 },
        { date: '2027-08-09', result: 'opened' },
      ],
    });
    expect(await row(tour.multi, '2027-08-05')).toBeUndefined();
  });

  it('кабинет не опускает места открытой даты ниже записанных (updated → refused_booked)', async () => {
    await mod.openTourDates(cabinet(tour.plain, ['2027-06-20'], 10));
    await book(tour.plain, '2027-06-20', null, 7);
    const down = await mod.openTourDates(cabinet(tour.plain, ['2027-06-20'], 5));
    expect(down).toMatchObject({ ok: true, written: 0, perDate: [{ result: 'refused_booked', taken: 7 }] });
    expect((await row(tour.plain, '2027-06-20'))!.slots).toBe(10);
    const up = await mod.openTourDates(cabinet(tour.plain, ['2027-06-20'], 7));
    expect(up).toMatchObject({ ok: true, written: 1, perDate: [{ result: 'updated', from: 10 }] });
    expect((await row(tour.plain, '2027-06-20'))!.slots).toBe(7);

    // Счётчик оплаченных тоже занятость: booked_slots 6 при брони меньше.
    await pool.query(`UPDATE tour_availability SET booked_slots = 7 WHERE operator_tour_id = $1 AND date = '2027-06-20'`, [tour.plain]);
    await pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled' WHERE operator_tour_id = $1 AND booking_date = '2027-06-20'`, [tour.plain]);
    const paid = await mod.openTourDates(cabinet(tour.plain, ['2027-06-20'], 6));
    expect(paid).toMatchObject({ ok: true, written: 0, perDate: [{ result: 'refused_booked', taken: 7 }] });
  });

  it('бронь, начатая раньше, видна записи: запись ждёт гейт брони и не открывает дату ниже записанных', async () => {
    const holder = await pool.connect();
    try {
      // Та же блокировка, что берёт reserveBooking, и бронь внутри неё.
      await holder.query('BEGIN');
      await holder.query(`SELECT id FROM operator_tours WHERE id = $1 FOR UPDATE`, [tour.lock]);
      await holder.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status)
         VALUES ($1, '2027-07-05', 9, 'new')`,
        [tour.lock],
      );
      const pending = mod.openTourDates(chat(tour.lock, ['2027-07-05'], 8));
      expect(await someoneWaitsOnLock(), 'запись дат обязана ждать блокировку гейта брони').toBe(true);
      await holder.query('COMMIT');
      const out = await pending;
      expect(out).toMatchObject({ ok: true, written: 0, perDate: [{ date: '2027-07-05', result: 'refused_booked', taken: 9 }] });
      expect(await row(tour.lock, '2027-07-05')).toBeUndefined();
    } finally {
      holder.release();
    }
  });

  it('бронь, начатая позже, ждёт запись дат и видит новые места', async () => {
    await mod.openTourDates(cabinet(tour.lock, ['2027-07-12'], 2));
    const { reserveBooking } = await import('@/lib/bookings/reserve');
    const writer = await pool.connect();
    try {
      await writer.query('BEGIN');
      const opened = await mod.openTourDatesTx(writer, cabinet(tour.lock, ['2027-07-12'], 8));
      expect(opened).toMatchObject({ ok: true, perDate: [{ result: 'updated', from: 2 }] });
      const reserving = reserveBooking({
        tourId: Number(tour.lock), touristName: 'Проба', touristPhone: '+70000000000',
        participants: 5, date: '2027-07-12', createdVia: 'website',
      });
      expect(await someoneWaitsOnLock(), 'гейт брони обязан ждать запись дат').toBe(true);
      await writer.query('COMMIT');
      const reserved = await reserving;
      expect(Number(reserved.bookingId)).toBeGreaterThan(0);
    } finally {
      writer.release();
    }
  });

  it('ручная бронь оператора, начатая раньше, видна записи дат: запись ждёт её и не опускает места ниже записанных', async () => {
    // Дата открыта на 10; оператор заводит бронь по звонку на 7, и в ту же
    // минуту кто-то из команды ставит дате 5 мест. Ручную бронь удерживаем
    // посреди её транзакции: она уже вставила бронь и ждёт строку лида,
    // которую держит третье соединение.
    await mod.openTourDates(cabinet(tour.lock, ['2027-09-20'], 10));
    const lead = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, status, operator_id) VALUES ('Проба', '+70000000001', 'ai_qualified', $1) RETURNING id::text`,
      [operatorA],
    );
    const leadId = lead.rows[0]!.id;
    const { POST: manualBooking } = await import('@/app/api/hub/operator/bookings/route');
    const { NextRequest } = await import('next/server');
    const leadHolder = await pool.connect();
    try {
      await leadHolder.query('BEGIN');
      await leadHolder.query(`SELECT id FROM leads WHERE id = $1::uuid FOR UPDATE`, [leadId]);
      const booking = manualBooking(new NextRequest('http://localhost/api/hub/operator/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operator_tour_id: Number(tour.lock), booking_date: '2027-09-20', participants: 7,
          booking_status: 'confirmed', lead_id: leadId,
        }),
      }));
      // Ручная бронь встала на строку лида — со своей блокировкой тура.
      expect(await waitersOnLock(1), 'ручная бронь обязана дойти до строки лида').toBe(true);

      const lowering = mod.openTourDates(cabinet(tour.lock, ['2027-09-20'], 5));
      // Запись дат обязана ждать ручную бронь: второй ожидающий — она.
      expect(await waitersOnLock(2), 'запись дат обязана ждать замок ручной брони').toBe(true);

      await leadHolder.query('COMMIT');
      expect((await booking).status).toBe(201);
      const out = await lowering;
      expect(out).toMatchObject({ ok: true, written: 0, perDate: [{ date: '2027-09-20', result: 'refused_booked', taken: 7 }] });
      expect(await row(tour.lock, '2027-09-20')).toMatchObject({ slots: 10 });
    } finally {
      await leadHolder.query('ROLLBACK').catch(() => undefined);
      leadHolder.release();
    }
  });

  it('повтор: последовательный не пишет второй раз, одновременный — одна запись, второй видит «уже открыта»', async () => {
    const first = await mod.openTourDates(chat(tour.plain, ['2027-06-25'], 6));
    expect(first).toMatchObject({ ok: true, written: 1, perDate: [{ result: 'opened' }] });
    const before = (await row(tour.plain, '2027-06-25'))!.updated_at;
    const again = await mod.openTourDates(chat(tour.plain, ['2027-06-25'], 6));
    expect(again).toMatchObject({ ok: true, written: 0, perDate: [{ result: 'already_open', slots: 6 }] });
    expect((await row(tour.plain, '2027-06-25'))!.updated_at).toBe(before);

    const both = await Promise.all([
      mod.openTourDates(chat(tour.plain, ['2027-06-26'], 6)),
      mod.openTourDates(chat(tour.plain, ['2027-06-26'], 6)),
    ]);
    const kinds = both.map((o) => (o.ok ? o.perDate[0]!.result : o.reason)).sort();
    expect(kinds).toEqual(['already_open', 'opened']);
  });

  it('чужой и удалённый тур — tour_not_found при любых настройках, календарь не тронут', async () => {
    for (const t of [tour.foreign, tour.deleted]) {
      for (const input of [cabinet(t, ['2027-06-01'], 5), chat(t, ['2027-06-01'], 5)]) {
        const out = await mod.openTourDates(input);
        expect(out, t).toEqual({ ok: false, reason: 'tour_not_found' });
      }
      expect(await row(t, '2027-06-01')).toBeUndefined();
    }
  });

  it('скрытый тур: помощник и чат — «скрыт» с названием, а не «не найден»; кабинет пишет, как до 22.10', async () => {
    const refused = await mod.openTourDates(chat(tour.off, ['2027-06-02'], 5));
    expect(refused).toEqual({ ok: false, reason: 'tour_inactive', title: 'Выключенный' });
    expect(await row(tour.off, '2027-06-02')).toBeUndefined();

    // Карточка тура (addAvailability): тур скрыт на межсезонье, даты сезона
    // готовятся заранее. Туристы их не видят — тур скрыт, гейт брони его не берёт.
    const { addAvailability } = await import('@/lib/api/operator-tours');
    const written = await addAvailability(BigInt(tour.off), [{ date: '2027-06-02', available_slots: 8 }], false, operatorA);
    expect(written).toMatchObject({
      ok: true, written: 1, tour: { isActive: false }, perDate: [{ date: '2027-06-02', result: 'opened' }],
    });
    expect(await row(tour.off, '2027-06-02')).toMatchObject({ slots: 8, is_cancelled: false });
    const { reserveBooking } = await import('@/lib/bookings/reserve');
    await expect(reserveBooking({
      tourId: Number(tour.off), touristName: 'Проба', touristPhone: '+70000000000',
      participants: 1, date: '2027-06-02', createdVia: 'website',
    })).rejects.toThrow(/не найден|не доступен/);
  });

  it('сезон: чат вне окна не открывает, кабинет открывает; уже открытую дату окно не трогает', async () => {
    const out = await mod.openTourDates(chat(tour.season, ['2027-07-01', '2027-10-05'], 6));
    expect(out).toMatchObject({
      ok: true, written: 1,
      perDate: [
        { date: '2027-07-01', result: 'opened' },
        { date: '2027-10-05', result: 'refused_season', seasonStart: '2027-05-01', seasonEnd: '2027-09-30', from: '2027-05-01', to: '2027-09-30' },
      ],
    });
    expect(await row(tour.season, '2027-10-05')).toBeUndefined();

    const cab = await mod.openTourDates(cabinet(tour.season, ['2027-10-05'], 6));
    expect(cab).toMatchObject({ ok: true, perDate: [{ result: 'opened' }] });
    const again = await mod.openTourDates(chat(tour.season, ['2027-10-05'], 6));
    expect(again).toMatchObject({ ok: true, perDate: [{ result: 'already_open', slots: 6 }] });
  });

  it('горизонт — тот же день через год, как у витрины: сверка с PostgreSQL, в том числе через 29 февраля', async () => {
    for (const today of ['2026-10-22', '2027-03-01', '2027-02-28', '2028-02-29', '2027-10-22', '2027-12-31']) {
      const pg = await pool.query<{ d: string }>(`SELECT ($1::date + INTERVAL '1 year')::date::text AS d`, [today]);
      expect(mod.horizonLastDate(today), today).toBe(pg.rows[0]!.d);
    }
    // С 1 марта 2027 впереди 29.02.2028: 365 дней кончились бы 29 февраля, а
    // витрина покажет и 1 марта 2028.
    const out = await mod.openTourDates(chat(tour.plain, ['2028-03-01', '2028-03-02'], 4, '2027-03-01'));
    expect(out).toMatchObject({
      ok: true, written: 1,
      perDate: [
        { date: '2028-03-01', result: 'opened' },
        { date: '2028-03-02', result: 'refused_horizon', lastDate: '2028-03-01' },
      ],
    });
  });

  it('прошедшая дата и дальше года — отказ при today; без today кабинету можно', async () => {
    const out = await mod.openTourDates(chat(tour.plain, ['2026-10-21', '2026-10-22', '2027-10-22', '2027-10-23'], 4));
    expect(out).toMatchObject({
      ok: true, written: 2,
      perDate: [
        { date: '2026-10-21', result: 'refused_past' },
        { date: '2026-10-22', result: 'opened' },
        { date: '2027-10-22', result: 'opened' },
        { date: '2027-10-23', result: 'refused_horizon', lastDate: '2027-10-22' },
      ],
    });
    const cab = await mod.openTourDates(cabinet(tour.plain, ['2026-10-21'], 4));
    expect(cab).toMatchObject({ ok: true, perDate: [{ result: 'opened' }] });
  });

  it('цена: открытая дата чатом не тронута и цена её цела; новая — без цены; кабинет без права места меняет, цену нет', async () => {
    await mod.openTourDates(cabinet(tour.plain, ['2027-06-28'], 5, { mayPrice: true, price: 7000 }));
    const before = (await row(tour.plain, '2027-06-28'))!;
    expect(before).toMatchObject({ slots: 5, price: '7000.00' });

    const out = await mod.openTourDates(chat(tour.plain, ['2027-06-28', '2027-06-29'], 8));
    expect(out).toMatchObject({ ok: true, perDate: [{ result: 'already_open', slots: 5 }, { result: 'opened' }] });
    expect(await row(tour.plain, '2027-06-28')).toMatchObject({ slots: 5, price: '7000.00', updated_at: before.updated_at });
    expect(await row(tour.plain, '2027-06-29')).toMatchObject({ slots: 8, price: null });

    await mod.openTourDates(cabinet(tour.plain, ['2027-06-28'], 9));
    expect(await row(tour.plain, '2027-06-28')).toMatchObject({ slots: 9, price: '7000.00' });

    // Владелец С правом цен открывает места без цены (поле «Цена» пустое,
    // карточка тура цену не шлёт) — цена даты не стирается (ревью 22.10).
    const owner = await mod.openTourDates(cabinet(tour.plain, ['2027-06-28'], 10, { mayPrice: true }));
    expect(owner).toMatchObject({ ok: true, perDate: [{ result: 'updated', from: 9 }] });
    expect(await row(tour.plain, '2027-06-28')).toMatchObject({ slots: 10, price: '7000.00' });
    // Переданная цена — меняется.
    await mod.openTourDates(cabinet(tour.plain, ['2027-06-28'], 10, { mayPrice: true, price: 7500 }));
    expect(await row(tour.plain, '2027-06-28')).toMatchObject({ slots: 10, price: '7500.00' });

    // Цена без права — ошибка вызывающего до базы, а не «база не ответила».
    await expect(mod.openTourDates({ ...chat(tour.plain, ['2027-06-30'], 8), rows: [{ date: '2027-06-30', slots: 8, price: 100 }] }))
      .rejects.toThrow(/без права цен/);
  });

  it('закрытая дата: чат не открывает (причина в ответе), кабинет открывает снова и снимает причину', async () => {
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
       VALUES ($1, '2027-07-20', 0, TRUE, 'Шторм')`,
      [tour.plain],
    );
    const out = await mod.openTourDates(chat(tour.plain, ['2027-07-20'], 6));
    expect(out).toMatchObject({ ok: true, written: 0, perDate: [{ result: 'refused_closed', reason: 'Шторм' }] });
    expect(await row(tour.plain, '2027-07-20')).toMatchObject({ is_cancelled: true, reason: 'Шторм', slots: 0 });

    const cab = await mod.openTourDates(cabinet(tour.plain, ['2027-07-20'], 6));
    expect(cab).toMatchObject({ ok: true, perDate: [{ result: 'reopened', reason: 'Шторм' }] });
    expect(await row(tour.plain, '2027-07-20')).toMatchObject({ is_cancelled: false, reason: null, slots: 6, deleted: false });
  });

  it('дату закрыл писатель без блокировки тура (SQL роута block) между чтением и записью — чат её не открывает', async () => {
    // Закрытие легло раньше нашей записи, но не зафиксировано: чтение
    // состояния его не видит (строки «нет»), а upsert ждёт его фиксации.
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
         SELECT $1::bigint, d, 0, true, $3::text FROM unnest($2::date[]) AS d
         ON CONFLICT (operator_tour_id, date) DO UPDATE SET
           is_cancelled = true, cancellation_reason = EXCLUDED.cancellation_reason, updated_at = NOW()`,
        [tour.plain, ['2027-07-15'], 'Шторм'],
      );
      const pending = mod.openTourDates(chat(tour.plain, ['2027-07-15', '2027-07-16'], 6));
      expect(await someoneWaitsOnLock(), 'upsert обязан ждать чужую вставку той же даты').toBe(true);
      await blocker.query('COMMIT');
      const out = await pending;
      expect(out).toMatchObject({
        ok: true, written: 1,
        perDate: [
          { date: '2027-07-15', result: 'refused_closed', reason: 'Шторм' },
          { date: '2027-07-16', result: 'opened' },
        ],
      });
      expect(await row(tour.plain, '2027-07-15')).toMatchObject({ is_cancelled: true, reason: 'Шторм', slots: 0 });
    } finally {
      blocker.release();
    }
  });

  it('дату открыл писатель без блокировки между чтением и записью — чат (skipExisting) её места не переписывает', async () => {
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      // Форма POST /api/operator/calendar: одна дата, 4 места.
      await other.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
         VALUES ($1, '2027-07-17', 4, FALSE)`,
        [tour.plain],
      );
      const pending = mod.openTourDates(chat(tour.plain, ['2027-07-17'], 6));
      expect(await someoneWaitsOnLock()).toBe(true);
      await other.query('COMMIT');
      const out = await pending;
      expect(out).toMatchObject({ ok: true, written: 0, perDate: [{ date: '2027-07-17', result: 'already_open', slots: 4 }] });
      expect(await row(tour.plain, '2027-07-17')).toMatchObject({ slots: 4 });
    } finally {
      other.release();
    }
  });

  it('снятая строка и строка без отметки (is_cancelled IS NULL) — открываются снова, отметки снимаются', async () => {
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, deleted_at)
       VALUES ($1, '2027-07-21', 3, FALSE, NOW()), ($1, '2027-07-22', 3, NULL, NULL)`,
      [tour.plain],
    );
    const out = await mod.openTourDates(chat(tour.plain, ['2027-07-21', '2027-07-22'], 6));
    expect(out).toMatchObject({
      ok: true, written: 2,
      perDate: [{ result: 'reopened', reason: null }, { result: 'reopened', reason: null }],
    });
    expect(await row(tour.plain, '2027-07-21')).toMatchObject({ deleted: false, is_cancelled: false, slots: 6 });
    expect(await row(tour.plain, '2027-07-22')).toMatchObject({ is_cancelled: false, slots: 6 });
  });

  it('дверь компании (1608): открытая, переписанная и подтверждённая дата её несут, отказ — нет; журнал чата колонку не пишет, а записанное раньше не стирается', async () => {
    const id = await addTour(operatorA, 'Дверь компании');
    const doors = async () => Object.fromEntries((await pool.query<{ date: string; via: string | null }>(
      `SELECT date::text AS date, company_opened_via AS via FROM tour_availability WHERE operator_tour_id = $1 ORDER BY date`, [id])).rows.map((r) => [r.date, r.via]));
    // Две даты открыл не кабинет: чат со своим журналом.
    await mod.openTourDates(chat(id, ['2027-07-01', '2027-07-02', '2027-07-03'], 6));
    expect(await doors()).toEqual({ '2027-07-01': null, '2027-07-02': null, '2027-07-03': null });
    await book(id, '2027-07-03', null, 5);
    // Кабинет: 01.07 переписана, 03.07 — отказ (записано 5), 04.07 — новая.
    const r = await mod.openTourDates(cabinet(id, ['2027-07-01', '2027-07-03', '2027-07-04'], 4));
    expect(r.ok && r.perDate.map((x) => x.result)).toEqual(['updated', 'refused_booked', 'opened']);
    expect(await doors()).toEqual({ '2027-07-01': 'cabinet', '2027-07-02': null, '2027-07-03': null, '2027-07-04': 'cabinet' });
    // Помощник назвал открытые даты: места прежние, слово компании записано там, где его не было.
    const again = await mod.openTourDates({ ...chat(id, ['2027-07-01', '2027-07-02'], 9), companyDoor: 'assistant' as const });
    expect(again.ok && again.written).toBe(0);
    expect(await row(id, '2027-07-02')).toMatchObject({ slots: 6 });
    expect(await doors()).toMatchObject({ '2027-07-01': 'cabinet', '2027-07-02': 'assistant' });
    // Чат закрытую дату не открывает, а новую запись поверх чужой двери не ставит.
    await mod.openTourDates({ ...chat(id, ['2027-07-04'], 9), skipExisting: false });
    expect(await doors()).toMatchObject({ '2027-07-04': 'cabinet' });
    // Дату сняли, и вернула её другая рука: прежняя дверь о новом открытии не говорит.
    await pool.query(`UPDATE tour_availability SET deleted_at = NOW() WHERE operator_tour_id = $1 AND date = '2027-07-04'`, [id]);
    await mod.openTourDates(chat(id, ['2027-07-04'], 9));
    expect(await row(id, '2027-07-04')).toMatchObject({ deleted: false, slots: 9 });
    expect(await doors()).toMatchObject({ '2027-07-04': null });
    await expect(pool.query(`UPDATE tour_availability SET company_opened_via = 'admin' WHERE operator_tour_id = $1`, [id])).rejects.toMatchObject({ code: '23514' });
  });

  it('помощник кабинета: без числа мест — вопрос и ни одной записи; с числом — правила чата и исход каждой даты', async () => {
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const ctx = {
      user: { userId: 'd0e10000-0000-4000-8000-0000000000aa', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['addSlots']>[0];
    const tasks = async () => Number((await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM agent_tasks WHERE capability = 'tour.add_slots'`)).rows[0]!.n);

    const asked = await new OperatorAgency().addSlots(ctx, `добавь слоты туру ${tour.agent} с 2027-09-28 по 2027-10-02`);
    expect(asked.response).toMatch(/Сколько мест/);
    expect(await tasks()).toBe(0);
    expect(await row(tour.agent, '2027-09-28')).toBeUndefined();

    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
       VALUES ($1, '2027-09-29', 0, TRUE, 'Шторм'), ($1, '2027-09-30', 4, FALSE, NULL)`,
      [tour.agent],
    );
    // «Сегодня» помощник берёт по Камчатке от часов процесса — часы фиксируются,
    // чтобы тест не протух вместе с сезоном 2027 года.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T00:00:00Z`));
    try {
      const res = await new OperatorAgency().addSlots(ctx, `добавь слоты туру ${tour.agent} с 2027-09-28 по 2027-10-02, 6 мест`);
      const perDate = (res.data as { perDate: Array<{ date: string; result: string }> }).perDate;
      expect(perDate.map((r) => [r.date, r.result])).toEqual([
        ['2027-09-28', 'opened'],
        ['2027-09-29', 'refused_closed'],
        ['2027-09-30', 'already_open'],
        ['2027-10-01', 'refused_season'],
        ['2027-10-02', 'refused_season'],
      ]);
      expect(res.response).toMatch(/Открыто \(1\)/);
      expect(res.response).toMatch(/закрыли вы.*«Шторм»/);
      expect(res.response).toMatch(/вне сезона тура/);
    } finally {
      vi.useRealTimers();
    }
    expect(await row(tour.agent, '2027-09-28')).toMatchObject({ slots: 6, price: null });
    expect(await row(tour.agent, '2027-09-29')).toMatchObject({ is_cancelled: true, reason: 'Шторм' });
    expect(await row(tour.agent, '2027-09-30')).toMatchObject({ slots: 4 });
    expect(await tasks()).toBe(1);

    // Скрытый тур: помощник называет причину, а не «не найден», и не пишет.
    const hidden = await new OperatorAgency().addSlots(ctx, `открой даты туру ${tour.off} 2027-06-03, 6 мест`);
    expect(hidden.response).toMatch(/Тур «Выключенный» скрыт/);
    expect(hidden.response).toMatch(/Ничего не открыто/);
    expect(await row(tour.off, '2027-06-03')).toBeUndefined();
  });

  it('помощник: «заблокируй/скрой/стоп», вопрос и дни недели — ни строки календаря, ни задачи; «A и B» — ровно две даты', async () => {
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const ctx = {
      user: { userId: 'd0e10000-0000-4000-8000-0000000000aa', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['addSlots']>[0];
    const t = await addTour(operatorA, 'Фразы помощника');
    const rows = async () => (await pool.query<{ date: string }>(
      `SELECT date::text AS date FROM tour_availability WHERE operator_tour_id = $1 ORDER BY date`, [t])).rows.map((r) => r.date);
    const tasks = async () => Number((await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM agent_tasks WHERE capability = 'tour.add_slots' AND resource_id = $1`, [t])).rows[0]!.n);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T00:00:00Z`));
    try {
      for (const phrase of [
        `заблокируй слоты на 2027-07-05 туру ${t}, группа 8 человек набрана`,
        `скрой слоты на 2027-07-05 туру ${t}, там уже 8 человек`,
        `стоп слоты на 2027-07-05 туру ${t}, 8 человек`,
        `есть ли свободные слоты на 2027-07-05 по туру ${t} для 8 человек`,
        `добавь слоты по субботам с 2027-07-01 по 2027-07-31 туру ${t}, 8 мест`,
        `открой даты туру ${t} 2027-08-05 2027-08-12, 6 мест`,
      ]) {
        const res = await new OperatorAgency().addSlots(ctx, phrase);
        expect(res.response, phrase).toMatch(/Ничего не (?:изменено|открыто)/);
      }
      expect(await rows()).toEqual([]);
      expect(await tasks()).toBe(0);

      const two = await new OperatorAgency().addSlots(ctx, `открой даты туру ${t} 2027-08-05 и 2027-08-12, 6 мест`);
      expect(two.response).toMatch(/Открыто \(2\)/);
      expect(await rows()).toEqual(['2027-08-05', '2027-08-12']);
      expect(await tasks()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('миграция 1420: «Лагуна Экспедиция» — даты по сезону тура, мест — вместимость; сезон и строки оператора не тронуты; снятые с витрины и туры не из списка — без дат; повтор ничего не добавляет', async () => {
    // Карточку и туры заводят 1323, 1339 и 1413; 1420 уже прошла при создании базы — в день сборки шаблона.
    const sql = readFileSync(join(process.cwd(), 'migrations/1420_laguna_expedition_open_dates.sql'), 'utf8');
    const lag = (await pool.query<{ id: string }>(`SELECT id::text AS id FROM partners WHERE slug = 'laguna-expedition'`)).rows[0]!.id;
    const bySlug = async (slug: string) => (await pool.query<{ id: string; max: number }>(
      `SELECT id::text AS id, max_participants AS max FROM operator_tours WHERE slug = $1`, [slug],
    )).rows[0]!;
    const winter = await bySlug('lagexp-mys-mayachnyj');
    const ny = await bySlug('lagexp-novyj-god-na-kamchatke');
    const year = await bySlug('lagexp-konnaya-progulka');
    const own = await bySlug('lagexp-dva-vulkana-avachinskij-pereval');
    const archived = await bySlug('lagexp-krabovoe-safari-v-avachinskoj-bukhte'); // снят с витрины 1408
    const draft = await bySlug('lagexp-khalaktyrskij-plyazh'); // черновик 1339
    const unlisted = await addTour(lag, 'Не из списка', { slug: 'lagexp-tur-ne-iz-spiska' });
    const kamchatkaDay = async () => (await pool.query<{ today: string; horizon: string }>(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kamchatka')::date::text AS today,
              ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year')::date::text AS horizon`,
    )).rows[0]!;

    // Что 1420 открыла при создании базы — судим без «сегодня»: шаблон базы
    // (tests/helpers/pg-schema) собирается один раз на набор миграций и мог быть
    // собран в другой камчатский день. Круглогодичный тур открыт от дня сборки
    // ровно на год вперёд, по вместимости. 1 января закрыла 1626 — строка та же, 1420.
    const made = (await pool.query<{ n: string; year_ahead: boolean; slots: number | null }>(
      `SELECT count(*)::text AS n, (max(date) = (min(date) + INTERVAL '1 year')::date) AS year_ahead, min(available_slots) AS slots
         FROM tour_availability WHERE operator_tour_id = $1 AND deleted_at IS NULL
          AND (COALESCE(is_cancelled, FALSE) = FALSE OR (date = '2027-01-01' AND cancellation_reason LIKE 'На сайте компании 29.12.2026%'))`,
      [year.id],
    )).rows[0]!;
    expect([Number(made.n) >= 366, made.year_ahead, made.slots]).toEqual([true, true, year.max]);

    // Дальше окно меряется от сегодня, поэтому строки трёх туров, которые сверяются
    // с окном, убраны и миграция повторена сейчас. Полночь по Камчатке посреди
    // повтора — повторяем на новом дне: «сегодня» теста и миграции обязаны совпасть.
    // Сезон зимней однодневки продлила 1626: здесь судится 1420, и пишет его она же.
    await pool.query(`UPDATE operator_tours SET season_start = NULL, season_end = NULL WHERE id = $1`, [winter.id]);
    let w = await kamchatkaDay();
    for (;;) {
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = ANY($1::bigint[])`, [[winter.id, ny.id, year.id]]);
      await pool.query(sql);
      const after = await kamchatkaDay();
      if (after.today === w.today) break;
      w = after;
    }
    const shift = async (n: number) => (await pool.query<{ d: string }>(`SELECT ($1::date + $2::int)::text AS d`, [w.today, n])).rows[0]!.d;

    /** Сколько дней в [from, to], обрезанном сегодня и горизонтом. */
    const expected = async (from: string | null, to: string | null) => Number((await pool.query<{ n: string }>(
      `SELECT GREATEST(0, LEAST(COALESCE($2::date, $4::date), $4::date) - GREATEST(COALESCE($1::date, $3::date), $3::date) + 1)::text AS n`,
      [from, to, w.today, w.horizon],
    )).rows[0]!.n);
    const dates = async (id: string) => (await pool.query<{ n: string; min_slots: number | null; max_slots: number | null; first: string | null; last: string | null }>(
      `SELECT count(*)::text AS n, min(available_slots) AS min_slots, max(available_slots) AS max_slots,
              min(date)::text AS first, max(date)::text AS last
         FROM tour_availability WHERE operator_tour_id = $1 AND COALESCE(is_cancelled, FALSE) = FALSE AND deleted_at IS NULL`,
      [id],
    )).rows[0]!;
    const season = async (id: string) => (await pool.query<{ s: string | null; e: string | null }>(
      `SELECT season_start::text AS s, season_end::text AS e FROM operator_tours WHERE id = $1`, [id],
    )).rows[0]!;
    const total = async () => Number((await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM tour_availability a JOIN operator_tours t ON t.id = a.operator_tour_id
         JOIN partners p ON p.id = t.operator_id WHERE p.slug = 'laguna-expedition'`,
    )).rows[0]!.n);

    // Зимняя однодневка: окно зимнего маршрута, каждый день, по вместимости.
    expect(await season(winter.id)).toEqual({ s: '2026-11-13', e: '2027-04-10' });
    const wd = await dates(winter.id);
    expect(Number(wd.n)).toBe(await expected('2026-11-13', '2027-04-10'));
    if (Number(wd.n) > 0) expect([wd.min_slots, wd.max_slots]).toEqual([winter.max, winter.max]);
    // Новогодний на 7 дней: выезды 25.12–08.01, конец сезона — последний выезд + 6 дней.
    expect(await season(ny.id)).toEqual({ s: '2026-12-25', e: '2027-01-14' });
    const nd = await dates(ny.id);
    expect(Number(nd.n)).toBe(await expected('2026-12-25', '2027-01-08'));
    if (Number(nd.n) > 0) expect([nd.min_slots, nd.max_slots, nd.last]).toEqual([ny.max, ny.max, '2027-01-08']);
    // Сезон не назван: круглый год до горизонта, сезон не пишется.
    expect(await season(year.id)).toEqual({ s: null, e: null });
    const yd = await dates(year.id);
    expect(Number(yd.n)).toBe(await expected(null, null));
    expect([yd.first, yd.last, yd.min_slots]).toEqual([w.today, w.horizon, year.max]);
    // Снятые с витрины — ни даты, ни сезона.
    for (const t of [archived, draft]) {
      expect(Number((await dates(t.id)).n), t.id).toBe(0);
      expect(await season(t.id), t.id).toEqual({ s: null, e: null });
    }

    // Оператор поставил свой сезон и свои строки: повтор миграции их не трогает,
    // даты — только в окне оператора.
    await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1`, [own.id]);
    await pool.query(`UPDATE operator_tours SET season_start = '2027-01-10', season_end = '2027-02-10' WHERE id = $1`, [own.id]);
    const openDay = await shift(3);
    const closedDay = await shift(5);
    await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1 AND date IN ($2::date, $3::date)`, [year.id, openDay, closedDay]);
    await pool.query(`INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 3)`, [year.id, openDay]);
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason) VALUES ($1, $2::date, 12, TRUE, 'ремонт вездехода')`,
      [year.id, closedDay],
    );
    // Тур из списка, который оператор снял с витрины, повтор не открывает.
    const hidden = await bySlug('lagexp-kamchatka-letnij-ekspress');
    await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1`, [hidden.id]);
    await pool.query(`UPDATE operator_tours SET is_published = FALSE, season_start = NULL, season_end = NULL WHERE id = $1`, [hidden.id]);
    await pool.query(sql);
    expect(Number((await dates(hidden.id)).n)).toBe(0);
    expect(await season(hidden.id)).toEqual({ s: null, e: null });
    expect(await season(own.id)).toEqual({ s: '2027-01-10', e: '2027-02-10' });
    const od = await dates(own.id);
    expect(Number(od.n)).toBe(await expected('2027-01-10', '2027-02-10'));
    if (Number(od.n) > 0) expect([od.first, od.last]).toEqual(['2027-01-10', '2027-02-10']);
    expect(await row(year.id, openDay)).toMatchObject({ slots: 3, is_cancelled: false });
    expect(await row(year.id, closedDay)).toMatchObject({ is_cancelled: true, reason: 'ремонт вездехода' });
    // Тур карточки не из списка и снятые с витрины — не тронуты и на повторе.
    for (const id of [unlisted, archived.id, draft.id]) {
      expect(Number((await dates(id)).n), id).toBe(0);
      expect(await season(id), id).toEqual({ s: null, e: null });
    }

    // Повтор миграции: ни строки, ни правки сезона.
    const before = await total();
    await pool.query(sql);
    expect(await total()).toBe(before);
    expect(await season(ny.id)).toEqual({ s: '2026-12-25', e: '2027-01-14' });
  });

  it('миграция 1421: зима «Лагуны» закрыта у пяти туров — даты закрыты, а не удалены; бронь, удержание мест и правка оператора сильнее; остальные туры и даты вне окна не тронуты; повтор ничего не меняет', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1421_laguna_expedition_winter_closed.sql'), 'utf8');
    const lag = (await pool.query<{ id: string }>(`SELECT id::text AS id FROM partners WHERE slug = 'laguna-expedition'`)).rows[0]!.id;
    const tourId = async (slug: string) => (await pool.query<{ id: string }>(`SELECT id::text AS id FROM operator_tours WHERE slug = $1`, [slug])).rows[0]!.id;
    const canyon = await tourId('lagexp-kanon-opasnyj');
    const flight = await tourId('lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki');
    const horses = await tourId('lagexp-konnaya-progulka'); // не из списка: зимой открыт

    // Свои даты сцены: не зависят от того, какой сегодня день и что открыла 1420.
    const days = ['2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18', '2027-05-15', '2026-11-30'];
    for (const id of [canyon, flight, horses]) {
      await pool.query(`DELETE FROM tour_seat_holds WHERE tour_id = $1`, [id]);
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1 AND date = ANY($2::date[])`, [id, days]);
      for (const d of days) {
        await pool.query(`INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 8)`, [id, d]);
      }
    }
    // 16.01 — бронь (занятые места), 17.01 — удержание мест, 18.01 — оператор правил дату.
    await pool.query(`UPDATE tour_availability SET booked_slots = 2 WHERE operator_tour_id = $1 AND date = '2027-01-16'`, [canyon]);
    await pool.query(
      `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via)
       VALUES ($1::uuid, $2, '2027-01-17', 2, 'lead', 'scene-1421', 'site')`,
      [lag, canyon],
    );
    await pool.query(
      `UPDATE tour_availability SET created_at = NOW() - INTERVAL '1 day' WHERE operator_tour_id = $1 AND date = '2027-01-18'`,
      [canyon],
    );

    await pool.query(sql);

    const state = async (id: string, d: string) => (await pool.query<{ closed: boolean; reason: string | null; slots: number; deleted: boolean }>(
      `SELECT COALESCE(is_cancelled, FALSE) AS closed, cancellation_reason AS reason, available_slots AS slots, deleted_at IS NOT NULL AS deleted
         FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`,
      [id, d],
    )).rows[0];
    // Зимняя дата закрыта, не удалена; места остались — оператор откроет её одной кнопкой.
    for (const id of [canyon, flight]) {
      const st = await state(id, '2027-01-15');
      expect(st, id).toMatchObject({ closed: true, slots: 8, deleted: false });
      expect(st?.reason).toMatch(/^Закрыто Ведаром: зимой тур по его описанию под вопросом \(1421\)/);
    }
    expect((await state(flight, '2027-01-16'))?.closed).toBe(true);
    // Бронь, удержание мест и правка оператора — дата открыта.
    expect((await state(canyon, '2027-01-16'))?.closed).toBe(false);
    expect((await state(canyon, '2027-01-17'))?.closed).toBe(false);
    expect((await state(canyon, '2027-01-18'))?.closed).toBe(false);
    // Вне окна (до 01.12 и после 30.04) — открыто.
    expect((await state(canyon, '2027-05-15'))?.closed).toBe(false);
    expect((await state(canyon, '2026-11-30'))?.closed).toBe(false);
    // Тур не из списка — зимой открыт.
    expect((await state(horses, '2027-01-15'))?.closed).toBe(false);

    // Оператор открыл зимнюю дату сам (дата создана 1420 раньше — сутки назад,
    // правка сдвигает updated_at триггером) — повтор её не закрывает;
    // закрытые остаются как есть.
    await pool.query(
      `UPDATE tour_availability SET is_cancelled = FALSE, cancellation_reason = NULL, created_at = NOW() - INTERVAL '1 day'
        WHERE operator_tour_id = $1 AND date = '2027-01-15'`,
      [flight],
    );
    await pool.query(sql);
    expect((await state(flight, '2027-01-15'))?.closed).toBe(false);
    expect((await state(canyon, '2027-01-15'))?.closed).toBe(true);
    expect((await state(canyon, '2027-01-16'))?.closed).toBe(false);
  });

  it('миграция 1626: даты «Лагуны» по календарю её сайта — открыто только закрытое Ведаром, дата компании, бронь и чужой сезон сильнее; повтор ничего не меняет', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1626_laguna_expedition_dates_by_site_2912.sql'), 'utf8');
    const REASON = 'Закрыто Ведаром: зимой тур по его описанию под вопросом (1421). Если тур ходит — откройте даты.';
    const tour = async (slug: string) => (await pool.query<{ id: string; cap: number }>(
      `SELECT id::text AS id, max_participants AS cap FROM operator_tours WHERE slug = $1`, [slug])).rows[0]!;
    const cape = await tour('lagexp-na-kraj-sveta-mys-mayachnyj');
    const flight = await tour('lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki');
    const canyon = await tour('lagexp-kanon-opasnyj');
    const snow = await tour('lagexp-mys-mayachnyj');
    const nart = await tour('lagexp-dva-vulkana-avachinskij-pereval');
    const [horses, dawn, lakes, sea] = await Promise.all(
      ['lagexp-konnaya-progulka', 'lagexp-pervyj-rassvet', 'lagexp-zelenovskie-ozerki', 'lagexp-okhotskoe-more'].map(tour));

    // Свои даты сцены: ни «сегодня», ни след прежних сцен исхода не решают.
    // День раньше сегодняшнего миграция не открывает и не добавляет: после
    // 30.04.2027 проверять на этих датах нечего.
    const today = (await pool.query<{ d: string }>(`SELECT (NOW() AT TIME ZONE 'Asia/Kamchatka')::date::text AS d`)).rows[0]!.d;
    const ids = [cape, flight, canyon, snow, nart, horses, dawn, lakes, sea].map((t) => t!.id);
    await pool.query(`DELETE FROM tour_seat_holds WHERE tour_id = ANY($1::bigint[])`, [ids]);
    await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = ANY($1::bigint[]) AND date BETWEEN '2026-12-29' AND '2027-05-01'`, [ids]);
    const put = (id: string, d: string, slots: number, by: 'vedar' | 'company' | null) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason, closed_by)
       VALUES ($1, $2::date, $3, $4, $5, $6)`,
      [id, d, slots, by !== null, by === 'vedar' ? REASON : by === 'company' ? 'Заблокировано оператором' : null, by === 'vedar' ? 'platform' : null]);
    for (const d of ['2027-03-30', '2027-03-31', '2027-04-01']) await put(cape.id, d, cape.cap, 'vedar');
    await put(cape.id, '2027-03-29', cape.cap, 'company');
    await put(cape.id, '2027-03-28', cape.cap + 3, 'vedar');
    for (const d of ['2027-01-01', '2027-04-29', '2027-04-30']) await put(flight.id, d, flight.cap, 'vedar');
    await put(canyon.id, '2027-04-30', canyon.cap, 'vedar');
    await put(horses!.id, '2027-03-30', horses!.cap, 'vedar');
    await put(snow.id, '2027-04-15', 3, 'company');
    for (const t of [horses, dawn, lakes, sea]) await put(t!.id, '2027-01-01', t!.cap, null);
    await pool.query(`UPDATE tour_availability SET booked_slots = 1 WHERE operator_tour_id = $1 AND date = '2027-01-01'`, [dawn!.id]);
    await pool.query(`UPDATE tour_availability SET created_at = NOW() - INTERVAL '1 day' WHERE operator_tour_id = $1 AND date = '2027-01-01'`, [lakes!.id]);
    await pool.query(`UPDATE operator_tours SET season_start = '2026-11-13', season_end = '2027-04-10' WHERE id = $1`, [snow.id]);
    await pool.query(`UPDATE operator_tours SET season_start = '2026-11-13', season_end = '2027-04-30' WHERE id = $1`, [nart.id]); // до 30.04 его поставила компания

    await pool.query(sql);
    const day = async (id: string, d: string) => (await pool.query<{ closed: boolean; by: string | null; reason: string | null; slots: number; origin: string | null }>(
      `SELECT COALESCE(is_cancelled, FALSE) AS closed, closed_by AS by, cancellation_reason AS reason, available_slots AS slots, slots_origin AS origin
         FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`, [id, d])).rows[0];
    const check = async () => {
      if (today >= '2027-03-28') return;
      expect(await day(cape.id, '2027-03-31')).toEqual({ closed: false, by: null, reason: null, slots: cape.cap, origin: 'platform_capacity' });
      expect(await day(cape.id, '2027-03-28')).toMatchObject({ closed: false, origin: null });      // число мест не вместимость — метки нет
      expect(await day(cape.id, '2027-04-01')).toMatchObject({ closed: true, by: 'platform' });     // после конца выездов
      expect(await day(cape.id, '2027-03-29')).toMatchObject({ closed: true, reason: 'Заблокировано оператором' });
      expect((await day(flight.id, '2027-04-30'))?.closed).toBe(false);
      expect(await day(flight.id, '2027-01-01')).toMatchObject({ closed: true, by: 'platform' });   // выезда на сайте нет
      expect(await day(canyon.id, '2027-04-30')).toMatchObject({ closed: false, origin: 'platform_capacity' });
      expect(await day(horses!.id, '2027-03-30')).toMatchObject({ closed: true, by: 'platform' });  // тур не из списка открываемых
      // Снегоход: сезон и даты до 30.04; закрытое компанией — закрыто; чужой сезон не тронут.
      const season = async (id: string) => (await pool.query<{ e: string }>(`SELECT season_end::text AS e FROM operator_tours WHERE id = $1`, [id])).rows[0]!.e;
      expect([await season(snow.id), await season(nart.id)]).toEqual(['2027-04-30', '2027-04-30']);
      expect(await day(snow.id, '2027-04-30')).toMatchObject({ closed: false, slots: snow.cap, origin: 'platform_capacity' });
      expect(await day(snow.id, '2027-04-15')).toMatchObject({ closed: true, slots: 3 });
      expect(await day(nart.id, '2027-04-30')).toBeUndefined();
      // 1 января: закрыто, но не «по описанию тура»; бронь и правка компании сильнее.
      for (const t of [horses, sea]) {
        const st = await day(t!.id, '2027-01-01');
        expect(st).toMatchObject({ closed: true, by: null });
        expect(st?.reason).toMatch(/^На сайте компании 29\.12\.2026 выезда в этот день нет/);
      }
      expect((await day(dawn!.id, '2027-01-01'))?.closed).toBe(false);
      expect((await day(lakes!.id, '2027-01-01'))?.closed).toBe(false);
    };
    await check();
    const snapshot = async () => (await pool.query(
      `SELECT operator_tour_id::text, date::text, is_cancelled, available_slots, updated_at::text FROM tour_availability
        WHERE operator_tour_id = ANY($1::bigint[]) ORDER BY 1, 2`, [ids])).rows;
    const before = await snapshot();
    await pool.query(sql);
    await check();
    expect(await snapshot()).toEqual(before);
  });

  it('миграция 1435: дату, закрытую Ведаром, отличает признак, а не слова; правка закрытия оператором его стирает; бронь и чтение говорят, кто закрыл', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1435_availability_closed_by.sql'), 'utf8');
    const { isClosedByPlatform, datesClosedByPlatform } = await import('@/lib/tours/date-closure');
    const { closeTourDates } = await import('@/lib/tours/availability-close');
    const reserve = await import('@/lib/bookings/reserve');
    const REASON = 'Закрыто Ведаром: зимой тур по его описанию под вопросом (1421). Если тур ходит — откройте даты.';
    const t = await addTour(operatorA, 'Тур 1435');
    const put = (d: string, closed: boolean, reason: string | null) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
       VALUES ($1, $2::date, 8, $3, $4)`, [t, d, closed, reason],
    );
    await put('2027-02-01', true, REASON);                       // закрыл Ведар
    await put('2027-02-02', true, 'Заблокировано оператором');   // закрыл оператор
    await put('2027-02-03', false, null);                        // открыта
    await put('2027-02-04', true, REASON);                       // закрыл Ведар, строка потом снята
    await pool.query(`UPDATE tour_availability SET deleted_at = NOW() WHERE operator_tour_id = $1 AND date = '2027-02-04'`, [t]);
    await put('2027-02-05', true, REASON);
    await put('2027-02-06', true, REASON);
    // Оператор закрыл дату словами, похожими на слова Ведара, — это его закрытие.
    await put('2027-02-07', true, 'Закрыто Ведаром? Нет, это я закрыл');
    const by = async (d: string) => (await pool.query<{ closed_by: string | null }>(
      `SELECT closed_by FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`, [t, d],
    )).rows[0]?.closed_by ?? null;
    // Новая строка признака не несёт, какой бы ни была причина: его ставит миграция.
    expect(await by('2027-02-01')).toBeNull();
    expect(await isClosedByPlatform(t, '2027-02-01')).toBe(false);

    await pool.query(sql);
    expect(await by('2027-02-01')).toBe('platform');
    expect(await by('2027-02-02')).toBeNull();
    expect(await by('2027-02-03')).toBeNull();
    expect(await by('2027-02-04')).toBeNull();   // снятая строка не размечается
    expect(await by('2027-02-05')).toBe('platform');
    expect(await by('2027-02-07')).toBeNull();   // причина не слово в слово — не Ведар

    // Чтение: только живая закрытая строка с признаком.
    expect(await isClosedByPlatform(t, '2027-02-01')).toBe(true);
    for (const d of ['2027-02-02', '2027-02-03', '2027-02-04', '2027-02-07', '2027-02-20']) {
      expect(await isClosedByPlatform(t, d), d).toBe(false);
    }
    expect(await datesClosedByPlatform(t, '2027-02-01', '2027-02-28')).toEqual(['2027-02-01', '2027-02-05', '2027-02-06']);
    expect(await datesClosedByPlatform(t, '2027-02-02', '2027-02-04')).toEqual([]);

    // Бронь: о дате, закрытой Ведаром, — свои слова; о закрытой оператором — прежние.
    const refusal = async (d: string) => {
      const days = await reserve.readTourDays(pool, t, d, d);
      try {
        reserve.assertDaysOpen(days, { participants: 2, maxParticipants: 10, durationDays: 1 });
      } catch (e) {
        return e as InstanceType<typeof reserve.ReserveError>;
      }
      return null;
    };
    const byVedar = await refusal('2027-02-01');
    expect(byVedar?.code).toBe('DATE_CLOSED_BY_PLATFORM');
    expect(byVedar?.message).toContain('закрыл Ведар по описанию тура — оператор её не закрывал');
    const byOperator = await refusal('2027-02-02');
    expect(byOperator?.code).toBe('DATE_BLOCKED');
    expect(byOperator?.message).toBe('Оператор закрыл приём заявок на эту дату.');
    expect(await refusal('2027-02-03')).toBeNull();

    // Оператор открыл дату в кабинете — она открыта, и оценка Ведара к ней больше не относится.
    expect(await mod.openTourDates(cabinet(t, ['2027-02-01'], 8))).toMatchObject({ ok: true, perDate: [{ result: 'reopened' }] });
    expect(await by('2027-02-01')).toBeNull();
    expect(await isClosedByPlatform(t, '2027-02-01')).toBe(false);
    expect(await refusal('2027-02-01')).toBeNull();

    // Оператор закрыл своими словами дату, которую закрывал Ведар, — теперь это его закрытие.
    expect(await closeTourDates(pool, { operatorId: operatorA, tourId: t, dates: ['2027-02-05'], reason: 'Заблокировано оператором' }))
      .toEqual({ ok: true, closed: 1 });
    expect(await by('2027-02-05')).toBeNull();
    expect((await refusal('2027-02-05'))?.code).toBe('DATE_BLOCKED');

    // Правка не о закрытии (места) признак не трогает.
    await pool.query(`UPDATE tour_availability SET available_slots = 6 WHERE operator_tour_id = $1 AND date = '2027-02-06'`, [t]);
    expect(await by('2027-02-06')).toBe('platform');

    // База не даёт признак открытой дате и не знает других значений.
    await expect(pool.query(`UPDATE tour_availability SET closed_by = 'platform' WHERE operator_tour_id = $1 AND date = '2027-02-03'`, [t]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(`UPDATE tour_availability SET closed_by = 'operator' WHERE operator_tour_id = $1 AND date = '2027-02-02'`, [t]))
      .rejects.toMatchObject({ code: '23514' });

    // Повтор миграции: открытая и перезакрытая оператором даты признак не получают обратно.
    await pool.query(sql);
    expect(await by('2027-02-01')).toBeNull();
    expect(await by('2027-02-05')).toBeNull();
    expect(await by('2027-02-06')).toBe('platform');

    // Строку с признаком сняли из календаря: признак в ней остался, но дата больше не «закрыта Ведаром».
    expect(await isClosedByPlatform(t, '2027-02-06')).toBe(true);
    await pool.query(`UPDATE tour_availability SET deleted_at = NOW() WHERE operator_tour_id = $1 AND date = '2027-02-06'`, [t]);
    expect(await by('2027-02-06')).toBe('platform');
    expect(await isClosedByPlatform(t, '2027-02-06')).toBe(false);
    expect(await datesClosedByPlatform(t, '2027-02-01', '2027-02-28')).toEqual([]);
  });

  it('миграция 1543: метка «число мест назвал Ведар» — только нетронутым будущим датам 1420 «Лагуны» с местами по вместимости; время правки не сдвинуто; правка числа мест метку стирает, закрытие и счётчик оплаченных — нет', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1543_availability_slots_origin.sql'), 'utf8');
    const lag = (await pool.query<{ id: string }>(`SELECT id::text AS id FROM partners WHERE slug = 'laguna-expedition'`)).rows[0]!.id;
    const applied = (await pool.query<{ at: string }>(
      `SELECT applied_at::text AS at FROM _migrations WHERE name = '1420_laguna_expedition_open_dates.sql'`,
    )).rows[0]!.at;
    // Шаблон базы: 1543 прошла сразу после 1420 и 1421 — метка стоит, и только на строках 1420
    // «Лагуны» с местами по вместимости (закрыть дату сцены выше могли — закрытие метку не снимает).
    // Семь туров, которым метку поставила и 1626 (её сцена выше), здесь не судятся.
    const tpl = (await pool.query<{ marked: string; off_rule: string }>(
      `SELECT count(*) FILTER (WHERE ta.slots_origin = 'platform_capacity')::text AS marked,
              count(*) FILTER (WHERE ta.slots_origin = 'platform_capacity' AND NOT (
                p.slug = 'laguna-expedition' AND ta.available_slots = t.max_participants
                AND ta.created_at BETWEEN $1::timestamptz - INTERVAL '10 minutes' AND $1::timestamptz))::text AS off_rule
         FROM tour_availability ta
         JOIN operator_tours t ON t.id = ta.operator_tour_id
         JOIN partners p ON p.id = t.operator_id
        WHERE t.slug IS NULL OR t.slug NOT IN (
          'lagexp-mys-mayachnyj', 'lagexp-dva-vulkana-avachinskij-pereval', 'lagexp-na-kraj-sveta-mys-mayachnyj',
          'lagexp-mys-mayachnyj-khalaktyrskij-plyazh', 'lagexp-kanon-opasnyj',
          'lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya',
          'lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki')`,
      [applied],
    )).rows[0]!;
    expect(Number(tpl.marked)).toBeGreaterThan(0);
    expect(tpl.off_rule).toBe('0');

    // Свои строки сцены — не зависят от дня сборки шаблона и от сцен выше.
    const own = await addTour(lag, 'Лагуна 1543', { max_participants: 9 });
    const other = await addTour(operatorA, 'Не Лагуна 1543', { max_participants: 9 });
    const day = async (n: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [n],
    )).rows[0]!.d;
    const IN_1420 = `$5::timestamptz - INTERVAL '1 minute'`;
    const put = (tour: string, date: string, slots: number, o: { created?: 'in1420' | 'now'; editedMin?: number; closed?: boolean; deleted?: boolean } = {}) =>
      pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, deleted_at, created_at, updated_at)
         VALUES ($1, $2::date, $3, $4, CASE WHEN $6::boolean THEN NOW() END,
                 CASE WHEN $7::text = 'now' THEN NOW() ELSE ${IN_1420} END,
                 CASE WHEN $7::text = 'now' THEN NOW() ELSE ${IN_1420} END + make_interval(mins => $8::int))`,
        [tour, date, slots, o.closed ?? false, applied, o.deleted ?? false, o.created ?? 'in1420', o.editedMin ?? 0],
      );
    const d = { fit: await day(30), notCap: await day(31), edited: await day(32), past: await day(-2), later: await day(33),
      closed: await day(34), deleted: await day(35), fit2: await day(36) };
    await put(own, d.fit, 9);
    await put(own, d.notCap, 7);
    await put(own, d.edited, 9, { editedMin: 2 });
    await put(own, d.past, 9);
    await put(own, d.later, 9, { created: 'now' });   // компания открыла позже сама — не 1420
    await put(own, d.closed, 9, { closed: true });
    await put(own, d.deleted, 9, { deleted: true });
    await put(own, d.fit2, 9);
    await put(other, d.fit, 9);
    const row = async (tour: string, date: string) => (await pool.query<{ origin: string | null; updated: string }>(
      `SELECT slots_origin AS origin, updated_at::text AS updated FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date`,
      [tour, date],
    )).rows[0]!;
    const before = await row(own, d.fit);
    expect(before.origin).toBeNull();

    await pool.query(sql);
    const marked = async (tour: string, date: string) => (await row(tour, date)).origin;
    expect(await marked(own, d.fit)).toBe('platform_capacity');
    expect(await marked(own, d.fit2)).toBe('platform_capacity');
    for (const [k, v] of Object.entries({ notCap: d.notCap, edited: d.edited, past: d.past, later: d.later, closed: d.closed, deleted: d.deleted })) {
      expect(await marked(own, v), k).toBeNull();
    }
    expect(await marked(other, d.fit)).toBeNull();
    // Метка не правка мест: время правки то же, перепись сезона видит дату 1420 по-прежнему.
    expect((await row(own, d.fit)).updated).toBe(before.updated);
    // Триггер времени после миграции снова включён.
    const tg = (await pool.query<{ on: string }>(
      `SELECT tgenabled::text AS on FROM pg_trigger WHERE tgname = 'trigger_tour_availability_timestamp'`,
    )).rows[0]!;
    expect(tg.on).toBe('O');

    // Счётчик оплаченных мест, закрытие и открытие даты метку не трогают: число на дате всё ещё Ведара.
    await pool.query(`UPDATE tour_availability SET booked_slots = 1 WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.fit]);
    expect((await row(own, d.fit)).updated).not.toBe(before.updated);
    await pool.query(`UPDATE tour_availability SET is_cancelled = TRUE, cancellation_reason = 'стоп' WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.fit]);
    await pool.query(`UPDATE tour_availability SET is_cancelled = FALSE, cancellation_reason = NULL WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.fit]);
    expect(await marked(own, d.fit)).toBe('platform_capacity');
    // То же число мест записано заново (повтор вставки) — метка на месте: число не менялось.
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 9)
       ON CONFLICT (operator_tour_id, date) DO UPDATE SET available_slots = EXCLUDED.available_slots`, [own, d.fit]);
    expect(await marked(own, d.fit)).toBe('platform_capacity');
    // Другое число мест — его назвал уже не Ведар: метка стёрта.
    await pool.query(`UPDATE tour_availability SET available_slots = 6 WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.fit]);
    expect(await marked(own, d.fit)).toBeNull();
    // Запись, которая сама ставит метку строке без метки, её сохраняет, даже меняя число.
    await pool.query(
      `UPDATE tour_availability SET available_slots = 9, slots_origin = 'platform_capacity' WHERE operator_tour_id = $1 AND date = $2::date`,
      [own, d.notCap]);
    expect(await marked(own, d.notCap)).toBe('platform_capacity');
    // Других значений база не знает.
    await expect(pool.query(`UPDATE tour_availability SET slots_origin = 'operator' WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.fit2]))
      .rejects.toMatchObject({ code: '23514' });

    // Повтор миграции: стёртую метку не возвращает (строку правили), остальное не трогает.
    await pool.query(sql);
    expect(await marked(own, d.fit)).toBeNull();
    expect(await marked(own, d.fit2)).toBe('platform_capacity');
    expect(await marked(own, d.edited)).toBeNull();

    // Чтение страницы тура: метка доходит до сервера, в браузер — только даты и слова.
    const { loadTourOpenSlots } = await import('@/lib/tours/tour-slots');
    const { loadCompactDates } = await import('@/lib/tours/compact-dates-load');
    const read = await loadTourOpenSlots(own);
    if (read.status !== 'ok') throw new Error(`даты тура не прочитаны: ${read.status}`);
    const flag = new Map(read.slots.map((x) => [x.date, x.vedar_seats]));
    expect([flag.get(d.fit2), flag.get(d.notCap), flag.get(d.fit), flag.get(d.edited), flag.get(d.later)])
      .toEqual([true, true, false, false, false]);
    expect(flag.has(d.closed) || flag.has(d.deleted) || flag.has(d.past)).toBe(false);
    const compact = await loadCompactDates(own);
    expect(compact.vedar?.dates).toEqual([d.notCap, d.fit2].sort());
    expect(compact.vedar?.tourNote).toMatch(/^Часть дат этого тура открыл Ведар/);
    // Ответ целиком: режим, даты и строки сервера; цифр, кроме дат, нет — число мест не уходит ни под каким ключом.
    expect(Object.keys(compact).sort()).toEqual(['dates', 'mode', 'vedar']);
    expect(Object.keys(compact.vedar ?? {}).sort()).toEqual(['dateNote', 'dates', 'tourNote']);
    expect(JSON.stringify(compact).replace(/\d{4}-\d{2}-\d{2}/g, '').match(/\d+/g)).toBeNull();

    // План, записанный до метки (ревью #4207): чтение сверяет даты туров одним
    // запросом — метка снимает число, дата без метки и снятая строка — как были.
    await pool.query(`UPDATE tour_availability SET slots_origin = 'platform_capacity' WHERE operator_tour_id = $1 AND date = $2::date`, [own, d.deleted]);
    const { markVedarSeatsOnRead } = await import('@/lib/planner/seats-origin-on-read');
    const planDay = (tourId: string, date: string) => ({ realTour: { tourId, maxParticipants: 9 }, availability: 'open' as const, availableDate: date, slotsRemaining: 9 });
    const plan = await markVedarSeatsOnRead([planDay(own, d.fit2), planDay(own, d.fit), planDay(own, d.deleted), planDay(other, d.fit2)], 2, 'pg');
    expect(plan.read).toBe('checked');
    expect(plan.days.map((x) => [x.vedarSeats === true, x.slotsRemaining ?? null])).toEqual([[true, null], [false, 9], [false, 9], [false, 9]]);
    // Метка в плане, которой в базе больше нет (оператор поменял число мест,
    // дату удалили), снимается; та, что держится, остаётся (ревью Bugbot #4207).
    const markedDay = (date: string) => ({ realTour: { tourId: own, maxParticipants: 9 }, availability: 'open' as const, availableDate: date, vedarSeats: true });
    const again = await markVedarSeatsOnRead([markedDay(d.fit2), markedDay(d.fit), markedDay(d.deleted)], 2, 'pg');
    expect(again.read).toBe('checked');
    expect(again.days.map((x) => [x.vedarSeats === true, x.availability])).toEqual([[true, 'open'], [false, 'unread'], [false, 'unread']]);
  });

  it('миграция 1543, кабинет оператора на сайте: число мест на дате Ведара — с пометкой в расписании тура, календаре, ближайших выездах и свободных датах; переписал число в расписании тура — пометка снята, то же число — нет', async () => {
    // Свой оператор: «ближайшие выезды» берут пять ближайших дат кабинета, и
    // даты других сцен в них не попадут.
    const opC = 'd0e10000-0000-4000-8000-00000000000c';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Оператор метки в кабинете', 'operator', '{}'::jsonb, 'dates-op-c', TRUE, TRUE, 'active')`, [opC],
    );
    const t = await addTour(opC, 'Кабинет и метка', { max_participants: 7 });
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0]!.d;
    const [dv, dp] = [await day(1), await day(2)];
    // dv — число назвал Ведар (вместимость 7), dp — число оператора (5).
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
       VALUES ($1, $2::date, 7, FALSE, 'platform_capacity'), ($1, $3::date, 5, FALSE, NULL)`,
      [t, dv, dp],
    );

    const team = await import('@/lib/operators/team-access');
    const { NextRequest } = await import('next/server');
    const ctx = { userId: 'd0e10000-0000-4000-8000-0000000000cc', role: 'operator', partnerId: opC, access: { kind: 'owner', partnerId: opC } };
    vi.mocked(team.requireOperatorTeam).mockImplementation(async () => ctx as unknown as Awaited<ReturnType<typeof team.requireOperatorTeam>>);
    try {
      const { getAvailability, addAvailability } = await import('@/lib/api/operator-tours');
      const marks = async () => (await getAvailability(BigInt(t), dv, dp) as Array<{ date: string; available_slots: number; vedar_seats: boolean }>)
        .map((r) => [r.date, r.available_slots, r.vedar_seats]);
      // Расписание тура (страница тура в кабинете): чтение и роут, который
      // зовёт страница. Роут сверяет тур с кабинетом через operatorAccess —
      // в этом файле он подменён на оператора A, на один вызов — оператор C.
      expect(await marks()).toEqual([[dv, 7, true], [dp, 5, false]]);
      vi.mocked(team.operatorAccess).mockResolvedValueOnce({ kind: 'owner', partnerId: opC } as Awaited<ReturnType<typeof team.operatorAccess>>);
      const { GET: schedGET } = await import('@/app/api/hub/operator/tours/[id]/availability/route');
      const sched = await schedGET(
        new NextRequest(`http://localhost/api/hub/operator/tours/${t}/availability?from=${dv}&to=${dp}`),
        { params: Promise.resolve({ id: t }) },
      );
      expect(sched.status).toBe(200);
      const schedBody = await sched.json() as { data: Array<{ date: string; available_slots: number; vedar_seats: boolean }> };
      expect(schedBody.data.map((r) => [r.date, r.available_slots, r.vedar_seats])).toEqual([[dv, 7, true], [dp, 5, false]]);

      // Календарь кабинета: месяц (ячейка и панель дня) — по месяцу каждой даты.
      const { GET: monthGET } = await import('@/app/api/hub/operator/bookings-calendar/route');
      for (const [d, vedar] of [[dv, true], [dp, false]] as const) {
        const res = await monthGET(new NextRequest(`http://localhost/api/hub/operator/bookings-calendar?month=${d.slice(0, 7)}`));
        expect(res.status).toBe(200);
        const body = await res.json() as { availability_by_date: Record<string, Array<{ tour_id: string; available_slots: number; vedar_seats: boolean }>> };
        expect((body.availability_by_date[d] ?? []).filter((a) => a.tour_id === t).map((a) => [a.available_slots, a.vedar_seats])).toEqual([[vedar ? 7 : 5, vedar]]);
      }

      // Ближайшие выезды на главной кабинета.
      const { GET: dashGET } = await import('@/app/api/operator/dashboard/route');
      const dash = await dashGET(new NextRequest('http://localhost/api/operator/dashboard?period=30'));
      expect(dash.status).toBe(200);
      const dashBody = await dash.json() as { data: { upcomingTours: Array<{ tourId: string; capacity: number; vedarSeats: boolean }> } };
      expect(dashBody.data.upcomingTours.map((u) => [u.tourId, u.capacity, u.vedarSeats])).toEqual([[t, 7, true], [t, 5, false]]);

      // Свободные даты (вкладка календаря): метка у каждой даты. Удалённая
      // строка с меткой в ответ не идёт — иначе вкладка считала бы её
      // открытой датой Ведара (ревью B2-3a).
      const dd = await day(3);
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin, deleted_at)
         VALUES ($1, $2::date, 7, FALSE, 'platform_capacity', NOW())`, [t, dd],
      );
      const { GET: calGET } = await import('@/app/api/operator/calendar/route');
      const cal = await calGET(new NextRequest(`http://localhost/api/operator/calendar?startDate=${dv}&endDate=${dd}&tourId=${t}`));
      expect(cal.status).toBe(200);
      const calBody = await cal.json() as { data: { availability: Array<{ date: string; remainingSlots: number; vedarSeats: boolean }> } };
      expect(calBody.data.availability.map((a) => [a.date, a.remainingSlots, a.vedarSeats])).toEqual([[dv, 7, true], [dp, 5, false]]);

      // Обещание объяснения: открыть дату заново в расписании тура (та же
      // запись, что форма дат на странице тура) с тем же числом — метка
      // остаётся; с другим — места переписаны и метки нет.
      await addAvailability(BigInt(t), [{ date: dv, available_slots: 7 }], false, opC);
      expect(await marks()).toEqual([[dv, 7, true], [dp, 5, false]]);
      await addAvailability(BigInt(t), [{ date: dv, available_slots: 4 }], false, opC);
      expect(await marks()).toEqual([[dv, 4, false], [dp, 5, false]]);
    } finally {
      const real = await vi.importActual<typeof import('@/lib/operators/team-access')>('@/lib/operators/team-access');
      vi.mocked(team.requireOperatorTeam).mockImplementation(real.requireOperatorTeam);
    }
  });

  it('миграция 1543, чаты оператора: места дня, «Другая дата», ближайшая и свободные даты и экран «Даты» отдают метку и общее число мест у даты Ведара; фраза чата открытую дату не переписывает, сайт с другим числом — переписывает и снимает метку, с числом меньше записанного — не пишет', async () => {
    // Свой оператор и тур: «Другая дата» читает все открытые даты тура брони.
    const opD = 'd0e10000-0000-4000-8000-00000000000d';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Оператор метки в чате', 'operator', '{}'::jsonb, 'dates-op-d', TRUE, TRUE, 'active')`, [opD],
    );
    const t = await addTour(opD, 'Чат и метка', { max_participants: 7 });
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0]!.d;
    const [today, db, dv, dp] = [await day(0), await day(1), await day(2), await day(3)];
    // dv — число назвал Ведар (вместимость 7), dp — число оператора (5);
    // db — дата брони, с которой оператор ищет «Другую дату».
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
       VALUES ($1, $2::date, 7, FALSE, 'platform_capacity'), ($1, $3::date, 5, FALSE, NULL), ($1, $4::date, 5, FALSE, NULL)`,
      [t, dv, dp, db],
    );
    // Бронь на 2 человека на dv: места Ведара считаются за вычетом броней.
    await book(t, dv, null, 2);
    const bk = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status)
       VALUES ($1, $2::date, 1, 'new') RETURNING id::text`, [t, db],
    )).rows[0]!.id;

    const live = await import('@/lib/operators/live-seats');
    const { readTourDays } = await import('@/lib/guides/tour-edit/store');
    const { loadFreeDates, loadNearestFreeDates } = await import('@/lib/tours/nearest-free-date');
    const seen = async () => {
      live.forgetLiveSeats();
      const days = await readTourDays(opD, t, dv, dp);
      if (days.outcome !== 'ok') throw new Error(`экран «Даты» не прочитан: ${days.outcome}`);
      const free = await loadFreeDates(Number(t), 1, 5);
      return {
        seats: [await live.liveFreeSeats(t, dv), await live.liveFreeSeats(t, dp)],
        other: await live.nextOpenDates(opD, bk),
        free: free.state === 'ok' ? free.dates.filter((d) => d.date !== db) : free.state,
        days: days.days.map((d) => [d.date, d.slots, d.vedarSeats]),
      };
    };

    // Карточка «Входящих», отказ «Занять места» и черновик ответа читают
    // места дня; «Другая дата» — открытые даты тура брони; перенос даты
    // туристом — свободные даты; экран «Даты» — дни. У даты Ведара рядом со
    // свободными (5) — общее число мест (7): его назвал Ведар, а не 5.
    expect(await seen()).toEqual({
      seats: [{ free: 5, vedar: true, slots: 7 }, { free: 5, vedar: false, slots: 5 }],
      other: [{ date: dv, free: 5, vedar: true, slots: 7 }, { date: dp, free: 5, vedar: false, slots: 5 }],
      free: [{ date: dv, free: 5, vedar: true, slots: 7 }, { date: dp, free: 5, vedar: false, slots: 5 }],
      days: [[dv, 7, true], [dp, 5, false]],
    });
    // Черновик ответа: ближайшая свободная дата — db (оператора), закрыв её,
    // ближайшей становится dv — с меткой и общим числом мест.
    await pool.query(`UPDATE tour_availability SET is_cancelled = TRUE WHERE operator_tour_id = $1 AND date = $2::date`, [t, db]);
    const near = await loadNearestFreeDates([t]);
    expect(near.state === 'ok' ? [near.byId.get(t), near.seatsById.get(t), near.vedarById.get(t), near.slotsById.get(t)] : near.state)
      .toEqual([dv, 5, true, 7]);
    await pool.query(`UPDATE tour_availability SET is_cancelled = FALSE WHERE operator_tour_id = $1 AND date = $2::date`, [t, db]);
    // Даты нет в календаре — «даты нет», а не «число оператора».
    live.forgetLiveSeats();
    expect(await live.liveFreeSeats(t, await day(4))).toBeNull();

    // Почему объяснение зовёт в кабинет на сайте: фраза чата «открой …, 3
    // места» (тот же вход, что превью и нажатие чата) уже открытую дату не
    // переписывает — метка и число остаются.
    const { chatOpenInput } = await import('@/lib/operators/chat-dates/proposals');
    const viaChat = await mod.openTourDates(chatOpenInput(opD, t, [dv], 3, today));
    expect(viaChat.ok && viaChat.perDate.map((p) => p.result)).toEqual(['already_open']);
    expect((await seen()).days).toEqual([[dv, 7, true], [dp, 5, false]]);

    // Сайт (форма дат гида и расписание тура оператора) переписывает места:
    // то же число метку оставляет, другое — снимает.
    const { openGuideTourDates } = await import('@/lib/guides/own-dates');
    const same = await openGuideTourDates({ partnerId: opD, tourId: t, dates: [dv], slots: 7, today });
    expect(same.ok).toBe(true);
    expect((await seen()).days).toEqual([[dv, 7, true], [dp, 5, false]]);
    // Число меньше записанного (на дате бронь на 2) сайт не пишет — метка и
    // число Ведара остаются; поэтому объяснение обещает «места перепишутся»
    // только с условием «если записано не больше этого числа».
    const below = await openGuideTourDates({ partnerId: opD, tourId: t, dates: [dv], slots: 1, today });
    expect(below.ok && below.perDate.map((p) => p.result)).toEqual(['refused_booked']);
    expect((await seen()).days).toEqual([[dv, 7, true], [dp, 5, false]]);
    const other = await openGuideTourDates({ partnerId: opD, tourId: t, dates: [dv], slots: 4, today });
    expect(other.ok).toBe(true);
    expect(await seen()).toEqual({
      seats: [{ free: 2, vedar: false, slots: 4 }, { free: 5, vedar: false, slots: 5 }],
      other: [{ date: dv, free: 2, vedar: false, slots: 4 }, { date: dp, free: 5, vedar: false, slots: 5 }],
      free: [{ date: dv, free: 2, vedar: false, slots: 4 }, { date: dp, free: 5, vedar: false, slots: 5 }],
      days: [[dv, 4, false], [dp, 5, false]],
    });
  });

  it('миграция 1543, исход «уже открыта»: помощник кабинета и чат называют у даты Ведара общее число с пометкой, у даты оператора — без неё; дату, открытую другим писателем между чтением и записью, — тоже', async () => {
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const { VEDAR_SEATS_OPERATOR_NOTE } = await import('@/lib/tours/seats-origin');
    const ctx = {
      user: { userId: 'd0e10000-0000-4000-8000-0000000000aa', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['addSlots']>[0];
    const t = await addTour(operatorA, 'Уже открыта и метка', { season_start: '2027-05-01', season_end: '2027-09-30' });
    // 10 августа — число назвал Ведар (9), 11 августа — оператор (4).
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
       VALUES ($1, '2027-08-10', 9, FALSE, 'platform_capacity'), ($1, '2027-08-11', 4, FALSE, NULL)`,
      [t],
    );
    const marks = async () => (await pool.query<{ date: string; slots: number; origin: string | null }>(
      `SELECT date::text AS date, available_slots AS slots, slots_origin AS origin
         FROM tour_availability WHERE operator_tour_id = $1 ORDER BY date`, [t],
    )).rows;

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T00:00:00Z`));
    try {
      const res = await new OperatorAgency().addSlots(ctx, `открой даты туру ${t} 2027-08-10 и 2027-08-11, 6 мест`);
      const perDate = (res.data as { perDate: Array<{ date: string; result: string; slots?: number; vedar?: boolean }> }).perDate;
      expect(perDate).toEqual([
        { date: '2027-08-10', result: 'already_open', slots: 9, vedar: true },
        { date: '2027-08-11', result: 'already_open', slots: 4, vedar: false },
      ]);
      expect(res.response).toContain('всего мест 9 — число назвал Ведар');
      expect(res.response).toContain('4 места');
      expect(res.response).not.toMatch(/всего мест 4/);
      expect(res.response.split(VEDAR_SEATS_OPERATOR_NOTE).length - 1).toBe(1);
    } finally {
      vi.useRealTimers();
    }

    // Чат (тот же вход, что превью и нажатие): исход несёт пометку, места и метка не тронуты.
    const viaChat = await mod.openTourDates(chat(t, ['2027-08-10', '2027-08-11'], 6));
    expect(viaChat).toMatchObject({
      ok: true, written: 0,
      perDate: [
        { date: '2027-08-10', result: 'already_open', slots: 9, vedar: true },
        { date: '2027-08-11', result: 'already_open', slots: 4, vedar: false },
      ],
    });
    expect(await marks()).toEqual([
      { date: '2027-08-10', slots: 9, origin: 'platform_capacity' },
      { date: '2027-08-11', slots: 4, origin: null },
    ]);

    // Снятая строка даты Ведара: чтение видит её снятой и собирается открыть
    // заново, а другой писатель в ту же минуту возвращает строку. Запись её
    // не трогает, исход перечитывается — «уже открыта» с пометкой Ведара.
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin, deleted_at)
       VALUES ($1, '2027-08-12', 9, FALSE, 'platform_capacity', NOW())`,
      [t],
    );
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(
        `UPDATE tour_availability SET deleted_at = NULL WHERE operator_tour_id = $1 AND date = '2027-08-12'`, [t],
      );
      const pending = mod.openTourDates(chat(t, ['2027-08-12'], 6));
      expect(await someoneWaitsOnLock(), 'upsert обязан ждать чужую правку той же даты').toBe(true);
      await other.query('COMMIT');
      expect(await pending).toMatchObject({
        ok: true, written: 0, perDate: [{ date: '2027-08-12', result: 'already_open', slots: 9, vedar: true }],
      });
    } finally {
      other.release();
    }
    expect((await marks()).find((r) => r.date === '2027-08-12')).toEqual({ date: '2027-08-12', slots: 9, origin: 'platform_capacity' });

    // Та же гонка, но другой писатель возвращает строку со СВОИМ числом
    // мест: триггер 1543 снимает метку. Исход перечитывается после записи —
    // «уже открыта» без пометки, а не метка из чтения до блокировки.
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin, deleted_at)
       VALUES ($1, '2027-08-13', 9, FALSE, 'platform_capacity', NOW())`,
      [t],
    );
    const own = await pool.connect();
    try {
      await own.query('BEGIN');
      await own.query(
        `UPDATE tour_availability SET deleted_at = NULL, available_slots = 5 WHERE operator_tour_id = $1 AND date = '2027-08-13'`, [t],
      );
      const pending = mod.openTourDates(chat(t, ['2027-08-13'], 6));
      expect(await someoneWaitsOnLock(), 'upsert обязан ждать чужую правку той же даты').toBe(true);
      await own.query('COMMIT');
      expect(await pending).toMatchObject({
        ok: true, written: 0, perDate: [{ date: '2027-08-13', result: 'already_open', slots: 5, vedar: false }],
      });
    } finally {
      own.release();
    }
    expect((await marks()).find((r) => r.date === '2027-08-13')).toEqual({ date: '2027-08-13', slots: 5, origin: null });
  });

  it('пункт 0.8, туры помощника кабинета и my_tours: брони не множатся на даты и считаются только ждущие тура, отменённые, снятые и прошедшие даты не в счёт, свободные — за вычетом броней и не больше группы, у общего числа даты Ведара — пометка и одно объяснение, тур «в любой день сезона» — окном сезона или тем, что видит турист без окна, лишние туры названы числом', async () => {
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const { getOperatorTools, MY_TOURS_SEATS_RULE } = await import('@/lib/agents/sdk/operator-tools');
    const { VEDAR_SEATS_OPERATOR_CHAT_NOTE, VEDAR_SEATS_OPERATOR_NOTE } = await import('@/lib/tours/seats-origin');
    const { ANY_DATE_LINE, acceptsAnyDate } = await import('@/lib/tours/request-window');
    const { keepsScheduleSql } = await import('@/lib/tours/schedule');
    const team = await import('@/lib/operators/team-access');
    // Свой оператор: у оператора A туры всех сцен файла, а сводка берёт десять первых.
    const opE = 'd0e10000-0000-4000-8000-00000000000e';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Оператор сводки туров', 'operator', '{}'::jsonb, 'dates-op-e', TRUE, TRUE, 'active')`, [opE],
    );
    // Даты — от сегодня по Камчатке: читатель берёт «впереди» по часам базы.
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0]!.d;
    const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
    const ddmmyyyy = (d: string) => `${ddmm(d)}.${d.slice(0, 4)}`;
    const [past, cancelled, removed, dv, dFull, dFree, dOne] = [
      await day(-2), await day(3), await day(4), await day(5), await day(6), await day(7), await day(8),
    ];

    // «А»: группа 6. Отменённая, снятая и прошедшая даты — не в счёт.
    // dv — 9 мест назвал Ведар, бронь на 2 → свободно min(9, 6) − 2 = 4.
    // dFull — 4 места оператора, бронь на 4 → мест нет. dFree — 5 мест, броней нет.
    const tA = await addTour(opE, 'Сводка А', { max_participants: 6 });
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin, deleted_at)
       VALUES ($1, $2::date, 3, FALSE, NULL, NULL),
              ($1, $3::date, 8, TRUE, NULL, NULL),
              ($1, $4::date, 8, FALSE, NULL, NOW()),
              ($1, $5::date, 9, FALSE, 'platform_capacity', NULL),
              ($1, $6::date, 4, FALSE, NULL, NULL),
              ($1, $7::date, 5, FALSE, NULL, NULL)`,
      [tA, past, cancelled, removed, dv, dFull, dFree],
    );
    await book(tA, dv, null, 2);
    await book(tA, dv, null, 3, 'cancelled');
    await book(tA, dFull, null, 4, 'confirmed');
    await book(tA, past, null, 1, 'completed');
    await book(tA, past, null, 2, 'confirmed');
    await book(tA, dFree, null, 1, 'no_show');
    // Тура ждут две брони (новая и подтверждённая): прошедшие (и завершённая,
    // и неотмеченная подтверждённая), отменённая и «не пришёл» не в счёт. Прежний запрос считал все неотменённые и умножал
    // их на шесть строк дат. На dFree «не пришёл» место держит (общее правило
    // занятости), поэтому там свободно 4, а не 5.
    // «Б»: дат нет. «В»: одна дата оператора, 3 места.
    await addTour(opE, 'Сводка Б');
    const tV = await addTour(opE, 'Сводка В');
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled) VALUES ($1, $2::date, 3, FALSE)`,
      [tV, dOne],
    );
    // «Г» — в любой день сезона, сезон идёт: календаря нет, строки — исключения
    // (закрытый день и день с ограничением мест). «Д» — в любой день сезона, но
    // сезон кончился вчера.
    const [seasonFrom, today, closedAnyDay, limitedAnyDay, seasonTo, longAgo, yesterday] = [
      await day(-10), await day(0), await day(10), await day(12), await day(60), await day(-100), await day(-1),
    ];
    const tG = await addTour(opE, 'Сводка Г', { schedule_kind: 'any_day', season_start: seasonFrom, season_end: seasonTo });
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, $2::date, 8, TRUE), ($1, $3::date, 3, FALSE)`,
      [tG, closedAnyDay, limitedAnyDay],
    );
    const tD = await addTour(opE, 'Сводка Д', { schedule_kind: 'any_day', season_start: longAgo, season_end: yesterday });
    // Ещё девять туров: всего четырнадцать, сводка показывает десять по алфавиту.
    for (let i = 1; i <= 9; i += 1) await addTour(opE, `Сводка Я0${i}`);

    const ctx = {
      user: { userId: 'd0e10000-0000-4000-8000-0000000000ee', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['getToursSummary']>[0];
    vi.mocked(team.operatorAccess).mockResolvedValueOnce({ kind: 'owner', partnerId: opE } as Awaited<ReturnType<typeof team.operatorAccess>>);
    const res = await new OperatorAgency().getToursSummary(ctx);
    const lines = res.response.split('\n');
    expect(lines.find((l) => l.startsWith('Сводка А —'))).toBe(
      `Сводка А — от ${(5000).toLocaleString('ru-RU')} руб | ближайшая дата ${ddmm(dv)} (свободно 4, всего мест 9 — число назвал Ведар); открыто дат: 3, со свободными местами: 2`,
    );
    expect(lines.find((l) => l.startsWith('Сводка Б —'))).toMatch(/\| открытых дат впереди нет$/);
    expect(lines.find((l) => l.startsWith('Сводка В —'))).toMatch(
      new RegExp(`\\| ближайшая дата ${ddmm(dOne).replace('.', '\\.')} \\(свободно 3\\); других открытых дат нет$`),
    );
    const seatsOf = (title: string) => lines.find((l) => l.startsWith(`${title} —`))?.split(' | ')[1];
    expect(seatsOf('Сводка Г')).toBe(
      `в любой день сезона, выезд с ${ddmmyyyy(today)} по ${ddmmyyyy(seasonTo)}; закрыто дней впереди: 1; `
      + `дней с записанным числом мест: 1, ближайший ${ddmm(limitedAnyDay)} (свободно 3)`,
    );
    expect(seatsOf('Сводка Д')).toBe(
      `в любой день сезона, но записанный сезон кончился ${ddmmyyyy(yesterday)} — туристы видят «${ANY_DATE_LINE}» `
      + 'и оставляют заявку на любой незакрытый день; новый сезон ставится в карточке тура',
    );
    // Что строка говорит о туристе, то и делает витрина на тех же данных: календаря нет, любая дата.
    const { rows: [dRow] } = await pool.query<{ keeps_schedule: boolean; season_start: string; season_end: string }>(
      `SELECT ${keepsScheduleSql('t.id')} AS keeps_schedule, t.season_start::text, t.season_end::text
         FROM operator_tours t WHERE t.id = $1`, [tD],
    );
    expect(acceptsAnyDate(dRow!, today)).toBe(true);
    expect(lines.filter((l) => l.startsWith('Сводка '))).toHaveLength(10);
    expect(lines.some((l) => /^Сводка Я0[6-9]/.test(l))).toBe(false);
    expect(res.response).toContain('Показаны 10 из 14 туров по алфавиту — остальные в разделе «Туры».');
    expect(res.response.split(VEDAR_SEATS_OPERATOR_CHAT_NOTE).length - 1).toBe(1);
    expect(res.response).not.toContain(VEDAR_SEATS_OPERATOR_NOTE);
    const tourA = (res.data as { tours: Array<Record<string, unknown>> }).tours.find((t) => t.title === 'Сводка А');
    expect(tourA).toMatchObject({
      upcomingBookings: 2, scheduleKind: null, anyDay: null, openDates: 3, freeDates: 2, vedarDates: 1, closedDates: 1,
      next: { date: dv, free: 4, slots: 9, vedar: true },
    });

    // my_tours — те же числа модели, с правилом пересказа и объяснением Ведара.
    const tool = getOperatorTools(opE).find((t) => t.name === 'my_tours')!;
    const out = JSON.parse(await tool.execute({ status: 'all' })) as {
      tours: Array<Record<string, unknown>>; count: number; seats_rule: string; vedar_seats_note?: string;
    };
    expect(out.count).toBe(14);
    expect(out.seats_rule).toBe(MY_TOURS_SEATS_RULE);
    expect(out.vedar_seats_note).toBe(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    expect(out.tours.find((t) => t.title === 'Сводка А')).toMatchObject({
      upcoming_bookings: 2, schedule_kind: null, open_dates_ahead: 3, dates_with_free_seats: 2, dates_total_seats_by_vedar: 1, closed_dates_ahead: 1,
      next_date: dv, next_date_free_seats: 4, next_date_total_seats: 9, next_date_total_seats_by_vedar: true,
    });
    expect(out.tours.find((t) => t.title === 'Сводка Б')).toMatchObject({
      upcoming_bookings: 0, open_dates_ahead: 0, next_date: null, next_date_free_seats: null, next_date_total_seats_by_vedar: null,
    });
    expect(out.tours.find((t) => t.title === 'Сводка В')).toMatchObject({
      open_dates_ahead: 1, dates_with_free_seats: 1, next_date: dOne, next_date_free_seats: 3,
      next_date_total_seats: 3, next_date_total_seats_by_vedar: false,
    });
    expect(out.tours.find((t) => t.title === 'Сводка А')).not.toHaveProperty('any_day_window');
    expect(out.tours.find((t) => t.title === 'Сводка Г')).toMatchObject({
      schedule_kind: 'any_day', any_day_window: { from: today, to: seasonTo }, closed_dates_ahead: 1,
      open_dates_ahead: 1, next_date: limitedAnyDay, next_date_free_seats: 3,
    });
    expect(out.tours.find((t) => t.title === 'Сводка Д')).toMatchObject({
      schedule_kind: 'any_day', any_day_no_window: 'season_over', accepts_any_date: true, season_end: yesterday,
    });

    // Оператор переписал число на дате Ведара — метка снята, объяснения нет.
    await pool.query(`UPDATE tour_availability SET available_slots = 6 WHERE operator_tour_id = $1 AND date = $2::date`, [tA, dv]);
    vi.mocked(team.operatorAccess).mockResolvedValueOnce({ kind: 'owner', partnerId: opE } as Awaited<ReturnType<typeof team.operatorAccess>>);
    const after = await new OperatorAgency().getToursSummary(ctx);
    expect(after.response).toContain(`ближайшая дата ${ddmm(dv)} (свободно 4); открыто дат: 3`);
    expect(after.response).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    const outAfter = JSON.parse(await tool.execute({ status: 'all' })) as { vedar_seats_note?: string };
    expect(outAfter.vedar_seats_note).toBeUndefined();
  });

  it('вопрос оператору с формы сайта (этап 6б): заявка — только на дату, закрытую Ведаром; повтор вошедшего — та же заявка', async () => {
    const { askOperatorAboutDate, tourRequestPrefix } = await import('@/lib/requests/tour-date-question');
    const { PLATFORM_CLOSED_LEAD_NOTE } = await import('@/lib/mcp/booking-closed-date');
    const REASON = 'Закрыто Ведаром: зимой тур по его описанию под вопросом (1421). Если тур ходит — откройте даты.';
    const t = await addTour(operatorA, 'Тур 6б');
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason, closed_by)
       VALUES ($1, '2027-02-01', 8, true, $2, 'platform'),
              ($1, '2027-02-02', 8, true, 'Заблокировано оператором', NULL),
              ($1, '2027-02-03', 8, false, NULL, NULL)`, [t, REASON],
    );
    const consent = { at: new Date('2026-10-22T03:00:00Z'), ip: '203.0.113.9', source: 'tour-form', version: 'test-6b' };
    const today = () => TODAY;
    const input = (date: string, phone = '+79005550601') => ({
      tourId: Number(t), date, participants: 2, name: 'Пётр Шестой', phone, comment: 'С детьми',
      consent, sourceUrl: `https://vedarai.ru/catalog/tours/${t}`,
    });
    interface LeadRow {
      id: string; operator_id: string | null; comment: string; status: string; source_channel: string;
      source_data: Record<string, unknown>; pd_consent_source: string | null; consented: boolean; is_self: boolean;
    }
    const leadsOf = async (phone: string) => (await pool.query<LeadRow>(
      `SELECT id::text, operator_id::text, comment, status, source_channel, source_data, pd_consent_source,
              (pd_consent_at IS NOT NULL) AS consented, is_self
         FROM leads WHERE phone = $1 ORDER BY created_at`, [phone],
    )).rows;

    // Дату закрыл оператор, дата открыта, строки в календаре нет — вопрос этой дверью не задаётся.
    for (const d of ['2027-02-02', '2027-02-03', '2027-02-04']) {
      expect(await askOperatorAboutDate(input(d), { today }), d).toEqual({ state: 'not_platform_closed' });
    }
    expect(await leadsOf('+79005550601')).toEqual([]);

    // Дату закрыл Ведар — заявка-вопрос оператору тура, с согласием и отметкой источника.
    const sent = await askOperatorAboutDate(input('2027-02-01'), { today });
    expect(sent).toMatchObject({ state: 'sent', created: true, tourTitle: 'Тур 6б', operatorId: operatorA });
    const [lead] = await leadsOf('+79005550601');
    expect(lead).toMatchObject({
      operator_id: operatorA, status: 'new', source_channel: 'site_tour',
      pd_consent_source: 'tour-form', consented: true, is_self: false,
    });
    expect(lead!.comment).toBe(`${tourRequestPrefix('Тур 6б', t, '2027-02-01')} участников 2.${PLATFORM_CLOSED_LEAD_NOTE} С детьми`);
    expect(lead!.source_data).toMatchObject({
      source: 'tour_page', form: 'tour-date-question', tour_id: t, date: '2027-02-01', participants: 2, date_closed_by: 'platform',
    });
    expect(sent).toMatchObject({ leadId: lead!.id });

    // Повтор (тот же телефон, тур и дата, другие слова) узнаётся у контакта, подтверждённого
    // мессенджером: прежняя отпущенная заявка, второй нет.
    const viaMax = { ...input('2027-02-01', '+79005550603'), verifiedVia: 'max' as const };
    const own = await askOperatorAboutDate(viaMax, { today });
    expect(own).toMatchObject({ state: 'sent', created: true });
    expect(await askOperatorAboutDate({ ...viaMax, comment: 'Другие слова' }, { today }))
      .toMatchObject({ state: 'sent', created: false, leadId: (own as { leadId: string }).leadId });
    expect(await leadsOf('+79005550603')).toHaveLength(1);
    // Гость прежнюю заявку по одному телефону не находит: он не секрет (ревью #4902).
    const again = await askOperatorAboutDate({ ...input('2027-02-01'), comment: 'Другие слова' }, { today });
    expect(again).toMatchObject({ state: 'sent', created: true });
    expect((again as { leadId: string }).leadId).not.toBe(lead!.id);

    // Тур не на витрине — «нет тура», заявки нет.
    const hidden = await addTour(operatorA, 'Тур 6б скрытый', { is_published: false });
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason, closed_by)
       VALUES ($1, '2027-02-01', 8, true, $2, 'platform')`, [hidden, REASON],
    );
    expect(await askOperatorAboutDate({ ...input('2027-02-01', '+79005550602'), tourId: Number(hidden) }, { today })).toEqual({ state: 'no_tour' });

    // Оператор открыл дату — оценка Ведара к ней больше не относится: вопрос не нужен.
    expect(await mod.openTourDates(cabinet(t, ['2027-02-01'], 8))).toMatchObject({ ok: true, perDate: [{ result: 'reopened' }] });
    expect(await askOperatorAboutDate(input('2027-02-01', '+79005550602'), { today })).toEqual({ state: 'not_platform_closed' });
    expect(await leadsOf('+79005550602')).toEqual([]);
  });

  it('перепись сезонов (#3347): тур без календаря с прошедшим сезоном назван, с календарём и снятый с витрины — нет', async () => {
    const { runTourSeasonCensus } = await import('@/lib/tours/season-census');
    const { kamchatkaToday } = await import('@/lib/seat-requests/core');
    const past = await addTour(operatorA, 'Перепись: сезон прошёл', { season_start: '2020-06-01', season_end: '2020-09-15' });
    const withCalendar = await addTour(operatorA, 'Перепись: сезон прошёл, календарь есть', { season_start: '2020-06-01', season_end: '2020-09-15' });
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 30, 8, FALSE)`,
      [withCalendar],
    );
    // Календарь из одной отменённой даты календарём не считается: правило keepsScheduleSql.
    const cancelledOnly = await addTour(operatorA, 'Перепись: дата отменена', { season_start: '2020-06-01', season_end: '2020-09-15' });
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 30, 8, TRUE)`,
      [cancelledOnly],
    );
    const draft = await addTour(operatorA, 'Перепись: черновик', { is_published: false, season_start: '2020-06-01', season_end: '2020-09-15' });

    const census = await runTourSeasonCensus(kamchatkaToday());
    const named = new Map(census.accepts_any_date.map((t) => [t.id, t]));
    expect(named.get(past)).toMatchObject({ state: 'past', partner: 'Оператор dates-op-a', season_end: '2020-09-15' });
    expect(named.get(cancelledOnly)).toMatchObject({ state: 'past' });
    expect(named.has(withCalendar)).toBe(false);
    // Шлюз витрины: черновик, выключенный и удалённый тур в перепись не идут.
    for (const hidden of [draft, tour.off, tour.deleted]) expect(named.has(hidden)).toBe(false);
    // Сезон записан на 2027 год — действует окно, любую дату тур не принимает.
    if (kamchatkaToday() < '2027-09-30') expect(named.has(tour.season)).toBe(false);
    expect(census.with_calendar).toBeGreaterThanOrEqual(1);
    expect(census.tours_total).toBe(census.with_calendar + census.without_calendar);
    expect(census.accepts_any_date_total).toBe(census.accepts_any_date.length);
  });

  // С 21.12 «цена до» и отбор по компании отвечали 500: вместо номера параметра
  // в запрос уходило голое число. Фильтры исполняются на настоящей базе.
  it('каталог: каждый фильтр с параметром исполняется и отбирает своё', async () => {
    const { queryMarketplaceTours, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const { rows: [spot] } = await pool.query<{ id: string }>(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES (gen_random_uuid(), 'Вулкан Фильтровый', 53.1, 158.7, 'volcano', TRUE) RETURNING id::text`,
    );
    const cheap = await addTour(operatorA, 'Фильтр каталога: дешёвый', { base_price: 1234, main_place_id: spot!.id });
    const dear = await addTour(operatorA, 'Фильтр каталога: дорогой', { base_price: 987654 });
    const ask = async (f: Record<string, unknown>) =>
      (await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ limit: 100, search: 'Фильтр каталога', ...f }))).tours;
    const ids = async (f: Record<string, unknown>) => (await ask(f)).map((t) => String(t.id)).sort();

    expect(await ids({})).toEqual([cheap, dear].sort());
    expect(await ids({ price_max: 2000 })).toEqual([cheap]);
    expect(await ids({ price_min: 2000 })).toEqual([dear]);
    expect(await ids({ price_min: 1000, price_max: 2000, operator_id: operatorA })).toEqual([cheap]);
    expect(await ids({ operator_id: '00000000-0000-4000-8000-000000000000' })).toEqual([]);
    expect(await ids({ activity_type: 'hiking', difficulty: 'easy', price_max: 2000 })).toEqual([cheap]);
    // Имя главного места — для порядка поиска (#4937).
    const places = new Map((await ask({})).map((t) => [String(t.id), t.main_place_name]));
    expect([places.get(cheap), places.get(dear)]).toEqual(['Вулкан Фильтровый', null]);
  });

  // Слово владельца 02.12 «1»: у тура без календаря и без окна сезона карточка
  // каталога пишет «Любая дата — места подтвердит оператор». «Пульс» считает
  // эти туры переписью сезонов («Туры: заявка на любую дату»). Строка и
  // перепись обязаны называть одни и те же туры: иначе число в админке и
  // витрина разойдутся.
  it('каталог: строка «Любая дата» — ровно у туров, которые перепись сезонов называет «заявка на любую дату»', async () => {
    const { runTourSeasonCensus } = await import('@/lib/tours/season-census');
    const { kamchatkaToday } = await import('@/lib/seat-requests/core');
    const { queryMarketplaceTours, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const { acceptsAnyDate } = await import('@/lib/tours/request-window');
    // Со снимком: главная показывает только туры со снимком (fetchPlates).
    const shot = { photos: ['/images/test/any-date.jpg'] };
    const noSeason = await addTour(operatorA, 'Любая дата: сезон не записан', { season_start: null, season_end: null, ...shot });
    const fullCalendar = await addTour(operatorA, 'Любая дата: календарь, мест нет', { season_start: '2020-06-01', season_end: '2020-09-15', ...shot });
    const { rows: [{ d: fullDay }] } = await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 20)::text AS d`,
    );
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, $2::date, 2, FALSE)`,
      [fullCalendar, fullDay],
    );
    await book(fullCalendar, fullDay!, null, 2, 'confirmed');

    const today = kamchatkaToday();
    const census = await runTourSeasonCensus(today);
    const counted = new Set(census.accepts_any_date.map((t) => t.id));
    const { tours: rows } = await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ limit: 100 }));
    const lined = new Set(rows
      .filter((r) => !r.has_availability && r.any_day_open !== true && acceptsAnyDate({ ...r, keeps_schedule: r.keeps_schedule }, today))
      .map((r) => String(r.id)));

    expect(rows.length).toBeGreaterThan(0);
    // Поле приходит из SQL настоящим boolean, не null: иначе строка не ставилась бы никогда.
    for (const r of rows) expect(typeof r.keeps_schedule, String(r.id)).toBe('boolean');
    expect(lined.has(noSeason)).toBe(true);
    // Календарь есть, места кончились — любую дату тур не принимает: строки нет.
    const full = rows.find((r) => String(r.id) === fullCalendar);
    expect(full).toMatchObject({ has_availability: false, keeps_schedule: true });
    expect(lined.has(fullCalendar)).toBe(false);
    // Каталог показывает не больше 100 строк: сверяются туры, которые в нём есть.
    const shown = new Set(rows.map((r) => String(r.id)));
    expect([...lined].sort()).toEqual([...counted].filter((id) => shown.has(id)).sort());

    // Главная — та же строка по тому же правилу (app/_home/data.ts). Главная
    // показывает не больше 8 туров со снимком, и какие из них — решает жребий
    // дня: на время проверки снимки остаются только у двух туров сцены, потом
    // возвращаются всем.
    const mine = [noSeason, fullCalendar];
    const { rows: saved } = await pool.query<{ id: string; photos: string[] | null; tour_image: string | null }>(
      `SELECT id::text, photos, tour_image FROM operator_tours WHERE id::text <> ALL($1::text[])`, [mine],
    );
    await pool.query(`UPDATE operator_tours SET photos = NULL, tour_image = NULL WHERE id::text <> ALL($1::text[])`, [mine]);
    try {
      const { fetchPlates } = await import('@/app/_home/data');
      const plates = await fetchPlates();
      expect(plates.map((p) => p.id).sort()).toEqual([...mine].sort());
      expect(plates.find((p) => p.id === noSeason)?.acceptsAnyDate).toBe(true);
      expect(plates.find((p) => p.id === fullCalendar)?.acceptsAnyDate).toBe(false);
    } finally {
      for (const r of saved) {
        await pool.query(`UPDATE operator_tours SET photos = $2, tour_image = $3 WHERE id::text = $1`, [r.id, r.photos, r.tour_image]);
      }
    }
  });
});
