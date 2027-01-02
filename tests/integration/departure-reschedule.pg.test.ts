/**
 * Перенос выезда на настоящем PostgreSQL (#5013): предложение, рассылка,
 * ответ туриста, заявка «перенос», подтверждение партнёром. Мок ответил бы на
 * любой SQL — здесь судит база. Сети нет: отправка подменена.
 *
 * Запуск ТРЕБУЕТ KERNEL_PG_TEST_URL; без неё файл честно пропускается.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[departure-reschedule.pg] KERNEL_PG_TEST_URL не задан — тесты пропущены (не прогнаны, а не зелёные)');
const TEST_DB = 'departure_reschedule_test';

const pd = vi.hoisted(() => ({ calls: [] as Array<{ text: string; stub: string; buttons: unknown[] }>, wait: null as Promise<void> | null }));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: async (a: { text: string; stub: string; buttons: unknown[] }) => { pd.calls.push(a); await pd.wait; return { channel: 'max', delivered: true }; },
}));
vi.mock('@/lib/partners/reach', () => ({
  reachForPartner: async () => ({ reachable: true, maxChatId: '500', telegramChatId: null, telegramSource: 'partner' }),
}));

const TODAY = kamchatkaDate(new Date());
const day = (n: number): string => shiftDate(TODAY, n);
const D = day(1);

withPg('перенос выезда: от предложения до новой даты', () => {
  let pool: import('pg').Pool;
  let partner = '';
  let stranger = '';
  let tour = '';
  const sent: Array<{ chatId: string; channel: string; html: string; buttons: Array<{ text: string; payload: string }> }> = [];
  let refuse = new Set<string>();
  const send = async (to: { channel: 'max' | 'telegram'; chatId: string }, html: string, buttons: Array<{ text: string; payload: string }>) => {
    if (refuse.has(to.chatId)) return { ok: false as const, code: 'api_error' };
    sent.push({ ...to, html, buttons });
    return { ok: true as const };
  };
  const actor = () => ({ partnerIds: [partner], userId: null, via: 'max' as const });
  const one = async <T extends Record<string, unknown>>(sql: string, p: unknown[] = []): Promise<T> => (await pool.query(sql, p)).rows[0] as T;

  const newTour = async (owner = partner): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, duration_hours)
     VALUES ($1, 'Два вулкана', 10000, 4, TRUE, TRUE, 'hiking', 6) RETURNING id::text`, [owner])).id;
  const booking = async (status = 'confirmed', chat: number | null = 701, date = D, n = 2): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, final_price, tourist_name, tourist_email, metadata)
     VALUES ($1::bigint, $2::date, $5, $3, 20000, 'Анна', 'a@test', $4::jsonb) RETURNING id::text`,
    [tour, date, status, chat ? JSON.stringify({ platform: 'max', tg_chat_id: chat }) : null, n])).id;
  const lead = async (chat: number | null = 702): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, guest_max_chat_id)
     VALUES ('Борис', '+79990001122', 'заявка', 'new', $1::uuid, $2::jsonb, $3) RETURNING id::text`,
    [partner, JSON.stringify({ tour_id: Number(tour), date: D }), chat])).id;
  const seat = async (phone = '+79990001133', chat: number | null = 703): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO tour_seat_requests (tour_id, operator_id, tour_date, participants, tourist_name, tourist_phone, reply_channel, tourist_chat_id, status_token_hash, deadline_at, pd_consent_at)
     VALUES ($1::bigint, $2::uuid, $3::date, 1, 'Вера', $4, 'telegram', $5, md5(random()::text) || md5(random()::text), NOW() + INTERVAL '2 hours', NOW()) RETURNING id::text`,
    [tour, partner, D, phone, chat])).id;

  const offers = () => import('@/lib/requests/reschedule/offers');
  const draft = async (dates = [day(5), day(6), day(8)]) => {
    const o = await offers();
    const s = await o.startOffer(actor(), { tourId: Number(tour), date: D });
    if (s.outcome !== 'ok') throw new Error(s.outcome);
    const r = await o.setOfferDates(actor(), s.offer.id, dates);
    if (r.outcome !== 'ok') throw new Error(r.outcome === 'refused' ? r.why : r.outcome);
    return r.offer;
  };
  const sendDraft = async (dates?: string[]) => {
    const d = await draft(dates);
    const r = await (await offers()).sendOffer(actor(), d.id, new Date(), { send });
    if (r.outcome !== 'sent') throw new Error(JSON.stringify(r));
    return r.offer;
  };
  const press = async (payload: string, chatId: number, channel: 'max' | 'telegram' = 'max') =>
    (await import('@/lib/requests/reschedule/answers')).pressReschedule({ payload, channel, chatId });
  const buttonOf = (chatId: string, text: RegExp): string => {
    const m = [...sent].reverse().find((s) => s.chatId === chatId)!;
    return m.buttons.find((b) => text.test(b.text))!.payload;
  };
  const words = async (iso: string): Promise<string> => (await import('@/lib/requests/reschedule/rules')).dayWords(iso);

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const url = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: url, max: 3 });
    process.env.DATABASE_URL = url;
    process.env.DATABASE_SSL = 'false';
    vi.stubGlobal('fetch', async () => { throw new Error('сети в тесте нет'); });
    const mk = async (name: string): Promise<string> => (await one<{ id: string }>(
      `INSERT INTO partners (name, category, contact, profile_status) VALUES ($1, 'operator', '{}', 'approved') RETURNING id::text`, [name])).id;
    partner = await mk('Оператор');
    stranger = await mk('Чужой');
  }, 240_000);

  beforeEach(async () => {
    sent.length = 0;
    pd.calls.length = 0;
    refuse = new Set();
    tour = await newTour();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('«Сегодня»: выезд виден и когда на него есть только заявка; чужой тур не виден', async () => {
    const { loadTodayTrips } = await import('@/lib/requests/reschedule/today');
    await lead();
    const mine = (await loadTodayTrips([partner])).trips.filter((t) => t.tourId === Number(tour));
    expect(mine).toEqual([expect.objectContaining({ date: D, confirmed: false, offerId: null })]);
    await booking();
    const after = (await loadTodayTrips([partner])).trips.filter((t) => t.tourId === Number(tour));
    expect(after).toEqual([expect.objectContaining({ confirmed: true })]);
    expect((await loadTodayTrips([stranger])).trips).toEqual([]);
  });

  it('до отправки ничего не закрыто; отправка — каждому источнику, дата закрыта причиной «Погода», статусы прежние', async () => {
    const b = await booking();
    const l = await lead();
    const s = await seat();
    await draft();
    expect(Number((await one<{ n: string }>('SELECT count(*) AS n FROM tour_availability WHERE operator_tour_id = $1', [tour])).n)).toBe(0);
    const offer = await sendDraft();
    expect(offer.status).toBe('sent');
    expect(sent.map((m) => `${m.channel}:${m.chatId}`).sort()).toEqual(['max:701', 'max:702', 'telegram:703']);
    expect(sent.find((x) => x.chatId === '702')!.buttons.map((x) => x.text)).toHaveLength(5);
    expect(await one('SELECT is_cancelled, closed_by FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date', [tour, D])).toMatchObject({ is_cancelled: true });
    expect((await one<{ s: string }>('SELECT booking_status AS s FROM operator_bookings WHERE id = $1', [b])).s).toBe('confirmed');
    expect((await one<{ s: string }>('SELECT status AS s FROM leads WHERE id = $1', [l])).s).toBe('new');
    expect((await one<{ s: string }>('SELECT status AS s FROM tour_seat_requests WHERE id = $1', [s])).s).toBe('pending');
  });

  it('повторная отправка не дублирует сообщения; два нажатия разом — одна рассылка', async () => {
    await booking();
    const d = await draft();
    const o = await offers();
    await Promise.all([o.sendOffer(actor(), d.id, new Date(), { send }), o.sendOffer(actor(), d.id, new Date(), { send })]);
    await o.sendOffer(actor(), d.id, new Date(), { send });
    expect(sent).toHaveLength(1);
  });

  it('недоставленное видно и повторяется только ему', async () => {
    await booking();
    await lead();
    refuse = new Set(['702']);
    const offer = await sendDraft();
    expect(offer.status).toBe('partially_sent');
    const o = await offers();
    expect((await o.loadRecipients(offer.id)).filter((r) => r.state === 'undelivered').map((r) => r.name)).toEqual(['Борис']);
    refuse = new Set();
    await pool.query(`UPDATE departure_reschedule_recipients SET claimed_until = NULL WHERE offer_id = $1`, [offer.id]);
    await o.deliverOffers({}, { send });
    expect(sent.map((m) => m.chatId)).toEqual(['701', '702']);
    expect((await o.loadOffer(actor(), offer.id))!.status).toBe('sent');
  });

  it('ключ запроса мест отвечает, переданный другому агенту — нет', async () => {
    const s = await seat('+79990004455', null);
    await sendDraft();
    const { requestKeyHash } = await import('@/lib/mcp/request-status');
    const a = await import('@/lib/requests/reschedule/answers');
    for (const [key, tool, open] of [['h'.repeat(43), 'handoff:max', false], ['s'.repeat(43), 'create_booking_request', true]] as const) {
      await pool.query(`INSERT INTO agent_request_keys (key_hash, seat_request_id, tool_name, expires_at) VALUES ($1, $2::uuid, $3, NOW() + INTERVAL '1 day')`, [requestKeyHash(key), s, tool]);
      expect((await a.readOfferByKey(key)) !== null, tool).toBe(open);
    }
  });

  it('без чата: не считается отправленным и виден на странице заявки по ключу', async () => {
    const l = await lead(null);
    const offer = await sendDraft();
    expect(offer.status).toBe('error');
    expect(sent).toHaveLength(0);
    const { requestKeyHash } = await import('@/lib/mcp/request-status');
    const key = 'k'.repeat(43);
    await pool.query(`DELETE FROM agent_request_keys WHERE key_hash = $1`, [requestKeyHash(key)]);
    await pool.query(`INSERT INTO agent_request_keys (key_hash, lead_id, tool_name, expires_at, opens_chat) VALUES ($1, $2::uuid, 'create_lead', NOW() + INTERVAL '1 day', FALSE)`, [requestKeyHash(key), l]);
    const a = await import('@/lib/requests/reschedule/answers');
    // Ключ повтора — только статус: ни прочитать предложение, ни ответить за туриста.
    expect(await a.readOfferByKey(key)).toBeNull();
    expect(await a.answerByKey(key, { kind: 'cannot' })).toBeNull();
    await pool.query(`UPDATE agent_request_keys SET opens_chat = TRUE WHERE key_hash = $1`, [requestKeyHash(key)]);
    expect(await a.readOfferByKey(key)).toMatchObject({ open: true, dates: [{ date: day(5) }, { date: day(6) }, { date: day(8) }] });
    expect(await a.answerByKey(key, { kind: 'date', date: day(7) })).toMatchObject({ recorded: false });
    expect(await a.answerByKey(key, { kind: 'cannot' })).toMatchObject({ recorded: true });
    expect(await a.readOfferByKey(key)).toMatchObject({ open: false });
    expect(await a.readOfferByKey('z'.repeat(43))).toBeNull();
  });

  it('выбор туриста — одна новая заявка, исходная бронь не тронута; чужой чат и чужая дата отклонены', async () => {
    const b = await booking();
    await sendDraft();
    const payload = buttonOf('701', new RegExp(`^${await words(day(6))}`));
    expect((await press(payload, 999)).text).toMatch(/не в этот чат/);
    await Promise.all([press(payload, 701), press(payload, 701)]);
    expect((await press(buttonOf('701', /Не смогу/), 701)).text).toContain(await words(day(6)));
    const rows = (await pool.query('SELECT source_id, to_date::text, status FROM departure_reschedule_requests WHERE tour_id = $1', [tour])).rows;
    expect(rows).toEqual([{ source_id: b, to_date: day(6), status: 'pending' }]);
    expect((await one<{ d: string }>('SELECT booking_date::text AS d FROM operator_bookings WHERE id = $1', [b])).d).toBe(D);
    expect(pd.calls).toHaveLength(1);
    expect(pd.calls[0]!.text).toContain('Анна');
    expect(pd.calls[0]!.stub).not.toContain('Анна');
    const { INBOX_SQL } = await import('@/lib/crm/inbox-sql');
    const inbox = (await pool.query(INBOX_SQL.reschedule_request, [partner, new Date(Date.now() - 86_400_000)])).rows
      .filter((r) => r.waiting && r.item_date === day(6));
    expect(inbox).toEqual([expect.objectContaining({ item_date: day(6), people: null, contact_name: null })]);
  });

  it('подтверждение партнёра переносит дату один раз, статус и цена прежние; чужой партнёр — не найдено', async () => {
    const b = await booking();
    await sendDraft();
    await press(buttonOf('701', new RegExp(`^${await words(day(6))}`)), 701);
    const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
    const q = await import('@/lib/requests/reschedule/requests');
    expect((await q.confirmRequest({ ...actor(), partnerIds: [stranger] }, id)).outcome).toBe('not_found');
    sent.length = 0;
    const r = await Promise.all([q.confirmRequest(actor(), id, {}, { send }), q.confirmRequest(actor(), id, {}, { send })]);
    expect(r.map((x) => x.outcome).sort()).toEqual(['already', 'confirmed']);
    expect(await one('SELECT booking_date::text AS d, booking_status AS s, final_price::int AS p FROM operator_bookings WHERE id = $1', [b]))
      .toEqual({ d: day(6), s: 'confirmed', p: 20000 });
    expect(sent).toHaveLength(1);
    expect((await q.retryUndelivered({ send })).confirmations).toBe(0);
  });

  it('новая дата закрыта после выбора — подтвердить нельзя, бронь на месте', async () => {
    const b = await booking();
    await sendDraft();
    await press(buttonOf('701', new RegExp(`^${await words(day(6))}`)), 701);
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, closed_by) VALUES ($1::bigint, $2::date, 0, TRUE, 'platform')`, [tour, day(6)]);
    const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
    const r = await (await import('@/lib/requests/reschedule/requests')).confirmRequest(actor(), id);
    expect(r).toMatchObject({ outcome: 'refused' });
    expect((r as { why: string }).why).toMatch(/закрыл Ведар/);
    expect((r as { why: string }).why).not.toMatch(/\d+ мест/);
    expect((await one<{ d: string }>('SELECT booking_date::text AS d FROM operator_bookings WHERE id = $1', [b])).d).toBe(D);
  });

  it('заявка и запрос мест переносятся подтверждением: запрос мест снова ждёт ответа', async () => {
    const l = await lead();
    const s = await seat();
    await sendDraft();
    const pick = new RegExp(`^${await words(day(5))}`);
    await press(buttonOf('702', pick), 702);
    await press(buttonOf('703', pick), 703, 'telegram');
    const q = await import('@/lib/requests/reschedule/requests');
    for (const row of (await pool.query<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour])).rows) {
      expect((await q.confirmRequest(actor(), row.id, {}, { send })).outcome).toBe('confirmed');
    }
    expect((await one<{ d: string }>(`SELECT source_data->>'date' AS d FROM leads WHERE id = $1`, [l])).d).toBe(day(5));
    expect(await one(`SELECT tour_date::text AS d, status, deadline_at > NOW() AS live FROM tour_seat_requests WHERE id = $1`, [s])).toEqual({ d: day(5), status: 'pending', live: true });
  });

  it('запрос мест, на который оператор уже отвечает, не переносится нигде: ни в списке, ни ответом туриста', async () => {
    const s = await seat();
    const { loadPartnerDepartures } = await import('@/lib/requests/reschedule/sources');
    const db = { query: (sql: string, p?: unknown[]) => pool.query(sql, p) } as never;
    const listed = async () => (await loadPartnerDepartures(db, [partner], [D])).some((d) => d.tourId === Number(tour));
    expect(await listed()).toBe(true);
    await sendDraft();
    const pick = buttonOf('703', new RegExp(`^${await words(day(5))}`));
    await pool.query('UPDATE tour_seat_requests SET answered_at = NOW() WHERE id = $1', [s]);
    expect(await listed()).toBe(false);
    expect((await press(pick, 703, 'telegram')).text).toContain('уже закрыта или перенесена');
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM departure_reschedule_requests WHERE tour_id = $1', [tour])).n).toBe(0);
  });

  it('«Написать организатору» — только там, где переписка есть', async () => {
    await lead();
    await seat();
    await booking('confirmed', 701);
    await sendDraft();
    const has = (chatId: string): boolean => sent.find((x) => x.chatId === chatId)!.buttons.some((b) => b.text === 'Написать организатору');
    expect([has('702'), has('703'), has('701')]).toEqual([true, false, false]);
  });

  it('исходный день прошёл, а выбранный впереди — заявка ещё ждёт партнёра и на сайте, и в /m', async () => {
    await lead();
    await sendDraft();
    await press(buttonOf('702', new RegExp(`^${await words(day(5))}`)), 702);
    const { INBOX_SQL } = await import('@/lib/crm/inbox-sql');
    const { loadPendingRequests } = await import('@/lib/requests/reschedule/requests');
    const waits = async (from: number, to: number) => {
      const { id } = await one<{ id: string }>('UPDATE departure_reschedule_requests SET from_date = $2::date, to_date = $3::date WHERE tour_id = $1 RETURNING id::text', [tour, day(from), day(to)]);
      const site = (await pool.query(INBOX_SQL.reschedule_request, [partner, new Date(Date.now() + 86_400_000)])).rows;
      return [site.some((r) => r.item_id === id && r.waiting === true), (await loadPendingRequests([partner])).some((r) => r.id === id)];
    };
    expect(await waits(-1, 3)).toEqual([true, true]);
    expect(await waits(-3, -1)).toEqual([false, false]);
  });

  it('бронь с открытым переносом не завершается сама и подтверждается после исходного дня', async () => {
    const moving = await booking('confirmed', 701);
    await sendDraft();
    await press(buttonOf('701', new RegExp(`^${await words(day(5))}`)), 701);
    const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
    // Прошло два дня: исходный выезд позади, выбранный впереди.
    const shift = async (from: number, alts: number[]) => {
      await pool.query('UPDATE departure_reschedule_offers SET original_date = $2::date, alt_dates = $3::text[]::date[] WHERE tour_id = $1', [tour, day(from), alts.map(day)]);
      await pool.query('UPDATE departure_reschedule_requests SET from_date = $2::date WHERE tour_id = $1', [tour, day(from)]);
      await pool.query('UPDATE operator_bookings SET booking_date = $2::date, end_date = NULL WHERE id = $1::bigint', [moving, day(from)]);
    };
    const usual = await booking('confirmed', null, day(-1));
    const { listDueBookings } = await import('@/lib/bookings/auto-complete-past');
    await shift(-1, [5, 6, 8]);
    expect(await listDueBookings()).toContain(usual);
    expect(await listDueBookings()).not.toContain(moving);
    await shift(-9, [-3, -2]);
    expect(await listDueBookings()).toContain(moving);
    await shift(-1, [5, 6, 8]);
    const q = await import('@/lib/requests/reschedule/requests');
    expect((await q.confirmRequest(actor(), id, { despiteWarning: true }, { send })).outcome).toBe('confirmed');
    expect((await one<{ d: string }>('SELECT booking_date::text AS d FROM operator_bookings WHERE id = $1::bigint', [moving])).d).toBe(day(5));
  });

  it('партнёру об одном ответе — одно сообщение, даже если крон идёт разом с нажатием', async () => {
    await lead();
    await sendDraft();
    let release = (): void => undefined;
    pd.wait = new Promise<void>((resolve) => { release = resolve; });
    const q = await import('@/lib/requests/reschedule/requests');
    const pressing = press(buttonOf('702', new RegExp(`^${await words(day(5))}`)), 702);
    await vi.waitFor(() => expect(pd.calls).toHaveLength(1));
    const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
    expect(await q.notifyPartner(id)).toBe(false);
    release();
    await pressing;
    pd.wait = null;
    expect(pd.calls).toHaveLength(1);
    expect(await one('SELECT partner_notified_at IS NOT NULL AS told, claimed_until FROM departure_reschedule_requests WHERE id = $1', [id])).toEqual({ told: true, claimed_until: null });
  });

  it('сообщение дошло после срока: отмечено дошедшим, второй раз не уходит', async () => {
    const o = await offers();
    await booking('confirmed', 701);
    refuse = new Set(['701']);
    const offer = await sendDraft();
    await pool.query('UPDATE departure_reschedule_recipients SET claimed_until = NULL');
    refuse = new Set();
    let land = (): void => undefined;
    const slow = async (...a: Parameters<typeof send>) => { await new Promise<void>((r) => { land = r; }); return send(...a); };
    const real = globalThis.setTimeout;
    const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => real(fn, ms === o.SEND_TIMEOUT_MS ? 20 : ms)) as never);
    try { expect((await o.deliverOffers({ offerId: offer.id }, { send: slow })).sent).toBe(0); } finally { timers.mockRestore(); }
    // Повтор открыт, пока первое сообщение ещё в пути; его отказ не стирает дошедшее.
    await pool.query('UPDATE departure_reschedule_recipients SET claimed_until = NULL WHERE offer_id = $1', [offer.id]);
    const state = () => one('SELECT delivery, last_error FROM departure_reschedule_recipients WHERE offer_id = $1', [offer.id]);
    expect(await state()).toEqual({ delivery: 'failed', last_error: 'timeout' });
    const landed = async () => { land(); await vi.waitFor(async () => expect(await state()).toEqual({ delivery: 'sent', last_error: null })); };
    expect((await o.deliverOffers({ offerId: offer.id }, { send: async () => { await landed(); return { ok: false, code: 'api_error' }; } })).picked).toBe(1);
    expect(await state()).toEqual({ delivery: 'sent', last_error: null });
    await vi.waitFor(async () => expect((await o.loadOffer(actor(), offer.id))!.status).toBe('sent'));
    expect((await o.deliverOffers({ offerId: offer.id }, { send })).picked).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('срок крона вышел посреди рассылки: начатое доходит, остальное не считается попыткой', async () => {
    const o = await offers();
    await booking('confirmed', 701);
    await booking('confirmed', 704);
    refuse = new Set(['701', '704']);
    await sendDraft();
    await pool.query('UPDATE departure_reschedule_recipients SET claimed_until = NULL');
    refuse = new Set();
    const before = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(before);
    const late = async (...a: Parameters<typeof send>) => { const r = await send(...a); clock.mockReturnValue(before + 10_000); return r; };
    try {
      expect((await o.deliverOffers({ now: new Date(before) }, { send: late, until: before + 5_000 })).picked).toBe(1);
      expect(await o.deliverOffers({ now: new Date(before) }, { send: late, until: before + 5_000 })).toEqual({ picked: 0, sent: 0 });
    } finally { clock.mockRestore(); }
    expect(sent).toHaveLength(1);
    expect((await pool.query(
      `SELECT r.delivery, r.attempts, r.claimed_until IS NULL AS free FROM departure_reschedule_recipients r
         JOIN departure_reschedule_offers o ON o.id = r.offer_id WHERE o.tour_id = $1 ORDER BY r.delivery`, [tour])).rows)
      .toEqual([{ delivery: 'failed', attempts: 1, free: true }, { delivery: 'sent', attempts: 2, free: true }]);
  });

  it('«Другая дата» — новое предложение одному туристу, прежнее заменено и заявку не создаёт', async () => {
    await booking();
    await lead();
    await sendDraft();
    const old = buttonOf('701', new RegExp(`^${await words(day(5))}`));
    await press(buttonOf('701', /Не смогу/), 701);
    const q = await import('@/lib/requests/reschedule/requests');
    const o = await offers();
    const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
    const r = (await q.loadRequest([partner], id))!;
    const s = await o.startOffer(actor(), { tourId: r.tourId, date: r.fromDate, only: r.source });
    if (s.outcome !== 'ok') throw new Error(s.outcome);
    await o.setOfferDates(actor(), s.offer.id, [day(9), day(10)]);
    sent.length = 0;
    expect((await o.sendOffer(actor(), s.offer.id, new Date(), { send })).outcome).toBe('sent');
    expect(sent.map((m) => m.chatId)).toEqual(['701']);
    expect((await press(old, 701)).text).toMatch(/новое предложение/);
    expect((await one<{ s: string }>('SELECT status AS s FROM departure_reschedule_requests WHERE id = $1', [id])).s).toBe('superseded');
    await press(buttonOf('701', new RegExp(`^${await words(day(9))}`)), 701);
    expect((await pool.query(`SELECT 1 FROM departure_reschedule_requests WHERE tour_id = $1 AND status = 'pending'`, [tour])).rowCount).toBe(1);
  });

  it('даты: прошлая, исходная, закрытая и четвёртая не принимаются; дату Ведара отправка не трогает', async () => {
    await booking();
    const o = await offers();
    const s = await o.startOffer(actor(), { tourId: Number(tour), date: D });
    if (s.outcome !== 'ok') throw new Error(s.outcome);
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, closed_by, cancellation_reason)
       VALUES ($1::bigint, $2::date, 0, TRUE, 'platform', 'описание'), ($1::bigint, $3::date, 0, TRUE, 'platform', 'описание')`, [tour, day(4), D]);
    for (const bad of [[day(-1), day(5)], [D, day(5)], [day(4), day(5)], [day(5), day(6), day(7), day(8)]]) {
      expect((await o.setOfferDates(actor(), s.offer.id, bad)).outcome).toBe('refused');
    }
    expect(await o.sendOffer(actor(), s.offer.id, new Date(), { send })).toMatchObject({ outcome: 'refused' });
    await sendDraft([day(5), day(6)]);
    expect(await one('SELECT closed_by, cancellation_reason AS r FROM tour_availability WHERE operator_tour_id = $1 AND date = $2::date', [tour, D]))
      .toEqual({ closed_by: 'platform', r: 'описание' });
    expect((await o.startOffer({ ...actor(), partnerIds: [stranger] }, { tourId: Number(tour), date: D })).outcome).toBe('not_found');
    const month = await o.pickDays((await draft([day(5), day(6)])), day(0), day(6));
    expect(month.map((d) => d.block)).toEqual([null, 'original', null, null, 'closed_by_vedar', null, null]);
  });

  describe('двери: чат кабинета и мини-приложение', () => {
    const NAME = 'Анна';
    const ctx = (over: Record<string, unknown> = {}) => ({
      partnerId: partner, userId: null, owner: true, channel: 'max' as const, chatId: 500, nowMs: Date.now(), ...over,
    });
    const flow = () => import('@/lib/chat-cabinet/reschedule-flow');
    const parse = async (payload: string) => {
      const { unwrapPress } = await import('@/lib/chat-cabinet/signed-payload');
      const { parseCabinetPress } = await import('@/lib/chat-cabinet/payload');
      const u = unwrapPress(payload);
      if (!u.ok) throw new Error(u.reason);
      return parseCabinetPress(u.payload) as Parameters<Awaited<ReturnType<typeof flow>>['reschedulePress']>[0];
    };
    const button = (s: { rows: Array<Array<{ text: string } & Record<string, unknown>>> }, re: RegExp): string => {
      const b = s.rows.flat().find((x) => re.test(x.text));
      if (!b) throw new Error(`нет кнопки ${re}: ${s.rows.flat().map((x) => x.text).join(' | ')}`);
      return String(b.payload);
    };

    it('бот: даты кнопками и текстом, проверка без отправки, имена только в MAX, менеджеру — отказ', async () => {
      await booking('confirmed', null);
      const f = await flow();
      const start = { kind: 'reschedule_start' as const, tourId: tour, date: D };
      expect((await f.reschedulePress(start, ctx({ owner: false }))).text).toBe(f.RESCHEDULE_OWNER_ONLY);
      let s = await f.reschedulePress(start, ctx());
      expect(s.rows.flat().some((b) => /Дальше/.test(b.text))).toBe(false);
      for (const n of [5, 6]) s = await f.reschedulePress(await parse(button(s, new RegExp(`^${await words(day(n))}`))), ctx());
      expect(s.text).toContain('Выбрано 2 из 3');
      expect(s.rows.flat().filter((b) => b.text.startsWith('✓'))).toHaveLength(2);
      const waiting = await one<{ purpose: string; offer_id: string }>(`SELECT purpose, offer_id::text FROM chat_cabinet_waits WHERE chat_id = 500 AND status = 'waiting'`);
      expect(waiting.purpose).toBe('reschedule_dates');
      expect((await f.rescheduleDatesText(ctx(), waiting.offer_id, 'как-нибудь 40 января')).text).toMatch(/Выберите 2–3 другие даты/);
      const review = await f.rescheduleDatesText(ctx(), waiting.offer_id, `${await words(day(5))}, ${await words(day(6))} и ${await words(day(8))}`);
      expect(review.text).toContain('Проверьте перед отправкой');
      expect(review.text).toContain(NAME);
      expect(review.pd).toBe(true);
      const tg = await f.reviewScreen((await (await offers()).loadOffer(actor(), waiting.offer_id))!, 'telegram');
      expect(tg.text).not.toContain(NAME);
      expect(Number((await one<{ n: string }>('SELECT count(*) AS n FROM tour_availability WHERE operator_tour_id = $1', [tour])).n)).toBe(0);
      const done = await f.reschedulePress(await parse(button(review, /Отправить туристам/)), ctx());
      // Чата у туриста нет: успехом это не названо.
      expect(done.text).toContain('Предложение не дошло');
      // Старая «Отмена» из того же чата: предложение уже ушло, отменённым его не называют.
      const stale = await f.reschedulePress(await parse(button(review, /^Отмена$/)), ctx());
      expect(stale.text).not.toContain('отменён');
      expect(stale.text).toContain('Предложение не дошло');
    });

    it('карточка ответа: имя — владельцу в MAX, менеджеру команды — без имени и кнопок', async () => {
      await booking('confirmed', 701);
      await sendDraft();
      await press(buttonOf('701', new RegExp(`^${await words(day(5))}`)), 701);
      const { id } = await one<{ id: string }>('SELECT id::text FROM departure_reschedule_requests WHERE tour_id = $1', [tour]);
      const f = await flow();
      expect(await f.requestScreen(ctx(), id)).toMatchObject({ text: expect.stringContaining(NAME), pd: true });
      const member = await f.requestScreen(ctx({ owner: false }), id);
      expect(member).toMatchObject({ text: expect.stringContaining(f.RESCHEDULE_OWNER_ONLY), pd: false });
      expect(member.text).not.toContain(NAME);
      expect(member.text).toContain('Имя туриста — в кабинете на сайте');
      expect(member.rows.flat().some((b) => /Подтвердить/.test(b.text))).toBe(false);
    });

    const headersFor = async (platform: 'max' | 'telegram', messengerId: number): Promise<Headers> => {
      const { issueMiniappSession, MINIAPP_SESSION_COOKIE } = await import('@/lib/miniapp/session');
      const t = issueMiniappSession({ platform, messengerId, userId: null }, { env: process.env })!;
      return new Headers({ cookie: `${MINIAPP_SESSION_COOKIE}=${t.token}` });
    };

    it('/m: владелец в MAX видит имя, в Telegram — «Заявка»; чужой и менеджер ничего не меняют', async () => {
      process.env.JWT_SECRET = 'y'.repeat(48);
      const m = await import('@/lib/miniapp/reschedule');
      const query = (sql: string, p?: unknown[]) => pool.query(sql, p) as never;
      await pool.query('UPDATE partners SET max_owner_user_id = 4001, telegram_owner_user_id = 4002 WHERE id = $1', [partner]);
      const manager = (await one<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('manager@test', 'Менеджер', 'x', 'tourist') RETURNING id::text`)).id;
      await pool.query(
        `INSERT INTO operator_members (partner_id, user_id, status, accepted_at, telegram_chat_id) VALUES ($1, $2::uuid, 'active', now(), 4003)`,
        [partner, manager],
      );
      await booking('confirmed', 701);
      const max = await headersFor('max', 4001);
      const today = await m.readToday(max, { query });
      if (today.outcome !== 'ok') throw new Error(today.outcome);
      expect(today.owner).toBe(true);
      expect(JSON.stringify(today.days)).not.toMatch(/people|participants|чел/);
      const startInput = { action: 'start' as const, tour, date: D };
      expect((await m.writeMove(new Headers(), startInput, { query })).outcome).toBe('guest');
      expect((await m.writeMove(await headersFor('max', 9999), startInput, { query })).outcome).toBe('not_partner');
      const member = await headersFor('telegram', 4003);
      expect((await m.writeMove(member, startInput, { query })).outcome).toBe('owner_only');
      expect(await m.readToday(member, { query })).toMatchObject({ outcome: 'ok', owner: false });
      // Плитка «Выезды завтра» считает и выезд, на который есть только заявка.
      const withLead = tour;
      tour = await newTour();
      await lead();
      const { readPartnerView } = await import('@/lib/miniapp/partner');
      const listed = await m.readToday(max, { query });
      const room = await readPartnerView(max, { role: 'operator' }, { query });
      if (listed.outcome !== 'ok' || room.outcome !== 'ok') throw new Error(`${listed.outcome} ${room.outcome}`);
      expect(room.counts.tomorrow).toBe(listed.days[0]!.departures.length);
      tour = withLead;
      const started = await m.writeMove(max, startInput, { query });
      if (started.outcome !== 'ok' || started.step !== 'dates') throw new Error(started.outcome);
      expect(started.days.find((d) => d.date === D)?.block ?? 'original').toBe('original');
      expect(m.MoveWrite.safeParse({ action: 'dates', offer: started.offer.id, dates: [day(5)] }).success).toBe(false);
      const review = await m.writeMove(max, { action: 'dates', offer: started.offer.id, dates: [day(5), day(6)] }, { query });
      expect(review).toMatchObject({ outcome: 'ok', step: 'review' });
      // Отправка как на проде, но чат получателя недоступен: «не доставлено», а не успех.
      const sentView = await m.writeMove(max, { action: 'send', offer: started.offer.id }, { query });
      if (sentView.outcome !== 'ok' || sentView.step !== 'sent') throw new Error(sentView.outcome);
      expect(sentView.sent.ok).toBe(false);
      expect(sentView.recipients).toEqual([expect.objectContaining({ name: NAME, state: 'Не доставлено' })]);
      const tg = await m.readMove(await headersFor('telegram', 4002), { offer: started.offer.id }, { query });
      expect(JSON.stringify(tg)).not.toContain(NAME);
      expect(JSON.stringify(tg)).toContain('Заявка');
      expect(await m.writeMove(max, { action: 'cancel', offer: started.offer.id }, { query })).toMatchObject({ outcome: 'ok', step: 'sent' });
      // Ответ туриста: владелец видит имя и кнопку, менеджер — саму заявку без того и другого.
      const { token } = await one<{ token: string }>('SELECT token::text FROM departure_reschedule_recipients WHERE offer_id = $1', [started.offer.id]);
      const { reschedulePayload } = await import('@/lib/requests/reschedule/rules');
      await press(reschedulePayload(token, { kind: 'date', date: day(5) }), 701);
      const mine = async (h: Headers) => {
        const v = await m.readToday(h, { query });
        if (v.outcome !== 'ok') throw new Error(v.outcome);
        return v.requests.find((r) => r.answer.includes('выбирает') && r.confirm !== undefined && r.tour === 'Два вулкана');
      };
      expect(await mine(max)).toMatchObject({ own: true, name: NAME, confirm: expect.stringContaining('Подтвердить') });
      expect(await mine(member)).toMatchObject({ own: false, name: null, confirm: null });
      // Владелец одного кабинета и менеджер другого: чужие свежие заявки не вытесняют свою.
      const ownerUser = (await one<{ id: string }>(`INSERT INTO users (email, name, password_hash, role, max_user_id) VALUES ('owner@test', 'Владелец', 'x', 'tourist', 4001) RETURNING id::text`)).id;
      await pool.query(`INSERT INTO operator_members (partner_id, user_id, status, accepted_at, max_chat_id) VALUES ($1, $2::uuid, 'active', now(), 4001)`, [stranger, ownerUser]);
      const foreign = await newTour(stranger);
      const { id: foreignOffer } = await one<{ id: string }>(
        `INSERT INTO departure_reschedule_offers (partner_id, tour_id, original_date, reason, alt_dates, status, created_via)
         VALUES ($1, $2::bigint, $3::date, 'ветер', $4::text[]::date[], 'sent', 'max') RETURNING id::text`, [stranger, foreign, D, [day(5), day(6)]]);
      for (let i = 0; i < 12; i += 1) {
        const { id: rec } = await one<{ id: string }>(
          `INSERT INTO departure_reschedule_recipients (offer_id, source_kind, source_id) VALUES ($1, 'booking', $2) RETURNING id::text`, [foreignOffer, String(900000 + i)]);
        await pool.query(
          `INSERT INTO departure_reschedule_requests (recipient_id, partner_id, tour_id, source_kind, source_id, from_date, to_date)
           VALUES ($1, $2, $3::bigint, 'booking', $4, $5::date, $6::date)`, [rec, stranger, foreign, String(900000 + i), D, day(5)]);
      }
      const both = await m.readToday(max, { query });
      if (both.outcome !== 'ok') throw new Error(both.outcome);
      expect(both.requests.filter((r) => !r.own)).toHaveLength(10);
      expect(both.requests.some((r) => r.own && r.name === NAME)).toBe(true);
    });

    it('аккаунт стёрт, пока сообщение уходило: отказ не возвращает строку в рассылку', async () => {
      await booking('confirmed', 701);
      refuse = new Set(['701']);
      const offer = await sendDraft();
      await pool.query('UPDATE departure_reschedule_recipients SET claimed_until = NULL WHERE offer_id = $1', [offer.id]);
      const o = await offers();
      await o.deliverOffers({ offerId: offer.id }, { send: async () => {
        await pool.query(`UPDATE departure_reschedule_recipients SET chat_id = NULL, channel = NULL, delivery = 'no_channel' WHERE offer_id = $1`, [offer.id]);
        return { ok: false, code: 'api_error' };
      } });
      expect((await one<{ d: string }>('SELECT delivery AS d FROM departure_reschedule_recipients WHERE offer_id = $1', [offer.id])).d).toBe('no_channel');
    });

    it('удаление аккаунта стирает чат получателя, ответ партнёру остаётся', async () => {
      const u = (await one<{ id: string }>(`INSERT INTO users (email, name, password_hash, role, max_user_id) VALUES ('del@test', 'Удаляемый', 'x', 'tourist', 88001) RETURNING id::text`)).id;
      await pool.query(`UPDATE operator_bookings SET user_id = $1::uuid WHERE id = $2::bigint`, [u, await booking('confirmed', null)]);
      await sendDraft();
      expect(sent.map((x) => x.chatId)).toEqual(['u88001']);
      const { eraseUser } = await import('@/lib/account/erase');
      const c = await pool.connect();
      try { await eraseUser(c as never, u); } finally { c.release(); }
      expect(await one('SELECT chat_id, channel, delivery FROM departure_reschedule_recipients r JOIN departure_reschedule_offers o ON o.id = r.offer_id WHERE o.tour_id = $1', [tour]))
        .toEqual({ chat_id: null, channel: null, delivery: 'sent' });
    });
  });
});
