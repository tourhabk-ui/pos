/**
 * Изоляция кабинета оператора на настоящем PostgreSQL (#3961, второй PR).
 *
 * Вошёл владелец компании «А». Он подставляет номера строк компании «Б» в
 * каждый маршрут кабинета с номером в адресе — и в два, где номер тура
 * приходит в теле. Кабинет — все каталоги реестра гейтов (`CABINET_DIRS`):
 * и CRM (`app/api/hub/crm`). Два маршрута CRM пускают только перевозчика —
 * для них вошедший перевозчик «В» подставляет номер заявки перевозчика «Г»;
 * они по задумке отвечают «не ваша» (403), а не «не найдено». Судится то, что решает база: ответ «не найдено» (404), а
 * строки «Б» после всех запросов те же, что до них: ни одна колонка
 * не изменилась, нового не записано, чужая бронь и чужой тур не тронуты.
 *
 * Подменены только разбор JWT (вошедший — владелец «А»), сообщения и пинги
 * поисковикам (их число судится: ни одного), модель и подписи к фото (их
 * вызов — уже провал: до модели чужой тур доходить не должен).
 *
 * Своя база `operator_foreign_id_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { NextRequest } from 'next/server';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { CABINET_DIRS } from '../helpers/operator-gates';

vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const who = vi.hoisted(() => ({ userId: 'c5000000-0000-4000-8000-0000000000a1', role: 'operator' }));
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireOperator: vi.fn(async () => ({ userId: who.userId, role: who.role })),
  requireRole: vi.fn(async () => ({ userId: who.userId, role: who.role })),
}));

/** Всё, что ушло бы наружу: сообщения, пинги, модель. Должно остаться пустым. */
const outside = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => { outside.calls.push('pd-alert'); return { channel: 'max', delivered: true }; }),
}));
vi.mock('@/lib/seo/indexnow', async (orig) => ({
  ...(await orig<typeof import('@/lib/seo/indexnow')>()),
  pingTourChanged: vi.fn(() => { outside.calls.push('indexnow'); }),
}));
vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callAIWaterfall: vi.fn(async () => { outside.calls.push('ai'); throw new Error('модель не должна звучать на чужой тур'); }),
}));
vi.mock('@/lib/ai/image-tagger', () => ({
  tagTourPhotos: vi.fn(async () => { outside.calls.push('tags'); throw new Error('подписи к фото не должны звучать на чужой тур'); }),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[operator-foreign-id.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'operator_foreign_id_test';
const USER_A = 'c5000000-0000-4000-8000-0000000000a1';
const USER_B = 'c5000000-0000-4000-8000-0000000000b1';
const MEMBER_B = 'c5000000-0000-4000-8000-0000000000b2';
const PARTNER_A = 'c5000000-0000-4000-8000-0000000000aa';
const PARTNER_B = 'c5000000-0000-4000-8000-0000000000bb';
/** Перевозчики: «В» входит, «Г» — владелец заявки на машину. */
const USER_C = 'c5000000-0000-4000-8000-0000000000c1';
const USER_D = 'c5000000-0000-4000-8000-0000000000d1';
const PARTNER_C = 'c5000000-0000-4000-8000-0000000000cc';
const PARTNER_D = 'c5000000-0000-4000-8000-0000000000dd';

/** Строки «Б»: таблица и условие — снимок до и после сравнивается целиком. */
const FOREIGN_TABLES: Array<[string, string]> = [
  ['operator_tours', 'operator_id = $1::uuid'],
  ['operator_bookings', 'operator_tour_id IN (SELECT id FROM operator_tours WHERE operator_id = $1::uuid)'],
  ['booking_direct_payments', 'booking_id IN (SELECT b.id FROM operator_bookings b JOIN operator_tours t ON t.id = b.operator_tour_id WHERE t.operator_id = $1::uuid)'],
  ['operator_tour_reviews', 'tour_id IN (SELECT id FROM operator_tours WHERE operator_id = $1::uuid)'],
  ['mchs_registrations', 'operator_id = $1::uuid'],
  ['operator_members', 'partner_id = $1::uuid'],
  ['operator_price_changes', 'operator_id = $1::uuid'],
  ['operator_tour_edits', 'partner_id = $1::uuid'],
  ['tour_availability', 'operator_tour_id IN (SELECT id FROM operator_tours WHERE operator_id = $1::uuid)'],
  ['crm_contacts', 'partner_id = $1::uuid'],
  ['crm_events', 'partner_id = $1::uuid'],
  ['crm_tasks', 'partner_id = $1::uuid'],
  ['partner_api_keys', 'partner_id = $1::uuid'],
  ['tour_seat_requests', 'operator_id = $1::uuid'],
  ['departure_reschedule_requests', 'partner_id = $1::uuid'],
];

withPg('кабинет оператора: чужой номер — «не найдено», чужие строки не тронуты', () => {
  let pool: import('pg').Pool;
  const ids = {
    tour: '', booking: '', payment: '', review: '', mchs: '', member: '', price: '',
    contact: '', task: '', key: '', seat: '', charter: '', move: '',
  };

  const snapshot = async () => {
    const out: Record<string, unknown[]> = {};
    for (const [table, where] of FOREIGN_TABLES) {
      out[table] = (await pool.query(`SELECT to_jsonb(x) AS row FROM ${table} x WHERE ${where} ORDER BY x::text`, [PARTNER_B])).rows;
    }
    // Заявка на машину перевозчика «Г» — целиком, со статусом и данными.
    out.leads = (await pool.query(`SELECT to_jsonb(x) AS row FROM leads x WHERE operator_id = $1::uuid ORDER BY x::text`, [PARTNER_D])).rows;
    return out;
  };

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES
         ($1, 'iso-a@example.test', 'Владелец А', 'x', 'operator'),
         ($2, 'iso-b@example.test', 'Владелец Б', 'x', 'operator'),
         ($3, 'iso-m@example.test', 'Менеджер Б', 'x', 'operator')`,
      [USER_A, USER_B, MEMBER_B],
    );
    for (const [id, user, name] of [[PARTNER_A, USER_A, 'Компания А'], [PARTNER_B, USER_B, 'Компания Б']] as const) {
      await pool.query(
        `INSERT INTO partners (id, user_id, name, category, contact, profile_status, is_public)
         VALUES ($1, $2, $3, 'operator', '{}'::jsonb, 'approved', TRUE)`, [id, user, name],
      );
    }
    // Свой тур у «А» — чтобы кабинет «А» был не пустым и гейт пускал владельца.
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, description, base_price, price_unit, max_participants, is_active,
                                   is_published, activity_type, duration_hours, photos, tour_image, included)
       VALUES ($1, 'Тур А', 'Описание тура компании А для проверки изоляции.', 9000, 'person', 8, TRUE, TRUE, 'hiking', 6,
               ARRAY['/a.jpg'], '/a.jpg', ARRAY['Гид'])`, [PARTNER_A],
    );
    ids.tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, description, base_price, price_unit, max_participants, is_active,
                                   is_published, activity_type, duration_hours, photos, tour_image, included)
       VALUES ($1, 'Тур Б', 'Описание тура компании Б для проверки изоляции.', 10000, 'person', 8, TRUE, FALSE, 'hiking', 6,
               ARRAY['/b.jpg'], '/b.jpg', ARRAY['Гид'])
       RETURNING id::text AS id`, [PARTNER_B],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1::bigint, CURRENT_DATE + 20, 6)`, [ids.tour],
    );
    ids.booking = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, payment_status,
                                      final_price, tourist_name, tourist_email)
       VALUES ($1::bigint, CURRENT_DATE + 20, 2, 'confirmed', 'pending', 20000, 'Турист Б', 'tourist-b@example.test')
       RETURNING id::text AS id`, [ids.tour],
    )).rows[0].id;
    ids.payment = (await pool.query<{ id: string }>(
      `INSERT INTO booking_direct_payments (booking_id, amount, method, received_on, recorded_by)
       VALUES ($1::bigint, 5000, 'cash', CURRENT_DATE, $2) RETURNING id::text AS id`, [ids.booking, USER_B],
    )).rows[0].id;
    ids.review = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tour_reviews (tour_id, author_name, rating, comment, operator_reply)
       VALUES ($1::bigint, 'Анна П.', 5, 'Хорошо', 'Спасибо!') RETURNING id::text AS id`, [ids.tour],
    )).rows[0].id;
    ids.mchs = (await pool.query<{ id: string }>(
      `INSERT INTO mchs_registrations (operator_id, operator_booking_id, group_composition, route, start_date, end_date,
                                       guide_contacts, emergency_contacts)
       VALUES ($1, $2::bigint, '[]'::jsonb, 'Маршрут Б', CURRENT_DATE + 20, CURRENT_DATE + 20, '{}'::jsonb, '{}'::jsonb)
       RETURNING id::text AS id`, [PARTNER_B, ids.booking],
    )).rows[0].id;
    ids.member = (await pool.query<{ id: string }>(
      `INSERT INTO operator_members (partner_id, user_id, status, accepted_at)
       VALUES ($1, $2, 'active', NOW()) RETURNING id::text AS id`, [PARTNER_B, MEMBER_B],
    )).rows[0].id;
    ids.price = (await pool.query<{ id: string }>(
      `INSERT INTO operator_price_changes (operator_id, change, preview, expires_at)
       VALUES ($1, '{"percent": 50}'::jsonb, '{"tours": []}'::jsonb, NOW() + INTERVAL '1 hour') RETURNING id::text AS id`,
      [PARTNER_B],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO operator_tour_edits (tour_id, partner_id, created_by, patch, moderation_status)
       VALUES ($1::bigint, $2, $3, '{"base_price": 12000}'::jsonb, 'pending')`,
      [ids.tour, PARTNER_B, USER_B],
    );
    // CRM «Б»: клиент, задача, ключ MCP, запрос мест на тур.
    ids.contact = (await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, display_name, phone, phone_e164, origin)
       VALUES ($1, 'Клиент Б', '+79140001122', '+79140001122', 'manual') RETURNING id::text AS id`, [PARTNER_B],
    )).rows[0].id;
    ids.task = (await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, contact_id, title, due_at) VALUES ($1, $2, 'Задача Б', NOW() + INTERVAL '1 day')
       RETURNING id::text AS id`, [PARTNER_B, ids.contact],
    )).rows[0].id;
    ids.key = (await pool.query<{ id: string }>(
      `INSERT INTO partner_api_keys (partner_id, label, key_prefix, key_hash) VALUES ($1, 'Ключ Б', 'vdr_pk_b', repeat('b', 64))
       RETURNING id::text AS id`, [PARTNER_B],
    )).rows[0].id;
    ids.seat = (await pool.query<{ id: string }>(
      `INSERT INTO tour_seat_requests (tour_id, operator_id, tour_date, participants, tourist_name, tourist_phone,
         reply_channel, status_token_hash, deadline_at, pd_consent_at)
       VALUES ($1::bigint, $2, CURRENT_DATE + 20, 2, 'Турист Б', '+79140003030', 'telegram',
               encode(sha256('iso-seat'::bytea), 'hex'), NOW() + INTERVAL '2 hours', NOW())
       RETURNING id::text AS id`, [ids.tour, PARTNER_B],
    )).rows[0].id;
    // Заявка «перенос» на запрос мест «Б»: выбранную туристом дату подтверждает только «Б».
    ids.move = (await pool.query<{ id: string }>(
      `WITH o AS (
         INSERT INTO departure_reschedule_offers (partner_id, tour_id, original_date, reason, alt_dates, status, created_via, sent_at)
         VALUES ($1, $2::bigint, CURRENT_DATE + 20, 'ветер', ARRAY[CURRENT_DATE + 24, CURRENT_DATE + 25], 'sent', 'max', NOW()) RETURNING id
       ), r AS (
         INSERT INTO departure_reschedule_recipients (offer_id, source_kind, source_id, answer, answer_date, answered_at, answered_via)
         SELECT o.id, 'seat_request', $3::text, 'date', CURRENT_DATE + 24, NOW(), 'page' FROM o RETURNING id
       )
       INSERT INTO departure_reschedule_requests (recipient_id, partner_id, tour_id, source_kind, source_id, from_date, to_date)
       SELECT r.id, $1, $2::bigint, 'seat_request', $3::text, CURRENT_DATE + 20, CURRENT_DATE + 24 FROM r
       RETURNING id::text AS id`, [PARTNER_B, ids.tour, ids.seat],
    )).rows[0].id;
    // Перевозчики «В» и «Г»; заявка на машину целиком адресована «Г».
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, role) VALUES
         ($1, 'iso-c@example.test', 'Перевозчик В', 'x', 'transfer'), ($2, 'iso-d@example.test', 'Перевозчик Г', 'x', 'transfer')`,
      [USER_C, USER_D],
    );
    for (const [id, user, name] of [[PARTNER_C, USER_C, 'Перевозчик В'], [PARTNER_D, USER_D, 'Перевозчик Г']] as const) {
      await pool.query(
        `INSERT INTO partners (id, user_id, name, category, contact, profile_status, is_public)
         VALUES ($1, $2, $3, 'transfer', '{}'::jsonb, 'approved', TRUE)`, [id, user, name],
      );
    }
    ids.charter = (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Заказчик Г', '+79990001122', 'машина целиком', 'new', $1, $2::jsonb, NOW()) RETURNING id::text AS id`,
      [PARTNER_D, JSON.stringify({ kind: 'charter', carrier_id: PARTNER_D, destination: 'Мутновский', date_from: '2026-12-20', date_to: '2026-12-20' })],
    )).rows[0].id;
  });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  /** Маршруты, которые сцена с чужим номером вызвала. */
  const covered = new Set<string>();
  const r = async (p: string) => {
    covered.add(`app/api/${p}/route.ts`);
    return import(`@/app/api/${p}/route`) as Promise<Record<string, unknown>>;
  };

  type Handler = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const call = async (
    mod: Record<string, unknown>, method: string, url: string, id: string | null, body?: unknown,
  ): Promise<number> => {
    const fn = mod[method] as Handler | ((req: NextRequest) => Promise<Response>);
    const req = new NextRequest(`http://localhost${url}`, {
      method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    // Как у Next 15: params — обещание, на котором для совместимости лежат и
    // сами поля. Голое обещание сделало бы номер пустым у маршрута, читающего
    // поле напрямую, и 404 пришёл бы не от проверки владения.
    const params = Object.assign(Promise.resolve({ id: id ?? '' }), { id: id ?? '' });
    const res = id === null
      ? await (fn as (req: NextRequest) => Promise<Response>)(req)
      : await (fn as Handler)(req, { params });
    return res.status;
  };

  it('каждый маршрут с чужим номером отвечает «не найдено»; строки «Б» после всех запросов прежние', async () => {
    const before = await snapshot();
    expect(before.operator_tours).toHaveLength(1);
    expect(before.operator_bookings).toHaveLength(1);

    const day = new Date(Date.now() + 25 * 86_400_000).toISOString().slice(0, 10);
    // received_on — вчера по Камчатке: роут отклоняет будущую дату 400 до
    // проверки владения. «Первое число месяца day» с 7.12 давало 01.01
    // следующего года (day = сегодня+25). Дата «день» остаётся будущей — для
    // открытия мест.
    const receivedOn = new Date(Date.now() + 12 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
    // Вызовы по одному: общий пул приложения, и порядок важен для разбора.
    const results: Array<[string, number]> = [];
    const run = async (name: string, f: () => Promise<number>) => { results.push([name, await f()]); };

    const dp = await r('hub/operator/bookings/[id]/direct-payments');
    await run('direct-payments GET', () => call(dp, 'GET', `/api/hub/operator/bookings/${ids.booking}/direct-payments`, ids.booking));
    await run('direct-payments POST', () => call(dp, 'POST', `/api/hub/operator/bookings/${ids.booking}/direct-payments`, ids.booking,
      { amount: 1000, method: 'cash', received_on: receivedOn }));
    await run('direct-payments PATCH', () => call(dp, 'PATCH', `/api/hub/operator/bookings/${ids.booking}/direct-payments`, ids.booking,
      { payment_id: ids.payment, reason: 'проверка чужой записи' }));

    const guide = await r('hub/operator/bookings/[id]/guide');
    await run('booking guide PUT', () => call(guide, 'PUT', `/api/hub/operator/bookings/${ids.booking}/guide`, ids.booking, { guidePartnerId: null }));

    const hubBooking = await r('hub/operator/bookings/[id]');
    await run('hub booking GET', () => call(hubBooking, 'GET', `/api/hub/operator/bookings/${ids.booking}`, ids.booking));
    await run('hub booking PATCH', () => call(hubBooking, 'PATCH', `/api/hub/operator/bookings/${ids.booking}`, ids.booking,
      { booking_status: 'cancelled', cancellation_reason: 'чужая бронь' }));

    const price = await r('hub/operator/price-changes/[id]');
    await run('price-change GET', () => call(price, 'GET', `/api/hub/operator/price-changes/${ids.price}`, ids.price));
    await run('price-change POST', () => call(price, 'POST', `/api/hub/operator/price-changes/${ids.price}`, ids.price, {}));

    const team = await r('hub/operator/team/[id]');
    await run('team PATCH', () => call(team, 'PATCH', `/api/hub/operator/team/${ids.member}`, ids.member, { can_edit_prices: true }));
    await run('team DELETE', () => call(team, 'DELETE', `/api/hub/operator/team/${ids.member}`, ids.member));

    const avail = await r('hub/operator/tours/[id]/availability');
    await run('availability POST', () => call(avail, 'POST', `/api/hub/operator/tours/${ids.tour}/availability`, ids.tour,
      { dates: [{ date: day, available_slots: 3 }] }));
    await run('availability GET', () => call(avail, 'GET', `/api/hub/operator/tours/${ids.tour}/availability`, ids.tour));

    const edit = await r('hub/operator/tours/[id]/edit');
    await run('tour edit DELETE', () => call(edit, 'DELETE', `/api/hub/operator/tours/${ids.tour}/edit`, ids.tour));

    const hubTour = await r('hub/operator/tours/[id]');
    await run('hub tour GET', () => call(hubTour, 'GET', `/api/hub/operator/tours/${ids.tour}`, ids.tour));
    await run('hub tour PATCH', () => call(hubTour, 'PATCH', `/api/hub/operator/tours/${ids.tour}`, ids.tour, { title: 'Чужой тур переименован' }));
    await run('hub tour DELETE', () => call(hubTour, 'DELETE', `/api/hub/operator/tours/${ids.tour}`, ids.tour));

    const opBooking = await r('operator/bookings/[id]');
    await run('operator booking PUT', () => call(opBooking, 'PUT', `/api/operator/bookings/${ids.booking}`, ids.booking, { status: 'cancelled' }));

    const mchs = await r('operator/mchs/[id]');
    await run('mchs GET', () => call(mchs, 'GET', `/api/operator/mchs/${ids.mchs}`, ids.mchs));

    const reply = await r('operator/reviews/[id]/reply');
    await run('review reply POST', () => call(reply, 'POST', `/api/operator/reviews/${ids.review}/reply`, ids.review, { reply: 'Чужой ответ' }));
    await run('review reply DELETE', () => call(reply, 'DELETE', `/api/operator/reviews/${ids.review}/reply`, ids.review));

    const deactivate = await r('operator/tours/[id]/deactivate');
    await run('tour deactivate POST', () => call(deactivate, 'POST', `/api/operator/tours/${ids.tour}/deactivate`, ids.tour));

    const tags = await r('operator/tours/[id]/generate-tags');
    await run('generate-tags POST', () => call(tags, 'POST', `/api/operator/tours/${ids.tour}/generate-tags`, ids.tour));
    await run('generate-tags GET', () => call(tags, 'GET', `/api/operator/tours/${ids.tour}/generate-tags`, ids.tour));

    const publish = await r('operator/tours/[id]/publish');
    await run('tour publish POST', () => call(publish, 'POST', `/api/operator/tours/${ids.tour}/publish`, ids.tour));

    const quick = await r('operator/tours/quick-fill');
    await run('quick-fill PATCH', () => call(quick, 'PATCH', '/api/operator/tours/quick-fill', null,
      { tourId: ids.tour, field: 'difficulty', value: 'hard' }));

    const auto = await r('operator/tours/auto-fill-ai');
    await run('auto-fill-ai POST', () => call(auto, 'POST', '/api/operator/tours/auto-fill-ai', null, { tourId: ids.tour }));

    // CRM кабинета: клиент, касание, задача, ключ, запрос мест.
    const contact = await r('hub/crm/contacts/[id]');
    await run('crm contact GET', () => call(contact, 'GET', `/api/hub/crm/contacts/${ids.contact}`, ids.contact));
    await run('crm contact PATCH', () => call(contact, 'PATCH', `/api/hub/crm/contacts/${ids.contact}`, ids.contact, { notes: 'чужое' }));
    const events = await r('hub/crm/contacts/[id]/events');
    await run('crm contact events POST', () => call(events, 'POST', `/api/hub/crm/contacts/${ids.contact}/events`, ids.contact,
      { kind: 'note', title: 'чужое касание' }));
    const task = await r('hub/crm/tasks/[id]');
    await run('crm task PATCH', () => call(task, 'PATCH', `/api/hub/crm/tasks/${ids.task}`, ids.task, { title: 'чужая задача' }));
    await run('crm task done PATCH', () => call(task, 'PATCH', `/api/hub/crm/tasks/${ids.task}`, ids.task, { action: 'done' }));
    await run('crm task DELETE', () => call(task, 'DELETE', `/api/hub/crm/tasks/${ids.task}`, ids.task));
    const key = await r('hub/crm/keys/[id]');
    await run('crm key DELETE', () => call(key, 'DELETE', `/api/hub/crm/keys/${ids.key}`, ids.key));
    const seat = await r('hub/crm/seat-requests/[id]/answer');
    await run('seat request answer POST', () => call(seat, 'POST', `/api/hub/crm/seat-requests/${ids.seat}/answer`, ids.seat, { answer: 'no' }));
    const move = await r('hub/crm/reschedule-requests/[id]');
    await run('reschedule request GET', () => call(move, 'GET', `/api/hub/crm/reschedule-requests/${ids.move}`, ids.move));
    await run('reschedule request POST', () => call(move, 'POST', `/api/hub/crm/reschedule-requests/${ids.move}`, ids.move, { despite_warning: true }));

    // Вход оператора вне каталогов кабинета (реестр гейтов его не держит):
    // публикация тура из старого раздела «discovery».
    const discovery = await r('discovery/tours/[id]/publish');
    await run('discovery tour publish POST', () => call(discovery, 'POST', `/api/discovery/tours/${ids.tour}/publish`, ids.tour));

    const notFound = results.filter(([, s]) => s !== 404);
    expect(notFound, `не «не найдено»: ${notFound.map(([n, s]) => `${n} → ${s}`).join('; ')}`).toEqual([]);
    expect(results).toHaveLength(37);

    // Перевозчик «В» и заявка на машину перевозчика «Г»: «не ваша» (403) — так
    // задумано у этих двух маршрутов; главное — заявка «Г» не тронута.
    who.userId = USER_C;
    who.role = 'transfer';
    const carrier: Array<[string, number]> = [];
    try {
      const charter = await r('hub/crm/charter-requests/[id]/answer');
      carrier.push(['charter request answer POST', await call(charter, 'POST', `/api/hub/crm/charter-requests/${ids.charter}/answer`, ids.charter, { answer: 'take' })]);
      const ride = await r('hub/crm/charter-rides/[id]/outcome');
      carrier.push(['charter ride outcome POST', await call(ride, 'POST', `/api/hub/crm/charter-rides/${ids.charter}/outcome`, ids.charter, { outcome: 'held' })]);
    } finally {
      who.userId = USER_A;
      who.role = 'operator';
    }
    expect(carrier).toEqual([['charter request answer POST', 403], ['charter ride outcome POST', 403]]);

    expect(await snapshot()).toEqual(before);
    expect(outside.calls).toEqual([]);

    // Полнота: каждый маршрут кабинета с номером в адресе — в этой сцене.
    // Новый маршрут с [id] без проверки чужим номером краснеет здесь.
    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name === 'route.ts') routes.push(relative(process.cwd(), full).split(sep).join('/'));
      }
    };
    // Каталоги — из реестра гейтов кабинета, а не списком здесь: новый каталог
    // кабинета попадает в проверку сам.
    for (const dir of CABINET_DIRS) walk(join(process.cwd(), dir));
    const withId = routes.filter((f) => /\/\[[^\]]+\]\//.test(f));
    expect(withId.length).toBeGreaterThanOrEqual(21);
    expect(withId.filter((f) => !covered.has(f)), 'маршрут с номером в адресе без проверки чужим номером').toEqual([]);
  });

  /**
   * Контроль: те же строки владелец «Б» читает — 200. Без этого 404 выше
   * могли бы прийти не от проверки владения, а от сломанного гейта или
   * посева. Только чтение: строки «Б» не меняются и здесь.
   */
  it('контроль: свои строки владелец «Б» читает теми же маршрутами — 200', async () => {
    const before = await snapshot();
    who.userId = USER_B;
    try {
      const results: Array<[string, number]> = [];
      const run = async (name: string, f: () => Promise<number>) => { results.push([name, await f()]); };
      const dp = await r('hub/operator/bookings/[id]/direct-payments');
      await run('direct-payments GET', () => call(dp, 'GET', `/api/hub/operator/bookings/${ids.booking}/direct-payments`, ids.booking));
      const hubBooking = await r('hub/operator/bookings/[id]');
      await run('hub booking GET', () => call(hubBooking, 'GET', `/api/hub/operator/bookings/${ids.booking}`, ids.booking));
      const price = await r('hub/operator/price-changes/[id]');
      await run('price-change GET', () => call(price, 'GET', `/api/hub/operator/price-changes/${ids.price}`, ids.price));
      const avail = await r('hub/operator/tours/[id]/availability');
      await run('availability GET', () => call(avail, 'GET', `/api/hub/operator/tours/${ids.tour}/availability`, ids.tour));
      const hubTour = await r('hub/operator/tours/[id]');
      await run('hub tour GET', () => call(hubTour, 'GET', `/api/hub/operator/tours/${ids.tour}`, ids.tour));
      const mchs = await r('operator/mchs/[id]');
      await run('mchs GET', () => call(mchs, 'GET', `/api/operator/mchs/${ids.mchs}`, ids.mchs));
      const tags = await r('operator/tours/[id]/generate-tags');
      await run('generate-tags GET', () => call(tags, 'GET', `/api/operator/tours/${ids.tour}/generate-tags`, ids.tour));
      const contact = await r('hub/crm/contacts/[id]');
      await run('crm contact GET', () => call(contact, 'GET', `/api/hub/crm/contacts/${ids.contact}`, ids.contact));
      const move = await r('hub/crm/reschedule-requests/[id]');
      await run('reschedule request GET', () => call(move, 'GET', `/api/hub/crm/reschedule-requests/${ids.move}`, ids.move));
      const notOk = results.filter(([, s]) => s !== 200);
      expect(notOk, `свои строки не читаются: ${notOk.map(([n, s]) => `${n} → ${s}`).join('; ')}`).toEqual([]);
    } finally {
      who.userId = USER_A;
    }
    expect(await snapshot()).toEqual(before);
  });
});
