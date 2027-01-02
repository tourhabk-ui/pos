/**
 * Кабинет туриста на настоящем PostgreSQL — поверх схемы прода.
 *
 * ── Почему этот файл существует ─────────────────────────────────────────
 *
 * Прогулка туристом 10.09 (issues #1769–#1773) нашла кабинет, в котором не
 * работало ничего, кроме заголовка: «Мои бронирования» падали на JOIN
 * bigint = uuid, рекомендации — на text[] против bigint-id и на колонке,
 * которой нет, статистика и профиль читали таблицы, которых не было ни в
 * одной миграции. Полный юнит-прогон был зелёным: моки отвечают
 * `{rowCount: 0}` на любой текст запроса. Форму SQL доказывает только
 * сервер (§4.0 «судить статикой запрещено») — и он здесь.
 *
 * Схема — не рукописный DDL, а тот же путь, что у деплоя: baseline прода
 * (`scripts/bootstrap-from-baseline.js`) плюс все миграции новее него
 * (`lib/database/migrate.ts`), собранные один раз в шаблон
 * (`tests/helpers/pg-schema.ts`). Значит запрос, проходящий здесь, проходит на
 * проде; расхождение с прод-схемой ловит `GET /api/cron/schema-drift`.
 *
 * Своя база `tourist_cabinet_test`: модули кабинета пишут через пул
 * приложения (`@/lib/db-pool`), который теряет параметры строки соединения,
 * поэтому изолироваться схемой нельзя — только именем базы (тот же приём, что
 * у alert-dedup.pg.test.ts).
 *
 * Запуск ТРЕБУЕТ базы: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db.
 * Без неё файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createTestDatabase, withDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[tourist-cabinet.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

// Вход в роут беседы (P2-02) — от имени туриста посева, в кабинет оператора
// (отмена брони с причиной, #2327) — от имени оператора. Остальное из
// middleware настоящее: подменяется только проверка JWT; права в команде
// оператора (operatorAccess) проверяются по настоящей базе.
const authAs = vi.hoisted(() => ({ userId: '', role: 'tourist' }));
vi.mock('@/lib/auth/middleware', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/middleware')>()),
  requireAuth: async () => ({ ...authAs }),
  requireOperator: async () => ({ ...authAs }),
  // Раздел «Свои туры» кабинета гида (28.10) — от имени гида: роль сверяется
  // как у настоящего requireRole, вход — тот же подменённый.
  requireRole: async (_req: unknown, roles: string[]) => (roles.includes(authAs.role)
    ? { ...authAs }
    : (await import('next/server')).NextResponse.json({ success: false }, { status: 403 })),
  // Стирание карточки CRM по обращению (#2327, круг 10) — от имени администратора.
  requireAdmin: async () => (authAs.role === 'admin'
    ? { ...authAs }
    : (await import('next/server')).NextResponse.json({ success: false }, { status: 403 })),
}));
// Роут отмены брони туристом проверяет вход сам (verifyAuth) — тот же человек.
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  verifyAuth: async () => ({ userId: authAs.userId, role: authAs.role, email: null, isAuthenticated: true }),
}));

// Письмо, push и Telegram туриста при смене статуса продавцом тура
// (lib/bookings/owner-status) — счётчиками: повтор того же статуса (29.10)
// доказывается числом отправок. Письмо никуда не уходит (SMTP в тестах нет),
// Telegram туриста не зовётся, push — настоящий (без ключей VAPID молчит).
const touristOut = vi.hoisted(() => ({
  mail: [] as Array<{ bookingId: string; subject: string }>,
  tgConfirmed: [] as string[],
  tgCancelled: [] as string[],
  push: [] as string[],
}));
vi.mock('@/lib/notifications/tourist-mail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/tourist-mail')>()),
  sendTouristMail: async (_scope: string, bookingId: string | number, mail: { subject: string }) => {
    touristOut.mail.push({ bookingId: String(bookingId), subject: mail.subject });
    return 'sent' as const;
  },
}));
vi.mock('@/lib/telegram/booking-notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/telegram/booking-notify')>()),
  notifyTouristBookingConfirmed: (_userId: string, b: { id: string }) => { touristOut.tgConfirmed.push(String(b.id)); },
  notifyTouristBookingCancelled: (_userId: string, b: { id: string }) => { touristOut.tgCancelled.push(String(b.id)); },
}));
vi.mock('@/lib/notifications/web-push', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/notifications/web-push')>();
  return {
    ...real,
    sendPushToUser: (...args: Parameters<typeof real.sendPushToUser>) => {
      touristOut.push.push(String(args[0]));
      return real.sendPushToUser(...args);
    },
  };
});

const TEST_DB = 'tourist_cabinet_test';

if (PG_URL) {
  process.env.DATABASE_URL = withDatabase(PG_URL, TEST_DB);
  process.env.DATABASE_SSL = 'false';
}

type Cabinet = typeof import('@/lib/tourist/cabinet');
type Recommend = typeof import('@/lib/search/tour-recommend');

withPg('кабинет туриста на настоящем PostgreSQL', () => {
  let cabinet: Cabinet;
  let recommend: Recommend;
  let pool: import('pg').Pool;
  let userId = '';
  let otherUserId = '';
  let profileId = '';
  let operatorId = '';
  let tourId = 0;
  let secondTourId = 0;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    // Посев: два туриста, оператор, два тура, брони, отзыв, поездка планера.
    const u = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-a@example.com', 'Турист А', 'x', 'tourist') RETURNING id`,
    );
    userId = u.rows[0].id;
    const u2 = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-b@example.com', 'Турист Б', 'x', 'tourist') RETURNING id`,
    );
    otherUserId = u2.rows[0].id;
    const pr = await pool.query<{ id: string }>(
      `INSERT INTO tourist_profiles (user_id, full_name) VALUES ($1, 'Турист А') RETURNING id`, [userId],
    );
    profileId = pr.rows[0].id;
    const op = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Оператор кабинета', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, 'cab-op') RETURNING id`,
    );
    operatorId = op.rows[0].id;
    const t1 = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, photos, duration_hours)
       VALUES ($1, 'Тур кабинета', 5000, 10, TRUE, TRUE, 'hiking', 'easy', ARRAY['/images/a.jpg'], 6) RETURNING id`, [operatorId],
    );
    tourId = Number(t1.rows[0].id);
    const t2 = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
       VALUES ($1, 'Второй тур', 7000, 10, TRUE, TRUE, 'hiking', 'medium', 8) RETURNING id`, [operatorId],
    );
    secondTourId = Number(t2.rows[0].id);

    // Бронь А на тур 1 (завершена, оплачена); бронь Б на тур 1 и тур 2 —
    // «похожие пользователи» для рекомендаций.
    await pool.query(
      `INSERT INTO operator_bookings (operator_tour_id, user_id, booking_date, participants, base_total_price, final_price, booking_status, payment_status, tourist_name)
       VALUES ($1, $2, CURRENT_DATE - 30, 2, 10000, 10000, 'completed', 'paid', 'Турист А'),
              ($1, $3, CURRENT_DATE - 20, 1, 5000, 5000, 'confirmed', 'paid', 'Турист Б'),
              ($4, $3, CURRENT_DATE + 10, 1, 7000, 7000, 'confirmed', 'pending', 'Турист Б')`,
      [tourId, userId, otherUserId, secondTourId],
    );
    await pool.query(
      `INSERT INTO operator_tour_reviews (tour_id, author_name, rating, comment, user_id) VALUES ($1, 'Турист А', 5, 'Отлично', $2)`,
      [tourId, userId],
    );
    await pool.query(
      `INSERT INTO user_trips (user_id, title, arrival_date, departure_date) VALUES ($1, 'Поездка планера', CURRENT_DATE + 5, CURRENT_DATE + 9)`,
      [userId],
    );

    cabinet = await import('@/lib/tourist/cabinet');
    recommend = await import('@/lib/search/tour-recommend');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    const { Pool } = await import('pg');
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    await bootstrap.query(`DROP DATABASE IF EXISTS ${TEST_DB}`).catch(() => undefined);
    await bootstrap.end().catch(() => undefined);
  });

  it('«Мои бронирования» возвращают бронь с туром, оператором и фото (#1770)', async () => {
    const list = await cabinet.listMyBookings(userId);
    expect(list).toHaveLength(1);
    expect(list[0].tour.name).toBe('Тур кабинета');
    expect(list[0].tour.images).toEqual(['/images/a.jpg']);
    expect(list[0].operator.name).toBe('Оператор кабинета');
    expect(list[0].totalPrice).toBe(10000);
    expect(list[0].status).toBe('completed');
  });

  it('сводка считается по настоящим таблицам, средняя оценка — из отзывов, а не 0 (#1771)', async () => {
    const s = await cabinet.touristTravelStats(userId, profileId);
    expect(s.completed_trips).toBe(1);
    expect(s.total_spent).toBe(10000);
    expect(s.total_reviews).toBe(1);
    expect(s.average_rating_given).toBe(5);
    expect(s.wishlist_count).toBe(0);
    const empty = await cabinet.touristTravelStats(otherUserId, null);
    expect(empty.average_rating_given).toBeNull();
  });

  it('таймлайн, категории, отзывы и ближайшие поездки не падают и отражают посев', async () => {
    expect(await cabinet.tripsTimeline(userId)).toHaveLength(1);
    expect((await cabinet.categoryStats(userId))[0]?.trip_type).toBe('hiking');
    expect((await cabinet.recentReviews(userId))[0]?.tour_name).toBe('Тур кабинета');
    const up = await cabinet.upcomingTrips(userId);
    expect(up).toHaveLength(1);
    expect(up[0].title).toBe('Поездка планера');
    expect(await cabinet.touristAchievements(userId)).toEqual([]);
  });

  it('избранное: миграция 949 даёт таблицу, INSERT … ON CONFLICT роута работает', async () => {
    const ins = await pool.query(
      `INSERT INTO tourist_wishlist (tourist_id, item_type, item_id, priority, notes, notify_on_discount, notify_on_availability)
       VALUES ($1, 'tour', $2, 'medium', NULL, FALSE, FALSE)
       ON CONFLICT (tourist_id, item_type, item_id) DO UPDATE SET priority = EXCLUDED.priority
       RETURNING id`, [profileId, String(tourId)],
    );
    expect(ins.rowCount).toBe(1);
    expect((await cabinet.touristTravelStats(userId, profileId)).wishlist_count).toBe(1);
    const prefs = await pool.query(
      `INSERT INTO tourist_notification_preferences (tourist_id) VALUES ($1) RETURNING push_recommendations, language`, [profileId],
    );
    expect(prefs.rows[0].language).toBe('ru');
  });

  it('«сообщить о выезде» (#5034): просьба → выезд открыт → одна отправка, повтор — ни одной', async () => {
    const n = await import('@/lib/wishlist/departure-notice');
    const { kamchatkaDate, shiftDate } = await import('@/lib/analytics/kamchatka-day');
    const today = kamchatkaDate(new Date());
    const trip = { from: shiftDate(today, 100), to: shiftDate(today, 110) };
    await pool.query(`UPDATE users SET max_user_id = 771100 WHERE id = $1`, [userId]);
    await pool.query(`INSERT INTO tourist_wishlist (tourist_id, item_type, item_id) VALUES ($1, 'tour', $2)
      ON CONFLICT (tourist_id, item_type, item_id) DO NOTHING`, [profileId, String(tourId)]);

    expect(await n.askDepartureNotice(userId, profileId, '999999999', trip)).toEqual({ ok: false, why: 'not_saved' });
    expect(await n.askDepartureNotice(userId, profileId, String(tourId), trip)).toEqual({ ok: true, channel: 'max' });
    // Те же дни другой поездкой не считаются, другие — считаются.
    const other = async (from: string, to: string) => (await pool.query(n.OTHER_TRIPS_SQL, [profileId, from, to])).rows[0].n;
    expect(await other(trip.from, trip.to)).toBe(0);
    expect(await other(today, trip.to)).toBe(1);

    const waiting = await pool.query(n.WAITING_SQL, [today]);
    expect(waiting.rows).toHaveLength(1);
    expect(waiting.rows[0]).toMatchObject({ person: profileId, tour_id: String(tourId), max_user_id: '771100', ...trip });
    const ids = [waiting.rows[0].id];
    // Взял один прогон — второму просьба не достаётся.
    expect((await pool.query(n.TAKE_SQL, [ids, today, trip.to])).rowCount).toBe(0);
    expect((await pool.query(n.TAKE_SQL, [ids, trip.from, trip.to])).rowCount).toBe(1);
    expect((await pool.query(n.TAKE_SQL, [ids, trip.from, trip.to])).rowCount).toBe(0);
    // Дни тем временем сменили — прежняя отправка новую просьбу не гасит.
    expect((await pool.query(n.DONE_SQL, [ids, today, trip.to])).rowCount).toBe(0);
    expect((await pool.query(n.DONE_SQL, [ids, trip.from, trip.to])).rowCount).toBe(1);
    expect((await pool.query(n.WAITING_SQL, [today])).rowCount).toBe(0);
    const { DELIVERY_SOURCES } = await import('@/lib/agents/agents-outreach-counters');
    expect((await pool.query(DELIVERY_SOURCES['wishlist-departures'].sql)).rows[0]).toMatchObject({ d7: 1, d30: 1 });

    // Прошедшая поездка снимается, будущая — нет; отмена убирает дни.
    await n.askDepartureNotice(userId, profileId, String(tourId), trip);
    expect((await pool.query(n.EXPIRE_SQL, [today])).rowCount).toBe(0);
    expect((await pool.query(n.EXPIRE_SQL, [shiftDate(today, 111)])).rowCount).toBe(1);
    expect(await n.cancelDepartureNotice(profileId, String(tourId))).toBe(true);
    expect((await pool.query(`SELECT notify_from FROM tourist_wishlist WHERE id = $1`, ids)).rows[0].notify_from).toBeNull();
    await pool.query(`UPDATE users SET max_user_id = NULL WHERE id = $1`, [userId]);
  });

  it('рекомендации выполняются: bigint-id против bigint[] (#1772)', async () => {
    // Турист А бронировал тур 1; Б бронировал тур 1 и тур 2 → «похожие» дают тур 2.
    const recs = await recommend.getRecommendations(userId, 6);
    expect(recs.some((r) => String(r.id) === String(secondTourId))).toBe(true);
    // Ни одна стратегия не должна вернуть уже забронированный тур.
    expect(recs.some((r) => String(r.id) === String(tourId))).toBe(false);
  });

  it('отзыв о МЕСТЕ записывается: триггеры рейтинга из baseline сняты (обход 26.09)', async () => {
    // Прогулка туристом 26.09: POST /api/places/<id>/reviews отвечал 500
    // `record "new" has no field "operator_id"`. Падал не INSERT, а триггер
    // `update_partner_rating_trigger` из baseline: функция читает
    // NEW.operator_id, которой у `reviews` нет. Значит отзыв о месте не
    // сохранялся НИ РАЗУ, а пустой блок отзывов читался как «никто не
    // оценил» (§4.0). Миграция 1037 снимает оба легаси-триггера.
    //
    // Сторож стоит здесь, а не в юнитах, намеренно: поля записи PL/pgSQL
    // проверяет на исполнении, статикой этого не видно — судит сервер.
    const ark = '0f2d5c7a-1b44-4e9c-9a31-8c6e5d2f7b10';
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, is_visible)
       VALUES ('place-review-probe', 'Место для отзыва', 53.1, 158.2, $1, 'volcano', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [ark],
    );
    const ins = await pool.query(
      `INSERT INTO reviews (place_id, rating, comment, author_name, is_verified)
       VALUES ($1, 5, 'Тропа читается, на кромке сильный ветер.', 'Турист', FALSE)
       RETURNING id`,
      [ark],
    );
    expect(ins.rowCount).toBe(1);

    const left = await pool.query<{ tgname: string }>(
      `SELECT t.tgname FROM pg_trigger t
        JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgrelid = 'reviews'::regclass
         AND NOT t.tgisinternal
         AND p.proname IN ('update_partner_rating', 'update_tour_rating')`,
    );
    expect(left.rows.map((r) => r.tgname)).toEqual([]);
  });

  it('миграция 1100 узнаёт шаблон 070 и не трогает то, чего не доказала', async () => {
    // Обход 26.09: опасности, лимит и сложность у мест выведены миграцией 070
    // из location_type, а карточка печатала их как факты. Прятать можно только
    // ДОКАЗАННУЮ выдумку, поэтому 1033 сверяет отпечаток по пяти полям сразу.
    //
    // Тест исполняет СОБСТВЕННЫЙ запрос миграции, а не его пересказ: правило,
    // написанное дважды, — это два правила, и они расходятся (§12).
    const sql = readFileSync(
      join(process.cwd(), 'migrations/1100_safety_profile_source.sql'),
      'utf-8',
    );
    const start = sql.indexOf('WITH k AS (');
    const end = sql.indexOf('AND lsp.profile_source IS NULL;', start);
    expect(start, 'в миграции 1100 не найден запрос разметки').toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const classify = sql.slice(start, end + 'AND lsp.profile_source IS NULL;'.length);

    const templ = 'a1a1a1a1-0000-4000-8000-000000000001';
    const hand = 'a1a1a1a1-0000-4000-8000-000000000002';
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, is_visible)
       VALUES ('place-template-probe', 'Вулкан шаблонный', 53.2, 158.3, $1, 'volcano', TRUE),
              ('place-hand-probe',     'Озеро с записью',  53.3, 158.4, $2, 'lake',    TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [templ, hand],
    );
    // Ровно то, что писал шаблон 070 для вулкана.
    await pool.query(
      `INSERT INTO location_safety_profile
         (agent_route_id, capacity_per_day, optimal_group_size, difficulty_level, terrain_type, hazard_types)
       VALUES ($1, 30, 6, 4, 'mountain', ARRAY['avalanche','rockfall','thermal','altitude']::TEXT[])`,
      [templ],
    );
    // Тронуто человеком: одно поле отличается от шаблона для типа lake.
    await pool.query(
      `INSERT INTO location_safety_profile
         (agent_route_id, capacity_per_day, optimal_group_size, difficulty_level, terrain_type, hazard_types)
       VALUES ($1, 12, 8, 2, 'forest', ARRAY['bears']::TEXT[])`,
      [hand],
    );
    await pool.query(
      `UPDATE location_safety_profile SET profile_source = NULL WHERE agent_route_id IN ($1, $2)`,
      [templ, hand],
    );

    await pool.query(classify);

    const got = await pool.query<{ agent_route_id: string; profile_source: string | null }>(
      `SELECT agent_route_id::text AS agent_route_id, profile_source
         FROM location_safety_profile WHERE agent_route_id IN ($1, $2)`,
      [templ, hand],
    );
    const bySource = new Map(got.rows.map((r) => [r.agent_route_id, r.profile_source]));
    expect(bySource.get(templ)).toBe('type_template');
    expect(bySource.get(hand)).toBe('unknown');
  });

  it('«Написать оператору» с карточки тура открывает беседу: id тура не пишется в ссылку на tours (P2-02)', async () => {
    // Аудит 15.10, P2-02. На проде conversations.tour_id — uuid с внешним
    // ключом на запрещённую `tours` (baseline; 714 через IF NOT EXISTS её не
    // тронула), а кнопка шлёт operator_tours.id (bigint). Прежний INSERT
    // писал его туда и падал 22P02 «invalid input syntax for type uuid» —
    // беседа с карточки тура не открывалась ни разу. Мок пула ответил бы на
    // любую форму; тип колонки знает только сервер.
    const opUser = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-chat-op@example.com', 'Оператор чата', 'x', 'operator') RETURNING id`,
    );
    const chatPartner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Оператор чата', 'operator', '{"phone":"+70000000001"}', TRUE, TRUE, 'cab-chat-op', $1) RETURNING id`,
      [opUser.rows[0].id],
    );
    authAs.userId = userId;
    authAs.role = 'tourist';

    const { POST } = await import('@/app/api/chat/conversations/route');
    const res = await POST(
      new Request('http://localhost/api/chat/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Ровно тело components/marketplace/MessageOperatorButton.tsx.
        body: JSON.stringify({ operatorPartnerId: chatPartner.rows[0].id, tourId, subject: 'Тур кабинета' }),
      }) as unknown as NextRequest,
    );
    const json = (await res.json()) as { data?: { conversationId: string; created: boolean }; details?: string };
    expect(res.status, json.details ?? '').toBe(201);

    const conv = await pool.query<{ subject: string | null; tour_id: string | null; booking_id: string | null }>(
      `SELECT subject, tour_id::text AS tour_id, booking_id::text AS booking_id FROM conversations WHERE id = $1`,
      [json.data?.conversationId],
    );
    expect(conv.rows).toEqual([{ subject: 'Тур кабинета', tour_id: null, booking_id: null }]);
    const members = await pool.query<{ user_id: string }>(
      `SELECT user_id::text AS user_id FROM conversation_participants WHERE conversation_id = $1 ORDER BY role`,
      [json.data?.conversationId],
    );
    expect(members.rows.map((r) => r.user_id).sort()).toEqual([opUser.rows[0].id, userId].sort());
  });

  it('каталог инструментов: запрос категорий выполняется (#1773)', async () => {
    const r = await pool.query(
      `SELECT category, count(*)::text AS cnt FROM external_tools WHERE verified = TRUE GROUP BY category ORDER BY count(*) DESC`,
    );
    expect(Array.isArray(r.rows)).toBe(true);
  });

  // ── Удаление аккаунта и отзыв согласия (152-ФЗ, аудит кабинета 20.10) ──
  // Своя пара туристов: стирание необратимо, общий посев не трогаем.
  // telegram_id уникален в users: 46 случайных из 99 999 совпадали примерно
  // в одном прогоне из сотни (CI PR 3188, 23505 на 987078). Счётчик от
  // случайного начала даёт разные номера внутри прогона, диапазон прежний.
  const TG_BASE = 900000 + Math.floor(Math.random() * 90000);
  let tgSeq = 0;
  async function freshTourist(tag: string): Promise<string> {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role, phone, telegram_id)
       VALUES ($1, 'Стираемый ' || $2, 'x', 'tourist', '+79990000000', $3) RETURNING id`,
      [`erase-${tag}@example.com`, tag, TG_BASE + ++tgSeq],
    );
    return r.rows[0].id;
  }
  async function callDelete(uid: string, body: Record<string, unknown>) {
    authAs.userId = uid;
    const { NextRequest } = await import('next/server');
    const { POST } = await import('@/app/api/user/delete/route');
    const res = await POST(new NextRequest('http://localhost/api/user/delete', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }) as unknown as NextRequest);
    authAs.userId = userId;
    return {
      status: res.status,
      json: await res.json() as {
        success: boolean; error?: string; blockers?: string[]; message?: string;
        kept?: Array<{ category: string; why: string; count: number }>;
        unchecked?: Array<{ category: string; why: string }>;
        crm?: { cards: number; partners: number };
      },
    };
  }

  it('удаление: без слова-подтверждения — 422, ничего не стёрто', async () => {
    const uid = await freshTourist('nophrase');
    const r = await callDelete(uid, { confirm: true, phrase: 'да' });
    expect(r.status).toBe(422);
    const u = await pool.query(`SELECT email FROM users WHERE id = $1`, [uid]);
    expect(u.rows[0].email).toBe('erase-nophrase@example.com');
  });

  it('удаление: предстоящая заявка блокирует (409), прошедшая — обезличивается', async () => {
    const uid = await freshTourist('booked');
    const b = await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, tourist_email, booking_status)
       VALUES ($1, CURRENT_DATE + 10, 2, $2, 'Иван', '+79991112233', 'ivan@example.com', 'confirmed') RETURNING id`,
      [tourId, uid],
    );
    const blocked = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(blocked.status).toBe(409);
    expect(blocked.json.blockers).toEqual(['upcoming_booking']);

    await pool.query(`UPDATE operator_bookings SET booking_date = CURRENT_DATE - 30, booking_status = 'completed' WHERE id = $1`, [b.rows[0].id]);
    await pool.query(`INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, 'erase-token', NOW() + interval '1 day')`, [uid]);
    await pool.query(`INSERT INTO tourist_profiles (user_id, full_name, emergency_contact_name, emergency_contact_phone) VALUES ($1, 'Иван', 'Мама', '+79990001122')`, [uid]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'удалить', mode: 'revoke_consent' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const bk = await pool.query(`SELECT tourist_name, tourist_phone, tourist_email, booking_status, user_id::text AS uid FROM operator_bookings WHERE id = $1`, [b.rows[0].id]);
    expect(bk.rows[0]).toEqual({ tourist_name: 'Удалённый пользователь', tourist_phone: null, tourist_email: null, booking_status: 'completed', uid });
    const u = await pool.query(`SELECT email, name, phone, telegram_id, is_active, pd_consent_given, metadata->>'erase_reason' AS why FROM users WHERE id = $1`, [uid]);
    expect(u.rows[0]).toEqual({
      email: `deleted-${uid}@deleted.invalid`, name: 'Удалённый пользователь', phone: null, telegram_id: null,
      is_active: false, pd_consent_given: false, why: 'consent_revoked',
    });
    expect((await pool.query(`SELECT 1 FROM user_sessions WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM tourist_profiles WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
  });

  it('удаление: незакрытая регистрация маршрута блокирует (409)', async () => {
    const uid = await freshTourist('route');
    await pool.query(
      `INSERT INTO route_registrations (user_id, route_name, start_date, end_date, group_size, leader_name, leader_phone, emergency_contact_name, emergency_contact_phone)
       VALUES ($1, 'Авачинский', CURRENT_DATE, CURRENT_DATE + 1, 1, 'Иван', '+7999', 'Мама', '+7998')`, [uid],
    );
    const r = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r.status).toBe(409);
    expect(r.json.blockers).toEqual(['active_route_registration']);
  });

  it('удаление: документы, участники группы, заказ мест, заявка в операторы и медицинское в отказе стираются (#2327)', async () => {
    // Хвост #2612: эти строки пережили удаление, хотя ответ говорил «стёрты».
    // Документы ссылаются на анкету без внешнего ключа (903) и после DELETE
    // анкеты оставались ничьими; спутники и медицинское — в строках брони.
    // Запроса мест здесь нет: бронь из него заводится без user_id
    // (lib/seat-requests/service.ts), и по человеку его не найти — это
    // запись tour_seat_requests в ERASE_KEEP, а не шаг стирания.
    const uid = await freshTourist('tail');
    const prof = await pool.query<{ id: string }>(
      `INSERT INTO tourist_profiles (user_id, full_name) VALUES ($1, 'Иван') RETURNING id`, [uid],
    );
    await pool.query(
      `INSERT INTO tourist_documents (tourist_id, document_type, document_number, file_url)
       VALUES ($1, 'passport', '4510 123456', 'https://example.com/doc.jpg')`, [prof.rows[0].id],
    );
    await pool.query(
      `INSERT INTO tourist_wishlist (tourist_id, item_type, item_id, notes) VALUES ($1, 'tour', '1', 'с женой в июле')`,
      [prof.rows[0].id],
    );
    // Чужой документ и чужой спутник — контроль: стирается только своё.
    const foreignDoc = await pool.query<{ id: string }>(
      `INSERT INTO tourist_documents (tourist_id, document_type, document_number)
       VALUES ($1, 'passport', '4510 999999') RETURNING id`, [profileId],
    );
    const b = await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status,
         notes, special_requests, pd_consent_ip)
       VALUES ($1, CURRENT_DATE - 20, 2, $2, 'Иван', '+79991112233', 'completed',
         'Telegram: @ivan_k, просил трансфер', 'диабет, нужна остановка', '203.0.113.7') RETURNING id`,
      [tourId, uid],
    );
    const bookingId = b.rows[0].id;
    const member = await pool.query<{ id: number }>(
      `INSERT INTO booking_group_members (booking_id, full_name, phone,
         emergency_contact_name, emergency_contact_phone, dietary_restrictions, medical_notes, medical_encrypted,
         consent_given_at, mchs_reference)
       VALUES ($1, 'Пётр Спутник', '+79990002233',
         'Жена Петра', '+79990003344', 'без глютена', 'астма', '\\x02'::bytea, NOW(), 'МЧС-77') RETURNING id`,
      [bookingId],
    );
    const otherBooking = await pool.query<{ id: string }>(
      `SELECT id FROM operator_bookings WHERE user_id = $1 ORDER BY id LIMIT 1`, [otherUserId],
    );
    const foreignMember = await pool.query<{ id: number }>(
      `INSERT INTO booking_group_members (booking_id, full_name, phone) VALUES ($1, 'Чужой Спутник', '+79995556677') RETURNING id`,
      [otherBooking.rows[0].id],
    );
    await pool.query(
      `INSERT INTO booking_waivers (booking_id, user_id, signer_name, risks_acknowledged, fit_to_participate,
         medical_conditions, allergies, emergency_contact_name, emergency_contact_phone)
       VALUES ($1, $2, 'Иван', TRUE, TRUE, 'диабет', 'пенициллин', 'Мама', '+79990001122')`,
      [bookingId, uid],
    );
    const vehicle = await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка', 20) RETURNING id`,
      [operatorId],
    );
    const trip = await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE - 20, 'Петропавловск', 'Мутновский', 20, 'completed') RETURNING id`,
      [vehicle.rows[0].id],
    );
    const seat = await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status, contact_phone, comment)
       VALUES ($1, $2, 2, 'confirmed', '+79991112233', 'возьмём рюкзаки') RETURNING id`,
      [trip.rows[0].id, uid],
    );
    const app = await pool.query<{ id: string }>(
      `INSERT INTO operator_applications (partner_id, user_id, company_name, contact_phone, contact_email, inn)
       VALUES ($1, $2, 'ИП Иванов', '+79991112233', 'ivan-op@example.com', '410100000000') RETURNING id`,
      [operatorId, uid],
    );
    // Заметки о нём как о клиенте: карточка оператора (с ником в Telegram)
    // удаляется; карточка CRM с его аккаунтом, без чужих записей и без
    // записей партнёра — его и стирается (с записями партнёра — нет,
    // тест (а'') круга 10).
    await pool.query(
      `INSERT INTO operator_client_notes (operator_id, user_id, tags, telegram) VALUES ($1, $2, ARRAY['vip'], '@ivan_k')`,
      [operatorId, uid],
    );
    const crm = await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, user_id, display_name, phone, origin, pd_consent_at, pd_consent_ip)
       VALUES ($1, $2, 'Иван', '+79991112233', 'operator_booking', NOW(), '203.0.113.7') RETURNING id`,
      [operatorId, uid],
    );
    await pool.query(
      `INSERT INTO user_ai_memory (user_id, travel_style, ai_notes) VALUES ($1, 'активный', 'боится высоты')`, [uid],
    );
    // Он же менеджер в команде оператора с привязанными чатами.
    const member2 = await pool.query<{ id: string }>(
      `INSERT INTO operator_members (partner_id, user_id, status, accepted_at, max_chat_id, telegram_chat_id, channel_bound_at)
       VALUES ($1, $2, 'active', NOW(), 5551001, 5551002, NOW()) RETURNING id`,
      [operatorId, uid],
    );

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    expect((await pool.query(`SELECT 1 FROM tourist_documents WHERE tourist_id = $1`, [prof.rows[0].id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM tourist_wishlist WHERE tourist_id = $1`, [prof.rows[0].id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT document_number FROM tourist_documents WHERE id = $1`, [foreignDoc.rows[0].id])).rows)
      .toEqual([{ document_number: '4510 999999' }]);

    expect((await pool.query(
      `SELECT notes, special_requests, pd_consent_ip, booking_status FROM operator_bookings WHERE id = $1`, [bookingId],
    )).rows).toEqual([{ notes: null, special_requests: null, pd_consent_ip: null, booking_status: 'completed' }]);
    const m = await pool.query(
      `SELECT full_name, phone, emergency_contact_name, emergency_contact_phone,
              dietary_restrictions, medical_notes, medical_encrypted, consent_given_at IS NOT NULL AS consent_kept, mchs_reference
         FROM booking_group_members WHERE id = $1`, [member.rows[0].id],
    );
    expect(m.rows[0]).toEqual({
      full_name: 'Удалённый пользователь', phone: null,
      emergency_contact_name: null, emergency_contact_phone: null, dietary_restrictions: null,
      medical_notes: null, medical_encrypted: null, consent_kept: true, mchs_reference: 'МЧС-77',
    });
    expect((await pool.query(`SELECT full_name, phone FROM booking_group_members WHERE id = $1`, [foreignMember.rows[0].id])).rows)
      .toEqual([{ full_name: 'Чужой Спутник', phone: '+79995556677' }]);

    expect((await pool.query(
      `SELECT signer_name, medical_conditions, allergies, emergency_contact_phone FROM booking_waivers WHERE booking_id = $1`, [bookingId],
    )).rows).toEqual([{ signer_name: 'Удалённый пользователь', medical_conditions: null, allergies: null, emergency_contact_phone: '' }]);
    expect((await pool.query(
      `SELECT contact_phone, comment, seats, status FROM transfer_seat_bookings WHERE id = $1`, [seat.rows[0].id],
    )).rows).toEqual([{ contact_phone: null, comment: null, seats: 2, status: 'confirmed' }]);
    expect((await pool.query(
      `SELECT contact_phone, contact_email, company_name FROM operator_applications WHERE id = $1`, [app.rows[0].id],
    )).rows).toEqual([{ contact_phone: null, contact_email: null, company_name: 'ИП Иванов' }]);
    expect((await pool.query(`SELECT 1 FROM operator_client_notes WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(
      `SELECT display_name, phone, notes, pd_consent_ip, pd_consent_at IS NOT NULL AS consent_kept FROM crm_contacts WHERE id = $1`,
      [crm.rows[0].id],
    )).rows).toEqual([{ display_name: 'Удалённый пользователь', phone: null, notes: null, pd_consent_ip: null, consent_kept: true }]);
    expect((await pool.query(`SELECT 1 FROM user_ai_memory WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(
      `SELECT status, revoked_at IS NOT NULL AS revoked, max_chat_id, telegram_chat_id, channel_bound_at FROM operator_members WHERE id = $1`,
      [member2.rows[0].id],
    )).rows).toEqual([{ status: 'revoked', revoked: true, max_chat_id: null, telegram_chat_id: null, channel_bound_at: null }]);
  });

  it('удаление: переписка с Кузьмичом в Telegram и MAX стирается по id в мессенджере, чужая — нет (#2327)', async () => {
    // Ключ к переписке — id в мессенджере, и живёт он только в users: шаг
    // tg_conversations обязан пройти ДО обнуления users.telegram_id и
    // max_user_id. Telegram: chat_id лички = id человека, user_id — тоже он;
    // MAX: chat_id диалога в users не записан, ищется по user_id.
    const uid = await freshTourist('chat');
    const { rows: [u] } = await pool.query<{ tg: string }>(
      `UPDATE users SET max_user_id = $2, telegram_chat_id = telegram_id WHERE id = $1 RETURNING telegram_id::text AS tg`,
      [uid, 770000 + Math.floor(Math.random() * 9999)],
    );
    const tg = Number(u.tg);
    const maxUser = (await pool.query<{ m: string }>(`SELECT max_user_id::text AS m FROM users WHERE id = $1`, [uid])).rows[0].m;
    const maxChat = 880000 + Math.floor(Math.random() * 9999);
    await pool.query(
      `INSERT INTO tg_conversations (chat_id, mode, role, content, user_id, user_name, platform) VALUES
         ($1, 'tourist', 'user', 'Как добраться до Мутновского?', $1, 'Иван', 'telegram'),
         ($1, 'tourist', 'assistant', 'Через Вилючинск, на вахтовке', $1, NULL, 'telegram'),
         ($2, 'max', 'user', 'Я на перевале, связь плохая', $3, 'Иван', 'max'),
         ($2, 'max', 'assistant', 'Понял, держитесь тропы', $3, NULL, 'max')`,
      [tg, maxChat, maxUser],
    );
    // Контроль: чужой чат Telegram и чужой человек MAX с тем же числом id,
    // что у нашего в Telegram — пространства чисел у мессенджеров разные.
    await pool.query(
      `INSERT INTO tg_conversations (chat_id, mode, role, content, user_id, platform) VALUES
         ($1, 'tourist', 'user', 'чужой вопрос', $1, 'telegram'),
         ($2, 'max', 'user', 'чужой в MAX', $3, 'max')`,
      [tg + 1, maxChat + 1, tg],
    );
    await pool.query(
      `INSERT INTO max_login_sessions (nonce, status, max_user_id, max_name, max_username, expires_at)
       VALUES ($1, 'authenticated', $2, 'Иван', 'ivan_max', NOW() + interval '1 hour')`,
      [`erase-${uid}`, maxUser],
    );
    // Память Кузьмича о его чатах (#3433 п. 5): заметки «со слов туриста».
    // Его Telegram, его диалог MAX и группа, где он упоминал бота (ревью
    // #3454), — стираются; чужой чат и группа, где он не писал, — нет.
    const group = -(1_000_000_000_000 + Math.floor(Math.random() * 999_999));
    await pool.query(
      `INSERT INTO tg_conversations (chat_id, mode, role, content, user_id, user_name, platform) VALUES
         ($1, 'tourist', 'user', 'едем 12 июля, нас четверо', $2, 'Иван', 'telegram'),
         ($3, 'tourist', 'user', 'другая группа', $4, 'Пётр', 'telegram')`,
      [group, tg, group - 1, tg + 1],
    );
    const { botMemKey } = await import('@/lib/kuzmich/core');
    const memKeys = [botMemKey(tg, 'tg'), botMemKey(maxChat, 'max'), botMemKey(group, 'tg'), botMemKey(tg + 1, 'tg'), botMemKey(group - 1, 'tg')];
    for (const key of memKeys) {
      const { rows: [mem] } = await pool.query<{ id: string }>(
        `INSERT INTO agent_memory (agent_id, memory_type, key, value, memory_tier, tags)
         VALUES ('kuzmich', 'user_pref', $1, '{"ai_notes":"едем 12 июля, группа 4"}'::jsonb, 1, ARRAY['bot_memory'])
         RETURNING id::text AS id`,
        [key],
      );
      await pool.query(
        `INSERT INTO agent_memory_edits (memory_id, agent_id, old_value, new_value, edited_by)
         VALUES ($1, 'kuzmich', '{}'::jsonb, '{"ai_notes":"едем 12 июля"}'::jsonb, 'kuzmich')`,
        [mem.id],
      );
    }

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const left = await pool.query<{ content: string }>(
      `SELECT content FROM tg_conversations WHERE chat_id IN ($1, $2, $3, $4) ORDER BY content`,
      [tg, maxChat, tg + 1, maxChat + 1],
    );
    expect(left.rows.map((r) => r.content)).toEqual(['чужой в MAX', 'чужой вопрос']);
    expect((await pool.query(
      `SELECT key FROM agent_memory WHERE agent_id = 'kuzmich' AND key = ANY($1)`, [memKeys],
    )).rows.map((r) => r.key).sort()).toEqual([memKeys[3], memKeys[4]].sort());
    expect((await pool.query(
      `SELECT COUNT(*)::int AS n FROM agent_memory_edits e JOIN agent_memory m ON m.id = e.memory_id WHERE m.key = ANY($1)`, [memKeys],
    )).rows[0].n).toBe(2);
    expect((await pool.query(`SELECT 1 FROM max_login_sessions WHERE nonce = $1`, [`erase-${uid}`])).rows).toHaveLength(0);
    expect((await pool.query(
      `SELECT telegram_id, telegram_chat_id, max_user_id FROM users WHERE id = $1`, [uid],
    )).rows).toEqual([{ telegram_id: null, telegram_chat_id: null, max_user_id: null }]);
  });

  it('память Кузьмича о чате: старше 180 дней в ответ не идёт и удаляется, свежая — на месте (#3433 п. 5)', async () => {
    // Слово владельца 16.11 «180 дней»: заметки с датами прошлогодней поездки
    // читались в каждом ответе. Срок — по updated_at.
    const { botMemKey, loadBotMemory, pruneStaleBotMemory, BOT_MEMORY_DAYS } = await import('@/lib/kuzmich/core');
    expect(BOT_MEMORY_DAYS).toBe(180);
    const fresh = 990000 + Math.floor(Math.random() * 9999);
    const stale = fresh + 1;
    for (const [chat, days] of [[fresh, 179], [stale, 181]] as const) {
      await pool.query(
        `INSERT INTO agent_memory (agent_id, memory_type, key, value, memory_tier, tags, updated_at)
         VALUES ('kuzmich', 'user_pref', $1, $2::jsonb, 1, ARRAY['bot_memory'], NOW() - make_interval(days => $3))`,
        [botMemKey(chat, 'tg'), JSON.stringify({ activities: [], locations: [], travel_style: null, budget_level: null, ai_notes: `чат ${chat}`, messages_count: 3 }), days],
      );
    }
    expect((await loadBotMemory(fresh, 'tg'))?.ai_notes).toBe(`чат ${fresh}`);
    expect(await loadBotMemory(stale, 'tg')).toBeNull();

    expect(await pruneStaleBotMemory()).toBeGreaterThanOrEqual(1);
    const keys = (await pool.query<{ key: string }>(
      `SELECT key FROM agent_memory WHERE key = ANY($1)`, [[botMemKey(fresh, 'tg'), botMemKey(stale, 'tg')]],
    )).rows.map((r) => r.key);
    expect(keys).toEqual([botMemKey(fresh, 'tg')]);
  });

  it('удаление: веб-чат и Telegram в chat_sessions, спутники и точка регистрации, текст обращений и SOS стираются; чужое — нет (#2327, третий круг)', async () => {
    // Ревью второго круга: после «стёрты» на настоящей базе оставались
    // переписка с Кузьмичом в chat_sessions (с телефоном и диагнозом) и
    // спутники в route_registrations.group_members (имя и телефон ребёнка).
    // Признак ПД по имени их не видел — теперь их видит вторая перепись, а
    // этот тест держит само стирание.
    const uid = await freshTourist('chat2');
    const tg = Number((await pool.query<{ tg: string }>(`SELECT telegram_id::text AS tg FROM users WHERE id = $1`, [uid])).rows[0].tg);
    const web = await pool.query<{ id: string }>(
      `INSERT INTO chat_sessions (session_id, user_id, messages, interests_encrypted)
       VALUES ($1, $2, '[{"role":"user","content":"мой телефон +79991112233, у меня диабет"}]', 'enc:вулканы') RETURNING id`,
      [`web-${uid}`, uid],
    );
    await pool.query(
      `INSERT INTO chat_messages (session_id, role, content) VALUES ($1, 'user', 'у меня диабет, нужен лёгкий маршрут')`,
      [web.rows[0].id],
    );
    await pool.query(
      `INSERT INTO chat_sessions (session_id, messages) VALUES ($1, '[{"role":"user","content":"я Иван, +79991112233"}]')`,
      [`tg_${tg}`],
    );
    // Контроль: чужой Telegram и разговор без входа — не его по ключу.
    await pool.query(
      `INSERT INTO chat_sessions (session_id, messages) VALUES ($1, '[{"role":"user","content":"чужой"}]'), ($2, '[{"role":"user","content":"без входа"}]')`,
      [`tg_${tg + 1}`, `anon-${uid}`],
    );

    // Прошедший и закрытый контроль: он отметил возвращение. Открытый
    // (completed_at пуст) держит удаление — тест «открытый контроль маршрута».
    const reg = await pool.query<{ id: string }>(
      `INSERT INTO route_registrations (user_id, route_name, route_description, start_date, end_date, group_size, group_members,
         leader_name, leader_phone, emergency_contact_name, emergency_contact_phone, checkin_confirmed_at,
         last_position_lat, last_position_lng, last_position_at, last_position_source, completed_at, closed_reason)
       VALUES ($1, 'Авачинский', 'иду с дочкой Машей, ей 9', CURRENT_DATE - 10, CURRENT_DATE - 9, 2,
         '[{"name":"Маша","phone":"+79990004455","birth_year":2016}]',
         'Иван', '+79991112233', 'Мама', '+79990001122', NOW() - interval '9 days',
         53.255, 158.830, NOW() - interval '9 days', 'phone', NOW() - interval '9 days', 'returned') RETURNING id`,
      [uid],
    );
    const note = await pool.query<{ id: string }>(
      `INSERT INTO notifications (user_id, type, title, message) VALUES ($1, 'booking', 'Бронь', 'Иван, ваша бронь подтверждена') RETURNING id`,
      [uid],
    );
    await pool.query(`INSERT INTO notification_log (notification_id, channel, metadata) VALUES ($1, 'in_app', '{"to":"ivan"}')`, [note.rows[0].id]);
    await pool.query(`INSERT INTO notification_preferences (user_id, prefs) VALUES ($1, '{"email":false}')`, [uid]);
    await pool.query(`INSERT INTO user_trips (user_id, party) VALUES ($1, '{"adults":1,"kids":[{"name":"Маша","age":9}]}')`, [uid]);
    const ticket = await pool.query<{ id: string }>(
      `INSERT INTO support_tickets (user_id, subject, messages, resolution)
       VALUES ($1, 'Не пришло письмо Ивану', '[{"from":"user","text":"мой телефон +79991112233"}]', 'выслали Ивану повторно') RETURNING id`,
      [uid],
    );
    const sos = await pool.query<{ id: string }>(
      `INSERT INTO sos_events (user_id, lat, lng, status, tourist_name, tourist_phone, message)
       VALUES ($1, 53.3, 158.7, 'resolved', 'Иван', '+79991112233', 'сломал ногу, я диабетик') RETURNING id`,
      [uid],
    );
    const conv = await pool.query<{ id: string }>(`INSERT INTO conversations (created_by) VALUES ($1) RETURNING id`, [uid]);
    const cmsg = await pool.query<{ id: string }>(
      `INSERT INTO conversation_messages (conversation_id, sender_id, content) VALUES ($1, $2, 'мой телефон +79991112233') RETURNING id`,
      [conv.rows[0].id, uid],
    );
    const contact = await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, user_id, display_name, origin) VALUES ($1, $2, 'Иван', 'operator_booking') RETURNING id`,
      [operatorId, uid],
    );
    // Заголовок касания и задачи партнёр пишет руками («Напишите, что
    // произошло»). Карточка с ними — не доказанно его (круг 10): о ком
    // «Звонил Иван, у мамы диабет», по строке не различить, и удаление
    // аккаунта их не трогает, а ответ это называет. Стирает их по обращению
    // администратор (eraseCrmContactOnRequest): заголовок, который пишет
    // человек, становится подписью рода, заголовки кода — остаются.
    const ev = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title, payload)
       VALUES ($1, $2, 'call', 'partner_user', 'Звонил Иван, у мамы диабет, просил трансфер',
               '{"details":"просил трансфер для мамы","channel":"phone"}') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    const evByKuzmich = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title)
       VALUES ($1, $2, 'note', 'kuzmich', 'Иван боится высоты, едет с женой') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    const evMeeting = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title)
       VALUES ($1, $2, 'meeting', 'mcp', 'Встретились с Иваном у гостиницы «Петропавловск»') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    const evTaskDone = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title)
       VALUES ($1, $2, 'task_done', 'partner_user', 'Перезвонить Ивану про диабет') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    const evStatus = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title, payload)
       VALUES ($1, $2, 'status_change', 'system', 'Бронь тура: ждёт ответа → подтверждена', '{"from":"new","to":"confirmed"}') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    const task = await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, contact_id, title, details, due_at)
       VALUES ($1, $2, 'Перезвонить Ивану про диабет мамы', 'спросить про диабет', NOW() + interval '1 day') RETURNING id`,
      [operatorId, contact.rows[0].id],
    );
    // Контроль: касание и задача по ЧУЖОМУ клиенту того же партнёра не трогаются.
    const foreignContact = await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, user_id, display_name, origin) VALUES ($1, $2, 'Турист Б', 'operator_booking') RETURNING id`,
      [operatorId, otherUserId],
    );
    const foreignEv = await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title)
       VALUES ($1, $2, 'call', 'partner_user', 'Звонил Пётр, просил скидку') RETURNING id`,
      [operatorId, foreignContact.rows[0].id],
    );
    const foreignTask = await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, contact_id, title, due_at)
       VALUES ($1, $2, 'Написать Петру', NOW() + interval '1 day') RETURNING id`,
      [operatorId, foreignContact.rows[0].id],
    );
    const fb = await pool.query<{ id: string }>(
      `INSERT INTO ai_actions_log (action_type, metadata)
       VALUES ('agent_feedback', jsonb_build_object('rating', -1, 'comment', 'не понял про мою дочь', 'author_user_id', $1::text))
       RETURNING id`,
      [uid],
    );
    const psr = await pool.query<{ id: string }>(
      `INSERT INTO place_safety_reports (place_id, user_id, is_ok, note, reporter_lat, reporter_lng)
       VALUES ('p-erase-geo', $1, FALSE, 'мост смыло', 53.11, 158.42) RETURNING id`,
      [uid],
    );
    const bk = await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, booking_status, metadata)
       VALUES ($1, CURRENT_DATE - 15, 1, $2, 'Иван', 'completed', jsonb_build_object('tg_chat_id', $3::bigint, 'platform', 'tg'))
       RETURNING id`,
      [tourId, uid, tg],
    );

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const sessions = await pool.query<{ session_id: string }>(
      `SELECT session_id FROM chat_sessions WHERE session_id = ANY($1::text[]) ORDER BY session_id`,
      [[`web-${uid}`, `tg_${tg}`, `tg_${tg + 1}`, `anon-${uid}`]],
    );
    expect(sessions.rows.map((r) => r.session_id)).toEqual([`anon-${uid}`, `tg_${tg + 1}`].sort());
    expect((await pool.query(`SELECT 1 FROM chat_messages WHERE session_id = $1`, [web.rows[0].id])).rows).toHaveLength(0);

    expect((await pool.query(
      `SELECT route_name, leader_name, group_members, route_description, last_position_lat, last_position_lng,
              last_position_at, last_position_source, group_size
         FROM route_registrations WHERE id = $1`, [reg.rows[0].id],
    )).rows).toEqual([{
      route_name: 'Авачинский', leader_name: 'Удалённый пользователь', group_members: null, route_description: null,
      last_position_lat: null, last_position_lng: null, last_position_at: null, last_position_source: null, group_size: 2,
    }]);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM notification_log WHERE notification_id = $1`, [note.rows[0].id])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM notification_preferences WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM user_trips WHERE user_id = $1`, [uid])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT subject, messages, resolution FROM support_tickets WHERE id = $1`, [ticket.rows[0].id])).rows)
      .toEqual([{ subject: '', messages: [], resolution: null }]);
    expect((await pool.query(
      `SELECT message, tourist_phone, lat::float8 AS lat, lng::float8 AS lng FROM sos_events WHERE id = $1`, [sos.rows[0].id],
    )).rows).toEqual([{ message: null, tourist_phone: null, lat: 53.3, lng: 158.7 }]);
    expect((await pool.query(`SELECT content, is_deleted FROM conversation_messages WHERE id = $1`, [cmsg.rows[0].id])).rows)
      .toEqual([{ content: '', is_deleted: true }]);
    // Удаление аккаунта: касания и задача целы, ответ называет записи партнёра.
    expect((await pool.query(`SELECT title, payload FROM crm_events WHERE id = $1`, [ev.rows[0].id])).rows)
      .toEqual([{ title: 'Звонил Иван, у мамы диабет, просил трансфер', payload: { details: 'просил трансфер для мамы', channel: 'phone' } }]);
    expect((await pool.query(`SELECT title FROM crm_tasks WHERE id = $1`, [task.rows[0].id])).rows)
      .toEqual([{ title: 'Перезвонить Ивану про диабет мамы' }]);
    expect(ok.json.crm).toEqual({ cards: 1, partners: 1 });
    expect(ok.json.message).toContain('записи партнёра о клиенте');
    // По обращению администратор стирает карточку.
    const { eraseCrmContactOnRequest } = await import('@/lib/account/erase');
    expect(await eraseCrmContactOnRequest(pool, contact.rows[0].id)).toEqual({ partnerId: operatorId, events: 5, tasks: 1 });
    expect((await pool.query(`SELECT title, payload FROM crm_events WHERE id = $1`, [ev.rows[0].id])).rows)
      .toEqual([{ title: 'Звонок', payload: { channel: 'phone' } }]);
    const titleOf = async (id: string) =>
      (await pool.query<{ title: string }>(`SELECT title FROM crm_events WHERE id = $1`, [id])).rows[0]?.title;
    expect(await titleOf(evByKuzmich.rows[0].id)).toBe('Заметка');
    expect(await titleOf(evMeeting.rows[0].id)).toBe('Встреча');
    expect(await titleOf(evTaskDone.rows[0].id)).toBe('Задача выполнена');
    expect(await titleOf(evStatus.rows[0].id)).toBe('Бронь тура: ждёт ответа → подтверждена');
    expect(await titleOf(foreignEv.rows[0].id)).toBe('Звонил Пётр, просил скидку');
    expect((await pool.query(`SELECT title, details FROM crm_tasks WHERE id = $1`, [task.rows[0].id])).rows)
      .toEqual([{ title: 'Задача', details: null }]);
    expect((await pool.query(`SELECT title FROM crm_tasks WHERE id = $1`, [foreignTask.rows[0].id])).rows)
      .toEqual([{ title: 'Написать Петру' }]);
    expect((await pool.query(`SELECT metadata FROM ai_actions_log WHERE id = $1`, [fb.rows[0].id])).rows)
      .toEqual([{ metadata: { rating: -1 } }]);
    expect((await pool.query(`SELECT note, reporter_lat, reporter_lng FROM place_safety_reports WHERE id = $1`, [psr.rows[0].id])).rows)
      .toEqual([{ note: 'мост смыло', reporter_lat: null, reporter_lng: null }]);
    expect((await pool.query(`SELECT metadata FROM operator_bookings WHERE id = $1`, [bk.rows[0].id])).rows)
      .toEqual([{ metadata: { platform: 'tg' } }]);

    // Что осталось — названо, и «стёрты» не сказано: наблюдение о месте и место сигнала SOS.
    expect(ok.json.unchecked).toEqual([]);
    expect(ok.json.kept?.map((k) => k.category).sort()).toEqual([
      'место и время ваших сигналов SOS — без имени, телефона и текста',
      'ваши наблюдения о состоянии мест',
    ].sort());
    expect(ok.json.message).not.toContain('персональные данные стёрты');
    expect(ok.json.message).toContain('Разговоры с Кузьмичом без входа в аккаунт');
  });

  it('удаление: разговор с Кузьмичом, начатый без входа и продолженный после входа, — его и стирается (#2327, ревью третьего круга)', async () => {
    // Ревью: строка, вставленная анонимно, оставалась с user_id NULL и после
    // входа, а в ней — телефон и диагноз, названные уже вошедшим человеком.
    // Удаление искало по user_id и не находило её, ответ говорил «стёрты».
    // Запись — та же функция, что зовут оба роута чата.
    const { saveChatSession } = await import('@/lib/kuzmich/chat-session-save');
    const uid = await freshTourist('anon-chat');
    const sid = `anon-then-in-${uid}`;
    const owner = async () => (await pool.query<{ user_id: string | null; is_authenticated: boolean }>(
      `SELECT user_id::text AS user_id, is_authenticated FROM chat_sessions WHERE session_id = $1`, [sid],
    )).rows[0];
    await saveChatSession({
      sessionId: sid, userId: null, role: 'tourist', userMessageCount: 1, isAuthenticated: false, interestsEncrypted: null,
      messages: [{ role: 'user', content: 'Какая погода на Авачинском?' }],
    });
    expect(await owner()).toEqual({ user_id: null, is_authenticated: false });
    await saveChatSession({
      sessionId: sid, userId: uid, role: 'tourist', userMessageCount: 2, isAuthenticated: true, interestsEncrypted: null,
      messages: [{ role: 'user', content: 'Какая погода на Авачинском?' }, { role: 'user', content: 'я Иван, +79991234567, диабет' }],
    });
    expect(await owner()).toEqual({ user_id: uid, is_authenticated: true });
    // Записанного хозяина запись не меняет: роут другого вошедшего сюда не
    // пустит (isForeignSession), но и запрос сам хозяина не перепишет.
    await saveChatSession({
      sessionId: sid, userId: otherUserId, role: 'tourist', userMessageCount: 3, isAuthenticated: true, interestsEncrypted: null,
      messages: [{ role: 'user', content: 'я Иван, +79991234567, диабет' }],
    });
    expect((await owner()).user_id).toBe(uid);
    // Контроль: разговор без входа, не продолженный после него, — ничей и остаётся.
    const lone = `anon-only-${uid}`;
    await saveChatSession({
      sessionId: lone, userId: null, role: 'tourist', userMessageCount: 1, isAuthenticated: false, interestsEncrypted: null,
      messages: [{ role: 'user', content: 'без входа' }],
    });

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT 1 FROM chat_sessions WHERE session_id = $1`, [sid])).rows).toHaveLength(0);
    expect((await pool.query(`SELECT user_id FROM chat_sessions WHERE session_id = $1`, [lone])).rows).toEqual([{ user_id: null }]);
    // Не продолженный после входа разговор ответ называет словами.
    expect(ok.json.message).toContain('в том числе начатые до входа и не продолженные после него');
  });

  it('удаление: брони, принятые Кузьмичом в Telegram до привязки аккаунта, — его: предстоящая держит, прошедшая стирается; MAX и чужие не тронуты (#2327, ревью третьего круга)', async () => {
    // Бронь из чата до привязки лежит без user_id с меткой tg_chat_id = его
    // id в Telegram, и Кузьмич считает её его (loadUserSituation). Удаление
    // искало только по user_id: имя, телефон, аллергия и метка оставались.
    const uid = await freshTourist('tg-book');
    const tg = Number((await pool.query<{ tg: string }>(`SELECT telegram_id::text AS tg FROM users WHERE id = $1`, [uid])).rows[0].tg);
    const chatBooking = async (date: string, status: string, meta: Record<string, unknown>, phone: string) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
           booking_status, special_requests, metadata)
         VALUES ($1, ${date}, 1, NULL, 'Иван из чата', $2, $3, 'аллергия на орехи', $4::jsonb) RETURNING id`,
        [tourId, phone, status, JSON.stringify(meta)],
      )).rows[0].id;
    const past = await chatBooking('CURRENT_DATE - 20', 'completed', { tg_chat_id: tg, platform: 'tg' }, '+79991230001');
    const upcoming = await chatBooking('CURRENT_DATE + 7', 'confirmed', { tg_chat_id: tg }, '+79991230002');
    // Контроль: MAX с тем же числом (другое пространство id) и чужой Telegram.
    const maxSame = await chatBooking('CURRENT_DATE - 20', 'completed', { tg_chat_id: tg, platform: 'max' }, '+79991230003');
    const foreignTg = await chatBooking('CURRENT_DATE - 20', 'completed', { tg_chat_id: tg + 1, platform: 'tg' }, '+79991230004');
    const member = await pool.query<{ id: string }>(
      `INSERT INTO booking_group_members (booking_id, full_name, phone) VALUES ($1, 'Маша', '+79990004455') RETURNING id`, [past],
    );
    // Рабочая заметка оператора к запросу изменения брони — в ERASE_KEEP:
    // счёт после стирания обязан найти её и по такой брони, иначе ответ
    // скажет «стёрты».
    await pool.query(
      `INSERT INTO booking_change_requests (partner_id, booking_id, new_tour_id, new_date, notes)
       VALUES ($1, $2, $3, CURRENT_DATE - 19, 'перенос на день позже, группа согласна')`, [operatorId, past, tourId],
    );
    // Комментарий журнала статусов по такой брони стирается шагом booking_logs
    // (его находит та же дорога HIS_BOOKINGS).
    const log = (await pool.query<{ id: string }>(
      `INSERT INTO booking_logs (booking_id, from_status, to_status, comment) VALUES ($1, 'confirmed', 'completed', 'группа вернулась') RETURNING id`, [past],
    )).rows[0].id;

    const blocked = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(blocked.status).toBe(409);
    // Своим отказом (круг 10): совет «отмените» здесь неисполним — роут отмены
    // туриста такую бронь не находит, кабинет её не показывает.
    expect(blocked.json.blockers).toEqual(['upcoming_unlinked_booking']);
    expect(blocked.json.error).toContain('отменить её сами вы не можете');
    expect(blocked.json.error).toContain('попросите оператора');
    expect(blocked.json.error).not.toContain('Отмените её');
    {
      const { NextRequest } = await import('next/server');
      const { POST: cancel } = await import('@/app/api/bookings/[id]/cancel/route');
      authAs.userId = uid;
      const res = await cancel(new NextRequest(`http://localhost/api/bookings/${upcoming}/cancel`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      }) as unknown as NextRequest, { params: Promise.resolve({ id: String(upcoming) }) });
      authAs.userId = userId;
      expect(res.status).toBe(404);
    }
    expect((await pool.query(`SELECT tourist_phone FROM operator_bookings WHERE id = $1`, [past])).rows)
      .toEqual([{ tourist_phone: '+79991230001' }]);

    await pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled' WHERE id = $1`, [upcoming]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const row = async (id: string) => (await pool.query(
      `SELECT user_id::text AS uid, tourist_name, tourist_phone, special_requests, metadata FROM operator_bookings WHERE id = $1`, [id],
    )).rows[0];
    for (const id of [past, upcoming]) {
      const r = await row(id);
      expect(r, id).toMatchObject({ uid, tourist_name: 'Удалённый пользователь', tourist_phone: null, special_requests: null });
      expect(r.metadata?.tg_chat_id, id).toBeUndefined();
    }
    expect((await pool.query(`SELECT full_name, phone FROM booking_group_members WHERE id = $1`, [member.rows[0].id])).rows)
      .toEqual([{ full_name: 'Удалённый пользователь', phone: null }]);
    expect(await row(maxSame)).toMatchObject({
      uid: null, tourist_phone: '+79991230003', special_requests: 'аллергия на орехи', metadata: { tg_chat_id: tg, platform: 'max' },
    });
    expect(await row(foreignTg)).toMatchObject({ uid: null, tourist_phone: '+79991230004', metadata: { tg_chat_id: tg + 1 } });

    const { ERASED_COMMENT } = await import('@/lib/account/erase');
    expect((await pool.query(`SELECT comment FROM booking_logs WHERE id = $1`, [log])).rows).toEqual([{ comment: ERASED_COMMENT }]);
    expect(ok.json.unchecked).toEqual([]);
    expect(ok.json.kept?.map((k) => k.category)).toContain('рабочие заметки оператора, гида и перевозчика к вашим поездкам');
    expect(ok.json.message).not.toContain('персональные данные стёрты');
    expect(ok.json.message).toContain('Брони, которые Кузьмич принял в MAX');
  });

  it('удаление: владелец партнёра, к которому идут заявки туристов (карточка или виджет, туры, жильё, брони, заявки на жильё), — отказ (409), каналы партнёра не тронуты', async () => {
    // Брони с именем и телефоном туриста уходят в мессенджеры партнёра
    // (lib/partners/reach.ts) — после удаления аккаунта они шли бы человеку,
    // который с платформой простился. Что делать с карточкой — решает
    // владелец платформы, поэтому удаление здесь отказывает, а не чистит.
    const uid = await freshTourist('owner');
    const partner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id, telegram_chat_id)
       VALUES ('Оператор-владелец', 'operator', '{}', TRUE, TRUE, $2, $1, 5552001) RETURNING id`,
      [uid, `erase-owner-${uid.slice(0, 8)}`],
    );
    const tour = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур владельца', 5000, 10, TRUE, TRUE) RETURNING id`,
      [partner.rows[0].id],
    );
    const live = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(live.status).toBe(409);
    expect(live.json.blockers).toEqual(['partner_live_business']);
    // Обещает только то, что есть: передавать брони платформа не умеет.
    expect(live.json.error).toContain('поможет владелец платформы');
    expect(live.json.error).not.toMatch(/переда/);

    // Тур снят с витрины, но на него есть предстоящая бронь туриста — всё ещё отказ.
    await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE id = $1`, [tour.rows[0].id]);
    const b = await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE + 5, 1, $2, 'Турист Б', '+79995556677', 'new') RETURNING id`,
      [tour.rows[0].id, otherUserId],
    );
    const booked = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(booked.status).toBe(409);
    expect(booked.json.blockers).toEqual(['partner_live_business']);

    // Бронь отменена, тура на витрине нет, но сама карточка на витрине:
    // форма «Написать оператору» (app/api/leads) берёт партнёра с
    // is_public OR widget_enabled и шлёт телефон туриста в его мессенджер.
    await pool.query(`UPDATE operator_bookings SET booking_status = 'cancelled' WHERE id = $1`, [b.rows[0].id]);
    const isPublic = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(isPublic.status).toBe(409);
    expect(isPublic.json.blockers).toEqual(['partner_live_business']);

    // Межсезонье: туров нет, карточка скрыта, но окно чата Ведара стоит на
    // его сайте — заявки из виджета идут ему. Отказ (ревью третьего круга).
    await pool.query(`UPDATE partners SET is_public = FALSE, widget_enabled = TRUE WHERE id = $1`, [partner.rows[0].id]);
    const widget = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(widget.status).toBe(409);
    expect(widget.json.blockers).toEqual(['partner_live_business']);
    // То же — публичная карточка без туров и с виджетом.
    await pool.query(`UPDATE partners SET is_public = TRUE WHERE id = $1`, [partner.rows[0].id]);
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);

    // Жильё: объявление на витрине, затем скрытое — но с предстоящей бронью
    // жилья, затем без брони — но с заявкой на будущие даты. Всё это идёт
    // владельцу в мессенджер (reachForPartner) — отказ.
    await pool.query(`UPDATE partners SET is_public = FALSE, widget_enabled = FALSE WHERE id = $1`, [partner.rows[0].id]);
    const acc = await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом владельца', 'guesthouse', '{"lat":53.0,"lng":158.6}', TRUE, 'approved') RETURNING id`,
      [partner.rows[0].id],
    );
    const accLive = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(accLive.status).toBe(409);
    expect(accLive.json.blockers).toEqual(['partner_live_business']);

    await pool.query(`UPDATE accommodations SET is_active = FALSE WHERE id = $1`, [acc.rows[0].id]);
    const stayBooking = await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, CURRENT_DATE + 3, CURRENT_DATE + 5, 2, 1, 3000, 6000, 'confirmed') RETURNING id`,
      [acc.rows[0].id, otherUserId],
    );
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);

    await pool.query(`UPDATE accommodation_bookings SET status = 'cancelled' WHERE id = $1`, [stayBooking.rows[0].id]);
    const stayReq = await pool.query<{ id: string }>(
      `INSERT INTO stay_requests (accommodation_id, check_in_date, check_out_date, guests, guest_name, guest_phone,
         pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version)
       VALUES ($1, CURRENT_DATE + 10, CURRENT_DATE + 12, 2, 'Гость', '+79994443322', NOW(), '203.0.113.9', 'form', 'v1') RETURNING id`,
      [acc.rows[0].id],
    );
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);

    // Даты заявки прошли — живого дела нет, удаление проходит; карточку
    // партнёра оно не трогает (решение владельца), а канал карточки — не его
    // id в Telegram (5552001 — чужой чат) — остаётся и назван в ответе.
    await pool.query(
      `UPDATE stay_requests SET check_in_date = CURRENT_DATE - 12, check_out_date = CURRENT_DATE - 10 WHERE id = $1`,
      [stayReq.rows[0].id],
    );
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT telegram_chat_id::text AS chat FROM partners WHERE id = $1`, [partner.rows[0].id])).rows)
      .toEqual([{ chat: '5552001' }]);
    expect(ok.json.kept?.map((k) => k.category)).toContain('карточка партнёра, скрытая с витрины');
    const { ERASE_STEP_LEAVES } = await import('@/lib/account/erase');
    expect(ok.json.kept?.map((k) => k.category)).toContain(ERASE_STEP_LEAVES['partners.channels'].category);
  });

  it('удаление: запись регистрации его карточки партнёра в audit_log теряет почту, ИНН и IP сразу; роль и согласия остаются; чужие записи не тронуты (слово владельца 16.11 «1»)', async () => {
    const uid = await freshTourist('auditreg');
    const mine = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Скрытая карточка аудита', 'operator', '{}', FALSE, FALSE, 'erase-audit-reg', $1) RETURNING id`,
      [uid],
    );
    const theirs = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Чужая карточка аудита', 'operator', '{}', FALSE, FALSE, 'erase-audit-other') RETURNING id`,
    );
    const reg = (email: string, inn: string) =>
      JSON.stringify({ email, inn, roles: ['operator'], consents: { pd: true } });
    const rows = await pool.query<{ id: string }>(
      `INSERT INTO audit_log (entity_type, entity_id, action, data, ip_address, user_agent, created_at) VALUES
         ('partner', $1, 'register', $3::jsonb, '203.0.113.5', 'UA-reg', NOW()),
         ('partner', $2, 'register', $4::jsonb, '203.0.113.7', 'UA-other', NOW()),
         ('user', $5, 'role_switch', '{"from":"tourist","to":"operator"}'::jsonb, '203.0.113.6', 'UA-sw', NOW()),
         ('user', $6, 'role_switch', '{"from":"tourist","to":"guide"}'::jsonb, '203.0.113.8', 'UA-sw2', NOW())
       RETURNING id`,
      [mine.rows[0].id, theirs.rows[0].id, reg('erase-auditreg@example.com', '410101010101'),
        reg('other-partner@example.com', '410202020202'), uid, otherUserId],
    );
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const after = await pool.query<{ id: string; data: Record<string, unknown>; ip: string | null; ua: string | null }>(
      `SELECT id::text AS id, data, ip_address AS ip, user_agent AS ua FROM audit_log WHERE id = ANY($1::uuid[])`,
      [rows.rows.map((r) => r.id)],
    );
    const byId = new Map(after.rows.map((r) => [r.id, r]));
    const [myReg, otherReg, mySwitch, otherSwitch] = rows.rows.map((r) => byId.get(r.id));
    expect(myReg).toMatchObject({ data: { roles: ['operator'], consents: { pd: true } }, ip: null, ua: null });
    expect(myReg?.data).not.toHaveProperty('email');
    expect(myReg?.data).not.toHaveProperty('inn');
    expect(otherReg).toMatchObject({ data: { email: 'other-partner@example.com', inn: '410202020202' }, ip: '203.0.113.7', ua: 'UA-other' });
    expect(mySwitch).toMatchObject({ data: { from: 'tourist', to: 'operator' }, ip: null, ua: null });
    expect(otherSwitch).toMatchObject({ ip: '203.0.113.8', ua: 'UA-sw2' });
  });

  it('удаление: карточка CRM из брони Telegram до привязки — его: имя и телефон стираются; две карточки у одного партнёра не роняют удаление (#2327, четвёртый круг)', async () => {
    // Ревью: бронь из Telegram стиралась, а карточка клиента, которую из неё
    // завела CRM (user_id пуст, имя и телефон из брони), оставалась целой —
    // с заметкой «мама с диабетом», а ответ говорил «стёрты».
    const { linkContactFromSource } = await import('@/lib/crm/contacts');
    const uid = await freshTourist('crm-tg');
    const tg = Number((await pool.query<{ tg: string }>(`SELECT telegram_id::text AS tg FROM users WHERE id = $1`, [uid])).rows[0].tg);
    const booking = async (userCol: string | null, name: string, phone: string, meta: Record<string, unknown>) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
           booking_status, metadata)
         VALUES ($1, CURRENT_DATE - 20, 1, $2, $3, $4, 'completed', $5::jsonb) RETURNING id`,
        [tourId, userCol, name, phone, JSON.stringify(meta)],
      )).rows[0].id;
    const link = async (bookingId: string) => {
      const r = await linkContactFromSource('operator_booking', bookingId);
      if (r.outcome !== 'linked') throw new Error(`карточка не заведена: ${r.outcome}`);
      return r.contactId;
    };
    const fromChat = await link(await booking(null, 'Иван из чата', '+79991117788', { tg_chat_id: tg, platform: 'tg' }));
    expect((await pool.query(`SELECT user_id, display_name, phone FROM crm_contacts WHERE id = $1`, [fromChat])).rows)
      .toEqual([{ user_id: null, display_name: 'Иван из чата', phone: '+79991117788' }]);
    // Записей партнёра в ней нет: заметка «мама с диабетом» сделала бы её
    // не доказанно его (круг 10, тест (а'')).
    // Его же брони с аккаунтом с двух телефонов у того же партнёра — две
    // карточки с его user_id. Без телефона и почты их держал бы уникальный
    // индекс (partner_id, user_id): удаление падало на 23505.
    const own1 = await link(await booking(uid, 'Иван', '+79991117701', {}));
    const own2 = await link(await booking(uid, 'Иван', '+79991117702', {}));
    expect(own1).not.toBe(own2);
    // Карточка, которую завела бронь ДРУГОГО аккаунта с тем же телефоном:
    // его бронь из Telegram с этим номером ложится в неё (склейка по
    // телефону). Карточка не доказанно его (в ней чужой аккаунт): она не
    // стирается, от неё отвязывается его бронь (круг 9); ответ её называет.
    const sharedBooking = await booking(otherUserId, 'Мария', '+79991117760', {});
    const shared = await link(sharedBooking);
    const hisInShared = await booking(null, 'Иван с маминого', '+79991117760', { tg_chat_id: tg, platform: 'tg' });
    expect(await link(hisInShared)).toBe(shared);
    const sharedBefore = (await pool.query(
      `SELECT user_id::text AS user_id, display_name, phone, email FROM crm_contacts WHERE id = $1`, [shared],
    )).rows[0];
    expect(sharedBefore.user_id).toBe(otherUserId);
    // Аренда снаряжения заводит карточку без user_id всегда: имя и телефон — из формы аренды.
    const gearItem = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка CRM', 'tents', 500, 1, 1, FALSE, 'approved') RETURNING id`, [operatorId],
    )).rows[0].id;
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван прокат', 'ivan-gear@example.com', '+79991117770', CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'completed')
       RETURNING id`, [gearItem, uid],
    )).rows[0].id;
    const lr = await linkContactFromSource('gear_rental', rental);
    if (lr.outcome !== 'linked') throw new Error(`карточка аренды не заведена: ${lr.outcome}`);
    const fromGear = lr.contactId;
    expect((await pool.query(`SELECT user_id, display_name FROM crm_contacts WHERE id = $1`, [fromGear])).rows)
      .toEqual([{ user_id: null, display_name: 'Иван прокат' }]);
    // Контроль: карточка чужого Telegram того же партнёра.
    const foreign = await link(await booking(null, 'Чужой из чата', '+79991117799', { tg_chat_id: tg + 1, platform: 'tg' }));

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const cards = await pool.query(
      `SELECT user_id, display_name, phone, phone_e164, email, notes, tags FROM crm_contacts WHERE id = ANY($1::uuid[])`,
      [[fromChat, own1, own2, fromGear]],
    );
    expect(cards.rows).toHaveLength(4);
    for (const c of cards.rows) {
      expect(c).toEqual({
        user_id: null, display_name: 'Удалённый пользователь', phone: null, phone_e164: null, email: null, notes: null, tags: [],
      });
    }
    expect((await pool.query(`SELECT display_name, phone FROM crm_contacts WHERE id = $1`, [foreign])).rows)
      .toEqual([{ display_name: 'Чужой из чата', phone: '+79991117799' }]);
    expect((await pool.query(`SELECT user_id::text AS u, tourist_name, tourist_phone FROM operator_bookings WHERE id = $1`, [sharedBooking])).rows)
      .toEqual([{ u: otherUserId, tourist_name: 'Мария', tourist_phone: '+79991117760' }]);
    // Общая карточка цела, его бронь от неё отвязана.
    expect((await pool.query(
      `SELECT user_id::text AS user_id, display_name, phone, email FROM crm_contacts WHERE id = $1`, [shared],
    )).rows).toEqual([sharedBefore]);
    const sharedLinks = (await pool.query<{ source_id: string }>(
      `SELECT source_id FROM crm_contact_links WHERE contact_id = $1 AND source_kind = 'operator_booking'`, [shared],
    )).rows.map((r) => r.source_id);
    expect(sharedLinks).toContain(String(sharedBooking));
    expect(sharedLinks).not.toContain(String(hisInShared));
    // Осталась только карточка Марии — и ответ называет её словами «могли
    // быть вашими» и куда написать, а не «стёрты» (круг 9).
    const { unprovenCrmSentence } = await import('@/lib/account/erase');
    expect(ok.json.kept).toEqual([]);
    expect(ok.json.crm).toEqual({ cards: 1, partners: 1 });
    expect(ok.json.unchecked).toEqual([]);
    expect(ok.json.message).not.toContain('персональные данные стёрты');
    expect(ok.json.message).toContain(unprovenCrmSentence({ cards: 1, partners: 1 })!);
  });

  it('удаление: причина отмены брони (кабинет оператора) и её копия в ленте CRM, причины отмены жилья и отказа перевозчика — стираются (#2327, четвёртый круг)', async () => {
    // Ревью: «Турист в больнице с переломом» оставалась в
    // operator_bookings.cancellation_reason и в crm_events.payload.reason, а
    // ответ говорил «стёрты». Отмена — настоящей дверью кабинета оператора.
    const uid = await freshTourist('cancel-reason');
    const opUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Оператор отмены', 'x', 'operator') RETURNING id`,
      [`erase-op-${uid}@example.com`],
    )).rows[0].id;
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Оператор отмены', 'operator', '{}', TRUE, TRUE, $2, $1) RETURNING id`,
      [opUser, `erase-cancel-${uid.slice(0, 8)}`],
    )).rows[0].id;
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур с отменой', 5000, 10, TRUE, TRUE) RETURNING id`, [partner],
    )).rows[0].id;
    const reason = 'Турист в больнице с переломом, справка у оператора';
    const bk = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE + 12, 1, $2, 'Иван', '+79991118899', 'confirmed') RETURNING id`, [tour, uid],
    )).rows[0].id;
    authAs.userId = opUser;
    authAs.role = 'operator';
    const { NextRequest } = await import('next/server');
    const { PATCH } = await import('@/app/api/hub/operator/bookings/[id]/route');
    const res = await PATCH(new NextRequest(`http://localhost/api/hub/operator/bookings/${bk}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ booking_status: 'cancelled', cancellation_reason: reason }),
    }) as unknown as NextRequest, { params: Promise.resolve({ id: bk }) });
    authAs.userId = userId;
    authAs.role = 'tourist';
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
    // Дверь кабинета пишет причину в обе колонки — это и стирается ниже.
    expect((await pool.query(`SELECT cancellation_reason FROM operator_bookings WHERE id = $1`, [bk])).rows)
      .toEqual([{ cancellation_reason: reason }]);
    const ev = await pool.query<{ id: string; reason: string | null }>(
      `SELECT id, payload->>'reason' AS reason FROM crm_events WHERE source_kind = 'operator_booking' AND source_id = $1`, [bk],
    );
    expect(ev.rows.map((r) => r.reason)).toEqual([reason]);
    // Комментарий к подтверждению в ленте той же карточки: confirmBooking
    // принимает любой текст. Заголовок события строит код — он остаётся.
    const contactOfBk = (await pool.query<{ contact_id: string }>(
      `SELECT contact_id FROM crm_contact_links WHERE source_kind = 'operator_booking' AND source_id = $1`, [String(bk)],
    )).rows[0].contact_id;
    const confirmEv = (await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, source_kind, source_id, kind, actor_kind, title, payload)
       VALUES ($1, $2, 'operator_booking', $3, 'status_change', 'partner_user', 'Бронь тура: ждёт ответа → подтверждена',
               '{"from":"new","to":"confirmed","comment":"Подтвердил: место у окна, у туриста астма"}') RETURNING id`,
      [partner, contactOfBk, String(bk)],
    )).rows[0].id;
    // Бронь без причины — без причины и остаётся: «удалена» о том, чего не было, — выдумка.
    const silent = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, booking_status)
       VALUES ($1, CURRENT_DATE - 3, 1, $2, 'Иван', 'cancelled') RETURNING id`, [tour, uid],
    )).rows[0].id;
    // Заказ мест в машине, в котором перевозчик отказал словами, и бронь
    // жилья, которую хозяин отменил словами гостю.
    const vehicle = await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка отказа', 20) RETURNING id`,
      [operatorId],
    );
    const trip = await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE - 5, 'Петропавловск', 'Мутновский', 20, 'completed') RETURNING id`,
      [vehicle.rows[0].id],
    );
    const seat = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status, decline_reason)
       VALUES ($1, $2, 1, 'declined', 'Не повезём с гипсом на ноге') RETURNING id`,
      [trip.rows[0].id, uid],
    )).rows[0].id;
    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом отмены', 'guesthouse', '{"lat":53.0,"lng":158.6}', FALSE, 'approved') RETURNING id`,
      [operatorId],
    )).rows[0].id;
    const stay = (await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status, cancellation_reason)
       VALUES ($1, $2, CURRENT_DATE - 10, CURRENT_DATE - 8, 2, 1, 3000, 6000, 'cancelled', 'Гость написал, что у него ковид') RETURNING id`,
      [acc, uid],
    )).rows[0].id;

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const { ERASED_REASON } = await import('@/lib/account/erase');
    expect((await pool.query(`SELECT cancellation_reason, booking_status FROM operator_bookings WHERE id = $1`, [bk])).rows)
      .toEqual([{ cancellation_reason: ERASED_REASON, booking_status: 'cancelled' }]);
    expect((await pool.query(`SELECT cancellation_reason FROM operator_bookings WHERE id = $1`, [silent])).rows)
      .toEqual([{ cancellation_reason: null }]);
    const after = await pool.query<{ payload: Record<string, unknown> }>(`SELECT payload FROM crm_events WHERE id = $1`, [ev.rows[0].id]);
    // Канал смены (29.10) — не ПД и остаётся; причина отмены стирается.
    expect(after.rows[0].payload).toEqual({ from: 'confirmed', to: 'cancelled', via: 'site' });
    expect((await pool.query(`SELECT title, payload FROM crm_events WHERE id = $1`, [confirmEv])).rows)
      .toEqual([{ title: 'Бронь тура: ждёт ответа → подтверждена', payload: { from: 'new', to: 'confirmed' } }]);
    expect((await pool.query(`SELECT decline_reason FROM transfer_seat_bookings WHERE id = $1`, [seat])).rows)
      .toEqual([{ decline_reason: ERASED_REASON }]);
    expect((await pool.query(`SELECT cancellation_reason FROM accommodation_bookings WHERE id = $1`, [stay])).rows)
      .toEqual([{ cancellation_reason: ERASED_REASON }]);
    expect(ok.json.kept).toEqual([]);
    expect(ok.json.unchecked).toEqual([]);
    expect(ok.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);
  });

  it('гид со своими турами: «Свои туры» — его брони с контактами, подтверждение и отмена тем же правилом, что у оператора; чужая бронь — 404; даты — только в сезон своего тура (28.10)', async () => {
    // Гид продаёт авторские туры со своей карточки (1338), а кабинет броней
    // оператора его не пускает (категория не operator). Раздел гида зовёт то же
    // правило (lib/bookings/owner-status) — здесь настоящими дверями.
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('own-guide@example.com', 'Гид своих туров', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Гид своих туров', 'guide', '{}', TRUE, TRUE, 'own-guide', $1) RETURNING id`, [guideUser],
    )).rows[0].id;
    const guideTour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, season_start, season_end)
       VALUES ($1, 'Авторский тур гида', 15000, 4, TRUE, TRUE, CURRENT_DATE + 5, CURRENT_DATE + 40) RETURNING id`, [guide],
    )).rows[0].id;
    const otherOp = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Чужой оператор', 'operator', '{}', TRUE, TRUE, 'own-guide-foreign') RETURNING id`,
    )).rows[0].id;
    const foreignTour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур чужого оператора', 9000, 10, TRUE, TRUE) RETURNING id`, [otherOp],
    )).rows[0].id;
    const tourist = await freshTourist('own-guide');
    const mine = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE + 12, 2, $2, 'Пётр', '+79990001122', 'new') RETURNING id`, [guideTour, tourist],
    )).rows[0].id;
    const foreign = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, booking_status)
       VALUES ($1, CURRENT_DATE + 12, 1, $2, 'Чужой турист', 'new') RETURNING id`, [foreignTour, tourist],
    )).rows[0].id;
    const statusOf = async (id: string) => (await pool.query<{ booking_status: string; cancellation_reason: string | null }>(
      `SELECT booking_status, cancellation_reason FROM operator_bookings WHERE id = $1`, [id],
    )).rows[0];

    const { NextRequest } = await import('next/server');
    authAs.userId = guideUser;
    authAs.role = 'guide';
    try {
      const { GET } = await import('@/app/api/guide/own/route');
      const own = await GET(new NextRequest('http://localhost/api/guide/own') as unknown as NextRequest);
      const body = await own.json() as { data: { tours: Array<{ title: string; open_dates: number }>; bookings: Array<Record<string, unknown>>; leads: unknown[] } };
      expect(own.status, JSON.stringify(body)).toBe(200);
      expect(body.data.tours.map((t) => t.title)).toEqual(['Авторский тур гида']);
      // Только его бронь — с контактами туриста, как у оператора в кабинете.
      expect(body.data.bookings.map((b) => b.id)).toEqual([String(mine)]);
      expect(body.data.bookings[0]).toMatchObject({ tourist_name: 'Пётр', tourist_phone: '+79990001122', booking_status: 'new', participants: 2 });
      expect(body.data.leads).toEqual([]);

      const { PATCH } = await import('@/app/api/guide/own/bookings/[id]/route');
      const patch = (id: string, payload: Record<string, unknown>) => PATCH(
        new NextRequest(`http://localhost/api/guide/own/bookings/${id}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        }) as unknown as NextRequest,
        { params: Promise.resolve({ id: String(id) }) },
      );

      // Чужая бронь — «не найдена среди ваших», и она не тронута.
      expect((await patch(foreign, { booking_status: 'confirmed' })).status).toBe(404);
      expect((await statusOf(foreign)).booking_status).toBe('new');

      const confirmed = await patch(mine, { booking_status: 'confirmed' });
      expect(confirmed.status, JSON.stringify(await confirmed.clone().json())).toBe(200);
      expect((await statusOf(mine)).booking_status).toBe('confirmed');

      // Отмена без причины не принимается: её получит турист.
      expect((await patch(mine, { booking_status: 'cancelled' })).status).toBe(400);
      expect((await statusOf(mine)).booking_status).toBe('confirmed');
      const cancelled = await patch(mine, { booking_status: 'cancelled', cancellation_reason: 'Закрыт подъезд к вулкану' });
      expect(cancelled.status, JSON.stringify(await cancelled.clone().json())).toBe(200);
      expect(await statusOf(mine)).toEqual({ booking_status: 'cancelled', cancellation_reason: 'Закрыт подъезд к вулкану' });
      // Из отменённой обратно не перевести — правило оператора отвечает 409.
      expect((await patch(mine, { booking_status: 'confirmed' })).status).toBe(409);
      expect((await statusOf(mine)).booking_status).toBe('cancelled');

      // Даты: только своего тура и только в его сезон.
      const { POST } = await import('@/app/api/guide/own/dates/route');
      const open = (payload: Record<string, unknown>) => POST(new NextRequest('http://localhost/api/guide/own/dates', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      }) as unknown as NextRequest);
      const d = (await pool.query<{ a: string; b: string; c: string; e: string }>(
        `SELECT (CURRENT_DATE + 10)::text AS a, (CURRENT_DATE + 12)::text AS b,
                (CURRENT_DATE + 50)::text AS c, (CURRENT_DATE + 51)::text AS e`,
      )).rows[0];
      const inSeason = await open({ tourId: String(guideTour), startDate: d.a, endDate: d.b, slots: 4 });
      expect(inSeason.status).toBe(200);
      expect((await inSeason.json()).message).toBe('Открыто дат: 3');
      const outOfSeason = await open({ tourId: String(guideTour), startDate: d.c, endDate: d.e, slots: 4 });
      // Сезон называется из самой строки тура, а не литералом: даты заведены от
      // CURRENT_DATE, и вписанный в тест день назавтра разошёлся бы с ними сам.
      const season = (await pool.query<{ s: string; e: string }>(
        `SELECT to_char(season_start, 'DD.MM.YYYY') AS s, to_char(season_end, 'DD.MM.YYYY') AS e
         FROM operator_tours WHERE id = $1`, [guideTour],
      )).rows[0];
      expect((await outOfSeason.json()).message).toBe(`Открыто дат: 0, не открыто 2 вне сезона тура (${season.s} — ${season.e}): расширьте сезон кнопкой «Править» у тура и откройте эти даты снова`);
      expect((await open({ tourId: String(foreignTour), startDate: d.a, endDate: d.a, slots: 4 })).status).toBe(404);
      expect((await pool.query(
        `SELECT date::text AS date, available_slots, booked_slots FROM tour_availability WHERE operator_tour_id = $1 ORDER BY date`, [guideTour],
      )).rows).toEqual([
        { date: d.a, available_slots: 4, booked_slots: 0 },
        expect.objectContaining({ available_slots: 4, booked_slots: 0 }),
        { date: d.b, available_slots: 4, booked_slots: 0 },
      ]);
      expect((await pool.query(`SELECT count(*)::int AS n FROM tour_availability WHERE operator_tour_id = $1`, [foreignTour])).rows[0].n).toBe(0);

      // Личные сообщения гиду ведут в «Свои туры»: категорию приносит тот же
      // запрос, что и адрес (lib/partners/reach → lib/partners/cabinet-links).
      const { reachForPartner } = await import('@/lib/partners/reach');
      expect((await reachForPartner(guide))?.category).toBe('guide');
      expect((await reachForPartner(otherOp))?.category).toBe('operator');
    } finally {
      authAs.userId = userId;
      authAs.role = 'tourist';
    }
  });

  it('гид: «Входящие» и «Свои туры» — одна карточка и одни брони: каждая ждущая бронь «Входящих» есть там, куда ведёт ссылка ответа, и давняя неподтверждённая тоже (29.10)', async () => {
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('one-card-guide@example.com', 'Гид одной карточки', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const older = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id) VALUES ('Гид, карточка', 'guide', '{}', $1) RETURNING id`,
      [guideUser],
    )).rows[0].id;
    // Вторую карточку гида тому же человеку база не примет
    // (idx_partners_user_category): «Свои туры» (getGuidePartnerId) и CRM
    // (partnerContextFor) не могут взять разные карточки.
    await expect(pool.query(
      `INSERT INTO partners (name, category, contact, user_id) VALUES ('Гид, вторая карточка', 'guide', '{}', $1)`, [guideUser],
    )).rejects.toMatchObject({ code: '23505' });
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур гида одной карточки', 12000, 6, TRUE, TRUE) RETURNING id`, [older],
    )).rows[0].id;
    const tourist = await freshTourist('one-card');
    const booking = async (date: string, status: string) => (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, booking_status)
       VALUES ($1, CURRENT_DATE + $2::int, 2, $3, 'Турист гида', $4) RETURNING id::text`, [tour, date, tourist, status],
    )).rows[0].id;
    const fresh = await booking('7', 'new');
    const stale = await booking('-45', 'new');      // давняя, так и не подтверждённая
    const old = await booking('-45', 'completed');  // давняя и закрытая — ответа не ждёт

    const { getGuidePartnerId } = await import('@/lib/auth/guide-helpers');
    const { partnerContextFor } = await import('@/lib/crm/partner-context');
    const { loadInbox } = await import('@/lib/crm/inbox');
    const { inboxActionFor } = await import('@/lib/crm/inbox-kinds');
    // Раздел «Свои туры» и CRM («Входящие», чат) выбирают одну карточку.
    expect(await getGuidePartnerId(guideUser)).toBe(older);
    expect(await partnerContextFor(guideUser, 'guide')).toMatchObject({ outcome: 'ok', partnerId: older });

    const inbox = await loadInbox(older, 'guide', guideUser, { unreadChat: async () => 0 });
    expect(inbox.failed).toEqual([]);
    const waiting = inbox.items.filter((i) => i.kind === 'operator_booking').map((i) => i.id).sort();
    expect(waiting).toEqual([fresh, stale].sort());
    expect(inboxActionFor('guide', 'operator_booking').href).toBe('/hub/guide/own');

    const { NextRequest } = await import('next/server');
    authAs.userId = guideUser;
    authAs.role = 'guide';
    try {
      const { GET } = await import('@/app/api/guide/own/route');
      const res = await GET(new NextRequest('http://localhost/api/guide/own') as unknown as NextRequest);
      const body = await res.json() as { data: { bookings: Array<{ id: string }> } };
      expect(res.status, JSON.stringify(body)).toBe(200);
      const own = body.data.bookings.map((b) => b.id);
      // Ссылка ответа ведёт сюда — значит каждая ждущая бронь здесь есть.
      for (const id of waiting) expect(own, `бронь ${id} из «Входящих»`).toContain(id);
      expect(own).not.toContain(old);
    } finally {
      authAs.userId = userId;
      authAs.role = 'tourist';
    }
  });

  it('гид в мессенджере (29.10): привязка узнаёт продавца своих туров тем же запросом, что пишет чат; «Брони» в Telegram — без имени и телефона, в MAX — с ними', async () => {
    const { bindPartnerChannel, boundMenuRow } = await import('@/lib/partners/bind-channel');
    const { guideBookingsScreen, guideToursScreen } = await import('@/lib/guides/chat-screens');
    const guide = async (name: string) => (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact) VALUES ($1, 'guide', '{}') RETURNING id`, [name],
    )).rows[0].id;
    const seller = await guide('Гид-продавец в мессенджере');
    const team = await guide('Гид команды в мессенджере');
    const gone = await guide('Гид с удалённым туром в мессенджере');
    await pool.query(`UPDATE partners SET guide_operator_id = $2 WHERE id = $1`, [team, operatorId]);
    // Черновик — тоже его тур; удалённый — нет.
    const draft = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Черновик гида <в чате>', 9000, 6, TRUE, FALSE) RETURNING id`, [seller],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, base_price, deleted_at) VALUES ($1, 'Удалённый тур гида в чате', 9000, NOW())`, [gone],
    );
    const b = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, tourist_name, tourist_phone, tourist_email, special_requests, booking_status)
       VALUES ($1, CURRENT_DATE + 3, 2, 'Турист мессенджера', '+70000000088', 'pd-msgr@example.com', 'пожелание туриста', 'new')
       RETURNING id::text`, [draft],
    )).rows[0].id;

    const boundSeller = await bindPartnerChannel(seller, 'max', 929_001, 929_001);
    expect(boundSeller).toMatchObject({ ok: true, partnerId: seller, category: 'guide', sellsTours: true, cabinetOf: null });
    // Кабинет в чате (30.10): вкладки одни у всех; «Брони» и «Мои туры» гида со своими турами — в «Ещё».
    expect(boundMenuRow(boundSeller)?.map((x) => x.payload)).toEqual(['rm:gd:td', 'rm:gd:in', 'rm:gd:cl', 'rm:gd:mn']);
    for (const [id, chat] of [[team, 929_002], [gone, 929_003]] as const) {
      const r = await bindPartnerChannel(id, 'telegram', chat, null);
      expect(r).toMatchObject({ ok: true, partnerId: id, sellsTours: false });
      expect(boundMenuRow(r)?.map((x) => x.payload)).toEqual(['rm:gd:td', 'rm:gd:in', 'rm:gd:cl', 'rm:gd:mn']);
    }
    // Чат записан туда, откуда его читают доставка и findPartnerByChat.
    expect((await pool.query(`SELECT max_chat_id::text AS c FROM partners WHERE id = $1`, [seller])).rows[0].c).toBe('929001');

    const tg = await guideBookingsScreen(seller, 'telegram', Date.now());
    expect(tg.pd).toBe(false);
    expect(tg.text).toContain(`№${b}`);
    expect(tg.text).toContain('Черновик гида &lt;в чате&gt;');
    expect(tg.text).not.toMatch(/Турист мессенджера|70000000088|pd-msgr|пожелание туриста/);
    const mx = await guideBookingsScreen(seller, 'max', Date.now());
    expect(mx.pd).toBe(true);
    expect(mx.text).toContain('Турист мессенджера, +70000000088');
    expect(mx.text).not.toMatch(/pd-msgr|пожелание туриста/);
    // Туры — те же, что раздел «Свои туры»: черновик назван черновиком.
    expect(await guideToursScreen(seller)).toContain('Черновик гида &lt;в чате&gt; — Черновик — туристы не видят');
    expect(await guideToursScreen(team)).toContain('Своих туров в кабинете нет');
  });

  it('заявка своего тура: гид отмечает ответ одним правилом с оператором — событие в ленте один раз, повтор «уже»; чужая и ничейная — 404 и не тронуты; дверь оператора ничейную занимает, как раньше; своя проба владельца — не заявка (29.10)', async () => {
    // До 29.10 заявку гида можно было только прочитать: дверь заявок
    // (/api/leads/[id]) пускала одного оператора, и во «Входящие» гида
    // заявку класть было нельзя. Правило смены теперь одно
    // (lib/leads/owner-lead-status), скоуп у двери свой.
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('lead-guide@example.com', 'Гид заявок', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Гид заявок', 'guide', '{}', TRUE, TRUE, 'lead-guide', $1) RETURNING id`, [guideUser],
    )).rows[0].id;
    const opUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('lead-op@example.com', 'Оператор заявок', 'x', 'operator') RETURNING id`,
    )).rows[0].id;
    const op = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Оператор заявок', 'operator', '{}', TRUE, TRUE, 'lead-op', $1) RETURNING id`, [opUser],
    )).rows[0].id;
    const lead = async (operatorId: string | null, phone: string, isSelf = false) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, is_self, desired_dates, group_size)
       VALUES ('Турист заявки', $2, 'Хотим на вулкан', 'new', $1, $3, 'конец июля', 2) RETURNING id::text AS id`,
      [operatorId, phone, isSelf],
    )).rows[0].id;
    const mine = await lead(guide, '+79990100001');
    const selfProbe = await lead(guide, '+79990100002', true);
    const foreign = await lead(op, '+79990100003');
    const unowned = await lead(null, '+79990100004');
    const row = async (id: string) => (await pool.query<{ status: string; operator_id: string | null; updated_at: string }>(
      `SELECT status, operator_id::text AS operator_id, updated_at::text AS updated_at FROM leads WHERE id = $1`, [id],
    )).rows[0];
    const events = async (id: string) => (await pool.query<{ partner_id: string; actor_kind: string; actor_user_id: string | null; from: string; to: string; via: string }>(
      `SELECT partner_id::text AS partner_id, actor_kind, actor_user_id::text AS actor_user_id,
              payload->>'from' AS from, payload->>'to' AS to, payload->>'via' AS via
         FROM crm_events WHERE source_kind = 'lead' AND source_id = $1 AND kind = 'status_change' ORDER BY id`, [id],
    )).rows;

    const { NextRequest } = await import('next/server');
    const guidePatch = async (id: string, body: unknown) => {
      authAs.userId = guideUser;
      authAs.role = 'guide';
      try {
        const { PATCH } = await import('@/app/api/guide/own/leads/[id]/route');
        const res = await PATCH(new NextRequest(`http://localhost/api/guide/own/leads/${id}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }) as unknown as NextRequest, { params: Promise.resolve({ id }) });
        return { status: res.status, json: await res.json() as { changed?: boolean; data?: { id: string; status: string }; error?: string } };
      } finally {
        authAs.userId = userId;
        authAs.role = 'tourist';
      }
    };
    const opPatch = async (id: string, body: unknown) => {
      authAs.userId = opUser;
      authAs.role = 'operator';
      try {
        const { PATCH } = await import('@/app/api/leads/[id]/route');
        const res = await PATCH(new NextRequest(`http://localhost/api/leads/${id}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }) as unknown as NextRequest, { params: Promise.resolve({ id }) });
        return { status: res.status, json: await res.json() as { changed?: boolean; lead?: { status: string }; error?: string } };
      } finally {
        authAs.userId = userId;
        authAs.role = 'tourist';
      }
    };

    // «Свои туры» и «Входящие» — одни заявки: своя проба владельца не заявка,
    // чужая и ничейная не его; ссылка ответа ведёт туда, где заявка есть.
    authAs.userId = guideUser;
    authAs.role = 'guide';
    let ownLeads: string[];
    try {
      const { GET } = await import('@/app/api/guide/own/route');
      const res = await GET(new NextRequest('http://localhost/api/guide/own') as unknown as NextRequest);
      const body = await res.json() as { data: { leads: Array<{ id: string }> } };
      expect(res.status, JSON.stringify(body)).toBe(200);
      ownLeads = body.data.leads.map((l) => l.id);
    } finally {
      authAs.userId = userId;
      authAs.role = 'tourist';
    }
    expect(ownLeads).toEqual([mine]);
    const { loadInbox } = await import('@/lib/crm/inbox');
    const { inboxActionFor } = await import('@/lib/crm/inbox-kinds');
    const before = await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 });
    expect(before.failed).toEqual([]);
    expect(before.items.filter((i) => i.kind === 'lead').map((i) => i.id)).toEqual([mine]);
    expect(inboxActionFor('guide', 'lead').href).toBe('/hub/guide/own');

    // Чужая и ничейная — «не найдена среди ваших», и ни одна не тронута:
    // ничейную гид не занимает.
    for (const id of [foreign, unowned]) {
      expect((await guidePatch(id, { status: 'contacted' })).status, id).toBe(404);
    }
    expect(await row(foreign)).toMatchObject({ status: 'new', operator_id: op });
    expect(await row(unowned)).toMatchObject({ status: 'new', operator_id: null });
    // Статусы конвейера платформы гиду не ставятся; номер — только uuid.
    expect((await guidePatch(mine, { status: 'ai_qualified' })).status).toBe(400);
    expect((await guidePatch('not-a-uuid', { status: 'contacted' })).status).toBe(400);
    expect((await row(mine)).status).toBe('new');

    // Своя: отметка записана, событие в ленте — одно, от гида, с каналом.
    const first = await guidePatch(mine, { status: 'contacted' });
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json).toMatchObject({ changed: true, data: { id: mine, status: 'contacted' } });
    const afterFirst = await row(mine);
    expect(afterFirst).toMatchObject({ status: 'contacted', operator_id: guide });
    expect(await events(mine)).toEqual([
      { partner_id: guide, actor_kind: 'partner_user', actor_user_id: guideUser, from: 'new', to: 'contacted', via: 'site' },
    ]);
    // Повтор — «уже»: второго события нет, время правки прежнее.
    const again = await guidePatch(mine, { status: 'contacted' });
    expect(again.status).toBe(200);
    expect(again.json.changed).toBe(false);
    expect(await row(mine)).toEqual(afterFirst);
    expect(await events(mine)).toHaveLength(1);
    // Ответ снял заявку из «Входящих».
    const after = await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 });
    expect(after.items.filter((i) => i.kind === 'lead')).toEqual([]);

    // Дверь оператора (14.12): ничейную статусом не занимает — ни «Связались»,
    // ни «Потерян» с причиной; 409 «сначала возьмите», заявка не тронута,
    // события нет. Взял — тогда отметки. Заявку гида не видит.
    const early = await opPatch(unowned, { status: 'contacted' });
    expect(early.status, JSON.stringify(early.json)).toBe(409);
    expect((early.json as { error?: string }).error).toMatch(/^Сначала возьмите заявку/);
    expect((await opPatch(unowned, { status: 'lost', lostReason: 'seats' })).status).toBe(409);
    expect((await opPatch(unowned, { status: 'contacted', notes: 'занять заметкой' })).status).toBe(409);
    expect(await row(unowned)).toMatchObject({ status: 'new', operator_id: null });
    expect(await events(unowned)).toEqual([]);
    expect((await pool.query(
      "SELECT 1 FROM lead_activity_log WHERE lead_id = $1 AND action = 'seller_closed'", [unowned],
    )).rows).toEqual([]);
    expect((await opPatch(unowned, { claim: true })).status).toBe(200);
    expect(await row(unowned)).toMatchObject({ status: 'new', operator_id: op });
    const claimed = await opPatch(unowned, { status: 'contacted' });
    expect(claimed.status, JSON.stringify(claimed.json)).toBe(200);
    expect(claimed.json).toMatchObject({ changed: true, lead: { status: 'contacted' } });
    expect(await row(unowned)).toMatchObject({ status: 'contacted', operator_id: op });
    expect(await events(unowned)).toEqual([
      { partner_id: op, actor_kind: 'partner_user', actor_user_id: opUser, from: 'new', to: 'contacted', via: 'site' },
    ]);
    // «Отказ» продавец ставит только с причиной (этап 3а) — и с ней чужая заявка «не найдена», как раньше.
    expect((await opPatch(mine, { status: 'lost' })).status).toBe(422);
    expect((await opPatch(mine, { status: 'lost', lostReason: 'seats' })).status).toBe(404);
    expect((await row(mine)).status).toBe('contacted');
    // Заметка без статуса — пишется, события смены нет.
    const note = await opPatch(foreign, { notes: 'перезвонить в среду' });
    expect(note.status).toBe(200);
    expect(note.json.changed).toBe(false);
    expect((await pool.query<{ notes: string }>(`SELECT notes FROM leads WHERE id = $1`, [foreign])).rows[0].notes).toBe('перезвонить в среду');
    expect(await events(foreign)).toEqual([]);

    // Гид закрывает свою заявку «Отказ» — дверь, поток и запись вместе (этап 3а):
    // без причины не принимается; причина на стороне клиента записана в заявку и журнал,
    // а человеку ничего не уходит — и гиду так и сказано.
    expect((await guidePatch(mine, { status: 'lost' })).status).toBe(422);
    expect((await row(mine)).status).toBe('contacted');
    const closedByGuide = await guidePatch(mine, { status: 'lost', lostReason: 'client_declined' });
    expect(closedByGuide.status, JSON.stringify(closedByGuide.json)).toBe(200);
    expect(closedByGuide.json).toMatchObject({ changed: true, data: { id: mine, status: 'lost' } });
    expect((closedByGuide.json as { tourist?: string | null }).tourist).toMatch(/^Туристу ничего не отправлено: причина на стороне клиента/);
    const closedRow = (await pool.query<{ status: string; lost_reason: string | null }>(
      `SELECT status, lost_reason FROM leads WHERE id = $1`, [mine],
    )).rows[0];
    expect(closedRow).toEqual({ status: 'lost', lost_reason: 'client_declined' });
    const journal = await pool.query<{ actor: string; details: Record<string, unknown> }>(
      `SELECT actor, details FROM lead_activity_log WHERE lead_id = $1 AND action = 'seller_closed'`, [mine],
    );
    expect(journal.rows).toEqual([{ actor: 'partner', details: { reason: 'client_declined', via: 'site', from: 'contacted' } }]);
    expect((await pool.query(`SELECT 1 FROM answer_notices WHERE lead_id = $1::uuid`, [mine])).rowCount).toBe(0);
    // Чужая заявка этой дверью не закрылась и сообщения по ней нет.
    expect((await pool.query(`SELECT 1 FROM answer_notices WHERE lead_id = ANY($1::uuid[])`, [[foreign, unowned]])).rowCount).toBe(0);
  });

  it('заявка без адресата — только допущенному кабинету (14.11): список, карточка, предложение и смена статуса; допуск читается из базы при каждом входе', async () => {
    // До 14.11 заявки без адресата с именем и телефоном читал любой вошедший с
    // ролью оператора: роль и карточку партнёра даёт обычная регистрация
    // (is_public = FALSE). Допуск — partners.is_public, его ставит администратор.
    // Перепись доступа (lib/leads/unowned-access-census) — настоящими запросами:
    // снимок до посева и после; судим приросты, в базе есть аккаунты соседних сцен.
    const { runUnownedAccessCensus } = await import('@/lib/leads/unowned-access-census');
    const censusBefore = await runUnownedAccessCensus();
    const mkUser = async (email: string) => (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Кабинет', 'x', 'operator') RETURNING id`, [email],
    )).rows[0].id;
    const mkCard = async (userId_: string, slug: string, isPublic: boolean) => (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ($2, 'operator', '{}', FALSE, $3, $2, $1) RETURNING id`, [userId_, slug, isPublic],
    )).rows[0].id;
    const newcomerUser = await mkUser('pool-newcomer@example.com');
    const newcomer = await mkCard(newcomerUser, 'pool-newcomer', false);
    const shownUser = await mkUser('pool-shown@example.com');
    const shown = await mkCard(shownUser, 'pool-shown', true);
    const noCardUser = await mkUser('pool-nocard@example.com');
    const mkLead = async (name: string, phone: string, operatorId: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id) VALUES ($1, $2, 'Подберите тур', 'new', $3) RETURNING id::text AS id`,
      [name, phone, operatorId],
    )).rows[0].id;
    const free = await mkLead('Пул Ничья', '+79990140001', null);
    const ofNewcomer = await mkLead('Пул Новичку', '+79990140002', newcomer);
    const ofShown = await mkLead('Пул Витрине', '+79990140003', shown);
    const mine = [free, ofNewcomer, ofShown];
    // Вторая карточка не на витрине, без аккаунта, со своей заявкой: счёт заявок
    // «у карточек не на витрине» не должен совпадать со счётом у карточек на витрине.
    const silent = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('pool-silent', 'operator', '{}', FALSE, FALSE, 'pool-silent') RETURNING id`,
    )).rows[0].id;
    await mkLead('Пул Молчащей', '+79990140005', silent);

    // Три аккаунта: один на витрине, один с карточкой не на витрине, один без
    // карточки; одна заявка без адресата и две — у двух карточек не на витрине.
    const censusAfter = await runUnownedAccessCensus();
    const grew = (pick: (c: typeof censusAfter) => number) => pick(censusAfter) - pick(censusBefore);
    expect(grew((c) => c.accounts.accounts_total)).toBe(3);
    expect(grew((c) => c.accounts.admitted)).toBe(1);
    expect(grew((c) => c.accounts.own_card_not_shown)).toBe(1);
    expect(grew((c) => c.accounts.team_card_not_shown)).toBe(0);
    expect(grew((c) => c.accounts.no_card)).toBe(1);
    expect(grew((c) => c.accounts.closed_now)).toBe(2);
    expect(grew((c) => c.accounts.closed_registered_90d)).toBe(2);
    expect(grew((c) => c.unowned_leads.unowned_total)).toBe(1);
    expect(grew((c) => c.unowned_leads.unowned_30d)).toBe(1);
    expect(grew((c) => c.unowned_leads.leads_total)).toBe(4);
    expect(grew((c) => c.held_by_not_shown_cards.leads)).toBe(2);
    expect(grew((c) => c.held_by_not_shown_cards.cards)).toBe(2);
    // На умолчании колонки стоит допуск: два пути создания карточки её не называют.
    // Миграция, которая сделает умолчанием TRUE, откроет заявки без адресата всем новым карточкам.
    expect(censusAfter.new_card_default).toEqual({ column_default: 'false', shown_by_default: false });
    const byDefault = (await pool.query<{ is_public: boolean | null }>(
      `INSERT INTO partners (name, category, contact, slug) VALUES ('pool-by-default', 'operator', '{}', 'pool-by-default') RETURNING is_public`,
    )).rows[0];
    expect(byDefault.is_public).toBe(false);
    // Менеджер команды карточки не на витрине — своя группа: кабинет ему находит карточка команды.
    const managerUser = await mkUser('pool-manager@example.com');
    await pool.query(
      `INSERT INTO operator_members (partner_id, user_id, status, accepted_at) VALUES ($1, $2, 'active', NOW())`, [newcomer, managerUser],
    );
    const censusTeam = await runUnownedAccessCensus();
    expect(censusTeam.accounts.team_card_not_shown - censusAfter.accounts.team_card_not_shown).toBe(1);
    expect(censusTeam.accounts.no_card - censusAfter.accounts.no_card).toBe(0);

    const { NextRequest } = await import('next/server');
    const as = async <T,>(user: string, fn: () => Promise<T>): Promise<T> => {
      authAs.userId = user;
      authAs.role = 'operator';
      try { return await fn(); } finally { authAs.userId = userId; authAs.role = 'tourist'; }
    };
    const listOf = (user: string) => as(user, async () => {
      const { GET } = await import('@/app/api/leads/route');
      const res = await GET(new NextRequest('http://localhost/api/leads?limit=100') as unknown as NextRequest);
      const body = await res.json() as { leads: Array<{ id: string; phone: string }>; total: number; unowned_pool: string };
      expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
      // В базе сцены есть заявки соседних сцен — судим только свои три.
      return { ids: body.leads.map((l) => l.id).filter((id) => mine.includes(id)).sort(), pool: body.unowned_pool, phones: body.leads.map((l) => l.phone) };
    });
    const cardOf = (user: string, id: string) => as(user, async () => {
      const { GET } = await import('@/app/api/leads/[id]/route');
      const res = await GET(new NextRequest(`http://localhost/api/leads/${id}`) as unknown as NextRequest, { params: Promise.resolve({ id }) });
      return { status: res.status, body: await res.json() as { lead?: { name?: string; phone?: string; contact_hidden?: boolean } } };
    });
    const proposalOf = (user: string, id: string) => as(user, async () => {
      const { GET } = await import('@/app/api/leads/[id]/proposal/route');
      const res = await GET(new NextRequest(`http://localhost/api/leads/${id}/proposal`) as unknown as NextRequest, { params: Promise.resolve({ id }) });
      return { status: res.status, body: await res.json() as { error?: string } };
    });
    const patchAs = (user: string, id: string) => as(user, async () => {
      const { PATCH } = await import('@/app/api/leads/[id]/route');
      const res = await PATCH(new NextRequest(`http://localhost/api/leads/${id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'contacted' }),
      }) as unknown as NextRequest, { params: Promise.resolve({ id }) });
      return res.status;
    });
    const claimAs = (user: string, id: string) => as(user, async () => {
      const { PATCH } = await import('@/app/api/leads/[id]/route');
      const res = await PATCH(new NextRequest(`http://localhost/api/leads/${id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ claim: true }),
      }) as unknown as NextRequest, { params: Promise.resolve({ id }) });
      return res.status;
    });
    const freeRow = async () => (await pool.query<{ status: string; operator_id: string | null }>(
      `SELECT status, operator_id::text AS operator_id FROM leads WHERE id = $1`, [free],
    )).rows[0];

    // Кабинет после регистрации (не на витрине): только адресованная ему заявка.
    const n1 = await listOf(newcomerUser);
    expect(n1.ids).toEqual([ofNewcomer]);
    expect(n1.pool).toBe('closed');
    expect(n1.phones).not.toContain('+79990140001');
    expect((await cardOf(newcomerUser, free)).status).toBe(404);
    expect((await cardOf(newcomerUser, ofNewcomer)).body.lead?.phone).toBe('+79990140002');
    // «Лид не найден» — а не «предложение ещё не сформировано»: ответ не выдаёт, что заявка есть.
    expect(await proposalOf(newcomerUser, free)).toMatchObject({ status: 404, body: { error: 'Лид не найден' } });
    expect(await patchAs(newcomerUser, free)).toBe(404);
    expect(await freeRow()).toEqual({ status: 'new', operator_id: null });

    // Роль оператора без карточки партнёра: ничего.
    const c1 = await listOf(noCardUser);
    expect(c1.ids).toEqual([]);
    expect(c1.pool).toBe('closed');
    expect(c1.phones).toEqual([]);
    expect((await cardOf(noCardUser, free)).status).toBe(404);
    expect(await patchAs(noCardUser, free)).toBe(404);
    expect(await freeRow()).toEqual({ status: 'new', operator_id: null });

    // Кабинет на витрине: своя и ничейная, чужой нет. Ничейная — без имени и
    // телефона, пока кабинет её не взял (слово владельца 14.11 «скрывать до взятия»);
    // предложение по ней не открывается.
    const { HIDDEN_NAME } = await import('@/lib/leads/unclaimed-contact');
    const { CLAIM_FIRST_TEXT } = await import('@/lib/leads/ownership');
    const s1 = await listOf(shownUser);
    expect(s1.ids).toEqual([free, ofShown].sort());
    expect(s1.pool).toBe('open');
    expect(s1.phones).not.toContain('+79990140001');
    expect(s1.phones).toContain('+79990140003');
    const hiddenCard = await cardOf(shownUser, free);
    expect(hiddenCard.status).toBe(200);
    expect(hiddenCard.body.lead).toMatchObject({ name: HIDDEN_NAME, phone: '', contact_hidden: true });
    expect(JSON.stringify(hiddenCard.body)).not.toContain('Пул Ничья');
    expect(JSON.stringify(hiddenCard.body)).not.toContain('+79990140001');
    expect(await proposalOf(shownUser, free)).toMatchObject({ status: 409, body: { error: CLAIM_FIRST_TEXT } });
    expect((await cardOf(shownUser, ofShown)).body.lead).toMatchObject({ phone: '+79990140003', contact_hidden: false });
    expect((await cardOf(shownUser, ofNewcomer)).status).toBe(404);

    // Допуск читается из базы при каждом входе: администратор поставил карточку
    // на витрину — список открылся; снял — закрылся.
    await pool.query(`UPDATE partners SET is_public = TRUE WHERE id = $1`, [newcomer]);
    const n2 = await listOf(newcomerUser);
    expect(n2.ids).toEqual([free, ofNewcomer].sort());
    expect(n2.pool).toBe('open');
    await pool.query(`UPDATE partners SET is_public = FALSE WHERE id = $1`, [newcomer]);
    expect((await listOf(newcomerUser)).ids).toEqual([ofNewcomer]);
    await pool.query(`UPDATE partners SET is_public = NULL WHERE id = $1`, [newcomer]);
    expect((await listOf(newcomerUser)).pool).toBe('closed');
    // «Не записано» перепись считает так же, как дверь: не на витрине.
    const censusNull = await runUnownedAccessCensus();
    expect(censusNull.accounts.admitted).toBe(censusTeam.accounts.admitted);
    expect(censusNull.accounts.own_card_not_shown).toBe(censusTeam.accounts.own_card_not_shown);
    expect(censusNull.accounts.team_card_not_shown).toBe(censusTeam.accounts.team_card_not_shown);

    // «Взять заявку»: ничейная уходит кабинету, статус не меняется; имя и
    // телефон открыты ему, второму кабинету на витрине заявка больше не видна.
    await pool.query(`UPDATE partners SET is_public = TRUE WHERE id = $1`, [newcomer]);
    expect(await claimAs(shownUser, free)).toBe(200);
    expect(await freeRow()).toEqual({ status: 'new', operator_id: shown });
    expect((await cardOf(shownUser, free)).body.lead).toMatchObject({ name: 'Пул Ничья', phone: '+79990140001', contact_hidden: false });
    expect(await proposalOf(shownUser, free)).toMatchObject({ status: 404, body: { error: 'Предложение ещё не сформировано' } });
    expect((await cardOf(newcomerUser, free)).status).toBe(404);
    expect(await claimAs(newcomerUser, free)).toBe(404);
    expect((await listOf(newcomerUser)).ids).toEqual([ofNewcomer]);
    await pool.query(`UPDATE partners SET is_public = FALSE WHERE id = $1`, [newcomer]);

    // Дальше — как раньше: смена статуса взятой заявки.
    expect(await patchAs(shownUser, free)).toBe(200);
    expect(await freeRow()).toEqual({ status: 'contacted', operator_id: shown });
  });

  it('бронь рукой гида-продавца (#3211): по звонку и из заявки одной транзакцией; чужой тур, чужая и ничейная заявка — 404 и не тронуты; клиент в CRM; заявка уходит из «Входящих»', async () => {
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('manual-guide@example.com', 'Гид брони', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Гид брони', 'guide', '{}', TRUE, TRUE, 'manual-guide', $1) RETURNING id`, [guideUser],
    )).rows[0].id;
    const op = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Оператор чужой брони', 'operator', '{}', TRUE, TRUE, 'manual-op') RETURNING id`,
    )).rows[0].id;
    // Трёхдневный тур: общая вставка пишет конец брони, а не один день.
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants, is_active, is_published, multi_day_count)
       VALUES ($1, 'Тур гида по звонку', 12000, 'per_person', 6, TRUE, TRUE, 3) RETURNING id::text AS id`, [guide],
    )).rows[0].id;
    const foreignTour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур чужого оператора', 9000, 10, TRUE, TRUE) RETURNING id::text AS id`, [op],
    )).rows[0].id;
    const lead = async (operatorId: string | null, phone: string) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data)
       VALUES ('Турист звонка', $2, 'Хотим втроём', 'new', $1, $3::jsonb) RETURNING id::text AS id`,
      [operatorId, phone, JSON.stringify({ source: 'mcp', tool: 'create_booking_request', tour_id: Number(tour), date: '2027-07-26', participants: 3 })],
    )).rows[0].id;
    const mine = await lead(guide, '+79990200001');
    const foreign = await lead(op, '+79990200002');
    const unowned = await lead(null, '+79990200003');

    const { NextRequest } = await import('next/server');
    const asGuide = async <T,>(fn: () => Promise<T>): Promise<T> => {
      authAs.userId = guideUser;
      authAs.role = 'guide';
      try { return await fn(); } finally { authAs.userId = userId; authAs.role = 'tourist'; }
    };
    const post = (body: Record<string, unknown>) => asGuide(async () => {
      const { POST } = await import('@/app/api/guide/own/bookings/route');
      const res = await POST(new NextRequest('http://localhost/api/guide/own/bookings', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      }) as unknown as NextRequest);
      return { status: res.status, json: await res.json() as { data?: { id: string; lead_id: string | null }; error?: string } };
    });
    const bookingsCount = async () => Number((await pool.query(`SELECT count(*) FROM operator_bookings WHERE operator_tour_id = ANY($1::bigint[])`, [[tour, foreignTour]])).rows[0].count);

    // «Свои туры»: заявка — с тем, что записала дверь заявки, без броней.
    const ownBefore = await asGuide(async () => {
      const { GET } = await import('@/app/api/guide/own/route');
      return (await (await GET(new NextRequest('http://localhost/api/guide/own') as unknown as NextRequest)).json()) as { data: { leads: Array<Record<string, unknown>> } };
    });
    expect(ownBefore.data.leads).toHaveLength(1);
    expect(ownBefore.data.leads[0]).toMatchObject({ id: mine, people: 3, tour_id: tour, requested_date: '2027-07-26', bookings: [] });

    // По звонку: подтверждённая, без оплаты, цена тура × люди, конец трёхдневной брони записан.
    const call = await post({ operator_tour_id: Number(tour), booking_date: '2027-08-02', participants: 2, tourist_name: 'Иван', tourist_phone: '+79990200009', payment_status: 'paid' });
    expect(call.status, JSON.stringify(call.json)).toBe(201);
    const callRow = (await pool.query(
      `SELECT booking_status, payment_status, payment_method, created_via, final_price::numeric::int AS final_price,
              end_date::text AS end_date, lead_id FROM operator_bookings WHERE id = $1`, [call.json.data!.id],
    )).rows[0];
    expect(callRow).toEqual({
      booking_status: 'confirmed', payment_status: 'pending', payment_method: null, created_via: 'direct_contact',
      final_price: 24000, end_date: '2027-08-04', lead_id: null,
    });

    // Чужой тур, чужая и ничейная заявка — 404, ни брони, ни правки заявки.
    const before = await bookingsCount();
    expect((await post({ operator_tour_id: Number(foreignTour), booking_date: '2027-08-02', participants: 1 })).status).toBe(404);
    for (const id of [foreign, unowned]) {
      const r = await post({ operator_tour_id: Number(tour), booking_date: '2027-07-26', participants: 3, lead_id: id });
      expect(r.status, id).toBe(404);
      expect(r.json.error).toBe('Заявка не найдена среди ваших');
    }
    expect(await bookingsCount()).toBe(before);
    const leadRow = async (id: string) => (await pool.query<{ status: string; operator_id: string | null }>(
      `SELECT status, operator_id::text AS operator_id FROM leads WHERE id = $1`, [id],
    )).rows[0];
    expect(await leadRow(foreign)).toEqual({ status: 'new', operator_id: op });
    expect(await leadRow(unowned)).toEqual({ status: 'new', operator_id: null });

    // Из своей заявки: бронь помнит заявку, заявка «Договорились», событие от гида.
    const { loadInbox } = await import('@/lib/crm/inbox');
    const waitingLeads = async () => (await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 })).items.filter((i) => i.kind === 'lead').map((i) => i.id);
    expect(await waitingLeads()).toEqual([mine]);
    const fromLead = await post({ operator_tour_id: Number(tour), booking_date: '2027-07-26', participants: 3, tourist_name: 'Турист звонка', tourist_phone: '+79990200001', lead_id: mine });
    expect(fromLead.status, JSON.stringify(fromLead.json)).toBe(201);
    expect(fromLead.json.data!.lead_id).toBe(mine);
    expect((await pool.query(`SELECT lead_id::text AS lead_id FROM operator_bookings WHERE id = $1`, [fromLead.json.data!.id])).rows[0].lead_id).toBe(mine);
    expect(await leadRow(mine)).toEqual({ status: 'converted', operator_id: guide });
    const ev = (await pool.query(
      `SELECT partner_id::text AS partner_id, actor_user_id::text AS actor, payload->>'from' AS "from", payload->>'to' AS "to", payload->>'booking_id' AS booking
         FROM crm_events WHERE source_kind = 'lead' AND source_id = $1 AND kind = 'status_change'`, [mine],
    )).rows;
    expect(ev).toEqual([{ partner_id: guide, actor: guideUser, from: 'new', to: 'converted', booking: fromLead.json.data!.id }]);
    // Заявка ушла из «Входящих»; подтверждённые брони там не ждут ответа.
    expect(await waitingLeads()).toEqual([]);
    const inbox = await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 });
    expect(inbox.failed).toEqual([]);
    expect(inbox.items.filter((i) => i.kind === 'operator_booking')).toEqual([]);
    // Клиенты в CRM гида — обе брони.
    const links = (await pool.query(
      `SELECT source_id FROM crm_contact_links WHERE partner_id = $1 AND source_kind = 'operator_booking' ORDER BY source_id`, [guide],
    )).rows.map((r) => String(r.source_id));
    expect(links).toEqual([call.json.data!.id, fromLead.json.data!.id].sort());
    // Под заявкой в «Своих турах» — её бронь.
    const ownAfter = await asGuide(async () => {
      const { GET } = await import('@/app/api/guide/own/route');
      return (await (await GET(new NextRequest('http://localhost/api/guide/own') as unknown as NextRequest)).json()) as { data: { leads: Array<{ id: string; bookings: unknown[] }> } };
    });
    expect(ownAfter.data.leads.find((l) => l.id === mine)?.bookings).toEqual([
      { id: fromLead.json.data!.id, booking_date: '2027-07-26', booking_status: 'confirmed' },
    ]);
  });

  it('повтор того же статуса — не новое действие: двери оператора и гида подтверждают и отменяют дважды — письмо, push, Telegram, места и возврат по разу, ответ changed:false, время и причина отмены первые; из отменённой в подтверждённую — 409 (29.10)', async () => {
    // Второе нажатие (двойной клик, повтор кнопки в чате) раньше слало
    // туристу второе письмо «подтверждено» и переписывало время и причину
    // отмены, которые турист уже получил. Правило одно на две двери
    // (lib/bookings/owner-status) — здесь обеими, на настоящей базе.
    const { NextRequest } = await import('next/server');
    const seller = async (tag: string, category: 'operator' | 'guide') => {
      const user = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, 'x', $3) RETURNING id`,
        [`repeat-${tag}@example.com`, `Продавец ${tag}`, category],
      )).rows[0].id;
      const partner = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
         VALUES ($1, $2, '{}', TRUE, TRUE, $3, $4) RETURNING id`,
        [`Продавец ${tag}`, category, `repeat-${tag}`, user],
      )).rows[0].id;
      const tour = (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
         VALUES ($1, $2, 8000, 6, TRUE, TRUE) RETURNING id`, [partner, `Тур повтора ${tag}`],
      )).rows[0].id;
      const tourist = await freshTourist(`repeat-${tag}`);
      const booking = (await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_email, booking_status, final_price)
         VALUES ($1, CURRENT_DATE + 15, 2, $2, 'Турист повтора', $3, 'new', 16000) RETURNING id::text AS id`,
        [tour, tourist, `erase-repeat-${tag}@example.com`],
      )).rows[0].id;
      return { user, partner, tour, tourist, booking, role: category };
    };
    const call = async (s: { user: string; role: 'operator' | 'guide'; booking: string }, body: Record<string, unknown>) => {
      authAs.userId = s.user;
      authAs.role = s.role;
      try {
        const url = s.role === 'operator' ? `http://localhost/api/hub/operator/bookings/${s.booking}` : `http://localhost/api/guide/own/bookings/${s.booking}`;
        const { PATCH } = s.role === 'operator'
          ? await import('@/app/api/hub/operator/bookings/[id]/route')
          : await import('@/app/api/guide/own/bookings/[id]/route');
        const res = await PATCH(new NextRequest(url, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }) as unknown as NextRequest, { params: Promise.resolve({ id: s.booking }) });
        return { status: res.status, json: await res.json() as { changed?: boolean; tourist_notice?: string | null; error?: string } };
      } finally {
        authAs.userId = userId;
        authAs.role = 'tourist';
      }
    };
    const sent = (id: string) => ({
      mail: touristOut.mail.filter((m) => m.bookingId === id).map((m) => m.subject.split(':')[0]),
      tgConfirmed: touristOut.tgConfirmed.filter((x) => x === id).length,
      tgCancelled: touristOut.tgCancelled.filter((x) => x === id).length,
    });
    const row = async (id: string) => (await pool.query<{ booking_status: string; reason: string | null; cancelled_at: string | null; updated_at: string }>(
      `SELECT booking_status, cancellation_reason AS reason, cancelled_at::text AS cancelled_at, updated_at::text AS updated_at
         FROM operator_bookings WHERE id = $1`, [id],
    )).rows[0];

    for (const s of [await seller('op', 'operator'), await seller('guide', 'guide')]) {
      const pushesBefore = touristOut.push.filter((u) => u === s.tourist).length;

      // Подтверждение — письмо, Telegram и push туристу, событие в ленте.
      const first = await call(s, { booking_status: 'confirmed' });
      expect(first.status, `${s.role}: ${JSON.stringify(first.json)}`).toBe(200);
      expect(first.json).toMatchObject({ changed: true, tourist_notice: 'sent' });
      const confirmedRow = await row(s.booking);
      // Повтор — 200 «уже», но туристу ничего, и строка не переписана.
      const again = await call(s, { booking_status: 'confirmed' });
      expect(again.status, s.role).toBe(200);
      expect(again.json, s.role).toMatchObject({ changed: false, tourist_notice: null });
      expect(await row(s.booking), s.role).toEqual(confirmedRow);
      expect(sent(s.booking), s.role).toEqual({ mail: ['Бронирование подтверждено'], tgConfirmed: 1, tgCancelled: 0 });
      expect(touristOut.push.filter((u) => u === s.tourist).length - pushesBefore, s.role).toBe(1);

      // Турист оплатил подтверждённую бронь: деньги удержаны, места выкуплены
      // (две из четырёх на дату — его).
      await pool.query(`UPDATE operator_bookings SET payment_status = 'paid', paid_at = NOW() WHERE id = $1`, [s.booking]);
      await pool.query(
        `INSERT INTO tour_payments (booking_id, operator_id, retail_amount, net_amount, commission_amount, commission_rate, status)
         VALUES ($1, $2, 16000, 14400, 1600, 10, 'HELD')`, [s.booking, s.partner],
      );
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, booked_slots) VALUES ($1, CURRENT_DATE + 15, 6, 4)`, [s.tour],
      );
      const money = async () => (await pool.query<{ refund_due: string | null; updated_at: string; booked: number }>(
        `SELECT tp.refund_due::text AS refund_due, tp.updated_at::text AS updated_at,
                (SELECT booked_slots FROM tour_availability WHERE operator_tour_id = $2) AS booked
           FROM tour_payments tp WHERE tp.booking_id = $1`, [s.booking, s.tour],
      )).rows[0];

      // Отмена продавцом — 100% к возврату, места вернулись, письмо с причиной.
      const cancel = await call(s, { booking_status: 'cancelled', cancellation_reason: 'Закрыт подъезд к вулкану' });
      expect(cancel.status, `${s.role}: ${JSON.stringify(cancel.json)}`).toBe(200);
      expect(cancel.json.changed).toBe(true);
      const afterCancel = await money();
      expect(afterCancel).toMatchObject({ booked: 2 });
      expect(Number(afterCancel.refund_due)).toBe(16000);
      const cancelledRow = await row(s.booking);
      expect(cancelledRow).toMatchObject({ booking_status: 'cancelled', reason: 'Закрыт подъезд к вулкану' });

      // Вторая отмена с другой причиной: туристу ничего, места и возврат не
      // тронуты, время и причина — те, что турист получил.
      const cancelAgain = await call(s, { booking_status: 'cancelled', cancellation_reason: 'Другая причина' });
      expect(cancelAgain.status, s.role).toBe(200);
      expect(cancelAgain.json, s.role).toMatchObject({ changed: false, tourist_notice: null });
      expect(await money(), s.role).toEqual(afterCancel);
      expect(await row(s.booking), s.role).toEqual(cancelledRow);
      expect(sent(s.booking), s.role).toEqual({ mail: ['Бронирование подтверждено', 'Бронирование отменено'], tgConfirmed: 1, tgCancelled: 1 });

      // Из отменённой обратно — 409, как было.
      expect((await call(s, { booking_status: 'confirmed' })).status, s.role).toBe(409);
      expect((await row(s.booking)).booking_status).toBe('cancelled');

      // Лента клиента: по событию на настоящую смену, с каналом.
      const events = await pool.query<{ from: string; to: string; via: string }>(
        `SELECT payload->>'from' AS from, payload->>'to' AS to, payload->>'via' AS via
           FROM crm_events WHERE source_kind = 'operator_booking' AND source_id = $1 AND kind = 'status_change' ORDER BY id`,
        [s.booking],
      );
      expect(events.rows, s.role).toEqual([
        { from: 'new', to: 'confirmed', via: 'site' },
        { from: 'confirmed', to: 'cancelled', via: 'site' },
      ]);
    }
  });

  it('«Написать» с карточки тура гида: собеседник записан гидом, и уведомление о сообщении находит карточку гида (29.10)', async () => {
    // До 29.10 собеседник записывался «оператором» всегда; уведомление искало
    // карточку оператора у гида и молча выходило — гид о сообщениях туриста
    // не знал.
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('chat-guide@example.com', 'Гид чата', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Гид чата', 'guide', '{}', TRUE, TRUE, 'chat-guide', $1) RETURNING id`, [guideUser],
    )).rows[0].id;
    const tourist = await freshTourist('chat-guide');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    authAs.userId = tourist;
    authAs.role = 'tourist';
    try {
      const { NextRequest } = await import('next/server');
      const { POST } = await import('@/app/api/chat/conversations/route');
      const res = await POST(new NextRequest('http://localhost/api/chat/conversations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operatorPartnerId: guide, subject: 'Авторский тур', message: 'Есть места на субботу?' }),
      }) as unknown as NextRequest);
      const json = (await res.json()) as { data?: { conversationId: string }; details?: string };
      expect(res.status, json.details ?? '').toBe(201);
      const members = await pool.query<{ user_id: string; role: string }>(
        `SELECT user_id::text AS user_id, role FROM conversation_participants WHERE conversation_id = $1 ORDER BY role`,
        [json.data?.conversationId],
      );
      expect(members.rows).toEqual([{ user_id: guideUser, role: 'guide' }, { user_id: tourist, role: 'tourist' }]);
      // Карточка гида найдена: дальше уведомление упирается в отсутствие
      // мессенджеров у этой карточки и говорит это её номером.
      const logged = errSpy.mock.calls.flat().map(String).join('\n');
      expect(logged).toContain(`у партнёра ${guide} нет ни MAX, ни Telegram`);
      expect(logged).not.toContain('нет карточки категории');
    } finally {
      errSpy.mockRestore();
      authAs.userId = userId;
      authAs.role = 'tourist';
    }
  });

  it('бронь кнопкой в чате гида (29.10): вопрос, затем «Да» — два одновременных «Да» дают одну смену и одно письмо; «Не надо», истёкший вопрос и чужая карточка чата — бронь не тронута; причина отклонения доходит до брони; CHECK отвергают несогласованные строки; бронь тура оператора гиду команды недоступна', async () => {
    const { handleOwnerPress, captureOwnerReason } = await import('@/lib/bookings/chat-owner-action');
    const { findPartnerByChat } = await import('@/lib/kuzmich/operator-chat');
    const CHAT = 931_001;
    const PRESSER = 931_501;
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('chat-action-guide@example.com', 'Гид кнопок', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    // Гид со своим туром и в команде оператора: свой тур — его, тур оператора — нет.
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, guide_operator_id, max_chat_id, max_owner_user_id)
       VALUES ('Гид кнопок', 'guide', '{}', $1, $2, $3, $4) RETURNING id`,
      [guideUser, operatorId, CHAT, PRESSER],
    )).rows[0].id;
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур кнопок гида', 9000, 6, TRUE, TRUE) RETURNING id`, [guide],
    )).rows[0].id;
    const booking = async (tourId: string | number, email: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, tourist_name, tourist_email, booking_status, final_price)
       VALUES ($1, CURRENT_DATE + 9, 2, 'Турист кнопок', $2, 'new', 18000) RETURNING id::text AS id`, [tourId, email],
    )).rows[0].id;
    const twice = await booking(tour, 'chat-action-twice@example.com');
    const declined = await booking(tour, 'chat-action-decline@example.com');
    const stale = await booking(tour, null);
    const foreign = await booking(tourId, 'chat-action-foreign@example.com');
    const press = (payload: string, presserId = PRESSER) => handleOwnerPress({
      channel: 'max', chatId: CHAT, privateChat: true, presserId, payload,
    });
    const actionIdOf = (reply: { buttons: Array<Array<{ payload: string }>> }, prefix: string) => {
      const p = reply.buttons.flat().map((b) => b.payload).find((x) => x.startsWith(prefix));
      if (!p) throw new Error(`нет кнопки ${prefix}: ${JSON.stringify(reply)}`);
      return p.slice(prefix.length);
    };
    const statusOf = async (id: string) => (await pool.query<{ s: string; r: string | null }>(
      `SELECT booking_status AS s, cancellation_reason AS r FROM operator_bookings WHERE id = $1`, [id],
    )).rows[0];
    const mails = (id: string) => touristOut.mail.filter((m) => m.bookingId === id).length;
    const actionsOf = async (subject: string) => (await pool.query<{ status: string }>(
      `SELECT status FROM partner_chat_actions WHERE subject_id = $1 ORDER BY created_at`, [subject],
    )).rows.map((r) => r.status);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Бронь тура оператора, в чьей команде гид, — «не найдена», строки нет.
      const alien = await press(`bk:c:${foreign}`);
      expect(alien.text).toContain(`Бронь №${foreign} не найдена среди ваших туров`);
      expect(await actionsOf(foreign)).toEqual([]);
      expect((await statusOf(foreign)).s).toBe('new');

      // Вопрос без ПД; до «Да» бронь не меняется.
      const ask = await press(`bk:c:${twice}`);
      expect(ask.text).toContain(`Подтвердить бронь №${twice} («Тур кнопок гида»`);
      expect(ask.text).not.toContain('Турист кнопок');
      expect((await statusOf(twice)).s).toBe('new');
      const id = actionIdOf(ask, 'oc:y:');
      // Нажал не тот, кто подключил чат, — ничего.
      expect((await press(`oc:y:${id}`, PRESSER + 1)).text).toContain('Кнопки брони и заявки нажимает тот, кто подключил этот чат');
      // Два «Да» одновременно: одна смена статуса, одно письмо.
      const [a, b] = await Promise.all([press(`oc:y:${id}`), press(`oc:y:${id}`)]);
      const texts = [a.text, b.text];
      expect(texts.filter((t) => t.startsWith(`Бронь №${twice} подтверждена. Туристу ушло письмо.`))).toHaveLength(1);
      expect(texts.filter((t) => /Уже выполняю|Уже нажато раньше/.test(t))).toHaveLength(1);
      expect((await statusOf(twice)).s).toBe('confirmed');
      expect(mails(twice)).toBe(1);
      expect(await actionsOf(twice)).toEqual(['done']);
      // Повтор после итога — прежний итог, письма нет.
      expect((await press(`oc:y:${id}`)).text).toBe(`Уже нажато раньше. Бронь №${twice} подтверждена. Туристу ушло письмо.`);
      expect(mails(twice)).toBe(1);
      // Лента клиента знает канал.
      const ev = await pool.query<{ via: string | null; actor: string | null }>(
        `SELECT payload->>'via' AS via, actor_user_id::text AS actor FROM crm_events
          WHERE source_kind = 'operator_booking' AND source_id = $1 AND kind = 'status_change'`, [twice],
      );
      expect(ev.rows).toEqual([{ via: 'max', actor: guideUser }]);

      // «Отклонить»: сначала причина, «Да» без неё не исполняется.
      const decline = await press(`bk:x:${declined}`);
      expect(decline.text).toContain('Напишите одним сообщением причину');
      const declineId = actionIdOf(decline, 'oc:x:');
      expect((await press(`oc:y:${declineId}`)).text).toContain('Сначала напишите причину');
      expect((await statusOf(declined)).s).toBe('new');
      const lookup = await findPartnerByChat('max', CHAT);
      if (lookup.outcome !== 'found') throw new Error('карточка чата не найдена');
      const q = await captureOwnerReason({ channel: 'max', chatId: CHAT, partner: lookup.partner, text: 'Перевал закрыт <снег>' });
      expect(q?.text).toContain('Причина для туриста: «Перевал закрыт &lt;снег&gt;»');
      expect(await captureOwnerReason({ channel: 'max', chatId: CHAT, partner: lookup.partner, text: 'второе сообщение' })).toBeNull();
      const done = await press(`oc:y:${actionIdOf(q!, 'oc:y:')}`);
      expect(done.text).toBe(`Бронь №${declined} отклонена. Туристу ушло письмо с причиной.`);
      expect(await statusOf(declined)).toEqual({ s: 'cancelled', r: 'Перевал закрыт <снег>' });
      expect(mails(declined)).toBe(1);

      // «Не надо», затем «Да» — бронь не тронута.
      const askStale = await press(`bk:c:${stale}`);
      const staleId = actionIdOf(askStale, 'oc:y:');
      expect((await press(`oc:x:${staleId}`)).text).toBe(`Хорошо, бронь №${stale} без изменений.`);
      expect((await press(`oc:y:${staleId}`)).text).toContain('Это действие отменено');
      expect((await statusOf(stale)).s).toBe('new');
      // Новый вопрос заменяет прежний; истёкший — не исполняется.
      const first = actionIdOf(await press(`bk:c:${stale}`), 'oc:y:');
      const second = actionIdOf(await press(`bk:c:${stale}`), 'oc:y:');
      expect((await press(`oc:y:${first}`)).text).toContain('заменено следующей кнопкой');
      await pool.query(`UPDATE partner_chat_actions SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [second]);
      expect((await press(`oc:y:${second}`)).text).toContain('Вопрос устарел');
      expect((await statusOf(stale)).s).toBe('new');

      // Чат перепривязан к другой карточке гида — строка прежней не исполняется.
      const third = actionIdOf(await press(`bk:c:${stale}`), 'oc:y:');
      const otherUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('chat-action-other@example.com', 'Другой гид', 'x', 'guide') RETURNING id`,
      )).rows[0].id;
      const other = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, user_id, max_owner_user_id) VALUES ('Другой гид кнопок', 'guide', '{}', $1, $2) RETURNING id`,
        [otherUser, PRESSER],
      )).rows[0].id;
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price) VALUES ($1, 'Тур другого гида', 7000)`, [other],
      );
      await pool.query(`UPDATE partners SET max_chat_id = NULL WHERE id = $1`, [guide]);
      await pool.query(`UPDATE partners SET max_chat_id = $2 WHERE id = $1`, [other, CHAT]);
      expect((await press(`oc:y:${third}`)).text).toBe('Эта кнопка не из этого чата или устарела — ничего не изменено.');
      expect((await statusOf(stale)).s).toBe('new');
      expect(mails(stale)).toBe(0);

      // CHECK: несогласованная строка в таблицу не ложится.
      const bad = async (status: string, action: string, extra: { reason?: string | null; used?: boolean; outcome?: string | null; subject?: string } = {}) => {
        const err = await pool.query(
          `INSERT INTO partner_chat_actions (partner_id, channel, chat_id, subject_kind, subject_id, action, reason, status, outcome, expires_at, used_at)
           VALUES ($1, 'max', 931999, 'booking', $2, $3, $4, $5, $6::jsonb, NOW() + INTERVAL '5 minutes', CASE WHEN $7 THEN NOW() END)`,
          [guide, extra.subject ?? twice, action, extra.reason ?? null, status, extra.outcome ?? null, extra.used ?? false],
        ).then(() => null, (e: { code?: string }) => e.code);
        return err;
      };
      expect(await bad('ready', 'cancel')).toBe('23514');                 // отклонение без причины
      expect(await bad('awaiting_reason', 'confirm')).toBe('23514');       // причину ждёт только отклонение
      expect(await bad('done', 'confirm', { used: true })).toBe('23514');  // итог без outcome
      expect(await bad('ready', 'confirm', { used: true })).toBe('23514'); // нажато, а статус «вопрос»
      expect(await bad('ready', 'contacted')).toBe('23514');               // действие заявки над бронью
      expect(await bad('ready', 'confirm', { subject: 'abc' })).toBe('23514');
      // Согласованная — ложится (и вторая действующая в том же чате — нет).
      expect(await bad('ready', 'confirm')).toBeNull();
      expect(await bad('awaiting_reason', 'cancel')).toBe('23505');
    } finally {
      errSpy.mockRestore();
    }
  }, 60_000);

  it('удаление туриста: причина отклонения его брони кнопкой в чате гида — подпись и в журнале действия чата, как в брони; чужая причина и журнал гида остаются (ревью 29.10)', async () => {
    // Ревью: причина «Отклонить» из чата гида лежит дословно в трёх местах —
    // operator_bookings.cancellation_reason, crm_events.payload.reason и
    // partner_chat_actions.reason. Удаление туриста стирало первые две, а
    // третью — только по мессенджеру самого удаляемого (то есть гида), и
    // ответ говорил «стёрты». Отклонение — настоящей дверью чата.
    const { handleOwnerPress, captureOwnerReason } = await import('@/lib/bookings/chat-owner-action');
    const { findPartnerByChat } = await import('@/lib/kuzmich/operator-chat');
    const { ERASED_REASON } = await import('@/lib/account/erase');
    // Вне диапазона telegram_id стираемых туристов (freshTourist): совпадение
    // ключа не должно подменить проверку дороги по брони.
    const CHAT = 7_340_001;
    const PRESSER = 7_340_501;
    const uid = await freshTourist('chat-reason');
    const otherTourist = await freshTourist('chat-reason-other');
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('chat-reason-guide@example.com', 'Гид причин', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, max_chat_id, max_owner_user_id)
       VALUES ('Гид причин', 'guide', '{}', $1, $2, $3) RETURNING id`,
      [guideUser, CHAT, PRESSER],
    )).rows[0].id;
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур причин гида', 9000, 6, TRUE, TRUE) RETURNING id`, [guide],
    )).rows[0].id;
    // Свой телефон у каждого: у обоих туристов freshTourist один номер, и CRM
    // склеила бы их брони в одну карточку — не доказанно его (другая проверка).
    const booking = async (owner: string, days: number, phone: string) => (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_email, tourist_phone, booking_status, final_price)
       VALUES ($1, CURRENT_DATE + $3::int, 1, $2::uuid, 'Турист причин', 'chat-reason-' || $2::text || '@example.com', $4, 'new', 9000) RETURNING id::text AS id`,
      [tour, owner, days, phone],
    )).rows[0].id;
    const declined = await booking(uid, 9, '+79991117001');
    const keptNew = await booking(uid, -2, '+79991117001');
    const foreign = await booking(otherTourist, 9, '+79991117002');
    const press = (payload: string) => handleOwnerPress({ channel: 'max', chatId: CHAT, privateChat: true, presserId: PRESSER, payload });
    const actionIdOf = (reply: { buttons: Array<Array<{ payload: string }>> }, prefix: string) => {
      const p = reply.buttons.flat().map((b) => b.payload).find((x) => x.startsWith(prefix));
      if (!p) throw new Error(`нет кнопки ${prefix}: ${JSON.stringify(reply)}`);
      return p.slice(prefix.length);
    };
    const lookup = await findPartnerByChat('max', CHAT);
    if (lookup.outcome !== 'found') throw new Error('карточка чата не найдена');
    /** «Отклонить» → причина одним сообщением → вопрос; ответ на вопрос — «Да» или «Не надо». */
    const decline = async (bk: string, reason: string, yes: boolean) => {
      await press(`bk:x:${bk}`);
      const q = await captureOwnerReason({ channel: 'max', chatId: CHAT, partner: lookup.partner, text: reason });
      if (!q) throw new Error(`причина к брони ${bk} не принята`);
      return press(`oc:${yes ? 'y' : 'x'}:${actionIdOf(q, yes ? 'oc:y:' : 'oc:x:')}`);
    };
    const actions = async (bk: string) => (await pool.query<{ status: string; reason: string | null; outcome: unknown }>(
      `SELECT status, reason, outcome FROM partner_chat_actions WHERE subject_kind = 'booking' AND subject_id = $1 ORDER BY created_at`, [bk],
    )).rows;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const mine = 'У туриста диабет, по здоровью не может';
      expect((await decline(declined, mine, true)).text).toBe(`Бронь №${declined} отклонена. Туристу ушло письмо с причиной.`);
      // Причину написал, затем «Не надо»: бронь не тронута, а слова в строке остались.
      const mineAbandoned = 'Турист с переломом, думаю отклонить';
      expect((await decline(keptNew, mineAbandoned, false)).text).toBe(`Хорошо, бронь №${keptNew} без изменений.`);
      const theirs = 'Другой турист опоздал на сбор';
      expect((await decline(foreign, theirs, true)).text).toBe(`Бронь №${foreign} отклонена. Туристу ушло письмо с причиной.`);
      expect((await actions(declined)).map((a) => [a.status, a.reason])).toEqual([['done', mine]]);
      expect((await actions(keptNew)).map((a) => [a.status, a.reason])).toEqual([['cancelled', mineAbandoned]]);
      const doneOutcome = (await actions(declined))[0].outcome;

      const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      // Его слова — нигде; журнал действия гида (статус, итог) — на месте.
      expect((await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM partner_chat_actions WHERE reason ILIKE '%диабет%' OR reason ILIKE '%перелом%'`,
      )).rows[0].n).toBe(0);
      expect(await actions(declined)).toEqual([{ status: 'done', reason: ERASED_REASON, outcome: doneOutcome }]);
      expect((await actions(keptNew)).map((a) => [a.status, a.reason])).toEqual([['cancelled', ERASED_REASON]]);
      expect((await pool.query(`SELECT cancellation_reason, booking_status FROM operator_bookings WHERE id = $1`, [declined])).rows)
        .toEqual([{ cancellation_reason: ERASED_REASON, booking_status: 'cancelled' }]);
      // Чужая бронь и её причина — не его.
      expect((await actions(foreign)).map((a) => [a.status, a.reason])).toEqual([['done', theirs]]);
      expect((await pool.query(`SELECT cancellation_reason FROM operator_bookings WHERE id = $1`, [foreign])).rows)
        .toEqual([{ cancellation_reason: theirs }]);
      // Ответ правдив: стёрто всё, что о нём.
      expect(ok.json.kept).toEqual([]);
      expect(ok.json.unchecked).toEqual([]);
      expect(ok.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);
    } finally {
      errSpy.mockRestore();
    }
  }, 60_000);

  it('заявка кнопкой в чате гида (29.10, шаг 7): вопрос без ПД, два одновременных «Да» — одна смена и одно событие ленты от гида с каналом max; заявка уходит из ждущих «Входящих»; чужая и ничейная — «не найдена», не тронуты и строки нет; повтор — «уже»; CHECK держит род заявки', async () => {
    const { handleOwnerPress, OWNER_ACTION_TEXT } = await import('@/lib/bookings/chat-owner-action');
    const { findPartnerByChat } = await import('@/lib/kuzmich/operator-chat');
    const { loadInbox } = await import('@/lib/crm/inbox');
    const { cabinetSectionFor, handleCabinetPress } = await import('@/lib/chat-cabinet/service');
    const { cabinetPayload } = await import('@/lib/chat-cabinet/payload');
    const payloadsOf = (scr: { rows: ReadonlyArray<ReadonlyArray<object>> }) =>
      scr.rows.flat().flatMap((b) => ('payload' in b && typeof b.payload === 'string' ? [b.payload] : []));
    const CHAT = 932_001;
    const PRESSER = 932_501;
    const guideUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('chat-lead-guide@example.com', 'Гид заявок кнопкой', 'x', 'guide') RETURNING id`,
    )).rows[0].id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, max_chat_id, max_owner_user_id)
       VALUES ('Гид заявок кнопкой', 'guide', '{}', $1, $2, $3) RETURNING id`,
      [guideUser, CHAT, PRESSER],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур заявок гида', 9000, 6, TRUE, TRUE)`, [guide],
    );
    // Телефон и имя туриста — и в своих полях, и вписанные в свободный текст.
    const PHONE = '+79990200001';
    const lead = async (operator: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, desired_dates, group_size, route_title)
       VALUES ('Турист кнопки заявки', $2, 'перезвоните', 'new', $1, $3, 3, 'Пещеры у вулкана') RETURNING id::text AS id`,
      [operator, PHONE, `конец июля, звоните ${PHONE}`],
    )).rows[0].id;
    const mine = await lead(guide);
    const foreign = await lead(operatorId);
    const unowned = await lead(null);
    const press = (payload: string) => handleOwnerPress({ channel: 'max', chatId: CHAT, privateChat: true, presserId: PRESSER, payload });
    const actionIdOf = (reply: { buttons: Array<Array<{ payload: string }>> }, prefix: string) => {
      const p = reply.buttons.flat().map((b) => b.payload).find((x) => x.startsWith(prefix));
      if (!p) throw new Error(`нет кнопки ${prefix}: ${JSON.stringify(reply)}`);
      return p.slice(prefix.length);
    };
    const row = async (id: string) => (await pool.query<{ status: string; operator_id: string | null }>(
      `SELECT status, operator_id::text AS operator_id FROM leads WHERE id = $1`, [id],
    )).rows[0];
    const events = async (id: string) => (await pool.query<{ actor_kind: string; actor_user_id: string | null; from: string; to: string; via: string }>(
      `SELECT actor_kind, actor_user_id::text AS actor_user_id, payload->>'from' AS from, payload->>'to' AS to, payload->>'via' AS via
         FROM crm_events WHERE source_kind = 'lead' AND source_id = $1 AND kind = 'status_change' ORDER BY id`, [id],
    )).rows;
    const actionsOf = async (subject: string) => (await pool.query<{ status: string }>(
      `SELECT status FROM partner_chat_actions WHERE subject_kind = 'lead' AND subject_id = $1 ORDER BY created_at`, [subject],
    )).rows.map((r) => r.status);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Чужая (оператора) и ничейная — «не найдена»: скоуп гида ничейную не видит и не занимает.
      for (const id of [foreign, unowned]) {
        expect((await press(`ld:k:${id}`)).text, id).toBe(OWNER_ACTION_TEXT.leadNotFound);
        expect(await actionsOf(id)).toEqual([]);
      }
      expect(await row(foreign)).toEqual({ status: 'new', operator_id: operatorId });
      expect(await row(unowned)).toEqual({ status: 'new', operator_id: null });

      // «Входящие» кабинета в чате на настоящей базе: заявка ждёт строкой, в её карточке — кнопки ответа.
      const lookup = await findPartnerByChat('max', CHAT);
      if (lookup.outcome !== 'found') throw new Error('карточка чата не найдена');
      expect(lookup.partner.sellsTours).toBe(true);
      const itemPayload = cabinetPayload.item('lead', mine);
      expect(payloadsOf(await cabinetSectionFor(lookup.partner, 'max', 'inbox'))).toContain(itemPayload);
      const card = await handleCabinetPress({ channel: 'max', chatId: CHAT, privateChat: true, payload: itemPayload });
      expect(payloadsOf(card).filter((x) => x.startsWith('ld:'))).toEqual([`ld:k:${mine}`, `ld:w:${mine}`, `ld:l:${mine}`]);
      const waitingBefore = await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 });
      expect(waitingBefore.items.filter((i) => i.kind === 'lead').map((i) => i.id)).toEqual([mine]);

      // Вопрос: тур, люди, день — без имени, телефона, желаемых дат и комментария.
      const ask = await press(`ld:k:${mine}`);
      expect(ask.text).toContain('Отметить заявку «Пещеры у вулкана», 3 чел, от ');
      expect(ask.text).toContain(': «Связался»? Сейчас: «Новая — ждёт вашего ответа».');
      for (const pd of ['Турист кнопки заявки', PHONE, '9990200001', 'конец июля', 'перезвоните']) expect(ask.text).not.toContain(pd);
      expect((await row(mine)).status).toBe('new');
      const id = actionIdOf(ask, 'oc:y:');

      // Два «Да» одновременно: одна смена, одно событие — от человека карточки, с каналом.
      const [a, b] = await Promise.all([press(`oc:y:${id}`), press(`oc:y:${id}`)]);
      const texts = [a.text, b.text];
      expect(texts.filter((t) => t === 'Заявка отмечена: «Вы связались». Туристу ничего не отправлено.')).toHaveLength(1);
      expect(texts.filter((t) => /Уже выполняю|Уже нажато раньше/.test(t))).toHaveLength(1);
      expect(await row(mine)).toEqual({ status: 'contacted', operator_id: guide });
      expect(await events(mine)).toEqual([
        { actor_kind: 'partner_user', actor_user_id: guideUser, from: 'new', to: 'contacted', via: 'max' },
      ]);
      expect(await actionsOf(mine)).toEqual(['done']);
      expect((await press(`oc:y:${id}`)).text).toBe('Уже нажато раньше. Заявка отмечена: «Вы связались». Туристу ничего не отправлено.');
      expect(await events(mine)).toHaveLength(1);

      // Ответ снял заявку из ждущих «Входящих» — кнопок под ней больше нет.
      const waitingAfter = await loadInbox(guide, 'guide', guideUser, { unreadChat: async () => 0 });
      expect(waitingAfter.items.filter((i) => i.kind === 'lead')).toEqual([]);
      expect(payloadsOf(await cabinetSectionFor(lookup.partner, 'max', 'inbox'))).not.toContain(itemPayload);

      // Тот же статус — «уже», вопроса и строки нет; другой — второе событие.
      expect((await press(`ld:k:${mine}`)).text).toBe('Заявка уже отмечена: «Вы связались» — ничего не изменено.');
      expect(await actionsOf(mine)).toEqual(['done']);
      const won = await press(`ld:w:${mine}`);
      expect((await press(`oc:y:${actionIdOf(won, 'oc:y:')}`)).text).toBe('Заявка отмечена: «Договорились». Туристу ничего не отправлено.');
      expect((await events(mine)).map((e) => [e.from, e.to, e.via])).toEqual([['new', 'contacted', 'max'], ['contacted', 'converted', 'max']]);

      // «Не надо» — заявка без изменений.
      const lost = await press(`ld:l:${mine}`);
      expect((await press(`oc:x:${actionIdOf(lost, 'oc:x:')}`)).text).toBe('Хорошо, заявка без изменений.');
      expect((await row(mine)).status).toBe('converted');

      // «Отказ» — только с причиной (этап 3а): под вопросом причины, кнопки «Да» нет.
      const lostAsk = await press(`ld:l:${mine}`);
      const lostId = actionIdOf(lostAsk, 'oc:x:');
      const lostPayloads = lostAsk.buttons.flat().map((b) => b.payload).filter((x) => x.startsWith('oc:'));
      expect(lostPayloads).toEqual([...['s', 'w', 'd', 'g', 'o', 'n', 'c'].map((c) => `oc:r${c}:${lostId}`), `oc:x:${lostId}`]);
      for (const pd of ['Турист кнопки заявки', PHONE, '9990200001', 'конец июля', 'перезвоните']) expect(lostAsk.text).not.toContain(pd);
      // «Да» без причины (старая кнопка) заявку не закрывает: причина спрашивается ещё раз.
      expect((await press(`oc:y:${lostId}`)).text).toContain('Выберите причину — от неё зависит, что узнает турист.');
      expect((await row(mine)).status).toBe('converted');
      // Две причины одновременно: закрытие одно — одна причина в заявке, одна запись журнала, одно событие.
      const [r1, r2] = await Promise.all([press(`oc:rn:${lostId}`), press(`oc:rc:${lostId}`)]);
      const lostTexts = [r1.text, r2.text];
      expect(lostTexts.filter((t) => t.startsWith('Заявка отмечена: «Отказ». Туристу ничего не отправлено: причина на стороне клиента.'))).toHaveLength(1);
      expect(lostTexts.filter((t) => /Уже выполняю|Уже нажато раньше/.test(t))).toHaveLength(1);
      const closedLead = (await pool.query<{ status: string; lost_reason: string | null }>(
        `SELECT status, lost_reason FROM leads WHERE id = $1`, [mine],
      )).rows[0];
      expect(closedLead.status).toBe('lost');
      expect(['no_contact', 'client_declined']).toContain(closedLead.lost_reason);
      const closings = await pool.query<{ actor: string; details: Record<string, unknown> }>(
        `SELECT actor, details FROM lead_activity_log WHERE lead_id = $1 AND action = 'seller_closed'`, [mine],
      );
      expect(closings.rows).toEqual([{ actor: 'partner', details: { reason: closedLead.lost_reason, via: 'max', from: 'converted' } }]);
      // Причина клиента: строки сообщения туристу нет.
      expect((await pool.query(`SELECT 1 FROM answer_notices WHERE lead_id = $1::uuid`, [mine])).rowCount).toBe(0);
      // Строка действия несёт ту же причину, что заявка, и итог со словами для гида.
      const lostRow = (await pool.query<{ status: string; reason: string | null; outcome: { tourist?: string } }>(
        `SELECT status, reason, outcome FROM partner_chat_actions WHERE id = $1::uuid`, [lostId],
      )).rows[0];
      expect(lostRow).toMatchObject({ status: 'done', reason: closedLead.lost_reason });
      expect(lostRow.outcome.tourist).toMatch(/^Туристу ничего не отправлено: причина на стороне клиента/);
      expect((await events(mine)).map((e) => [e.from, e.to, e.via]).at(-1)).toEqual(['converted', 'lost', 'max']);

      // CHECK: действие брони над заявкой и заявка не uuid — не ложатся; согласованная — ложится.
      const put = async (action: string, subject: string) => pool.query(
        `INSERT INTO partner_chat_actions (partner_id, channel, chat_id, subject_kind, subject_id, action, status, expires_at)
         VALUES ($1, 'telegram', 932999, 'lead', $2, $3, 'ready', NOW() + INTERVAL '5 minutes')`,
        [guide, subject, action],
      ).then(() => null, (e: { code?: string }) => e.code);
      expect(await put('confirm', mine)).toBe('23514');
      expect(await put('contacted', '501')).toBe('23514');
      expect(await put('lost', mine)).toBeNull();
    } finally {
      errSpy.mockRestore();
    }
  }, 60_000);

  it('удаление: причина отмены словами самого туриста («ковид») стирается в брони, журнале статусов и ленте CRM; комментарий оператора к подтверждению — подпись (#2327, пятый круг)', async () => {
    // Ревью: cancelBooking писал причину туриста дословно в booking_logs.comment
    // («… — оплаты не было»), а ответ говорил «стёрты». Отмена — настоящим
    // cancelBooking, как её зовут POST /api/bookings/[id]/cancel и PATCH /api/bookings/[id].
    const uid = await freshTourist('self-cancel');
    const opUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Оператор журнала', 'x', 'operator') RETURNING id`,
      [`erase-oplog-${uid}@example.com`],
    )).rows[0].id;
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, user_id)
       VALUES ('Оператор журнала', 'operator', '{}', TRUE, TRUE, $2, $1) RETURNING id`,
      [opUser, `erase-oplog-${uid.slice(0, 8)}`],
    )).rows[0].id;
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, 'Тур журнала', 5000, 10, TRUE, TRUE) RETURNING id`, [partner],
    )).rows[0].id;
    const bk = String((await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE + 12, 1, $2, 'Иван', '+79991119900', 'new') RETURNING id`, [tour, uid],
    )).rows[0].id);
    const { confirmBooking, cancelBooking } = await import('@/lib/bookings/booking.service');
    await confirmBooking(bk, opUser, 'Подтверждаю: у туриста астма, место у прохода');
    const reason = 'У меня ковид, лежу в больнице';
    await cancelBooking(bk, uid, 'tourist', reason);

    // До удаления причина лежит дословно в трёх местах.
    expect((await pool.query(`SELECT cancellation_reason FROM operator_bookings WHERE id = $1`, [bk])).rows)
      .toEqual([{ cancellation_reason: reason }]);
    const logsBefore = (await pool.query<{ to_status: string; comment: string }>(
      `SELECT to_status, comment FROM booking_logs WHERE booking_id = $1 ORDER BY created_at, to_status`, [bk],
    )).rows;
    expect(logsBefore.map((l) => l.to_status)).toEqual(['confirmed', 'cancelled']);
    expect(logsBefore[1].comment).toBe(`${reason} — оплаты не было`);
    const leaks = async () => (await pool.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM booking_logs WHERE booking_id = $1 AND (comment ILIKE '%ковид%' OR comment ILIKE '%астма%'))
            + (SELECT count(*) FROM operator_bookings WHERE id = $1 AND cancellation_reason ILIKE '%ковид%')
            + (SELECT count(*) FROM crm_events WHERE source_kind = 'operator_booking' AND source_id = $1::text
                 AND (payload::text ILIKE '%ковид%' OR payload::text ILIKE '%астма%' OR title ILIKE '%ковид%')) AS n`,
      [bk],
    )).rows[0].n;
    expect(Number(await leaks())).toBeGreaterThanOrEqual(3);

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const { ERASED_REASON, ERASED_COMMENT } = await import('@/lib/account/erase');
    expect(Number(await leaks())).toBe(0);
    expect((await pool.query(`SELECT cancellation_reason, booking_status FROM operator_bookings WHERE id = $1`, [bk])).rows)
      .toEqual([{ cancellation_reason: ERASED_REASON, booking_status: 'cancelled' }]);
    expect((await pool.query(
      `SELECT to_status, comment FROM booking_logs WHERE booking_id = $1 ORDER BY created_at, to_status`, [bk],
    )).rows).toEqual([{ to_status: 'confirmed', comment: ERASED_COMMENT }, { to_status: 'cancelled', comment: ERASED_REASON }]);
    // Ответ правдив: его слова не названы «заметками оператора» — их нет.
    expect(ok.json.kept).toEqual([]);
    expect(ok.json.unchecked).toEqual([]);
    expect(ok.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);
    expect(ok.json.message).not.toContain('заметки оператора');
  });

  it('удаление: его аренда снаряжения со сроком впереди и живая бронь жилья держат (409) словами; прошедший срок без отметки возврата и заявка без ответа дольше 48 часов — нет (#2327, пятый круг и круг 9)', async () => {
    // Ревью пятого круга: собственная аренда туриста и его предстоящая бронь
    // жилья пропускали удаление, и прокат с хозяином теряли его телефон.
    // Круг 9: держать удаление бессрочно тем, что решает прокат, нельзя —
    // выданное с прошедшим сроком отмечает возвращённым только прокат, а
    // заявка без ответа держит снаряжение 48 часов (holdsGearSql).
    const { findEraseBlockers } = await import('@/lib/account/erase');
    const uid = await freshTourist('own-gear-stay');
    const item = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка туриста', 'tents', 500, 1, 1, FALSE, 'approved') RETURNING id`, [operatorId],
    )).rows[0].id;
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван', 'ivan-own-gear@example.com', '+79991114455', CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'overdue')
       RETURNING id`, [item, uid],
    )).rows[0].id;
    // Срок прошёл, прокат не отметил возврат: не держит — ни просрочка, ни
    // выданная (active) с прошедшим сроком. Проверка без удаления: человек нужен дальше.
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    await pool.query(`UPDATE gear_rentals SET status = 'active' WHERE id = $1`, [rental]);
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    // Выдана, срок ещё идёт — «верните или дождитесь окончания».
    await pool.query(`UPDATE gear_rentals SET end_date = CURRENT_DATE + 2 WHERE id = $1`, [rental]);
    const running = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(running.status).toBe(409);
    expect(running.json.blockers).toEqual(['upcoming_gear_rental']);
    expect(running.json.error).toContain('Верните снаряжение или дождитесь окончания аренды');
    // Заявка на будущие дни, на которую прокат ещё не ответил, — держит, пока держит снаряжение.
    await pool.query(
      `UPDATE gear_rentals SET status = 'pending', start_date = CURRENT_DATE + 3, end_date = CURRENT_DATE + 5, created_at = NOW()
        WHERE id = $1`, [rental],
    );
    const pending = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(pending.json.blockers).toEqual(['upcoming_gear_rental']);
    expect(pending.json.error).toContain('заявка держит не дольше 48 часов');
    // Та же заявка старше 48 часов без ответа — не держит; подтверждённая — держит.
    await pool.query(`UPDATE gear_rentals SET created_at = NOW() - interval '49 hours' WHERE id = $1`, [rental]);
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    await pool.query(`UPDATE gear_rentals SET status = 'confirmed' WHERE id = $1`, [rental]);
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).json.blockers).toEqual(['upcoming_gear_rental']);
    // Возвращена раньше срока (completed, конец аренды впереди) — не дело.
    await pool.query(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван', 'ivan-own-gear@example.com', '+79991114455', CURRENT_DATE - 1, CURRENT_DATE + 5, 1, 6, 3000, 3000, 'completed')`,
      [item, uid],
    );

    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом туриста', 'guesthouse', '{"lat":53.0,"lng":158.6}', FALSE, 'approved') RETURNING id`,
      [operatorId],
    )).rows[0].id;
    const stay = (await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, CURRENT_DATE + 3, CURRENT_DATE + 5, 2, 1, 3000, 6000, 'pending') RETURNING id`, [acc, uid],
    )).rows[0].id;
    // Оба дела сразу — оба названы.
    const both = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(both.status).toBe(409);
    expect(both.json.blockers).toEqual(['upcoming_gear_rental', 'upcoming_stay']);
    expect(both.json.error).toContain('Верните снаряжение или дождитесь окончания аренды');
    expect(both.json.error).toContain('Отмените бронь жилья или дождитесь выезда');

    await pool.query(`UPDATE gear_rentals SET status = 'cancelled' WHERE id = $1`, [rental]);
    // Подтверждённая, но так и не выданная аренда с прошедшим сроком — снаряжение у проката.
    await pool.query(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван', 'ivan-own-gear@example.com', '+79991114455', CURRENT_DATE - 20, CURRENT_DATE - 18, 1, 2, 1000, 1000, 'confirmed')`,
      [item, uid],
    );
    const stayOnly = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(stayOnly.json.blockers).toEqual(['upcoming_stay']);
    await pool.query(`UPDATE accommodation_bookings SET status = 'confirmed' WHERE id = $1`, [stay]);
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).json.blockers).toEqual(['upcoming_stay']);
    // Завершённая досрочно и неявка с выездом впереди — не живая бронь.
    await pool.query(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, CURRENT_DATE - 1, CURRENT_DATE + 4, 5, 1, 3000, 15000, 'completed'),
              ($1, $2, CURRENT_DATE - 1, CURRENT_DATE + 6, 7, 1, 3000, 21000, 'no_show')`, [acc, uid],
    );
    // Выезд прошёл — подтверждённая бронь уже не дело.
    await pool.query(
      `UPDATE accommodation_bookings SET check_in_date = CURRENT_DATE - 6, check_out_date = CURRENT_DATE - 4 WHERE id = $1`, [stay],
    );
    // Выданное с прошедшим сроком, не отмеченное возвращённым, удаление не
    // держит: отметить возврат — решение проката; аренда обезличивается.
    const unreturned = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван', 'ivan-own-gear@example.com', '+79991114455', CURRENT_DATE - 12, CURRENT_DATE - 10, 1, 2, 1000, 1000, 'overdue')
       RETURNING id`, [item, uid],
    )).rows[0].id;
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    for (const id of [rental, unreturned]) {
      expect((await pool.query(`SELECT customer_name, customer_phone FROM gear_rentals WHERE id = $1`, [id])).rows)
        .toEqual([{ customer_name: 'Удалённый пользователь', customer_phone: '' }]);
    }
  });

  // ── Карточки CRM (#2327, круг 9): его — только то, что доказано столбцами
  // базы. Имя, номер и почта не доказывают ничего: восемь кругов угадывания
  // «его ли это имя» то стирали чужое (брат с семейным номером), то оставляли
  // его (имя в аккаунте другое). Правило теперь одно — PROVEN_HIS_CARD.
  async function erasePartner(tag: string, uid: string) {
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ($1, 'operator', '{}', TRUE, TRUE, $2) RETURNING id`, [`Оператор ${tag}`, `erase-${tag}-${uid.slice(0, 8)}`],
    )).rows[0].id;
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published)
       VALUES ($1, $2, 5000, 10, TRUE, TRUE) RETURNING id`, [partner, `Тур ${tag}`],
    )).rows[0].id;
    return { partner, tour };
  }
  async function pastBooking(tour: string, uid: string | null, name: string, phone: string): Promise<string> {
    return String((await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE - 20, 1, $2, $3, $4, 'completed') RETURNING id`, [tour, uid, name, phone],
    )).rows[0].id);
  }
  async function bookingWith(tour: string, uid: string, name: string, phone: string, email: string | null,
    consent: { at: string; ip: string } | null = null): Promise<string> {
    return String((await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
         tourist_email, booking_status, pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version)
       VALUES ($1, CURRENT_DATE - 20, 1, $2, $3, $4, $5, 'completed', $6::timestamptz, $7, $8, $9) RETURNING id`,
      [tour, uid, name, phone, email, consent?.at ?? null, consent?.ip ?? null,
       consent ? 'booking_form' : null, consent ? 'v1' : null],
    )).rows[0].id);
  }
  async function linkTo(kind: 'operator_booking' | 'lead' | 'gear_rental' | 'accommodation_booking' | 'transfer_seat_booking',
    id: string): Promise<string> {
    const { linkContactFromSource } = await import('@/lib/crm/contacts');
    const r = await linkContactFromSource(kind, id);
    if (r.outcome !== 'linked') throw new Error(`карточка не заведена: ${r.outcome}`);
    return r.contactId;
  }
  async function leadFor(partner: string, name: string, phone: string, email: string | null = null): Promise<string> {
    return (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, email, operator_id, pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version)
       VALUES ($1, $2, $3, $4, NOW() - interval '30 days', '198.51.100.21', 'lead_form', 'v1') RETURNING id`,
      [name, phone, email, partner],
    )).rows[0].id;
  }
  /** Все поля карточки, которые могли прийти от человека или от партнёра о нём. */
  const cardFull = async (id: string) => (await pool.query(
    `SELECT user_id::text AS user_id, display_name, phone, phone_e164, email, email_norm, notes, tags,
            pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version
       FROM crm_contacts WHERE id = $1`, [id],
  )).rows[0];
  const linksOf = async (id: string) => (await pool.query<{ k: string; s: string }>(
    `SELECT source_kind AS k, source_id AS s FROM crm_contact_links WHERE contact_id = $1 ORDER BY id`, [id],
  )).rows.map((r) => `${r.k}:${r.s}`);
  const eventRow = async (id: string) => (await pool.query(
    `SELECT contact_id::text AS c, title, payload FROM crm_events WHERE id = $1`, [id],
  )).rows[0];
  const erasedCard = async (id: string) => {
    const { ERASED_NAME } = await import('@/lib/account/erase');
    expect((await pool.query(
      `SELECT user_id, display_name, phone, phone_e164, email, email_norm, notes, tags, pd_consent_ip FROM crm_contacts WHERE id = $1`,
      [id],
    )).rows).toEqual([{
      user_id: null, display_name: ERASED_NAME, phone: null, phone_e164: null, email: null, email_norm: null,
      notes: null, tags: [], pd_consent_ip: null,
    }]);
  };
  async function statusEvent(partner: string, card: string, kind: 'operator_booking' | 'lead', sid: string,
    payload: Record<string, unknown>, actor: { kind: 'tourist' | 'partner_user'; user: string | null } = { kind: 'partner_user', user: null }) {
    return (await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, source_kind, source_id, kind, actor_kind, actor_user_id, title, payload)
       VALUES ($1, $2, $3, $4, 'status_change', $5, $6, 'Бронь тура: смена статуса', $7::jsonb) RETURNING id`,
      [partner, card, kind, sid, actor.kind, actor.user, JSON.stringify(payload)],
    )).rows[0].id;
  }
  /** Касание каждого рукописного вида (HAND_TITLE_KINDS) с заголовком и текстом партнёра. */
  async function touchesIn(partner: string, card: string): Promise<Map<string, string>> {
    const { HAND_TITLE_KINDS } = await import('@/lib/account/erase');
    const out = new Map<string, string>();
    for (const kind of HAND_TITLE_KINDS) {
      out.set(kind, (await pool.query<{ id: string }>(
        `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title, payload)
         VALUES ($1, $2, $3, 'partner_user', $4, '{"details":"ингалятор в рюкзаке"}') RETURNING id`,
        [partner, card, kind, `Рукой партнёра: ${kind}`],
      )).rows[0].id);
    }
    return out;
  }

  it('удаление (а): карточка только из его записей — бронь, бронь из его Telegram до привязки и аренда — стирается: имя, телефон, почта, причина отмены в ленте; ответ «стёрты» (#2327, круг 9)', async () => {
    const uid = await freshTourist('proven');
    const tg = Number((await pool.query<{ tg: string }>(`SELECT telegram_id::text AS tg FROM users WHERE id = $1`, [uid])).rows[0].tg);
    const p = await erasePartner('proven', uid);
    const phone = '+79996661001';
    const own = await pastBooking(p.tour, uid, 'Андрей Петров', phone);
    const card = await linkTo('operator_booking', own);
    // Бронь Кузьмича из его Telegram до привязки аккаунта — без user_id, с меткой канала.
    const fromChat = String((await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
         booking_status, metadata)
       VALUES ($1, CURRENT_DATE - 15, 1, NULL, 'Андрюша', $2, 'completed', $3::jsonb) RETURNING id`,
      [p.tour, phone, JSON.stringify({ tg_chat_id: tg, platform: 'tg' })],
    )).rows[0].id);
    expect(await linkTo('operator_booking', fromChat)).toBe(card);
    const item = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка (а)', 'tents', 500, 1, 1, FALSE, 'approved') RETURNING id`, [p.partner],
    )).rows[0].id;
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Мама Андрея', 'andrey-gear@example.com', $3, CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'completed')
       RETURNING id`, [item, uid, phone],
    )).rows[0].id;
    expect(await linkTo('gear_rental', rental)).toBe(card);
    const cancelled = await statusEvent(p.partner, card, 'operator_booking', fromChat,
      { from: 'confirmed', to: 'cancelled', reason: 'Андрей заболел' }, { kind: 'tourist', user: null });
    expect((await cardFull(card)).email_norm).not.toBeNull();

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // Каждая связь — его запись, ручной записи, записей партнёра и чужого
    // аккаунта нет: карточка его, хотя имена в записях разные («Андрей
    // Петров», «Андрюша», «Мама Андрея») — имя не судят.
    await erasedCard(card);
    expect(await linksOf(card)).toEqual([`operator_booking:${own}`, `operator_booking:${fromChat}`, `gear_rental:${rental}`]);
    expect(await eventRow(cancelled)).toMatchObject({ c: card, payload: { from: 'confirmed', to: 'cancelled' } });
    expect((await eventRow(cancelled)).payload.reason).toBeUndefined();
    expect(ok.json.kept).toEqual([]);
    expect(ok.json.crm).toEqual({ cards: 0, partners: 0 });
    expect(ok.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);
  });

  it("удаление (а'): карточки из его брони жилья и его заказа мест в машине — тоже его и стираются (#2327, круг 10)", async () => {
    // Ревью круга 9: строки accommodation_booking и transfer_seat_booking в
    // HIS_CRM_SOURCES не держал ни один тест — без них такие карточки стали бы
    // «могли быть вашими», хотя каждая запись в них его.
    const uid = await freshTourist('proven-stay-seat');
    const p = await erasePartner('proven-stay-seat', uid);
    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом (а)', 'guesthouse', '{"lat":53.0,"lng":158.6}', FALSE, 'approved') RETURNING id`, [p.partner],
    )).rows[0].id;
    const stay = (await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, CURRENT_DATE - 9, CURRENT_DATE - 7, 2, 1, 3000, 6000, 'completed') RETURNING id`, [acc, uid],
    )).rows[0].id;
    // В брони жилья человека нет — карточку заводят имя, телефон и почта его аккаунта.
    const stayCard = await linkTo('accommodation_booking', stay);
    const vehicle = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка (а)', 20) RETURNING id`,
      [p.partner],
    )).rows[0].id;
    const trip = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE - 5, 'Петропавловск', 'Мутновский', 20, 'completed') RETURNING id`, [vehicle],
    )).rows[0].id;
    const seat = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status, contact_phone)
       VALUES ($1, $2, 1, 'confirmed', '+79996661102') RETURNING id`, [trip, uid],
    )).rows[0].id;
    const seatCard = await linkTo('transfer_seat_booking', seat);
    expect(seatCard).not.toBe(stayCard);
    expect(await cardFull(stayCard)).toMatchObject({ user_id: uid, phone_e164: '+79990000000' });
    expect((await cardFull(seatCard)).phone_e164).toBe('+79996661102');

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    await erasedCard(stayCard);
    await erasedCard(seatCard);
    expect(ok.json.crm).toEqual({ cards: 0, partners: 0 });
  });

  it("удаление (а''): в его карточке партнёр записал о другом человеке с тем же номером — заметка, касание, задача — карточка не доказанно его: всё цело, его связь ушла, ответ называет записи партнёра; по обращению администратор стирает её с основанием в журнале (#2327, круг 10)", async () => {
    const { createManualContact, updateContact } = await import('@/lib/crm/contact-queries');
    const { addContactTouch } = await import('@/lib/crm/events');
    const { createTask } = await import('@/lib/crm/tasks');
    const { unprovenCrmSentence, ERASED_TASK_TITLE } = await import('@/lib/account/erase');
    const { EVENT_KIND_LABELS } = await import('@/lib/crm/event-kinds');
    const uid = await freshTourist('hand-records');
    const p = await erasePartner('hand-records', uid);
    const phone = '+79995550202';
    const his = await bookingWith(p.tour, uid, 'Андрей', phone, 'andrey-hand@example.com');
    const card = await linkTo('operator_booking', his);
    const hisEvent = await statusEvent(p.partner, card, 'operator_booking', his,
      { from: 'confirmed', to: 'cancelled', reason: 'Андрей заболел' }, { kind: 'tourist', user: uid });
    // Звонит его мать: партнёр заводит её руками — номер тот же, и ему
    // отвечают «клиент уже есть» с его карточкой. Всё о ней ложится туда.
    const manual = await createManualContact(p.partner, { display_name: 'Мария', phone });
    expect(manual).toEqual({ outcome: 'exists', id: card });
    expect(await updateContact(p.partner, card, { notes: 'Мария (мама Андрея): диабет, инсулин в холодильнике гида' })).toBe(true);
    const touch = await addContactTouch(p.partner, card, {
      kind: 'call', title: 'Звонила Мария', details: 'у Марии диабет, нужен перерыв на еду',
    });
    if (touch.outcome !== 'recorded') throw new Error(`касание не записано: ${touch.outcome}`);
    const task = await createTask(p.partner, { title: 'Перезвонить Марии про еду', dueAt: new Date(Date.now() + 86_400_000), contactId: card });
    if (task.outcome !== 'created') throw new Error(`задача не заведена: ${task.outcome}`);
    const before = await cardFull(card);
    expect(before).toMatchObject({ user_id: uid, phone_e164: phone, email_norm: 'andrey-hand@example.com' });

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // Записи партнёра о Марии и поля карточки целы; снята ссылка на его аккаунт.
    expect(await cardFull(card)).toEqual({ ...before, user_id: null });
    expect(await eventRow(touch.id)).toMatchObject({
      c: card, title: 'Звонила Мария', payload: { details: 'у Марии диабет, нужен перерыв на еду' },
    });
    expect((await pool.query(`SELECT title, details FROM crm_tasks WHERE id = $1`, [task.task.id])).rows)
      .toEqual([{ title: 'Перезвонить Марии про еду', details: null }]);
    // Его связь и событие ушли, событие обезличено.
    expect(await linksOf(card)).toEqual([]);
    expect(await eventRow(hisEvent)).toEqual({ c: null, title: 'Бронь тура: смена статуса', payload: { from: 'confirmed', to: 'cancelled' } });
    // Ответ: могли быть его или о нём — и называет записи партнёра.
    expect(ok.json.crm).toEqual({ cards: 1, partners: 1 });
    const sentence = unprovenCrmSentence({ cards: 1, partners: 1 })!;
    expect(ok.json.message).toContain(sentence);
    expect(sentence).toContain('заметки, метки, задачи, отметки о звонках, встречах и выполненных задачах');

    // Он пишет по почте ПД; администратор сверил и стирает карточку — с основанием.
    const admin = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Админ (а\'\')', 'x', 'admin') RETURNING id`,
      [`erase-admin-${uid}@example.com`],
    )).rows[0].id;
    const { POST } = await import('@/app/api/admin/crm/contacts/[id]/erase/route');
    const { NextRequest } = await import('next/server');
    const adminPost = async (basis: Record<string, unknown>) => {
      authAs.userId = admin;
      authAs.role = 'admin';
      try {
        const res = await POST(new NextRequest(`http://localhost/api/admin/crm/contacts/${card}/erase`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(basis),
        }) as unknown as NextRequest, { params: Promise.resolve({ id: card }) });
        return { status: res.status, json: await res.json() as { success: boolean; data?: { events: number; tasks: number } } };
      } finally {
        authAs.userId = userId;
        authAs.role = 'tourist';
      }
    };
    // Основание словами (сюда легло бы имя человека) — отказ, карточка цела, журнала нет.
    expect((await adminPost({ reason: `письмо Андрея с номера ${phone}` })).status).toBe(422);
    expect((await cardFull(card)).phone_e164).toBe(phone);
    const received = new Date().toISOString().slice(0, 10);
    const erased = await adminPost({ received, ticket: '17' });
    expect(erased.status, JSON.stringify(erased.json)).toBe(200);
    expect(erased.json.data).toEqual({ events: 1, tasks: 1 });
    await erasedCard(card);
    expect(await eventRow(touch.id)).toEqual({ c: card, title: EVENT_KIND_LABELS.call, payload: {} });
    expect((await pool.query(`SELECT title, details FROM crm_tasks WHERE id = $1`, [task.task.id])).rows)
      .toEqual([{ title: ERASED_TASK_TITLE, details: null }]);
    expect((await pool.query(
      `SELECT user_id::text AS u, action, resource_type, details FROM audit_logs WHERE resource_id = $1`, [card],
    )).rows).toEqual([{
      u: admin, action: 'crm_contact_erased_on_request', resource_type: 'crm_contact',
      details: { received, ticket: '17', partner_id: p.partner },
    }]);
  });

  it("удаление (а'''): каждая запись партнёра по отдельности — заметка, метка, задача, касание любого рукописного вида — делает его карточку не доказанно его (#2327, круг 10)", async () => {
    const { HAND_TITLE_KINDS } = await import('@/lib/account/erase');
    const uid = await freshTourist('hand-each');
    const p = await erasePartner('hand-each', uid);
    const cases: Array<[string, (card: string) => Promise<unknown>]> = [
      ['заметка', (card) => pool.query(`UPDATE crm_contacts SET notes = 'о ком-то с этим номером' WHERE id = $1`, [card])],
      ['метка', (card) => pool.query(`UPDATE crm_contacts SET tags = ARRAY['диабет'] WHERE id = $1`, [card])],
      ['задача', (card) => pool.query(
        `INSERT INTO crm_tasks (partner_id, contact_id, title, due_at) VALUES ($1, $2, 'Перезвонить', NOW() + interval '1 day')`,
        [p.partner, card])],
      ...HAND_TITLE_KINDS.map((kind): [string, (card: string) => Promise<unknown>] => [`касание ${kind}`, (card) => pool.query(
        `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, title) VALUES ($1, $2, $3, 'partner_user', 'Рукой партнёра')`,
        [p.partner, card, kind])]),
    ];
    const cards: Array<[string, string, Record<string, unknown>]> = [];
    let n = 0;
    for (const [label, write] of cases) {
      const card = await linkTo('operator_booking', await pastBooking(p.tour, uid, 'Андрей', `+7999555${String(3000 + n++)}`));
      await write(card);
      cards.push([label, card, await cardFull(card)]);
    }
    // Контроль: такая же карточка без записей партнёра — его и стирается.
    const clean = await linkTo('operator_booking', await pastBooking(p.tour, uid, 'Андрей', '+79995553999'));

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    for (const [label, card, before] of cards) expect(await cardFull(card), label).toEqual({ ...before, user_id: null });
    await erasedCard(clean);
    expect(ok.json.crm).toEqual({ cards: cases.length, partners: 1 });
  });

  it('удаление: склейка, пришедшая во время стирания, не попадает в его карточку — ждёт конца транзакции и заводит другому клиенту свою (#2327, круг 10)', async () => {
    // Ревью круга 9: запирались только карточки, которые не доказанно его.
    // Хук брони матери (тот же номер, её почта) успевал между решением и
    // шагом crm_contacts положить её бронь в его карточку — и шаг стирал её
    // почту, а её бронь навсегда оставалась на «Удалённом пользователе».
    const { linkContactFromSource } = await import('@/lib/crm/contacts');
    const { eraseUser } = await import('@/lib/account/erase');
    const uid = await freshTourist('race');
    const mother = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Мария Гонки', 'x', 'tourist') RETURNING id`,
      [`erase-race-mother-${uid}@example.com`],
    )).rows[0].id;
    const p = await erasePartner('race', uid);
    const phone = '+79995550101';
    const card = await linkTo('operator_booking', await pastBooking(p.tour, uid, 'Андрей', phone));
    const hers = await bookingWith(p.tour, mother, 'Мария', phone, 'maria-race@example.com');
    // Второй случай: у другого партнёра его бронь легла в карточку матери уже
    // после решения о карточках (крон склейки). Решение о ней не принималось
    // — шаги обязаны проверить доказанность сами, а не стереть её целиком.
    const p2 = await erasePartner('race2', uid);
    const hersAt2 = await bookingWith(p2.tour, mother, 'Мария', '+79995550102', 'maria-race2@example.com');
    const herCard2 = await linkTo('operator_booking', hersAt2);
    const hisLate = await pastBooking(p2.tour, uid, 'Андрей', '+79995550102');
    const herCard2Before = await cardFull(herCard2);
    const { UNPROVEN_CRM_CARDS, UNPROVEN_CRM_PARTNERS } = await import('@/lib/account/erase');
    let counts: Record<string, number> = {};

    const a = await pool.connect();
    let herLink: ReturnType<typeof linkContactFromSource> | null = null;
    let herState: 'не начата' | 'ждёт' | 'успела' = 'не начата';
    try {
      await a.query('BEGIN');
      // Её хук начинается между решением о карточках и первым шагом стирания.
      const wrapped = {
        query: async (text: string, params?: unknown[]) => {
          if (herLink === null && /^\s*UPDATE operator_bookings\b/.test(text)) {
            await a.query(
              `INSERT INTO crm_contact_links (contact_id, partner_id, source_kind, source_id, occurred_at)
               VALUES ($1, $2, 'operator_booking', $3, NOW())`, [herCard2, p2.partner, hisLate],
            );
            herLink = linkContactFromSource('operator_booking', hers);
            herState = await Promise.race([
              herLink.then(() => 'успела' as const),
              new Promise<'ждёт'>((r) => setTimeout(() => r('ждёт'), 1500)),
            ]);
          }
          return a.query(text, params);
        },
      };
      counts = await eraseUser(wrapped as never, uid, 'account_deleted');
      await a.query('COMMIT');
    } catch (err) {
      await a.query('ROLLBACK');
      throw err;
    } finally {
      a.release();
    }
    expect(herState).toBe('ждёт');
    const her = await herLink!;
    if (her.outcome !== 'linked') throw new Error(`её бронь не привязана: ${her.outcome}`);
    // Её бронь — в её новой карточке, с её почтой; его карточка стёрта и чужого не несёт.
    expect(her.contactId).not.toBe(card);
    expect(await cardFull(her.contactId)).toMatchObject({ user_id: mother, phone_e164: phone, email_norm: 'maria-race@example.com' });
    await erasedCard(card);
    expect(await linksOf(card)).toHaveLength(1);
    expect(await linksOf(her.contactId)).toEqual([`operator_booking:${hers}`]);
    // Карточка матери у второго партнёра цела: решения о ней не было, и шаги
    // не стирают её целиком, а проверяют доказанность сами.
    expect(await cardFull(herCard2)).toEqual(herCard2Before);
    // Ревью круга 10: его связь, пришедшая после первого прохода, уходила
    // из её карточки только в тесте — на деле оставалась, а ответ о карточке
    // молчал. Второй проход перед лентой уводит её и называет карточку.
    expect(await linksOf(herCard2)).toEqual([`operator_booking:${hersAt2}`]);
    expect(counts[UNPROVEN_CRM_CARDS]).toBe(1);
    expect(counts[UNPROVEN_CRM_PARTNERS]).toBe(1);
  });

  it('удаление: склейка его непривязанной аренды, начатая во время стирания, ждёт коммита и не заводит карточку со стёртыми именем и телефоном (#2327, ревью круга 10)', async () => {
    // Ревью круга 10, сценарий s3: склейка читала человека из аренды до
    // коммита стирания, ждала его карточку по телефону, а после коммита по
    // стёртому телефону её уже не находила и заводила НОВУЮ — с прежними
    // именем, телефоном и почтой. Теперь перед записью она запирает строку
    // источника и перечитывает его: аккаунт стёрт — клиентом он не становится.
    const { linkContactFromSource } = await import('@/lib/crm/contacts');
    const { eraseUser, findEraseBlockers, findRemainingData } = await import('@/lib/account/erase');
    const uid = await freshTourist('race-rental');
    const p = await erasePartner('race-rental', uid);
    const phone = '+79990003333';
    const card = await linkTo('operator_booking', await bookingWith(p.tour, uid, 'Иван Петров', phone, 'ivan-s3@example.com'));
    const item = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка (гонка)', 'tents', 500, 1, 1, FALSE, 'approved') RETURNING id`, [p.partner],
    )).rows[0].id;
    // Его завершённая аренда тем же номером, хуком не привязанная (её подберёт
    // задел или событие смены статуса).
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Иван Петров', 'ivan-s3@example.com', $3, CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'completed')
       RETURNING id`, [item, uid, phone],
    )).rows[0].id;

    const a = await pool.connect();
    let link: ReturnType<typeof linkContactFromSource> | null = null;
    let state: 'не начата' | 'ждёт' | 'успела' = 'не начата';
    try {
      await a.query('BEGIN');
      await a.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [uid]);
      expect(await findEraseBlockers(a, uid)).toEqual([]);
      const wrapped = {
        query: async (text: string, params?: unknown[]) => {
          // Карточки уже заперты первым проходом; склейка аренды начинается.
          if (link === null && /^\s*UPDATE operator_bookings\b/.test(text)) {
            link = linkContactFromSource('gear_rental', rental);
            state = await Promise.race([
              link.then(() => 'успела' as const),
              new Promise<'ждёт'>((r) => setTimeout(() => r('ждёт'), 1500)),
            ]);
          }
          return a.query(text, params);
        },
      };
      const counts = await eraseUser(wrapped as never, uid, 'account_deleted');
      await findRemainingData(a, uid, counts);
      await a.query('COMMIT');
    } catch (err) {
      await a.query('ROLLBACK');
      throw err;
    } finally {
      a.release();
    }
    expect(state).toBe('ждёт');
    expect(await link!).toEqual({ outcome: 'no_source' });
    await erasedCard(card);
    // Новой карточки со старыми именем и телефоном нет: у партнёра одна — стёртая.
    expect((await pool.query(`SELECT count(*)::int AS n FROM crm_contacts WHERE partner_id = $1`, [p.partner])).rows)
      .toEqual([{ n: 1 }]);
    expect((await pool.query(
      `SELECT count(*)::int AS n FROM crm_contacts WHERE phone_e164 = $1 OR email_norm = 'ivan-s3@example.com'`, [phone],
    )).rows).toEqual([{ n: 0 }]);
  });

  it('удаление: копия карточки оператора о нём (миграция 1200) — его: строка Telegram снимается, карточка из его броней стирается целиком; заметка партнёра поверх копии и перенесённые метки держат карточку (#2327, ревью круга 10)', async () => {
    // Сценарий s1 ревью: 1200 дописала ник из operator_client_notes (ключ —
    // его аккаунт) в заметку его карточки. Шаг operator_client_notes удалял
    // оригинал, а копия оставалась — и делала карточку из одних его броней
    // «не доказанно его»: имя, телефон и почта не стирались.
    const m1200 = readFileSync(join(process.cwd(), 'migrations/1200_operator_client_notes_to_crm.sql'), 'utf-8');
    const copy1200 = m1200.split(';').map((x) => x.replace(/^\s*--.*$/gm, '').trim())
      .find((x) => x.startsWith('UPDATE crm_contacts c'));
    if (!copy1200) throw new Error('перенос миграции 1200 не найден');
    const notesRow = (partner: string, uid: string, tags: string[], telegram: string | null) => pool.query(
      `INSERT INTO operator_client_notes (operator_id, user_id, tags, telegram) VALUES ($1, $2, $3, $4)`, [partner, uid, tags, telegram],
    );

    // 1. Только копия ника: карточка его и стирается целиком, ответ — «стёрты».
    const uid = await freshTourist('copy1200');
    const p = await erasePartner('copy1200', uid);
    const card = await linkTo('operator_booking', await bookingWith(p.tour, uid, 'Иван Петров', '+79990001111', 'ivan-s1@example.com'));
    await notesRow(p.partner, uid, [], 'ivan_k');
    await pool.query(copy1200);
    expect((await cardFull(card)).notes).toBe('Telegram: @ivan_k');
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    await erasedCard(card);
    expect((await pool.query(`SELECT count(*)::int AS n FROM operator_client_notes WHERE user_id = $1`, [uid])).rows).toEqual([{ n: 0 }]);
    expect(ok.json.crm).toEqual({ cards: 0, partners: 0 });
    expect(ok.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);

    // 2. Заметка партнёра до 1200 и копия числового ника; 3. перенесённая метка.
    const uid2 = await freshTourist('copy1200-mixed');
    const p2 = await erasePartner('copy1200-mixed', uid2);
    const noted = await linkTo('operator_booking', await bookingWith(p2.tour, uid2, 'Иван', '+79990001112', 'ivan-s1b@example.com'));
    await pool.query(`UPDATE crm_contacts SET notes = 'Боится высоты' WHERE id = $1`, [noted]);
    await notesRow(p2.partner, uid2, [], '123456789');
    const p3 = await erasePartner('copy1200-tag', uid2);
    const tagged = await linkTo('operator_booking', await bookingWith(p3.tour, uid2, 'Иван', '+79990001113', 'ivan-s1c@example.com'));
    await notesRow(p3.partner, uid2, ['VIP'], 'ivan_tag');
    await pool.query(copy1200);
    const notedBefore = await cardFull(noted);
    const taggedBefore = await cardFull(tagged);
    expect(notedBefore.notes).toBe('Боится высоты\nTelegram: 123456789');
    expect(taggedBefore).toMatchObject({ notes: 'Telegram: @ivan_tag', tags: ['VIP'] });
    const ok2 = await callDelete(uid2, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok2.status, JSON.stringify(ok2.json)).toBe(200);
    // Заметка партнёра цела, его ник из неё снят; карточка не доказанно его.
    expect(await cardFull(noted)).toEqual({ ...notedBefore, user_id: null, notes: 'Боится высоты' });
    // Метку 1200 от метки партнёра по строке не отличить: она остаётся и
    // держит карточку; ник снят, заметка пуста.
    expect(await cardFull(tagged)).toEqual({ ...taggedBefore, user_id: null, notes: null });
    expect(await linksOf(noted)).toEqual([]);
    expect(await linksOf(tagged)).toEqual([]);
    expect(ok2.json.crm).toEqual({ cards: 2, partners: 2 });
  });

  it('удаление: карточку из его броней партнёр переименовал — имя записал партнёр, карточка не доказанно его; повтор того же имени следа не оставляет (#2327, ревью круга 10)', async () => {
    // Мать звонит с семейного номера, «клиент уже есть» — карточка сына, и
    // партнёр переименовывает её в мать. До следа переименования удаление
    // аккаунта сына стирало такую карточку целиком — с записью о матери.
    const { updateContact } = await import('@/lib/crm/contact-queries');
    const uid = await freshTourist('renamed');
    const p = await erasePartner('renamed', uid);
    const renamed = await linkTo('operator_booking', await bookingWith(p.tour, uid, 'Андрей', '+79996667001', 'andrey-rn@example.com'));
    expect(await updateContact(p.partner, renamed, { display_name: 'Мария Ивановна (мама Андрея)' })).toBe(true);
    const same = await linkTo('operator_booking', await bookingWith(p.tour, uid, 'Андрей', '+79996667002', 'andrey-rn2@example.com'));
    expect(await updateContact(p.partner, same, { display_name: 'Андрей' })).toBe(true);
    const trace = async (id: string) => (await pool.query<{ t: boolean }>(
      `SELECT renamed_by_partner_at IS NOT NULL AS t FROM crm_contacts WHERE id = $1`, [id],
    )).rows[0].t;
    expect(await trace(renamed)).toBe(true);
    expect(await trace(same)).toBe(false);
    const before = await cardFull(renamed);
    expect(before.display_name).toBe('Мария Ивановна (мама Андрея)');

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(await cardFull(renamed)).toEqual({ ...before, user_id: null });
    expect(await linksOf(renamed)).toEqual([]);
    await erasedCard(same);
    expect(ok.json.crm).toEqual({ cards: 1, partners: 1 });
  });

  it('удаление: открытый контроль маршрута держит, пока нет отметки о возвращении, — и после срока, и после «жив, задерживаюсь»; закрытый стирается (#2327, ревью круга 10)', async () => {
    // Сторож невозвращения ведёт контроль, пока completed_at пуст: просроченный
    // — как раз тот, по которому ищут, а «жив, задерживаюсь» лестницу не
    // снимает. Прежний отказ смотрел на дату и отметку «жив» — и удаление
    // стирало телефон руководителя, контакт и последнюю точку, по которым
    // дежурный начнёт поиск.
    const { TRIP_WATCH_CLOSURE_HOLD_HOURS } = await import('@/lib/account/erase');
    const uid = await freshTourist('watch-open');
    const reg = async (sql: string) => (await pool.query<{ id: string }>(
      `INSERT INTO route_registrations (user_id, route_name, start_date, end_date, group_size, leader_name, leader_phone,
         emergency_contact_name, emergency_contact_phone, expected_return_at, checkin_confirmed_at, last_position_lat, last_position_lng)
       ${sql} RETURNING id`, [uid],
    )).rows[0].id;
    const overdue = await reg(`VALUES ($1, 'Авачинский', CURRENT_DATE - 2, CURRENT_DATE - 1, 1, 'Иван', '+79990004444',
         'Мама', '+79990005555', NOW() - interval '20 hours', NULL, 53.25, 158.83)`);
    const r1 = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r1.status).toBe(409);
    expect(r1.json.blockers).toEqual(['active_route_registration']);
    expect(r1.json.error).toContain('«Я вернулся»');
    const phones = async (id: string) => (await pool.query(
      `SELECT leader_phone, emergency_contact_phone, last_position_lat::float AS lat FROM route_registrations WHERE id = $1`, [id],
    )).rows[0];
    expect(await phones(overdue)).toEqual({ leader_phone: '+79990004444', emergency_contact_phone: '+79990005555', lat: 53.25 });

    // Закрыт мимо closeTripWatch — хэш ключа повтора формы (1417) на записи остался.
    await pool.query(`UPDATE route_registrations SET completed_at = NOW(), closed_reason = 'returned', submit_key_hash = $2 WHERE id = $1`, [overdue, 'd'.repeat(64)]);
    const alive = await reg(`VALUES ($1, 'Мутновский', CURRENT_DATE, CURRENT_DATE + 2, 2, 'Иван', '+79990004444',
         'Мама', '+79990005555', NOW() + interval '2 days', NOW(), 52.45, 158.19)`);
    const r2 = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r2.status).toBe(409);
    // Просроченный только что закрыт после срока — его держит ожидание отбоя.
    expect(r2.json.blockers).toEqual(['active_route_registration', 'recent_route_registration']);
    expect(await phones(alive)).toEqual({ leader_phone: '+79990004444', emergency_contact_phone: '+79990005555', lat: 52.45 });

    // Отметил возвращение — контроль закрыт. Просроченный закрыт после своего
    // срока: прогон сторожа мог взять его до отметки и ещё дослать ступень и
    // отбой — по этим адресам; удаление ждёт (ревью круга 10, пункт 1).
    await pool.query(`UPDATE route_registrations SET completed_at = NOW(), closed_reason = 'returned' WHERE id = $1`, [alive]);
    const held = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(held.status).toBe(409);
    expect(held.json.blockers).toEqual(['recent_route_registration']);
    expect(await phones(overdue)).toEqual({ leader_phone: '+79990004444', emergency_contact_phone: '+79990005555', lat: 53.25 });
    // Прошло больше срока удержания — удаление проходит и стирает обе.
    await pool.query(
      `UPDATE route_registrations SET completed_at = NOW() - interval '1 hour' * $2 - interval '1 minute' WHERE id = $1`,
      [overdue, TRIP_WATCH_CLOSURE_HOLD_HOURS],
    );
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    for (const id of [overdue, alive]) {
      expect(await phones(id)).toEqual({ leader_phone: '', emergency_contact_phone: '', lat: null });
    }
    // Хэш ключа устройства стёрт тоже: по нему стёртый выход связывался бы с
    // записью того же человека, сделанной без аккаунта.
    const key = await pool.query<{ submit_key_hash: string | null }>(`SELECT submit_key_hash FROM route_registrations WHERE id = $1`, [overdue]);
    expect(key.rows[0]?.submit_key_hash).toBeNull();
  });

  it('удаление: закрытый недавно контроль, по которому писали контакту, держит, пока не дойдёт отбой; потом журнал доставки теряет телефон и почту контакта — роли, ступени и отказ без адреса остаются (#2327, ревью круга 10)', async () => {
    // Сторож пишет в журнал телефон или почту контакта (recipient), а
    // отказ почтового сервера повторяет адрес. Отбой «вернулся» берёт адресатов
    // из журнала и Telegram контакта из регистрации — стёртые раньше отбоя,
    // они оставили бы контакт в тревоге.
    const { findEraseBlockers, TRIP_WATCH_CLOSURE_HOLD_HOURS, ERASED_RECIPIENT, ERASED_DELIVERY_ERROR } = await import('@/lib/account/erase');
    const uid = await freshTourist('watch-journal');
    const reg = (await pool.query<{ id: string }>(
      `INSERT INTO route_registrations (user_id, route_name, start_date, end_date, group_size, leader_name, leader_phone,
         emergency_contact_name, emergency_contact_phone, emergency_contact_email, emergency_contact_telegram_chat_id,
         expected_return_at, completed_at, closed_reason)
       VALUES ($1, 'Авачинский', CURRENT_DATE - 1, CURRENT_DATE + 1, 1, 'Иван', '+79990006666', 'Мама', '+79990007777',
         'Mama.Ivana@example.com', 7770001, NOW() + interval '1 day', NOW() - interval '30 minutes', 'returned')
       RETURNING id`, [uid],
    )).rows[0].id;
    // Закрыт вовремя и без продлений, писем никому — сторож его не брал: не держит.
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    // Срок продлевали — до продления он мог быть просрочен: держит.
    await pool.query(`UPDATE route_registrations SET ladder_reset_at = NOW() - interval '2 hours' WHERE id = $1`, [reg]);
    expect(await findEraseBlockers(pool, uid)).toEqual(['recent_route_registration']);
    await pool.query(`UPDATE route_registrations SET ladder_reset_at = NULL WHERE id = $1`, [reg]);
    await pool.query(
      `INSERT INTO route_registration_notifications (registration_id, step, channel, recipient, status, error_message, sent_at) VALUES
         ($1, 1, 'max', 'tourist', 'failed', 'MAX не ответил за 10 с', NOW() - interval '3 hours'),
         ($1, 1, 'telegram', '+79990007777', 'sent', NULL, NOW() - interval '2 hours'),
         ($1, 1, 'email', 'Mama.Ivana@example.com', 'failed',
          'SMTP error: 550 5.1.1 <mama.ivana@example.com>: Recipient address rejected', NOW() - interval '2 hours'),
         ($1, 2, 'admin_only', 'admin', 'sent', NULL, NOW() - interval '1 hour'),
         ($1, 2, 'none', 'admin', 'failed', 'у контакта нет Telegram; дежурный: MAX не ответил', NOW() - interval '1 hour')`,
      [reg],
    );
    // Чужой контроль с тем же контактом — не его, журнал не тронут.
    const other = (await pool.query<{ id: string }>(
      `INSERT INTO route_registrations (user_id, route_name, start_date, end_date, group_size, leader_name, leader_phone,
         emergency_contact_name, emergency_contact_phone, completed_at)
       VALUES ($1, 'Мутновский', CURRENT_DATE - 9, CURRENT_DATE - 8, 1, 'Брат', '+79990008888', 'Мама', '+79990007777',
         NOW() - interval '7 days') RETURNING id`, [otherUserId],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO route_registration_notifications (registration_id, step, channel, recipient, status, sent_at)
       VALUES ($1, 2, 'telegram', '+79990007777', 'sent', NOW() - interval '7 days')`, [other],
    );

    const held = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(held.status).toBe(409);
    expect(held.json.blockers).toEqual(['recent_route_registration']);
    expect(held.json.error).toContain(`Подождите ${TRIP_WATCH_CLOSURE_HOLD_HOURS} ч`);
    const journal = async (id: string) => (await pool.query<{ step: number; channel: string; recipient: string; status: string; error: string | null }>(
      `SELECT step, channel, recipient, status, error_message AS error FROM route_registration_notifications
        WHERE registration_id = $1 ORDER BY step, channel`, [id],
    )).rows;
    expect((await journal(reg)).map((n) => n.recipient)).toContain('+79990007777');

    // Срок удержания прошёл — отбою адрес больше не нужен.
    await pool.query(
      `UPDATE route_registrations SET completed_at = NOW() - interval '1 hour' * $2 - interval '1 minute' WHERE id = $1`,
      [reg, TRIP_WATCH_CLOSURE_HOLD_HOURS],
    );
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const after = await journal(reg);
    expect(after).toEqual([
      { step: 1, channel: 'email', recipient: ERASED_RECIPIENT, status: 'failed', error: ERASED_DELIVERY_ERROR },
      { step: 1, channel: 'max', recipient: 'tourist', status: 'failed', error: 'MAX не ответил за 10 с' },
      { step: 1, channel: 'telegram', recipient: ERASED_RECIPIENT, status: 'sent', error: null },
      { step: 2, channel: 'admin_only', recipient: 'admin', status: 'sent', error: null },
      { step: 2, channel: 'none', recipient: 'admin', status: 'failed', error: 'у контакта нет Telegram; дежурный: MAX не ответил' },
    ]);
    // Ни телефона, ни почты контакта (и руководителя) в журнале — ни в адресате, ни в тексте отказа.
    const text = JSON.stringify(after).toLowerCase();
    for (const pd of ['+79990007777', 'mama.ivana@example.com', '+79990006666', '7770001']) expect(text).not.toContain(pd);
    expect(await journal(other)).toEqual([{ step: 2, channel: 'telegram', recipient: '+79990007777', status: 'sent', error: null }]);
  });

  it('удаление: каналы его карточки партнёра — его id в Telegram и MAX и диалог MAX, где он писал Кузьмичу, — снимаются вместе с зеркалом; чат команды и чужая карточка не тронуты и названы в ответе (#2327, ревью круга 10)', async () => {
    // Вход через Telegram пишет partners.telegram_chat_id = его id, «Старт»
    // по ссылке привязки — id чата (в MAX — диалога) и зеркало в contacts.
    // После удаления туда шли бы напоминания CRM с именами клиентов.
    const { ERASE_STEP_LEAVES } = await import('@/lib/account/erase');
    const uid = await freshTourist('partner-channels');
    const tg = Number((await pool.query<{ tg: string }>(
      `UPDATE users SET telegram_chat_id = telegram_id, max_user_id = $2 WHERE id = $1 RETURNING telegram_id::text AS tg`,
      [uid, 660000 + Math.floor(Math.random() * 9999)],
    )).rows[0].tg);
    const maxUser = Number((await pool.query<{ m: string }>(`SELECT max_user_id::text AS m FROM users WHERE id = $1`, [uid])).rows[0].m);
    const dialog = 5_000_000_000 + Math.floor(Math.random() * 99999);
    const team = -1_000_000_000_000 - Math.floor(Math.random() * 99999);
    await pool.query(
      `INSERT INTO tg_conversations (chat_id, mode, role, content, user_id, platform) VALUES ($1, 'tourist', 'user', 'Привет', $2, 'max')`,
      [dialog, maxUser],
    );
    // Карточка на человека — одна в категории (idx_partners_user_category).
    const card = async (slug: string, owner: string, category: string, tgChat: number | null, maxChat: number | null, contacts: unknown) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, widget_enabled, slug, user_id,
           telegram_chat_id, max_chat_id, contacts)
         VALUES ($1, $6, '{}', TRUE, FALSE, FALSE, $1, $2, $3, $4, $5::jsonb) RETURNING id`,
        [`${slug}-${uid.slice(0, 8)}`, owner, tgChat, maxChat, JSON.stringify(contacts), category],
      )).rows[0].id;
    // Его: id в Telegram, диалог MAX с его перепиской, зеркало его id.
    const own = await card('erase-own', uid, 'operator', tg, dialog, { telegram_chat_id: String(tg), phone: '+74150000001' });
    // Чат команды в Telegram — не его; MAX — его max_user_id.
    const mixed = await card('erase-team', uid, 'guide', team, maxUser, { telegram_chat_id: String(team) });
    // Чужая карточка с тем же числом — не его карточка.
    const stranger = await freshTourist('partner-stranger');
    const foreign = await card('erase-foreign', stranger, 'operator', tg, maxUser, { telegram_chat_id: String(tg) });
    // Владелец ссылки подключения (1336) — его id человека; снимается с любой
    // карточки, и с ничьей (ссылку открыл, аккаунт к карточке ещё не привязан).
    // Чужой владелец на его карточке остаётся.
    const otherOwner = 770000 + Math.floor(Math.random() * 9999);
    const nobody = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, widget_enabled, slug, max_owner_user_id, telegram_owner_user_id)
       VALUES ($1, 'gear', '{}', TRUE, FALSE, FALSE, $1, $2, $3) RETURNING id`,
      [`erase-nobody-${uid.slice(0, 8)}`, maxUser, tg],
    )).rows[0].id;
    await pool.query(`UPDATE partners SET max_owner_user_id = $2, telegram_owner_user_id = $3 WHERE id = ANY($1::uuid[])`, [[own, foreign], maxUser, tg]);
    await pool.query(`UPDATE partners SET max_owner_user_id = $2 WHERE id = $1`, [mixed, otherOwner]);

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const channels = async (id: string) => (await pool.query(
      `SELECT telegram_chat_id::text AS tg, max_chat_id::text AS max, contacts FROM partners WHERE id = $1`, [id],
    )).rows[0];
    expect(await channels(own)).toEqual({ tg: null, max: null, contacts: { phone: '+74150000001' } });
    expect(await channels(mixed)).toEqual({ tg: String(team), max: null, contacts: { telegram_chat_id: String(team) } });
    expect(await channels(foreign)).toEqual({ tg: String(tg), max: String(maxUser), contacts: { telegram_chat_id: String(tg) } });
    const owners = async (id: string) => (await pool.query(
      `SELECT max_owner_user_id::text AS max, telegram_owner_user_id::text AS tg FROM partners WHERE id = $1`, [id],
    )).rows[0];
    for (const id of [own, foreign, nobody]) expect(await owners(id), id).toEqual({ max: null, tg: null });
    expect(await owners(mixed)).toEqual({ max: String(otherOwner), tg: null });
    // Чат команды назван: по записям он не его, напоминания идут туда.
    const leaves = ERASE_STEP_LEAVES['partners.channels'];
    expect(ok.json.kept).toContainEqual({ category: leaves.category, why: leaves.why, count: 1 });
    expect(ok.json.message).not.toContain('персональные данные стёрты');
    expect(ok.json.message).toContain(`Осталось: `);
    expect(ok.json.message).toContain(leaves.category);
  });

  it('удаление: возврат по его отменённой брони, который администратор ещё не отметил, держит (409); нулевой к возврату и отмеченный — нет (#2327, ревью круга 10)', async () => {
    // Деньги переводит администратор вручную по контактам брони и видит её в
    // «Ждут возврата»; после удаления там остался бы «Удалённый пользователь»
    // без телефона и почты.
    const { findEraseBlockers } = await import('@/lib/account/erase');
    const uid = await freshTourist('refund');
    const booking = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
         tourist_email, booking_status, payment_status, paid_at)
       VALUES ($1, CURRENT_DATE + 20, 1, $2, 'Иван', '+79990009999', 'refund@example.com', 'cancelled', 'paid', NOW() - interval '3 days')
       RETURNING id`, [tourId, uid],
    )).rows[0].id;
    const payment = (await pool.query<{ id: string }>(
      `INSERT INTO tour_payments (booking_id, operator_id, retail_amount, net_amount, commission_amount, commission_rate, status, refund_due)
       VALUES ($1, $2, 5000, 4500, 500, 10, 'HELD', 2500) RETURNING id`, [booking, operatorId],
    )).rows[0].id;
    const r = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r.status).toBe(409);
    expect(r.json.blockers).toEqual(['refund_pending']);
    expect(r.json.error).toContain('ещё не отметила возврат');
    expect((await pool.query(`SELECT tourist_phone FROM operator_bookings WHERE id = $1`, [booking])).rows)
      .toEqual([{ tourist_phone: '+79990009999' }]);
    // Отмена до 1012: суммы к возврату не записано — возвращается вся, держит.
    await pool.query(`UPDATE tour_payments SET refund_due = NULL WHERE id = $1`, [payment]);
    expect(await findEraseBlockers(pool, uid)).toEqual(['refund_pending']);
    // К возврату ноль (поздняя отмена при 0%) — должны ничего, не держит.
    await pool.query(`UPDATE tour_payments SET refund_due = 0 WHERE id = $1`, [payment]);
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    // Бронь не отменена — платёж уйдёт оператору, возврата нет, не держит.
    // Своя бронь: отменённую в работу не вернуть (триггер 1458).
    const kept = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
         tourist_email, booking_status, payment_status, paid_at)
       VALUES ($1, CURRENT_DATE - 5, 1, $2, 'Иван', '+79990009999', 'refund@example.com', 'completed', 'paid', NOW() - interval '9 days')
       RETURNING id`, [tourId, uid],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO tour_payments (booking_id, operator_id, retail_amount, net_amount, commission_amount, commission_rate, status, refund_due)
       VALUES ($1, $2, 5000, 4500, 500, 10, 'HELD', 2500)`, [kept, operatorId],
    );
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    await pool.query(`UPDATE tour_payments SET refund_due = 2500 WHERE id = $1`, [payment]);
    expect(await findEraseBlockers(pool, uid)).toEqual(['refund_pending']);

    // Администратор отметил возврат (POST /api/admin/finance/refunds) — удаление проходит.
    await pool.query(
      `UPDATE tour_payments SET status = 'REFUNDED', refunded_at = NOW(), refund_amount = 2500,
         refund_reason = 'перевод СБП, операция 12345' WHERE id = $1`, [payment],
    );
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT tourist_phone FROM operator_bookings WHERE id = $1`, [booking])).rows)
      .toEqual([{ tourist_phone: null }]);
  });

  it('удаление (б): карточка с его бронью и чужой заявкой, ручная карточка партнёра с его бронью, карточка с заявкой, которой уже нет, — не доказанно его: поля, заметки, задачи и касания целы, его связи и события ушли, ответ — «могли быть вашими» и куда написать (#2327, круг 9)', async () => {
    const { createManualContact } = await import('@/lib/crm/contact-queries');
    const { listContactEvents, recordSourceEvent } = await import('@/lib/crm/events');
    const { UNLINKED_WHERE } = await import('@/lib/crm/source-specs');
    const { UNPROVEN_CARD_KEEP, unprovenCrmSentence } = await import('@/lib/account/erase');
    const uid = await freshTourist('unproven');
    // 1. Его бронь первой: в карточке его имя, почта, согласие и ссылка на его
    // аккаунт; потом заявка тем же номером — «Андрей», он это или брат, не сказать.
    const p1 = await erasePartner('unproven1', uid);
    const his1 = await bookingWith(p1.tour, uid, 'Андрей Первый', '+79996662001', 'andrey.first@example.com',
      { at: '2026-09-12T10:00:00Z', ip: '203.0.113.61' });
    const card1 = await linkTo('operator_booking', his1);
    const lead1 = await leadFor(p1.partner, 'Андрей', '+79996662001', 'andrey-work@example.com');
    expect(await linkTo('lead', lead1)).toBe(card1);
    await pool.query(`UPDATE crm_contacts SET notes = 'Боится высоты', tags = ARRAY['высота'] WHERE id = $1`, [card1]);
    const task1 = (await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, contact_id, title, details, due_at)
       VALUES ($1, $2, 'Перезвонить про высоту', 'спросить про маршрут', NOW() + interval '1 day') RETURNING id`, [p1.partner, card1],
    )).rows[0].id;
    const touches = await touchesIn(p1.partner, card1);
    const hisEvent = await statusEvent(p1.partner, card1, 'operator_booking', his1,
      { from: 'confirmed', to: 'cancelled', reason: 'Андрей заболел' }, { kind: 'tourist', user: uid });
    const leadEvent = await statusEvent(p1.partner, card1, 'lead', lead1, { from: 'new', to: 'in_progress', comment: 'перезвонить вечером' });
    // Сообщения его беседы с партнёром (recordUserEvent: по аккаунту, без источника).
    const opUser = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Оператор (б)', 'x', 'operator') RETURNING id`,
      [`erase-op-unproven-${uid}@example.com`],
    )).rows[0].id;
    const conv = (await pool.query<{ id: string }>(`INSERT INTO conversations (created_by) VALUES ($1) RETURNING id`, [uid])).rows[0].id;
    await pool.query(
      `INSERT INTO conversation_participants (conversation_id, user_id, role) VALUES ($1, $2, 'tourist'), ($1, $3, 'operator')`,
      [conv, uid, opUser],
    );
    const chatIn = (await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, actor_user_id, title, payload)
       VALUES ($1, $2, 'message_in', 'tourist', $3, 'Сообщение от клиента в чате платформы', $4::jsonb) RETURNING id`,
      [p1.partner, card1, uid, JSON.stringify({ conversation_id: conv })],
    )).rows[0].id;
    const chatOut = (await pool.query<{ id: string }>(
      `INSERT INTO crm_events (partner_id, contact_id, kind, actor_kind, actor_user_id, title, payload)
       VALUES ($1, $2, 'message_out', 'partner_user', $3, 'Сообщение клиенту в чате платформы', $4::jsonb) RETURNING id`,
      [p1.partner, card1, opUser, JSON.stringify({ conversation_id: conv })],
    )).rows[0].id;
    const before1 = await cardFull(card1);
    expect(before1).toMatchObject({
      user_id: uid, display_name: 'Андрей Первый', email_norm: 'andrey.first@example.com', pd_consent_ip: '203.0.113.61',
    });
    // 2. Ручная карточка партнёра на Марию; его бронь тем же номером дописала
    // туда ссылку на его аккаунт и его почту.
    const p2 = await erasePartner('unproven2', uid);
    const manual = await createManualContact(p2.partner, {
      display_name: 'Мария Иванова', phone: '+79996662002', notes: 'Диабет, инсулин в холодильнике гида', tags: ['диабет'],
    });
    if (manual.outcome !== 'created') throw new Error(`ручная карточка не заведена: ${manual.outcome}`);
    const card2 = manual.id;
    const his2 = await bookingWith(p2.tour, uid, 'Андрей', '+79996662002', 'andrey-maria@example.com');
    expect(await linkTo('operator_booking', his2)).toBe(card2);
    const before2 = await cardFull(card2);
    expect(before2).toMatchObject({ user_id: uid, email_norm: 'andrey-maria@example.com' });
    // 3. Карточку завела заявка, которую потом удалили (внешнего ключа на связь
    // нет): чья она была, не узнать; его бронь легла туда же.
    const p3 = await erasePartner('unproven3', uid);
    const lead3 = await leadFor(p3.partner, 'Гость', '+79996662003');
    const card3 = await linkTo('lead', lead3);
    await pool.query(`DELETE FROM leads WHERE id = $1`, [lead3]);
    const his3 = await pastBooking(p3.tour, uid, 'Андрей', '+79996662003');
    expect(await linkTo('operator_booking', his3)).toBe(card3);
    const before3 = await cardFull(card3);

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // Поля карточек — как были; снята только ссылка на его аккаунт.
    expect(await cardFull(card1)).toEqual({ ...before1, user_id: null });
    expect(await cardFull(card2)).toEqual({ ...before2, user_id: null });
    expect(await cardFull(card3)).toEqual({ ...before3, user_id: null });
    // Его связей нет нигде; чужие на месте.
    expect(await linksOf(card1)).toEqual([`lead:${lead1}`]);
    expect(await linksOf(card2)).toEqual([]);
    expect(await linksOf(card3)).toEqual([`lead:${lead3}`]);
    expect((await pool.query(
      `SELECT count(*)::int AS n FROM crm_contact_links WHERE source_kind = 'operator_booking' AND source_id = ANY($1::text[])`,
      [[his1, his2, his3]],
    )).rows).toEqual([{ n: 0 }]);
    // Его события ушли из ленты и обезличены; событие заявки, задача и касания — целы.
    expect(await eventRow(hisEvent)).toEqual({ c: null, title: 'Бронь тура: смена статуса', payload: { from: 'confirmed', to: 'cancelled' } });
    expect(await eventRow(chatIn)).toMatchObject({ c: null, payload: { conversation_id: conv } });
    expect(await eventRow(chatOut)).toMatchObject({ c: null, payload: { conversation_id: conv } });
    expect(await eventRow(leadEvent)).toEqual({
      c: card1, title: 'Бронь тура: смена статуса', payload: { from: 'new', to: 'in_progress', comment: 'перезвонить вечером' },
    });
    expect((await pool.query(`SELECT title, details FROM crm_tasks WHERE id = $1`, [task1])).rows)
      .toEqual([{ title: 'Перезвонить про высоту', details: 'спросить про маршрут' }]);
    const feed = await listContactEvents(p1.partner, card1);
    expect(feed.map((e) => e.id).sort()).toEqual([leadEvent, ...touches.values()].sort());
    // Построчный сторож: касание вида k пережило удаление нетронутым ⇔ вид
    // назван в UNPROVEN_CARD_KEEP. Путь начнёт их обезличивать — запись станет
    // ложью и покраснеет здесь.
    const survived: string[] = [];
    for (const [kind, id] of touches) {
      const row = await eventRow(id);
      if (row.c === card1 && row.title === `Рукой партнёра: ${kind}` && row.payload.details === 'ингалятор в рюкзаке') survived.push(kind);
    }
    expect(survived.sort()).toEqual(Object.keys(UNPROVEN_CARD_KEEP)
      .filter((k) => k.startsWith('crm_events.')).map((k) => k.slice('crm_events.'.length)).sort());
    expect(survived.length).toBeGreaterThan(0);
    // Его бронь клиентом снова не стала: задел её не видит, событие по ней
    // карточку не заводит, у партнёра по-прежнему одна карточка.
    expect((await pool.query(
      `SELECT count(*)::int AS n FROM operator_bookings s JOIN operator_tours t ON t.id = s.operator_tour_id
        WHERE s.id = $1 AND ${UNLINKED_WHERE.operator_booking}`, [his1],
    )).rows).toEqual([{ n: 0 }]);
    expect(await recordSourceEvent({
      sourceKind: 'operator_booking', sourceId: his1, kind: 'status_change', actorKind: 'partner_user', title: 'Бронь тура: оплата отмечена',
    })).toEqual({ outcome: 'no_contact' });
    expect((await pool.query(`SELECT count(*)::int AS n FROM crm_contacts WHERE partner_id = $1`, [p1.partner])).rows)
      .toEqual([{ n: 1 }]);
    // Ответ: правда без угадывания — остались, могли быть его, куда написать.
    expect(ok.json.kept).toEqual([]);
    expect(ok.json.crm).toEqual({ cards: 3, partners: 3 });
    const sentence = unprovenCrmSentence({ cards: 3, partners: 3 })!;
    expect(sentence).toContain('У 3 партнёров остались карточки клиентов, где были и ваши заявки.');
    expect(sentence).toContain('могли быть вашими');
    expect(sentence).toContain('info@vedarai.ru');
    expect(ok.json.message).toContain(sentence);
    expect(ok.json.message).not.toContain('персональные данные стёрты');
    // В карточке осталась заметка партнёра «Боится высоты» — ответ её называет.
    expect((await cardFull(card1)).notes).toBe('Боится высоты');
    expect(ok.json.message).toMatch(/записи партнёра о клиенте \(заметки, метки, задачи/);

    // Он пишет; администратор стирает карточку по обращению. Стирается ровно
    // то, что обещают ответ и экран: поля и записи партнёра в карточке. Сама
    // заявка «Андрей» в ней — может быть, его брата с тем же номером — цела, и
    // ответ говорит это («Сами заявки это не стирает»), а не «стёрто всё».
    const { eraseCrmContactOnRequest, ERASED_NAME } = await import('@/lib/account/erase');
    const { getContactCard } = await import('@/lib/crm/contact-queries');
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      expect(await eraseCrmContactOnRequest(tx, card1)).toMatchObject({ partnerId: p1.partner });
      await tx.query('COMMIT');
    } finally {
      tx.release();
    }
    expect(ok.json.message).toContain('Сами заявки это не стирает: имя и телефон, записанные в заявке, остаются у партнёра.');
    expect((await pool.query(`SELECT name, phone FROM leads WHERE id = $1`, [lead1])).rows)
      .toEqual([{ name: 'Андрей', phone: '+79996662001' }]);
    const after = await getContactCard(p1.partner, card1);
    expect(after).toMatchObject({ display_name: ERASED_NAME, phone: null, email: null, notes: null });
    // Источник по-прежнему несёт имя из своей строки — экран карточки со
    // стёртым клиентом им не подписывает (рендер — crm-erase-on-request).
    expect(after!.sources.map((x) => [x.kind, x.person_name])).toEqual([['lead', 'Андрей']]);
  });

  it('удаление (в): семейный номер — карточка матери с её аккаунтом цела, её чат по-прежнему ложится в неё, его бронь и событие ушли; карточка с её аккаунтом и одной его бронью — тоже не его (#2327, круг 9)', async () => {
    const { recordUserEvent } = await import('@/lib/crm/events');
    const { unprovenCrmSentence } = await import('@/lib/account/erase');
    const uid = await freshTourist('family');
    const mother = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Мария Семейная', 'x', 'tourist') RETURNING id`,
      [`erase-mother-${uid}@example.com`],
    )).rows[0].id;
    const p = await erasePartner('family', uid);
    const hers = await pastBooking(p.tour, mother, 'Мария Семейная', '+79996663001');
    const card = await linkTo('operator_booking', hers);
    await pool.query(`UPDATE crm_contacts SET notes = 'Мария: давление, таблетки', tags = ARRAY['давление'] WHERE id = $1`, [card]);
    const herEvent = await statusEvent(p.partner, card, 'operator_booking', hers, { from: 'new', to: 'confirmed', comment: 'место у окна' });
    // Он — тем же номером в другой записи: склейка кладёт его бронь в её карточку.
    const his = await pastBooking(p.tour, uid, 'Андрей', '+7 999 666-30-01');
    expect(await linkTo('operator_booking', his)).toBe(card);
    const hisEvent = await statusEvent(p.partner, card, 'operator_booking', his,
      { from: 'confirmed', to: 'cancelled', reason: 'Андрей простыл' }, { kind: 'tourist', user: uid });
    const before = await cardFull(card);
    expect(before.user_id).toBe(mother);
    // У второго партнёра карточка матери, чью связь с её бронью уже сняли:
    // кроме его брони в ней ничего, но ссылка на аккаунт — её. Карточка не
    // доказанно его, и поля её целы.
    const p2 = await erasePartner('family2', uid);
    const hers2 = await pastBooking(p2.tour, mother, 'Мария Семейная', '+79996663002');
    const card2 = await linkTo('operator_booking', hers2);
    await pool.query(`DELETE FROM crm_contact_links WHERE contact_id = $1`, [card2]);
    await pool.query(`UPDATE crm_contacts SET notes = 'Мария: давление' WHERE id = $1`, [card2]);
    const his2 = await pastBooking(p2.tour, uid, 'Андрей', '+79996663002');
    expect(await linkTo('operator_booking', his2)).toBe(card2);
    const before2 = await cardFull(card2);
    expect(before2.user_id).toBe(mother);

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(await cardFull(card)).toEqual(before);
    expect(await cardFull(card2)).toEqual(before2);
    expect(await linksOf(card2)).toEqual([]);
    expect(await linksOf(card)).toEqual([`operator_booking:${hers}`]);
    expect(await eventRow(herEvent)).toMatchObject({ c: card, payload: { from: 'new', to: 'confirmed', comment: 'место у окна' } });
    expect(await eventRow(hisEvent)).toMatchObject({ c: null, payload: { from: 'confirmed', to: 'cancelled' } });
    expect((await pool.query(`SELECT user_id::text AS u, tourist_name, tourist_phone FROM operator_bookings WHERE id = $1`, [hers])).rows)
      .toEqual([{ u: mother, tourist_name: 'Мария Семейная', tourist_phone: '+79996663001' }]);
    expect(await recordUserEvent({
      partnerId: p.partner, userId: mother, kind: 'message_in', actorKind: 'tourist', title: 'Сообщение от клиента в чате платформы',
    })).toMatchObject({ outcome: 'recorded', contactId: card });
    expect(ok.json.crm).toEqual({ cards: 2, partners: 2 });
    expect(ok.json.message).toContain(unprovenCrmSentence({ cards: 2, partners: 2 })!);
  });

  it('удаление (г): аккаунт MAX «Путешественник» — его карточка с его аккаунтом стирается целиком, хотя имена в ней другие; заявка на его же имя у другого партнёра карточку его не делает (#2327, круг 9)', async () => {
    const uid = await freshTourist('max-traveler');
    await pool.query(`UPDATE users SET name = 'Путешественник', email = $2, max_user_id = $3 WHERE id = $1`,
      [uid, `max_${uid}@max.local`, 7000000 + Math.floor(Math.random() * 99999)]);
    const p1 = await erasePartner('maxown', uid);
    const card = await linkTo('operator_booking', await pastBooking(p1.tour, uid, 'Андрей Петров', '+79996664001'));
    // Бронь за жену тем же номером — тоже его запись: он её оставил.
    expect(await linkTo('operator_booking', await pastBooking(p1.tour, uid, 'Мария Петрова', '+79996664001'))).toBe(card);
    expect((await cardFull(card)).user_id).toBe(uid);
    // У другого партнёра — заявка «Андрей Петров» с его номером и его бронь:
    // заявку столбец к аккаунту не привязывает, и совпавшее имя этого не меняет.
    const p2 = await erasePartner('maxlead', uid);
    const lead = await leadFor(p2.partner, 'Андрей Петров', '+79996664002', 'andrey.max@example.com');
    const leadCard = await linkTo('lead', lead);
    expect(await linkTo('operator_booking', await pastBooking(p2.tour, uid, 'Андрей Петров', '+79996664002'))).toBe(leadCard);
    const leadBefore = await cardFull(leadCard);

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    await erasedCard(card);
    expect(await cardFull(leadCard)).toEqual({ ...leadBefore, user_id: null });
    expect(await linksOf(leadCard)).toEqual([`lead:${lead}`]);
    expect(ok.json.crm).toEqual({ cards: 1, partners: 1 });
  });

  it('удаление: бронь жилья, заезд по которой наступил, — отказ ongoing_stay с исполнимым советом; до заезда — upcoming_stay, и гость правда может отменить (#2327, ревью седьмого круга)', async () => {
    // Ревью: совет «Отмените бронь жилья» давался и после заезда, а роут отмены
    // гостя такую бронь не отменяет (заезд позже сегодняшнего по Камчатке).
    const uid = await freshTourist('stay-ongoing');
    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом заезда', 'guesthouse', '{"lat":53.0,"lng":158.6}', FALSE, 'approved') RETURNING id`,
      [operatorId],
    )).rows[0].id;
    const stay = (await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - 1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 5,
               6, 1, 3000, 18000, 'pending') RETURNING id`, [acc, uid],
    )).rows[0].id;
    const cancelAs = async () => {
      authAs.userId = uid;
      const { NextRequest } = await import('next/server');
      const { POST } = await import('@/app/api/stay/bookings/[id]/cancel/route');
      const res = await POST(new NextRequest(`http://localhost/api/stay/bookings/${stay}/cancel`, { method: 'POST' }) as unknown as NextRequest,
        { params: Promise.resolve({ id: stay }) });
      authAs.userId = userId;
      return res.status;
    };
    const during = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(during.status).toBe(409);
    expect(during.json.blockers).toEqual(['ongoing_stay']);
    expect(during.json.error).toContain('Дождитесь выезда');
    expect(during.json.error).toContain('напишите в поддержку');
    expect(during.json.error).not.toContain('Отмените бронь жилья');
    // Совет «отмените» тут и правда неисполним: роут отмены гостя её не отменяет.
    expect(await cancelAs()).toBe(422);
    // Заезд завтра по Камчатке — «отмените», и отмена гостя проходит.
    await pool.query(
      `UPDATE accommodation_bookings SET check_in_date = (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 1 WHERE id = $1`, [stay],
    );
    const before = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(before.json.blockers).toEqual(['upcoming_stay']);
    expect(before.json.error).toContain('Отмените бронь жилья или дождитесь выезда');
    expect(await cancelAs()).toBe(200);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
  });

  it('удаление: его бронь, аренда, заказ мест и бронь жилья, не привязанные к CRM, после удаления клиентом не становятся — ни хук, ни задел не заводят карточку со ссылкой на стёртый аккаунт (#2327, ревью седьмого круга)', async () => {
    // Ревью: хук отказал, задел ещё не прошёл — после удаления обезличенная
    // бронь оставалась годной для задела, и по ключу аккаунта (почта .invalid
    // не ключ, телефон стёрт) в CRM партнёра появлялась карточка с user_id
    // стёртого аккаунта.
    const { linkContactFromSource, UNLINKED_COUNT_SQL } = await import('@/lib/crm/contacts');
    const uid = await freshTourist('unlinked');
    const p = await erasePartner('unlinked', uid);
    const bk = await pastBooking(p.tour, uid, 'Андрей', '+79993330666');
    const item = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка задела', 'tents', 500, 1, 1, FALSE, 'approved') RETURNING id`, [p.partner],
    )).rows[0].id;
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, user_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, $2, 'Андрей', 'andrey-unlinked@example.com', '+79993330667', CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'completed')
       RETURNING id`, [item, uid],
    )).rows[0].id;
    const vehicle = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка задела', 20) RETURNING id`,
      [p.partner],
    )).rows[0].id;
    const trip = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE - 5, 'Петропавловск', 'Мутновский', 20, 'completed') RETURNING id`, [vehicle],
    )).rows[0].id;
    const seat = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status, contact_phone)
       VALUES ($1, $2, 1, 'confirmed', '+79993330668') RETURNING id`, [trip, uid],
    )).rows[0].id;
    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, is_active, moderation_status)
       VALUES ($1, 'Гостевой дом задела', 'guesthouse', '{"lat":53.0,"lng":158.6}', FALSE, 'approved') RETURNING id`, [p.partner],
    )).rows[0].id;
    const stay = (await pool.query<{ id: string }>(
      `INSERT INTO accommodation_bookings (accommodation_id, user_id, check_in_date, check_out_date, nights, adults,
         room_price_per_night, total_price, status)
       VALUES ($1, $2, CURRENT_DATE - 9, CURRENT_DATE - 7, 2, 1, 3000, 6000, 'completed') RETURNING id`, [acc, uid],
    )).rows[0].id;
    const KINDS = ['operator_booking', 'gear_rental', 'transfer_seat_booking', 'accommodation_booking'] as const;
    const counts = async () => Promise.all(KINDS.map(async (k) => (await pool.query<{ n: number }>(UNLINKED_COUNT_SQL[k])).rows[0].n));
    const before = await counts();

    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    // Задел их больше не видит — счёт непривязанных упал на каждую.
    expect(await counts()).toEqual(before.map((n) => n - 1));
    // Хук по ним не заводит карточку.
    for (const [kind, id] of [['operator_booking', bk], ['gear_rental', rental], ['transfer_seat_booking', seat],
      ['accommodation_booking', stay]] as const) {
      expect(await linkContactFromSource(kind, id), kind).toEqual({ outcome: 'no_source' });
    }
    expect((await pool.query(`SELECT count(*)::int AS n FROM crm_contacts WHERE user_id = $1 OR partner_id = $2`, [uid, p.partner])).rows)
      .toEqual([{ n: 0 }]);
  });

  it('удаление: владелец проката — позиция на витрине или незакрытая аренда держат (409), закрытая аренда — нет (#2327, четвёртый круг)', async () => {
    // Ревью: скрытая карточка без туров и окна чата, но с палаткой на
    // витрине — удаление проходило, и заявки на прокат с телефоном клиента
    // шли бы в мессенджер человека, который с платформой простился.
    const uid = await freshTourist('gear-owner');
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, widget_enabled, slug, user_id, telegram_chat_id)
       VALUES ('Прокат-владелец', 'gear', '{}', TRUE, FALSE, FALSE, $2, $1, 5552002) RETURNING id`,
      [uid, `erase-gear-${uid.slice(0, 8)}`],
    )).rows[0].id;
    const item = (await pool.query<{ id: string }>(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1, 'Палатка', 'tents', 500, 2, 2, TRUE, 'approved') RETURNING id`, [partner],
    )).rows[0].id;
    const onShelf = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(onShelf.status).toBe(409);
    expect(onShelf.json.blockers).toEqual(['partner_live_business']);
    // Отказ называет прокат и то, что его снимает, — а не только туры и жильё.
    expect(onShelf.json.error).toContain('прокат снаряжения на витрине');
    expect(onShelf.json.error).toContain('аренды закрыты');

    // Позиция снята с витрины, но аренда на будущие дни ещё не закрыта.
    await pool.query(`UPDATE gear_items SET is_active = FALSE WHERE id = $1`, [item]);
    const rental = (await pool.query<{ id: string }>(
      `INSERT INTO gear_rentals (gear_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, 'Клиент проката', 'client@example.com', '+79993332211', CURRENT_DATE + 2, CURRENT_DATE + 4, 1, 2, 1000, 1000, 'pending')
       RETURNING id`, [item],
    )).rows[0].id;
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);
    // Срок прошёл, а снаряжение выдано и не возвращено — дело не закрыто,
    // помечена ли аренда просроченной или ещё нет.
    await pool.query(
      `UPDATE gear_rentals SET start_date = CURRENT_DATE - 6, end_date = CURRENT_DATE - 4, status = 'active' WHERE id = $1`, [rental],
    );
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);
    await pool.query(`UPDATE gear_rentals SET status = 'overdue' WHERE id = $1`, [rental]);
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);
    // Подтверждённая, но так и не выданная аренда с прошедшим сроком — не
    // дело: снаряжение у партнёра. Её не держит отказ — это видно по 200 ниже.
    await pool.query(
      `INSERT INTO gear_rentals (gear_id, customer_name, customer_email, customer_phone, start_date, end_date, quantity,
         days_count, base_price, total_price, status)
       VALUES ($1, 'Клиент давний', 'old@example.com', '+79993332212', CURRENT_DATE - 9, CURRENT_DATE - 7, 1, 2, 1000, 1000, 'confirmed')`,
      [item],
    );

    await pool.query(`UPDATE gear_rentals SET status = 'completed' WHERE id = $1`, [rental]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT telegram_chat_id::text AS chat FROM partners WHERE id = $1`, [partner])).rows)
      .toEqual([{ chat: '5552002' }]);
  });

  it('удаление: перевозчик с заказами мест в его машинах на будущую поездку — отказ (409); прошедшая поездка и отменённый заказ не держат (#2327, четвёртый круг)', async () => {
    // Заказчик ждёт машину, а напоминание о заказе с его именем идёт в
    // мессенджер перевозчика — то же живое дело, что предстоящая бронь тура.
    const uid = await freshTourist('carrier-owner');
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, widget_enabled, slug, user_id, telegram_chat_id)
       VALUES ('Перевозчик-владелец', 'transfer', '{}', TRUE, FALSE, FALSE, $2, $1, 5552003) RETURNING id`,
      [uid, `erase-carrier-${uid.slice(0, 8)}`],
    )).rows[0].id;
    const vehicle = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка владельца', 20) RETURNING id`,
      [partner],
    )).rows[0].id;
    const trip = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE + 3, 'Петропавловск', 'Мутновский', 20, 'planned') RETURNING id`,
      [vehicle],
    )).rows[0].id;
    // Отменённый заказ на ту же поездку — не дело. Удалением не проверить:
    // прошедшее, оно стёрло бы аккаунт до следующих шагов; тот же SQL отказа.
    const { findEraseBlockers } = await import('@/lib/account/erase');
    await pool.query(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status) VALUES ($1, $2, 1, 'cancelled')`,
      [trip, otherUserId],
    );
    expect(await findEraseBlockers(pool, uid)).toEqual([]);
    const order = (await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status) VALUES ($1, $2, 2, 'requested') RETURNING id`,
      [trip, otherUserId],
    )).rows[0].id;
    const live = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(live.status).toBe(409);
    expect(live.json.blockers).toEqual(['partner_live_business']);
    expect(live.json.error).toContain('заказы мест в ваших машинах');
    await pool.query(`UPDATE transfer_seat_bookings SET status = 'confirmed' WHERE id = $1`, [order]);
    expect((await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' })).status).toBe(409);

    // Поездка состоялась.
    await pool.query(`UPDATE transfer_trips SET trip_date = CURRENT_DATE - 2, status = 'completed' WHERE id = $1`, [trip]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT telegram_chat_id::text AS chat FROM partners WHERE id = $1`, [partner])).rows)
      .toEqual([{ chat: '5552003' }]);
  });

  it('удаление: запросы мест, подключённые к его Telegram, — его: ждущий ответа и предстоящая бронь из запроса держат (409), прошедшие стираются вместе с бронью; чужие, MAX и без чата не тронуты (#2327, четвёртый круг)', async () => {
    // Ревью: запрос мест, к которому он привязал свой Telegram кнопкой
    // «Старт», хранил имя и телефон, а ответ говорил «найти их по вам
    // нельзя». Бронь, которую завёл такой запрос, лежит без user_id и без метки.
    const { randomBytes } = await import('node:crypto');
    const uid = await freshTourist('seat-req');
    const tg = Number((await pool.query<{ tg: string }>(`SELECT telegram_id::text AS tg FROM users WHERE id = $1`, [uid])).rows[0].tg);
    const request = async (o: { channel: string; chat: number | null; phone: string; status?: string; bookingId?: string }) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO tour_seat_requests (tour_id, operator_id, tour_date, participants, tourist_name, tourist_phone,
           reply_channel, tourist_chat_id, status_token_hash, status, booking_id, deadline_at, pd_consent_at, pd_consent_ip)
         VALUES ($1, $2, CURRENT_DATE + 5, 1, 'Иван из запроса', $3, $4, $5, $6, $7, $8, NOW() + interval '2 hours', NOW(), '203.0.113.7')
         RETURNING id`,
        [tourId, operatorId, o.phone, o.channel, o.chat, randomBytes(32).toString('hex'), o.status ?? 'pending', o.bookingId ?? null],
      )).rows[0].id;
    const mine = await request({ channel: 'telegram', chat: tg, phone: '+79994440001' });
    // Контроль: чужой Telegram, MAX с тем же числом, ответ по телефону.
    const foreign = await request({ channel: 'telegram', chat: tg + 1, phone: '+79994440002', status: 'expired' });
    const maxSame = await request({ channel: 'max', chat: tg, phone: '+79994440003', status: 'expired' });
    const byPhone = await request({ channel: 'phone', chat: null, phone: '+79994440004', status: 'expired' });
    // Граница: бронь, записанная на ДРУГОЙ аккаунт, не становится его, даже
    // если на неё ссылается запрос из его чата.
    const othersBooking = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone, booking_status)
       VALUES ($1, CURRENT_DATE - 30, 1, $2, 'Турист Б', '+79994440005', 'completed') RETURNING id`, [tourId, otherUserId],
    )).rows[0].id;
    await request({ channel: 'telegram', chat: tg, phone: '+79994440005', status: 'confirmed', bookingId: othersBooking });

    const waiting = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(waiting.status).toBe(409);
    expect(waiting.json.blockers).toEqual(['pending_seat_request']);

    // Оператор ответил «Есть места»: бронь заведена без userId и без метки
    // канала (answerSeatRequest → reserveBooking) — предстоящая держит.
    const bk = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, user_id, tourist_name, tourist_phone,
         booking_status, created_via, metadata)
       VALUES ($1, CURRENT_DATE + 5, 1, NULL, 'Иван из запроса', '+79994440001', 'confirmed', 'seat_request', $2::jsonb) RETURNING id`,
      [tourId, JSON.stringify({ seat_request_id: mine })],
    )).rows[0].id;
    await pool.query(`UPDATE tour_seat_requests SET status = 'confirmed', booking_id = $2, answered_at = NOW() WHERE id = $1`, [mine, bk]);
    const upcoming = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(upcoming.status).toBe(409);
    expect(upcoming.json.blockers).toEqual(['upcoming_unlinked_booking']);

    // Поездка состоялась.
    await pool.query(`UPDATE operator_bookings SET booking_date = CURRENT_DATE - 3, booking_status = 'completed' WHERE id = $1`, [bk]);
    await pool.query(`UPDATE tour_seat_requests SET tour_date = CURRENT_DATE - 3 WHERE id = $1`, [mine]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);

    const req = async (id: string) => (await pool.query(
      `SELECT tourist_name, tourist_phone, tourist_chat_id::text AS chat, pd_consent_ip, status FROM tour_seat_requests WHERE id = $1`, [id],
    )).rows[0];
    expect(await req(mine)).toEqual({
      tourist_name: 'Удалённый пользователь', tourist_phone: '', chat: null, pd_consent_ip: null, status: 'confirmed',
    });
    expect((await pool.query(`SELECT user_id::text AS uid, tourist_name, tourist_phone FROM operator_bookings WHERE id = $1`, [bk])).rows)
      .toEqual([{ uid, tourist_name: 'Удалённый пользователь', tourist_phone: null }]);
    expect(await req(foreign)).toMatchObject({ tourist_name: 'Иван из запроса', tourist_phone: '+79994440002', chat: String(tg + 1) });
    expect(await req(maxSame)).toMatchObject({ tourist_name: 'Иван из запроса', tourist_phone: '+79994440003', chat: String(tg) });
    expect(await req(byPhone)).toMatchObject({ tourist_name: 'Иван из запроса', tourist_phone: '+79994440004' });
    expect((await pool.query(`SELECT user_id::text AS uid, tourist_name, tourist_phone FROM operator_bookings WHERE id = $1`, [othersBooking])).rows)
      .toEqual([{ uid: otherUserId, tourist_name: 'Турист Б', tourist_phone: '+79994440005' }]);
    expect(ok.json.message).toContain('Запросы мест в туре, оставленные без входа в аккаунт и не подключённые к вашему Telegram');
  });

  it('удаление: заказ мест в машине на будущую поездку блокирует (409), прошедшая поездка — телефон стирается', async () => {
    const uid = await freshTourist('seat');
    const vehicle = await pool.query<{ id: string }>(
      `INSERT INTO transfer_fleet_vehicles (partner_id, kind, title, seats) VALUES ($1, 'vahtovka', 'Вахтовка', 20) RETURNING id`,
      [operatorId],
    );
    const trip = await pool.query<{ id: string }>(
      `INSERT INTO transfer_trips (vehicle_id, trip_date, from_text, to_text, seats_total, status)
       VALUES ($1, CURRENT_DATE + 5, 'Петропавловск', 'Мутновский', 20, 'planned') RETURNING id`,
      [vehicle.rows[0].id],
    );
    const seat = await pool.query<{ id: string }>(
      `INSERT INTO transfer_seat_bookings (trip_id, ordered_by_user_id, seats, status, contact_phone)
       VALUES ($1, $2, 2, 'requested', '+79991112233') RETURNING id`,
      [trip.rows[0].id, uid],
    );
    // Запрос без ответа перевозчик может отклонить — совет про это.
    const blocked = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(blocked.status).toBe(409);
    expect(blocked.json.blockers).toEqual(['requested_transfer_seat']);
    expect(blocked.json.error).toContain('попросите перевозчика отклонить запрос');
    expect((await pool.query(`SELECT contact_phone FROM transfer_seat_bookings WHERE id = $1`, [seat.rows[0].id])).rows)
      .toEqual([{ contact_phone: '+79991112233' }]);
    // Подтверждённый не отменяет никто (declineSeats берёт только requested):
    // совет «попросите отменить» был бы неисполним (ревью круга 10, пункт 4).
    const { declineSeats } = await import('@/lib/transfers/service');
    await pool.query(`UPDATE transfer_seat_bookings SET status = 'confirmed' WHERE id = $1`, [seat.rows[0].id]);
    const declined = await declineSeats({ bookingId: seat.rows[0].id, partnerId: operatorId, reason: 'проверка: отказ по подтверждённому' });
    expect(declined.ok).toBe(false);
    const confirmed = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(confirmed.status).toBe(409);
    expect(confirmed.json.blockers).toEqual(['upcoming_transfer_seat']);
    expect(confirmed.json.error).toContain('дождитесь даты поездки');
    expect(confirmed.json.error).not.toMatch(/попросите перевозчика (отменить|отклонить)/i);

    // Перевозчик отменил поездку — живого дела больше нет.
    await pool.query(`UPDATE transfer_trips SET status = 'cancelled' WHERE id = $1`, [trip.rows[0].id]);
    const ok = await callDelete(uid, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await pool.query(`SELECT contact_phone FROM transfer_seat_bookings WHERE id = $1`, [seat.rows[0].id])).rows)
      .toEqual([{ contact_phone: null }]);
  });

  it('ответ на удаление: ничего не осталось — «стёрты»; осталось — названо, и каждый счёт выполнился на настоящей базе', async () => {
    // Счёт оставшегося идёт в той же транзакции после стирания; упавший счёт
    // дал бы «не удалось проверить» (unchecked) — здесь его быть не должно:
    // это доказывает, что SQL каждой записи ERASE_KEEP выполняется.
    const clean = await freshTourist('clean');
    const r1 = await callDelete(clean, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r1.status).toBe(200);
    expect(r1.json.unchecked).toEqual([]);
    expect(r1.json.kept).toEqual([]);
    expect(r1.json.message).toMatch(/^Аккаунт удалён, персональные данные стёрты\./);

    const reporter = await freshTourist('reporter');
    await pool.query(
      `INSERT INTO place_safety_reports (place_id, user_id, is_ok, note) VALUES ('p-erase', $1, FALSE, 'мост через ручей смыло')`,
      [reporter],
    );
    const r2 = await callDelete(reporter, { confirm: true, phrase: 'УДАЛИТЬ' });
    expect(r2.status).toBe(200);
    expect(r2.json.unchecked).toEqual([]);
    expect(r2.json.kept).toEqual([{ category: 'ваши наблюдения о состоянии мест', why: expect.any(String), count: 1 }]);
    expect(r2.json.message).not.toContain('персональные данные стёрты');
    expect(r2.json.message).toContain('Осталось: ваши наблюдения о состоянии мест');
  });

  it('перепись ПД по файлам схемы совпадает с настоящей базой (сторож account-erase-coverage не слеп)', async () => {
    // Юнит-сторож полноты судит по разбору baseline и миграций. Разбор,
    // потерявший таблицу или ключ, сделал бы его зелёным впустую — поэтому
    // та же перепись снимается с information_schema базы, собранной из тех
    // же файлов, и обязана совпасть до колонки.
    const { personDataCensus, recordEraseSteps, schemaFromDatabase, schemaFromRepo } = await import('../helpers/pd-census');
    const erased = new Set((await recordEraseSteps()).map((s) => s.table));
    const asObject = (m: Map<string, unknown>) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)));
    const live = asObject(personDataCensus(await schemaFromDatabase(pool), erased));
    const files = asObject(personDataCensus(schemaFromRepo(), erased));
    expect(Object.keys(live).length).toBeGreaterThan(10);
    expect(files).toEqual(live);
  });

  // ── Волна 0 плана МЧС (docs/safety/MCHS_PLAN.md, С1): одна запись на выход ──
  // До 10.11 форма /register слала два запроса, и каждый писал свою запись
  // контроля: «Я вернулся» закрывал одну, по второй сторож поднимал тревогу.
  const DEVICE_A = 'a'.repeat(64);
  const DEVICE_B = 'b'.repeat(64);
  const watchInput = (phone: string, over: Record<string, unknown> = {}) => ({
    source: 'form' as const,
    userId: null,
    routeName: 'Авачинский перевал',
    routeDescription: null,
    startDate: '2031-07-10',
    endDate: '2031-07-11',
    expectedReturnAt: new Date('2031-07-11T07:00:00Z'),
    region: 'Камчатский край',
    groupSize: 2,
    groupMembers: [{ name: 'Тест Второй', birth_year: 1990 }] as unknown[],
    leaderName: 'Тест',
    leaderPhone: phone,
    leaderEmail: null,
    contactName: 'Контакт',
    contactPhone: '+70000000002',
    contactRelation: null,
    contactTelegramChatId: null,
    contactEmail: null,
    contactConsent: true,
    touristChat: null,
    // Форма шлёт ключ повтора своего устройства; в базе — его SHA-256.
    submitKeyHash: DEVICE_A,
    ...over,
  });
  const rowsOf = async (phone: string) => (await pool.query<{ id: string; completed_at: Date | null }>(
    `SELECT id, completed_at FROM route_registrations WHERE leader_phone = $1 ORDER BY created_at`, [phone],
  )).rows;

  it('контроль с формы: повтор той же формы возвращает ту же запись, правка — новую, закрытая не в счёт', async () => {
    const { createTripWatchOnce } = await import('@/lib/safety/trip-watch');
    const phone = '+70000001001';
    const first = await createTripWatchOnce(watchInput(phone));
    expect(first.repeated).toBe(false);
    const again = await createTripWatchOnce(watchInput(phone));
    expect(again).toEqual({ id: first.id, repeated: true });
    expect(await rowsOf(phone)).toHaveLength(1);

    // Пустые поля сверяются как пустые: повтор формы без времени возврата, без
    // состава и с почтой узнаёт себя так же.
    const sparse = { expectedReturnAt: null, groupMembers: null, leaderEmail: 'test@example.com', routeDescription: 'по тропе' };
    const s1 = await createTripWatchOnce(watchInput(phone, sparse));
    const s2 = await createTripWatchOnce(watchInput(phone, sparse));
    expect(s1.repeated).toBe(false);
    expect(s2).toEqual({ id: s1.id, repeated: true });
    expect(await rowsOf(phone)).toHaveLength(2);

    // Поправил телефон контакта — это другая запись: прежнюю молча не возвращаем,
    // иначе правка потерялась бы.
    const fixed = await createTripWatchOnce(watchInput(phone, { contactPhone: '+70000000003' }));
    expect(fixed.repeated).toBe(false);
    expect(fixed.id).not.toBe(first.id);
    // Состав группы — тоже часть записи.
    const crew = await createTripWatchOnce(watchInput(phone, { groupMembers: [{ name: 'Тест Третий' }] }));
    expect(crew.repeated).toBe(false);
    expect(await rowsOf(phone)).toHaveLength(4);

    // Вернулся и идёт снова теми же датами — новый контроль, а не закрытый старый.
    await pool.query(`UPDATE route_registrations SET completed_at = now(), closed_by = 'link', closed_reason = 'returned' WHERE id = $1`, [first.id]);
    const anew = await createTripWatchOnce(watchInput(phone));
    expect(anew.repeated).toBe(false);
    expect(anew.id).not.toBe(first.id);
  });

  it('контроль с формы: свою запись узнаёт то же устройство или тот же аккаунт; чужой с теми же данными номера не получает', async () => {
    const { createTripWatchOnce } = await import('@/lib/safety/trip-watch');
    const phone = '+70000001011';
    const mine = await createTripWatchOnce(watchInput(phone, { userId, submitKeyHash: DEVICE_A }));
    expect(mine.repeated).toBe(false);
    // Сессия истекла между двумя нажатиями: второй запрос пришёл анонимным,
    // но с того же устройства — ключ тот же.
    expect(await createTripWatchOnce(watchInput(phone, { userId: null, submitKeyHash: DEVICE_A }))).toEqual({ id: mine.id, repeated: true });
    // Тот же аккаунт с другого устройства и вовсе без ключа (старая форма) — запись его.
    expect(await createTripWatchOnce(watchInput(phone, { userId, submitKeyHash: DEVICE_B }))).toEqual({ id: mine.id, repeated: true });
    expect(await createTripWatchOnce(watchInput(phone, { userId, submitKeyHash: null }))).toEqual({ id: mine.id, repeated: true });
    expect(await rowsOf(phone)).toHaveLength(1);

    // Посторонний знает заявку слово в слово (лист с данными группы у него в
    // руках). Номер чужой записи он получить не должен: номер с телефоном
    // руководителя закрывает контроль. Ему пишется своя запись — как до 10.11.
    const strangers = [
      { userId: null, submitKeyHash: null },          // аноним без ключа
      { userId: null, submitKeyHash: DEVICE_B },      // аноним с другого устройства
      { userId: otherUserId, submitKeyHash: null },   // другой аккаунт
    ];
    const seen = new Set([mine.id]);
    let lastStranger = '';
    for (const who of strangers) {
      const theirs = await createTripWatchOnce(watchInput(phone, who));
      expect(theirs.repeated, JSON.stringify(who)).toBe(false);
      expect(seen.has(theirs.id), JSON.stringify(who)).toBe(false);
      seen.add(theirs.id);
      lastStranger = theirs.id;
    }
    // Тем же правилом посторонний узнаёт СВОЮ запись: другой аккаунт с третьего
    // устройства получает свою прежнюю, а не запись первого человека.
    expect(await createTripWatchOnce(watchInput(phone, { userId: otherUserId, submitKeyHash: 'c'.repeat(64) })))
      .toEqual({ id: lastStranger, repeated: true });
    // И запись без владельца и без ключа не достаётся никому: ни анониму, ни вошедшему.
    const orphanPhone = '+70000001013';
    const orphan = await createTripWatchOnce(watchInput(orphanPhone, { userId: null, submitKeyHash: null }));
    for (const who of [{ userId: null, submitKeyHash: null }, { userId, submitKeyHash: DEVICE_A }]) {
      const next = await createTripWatchOnce(watchInput(orphanPhone, who));
      expect(next.repeated, JSON.stringify(who)).toBe(false);
      expect(next.id).not.toBe(orphan.id);
    }
    // В базе — то, что прислали: по ключу устройства запись находится.
    const stored = await pool.query<{ submit_key_hash: string | null }>(
      `SELECT submit_key_hash FROM route_registrations WHERE id = $1`, [mine.id]);
    expect(stored.rows[0]?.submit_key_hash).toBe(DEVICE_A);
  });

  it('контроль с формы: замок занят дольше срока — отказ 55P03, а не вечное ожидание и не вторая запись', async () => {
    const { createTripWatchOnce, tripWatchLockKey, WATCH_LOCK_WAIT_MS } = await import('@/lib/safety/trip-watch');
    const phone = '+70000001012';
    const input = watchInput(phone);
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtext($1::text))', [tripWatchLockKey(phone, input.startDate, input.endDate)]);
      const started = Date.now();
      await expect(createTripWatchOnce(input)).rejects.toMatchObject({ code: '55P03' });
      expect(Date.now() - started).toBeGreaterThanOrEqual(WATCH_LOCK_WAIT_MS - 500);
      expect(await rowsOf(phone)).toHaveLength(0);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    // Замок освободился — та же форма проходит.
    expect((await createTripWatchOnce(input)).repeated).toBe(false);
  }, 20_000);

  it('контроль с формы: пять одинаковых запросов разом — запись одна', async () => {
    const { createTripWatchOnce } = await import('@/lib/safety/trip-watch');
    const phone = '+70000001002';
    // Соединения — заранее: иначе первый запрос успевает закончиться, пока
    // остальные только подключаются, и проверка зеленеет и без замка.
    const { pool: appPool } = await import('@/lib/db-pool');
    const warm = await Promise.all(Array.from({ length: 6 }, () => appPool.connect()));
    warm.forEach((c) => c.release());
    const all = await Promise.all(Array.from({ length: 5 }, () => createTripWatchOnce(watchInput(phone))));
    expect(new Set(all.map((r) => r.id)).size).toBe(1);
    expect(all.filter((r) => !r.repeated)).toHaveLength(1);
    expect(await rowsOf(phone)).toHaveLength(1);
  });

  it('форма /register: сохранить и скачать лист — одна запись, и «Я вернулся» не оставляет открытого двойника', async () => {
    const { NextRequest } = await import('next/server');
    const { POST } = await import('@/app/api/safety/register/route');
    const phone = '+70000001003';
    authAs.userId = userId;
    const kam = (days: number) => new Date(Date.now() + 12 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const payload: Record<string, unknown> = {
      route_name: 'Вулкан Горелый', start_date: kam(2), end_date: kam(3), expected_return_time: '19:00',
      group_size: 2, group_members: [{ name: 'Тест Второй' }],
      leader_name: 'Тест', leader_phone: phone,
      emergency_contact_name: 'Контакт', emergency_contact_phone: '+70000000002',
      emergency_contact_consent: true, accepted_disclaimer: true,
      // Ключ повтора этого устройства — его шлёт форма с запросом на запись.
      submit_key: 'device-key-of-this-form-0001',
    };
    const post = (url: string, ip: string) => POST(new NextRequest(`https://vedarai.ru${url}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(payload),
    }));
    // Ровно то, что делает страница: сначала запись, потом лист.
    const saved = await post('/api/safety/register', '203.0.113.201');
    const savedJson = await saved.json() as { success: boolean; registration_id: string };
    expect(saved.status).toBe(200);
    const sheet = await post('/api/safety/register?pdf=1', '203.0.113.201');
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('content-type')).toBe('application/pdf');
    let rows = await rowsOf(phone);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(savedJson.registration_id);

    // Ответ потерялся на плохой связи, человек нажал ещё раз — та же запись.
    const retry = await (await post('/api/safety/register', '203.0.113.202')).json() as { registration_id: string };
    expect(retry.registration_id).toBe(savedJson.registration_id);

    // Вышел из аккаунта и нажал ещё раз с того же устройства — ключ тот же, запись та же.
    // verifyAuth в этом файле отдаёт authAs.userId как есть: null — запрос без аккаунта.
    (authAs as { userId: string | null }).userId = null;
    const sameDevice = await (await post('/api/safety/register', '203.0.113.203')).json() as { registration_id: string };
    expect(sameDevice.registration_id).toBe(savedJson.registration_id);
    // Посторонний шлёт те же данные без ключа и со своим — чужого номера в ответе нет.
    for (const [i, key] of [undefined, 'stranger-device-key-0001'].entries()) {
      const res = await POST(new NextRequest('https://vedarai.ru/api/safety/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${210 + i}` },
        body: JSON.stringify({ ...payload, submit_key: key }),
      }));
      const json = await res.json() as { success: boolean; registration_id: string };
      expect(json.success).toBe(true);
      expect(json.registration_id).not.toBe(savedJson.registration_id);
      await pool.query(`UPDATE route_registrations SET completed_at = now(), closed_by = 'link', closed_reason = 'cancelled' WHERE id = $1`, [json.registration_id]);
    }
    authAs.userId = userId;

    // Тот же вошедший с другого устройства и из кэша старой формы (ключа нет
    // вовсе) — запись его: узнаётся по аккаунту, а не по ключу. Без этой ноги
    // вошедший турист получал бы вторую открытую запись — тот самый С1.
    const send = async (body: Record<string, unknown>, ip: string) => {
      const res = await POST(new NextRequest('https://vedarai.ru/api/safety/register', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body),
      }));
      return await res.json() as { success: boolean; registration_id: string };
    };
    const { submit_key: _ownKey, ...noKey } = payload;
    expect((await send({ ...payload, submit_key: 'another-device-of-same-user-01' }, '203.0.113.220')).registration_id).toBe(savedJson.registration_id);
    expect((await send(noKey, '203.0.113.221')).registration_id).toBe(savedJson.registration_id);
    const owner = await pool.query<{ user_id: string | null }>(`SELECT user_id FROM route_registrations WHERE id = $1`, [savedJson.registration_id]);
    expect(owner.rows[0]?.user_id).toBe(userId);
    // Другой аккаунт с теми же данными — без ключа и с чужим ключом — чужого номера не получает.
    authAs.userId = otherUserId;
    for (const [i, body] of [noKey, { ...payload, submit_key: 'device-of-another-account-0001' }].entries()) {
      const theirs = await send(body, `203.0.113.${230 + i}`);
      expect(theirs.success).toBe(true);
      expect(theirs.registration_id).not.toBe(savedJson.registration_id);
      await pool.query(`UPDATE route_registrations SET completed_at = now(), closed_by = 'link', closed_reason = 'cancelled' WHERE id = $1`, [theirs.registration_id]);
    }
    authAs.userId = userId;

    // Пока контроль открыт, на записи лежит хэш ключа, а не сам ключ.
    const hashOf = async () => (await pool.query<{ submit_key_hash: string | null }>(
      `SELECT submit_key_hash FROM route_registrations WHERE id = $1`, [savedJson.registration_id])).rows[0]?.submit_key_hash;
    expect(await hashOf()).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashOf()).not.toContain(String(payload.submit_key));

    // «Я вернулся» по единственной ссылке закрывает всё, что было открыто.
    const { closeTripWatch } = await import('@/lib/safety/trip-watch');
    expect(await closeTripWatch(savedJson.registration_id, 'link', 'returned')).toBe(true);
    rows = await rowsOf(phone);
    expect(rows.filter((r) => r.completed_at === null)).toHaveLength(0);
    // Закрытой записи ключ не нужен: метка устройства с неё снята.
    expect(await hashOf()).toBeNull();
  });

  it('перепись двойников: считает пары в окне, открытых при закрытой первой и тех, по кому уже будили', async () => {
    const { TRIP_WATCH_TWINS_SQL, twinsReportFromRow } = await import('@/lib/safety/trip-watch-twins');
    const census = async (windowSeconds: number) => {
      const { rows } = await pool.query(TRIP_WATCH_TWINS_SQL, [windowSeconds, new Date()]);
      const report = twinsReportFromRow(rows[0] as Record<string, unknown>);
      if (!report) throw new Error('перепись не разобрана');
      return report;
    };
    const before = await census(120);
    const before600 = await census(900);

    const twin = async (
      phone: string, gapSeconds: number,
      sql: { first: string; second: string; secondEmail?: string },
    ) => {
      const ins = async (extraCols: string, extraVals: string, ago: number, email: string | null) => (await pool.query<{ id: string }>(
        `INSERT INTO route_registrations (route_name, start_date, end_date, group_size, leader_name, leader_phone,
           emergency_contact_name, emergency_contact_phone, source, created_at, leader_email${extraCols})
         VALUES ('Двойник', CURRENT_DATE - 3, CURRENT_DATE - 2, 1, 'Тест', $1, 'Контакт', '+70000000002', 'form',
           now() - make_interval(secs => $2::int), $3${extraVals}) RETURNING id`, [phone, ago, email],
      )).rows[0].id;
      const a = await ins(sql.first ? ', completed_at, closed_by, closed_reason' : '', sql.first, 3600 + gapSeconds, null);
      const b = await ins(sql.second ? ', completed_at, closed_by, closed_reason' : '', sql.second, 3600, sql.secondEmail ?? null);
      return { a, b };
    };
    // Пара формы: первая закрыта «вернулся», двойник открыт, срок прошёл, тревога по нему уже уходила.
    const hot = await twin('+70000001004', 2, { first: `, now(), 'link', 'returned'`, second: '' });
    await pool.query(
      `INSERT INTO route_registration_notifications (registration_id, step, channel, recipient, status, sent_at)
       VALUES ($1, 2, 'telegram', 'contact', 'sent', now())`, [hot.b],
    );
    // Пара в окне, обе закрыты — двойник есть, но тревоги по нему не будет.
    await twin('+70000001005', 3, { first: `, now(), 'link', 'returned'`, second: `, now(), 'link', 'returned'` });
    // Те же данные, но через десять минут — в окно 120 с не попадает.
    await twin('+70000001006', 600, { first: '', second: '' });
    // Обе открыты: человек ещё на маршруте, первую он закроет, двойник останется.
    await twin('+70000001007', 4, { first: '', second: '' });
    // Первая снята «отменил», двойник открыт: закрыта — но не словом «вернулся».
    await twin('+70000001008', 5, { first: `, now(), 'link', 'cancelled'`, second: '' });
    // Исправленная повторная отправка: те же руководитель, контакт и даты, но
    // добавлена почта. Двойник по ключу — и НЕ двойник слово в слово.
    await twin('+70000001009', 6, { first: '', second: '', secondEmail: 'test@example.com' });
    // Человек отметился по второй ссылке, первая запись осталась открытой.
    await twin('+70000001010', 7, { first: '', second: `, now(), 'link', 'returned'` });

    const after = await census(120);
    expect(after.form_total - before.form_total).toBe(14);
    expect(after.twin_rows - before.twin_rows).toBe(6);
    expect(after.twin_identical - before.twin_identical).toBe(5);
    expect(after.twin_identical_open - before.twin_identical_open).toBe(3);
    expect(after.first_open_twin_closed - before.first_open_twin_closed).toBe(1);
    expect(after.twin_open - before.twin_open).toBe(4);
    expect(after.twin_open_first_closed - before.twin_open_first_closed).toBe(2);
    expect(after.twin_open_first_returned - before.twin_open_first_returned).toBe(1);
    expect(after.twin_open_overdue - before.twin_open_overdue).toBe(4);
    expect(after.twin_alerted - before.twin_alerted).toBe(1);
    expect(after.last_twin_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Шире окно — пара «через десять минут» тоже двойник, и она открыта.
    const after600 = await census(900);
    expect(after600.twin_rows - before600.twin_rows).toBe(7);
    expect(after600.twin_open - before600.twin_open).toBe(5);
  });

  it('экстренный контакт из tourist_profiles читается профилем (его подставляет «Контрольный срок»)', async () => {
    const uid = await freshTourist('emergency');
    await pool.query(
      `INSERT INTO tourist_profiles (user_id, full_name, emergency_contact_name, emergency_contact_phone, emergency_contact_relation)
       VALUES ($1, 'Иван', 'Мама', '+79990001122', 'мать')`, [uid],
    );
    const { getTouristProfile } = await import('@/lib/auth/tourist-helpers');
    const pr = await getTouristProfile(uid);
    expect(pr).toMatchObject({ emergency_contact_name: 'Мама', emergency_contact_phone: '+79990001122', emergency_contact_relation: 'мать' });
  });

  // #3394, срез 2: замена дня сохранённой поездки ложится черновиком с
  // поверхностью 'cabinet' (миграция 1465) — настоящая запись и чтение.
  it('черновик «из кабинета»: 1465 принимает поверхность, чтение её возвращает, незнакомую база не пускает', async () => {
    const { saveDraft, loadDraft } = await import('@/lib/planner/plan-drafts');
    const plan = {
      params: { interests: ['thermal'], arrivalDate: '2026-12-01', departureDate: '2026-12-03', adults: 2, children: [8], budgetTier: 'comfort' as const },
      days: [{ day: 1, type: 'arrival', zone: 'avachinsky', title: 'Прилёт', dayWarnings: [] }] as never,
    };
    const id = await saveDraft(plan, 'cabinet', undefined);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const read = await loadDraft(id!);
    expect(read.kind).toBe('found');
    if (read.kind === 'found') {
      expect(read.draft.surface).toBe('cabinet');
      expect(read.draft.params).toMatchObject({ adults: 2, children: [8] });
      expect(read.draft.wishes).toBeNull();
    }
    await expect(pool.query(
      `INSERT INTO trip_plan_drafts (params, days, surface) VALUES ('{}'::jsonb, '[]'::jsonb, 'site')`,
    )).rejects.toMatchObject({ code: '23514' });
    // Повтор миграции ничего не ломает.
    await pool.query(readFileSync(join(process.cwd(), 'migrations/1465_trip_plan_drafts_cabinet.sql'), 'utf-8'));
    expect((await loadDraft(id!)).kind).toBe('found');
  });
});
