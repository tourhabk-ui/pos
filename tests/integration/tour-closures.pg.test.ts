/**
 * Календарь занятости на настоящем PostgreSQL (#5013, раздел 4): закрытие
 * дня, периода и дней недели, конфликт с заявками, гонка с новой заявкой,
 * «Открыть снова», чужие туры и закрытое Ведаром. Здесь судит база: триггеры
 * и замки мок не проверит.
 *
 * Запуск ТРЕБУЕТ KERNEL_PG_TEST_URL; без неё файл честно пропускается.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import type { ClosureReason } from '@/lib/tours/closures/rules';
import type { ApplyOutcome, ClosureSpec } from '@/lib/tours/closures/service';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[tour-closures.pg] KERNEL_PG_TEST_URL не задан — тесты пропущены (не прогнаны, а не зелёные)');
const TEST_DB = 'tour_closures_test';

const TODAY = kamchatkaDate(new Date());
const day = (n: number): string => shiftDate(TODAY, n);

withPg('календарь занятости: закрыть, увидеть заявки, открыть снова', () => {
  let pool: import('pg').Pool;
  let partner = '';
  let stranger = '';
  let tour = '';
  let second = '';
  const svc = () => import('@/lib/tours/closures/service');
  const actor = (p = partner) => ({ partnerIds: [p], userId: null, via: 'miniapp' as const });
  const one = async <T extends Record<string, unknown>>(sql: string, p: unknown[] = []): Promise<T> => (await pool.query(sql, p)).rows[0] as T;
  const mkPartner = async (name: string): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO partners (name, category, contact, profile_status) VALUES ($1, 'operator', '{}', 'approved') RETURNING id::text`, [name])).id;
  const newTour = async (owner = partner, title = 'Два вулкана', days: number | null = null): Promise<string> => (await one<{ id: string }>(
    `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, duration_hours, multi_day_count)
     VALUES ($1, $2, 10000, 4, TRUE, TRUE, 'hiking', 6, COALESCE($3::int, 1)) RETURNING id::text`, [owner, title, days])).id;
  const seat = (t: string, date: string): Promise<{ id: string }> => one<{ id: string }>(
    `INSERT INTO tour_seat_requests (tour_id, operator_id, tour_date, participants, tourist_name, tourist_phone, reply_channel, tourist_chat_id, status_token_hash, deadline_at, pd_consent_at)
     VALUES ($1::bigint, $2::uuid, $3::date, 1, 'Вера', '+7999' || lpad((random() * 9999999)::int::text, 7, '0'), 'telegram', 703, md5(random()::text) || md5(random()::text), NOW() + INTERVAL '2 hours', NOW()) RETURNING id::text`,
    [t, partner, date]);
  const lead = (t: string, date: string): Promise<{ id: string }> => one<{ id: string }>(
    `INSERT INTO leads (name, phone, comment, status, operator_id, source_data) VALUES ('Борис', '+79990001122', 'заявка', 'new', $1::uuid, $2::jsonb) RETURNING id::text`,
    [partner, JSON.stringify({ tour_id: Number(t), date })]);
  const booking = (t: string, date: string, status = 'confirmed'): Promise<{ id: string }> => one<{ id: string }>(
    `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, final_price, tourist_name, tourist_email)
     VALUES ($1::bigint, $2::date, 2, $3, 20000, 'Анна', 'a@test') RETURNING id::text`, [t, date, status]);
  const slot = (t: string, date: string, extra: { slots?: number; cancelled?: boolean; reason?: string | null; by?: string | null } = {}) => pool.query(
    `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason, closed_by) VALUES ($1::bigint, $2::date, $3, $4, $5, $6)`,
    [t, date, extra.slots ?? 4, extra.cancelled ?? false, extra.reason ?? null, extra.by ?? null]);
  const row = (t: string, date: string) => one<{ is_cancelled: boolean; cancellation_reason: string | null; available_slots: number; closed_by: string | null }>(
    `SELECT is_cancelled, cancellation_reason, available_slots, closed_by FROM tour_availability WHERE operator_tour_id = $1::bigint AND date = $2::date AND deleted_at IS NULL`, [t, date]);
  const closed = async (t: string): Promise<string[]> => (await pool.query<{ d: string }>(
    `SELECT date::text AS d FROM tour_availability WHERE operator_tour_id = $1::bigint AND is_cancelled AND deleted_at IS NULL ORDER BY date`, [t])).rows.map((r) => r.d);
  const spec = (over: Partial<ClosureSpec> = {}): ClosureSpec => ({ tours: 'all', mode: 'period', from: day(10), to: day(12), weekdays: [], ...over });
  const close = async (s: ClosureSpec, reason: ClosureReason = 'not_working', seen = 'none', id: string = randomUUID(), p = partner): Promise<ApplyOutcome> =>
    (await svc()).applyClosure(actor(p), { id, spec: s, reason, seen }, TODAY);
  const mustClose = async (...a: Parameters<typeof close>) => {
    const r = await close(...a);
    if (r.outcome !== 'closed') throw new Error(JSON.stringify(r));
    return r;
  };

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const url = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: url, max: 4 });
    process.env.DATABASE_URL = url;
    process.env.DATABASE_SSL = 'false';
    vi.stubGlobal('fetch', async () => { throw new Error('сети в тесте нет'); });
  }, 240_000);
  beforeEach(async () => {
    partner = await mkPartner('Оператор');
    stranger = await mkPartner('Чужой');
    tour = await newTour();
    second = await newTour(partner, 'Бухта');
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('все туры на период: закрыты, причина записана; «Открыть снова» возвращает как было', async () => {
    await slot(tour, day(10));
    const r = await mustClose(spec(), 'no_seats');
    expect(await closed(tour)).toEqual([day(10), day(11), day(12)]);
    expect(await closed(second)).toEqual([day(10), day(11), day(12)]);
    expect((await row(tour, day(10))).cancellation_reason).toBe('Нет мест');
    const back = await (await svc()).reopenClosure(actor(), r.id);
    expect(back).toMatchObject({ outcome: 'opened', stillClosed: [] });
    expect(await closed(tour)).toEqual([]);
    expect(await row(tour, day(10))).toMatchObject({ is_cancelled: false, available_slots: 4 });
    expect(await row(tour, day(11))).toBeUndefined();
    // Повтор ничего не ломает.
    expect((await (await svc()).reopenClosure(actor(), r.id)).outcome).toBe('opened');
  });

  it('выбранный тур и один день: другой тур не тронут', async () => {
    await mustClose(spec({ tours: [tour], mode: 'day', from: day(10), to: day(10) }), 'weather');
    expect(await closed(tour)).toEqual([day(10)]);
    expect(await closed(second)).toEqual([]);
  });

  it('повтор по дням недели закрывает только эти дни', async () => {
    const { weekdayOf } = await import('@/lib/tours/closures/rules');
    await mustClose(spec({ tours: [tour], mode: 'weekly', from: day(3), to: day(30), weekdays: [6, 7] }));
    const got = await closed(tour);
    expect(got.length).toBe(8);
    expect(new Set(got.map(weekdayOf))).toEqual(new Set([6, 7]));
  });

  it('повтор нажатия с тем же номером второго закрытия не делает и не переоткрывает снятое', async () => {
    const id = randomUUID();
    await mustClose(spec(), 'not_working', 'none', id);
    expect(await mustClose(spec(), 'weather', 'none', id)).toMatchObject({ repeat: true, reason: 'not_working' });
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM tour_closures WHERE partner_id = $1::uuid', [partner])).n).toBe(1);
    await (await svc()).reopenClosure(actor(), id);
    expect((await close(spec(), 'not_working', 'none', id)).outcome).toBe('refused');
    expect(await closed(tour)).toEqual([]);
  });

  it('заявки на даты: без показа не закрывает, после показа закрывает и статусов не меняет', async () => {
    const s = await seat(tour, day(11));
    const l = await lead(second, day(12));
    const b = await booking(tour, day(10));
    const first = await close(spec());
    if (first.outcome !== 'changed') throw new Error(first.outcome);
    expect(first.preview.items.map((i) => i.kind)).toEqual(['booking', 'seat_request', 'lead']);
    expect(await closed(tour)).toEqual([]);
    await mustClose(spec(), 'not_working', first.preview.mark);
    expect(await closed(tour)).toEqual([day(10), day(11), day(12)]);
    expect((await one<{ s: string }>('SELECT status AS s FROM tour_seat_requests WHERE id::text = $1', [s.id])).s).toBe('pending');
    expect((await one<{ s: string }>('SELECT status AS s FROM leads WHERE id::text = $1', [l.id])).s).toBe('new');
    expect((await one<{ s: string }>('SELECT booking_status AS s FROM operator_bookings WHERE id::text = $1', [b.id])).s).toBe('confirmed');
  });

  it('новая заявка между показом и закрытием: ничего не закрыто, список новый', async () => {
    await seat(tour, day(11));
    const p = await (await svc()).previewClosure(actor(), spec(), TODAY);
    if (p.outcome !== 'ok') throw new Error(p.outcome);
    await lead(tour, day(10));
    const r = await close(spec(), 'not_working', p.preview.mark);
    expect(r.outcome).toBe('changed');
    expect(r.outcome === 'changed' && r.preview.items.length).toBe(2);
    expect(await closed(tour)).toEqual([]);
  });

  it('заявка, которая пишется в тот же миг: закрытие ждёт её и просит посмотреть снова', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`INSERT INTO leads (name, phone, comment, status, operator_id, source_data) VALUES ('Борис', '+79990001122', 'з', 'new', $1::uuid, $2::jsonb)`,
        [partner, JSON.stringify({ tour_id: Number(tour), date: day(11) })]);
      const pending = close(spec());
      await new Promise((ok) => { setTimeout(ok, 300); });
      await c.query('COMMIT');
      expect((await pending).outcome).toBe('changed');
    } finally { c.release(); }
  });

  it('многодневный выезд, начатый раньше, задет закрытием и называется', async () => {
    const long = await newTour(partner, 'Три дня', 3);
    await booking(long, day(9));
    const p = await (await svc()).previewClosure(actor(), spec({ tours: [long], mode: 'day', from: day(11), to: day(11) }), TODAY);
    expect(p.outcome === 'ok' && p.preview.items.map((i) => [i.date, i.endDate])).toEqual([[day(9), day(11)]]);
  });

  it('новые заявки на закрытую дату база не принимает: запрос мест, лид, многодневный заезд, бронь', async () => {
    const long = await newTour(partner, 'Три дня', 3);
    await mustClose(spec({ mode: 'day', from: day(11), to: day(11) }));
    await expect(seat(tour, day(11))).rejects.toMatchObject({ code: 'TD001' });
    await expect(lead(tour, day(11))).rejects.toMatchObject({ code: 'TD001' });
    await expect(seat(long, day(9))).rejects.toMatchObject({ code: 'TD001' });
    await expect(lead(tour, day(12))).resolves.toBeTruthy();
    const { hitsPartnerClosure } = await import('@/lib/tours/closed-days');
    expect([await hitsPartnerClosure(long, day(9)), await hitsPartnerClosure(tour, day(12))]).toEqual([true, false]);
    const { createLeadDetailed } = await import('@/lib/leads/create');
    await expect(createLeadDetailed({ name: 'Борис', phone: '+79990001199', comment: 'з', operator_id: partner, source_data: { tour_id: Number(tour), date: day(11) } } as never))
      .rejects.toMatchObject({ name: 'TourDateClosedError' });
  });

  it('чужой тур в списке — отказ всей операции, свой тоже не закрыт', async () => {
    const foreign = await newTour(stranger, 'Чужой тур');
    expect((await close(spec({ tours: [tour, foreign] }))).outcome).toBe('foreign');
    expect([await closed(tour), await closed(foreign)]).toEqual([[], []]);
  });

  it('чужое закрытие не открыть, и под его номером не закрыть', async () => {
    const r = await mustClose(spec());
    expect((await (await svc()).reopenClosure(actor(stranger), r.id)).outcome).toBe('not_found');
    await newTour(stranger, 'Чужой тур');
    expect((await close(spec(), 'not_working', 'none', r.id, stranger)).outcome).toBe('refused');
    expect(await closed(tour)).toEqual([day(10), day(11), day(12)]);
  });

  it('одно закрытие на две карточки одного человека: каждый владелец видит и снимает только свои туры', async () => {
    const other = await newTour(stranger, 'Вторая карточка');
    const s = await svc();
    const r = await s.applyClosure({ partnerIds: [partner, stranger], userId: null, via: 'miniapp' }, { id: randomUUID(), spec: spec({ mode: 'day', from: day(10), to: day(10) }), reason: 'not_working', seen: 'none' }, TODAY);
    if (r.outcome !== 'closed') throw new Error(r.outcome);
    for (const [p, tours] of [[partner, [tour, second]], [stranger, [other]]] as const) {
      const [c] = await s.listClosures([p], day(0), day(30));
      expect(new Set(c?.activeTours)).toEqual(new Set(tours));
    }
    expect((await s.reopenClosure(actor(partner), r.id)).outcome).toBe('opened');
    expect([await closed(tour), await closed(other)]).toEqual([[], [day(10)]]);
    expect(await s.listClosures([partner], day(0), day(30))).toEqual([]);
    expect((await s.reopenClosure(actor(stranger), r.id)).outcome).toBe('opened');
    expect(await closed(other)).toEqual([]);
    expect((await s.reopenClosure(actor(await mkPartner('Третий')), r.id)).outcome).toBe('not_found');
  });

  it('дату, закрытую Ведаром, правило не берёт и не открывает', async () => {
    await slot(tour, day(11), { cancelled: true, reason: 'решение Ведара', by: 'platform' });
    const r = await mustClose(spec({ tours: [tour] }));
    const back = await (await svc()).reopenClosure(actor(), r.id);
    expect(back.outcome).toBe('opened');
    expect(await closed(tour)).toEqual([day(11)]);
    expect(await row(tour, day(11))).toMatchObject({ closed_by: 'platform', cancellation_reason: 'решение Ведара' });
    const plain = await (await svc()).openPlainDay(actor(), [tour], day(11), TODAY);
    expect(plain).toEqual({ outcome: 'opened', n: 0 });
  });

  it('два закрытия внахлёст: снятое первым не открывает дату второго, последнее открывает', async () => {
    await slot(tour, day(11));
    const a = await mustClose(spec({ tours: [tour] }), 'not_working');
    const b = await mustClose(spec({ tours: [tour], from: day(11), to: day(14) }), 'weather');
    const r = await (await svc()).reopenClosure(actor(), a.id);
    expect(r).toMatchObject({ outcome: 'opened', stillClosed: [day(11), day(12)] });
    expect(await closed(tour)).toEqual([day(11), day(12), day(13), day(14)]);
    expect((await row(tour, day(11))).cancellation_reason).toBe('Погода');
    await (await svc()).reopenClosure(actor(), b.id);
    expect(await closed(tour)).toEqual([]);
    expect((await row(tour, day(11))).available_slots).toBe(4);
  });

  it('дата, закрытая раньше без правила, при снятии остаётся закрытой', async () => {
    await slot(tour, day(11), { cancelled: true, reason: 'ремонт' });
    const r = await mustClose(spec({ tours: [tour] }));
    await (await svc()).reopenClosure(actor(), r.id);
    expect(await closed(tour)).toEqual([day(11)]);
    expect((await row(tour, day(11))).cancellation_reason).toBe('ремонт');
    expect(await (await svc()).openPlainDay(actor(), [tour], day(11), TODAY)).toEqual({ outcome: 'opened', n: 1 });
    expect(await closed(tour)).toEqual([]);
  });

  it('один день из закрытия: остальные дни держатся', async () => {
    const r = await mustClose(spec({ tours: [tour] }));
    await (await svc()).reopenClosure(actor(), r.id, day(11));
    expect(await closed(tour)).toEqual([day(10), day(12)]);
    expect((await (await svc()).listClosures([partner], day(0), day(30)))[0]?.active).toEqual([day(10), day(12)]);
  });

  it('открытие другой дверью снимает день с правила', async () => {
    await slot(tour, day(11));
    const r = await mustClose(spec({ tours: [tour] }));
    await pool.query(`UPDATE tour_availability SET is_cancelled = FALSE WHERE operator_tour_id = $1::bigint AND date = $2::date`, [tour, day(11)]);
    expect((await (await svc()).loadClosure(actor(), r.id))?.active).toEqual([day(10), day(12)]);
  });

  it('месяц: причины, закрытое Ведаром и дни заявок', async () => {
    await slot(tour, day(14), { cancelled: true, reason: 'секрет', by: 'platform' });
    await seat(tour, day(11));
    await mustClose(spec({ tours: [second] }), 'weather');
    const s = await svc();
    const tours = await s.loadClosureTours([partner], null, TODAY);
    const days = await s.loadClosedDaysOf(tours, day(9), day(20));
    expect(days.find((d) => d.date === day(10))).toMatchObject({ by: 'partner', reason: 'weather', tours: [second] });
    expect(days.find((d) => d.date === day(14))).toMatchObject({ by: 'vedar', words: 'закрыто Ведаром' });
    expect(JSON.stringify(days)).not.toContain('секрет');
    expect(await s.loadRequestDays(tours, day(9), day(20))).toEqual([{ date: day(11), tours: [tour] }]);
  });

  it('закрытие строки календаря отмечает дату, но число мест не трогает', async () => {
    await slot(tour, day(10), { slots: 7 });
    await mustClose(spec({ tours: [tour] }));
    expect((await row(tour, day(10))).available_slots).toBe(7);
  });

  // ── Мини-приложение: вход, владение, имена ─────────────────────────────────

  let nextMessenger = 5000;
  const login = async (platform: 'max' | 'telegram', name: string): Promise<{ id: string; headers: Headers }> => {
    const { issueMiniappSession, MINIAPP_SESSION_COOKIE } = await import('@/lib/miniapp/session');
    const messengerId = nextMessenger++;
    const { id } = await one<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash, ${platform === 'max' ? 'max_user_id' : 'telegram_id'}) VALUES ($1, $2, 'operator', 'x', $3) RETURNING id::text`, [`${randomUUID()}@test`, name, messengerId]);
    return { id, headers: new Headers({ cookie: `${MINIAPP_SESSION_COOKIE}=${issueMiniappSession({ platform, messengerId, userId: id })!.token}` }) };
  };
  const session = async (p: string, platform: 'max' | 'telegram' = 'max'): Promise<Headers> => {
    const u = await login(platform, 'Партнёр');
    await pool.query('UPDATE partners SET user_id = $2::uuid WHERE id = $1::uuid', [p, u.id]);
    return u.headers;
  };
  const mini = async () => ({ ...(await import('@/lib/miniapp/closures')), q: { query: (await import('@/lib/database')).query } });
  const body = { role: 'operator' as const, mode: 'period' as const, from: day(10), to: day(12), weekdays: [] };

  it('мини-приложение: имя — владельцу и только в MAX; числа людей нет; закрывает то, что показано', async () => {
    await seat(tour, day(11));
    const { writeCalendar, readCalendar, q } = await mini();
    const tg = await writeCalendar(await session(partner, 'telegram'), { action: 'preview', tours: 'all', ...body }, q);
    expect(tg).toMatchObject({ outcome: 'preview', total: 1, items: [{ who: 'Заявка' }] });
    const h = await session(partner);
    const p = await writeCalendar(h, { action: 'preview', tours: 'all', ...body }, q);
    if (p.outcome !== 'preview') throw new Error(p.outcome);
    expect(p.items[0]).toMatchObject({ who: 'Вера', move: true });
    expect((await writeCalendar(h, { action: 'apply', id: randomUUID(), reason: 'weather', seen: 'none', tours: 'all', ...body }, q)).outcome).toBe('changed');
    const done = await writeCalendar(h, { action: 'apply', id: randomUUID(), reason: 'weather', seen: p.mark, tours: 'all', ...body }, q);
    expect(done).toMatchObject({ outcome: 'closed', waiting: 1 });
    const v = await readCalendar(h, { role: 'operator', month: day(10).slice(0, 7) }, q);
    expect(v).toMatchObject({ outcome: 'ok', owner: true });
    expect(JSON.stringify([p, done, v])).not.toMatch(/participants|available_slots|max_participants|phone|\+7/);
  });

  it('мини-приложение: менеджер закрывает, но имён не видит и переноса не получает', async () => {
    await seat(tour, day(11));
    const { writeCalendar, readCalendar, q } = await mini();
    const { id, headers: h } = await login('max', 'Менеджер');
    await pool.query(`INSERT INTO operator_members (partner_id, user_id, status, accepted_at) VALUES ($1::uuid, $2::uuid, 'active', NOW())`, [partner, id]);
    expect(await readCalendar(h, { role: 'operator' }, q)).toMatchObject({ outcome: 'ok', owner: false });
    expect(await writeCalendar(h, { action: 'preview', tours: 'all', ...body }, q)).toMatchObject({ outcome: 'preview', items: [{ who: 'Заявка', move: false }] });
  });

  it('мини-приложение: без сессии, чужая роль и чужой тур — отказ без записи', async () => {
    const foreign = await newTour(stranger, 'Чужой тур');
    const { writeCalendar, q } = await mini();
    const apply = { action: 'apply' as const, id: randomUUID(), reason: 'no_seats' as const, seen: 'none', ...body };
    expect((await writeCalendar(new Headers(), { ...apply, tours: 'all' }, q)).outcome).toBe('guest');
    const h = await session(partner);
    expect((await writeCalendar(h, { ...apply, role: 'guide', tours: 'all' }, q)).outcome).toBe('not_partner');
    expect((await writeCalendar(h, { ...apply, tours: [tour, foreign] }, q)).outcome).toBe('not_found');
    expect((await writeCalendar(h, { action: 'open_day', role: 'operator', tours: [foreign], date: day(10) }, q)).outcome).toBe('not_found');
    expect([await closed(tour), await closed(foreign)]).toEqual([[], []]);
  });

  // ── Бот ────────────────────────────────────────────────────────────────────

  const flow = () => import('@/lib/chat-cabinet/closure-flow');
  type Screen = Awaited<ReturnType<Awaited<ReturnType<typeof flow>>['closurePress']>>;
  const ctx = (over: Record<string, unknown> = {}) => ({ partnerId: partner, userId: null, owner: true, channel: 'max' as const, chatId: 901, nowMs: Date.now(), role: 'operator' as const, ...over });
  /** Нажать кнопку экрана по подписи — тем payload, который ушёл в чат. */
  const tap = async (s: Screen, text: string | RegExp, c = ctx()): Promise<Screen> => {
    const { parseCabinetPress } = await import('@/lib/chat-cabinet/payload');
    const { unwrapPress } = await import('@/lib/chat-cabinet/signed-payload');
    const b = s.rows.flat().find((x) => (typeof text === 'string' ? x.text === text : text.test(x.text)));
    if (!b || !('payload' in b)) throw new Error(`нет кнопки ${String(text)}: ${JSON.stringify(s.rows)}`);
    expect(Buffer.byteLength(b.payload!)).toBeLessThanOrEqual(64);
    const raw = unwrapPress(b.payload!);
    const press = raw.ok ? parseCabinetPress(raw.payload) : null;
    if (!press?.kind.startsWith('closure_')) throw new Error(`не разобралась: ${b.payload}`);
    return (await flow()).closurePress(press as never, c);
  };
  const ru = (iso: string): string => iso.split('-').reverse().join('.');

  it('бот: «занят с … по …» ничего не закрывает, закрывает причина; «Открыть снова» возвращает', async () => {
    const s = (await (await flow()).busyCommandText(ctx(), `занят с ${ru(day(10))} по ${ru(day(12))}`))!;
    expect(s.text).toMatch(/Почему закрываете/);
    expect(await closed(tour)).toEqual([]);
    const done = await tap(s, 'Не работаю');
    expect(done.text).toMatch(/Готово/);
    expect(await closed(second)).toEqual([day(10), day(11), day(12)]);
    expect((await tap(done, /снова$/)).text).toMatch(/закрытие снято/);
    expect(await closed(tour)).toEqual([]);
  });

  it('бот: выбранный тур и день — кнопками; отмена не закрывает', async () => {
    const start = await (await flow()).closurePress({ kind: 'closure_new' }, ctx());
    let s = await tap(start, 'Выбранные');
    s = await tap(s, 'Бухта');
    s = await tap(s, /^Готово: 1 тур/);
    const { dayButton } = await import('@/lib/requests/reschedule/rules');
    s = await tap(s, dayButton(day(5)));
    expect((await tap(s, 'Отмена')).text).toMatch(/даты не закрыты/);
    expect((await tap(s, 'Погода')).text).toMatch(/закрыт или отменён/);
    expect([await closed(tour), await closed(second)]).toEqual([[], []]);
  });

  it('бот: повтор по дням недели — дни, конец, причина', async () => {
    const { weekdayOf } = await import('@/lib/tours/closures/rules');
    let s = await tap(await (await flow()).closurePress({ kind: 'closure_new' }, ctx()), 'Повтор по дням');
    s = await tap(s, 'Сб');
    s = await tap(await tap(s, /^До /), 'Нет мест');
    expect(s.text).toMatch(/Готово/);
    const got = await closed(tour);
    expect(got.length).toBeGreaterThan(0);
    expect(new Set(got.map(weekdayOf))).toEqual(new Set([6]));
  });

  it('бот: заявки показаны до закрытия, статусы целы; повтор «Закрыть…» — тот же итог', async () => {
    const r = await seat(tour, day(11));
    const text = `занят ${ru(day(11))}`;
    const s = await tap((await (await flow()).busyCommandText(ctx(), text))!, 'Погода');
    expect(s.text).toMatch(/уже есть заявки[\s\S]*Вера/);
    expect(s.pd).toBe(true);
    expect(await closed(tour)).toEqual([]);
    expect((await tap(s, 'Не закрывать')).text).toMatch(/не закрыты/);
    const again = await tap((await (await flow()).busyCommandText(ctx(), text))!, 'Погода');
    const done = await tap(again, /предложить перенос/);
    expect(done.rows.flat().some((b) => b.text.startsWith('Перенос '))).toBe(true);
    expect((await tap(again, 'Закрыть, заявки оставить мне')).text).toMatch(/Готово/);
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM tour_closures WHERE partner_id = $1::uuid AND status = 'applied'`, [partner])).n).toBe(1);
    expect((await one<{ s: string }>('SELECT status AS s FROM tour_seat_requests WHERE id::text = $1', [r.id])).s).toBe('pending');
  });

  it('бот: новая заявка после показа — ничего не закрыто, список новый', async () => {
    await seat(tour, day(11));
    const s = await tap((await (await flow()).busyCommandText(ctx(), `занят ${ru(day(11))}`))!, 'Нет мест');
    await lead(second, day(11));
    const next = await tap(s, 'Закрыть, заявки оставить мне');
    expect(next.text).toMatch(/список заявок изменился[\s\S]*Борис/);
    expect(await closed(tour)).toEqual([]);
  });

  it('бот: в Telegram без имён; менеджер не закрывает; чужое закрытие не найдено', async () => {
    await seat(tour, day(11));
    const tg = ctx({ channel: 'telegram' });
    const f = await flow();
    const s = await tap(await f.closeTourDay(tg, tour, day(11)), 'Погода', tg);
    expect(s.text).toMatch(/уже есть заявки/);
    expect(s.text).not.toContain('Вера');
    expect(s.pd).toBe(false);
    expect((await tap(s, 'Закрыть, заявки оставить мне', ctx({ owner: false }))).text).toBe(f.CLOSURE_OWNER_ONLY);
    expect((await tap(s, 'Закрыть, заявки оставить мне', ctx({ partnerId: stranger }))).text).toMatch(/Ничего не изменено/);
    expect((await f.closeTourDay(ctx({ partnerId: stranger }), tour, day(11))).text).toMatch(/Среди ваших туров этого нет/);
    expect(await closed(tour)).toEqual([]);
  });

  it('стоп-продажа в чате не закрывает дату с заявкой', async () => {
    const { stopSalesPress } = await import('@/lib/operators/stop-sales');
    await slot(tour, day(2));
    await slot(tour, day(3));
    await seat(tour, day(3));
    const r = await stopSalesPress({ partnerId: partner, userId: null, payload: `ss:y:${tour}:7`, via: 'max', dialog: true });
    expect(r?.text).toMatch(/Даты с бронями и заявками остаются открытыми/);
    expect(await closed(tour)).toEqual([day(2)]);
  });
});
