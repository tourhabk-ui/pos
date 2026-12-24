/**
 * Общая вставка брони и общий гейт — на настоящем PostgreSQL (аудит 15.10,
 * находка P2-01).
 *
 * Мок отвечает на любой SQL, а у этой правки два вопроса, на которые отвечает
 * только сервер:
 *   1. выполняется ли вставка, список колонок которой строится из того, что
 *      передала дверь, — у каждой из трёх дверей свой набор (бронь туриста с
 *      jsonb и согласием, холд OCTO, ручная бронь с лидом);
 *   2. видят ли вид занятости и гейт многодневную бронь ВСЕМИ её днями.
 *
 * Сцена: схема baseline прода плюс все миграции, тур на три дня с
 * вместимостью 4. Холд OCTO на двоих 01.08 занимает 01–03.08 — тогда бронь
 * на троих 03.08 (третий день холда) гейт обязан отклонить, а на двоих —
 * пропустить. До 15.10 холд писался однодневным, и 02–03.08 были «свободны».
 *
 * Вторая дверь в этом файле — заявка на аренду снаряжения (аудит 15.10,
 * находка A13): пик занятости и вставка под одной блокировкой, заявка без
 * ответа держит единицу 48 часов, не больше трёх открытых заявок у человека,
 * согласие «прокату» в той же строке. Мок судит порядок вызовов, а 48 часов,
 * приведения типов и настоящую гонку двух соединений — только сервер.
 *
 * Третья — перенос брони оператором (аудит 15.10, RESCHEDULE-GATE): места
 * судит тот же гейт, что новую бронь (словарные статусы, интервал дней,
 * календарь), без самой переносимой брони, а строка получает `end_date` и
 * `duration_days` целевого тура — иначе многодневная бронь после переноса не
 * держит своих дней.
 *
 * Гонка за последнее место (пункт 0.5 плана броней): два участника на одно
 * место однодневного тура и на последнее место третьего дня трёхдневного —
 * выигрывает ровно один, второй получает отказ с датой своего дня.
 *
 * Токен формы брони (#4477): кому, на какой тур, на сколько и сколько раз он
 * годится, решает один UPDATE — и две разом пришедшие отправки одного токена
 * дают одну бронь. Без токена роут кладёт черновик, а не бронь.
 *
 * Своя база `booking_writers_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';
import { INTEGRITY_MEASURES, assembleIntegrityCensus, type IntegrityMeasure } from '@/lib/bookings/integrity-census';

// Уведомления реселлеров по вебхукам — наружу; здесь проверяется запись.
vi.mock('@/lib/octo/webhooks', () => ({ notifyOctoWebhooks: vi.fn(async () => undefined) }));
// Уведомление о заявке на аренду — тоже наружу (MAX/Telegram).
vi.mock('@/lib/notifications/gear-rental', () => ({ notifyNewGearRental: vi.fn(async () => undefined) }));
// Кто вошёл — заголовок теста: дверь проката под входом, и подпись JWT здесь не
// предмет проверки. Остальной модуль — настоящий.
vi.mock('@/lib/auth/middleware', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/auth/middleware')>();
  const { NextResponse } = await import('next/server');
  const requireAuth = async (req: Request) => {
    const user = req.headers.get('x-test-user');
    if (!user) return NextResponse.json({ success: false, error: 'Требуется аутентификация' }, { status: 401 });
    return { userId: user, email: `${user}@test.local`, role: req.headers.get('x-test-role') ?? 'tourist' };
  };
  // Кабинет оператора (статистика) входит тем же заголовком теста.
  return { ...real, requireAuth, requireOperator: requireAuth };
});
// Роут переноса брони входит через verifyAuth — тем же заголовком теста.
vi.mock('@/lib/auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...real,
    verifyAuth: async (req: Request) => {
      const user = req.headers.get('x-test-user');
      return user
        ? { userId: user, role: req.headers.get('x-test-role'), email: `${user}@test.local`, isAuthenticated: true }
        : { userId: null, role: null, email: null, isAuthenticated: false };
    },
  };
});

// Дверь брони с сайта входит через requireLeadSession — тем же заголовком теста.
vi.mock('@/lib/auth/jwt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/jwt')>()),
  getUserFromRequest: async (req: Request) => {
    const user = req.headers.get('x-test-user');
    return user ? { userId: user, role: 'tourist', email: `${user}@test.local` } : null;
  },
}));
// Письма и сообщения о брони — наружу; здесь проверяется запись.
vi.mock('@/lib/bookings/notify-operator', () => ({ notifyOperatorOfNewBooking: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/tourist-mail', () => ({ sendTouristMail: vi.fn(async () => undefined) }));
vi.mock('@/lib/telegram/booking-notify', () => ({ notifyTouristBookingCreated: vi.fn() }));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[booking-writers.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'booking_writers_test';

withPg('общая вставка и гейт брони на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let tourId = '';
  let operatorId = '';
  let octoKeyId = '';
  let optionId = '';

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    // OCTO-сервис ходит пулом приложения — ему нужен тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    const partner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Оператор', 'operator', '{}', TRUE, TRUE, 'op-writers') RETURNING id`,
    );
    operatorId = partner.rows[0]!.id;
    const tour = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, multi_day_count,
                                   is_active, is_published, activity_type, difficulty)
       VALUES ($1, 'Толбачик, три дня', 30000, 4, 3, TRUE, TRUE, 'hiking', 'medium') RETURNING id::text AS id`,
      [operatorId],
    );
    tourId = tour.rows[0]!.id;
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  const DURATION = { multi_day_count: 3, duration_hours: null };

  it('холд OCTO: вставка выполняется, многодневный холд занимает все три дня', async () => {
    const { insertBookingRow } = await import('@/lib/bookings/reserve');
    // Холд ссылается на ключ реселлера внешним ключом — без строки ключа его не вставить.
    const key = await pool.query<{ id: string }>(
      `INSERT INTO octo_api_keys (name, api_key) VALUES ('реселлер', 'key-writers') RETURNING id::text AS id`,
    );
    octoKeyId = key.rows[0]!.id;
    const option = await pool.query<{ id: string }>(
      `INSERT INTO tour_options (operator_tour_id, internal_name, is_default, price_adult)
       VALUES ($1, 'Основной', TRUE, 30000) RETURNING id::text AS id`,
      [tourId],
    );
    optionId = option.rows[0]!.id;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = await insertBookingRow(client, {
        operator_tour_id: tourId,
        booking_date: '2026-08-01',
        participants: 2,
        adult_count: 2,
        child_count: 0,
        base_total_price: 60000,
        final_price: 60000,
        booking_status: 'new',
        tourist_name: 'Реселлер',
        tourist_email: null,
        tourist_phone: null,
        special_requests: null,
        octo_api_key_id: key.rows[0]!.id,
        option_id: option.rows[0]!.id,
        hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        availability_id: 'avail-2026-08-01',
        reseller_reference: 'ref-1',
        created_via: 'api',
      }, DURATION);
      await client.query('COMMIT');

      expect(row.end_date).toBe('2026-08-03');
      expect(row.duration_days).toBe(3);
      expect(row.octo_uuid).toMatch(/^[0-9a-f-]{36}$/);
      expect(row.booking_date).toBe('2026-08-01');
    } finally {
      client.release();
    }

    // Вид занятости (миграция 140) разворачивает холд во все три дня — до
    // 15.10 он видел только день выезда.
    const occ = await pool.query<{ date: string; occupied: string }>(
      `SELECT date::text AS date, occupied::text AS occupied
         FROM v_tour_daily_occupancy WHERE operator_tour_id = $1 ORDER BY date`,
      [tourId],
    );
    expect(occ.rows).toEqual([
      { date: '2026-08-01', occupied: '2' },
      { date: '2026-08-02', occupied: '2' },
      { date: '2026-08-03', occupied: '2' },
    ]);
  });

  it('гейт: третий день холда занят — на троих отказ, на двоих можно', async () => {
    const { readTourDays, assertDaysOpen, ReserveError } = await import('@/lib/bookings/reserve');
    const client = await pool.connect();
    try {
      const days = await readTourDays(client, tourId, '2026-08-03', '2026-08-05');
      expect(days.map((d) => Number(d.occupied))).toEqual([2, 0, 0]);
      expect(() => assertDaysOpen(days, { participants: 3, maxParticipants: 4, durationDays: 3 }))
        .toThrow(ReserveError);
      expect(() => assertDaysOpen(days, { participants: 2, maxParticipants: 4, durationDays: 3 }))
        .not.toThrow();
    } finally {
      client.release();
    }
  });

  it('«Занять места» держит места и при брони: тур на 10, занято 8 — бронь на 10 отклонена (разбор 03.11)', async () => {
    const { readTourDays, assertDaysOpen, ReserveError } = await import('@/lib/bookings/reserve');
    const t = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, multi_day_count,
                                   is_active, is_published, activity_type, difficulty)
       VALUES ($1, 'Тур на 10 (холд)', 5000, 10, 1, TRUE, TRUE, 'hiking', 'easy') RETURNING id::text AS id`,
      [operatorId],
    );
    const tid = t.rows[0]!.id;
    await pool.query(
      `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via)
       VALUES ($1, $2, '2026-09-10', 8, 'manual', 'test', 'site')`,
      [operatorId, tid],
    );
    // Снятый холд мест не держит.
    await pool.query(
      `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via, released_at)
       VALUES ($1, $2, '2026-09-10', 2, 'manual', 'test-released', 'site', NOW())`,
      [operatorId, tid],
    );
    const client = await pool.connect();
    try {
      const days = await readTourDays(client, tid, '2026-09-10', '2026-09-10');
      expect(days.map((d) => Number(d.occupied))).toEqual([8]);
      expect(() => assertDaysOpen(days, { participants: 10, maxParticipants: 10, durationDays: 1 }))
        .toThrow(ReserveError);
      expect(() => assertDaysOpen(days, { participants: 3, maxParticipants: 10, durationDays: 1 }))
        .toThrow(ReserveError);
      expect(() => assertDaysOpen(days, { participants: 2, maxParticipants: 10, durationDays: 1 }))
        .not.toThrow();
    } finally {
      client.release();
    }
  });

  it('бронь туриста: jsonb-метка и согласие — одной вставкой', async () => {
    const { insertBookingRow } = await import('@/lib/bookings/reserve');
    const at = new Date('2026-10-15T08:00:00Z');
    const client = await pool.connect();
    try {
      const row = await insertBookingRow(client, {
        operator_tour_id: tourId,
        tourist_name: 'Иван',
        tourist_email: null,
        tourist_phone: '+79990000000',
        participants: 1,
        booking_date: '2026-09-10',
        special_requests: '',
        booking_status: 'new',
        base_total_price: 30000,
        final_price: 30000,
        discount_percent: null,
        discount_reason: null,
        created_via: 'website',
        user_id: null,
        metadata: JSON.stringify({ tg_chat_id: 555 }),
        pd_consent_at: at,
        pd_consent_ip: '203.0.113.7',
        pd_consent_source: 'web-form',
        pd_consent_version: 'v1',
        referral_link_id: null,
        agent_user_id: null,
      }, DURATION);
      const back = await client.query<{ tg: string; consent: string; end_date: string; status: string }>(
        `SELECT metadata->>'tg_chat_id' AS tg, pd_consent_at::text AS consent,
                end_date::text AS end_date, booking_status AS status
           FROM operator_bookings WHERE id = $1`,
        [row.id],
      );
      expect(back.rows[0]).toMatchObject({ tg: '555', end_date: '2026-09-12', status: 'new' });
      expect(back.rows[0]!.consent).not.toBeNull();
      expect(row.access_token).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      client.release();
    }
  });

  it('ручная бронь из лида: lead_id ::uuid, «оплачено» и «подтверждено» — как записал оператор', async () => {
    const { insertBookingRow } = await import('@/lib/bookings/reserve');
    const lead = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status) VALUES ('Анна', '+79990001122', 'звонок', 'new')
       RETURNING id::text AS id`,
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = await insertBookingRow(client, {
        operator_tour_id: Number(tourId),
        tourist_name: 'Анна',
        tourist_phone: '+79990001122',
        tourist_email: null,
        booking_date: '2026-09-20',
        participants: 2,
        adult_count: null,
        child_count: null,
        base_total_price: 60000,
        final_price: 55000,
        payment_status: 'paid',
        payment_method: 'cash',
        booking_status: 'confirmed',
        special_requests: null,
        created_via: 'direct_contact',
        lead_id: lead.rows[0]!.id,
      }, DURATION);
      await client.query(
        `UPDATE leads SET status = 'converted', operator_id = COALESCE(operator_id, $2::uuid), updated_at = NOW()
          WHERE id = $1::uuid`,
        [lead.rows[0]!.id, operatorId],
      );
      await client.query('COMMIT');

      expect(row).toMatchObject({ booking_date: '2026-09-20', end_date: '2026-09-22', duration_days: 3, booking_status: 'confirmed' });
      const back = await pool.query<{ lead_id: string; payment_status: string; lead_status: string }>(
        `SELECT b.lead_id::text AS lead_id, b.payment_status, l.status AS lead_status
           FROM operator_bookings b JOIN leads l ON l.id = b.lead_id WHERE b.id = $1`,
        [row.id],
      );
      expect(back.rows[0]).toEqual({ lead_id: lead.rows[0]!.id, payment_status: 'paid', lead_status: 'converted' });
    } finally {
      client.release();
    }
  });

  it('OCTO createBooking целиком: третий день чужого холда занят, следующие дни — холд на все три', async () => {
    const { createBooking } = await import('@/lib/octo/service');
    const base = { tourId, optionId, childCount: 0, apiKeyId: octoKeyId };

    // Даты сцены записаны литералами (август 2026), а дверь с 02.12 не ставит
    // холд на прошедший день: «сегодня» на время вызовов — 1 июля 2026.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-01T00:00:00Z'));
    let held: Awaited<ReturnType<typeof createBooking>>;
    try {
      // 03.08 — третий день холда на двоих; вместимость 4, просят троих.
      const refused = await createBooking({ ...base, availabilityId: 'avail-2026-08-03', bookingDate: '2026-08-03', adultCount: 3 });
      expect(refused).toEqual({ error: 'AVAILABILITY_SOLD_OUT' });

      held = await createBooking({ ...base, availabilityId: 'avail-2026-08-04', bookingDate: '2026-08-04', adultCount: 2 });
    } finally {
      vi.useRealTimers();
    }
    expect('booking' in held && held.booking.octo_uuid).toBeTruthy();
    const back = await pool.query<{ end_date: string; duration_days: number; logs: string }>(
      `SELECT b.end_date::text AS end_date, b.duration_days,
              (SELECT COUNT(*)::text FROM octo_booking_log l WHERE l.booking_id = b.id) AS logs
         FROM operator_bookings b WHERE b.availability_id = 'avail-2026-08-04'`,
    );
    expect(back.rows).toEqual([{ end_date: '2026-08-06', duration_days: 3, logs: '1' }]);
  });

  describe('дверь проката (аудит 15.10, A13)', () => {
    const users: Record<string, string> = {};
    let partnerUser = '';
    let gearPartner = '';

    async function addUser(key: string, role = 'tourist'): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role)
         VALUES ($1, $2, 'x', $3) RETURNING id::text AS id`,
        [`${key}@gear.test`, key, role],
      );
      return r.rows[0]!.id;
    }

    async function addGear(name: string, quantity: number): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity,
                                 is_active, moderation_status)
         VALUES ($1, $2, 'tent', 500, $3, $3, TRUE, 'approved') RETURNING id::text AS id`,
        [gearPartner, name, quantity],
      );
      return r.rows[0]!.id;
    }

    /** Заявка, записанная прямо в базу: чужая или старая — с нужным возрастом. */
    async function seedRental(gearId: string, userId: string | null, ageHours: number,
                              start = '2099-08-01', end = '2099-08-04', status = 'pending'): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone,
                                   start_date, end_date, quantity, days_count, base_price, total_price,
                                   status, created_at)
         VALUES ($1, $2, 'Сосед', 's@x.ru', '+79990000000', $3, $4, 1, 3, 1500, 1500, $5,
                 NOW() - make_interval(hours => $6::int))
         RETURNING id::text AS id`,
        [gearId, userId, start, end, status, ageHours],
      );
      return r.rows[0]!.id;
    }

    async function rent(user: string, gearId: string, start = '2099-08-01', end = '2099-08-04') {
      const { POST } = await import('@/app/api/gear/rentals/route');
      return POST(new Request('http://l/api/gear/rentals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': user },
        body: JSON.stringify({
          gearId,
          customer: { name: 'Иван Петров', email: 'ivan@x.ru', phone: '+79990001122' },
          rental: { startDate: start, endDate: end, quantity: 1 },
          pd_consent: true,
        }),
      }) as unknown as import('next/server').NextRequest);
    }

    beforeAll(async () => {
      for (const k of ['ana', 'boris', 'vera', 'gleb', 'dina']) users[k] = await addUser(`gear-${k}`);
      partnerUser = await addUser('gear-owner', 'gear');
      const p = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
         VALUES ('Прокат', 'gear', '{}', TRUE, TRUE, 'gear-writers', $1) RETURNING id::text AS id`,
        [partnerUser],
      );
      gearPartner = p.rows[0]!.id;
    });

    it('две одновременные заявки на последнюю единицу: одна проходит, вторая — 409', async () => {
      const gearId = await addGear('Последняя палатка', 1);
      const [a, b] = await Promise.all([rent(users.ana!, gearId), rent(users.boris!, gearId)]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const rows = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM gear_rentals WHERE gear_id = $1`, [gearId],
      );
      expect(rows.rows[0]!.n).toBe(1);
    });

    it('строка знает человека и согласие «прокату» — одной вставкой', async () => {
      const gearId = await addGear('Горелка', 2);
      const res = await rent(users.vera!, gearId);
      expect(res.status).toBe(200);
      const id = (await res.json()).data.rentalId as string;
      const row = await pool.query(
        `SELECT user_id::text AS user_id, pd_consent_at IS NOT NULL AS has_at, pd_consent_ip,
                pd_consent_source, pd_consent_version
           FROM gear_rentals WHERE id = $1`, [id],
      );
      expect(row.rows[0]).toMatchObject({
        user_id: users.vera, has_at: true, pd_consent_source: 'gear-page', pd_consent_version: '2026-10-15-gear',
      });
      expect(String(row.rows[0]!.pd_consent_ip).length).toBeGreaterThan(0);
    });

    it('заявка без ответа держит единицу 48 часов: моложе — занято, старше — свободно', async () => {
      const fresh = await addGear('Спальник (свежая заявка)', 1);
      await seedRental(fresh, null, 47);
      expect((await rent(users.gleb!, fresh)).status).toBe(409);

      const stale = await addGear('Спальник (заявка старше срока)', 1);
      await seedRental(stale, null, 49);
      expect((await rent(users.gleb!, stale)).status).toBe(200);

      // Подтверждённая держит всегда, сколько бы ей ни было.
      const kept = await addGear('Спальник (подтверждён давно)', 1);
      await seedRental(kept, null, 500, '2099-08-01', '2099-08-04', 'confirmed');
      expect((await rent(users.gleb!, kept)).status).toBe(409);
    });

    it('каталог по датам судит той же формулой: старше срока — позиция видна, свежая заявка и подтверждённая — нет', async () => {
      const free = await addGear('Коврик (заявка старше срока)', 1);
      await seedRental(free, null, 49);
      const { findAvailableGear } = await import('@/lib/auth/gear-helpers');
      const listed = await findAvailableGear(undefined, '2099-08-01', '2099-08-04');
      const names = listed.map((g) => String(g.name));
      // Положительная улика первой: каталог глотает отказ базы в [] — без неё
      // «не видно» прошло бы и на упавшем запросе.
      expect(names).toContain('Коврик (заявка старше срока)');
      expect(names).not.toContain('Спальник (свежая заявка)');
      expect(names).not.toContain('Спальник (подтверждён давно)');
    });

    it('потолок: три открытые заявки — 429; заявка старше 48 часов не считается', async () => {
      const big = await addGear('Палатки оптом', 20);
      await seedRental(big, users.dina!, 1, '2099-09-01', '2099-09-02');
      await seedRental(big, users.dina!, 2, '2099-09-03', '2099-09-04');
      await seedRental(big, users.dina!, 49, '2099-09-05', '2099-09-06');
      expect((await rent(users.dina!, big)).status).toBe(200);
      const fourth = await rent(users.dina!, big, '2099-10-01', '2099-10-02');
      expect(fourth.status).toBe(429);
      const n = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM gear_rentals WHERE user_id = $1`, [users.dina],
      );
      expect(n.rows[0]!.n).toBe(4);
    });

    it('подтверждение заявки старше срока при занятой единице — 409, статус прежний', async () => {
      const gearId = await addGear('Котелок', 1);
      const old = await seedRental(gearId, null, 60);
      // За 60 часов единицу взяли и подтвердили.
      await seedRental(gearId, null, 1, '2099-08-02', '2099-08-05', 'confirmed');
      const { PATCH } = await import('@/app/api/gear/rentals/[id]/route');
      const res = await PATCH(new Request(`http://l/api/gear/rentals/${old}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-test-user': partnerUser, 'x-test-role': 'gear' },
        body: JSON.stringify({ status: 'confirmed' }),
      }) as unknown as import('next/server').NextRequest, { params: Promise.resolve({ id: old }) });
      expect(res.status).toBe(409);
      const st = await pool.query<{ status: string }>(`SELECT status FROM gear_rentals WHERE id = $1`, [old]);
      expect(st.rows[0]!.status).toBe('pending');
    });
  });

  describe('перенос брони — общий гейт и дни целевого тура (аудит 15.10, RESCHEDULE-GATE)', () => {
    let adminId = '';
    let dayTour = '';    // однодневный, вместимость 4
    let threeDay = '';   // три дня, вместимость 4

    async function addTour(title: string, multiDay: number | null): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, multi_day_count,
                                     is_active, is_published, activity_type, difficulty)
         VALUES ($1, $2, 10000, 4, $3, TRUE, TRUE, 'hiking', 'medium') RETURNING id::text AS id`,
        [operatorId, title, multiDay],
      );
      return r.rows[0]!.id;
    }

    /** Бронь прямо в базу: чужая занятость — с тем статусом и днями, что нужны сцене. */
    async function seed(tour: string, start: string, end: string, people: number, status: string): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, duration_days,
                                        participants, booking_status)
         VALUES ($1::bigint, $2::date, $3::date, ($3::date - $2::date) + 1, $4, $5)
         RETURNING id::text AS id`,
        [tour, start, end, people, status],
      );
      return r.rows[0]!.id;
    }

    async function move(id: string, tour: string, date: string) {
      const { rescheduleBooking } = await import('@/lib/bookings/booking.service');
      return rescheduleBooking(id, adminId, 'admin', { targetTourId: tour, targetDate: date });
    }

    async function rowOf(id: string) {
      const r = await pool.query<{ tour: string; start: string; end: string; days: number }>(
        `SELECT operator_tour_id::text AS tour, booking_date::text AS start,
                end_date::text AS end, duration_days AS days
           FROM operator_bookings WHERE id = $1::bigint`,
        [id],
      );
      return r.rows[0]!;
    }

    async function occupied(tour: string, start: string, end: string): Promise<number[]> {
      const { readTourDays } = await import('@/lib/bookings/reserve');
      const client = await pool.connect();
      try {
        return (await readTourDays(client, tour, start, end)).map((d) => Number(d.occupied));
      } finally {
        client.release();
      }
    }

    beforeAll(async () => {
      const u = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role)
         VALUES ('resched-admin@test.local', 'Админ', 'x', 'admin') RETURNING id::text AS id`,
      );
      adminId = u.rows[0]!.id;
      dayTour = await addTour('Мутновский, день', null);
      threeDay = await addTour('Ключевская группа, три дня', 3);
    });

    it('(а) дата занята бронью «new» до потолка — перенос другой брони на неё отклонён', async () => {
      const { ReserveError } = await import('@/lib/bookings/reserve');
      // С `new` рождается каждая бронь туриста; прежний счёт переноса видел
      // только `('pending','confirmed')` и считал эту дату пустой.
      await seed(dayTour, '2026-11-10', '2026-11-10', 4, 'new');
      const other = await seed(dayTour, '2026-11-11', '2026-11-11', 2, 'new');

      await expect(move(other, dayTour, '2026-11-10')).rejects.toBeInstanceOf(ReserveError);
      // Оператор видит отказ гейта словами и кодом 409, а не «ошибку сервера».
      const { PATCH } = await import('@/app/api/bookings/[id]/reschedule/route');
      const res = await PATCH(new Request(`http://l/api/bookings/${other}/reschedule`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-test-user': adminId, 'x-test-role': 'admin' },
        body: JSON.stringify({ targetTourId: dayTour, targetDate: '2026-11-10' }),
      }) as unknown as import('next/server').NextRequest, { params: Promise.resolve({ id: other }) });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe('Нет свободных мест на эту дату.');
      expect(await rowOf(other)).toMatchObject({ start: '2026-11-11', end: '2026-11-11' });
    });

    it('(б) чужая многодневная бронь накрывает дату серединой или дни 2..N — отклонён', async () => {
      const { ReserveError } = await import('@/lib/bookings/reserve');
      await seed(threeDay, '2026-11-20', '2026-11-22', 3, 'confirmed');
      const other = await seed(threeDay, '2026-12-01', '2026-12-03', 2, 'new');

      // 21.11 — середина чужих 20–22.11: равенство booking_date её не видело.
      await expect(move(other, threeDay, '2026-11-21')).rejects.toBeInstanceOf(ReserveError);
      // 19.11 свободно, но дни 2–3 (20–21.11) заняты: их прежний счёт не проверял.
      await expect(move(other, threeDay, '2026-11-19')).rejects.toBeInstanceOf(ReserveError);
      expect(await rowOf(other)).toMatchObject({ start: '2026-12-01', end: '2026-12-03' });
    });

    it('(в) перенос многодневной брони позже: end_date и duration_days переписаны, новые дни заняты, старые свободны', async () => {
      const id = await seed(threeDay, '2026-12-10', '2026-12-12', 2, 'new');
      await move(id, threeDay, '2026-12-20');

      expect(await rowOf(id)).toEqual({ tour: threeDay, start: '2026-12-20', end: '2026-12-22', days: 3 });
      expect(await occupied(threeDay, '2026-12-20', '2026-12-22')).toEqual([2, 2, 2]);
      expect(await occupied(threeDay, '2026-12-10', '2026-12-12')).toEqual([0, 0, 0]);
      // Вид занятости (кабинет, планер, цена) видит те же три дня.
      const occ = await pool.query<{ date: string; occupied: string }>(
        `SELECT date::text AS date, occupied::text AS occupied FROM v_tour_daily_occupancy
          WHERE operator_tour_id = $1::bigint AND date BETWEEN '2026-12-10' AND '2026-12-31' ORDER BY date`,
        [threeDay],
      );
      expect(occ.rows).toEqual([
        { date: '2026-12-20', occupied: '2' },
        { date: '2026-12-21', occupied: '2' },
        { date: '2026-12-22', occupied: '2' },
      ]);

      // На тур другой длительности: однодневная бронь на трёхдневный тур — три дня.
      const single = await seed(dayTour, '2026-12-05', '2026-12-05', 1, 'confirmed');
      await move(single, threeDay, '2027-02-01');
      expect(await rowOf(single)).toEqual({ tour: threeDay, start: '2027-02-01', end: '2027-02-03', days: 3 });
    });

    it('(г) дата закрыта оператором в календаре — перенос отклонён', async () => {
      const { ReserveError } = await import('@/lib/bookings/reserve');
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
         VALUES ($1::bigint, '2026-11-15', 4, TRUE)`,
        [dayTour],
      );
      const id = await seed(dayTour, '2026-11-16', '2026-11-16', 1, 'new');
      const refused = await move(id, dayTour, '2026-11-15').catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ReserveError);
      expect((refused as InstanceType<typeof ReserveError>).code).toBe('DATE_BLOCKED');
      expect(await rowOf(id)).toMatchObject({ start: '2026-11-16' });
    });

    it('(д) перенос не считает саму переносимую бронь занятостью', async () => {
      // Полная группа на её же дату и тур — не отказ из-за себя.
      const full = await seed(dayTour, '2026-11-25', '2026-11-25', 4, 'confirmed');
      await expect(move(full, dayTour, '2026-11-25')).resolves.toMatchObject({ id: full });

      // Трёхдневная полная группа на день позже: новые дни 2–3 — её же старые.
      const group = await seed(threeDay, '2027-01-10', '2027-01-12', 4, 'confirmed');
      await move(group, threeDay, '2027-01-11');
      expect(await rowOf(group)).toMatchObject({ start: '2027-01-11', end: '2027-01-13', days: 3 });
      expect(await occupied(threeDay, '2027-01-10', '2027-01-13')).toEqual([0, 4, 4, 4]);
    });

    it('статистика оператора: «ждут подтверждения» — брони «new», а не несуществующее «pending»', async () => {
      const owner = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role)
         VALUES ('stats-owner@test.local', 'Владелец', 'x', 'operator') RETURNING id::text AS id`,
      );
      const ownerId = owner.rows[0]!.id;
      const p = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
         VALUES ('Свой кабинет', 'operator', '{}', TRUE, TRUE, 'op-stats', $1) RETURNING id::text AS id`,
        [ownerId],
      );
      const t = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published,
                                     activity_type, difficulty)
         VALUES ($1, 'Халактырский пляж', 5000, 10, TRUE, TRUE, 'hiking', 'easy') RETURNING id::text AS id`,
        [p.rows[0]!.id],
      );
      const tour = t.rows[0]!.id;
      await seed(tour, '2026-11-01', '2026-11-01', 1, 'new');
      await seed(tour, '2026-11-02', '2026-11-02', 1, 'new');
      await seed(tour, '2026-11-03', '2026-11-03', 1, 'confirmed');

      const { GET } = await import('@/app/api/operator/stats/route');
      const res = await GET(new Request('http://l/api/operator/stats', {
        headers: { 'x-test-user': ownerId, 'x-test-role': 'operator' },
      }) as unknown as import('next/server').NextRequest);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.bookings).toMatchObject({ total: 3, pending: 2, confirmed: 1 });
    });
  });

  // Аудит 15.10, BOOKING-CHECK (миграция operator_bookings_status_check): CHECK на booking_status по
  // единому словарю. Юнит-сторож сверяет множество значений с BOOKING_STATUSES
  // разбором миграции; здесь — что сервер на самом деле пускает и отклоняет,
  // и что повтор миграции (раннер на каждом выкате) не падает.
  describe('словарь статусов брони — CHECK в базе (аудит 15.10, BOOKING-CHECK)', () => {
    const CONSTRAINT = 'operator_bookings_booking_status_check';

    async function insertWithStatus(status: string): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status)
         VALUES ($1::bigint, '2099-12-01', 1, $2) RETURNING id::text AS id`,
        [tourId, status],
      );
      return r.rows[0]!.id;
    }

    async function sqlstateOf(run: () => Promise<unknown>): Promise<{ code?: string; constraint?: string } | null> {
      try {
        await run();
        return null;
      } catch (e) {
        return e as { code?: string; constraint?: string };
      }
    }

    it('ограничение стоит и проверено (VALIDATE прошёл, а не осталось NOT VALID)', async () => {
      const r = await pool.query<{ convalidated: boolean }>(
        `SELECT convalidated FROM pg_constraint
          WHERE conrelid = 'operator_bookings'::regclass AND conname = $1`,
        [CONSTRAINT],
      );
      expect(r.rows).toEqual([{ convalidated: true }]);
    });

    it('каждое слово словаря проходит и вставкой, и сменой статуса', async () => {
      const { BOOKING_STATUSES } = await import('@/lib/types/statuses');
      for (const status of BOOKING_STATUSES) {
        expect(await sqlstateOf(() => insertWithStatus(status)), `вставка ${status}`).toBeNull();
        // Смена — со свежей брони «new»: из «cancelled» дороги назад нет
        // (триггер 1458), и общая бронь на весь цикл застряла бы на отмене.
        const id = await insertWithStatus('new');
        expect(await sqlstateOf(() => pool.query(
          `UPDATE operator_bookings SET booking_status = $2 WHERE id = $1::bigint`, [id, status],
        )), `смена на ${status}`).toBeNull();
      }
    });

    it.each(['rejected', 'pending', 'paid', 'Confirmed', ''])('слово вне словаря «%s» — 23514 и вставкой, и сменой', async (status) => {
      const ins = await sqlstateOf(() => insertWithStatus(status));
      expect(ins).toMatchObject({ code: '23514', constraint: CONSTRAINT });
      const id = await insertWithStatus('new');
      const upd = await sqlstateOf(() => pool.query(
        `UPDATE operator_bookings SET booking_status = $2 WHERE id = $1::bigint`, [id, status],
      ));
      expect(upd).toMatchObject({ code: '23514', constraint: CONSTRAINT });
      const left = await pool.query<{ booking_status: string }>(
        `SELECT booking_status FROM operator_bookings WHERE id = $1::bigint`, [id],
      );
      expect(left.rows[0]!.booking_status).toBe('new');
    });

    it('повтор миграции (раннер на каждом выкате) — без ошибки, ограничение одно', async () => {
      const { readFileSync, readdirSync } = await import('node:fs');
      const { join } = await import('node:path');
      // По имени, а не по номеру: номер миграции назначается при сведении.
      const file = readdirSync(join(process.cwd(), 'migrations')).filter((f) => /^\d+_operator_bookings_status_check\.sql$/.test(f));
      expect(file).toHaveLength(1);
      const sql = readFileSync(join(process.cwd(), 'migrations', file[0]!), 'utf-8');
      await pool.query(sql);
      await pool.query(sql);
      const r = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM pg_constraint
          WHERE conrelid = 'operator_bookings'::regclass AND conname = $1 AND convalidated`,
        [CONSTRAINT],
      );
      expect(r.rows[0]!.n).toBe(1);
    });
  });

  describe('правила целостности броней и заявок в базе (#3388 п.3, миграция 1458)', () => {
    type PgErr = { code?: string; constraint?: string; message?: string };
    async function fails(run: () => Promise<unknown>): Promise<PgErr | null> {
      try { await run(); return null; } catch (e) { return e as PgErr; }
    }
    async function insert(cols: Record<string, unknown>): Promise<string> {
      const row = { operator_tour_id: tourId, booking_date: '2099-12-05', participants: 3, booking_status: 'new', ...cols };
      const keys = Object.keys(row);
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (${keys.join(', ')})
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id::text AS id`,
        Object.values(row),
      );
      return r.rows[0]!.id;
    }

    it('четыре ограничения стоят и проверены, триггер на месте', async () => {
      const c = await pool.query<{ conname: string; convalidated: boolean }>(
        `SELECT conname, convalidated FROM pg_constraint
          WHERE conname IN ('operator_bookings_parts_not_negative', 'operator_bookings_parts_sum',
                            'operator_bookings_end_not_before_start', 'leads_group_size_positive')
          ORDER BY conname`,
      );
      expect(c.rows).toEqual([
        { conname: 'leads_group_size_positive', convalidated: true },
        { conname: 'operator_bookings_end_not_before_start', convalidated: true },
        { conname: 'operator_bookings_parts_not_negative', convalidated: true },
        { conname: 'operator_bookings_parts_sum', convalidated: true },
      ]);
      const t = await pool.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_operator_bookings_cancelled_is_final'`);
      expect(t.rowCount).toBe(1);
    });

    it('взрослые и дети: не меньше нуля и в сумме — число людей; одно число не записано — правило молчит', async () => {
      expect(await fails(() => insert({ adult_count: -1, child_count: 4 }))).toMatchObject({ code: '23514', constraint: 'operator_bookings_parts_not_negative' });
      expect(await fails(() => insert({ adult_count: 2, child_count: 2 }))).toMatchObject({ code: '23514', constraint: 'operator_bookings_parts_sum' });
      expect(await fails(() => insert({ adult_count: 2, child_count: 1 }))).toBeNull();
      expect(await fails(() => insert({ adult_count: 2 }))).toBeNull();
    });

    it('дата окончания не раньше начала', async () => {
      expect(await fails(() => insert({ booking_date: '2099-12-10', end_date: '2099-12-08' })))
        .toMatchObject({ code: '23514', constraint: 'operator_bookings_end_not_before_start' });
      expect(await fails(() => insert({ booking_date: '2099-12-10', end_date: '2099-12-10' }))).toBeNull();
    });

    it('отменённая бронь не возвращается в работу; отмена, заметка и повтор отмены проходят', async () => {
      const id = await insert({});
      expect(await fails(() => pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled', cancelled_at = NOW() WHERE id = $1::bigint`, [id]))).toBeNull();
      for (const status of ['new', 'confirmed', 'completed', 'pending_payment', 'no_show']) {
        const e = await fails(() => pool.query(`UPDATE operator_bookings SET booking_status = $2 WHERE id = $1::bigint`, [id, status]));
        expect(e, status).toMatchObject({ code: '23514' });
        expect(e?.message).toContain('не возвращается в работу');
      }
      expect(await fails(() => pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled' WHERE id = $1::bigint`, [id]))).toBeNull();
      expect(await fails(() => pool.query(`UPDATE operator_bookings SET special_requests = 'заметка' WHERE id = $1::bigint`, [id]))).toBeNull();
      const left = await pool.query<{ booking_status: string }>(`SELECT booking_status FROM operator_bookings WHERE id = $1::bigint`, [id]);
      expect(left.rows[0]!.booking_status).toBe('cancelled');
    });

    it('размер группы в заявке больше нуля, если записан', async () => {
      expect(await fails(() => pool.query(`INSERT INTO leads (name, phone, status, group_size) VALUES ('Т', '+79140000009', 'new', 0)`)))
        .toMatchObject({ code: '23514', constraint: 'leads_group_size_positive' });
      expect(await fails(() => pool.query(`INSERT INTO leads (name, phone, status, group_size) VALUES ('Т', '+79140000009', 'new', NULL)`))).toBeNull();
    });

    it('перенос с другим числом людей стирает разбивку, с тем же — сохраняет', async () => {
      // Тур трёхдневный на четверых: даты сцены разнесены, чтобы брони не делили дни.
      const admin = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role)
         VALUES ('integrity-admin@test.local', 'Админ', 'x', 'admin') RETURNING id::text AS id`,
      );
      const { rescheduleBooking } = await import('@/lib/bookings/booking.service');
      const same = await insert({ booking_date: '2099-10-02', adult_count: 2, child_count: 1 });
      await rescheduleBooking(same, admin.rows[0]!.id, 'admin', { targetTourId: tourId, targetDate: '2099-10-06' });
      const more = await insert({ booking_date: '2099-10-20', adult_count: 2, child_count: 1 });
      await rescheduleBooking(more, admin.rows[0]!.id, 'admin', { targetTourId: tourId, targetDate: '2099-10-24', participants: 4 });
      const rows = await pool.query<{ id: string; participants: number; adult_count: number | null; child_count: number | null }>(
        `SELECT id::text AS id, participants, adult_count, child_count FROM operator_bookings WHERE id = ANY($1::bigint[]) ORDER BY id`,
        [[same, more]],
      );
      const byId = new Map(rows.rows.map((r) => [r.id, r]));
      expect(byId.get(same)).toMatchObject({ participants: 3, adult_count: 2, child_count: 1 });
      expect(byId.get(more)).toMatchObject({ participants: 4, adult_count: null, child_count: null });
    });
  });

  describe('воронка брони и причины невидимости на настоящей базе (#2881, #2882, 30.10)', () => {
    const base = {
      touristName: 'Анна', touristPhone: '+79140001122', touristEmail: 'a@example.com',
      specialRequests: null, createdVia: 'website', userId: null, pdConsent: null, referralCode: null,
    };

    it('заявка заведена — строка booking_submitted с id тура и каналом; отказ — booking_rejected с кодом', async () => {
      const { reserveBooking, ReserveError } = await import('@/lib/bookings/reserve');
      // Больше вместимости (4) — отказ MAX_EXCEEDED из общего модуля.
      let refused: unknown = null;
      try {
        await reserveBooking({ ...base, tourId: Number(tourId), participants: 5, date: '2031-07-01' });
      } catch (e) { refused = e; }
      expect(refused).toBeInstanceOf(ReserveError);
      expect((refused as InstanceType<typeof ReserveError>).code).toBe('MAX_EXCEEDED');

      const ok = await reserveBooking({
        ...base, tourId: Number(tourId), participants: 1, date: '2031-07-10',
        visitor: { ip: '198.51.100.3', userAgent: 'Mozilla/5.0 (iPhone)', cookie: null },
      });
      expect(ok.bookingId).toBeTruthy();

      const rows = await pool.query<{ step: string; reason: string | null; source: string | null; entity_id: string | null; has_hash: boolean }>(
        `SELECT step, reason, source, entity_id, visitor_hash IS NOT NULL AS has_hash
           FROM funnel_events WHERE entity_id = $1 ORDER BY id`,
        [tourId],
      );
      expect(rows.rows).toEqual([
        { step: 'booking_rejected', reason: 'MAX_EXCEEDED', source: 'website', entity_id: tourId, has_hash: false },
        { step: 'booking_submitted', reason: null, source: 'website', entity_id: tourId, has_hash: true },
      ]);
    });

    it('сводка за 7 дней: вёдра невидимых в сумме равны tours_hidden, воронка считает заявку и отказ с причиной', async () => {
      // Три невидимых тура разного рода и один с незаписанным флагом — в остаток.
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, is_active, is_published, activity_type, difficulty) VALUES
           ($1, 'Черновик', 1000, TRUE,  FALSE, 'hiking', 'easy'),
           ($1, 'Выключен', 1000, FALSE, TRUE,  'hiking', 'easy'),
           ($1, 'И то и другое', 1000, FALSE, FALSE, 'hiking', 'easy')`,
        [operatorId],
      );
      const { PLATFORM_WEEK_SQL } = await import('@/lib/agents/platform-week-stats');
      const { rows } = await pool.query<{
        tours_visible: number; tours_hidden: number; hidden_draft: number; hidden_inactive: number; hidden_both: number; hidden_test_profile: number;
        funnel_booking_submitted: number; funnel_booking_rejected: number; funnel_top_reject_reason: string | null; funnel_top_reject_count: number;
      }>(PLATFORM_WEEK_SQL);
      const s = rows[0]!;
      expect(s.tours_visible).toBeGreaterThanOrEqual(1);
      expect(s.hidden_draft).toBeGreaterThanOrEqual(1);
      expect(s.hidden_inactive).toBeGreaterThanOrEqual(1);
      expect(s.hidden_both).toBeGreaterThanOrEqual(1);
      expect(s.hidden_draft + s.hidden_inactive + s.hidden_both + s.hidden_test_profile).toBe(s.tours_hidden);
      expect(s.funnel_booking_submitted).toBeGreaterThanOrEqual(1);
      expect(s.funnel_booking_rejected).toBeGreaterThanOrEqual(1);
      expect(s.funnel_top_reject_reason).toBe('MAX_EXCEEDED');
      expect(s.funnel_top_reject_count).toBeGreaterThanOrEqual(1);
    });
  });

  describe('повторная бронь того же аккаунта на тот же тур и день (слово владельца 16.11)', () => {
    const base = {
      touristName: 'Анна', touristPhone: '+79140001133', touristEmail: 'dup@example.com',
      specialRequests: null, createdVia: 'website', pdConsent: null, referralCode: null, participants: 1,
    };
    async function account(email: string): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Турист', 'x', 'tourist') RETURNING id::text AS id`,
        [email],
      );
      return r.rows[0]!.id;
    }
    async function attempt(run: () => Promise<unknown>): Promise<string> {
      try { await run(); return 'ok'; } catch (e) { return (e as { code?: string }).code ?? String(e); }
    }

    it('второй раз — отказ DUPLICATE словами о «Моих заявках»; другой день, другой человек и гость проходят; после отмены — снова можно', async () => {
      const { reserveBooking, DUPLICATE_BOOKING_TEXT } = await import('@/lib/bookings/reserve');
      const anna = await account('dup-anna@test.local');
      const boris = await account('dup-boris@test.local');
      const tid = Number(tourId);

      const first = await reserveBooking({ ...base, tourId: tid, date: '2098-08-01', userId: anna });
      let refused: { code?: string; message?: string } | null = null;
      try { await reserveBooking({ ...base, tourId: tid, date: '2098-08-01', userId: anna, participants: 2 }); }
      catch (e) { refused = e as { code?: string; message?: string }; }
      expect(refused).toMatchObject({ code: 'DUPLICATE', message: DUPLICATE_BOOKING_TEXT });
      expect(refused?.message).toContain('«Мои заявки»');

      // Другой день того же человека, другой человек и гость в тот же день — не повтор.
      expect(await attempt(() => reserveBooking({ ...base, tourId: tid, date: '2098-08-10', userId: anna }))).toBe('ok');
      expect(await attempt(() => reserveBooking({ ...base, tourId: tid, date: '2098-08-01', userId: boris }))).toBe('ok');
      expect(await attempt(() => reserveBooking({ ...base, tourId: tid, date: '2098-08-01', userId: null }))).toBe('ok');

      // Отменённая бронь места не держит — и повтором не считается.
      await pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled', cancelled_at = NOW() WHERE id = $1`, [first.bookingId]);
      expect(await attempt(() => reserveBooking({ ...base, tourId: tid, date: '2098-08-01', userId: anna }))).toBe('ok');

      const rows = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM operator_bookings
          WHERE operator_tour_id = $1 AND booking_date = '2098-08-01' AND user_id = $2::uuid AND booking_status <> 'cancelled'`,
        [tourId, anna],
      );
      expect(rows.rows[0]!.n).toBe(1);

      const funnel = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM funnel_events WHERE step = 'booking_rejected' AND reason = 'DUPLICATE' AND entity_id = $1`,
        [tourId],
      );
      expect(funnel.rows[0]!.n).toBe(1);
    });

    it('бронь, привязанная к аккаунту только в metadata (старая), тоже повтор', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const vera = await account('dup-vera@test.local');
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, metadata)
         VALUES ($1, '2098-09-01', 1, 'confirmed', jsonb_build_object('user_id', $2::text))`,
        [tourId, vera],
      );
      expect(await attempt(() => reserveBooking({ ...base, tourId: Number(tourId), date: '2098-09-01', userId: vera }))).toBe('DUPLICATE');
    });

    it('две одновременные отправки одной формы — одна бронь, вторая видит первую под блокировкой тура', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const gleb = await account('dup-gleb@test.local');
      const both = await Promise.all([1, 2].map(() =>
        attempt(() => reserveBooking({ ...base, tourId: Number(tourId), date: '2098-10-01', userId: gleb }))));
      expect(both.sort()).toEqual(['DUPLICATE', 'ok']);
    });
  });

  describe('токен формы брони (#4477, решение владельца 22.12)', () => {
    async function account(email: string): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Турист', 'x', 'tourist') RETURNING id::text AS id`,
        [email],
      );
      return r.rows[0]!.id;
    }
    async function issued(user: string, tour = Number(tourId)): Promise<string> {
      const { issueBookingFormToken } = await import('@/lib/bookings/form-token');
      const r = await issueBookingFormToken(user, tour);
      if (r.kind !== 'ok') throw new Error(`токен не выдан: ${r.kind}`);
      return r.token;
    }

    it('годится один раз, своему аккаунту, на свой тур и до срока; причина отказа одна', async () => {
      const { claimBookingFormToken, issueBookingFormToken } = await import('@/lib/bookings/form-token');
      const [anna, boris] = [await account('form-anna@test.local'), await account('form-boris@test.local')];
      const tour = Number(tourId);
      const other = Number((await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty)
         VALUES ($1, 'Другой тур', 9000, 4, TRUE, TRUE, 'hiking', 'easy') RETURNING id::text AS id`, [operatorId],
      )).rows[0]!.id);

      const token = await issued(anna);
      // Чужая попытка токен не портит: он остаётся живым для своего аккаунта.
      expect(await claimBookingFormToken(token, boris, tour)).toBe('refused');
      expect(await claimBookingFormToken(token, anna, other)).toBe('refused');
      expect(await claimBookingFormToken(token, anna, tour)).toBe('ok');
      expect(await claimBookingFormToken(token, anna, tour)).toBe('refused');

      const late = await issued(anna);
      await pool.query(`UPDATE booking_form_tokens SET expires_at = NOW() - INTERVAL '1 second' WHERE used_at IS NULL`);
      expect(await claimBookingFormToken(late, anna, tour)).toBe('refused');

      // В базе только sha256, срок — два часа; просроченное сутки назад убирает следующая выдача.
      await pool.query(`UPDATE booking_form_tokens SET expires_at = NOW() - INTERVAL '25 hours'`);
      const fresh = await issued(boris);
      const rows = await pool.query<{ token_hash: string; min: number }>(
        `SELECT token_hash, ROUND(EXTRACT(EPOCH FROM (expires_at - created_at)) / 60)::int AS min FROM booking_form_tokens`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows.rows[0]!.token_hash).not.toContain(fresh);
      expect(rows.rows[0]!.min).toBe(120);

      expect(await issueBookingFormToken(anna, 999_999_999)).toEqual({ kind: 'no_tour' });
    });

    it('восемь отправок одного токена разом — погасила одна', async () => {
      const { claimBookingFormToken } = await import('@/lib/bookings/form-token');
      const vera = await account('form-vera@test.local');
      const token = await issued(vera);
      const all = await Promise.all(Array.from({ length: 8 }, () => claimBookingFormToken(token, vera, Number(tourId))));
      expect(all.filter((r) => r === 'ok')).toHaveLength(1);
      expect(all.filter((r) => r === 'refused')).toHaveLength(7);
    });

    it('дверь брони: две отправки одного токена — одна бронь и одна ссылка; без токена брони нет и места свободны', async () => {
      const { POST } = await import('@/app/api/hub/bookings/create/route');
      const { NextRequest } = await import('next/server');
      const gleb = await account('form-gleb@test.local');
      const send = (date: string, form_token?: string) => POST(new NextRequest('https://vedarai.ru/api/hub/bookings/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vedar-client': 'tour-form', 'x-test-user': gleb },
        body: JSON.stringify({
          tour_id: Number(tourId), tourist_name: 'Глеб', tourist_phone: '+79140001144', tourist_email: 'form-gleb@test.local',
          participants_count: 2, booking_date: date, pd_consent: true, ...(form_token ? { form_token } : {}),
        }),
      }));
      const bookings = async (date: string) => (await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM operator_bookings WHERE operator_tour_id = $1 AND booking_date = $2::date`, [tourId, date],
      )).rows[0]!.n;
      const drafts = async () => (await pool.query<{ args: Record<string, unknown>; tool: string }>(
        `SELECT tool, args FROM mcp_pending_requests WHERE args->>'phone' = '+79140001144'`,
      )).rows;

      const token = await issued(gleb);
      const both = await Promise.all([send('2097-06-01', token), send('2097-06-01', token)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 428]);
      expect(await bookings('2097-06-01')).toBe(1);

      // Заголовок формы без токена: места на этот день остаются свободны.
      const forged = await send('2097-07-01');
      expect(forged.status).toBe(428);
      expect(await bookings('2097-07-01')).toBe(0);
      const rows = await drafts();
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.tool)).toEqual(['create_booking_request', 'create_booking_request']);
      expect(rows.map((r) => r.args.date).sort()).toEqual(['2097-06-01', '2097-07-01']);
    });

    it('черновик прямого вызова уходит после «Отправить»: заявка оператору с согласием человека, а не бронь', async () => {
      const { draftDirectCall } = await import('@/lib/bookings/direct-call-draft');
      const { sendPendingRequest } = await import('@/lib/mcp/pending-confirm');
      vi.stubEnv('MCP_HASH_SALT', 'соль-теста-броней');
      const day = '2097-08-01';
      await pool.query(`INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 4)`, [tourId, day]);
      // Группа и имя — на границе того, что пропускает черновик: заявка обязана их принять.
      const draft = await draftDirectCall({ tourId: Number(tourId), date: day, participants: 4, name: 'Д'.repeat(120), phone: '89140001155', isSelf: false });
      if (draft.kind !== 'draft') throw new Error(`черновика нет: ${draft.kind}`);
      const token = draft.url.split('#')[1]!;
      await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '1 minute' WHERE args->>'phone' = '89140001155'`);
      const sent = await sendPendingRequest(token, { ip: '203.0.113.77', consentIp: '203.0.113.77', userAgent: 'browser', proof: 'browser' });
      expect(sent, JSON.stringify(sent)).toMatchObject({ kind: 'sent', created: true });
      vi.unstubAllEnvs();
      const leads = await pool.query<{ status: string; operator_id: string; pd_consent_source: string }>(
        `SELECT status, operator_id::text, pd_consent_source FROM leads WHERE phone = '+79140001155'`,
      );
      expect(leads.rows).toEqual([{ status: 'new', operator_id: operatorId, pd_consent_source: 'request-page' }]);
      const bookings = await pool.query(`SELECT 1 FROM operator_bookings WHERE operator_tour_id = $1 AND booking_date = $2::date`, [tourId, day]);
      expect(bookings.rows).toHaveLength(0);
    });
  });

  /**
   * Слово владельца 23.11: «Расчёт цены брони … запросы последовательно или в
   * одной транзакции, без параллельных запросов на одном соединении».
   *
   * Дверь брони держит одно соединение на всю транзакцию. Правила цены,
   * занятость даты и ступени читались на нём через `Promise.all`: драйвер
   * ставил лишние запросы в свою очередь, предупреждал и в `pg@9` это уберёт.
   * Здесь судит настоящее соединение: на каждом выданном пулом клиенте
   * считаются запросы «в полёте» — событие `acquire` пула публичное.
   */
  describe('цена брони читается по одному запросу на соединении транзакции (слово владельца 23.11)', () => {
    type AnyArgs = unknown[];
    type Watched = { query: (...args: AnyArgs) => unknown };

    async function watchAppConnections() {
      const { pool: appPool } = await import('@/lib/db-pool');
      const inFlight = new WeakMap<object, number>();
      const wrapped = new Set<Watched>();
      const seen = { max: 0, queries: 0, overlaps: [] as string[] };
      // Обёртка пула приложения отдаёт `on`, но не `off`: слушатель остаётся
      // до конца файла и после `stop()` ничего не делает.
      let watching = true;
      const head = (first: unknown): string => {
        const text = typeof first === 'string' ? first : (first as { text?: unknown } | null)?.text;
        return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 70);
      };
      const onAcquire = (client: unknown): void => {
        const c = client as Watched;
        if (!watching || wrapped.has(c)) return;
        wrapped.add(c);
        const real = c.query.bind(c);
        c.query = (...args: AnyArgs) => {
          const now = (inFlight.get(c) ?? 0) + 1;
          inFlight.set(c, now);
          seen.queries += 1;
          if (now > seen.max) seen.max = now;
          if (now > 1) seen.overlaps.push(head(args[0]));
          const done = (): void => { inFlight.set(c, (inFlight.get(c) ?? 1) - 1); };
          const last = args[args.length - 1];
          if (typeof last === 'function') {
            const cb = last as (...a: AnyArgs) => unknown;
            args[args.length - 1] = (...cbArgs: AnyArgs) => { done(); return cb(...cbArgs); };
            return real(...args);
          }
          const out = real(...args);
          if (out && typeof (out as PromiseLike<unknown>).then === 'function') (out as PromiseLike<unknown>).then(done, done);
          else done();
          return out;
        };
      };
      appPool.on('acquire', onAcquire);
      return {
        seen,
        stop(): void {
          watching = false;
          // Своё свойство снято — у клиента снова метод прототипа.
          for (const c of wrapped) Reflect.deleteProperty(c, 'query');
          wrapped.clear();
        },
      };
    }

    it('бронь: на соединении не больше одного запроса разом, а сумма собрана из правил, занятости и ступеней', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      // Все три чтения участвуют в сумме: ступень задаёт базу, занятость даты
      // включает правило, правило даёт надбавку.
      const t = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants,
                                     is_active, is_published, activity_type, difficulty)
         VALUES ($1, 'Тур со ступенью и правилом', 10000, 'per_person', 4, TRUE, TRUE, 'hiking', 'easy')
         RETURNING id::text AS id`,
        [operatorId],
      );
      const tid = t.rows[0]!.id;
      await pool.query(
        `INSERT INTO tour_price_tiers (operator_tour_id, min_people, max_people, price_per_person)
         VALUES ($1, 1, NULL, 9000)`,
        [tid],
      );
      await pool.query(
        `INSERT INTO tour_pricing_rules (operator_tour_id, rule_type, occupancy_min, multiplier, is_active, moderation_status)
         VALUES ($1, 'occupancy_high', 50, 1.1, TRUE, 'approved')`,
        [tid],
      );
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, booked_slots)
         VALUES ($1, '2099-07-10', 4, 0)`,
        [tid],
      );
      // Половина мест уже занята чужой бронью.
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status)
         VALUES ($1, '2099-07-10', 2, 'confirmed')`,
        [tid],
      );

      const watch = await watchAppConnections();
      let bookingId: string | number;
      try {
        const done = await reserveBooking({
          touristName: 'Тест', touristPhone: '+70000000000', touristEmail: null,
          specialRequests: null, createdVia: 'website', userId: null, pdConsent: null, referralCode: null,
          tourId: Number(tid), participants: 2, date: '2099-07-10',
        });
        bookingId = done.bookingId;
      } finally {
        watch.stop();
      }

      expect(watch.seen.queries, 'счётчик не увидел ни одного запроса — проверка ничего не проверила').toBeGreaterThan(3);
      expect(watch.seen.overlaps, 'запросы ушли на одно соединение разом').toEqual([]);
      expect(watch.seen.max).toBe(1);

      const row = await pool.query<{ base_total_price: string; final_price: string }>(
        `SELECT base_total_price, final_price FROM operator_bookings WHERE id = $1`,
        [bookingId],
      );
      // Ступень 9 000 × 2 = 18 000; занято 2 из 4 → надбавка 10%: 9 900 × 2.
      expect(Number(row.rows[0]!.base_total_price)).toBe(18000);
      expect(Number(row.rows[0]!.final_price)).toBe(19800);
    });
  });

  describe('срок выбирает турист у тура с ценой «за день» (владелец 24.12)', () => {
    async function addTour(unit: string): Promise<number> {
      const t = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants, season_start, season_end,
                                     is_active, is_published, activity_type, difficulty)
         VALUES ($1, 'Рыбалка на базе', 22000, $2, 4, '2099-01-15', '2099-03-20', TRUE, TRUE, 'fishing', 'easy')
         RETURNING id::text AS id`,
        [operatorId, unit],
      );
      return Number(t.rows[0]!.id);
    }
    const guest = {
      touristName: 'Тест', touristPhone: '+70000000000', touristEmail: null, specialRequests: null,
      createdVia: 'website', userId: null, pdConsent: null, referralCode: null,
    };

    it('четыре дня: сумма за все, заняты все', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const tid = await addTour('per_day_per_person');
      const done = await reserveBooking({ ...guest, tourId: tid, participants: 3, date: '2099-02-10', days: 4 });
      expect(done.totalPrice).toBe(22000 * 3 * 4);
      const row = async () => (await pool.query(
        `SELECT booking_date::text AS start, end_date::text AS "end", duration_days AS days, final_price::int AS total
           FROM operator_bookings WHERE id = $1`, [done.bookingId])).rows[0];
      expect(await row()).toEqual({ start: '2099-02-10', end: '2099-02-13', days: 4, total: 264000 });

      // Последний день занят тремя из четырёх: двоим отказ, одному — можно.
      await expect(reserveBooking({ ...guest, tourId: tid, participants: 2, date: '2099-02-13' }))
        .rejects.toMatchObject({ code: 'NO_SLOTS' });
      await reserveBooking({ ...guest, tourId: tid, participants: 1, date: '2099-02-13', days: 2 });
    });

    it('список броней туриста называет срок поездки (ревью #4554)', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const { GET } = await import('@/app/api/bookings/route');
      const tid = await addTour('per_day_per_person');
      const u = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('days-list@test.local', 'Гость', 'x', 'tourist') RETURNING id::text AS id`);
      const userId = u.rows[0]!.id;
      const long = await reserveBooking({ ...guest, userId, tourId: tid, participants: 1, date: '2099-02-20', days: 4 });
      const res = await GET(new Request('http://l/api/bookings?limit=50', {
        headers: { 'x-test-user': userId, 'x-test-role': 'tourist' },
      }) as unknown as import('next/server').NextRequest);
      expect(res.status).toBe(200);
      const list = (await res.json()).data.bookings as Array<{ id: string; durationDays?: number }>;
      expect(list.map((b) => [b.id, b.durationDays])).toEqual([[String(long.bookingId), 4]]);
    });

    it('последний день за сезоном и срок у обычного тура — отказ, брони нет', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const day = await addTour('per_day_per_person');
      const person = await addTour('per_person');
      await expect(reserveBooking({ ...guest, tourId: day, participants: 1, date: '2099-03-19', days: 4 }))
        .rejects.toMatchObject({ code: 'OUT_OF_SEASON' });
      await expect(reserveBooking({ ...guest, tourId: person, participants: 1, date: '2099-02-10', days: 4 }))
        .rejects.toMatchObject({ code: 'DAYS_FIXED' });
      const left = await pool.query(`SELECT 1 FROM operator_bookings WHERE operator_tour_id = ANY($1::bigint[])`, [[day, person]]);
      expect(left.rows).toEqual([]);
    });
  });

  /**
   * #3955: у тура нет цены — бронь не заводится с суммой 0 ₽. Раньше
   * `Number(null)` давал 0: в заявку и письмо туристу уходило «Сумма: 0 ₽».
   * Тур без базовой цены, но со ступенью для группы, бронируется по ступени —
   * отказывает только отсутствие суммы, а не пустая колонка.
   */
  describe('тур без цены (#3955)', () => {
    const guest = {
      touristName: 'Ольга', touristPhone: '+79140004455', touristEmail: null,
      specialRequests: null, createdVia: 'website', pdConsent: null, referralCode: null, userId: null,
    };
    async function priceless(title: string): Promise<string> {
      const t = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants,
                                     is_active, is_published, activity_type, difficulty)
         VALUES ($1, $2, NULL, 'per_person', 6, TRUE, TRUE, 'hiking', 'easy') RETURNING id::text AS id`,
        [operatorId, title],
      );
      return t.rows[0]!.id;
    }

    it('цены нет ни у тура, ни у ступени — отказ PRICE_UNKNOWN словами, брони и суммы 0 нет', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const { TOUR_PRICE_UNKNOWN_TEXT } = await import('@/lib/tours/price-tiers');
      const tid = await priceless('Тур без цены');
      let refused: { code?: string; message?: string } | null = null;
      try { await reserveBooking({ ...guest, tourId: Number(tid), date: '2099-08-01', participants: 2 }); }
      catch (e) { refused = e as { code?: string; message?: string }; }
      expect(refused).toMatchObject({ code: 'PRICE_UNKNOWN', message: TOUR_PRICE_UNKNOWN_TEXT });
      const rows = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM operator_bookings WHERE operator_tour_id = $1`, [tid]);
      expect(rows.rows[0]!.n).toBe(0);
      const funnel = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM funnel_events WHERE step = 'booking_rejected' AND reason = 'PRICE_UNKNOWN' AND entity_id = $1`,
        [tid],
      );
      expect(funnel.rows[0]!.n).toBe(1);
    });

    it('цены у тура нет, но ступень для группы есть — бронь по ступени', async () => {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const tid = await priceless('Тур без цены, со ступенью');
      await pool.query(
        `INSERT INTO tour_price_tiers (operator_tour_id, min_people, max_people, price_per_person) VALUES ($1, 1, 6, 7000)`, [tid]);
      const booked = await reserveBooking({ ...guest, tourId: Number(tid), date: '2099-08-02', participants: 2 });
      const row = await pool.query<{ total: string }>(
        `SELECT final_price::text AS total FROM operator_bookings WHERE id = $1`, [booked.bookingId]);
      expect(Number(row.rows[0]!.total)).toBe(14000);
      expect(booked.totalPrice).toBe(14000);
    });
  });

  describe('крон здоровья гасит только неоплаченный и неизменённый истёкший холд OCTO (пункт 0.4 плана броней)', () => {
    // checkDB отбирает истёкшие холды, потом по одному ставит им cancelled.
    // Исполнит ли сервер условие в самом UPDATE, мок не скажет: здесь между
    // отбором и записью один холд подтверждают на настоящей базе.
    it('подтверждённый между отбором и записью остаётся, оплаченный не трогается, истёкший гасится одним вебхуком', async () => {
      const key = await pool.query<{ id: string }>(
        `INSERT INTO octo_api_keys (name, api_key) VALUES ('реселлер, крон здоровья', 'key-health-expiry') RETURNING id::text AS id`,
      );
      const hold = async (ref: string, paid: boolean): Promise<string> => {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status,
                                          hold_expires_at, octo_api_key_id, reseller_reference, created_via
                                          ${paid ? ', paid_at, payment_status' : ''})
           VALUES ($1, '2099-09-01', 1, 'new', NOW() - INTERVAL '1 minute', $2, $3, 'api'
                   ${paid ? ", NOW(), 'paid'" : ''})
           RETURNING id::text AS id`,
          [tourId, key.rows[0]!.id, ref],
        );
        return r.rows[0]!.id;
      };
      const raced = await hold('health-raced', false);
      const expired = await hold('health-expired', false);
      const paid = await hold('health-paid', true);

      const { pool: appPool } = await import('@/lib/db-pool');
      const { notifyOctoWebhooks } = await import('@/lib/octo/webhooks');
      const webhook = vi.mocked(notifyOctoWebhooks);
      webhook.mockClear();
      const realQuery = appPool.query.bind(appPool) as (...args: unknown[]) => Promise<unknown>;
      const selected: string[] = [];
      const spy = vi.spyOn(appPool, 'query').mockImplementation((async (...args: unknown[]) => {
        const res = await realQuery(...args);
        if (typeof args[0] === 'string' && /SELECT id, octo_uuid, participants, octo_api_key_id/.test(args[0])) {
          selected.push(...(res as { rows: Array<{ id: unknown }> }).rows.map((r) => String(r.id)));
          // Между отбором и записью оператор подтвердил холд.
          await pool.query(`UPDATE operator_bookings SET booking_status = 'confirmed' WHERE id = $1`, [raced]);
        }
        return res;
      }) as never);
      let issues: Array<{ text: string }>;
      try {
        const { checkDB } = await import('@/app/api/cron/health/route');
        issues = await checkDB();
      } finally {
        spy.mockRestore();
      }

      const status = await pool.query<{ id: string; booking_status: string }>(
        `SELECT id::text AS id, booking_status FROM operator_bookings WHERE id = ANY($1::bigint[])`,
        [[raced, expired, paid]],
      );
      const of = (id: string) => status.rows.find((r) => r.id === id)?.booking_status;
      // Отобраны два неоплаченных; оплаченный холд в отбор не попадает вовсе.
      expect(selected).toEqual(expect.arrayContaining([raced, expired]));
      expect(selected).not.toContain(paid);
      // Подтверждённый между отбором и записью — не отменён, вебхука «истёк» нет.
      expect(of(raced)).toBe('confirmed');
      // Истёкший — отменён, вебхук ровно один.
      expect(of(expired)).toBe('cancelled');
      // Оплаченный — не тронут.
      expect(of(paid)).toBe('new');
      const hooks = webhook.mock.calls.map((c) => String(c[1]));
      expect(hooks.filter((id) => id === expired)).toHaveLength(1);
      expect(hooks).not.toContain(raced);
      expect(hooks).not.toContain(paid);
      // Сводка называет число настоящих записей, а не отобранных строк. Чужие
      // истёкшие холды сцен выше файла отбираются тоже — их считает сама база.
      const others = selected.filter((id) => id !== raced && id !== expired);
      const othersCancelled = others.length === 0 ? 0 : Number((await pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM operator_bookings WHERE id = ANY($1::bigint[]) AND booking_status = 'cancelled'`,
        [others],
      )).rows[0]!.n);
      expect(issues.filter((i) => i.text.includes('OCTO hold')).map((i) => i.text))
        .toEqual([`${1 + othersCancelled} OCTO hold'ы истекли, marked cancelled`]);
    });
  });

  /**
   * Пункт 0.5 плана броней: гонка за последнее место. Ставится раньше любой
   * правки занятости — правка, которая сломает очередь двух броней на одном
   * туре, должна покраснеть здесь, а не на проде.
   *
   * Гейт брони берёт `FOR UPDATE` на строке тура первым запросом транзакции и
   * только потом читает занятость; все дни многодневного тура считаются под
   * этой одной блокировкой. Мок этого не проверит: очередь строит сервер.
   * Сцена держит ту же блокировку своим соединением, пока оба участника гонки
   * не встанут на ней — значит, оба уже в пути и ни один ещё не прочитал
   * места, — потом отпускает. Выигрывает ровно один; второй читает места
   * после первого и получает отказ со словами про свою дату.
   */
  describe('гонка за последнее место (пункт 0.5 плана броней)', () => {
    type Outcome = { code: string; message: string };
    async function race(tour: string, date: string): Promise<Outcome[]> {
      const { reserveBooking } = await import('@/lib/bookings/reserve');
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT id FROM operator_tours WHERE id = $1 FOR UPDATE', [tour]);
        const racers = [1, 2].map((n) => reserveBooking({
          tourId: Number(tour), touristName: `Участник ${n}`, touristPhone: `+7914000055${n}`,
          touristEmail: null, specialRequests: null, participants: 1, date,
          createdVia: 'website', userId: null, pdConsent: null, referralCode: null,
        }).then(
          (): Outcome => ({ code: 'ok', message: '' }),
          (e: unknown): Outcome => ({
            code: (e as { code?: string }).code ?? String(e),
            message: (e as { message?: string }).message ?? '',
          }),
        ));
        expect(
          await racersAtTourLock(2),
          'оба участника обязаны ждать блокировку строки тура до чтения мест — иначе оба прочтут одно и то же свободное место',
        ).toBe(true);
        await holder.query('COMMIT');
        return (await Promise.all(racers)).sort((a, b) => a.code.localeCompare(b.code));
      } finally {
        await holder.query('ROLLBACK').catch(() => undefined);
        holder.release();
      }
    }

    /**
     * Ждёт, пока n соединений встанут на блокировку именно в гейте брони —
     * на чтении строки тура с FOR UPDATE. Ожидание на вставке брони (ключ
     * внешней строки) сюда не считается: туда доходят, уже прочитав места.
     */
    async function racersAtTourLock(n: number, ms = 5000): Promise<boolean> {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const r = await pool.query<{ n: string }>(
          `SELECT COUNT(*)::text AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query ILIKE '%FROM operator_tours ot%FOR UPDATE%'`,
        );
        if (Number(r.rows[0]!.n) >= n) return true;
        await new Promise((res) => setTimeout(res, 50));
      }
      return false;
    }

    async function newTour(title: string, days: number): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, multi_day_count,
                                     is_active, is_published, activity_type, difficulty)
         VALUES ($1, $2, 5000, 4, $3, TRUE, TRUE, 'hiking', 'easy') RETURNING id::text AS id`,
        [operatorId, title, days],
      );
      return r.rows[0]!.id;
    }

    async function seated(tour: string, from: string, to: string): Promise<number[]> {
      const { readTourDays } = await import('@/lib/bookings/reserve');
      const days = await readTourDays(pool, tour, from, to);
      return days.map((d) => Number(d.occupied));
    }

    async function liveRows(tour: string): Promise<Array<{ booking_date: string; end_date: string; duration_days: number; participants: number }>> {
      const r = await pool.query<{ booking_date: string; end_date: string; duration_days: number; participants: number }>(
        `SELECT booking_date::text, end_date::text, duration_days, participants FROM operator_bookings
          WHERE operator_tour_id = $1 AND booking_status <> 'cancelled' AND deleted_at IS NULL
          ORDER BY id`,
        [tour],
      );
      return r.rows;
    }

    it('однодневный тур: на одно место два участника — одна бронь, второй «нет мест», занято ровно по вместимости', async () => {
      const tour = await newTour('Гонка: один день', 1);
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status)
         VALUES ($1, '2032-07-01', 3, 'confirmed')`,
        [tour],
      );
      expect(await seated(tour, '2032-07-01', '2032-07-01')).toEqual([3]);

      const outcomes = await race(tour, '2032-07-01');
      expect(outcomes.map((o) => o.code)).toEqual(['NO_SLOTS', 'ok']);
      expect(outcomes[0]!.message).toBe('Нет свободных мест на эту дату.');
      expect(await seated(tour, '2032-07-01', '2032-07-01')).toEqual([4]);
      expect((await liveRows(tour)).map((b) => b.participants)).toEqual([3, 1]);
    }, 30_000);

    it('тур на три дня, третий день полон: оба получают отказ с датой третьего дня, брони нет', async () => {
      const tour = await newTour('Гонка: три дня, третий полон', 3);
      // Группа другого выезда начинается в третий день гонки и держит его целиком.
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, duration_days, participants, booking_status)
         VALUES ($1, '2032-08-03', '2032-08-05', 3, 4, 'confirmed')`,
        [tour],
      );
      expect(await seated(tour, '2032-08-01', '2032-08-03')).toEqual([0, 0, 4]);

      const outcomes = await race(tour, '2032-08-01');
      expect(outcomes).toEqual([
        { code: 'NO_SLOTS', message: 'Нет свободных мест на 2032-08-03.' },
        { code: 'NO_SLOTS', message: 'Нет свободных мест на 2032-08-03.' },
      ]);
      expect(await seated(tour, '2032-08-01', '2032-08-03')).toEqual([0, 0, 4]);
      expect(await liveRows(tour)).toHaveLength(1);
    }, 30_000);

    it('тур на три дня, на третьем дне одно место: одна бронь на все три дня, второй — отказ с датой третьего дня', async () => {
      const tour = await newTour('Гонка: три дня, последнее место на третьем', 3);
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, duration_days, participants, booking_status)
         VALUES ($1, '2032-09-03', '2032-09-05', 3, 3, 'confirmed')`,
        [tour],
      );
      expect(await seated(tour, '2032-09-01', '2032-09-03')).toEqual([0, 0, 3]);

      const outcomes = await race(tour, '2032-09-01');
      expect(outcomes).toEqual([
        { code: 'NO_SLOTS', message: 'Нет свободных мест на 2032-09-03.' },
        { code: 'ok', message: '' },
      ]);
      expect(await seated(tour, '2032-09-01', '2032-09-03')).toEqual([1, 1, 4]);
      const rows = await liveRows(tour);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ booking_date: '2032-09-01', end_date: '2032-09-03', duration_days: 3, participants: 1 });
    }, 30_000);
  });
});

/**
 * Перепись целостности броней и заявок (#3388 п.3, шаг 1). Своя база: сцена
 * считает брони точными числами, и брони сцен выше их бы сбили. Мок отвечает
 * на любой SQL; выполняются ли запросы переписи на схеме прода и считают ли
 * они то, что обещают, говорит только сервер. Каждое правило переписи обязано
 * назвать ровно своё число, а «повтор того же человека» — не путать две
 * разные группы на одну дату с повтором.
 */
withPg('перепись целостности броней на настоящем PostgreSQL', () => {
  const TEST_DB = 'booking_integrity_census_test';
  let pool: import('pg').Pool;
  let tourId = '';
  let goneTourId = '';

  async function run() {
    const got: Partial<Record<IntegrityMeasure, Record<string, unknown>[]>> = {};
    for (const [measure, sql] of INTEGRITY_MEASURES) {
      got[measure] = (await pool.query(sql)).rows;
    }
    return assembleIntegrityCensus(got, [], '2026-11-16T00:00:00Z');
  }

  async function booking(fields: Record<string, unknown>): Promise<void> {
    const row = {
      operator_tour_id: tourId,
      booking_date: '2027-07-20',
      participants: 2,
      booking_status: 'new',
      created_at: '2026-11-10 10:00:00',
      ...fields,
    };
    const cols = Object.keys(row);
    await pool.query(
      `INSERT INTO operator_bookings (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    const partner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Оператор', 'operator', '{}', TRUE, TRUE, 'op-integrity') RETURNING id`,
    );
    const tour = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty)
       VALUES ($1, 'Горелый', 15000, 20, TRUE, TRUE, 'hiking', 'medium') RETURNING id::text AS id`,
      [partner.rows[0]!.id],
    );
    tourId = tour.rows[0]!.id;
    const gone = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, deleted_at)
       VALUES ($1, 'Снятый тур', 15000, 20, FALSE, FALSE, 'hiking', 'medium', NOW()) RETURNING id::text AS id`,
      [partner.rows[0]!.id],
    );
    goneTourId = gone.rows[0]!.id;
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  it('пустая база: все запросы выполняются, нарушений ноль, правила готовы к ограничению', async () => {
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.bookings).toMatchObject({ total: 0, participants_not_positive: 0, cancelled_then_active: 0 });
    expect(r.booking_repeats).toEqual({ groups: 0, rows: 0 });
    expect(r.leads).toMatchObject({ total: 0 });
    expect(Object.values(r.constraint_ready).every((v) => v === true)).toBe(true);
    // Что база уже держит — читается из самой базы: CHECK статуса брони (1291)
    // и «число людей больше нуля» (baseline) там есть.
    const guards = r.existing_guards.operator_bookings?.map((g) => g.name) ?? [];
    expect(guards).toContain('operator_bookings_booking_status_check');
    expect(guards).toContain('participants_valid');
    // Правила 1458 перепись видит в самой базе.
    expect(guards).toEqual(expect.arrayContaining([
      'operator_bookings_parts_not_negative', 'operator_bookings_parts_sum',
      'operator_bookings_end_not_before_start', 'trg_operator_bookings_cancelled_is_final',
    ]));
    expect(r.existing_guards.leads?.map((g) => g.name)).toContain('leads_group_size_positive');
  });

  it('каждое нарушение названо своим числом, а две группы на одну дату — не повтор', async () => {
    // Перепись считает и старые данные, записанные до правил 1458. Чтобы
    // положить такие строки, правила снимаются — только в базе этой сцены.
    await pool.query(`ALTER TABLE operator_bookings
      DROP CONSTRAINT operator_bookings_parts_sum,
      DROP CONSTRAINT operator_bookings_end_not_before_start`);
    await pool.query(`ALTER TABLE leads DROP CONSTRAINT leads_group_size_positive`);
    // Повтор: тот же человек (одна почта в разном регистре), тот же тур и дата, обе действующие.
    await booking({ tourist_email: 'anna@example.org', tourist_phone: '+7 914 000-00-01' });
    await booking({ tourist_email: 'Anna@Example.org ', tourist_phone: '+7 914 000-00-01', booking_status: 'confirmed' });
    // Другая группа на ту же дату — обычное дело, не повтор.
    await booking({ tourist_email: 'boris@example.org' });
    // Нарушения правил по одному.
    // Ноль людей база уже не примет (participants_valid) — счёт обязан остаться нулём.
    await expect(booking({ participants: 0, tourist_email: 'p0@example.org' })).rejects.toThrow(/participants_valid/);
    await booking({ participants: 3, adult_count: 2, child_count: 2, tourist_email: 'mix@example.org' });
    await booking({ booking_date: '2026-11-01', tourist_email: 'past@example.org' });
    await booking({ booking_date: '2029-01-01', tourist_email: 'far@example.org' });
    await booking({ booking_date: '2027-07-20', end_date: '2027-07-18', tourist_email: 'end@example.org' });
    await booking({ booking_status: 'confirmed', cancelled_at: '2026-11-12 10:00:00', tourist_email: 'back@example.org' });
    await booking({ booking_status: 'cancelled', tourist_email: 'notime@example.org' });
    // Правильно отменённая бронь (статус и время отмены) — не улика возврата в работу.
    await booking({ booking_status: 'cancelled', cancelled_at: '2026-11-12 10:00:00', tourist_email: 'proper@example.org' });
    await booking({ operator_tour_id: goneTourId, tourist_email: 'gone@example.org' });
    await booking({ pd_consent_at: '2026-11-10 10:00:00', tourist_email: 'ok@example.org', booking_date: '2027-08-01' });
    await pool.query(
      `INSERT INTO leads (name, phone, status, group_size, pd_consent_at) VALUES
         ('Турист', '+79140000002', 'new', 2, NOW()),
         ('Турист', '+79140000003', 'cancelled', 0, NULL)`,
    );

    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.bookings).toMatchObject({
      total: 12,
      participants_not_positive: 0,
      parts_mismatch: 1,
      date_before_creation: 1,
      date_beyond_two_years: 1,
      end_before_start: 1,
      cancelled_then_active: 1,
      cancelled_without_time: 1,
      without_consent: 11,
    });
    expect(r.booking_repeats).toEqual({ groups: 1, rows: 2 });
    // На 20.07 у тура несколько действующих броней разных людей — дата одна.
    expect(r.booking_shared_dates).toMatchObject({ dates: 1 });
    expect(r.booking_tour_gone).toEqual({ on_deleted_tour: 1, active_on_deleted_tour: 1 });
    expect(r.leads).toMatchObject({ total: 2, cancelled_by_client: 1, without_consent: 1, group_size_not_positive: 1 });
    expect(r.constraint_ready).toMatchObject({
      participants_positive: true,
      cancelled_stays_cancelled: false,
      no_repeat_same_person: false,
      lead_group_size_positive: false,
    });

    // В ответе — только числа и имена схемы: ни почт, ни телефонов.
    const text = JSON.stringify(r);
    expect(text).not.toContain('@example.org');
    expect(text).not.toContain('914');
  });
});
