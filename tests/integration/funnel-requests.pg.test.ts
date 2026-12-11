/**
 * Учёт пути до заявки (#3951) на настоящем PostgreSQL.
 *
 * Судится то, что решает база и что мок принял бы на любой SQL:
 *  - писатели заявок: новый лид каждого рода и заявка на жильё дают ровно
 *    одно событие request_submitted с верным «вид:дверь»; дубль лида — ни
 *    одного; в событии нет имени и телефона;
 *  - черновик агента: собран → открыт (повторное открытие не считается) →
 *    отправлен — три события; брошенный — «собран» и «истёк» при уборке;
 *    новые колонки миграции 1523 на месте;
 *  - сводка суток: бронь из ответа на запрос мест второй раз не считается,
 *    свои отдельно, агенты по двери, «учёт с» — день первого шага;
 *  - воронка окна: «все заявки» тем же правилом.
 * Запись запроса мест (createSeatRequest) — вызовом в tests/unit/seat-requests.test.ts:
 * ей нужен опубликованный тур с сезоном и доступный оператор.
 *
 * Своя база `funnel_requests_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

vi.mock('@/lib/notifications/telegram-channel', () => ({ notifyAdminNewLead: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'подставной' })),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[funnel-requests.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'funnel_requests_test';

withPg('учёт пути до заявки (#3951)', () => {
  let pool: import('pg').Pool;
  let consentOf: (purpose: string) => unknown;

  const events = async (step: string) => (await pool.query<{ entity_id: string | null; source: string | null; is_self: boolean; visitor_hash: string | null }>(
    `SELECT entity_id, source, is_self, visitor_hash FROM funnel_events WHERE step = $1 ORDER BY id`, [step],
  )).rows;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 3 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    const { buildConsentRecord } = await import('@/lib/legal/pd-consent');
    consentOf = (purpose) => buildConsentRecord(true, '203.0.113.9', 'funnel-test', purpose as never);
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('лиды каждого рода — одно событие с видом и дверью, дубль — ни одного, без ПД', async () => {
    await pool.query('TRUNCATE funnel_events');
    const { createLeadDetailed } = await import('@/lib/leads/create');
    const base = { pd_consent: consentOf('operators') as never, skip_ai_processing: true };
    const made = [
      await createLeadDetailed({ ...base, name: 'Анна Подбор', phone: '+79990001101', comment: 'подберите тур на вулкан', source_url: 'https://vedarai.ru/request' }),
      await createLeadDetailed({ ...base, name: 'Борис Тур', phone: '+79990001102', comment: 'тур 36 на 10.07', source_url: 'mcp://vedar/booking', source_data: { source: 'mcp', tool: 'create_booking_request', tour_id: 36 } }),
      await createLeadDetailed({ ...base, name: 'Вера Прокат', phone: '+79990001103', comment: 'прокат на неделю', source_data: { kind: 'car_rental' } }),
      await createLeadDetailed({ ...base, name: 'Глеб Машина', phone: '+79990001104', comment: 'машина в Эссо', source_data: { kind: 'charter' } }),
      await createLeadDetailed({ ...base, name: 'Дина Поездка', phone: '+79990001105', comment: 'часть поездки', source_data: { kind: 'trip_manager' }, is_self: true }),
    ];
    expect(made.every((m) => m?.created)).toBe(true);
    const rows = await events('request_submitted');
    expect(rows.map((r) => r.source?.split(':')[0])).toEqual(['lead', 'tour', 'rental', 'charter', 'trip']);
    // Дверь — канал входа лида, непустая.
    for (const r of rows) expect(r.source?.split(':')[1]).toMatch(/^[a-z_]+$/);
    expect(rows.map((r) => r.is_self)).toEqual([false, false, false, false, true]);
    expect(rows.every((r) => r.visitor_hash === null)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/Анна|Борис|7999000110|вулкан/);
    // Ни id строки лида в событии.
    for (const m of made) expect(JSON.stringify(rows)).not.toContain(m!.id);

    // Дубль: тот же телефон и комментарий — лид прежний, события нет.
    const dup = await createLeadDetailed({ ...base, name: 'Анна Подбор', phone: '+79990001101', comment: 'подберите тур на вулкан', source_url: 'https://vedarai.ru/request' });
    expect(dup?.created).toBe(false);
    expect(await events('request_submitted')).toHaveLength(5);
  });

  it('заявка на жильё — одно событие stay с объектом; своя — с меткой', async () => {
    await pool.query('TRUNCATE funnel_events');
    const partner = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_public, is_verified) VALUES ('Дом учёта', 'stay', '{}', FALSE, FALSE) RETURNING id`,
    )).rows[0]!.id;
    const acc = (await pool.query<{ id: string }>(
      `INSERT INTO accommodations (name, type, coordinates, contact_phone, partner_id, is_active, moderation_status)
       VALUES ('Дом учёта', 'guesthouse', '{"lat":53.0,"lng":158.6}', '+70000000009', $1, TRUE, 'approved') RETURNING id::text AS id`, [partner],
    )).rows[0]!.id;
    const { submitStayRequest } = await import('@/lib/stay/stay-request-service');
    const { PD_CONSENT_STAY_VERSION } = await import('@/lib/legal/pd-consent');
    const consent = { at: new Date().toISOString(), ip: '203.0.113.9', source: 'stay-request', version: PD_CONSENT_STAY_VERSION };
    const base = { accommodationId: acc, guests: 2, guestName: 'Пётр Гость', guestPhone: '+79990003344', comment: null, consent: consent as never, nights: 3 };
    const browser = { ip: '203.0.113.60', userAgent: 'Mozilla/5.0 (Windows NT 10.0)', cookie: null };
    expect((await submitStayRequest({ ...base, checkIn: '2099-08-01', checkOut: '2099-08-04', door: 'form', visitor: browser })).ok).toBe(true);
    expect((await submitStayRequest({ ...base, checkIn: '2099-09-01', checkOut: '2099-09-04', door: 'mcp', isSelf: true })).ok).toBe(true);
    const rows = await events('request_submitted');
    const { visitorHash, currentDay } = await import('@/lib/analytics/visitor-hash');
    // Форма сайта — суточный хэш визита (#4237); MCP — без заголовков браузера.
    expect(rows).toEqual([
      { entity_id: acc, source: 'stay:site', is_self: false, visitor_hash: visitorHash(browser.ip, browser.userAgent, currentDay(), process.env.CRON_SECRET ?? 'vedar') },
      { entity_id: acc, source: 'stay:mcp', is_self: true, visitor_hash: null },
    ]);
  });

  it('двери сайта несут суточный хэш визита, MCP и клиент без браузера — нет (#4237)', async () => {
    await pool.query('TRUNCATE funnel_events');
    const { createLeadDetailed } = await import('@/lib/leads/create');
    const { visitorHash, currentDay } = await import('@/lib/analytics/visitor-hash');
    const browser = { ip: '203.0.113.50', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', cookie: null };
    const base = { pd_consent: consentOf('operators') as never, skip_ai_processing: true };
    await createLeadDetailed({ ...base, name: 'Ева Сайт', phone: '+79990001201', comment: 'хотим на вулкан', source_url: 'https://vedarai.ru/request', visitor: browser });
    await createLeadDetailed({ ...base, name: 'Жора Агент', phone: '+79990001202', comment: 'тур 36', source_url: 'mcp://vedar/booking', source_data: { source: 'mcp', tool: 'create_booking_request', tour_id: 36 } });
    await createLeadDetailed({ ...base, name: 'Зоя Скрипт', phone: '+79990001203', comment: 'подбор', source_url: 'https://vedarai.ru/contact', visitor: { ip: '203.0.113.51', userAgent: '', cookie: null } });
    const rows = await events('request_submitted');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.visitor_hash).toBe(visitorHash(browser.ip, browser.userAgent, currentDay(), process.env.CRON_SECRET ?? 'vedar'));
    expect(rows[0]!.visitor_hash).toMatch(/^[0-9a-f]{32}$/);
    // Агент — без заголовков браузера; клиент без имени браузера — заявка
    // учтена, хэша визита нет.
    expect(rows.slice(1).map((r) => r.visitor_hash)).toEqual([null, null]);
    expect(JSON.stringify(rows)).not.toMatch(/203\.0\.113|Ева|Жора|Зоя|iPhone/);
  });

  it('черновик агента: собран, открыт, отправлен; брошенный — истёк при уборке', async () => {
    await pool.query('TRUNCATE funnel_events');
    const cols = (await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'mcp_pending_requests' AND column_name IN ('opened_at', 'is_self') ORDER BY 1`,
    )).rows.map((r) => r.column_name);
    expect(cols).toEqual(['is_self', 'opened_at']);

    const pr = await import('@/lib/mcp/pending-request');
    const draft = { args: { name: 'Тест Агент', phone: '+79990009900' }, draftText: 'черновик', consentPurposes: [], planRevision: null };
    const kept = await pr.createPendingRequest({ ...draft, tool: 'create_lead', via: 'a2a' });
    expect(kept).toBeTruthy();
    await pr.markPendingOpened(kept!);
    await pr.markPendingOpened(kept!); // второе открытие той же ссылки — не новое событие
    // PR-1 разведки PT 02.12: открытую только что отправить нельзя, не открытую — тем более.
    expect(await pr.claimPendingRequest(kept!)).toEqual({ kind: 'not_ready', reason: 'too_early' });
    // Отказ ничего не стёр: после паузы та же заявка забирается с аргументами.
    await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '4 seconds' WHERE sent_at IS NULL AND opened_at IS NOT NULL`);
    const claim = await pr.claimPendingRequest(kept!);
    if (claim.kind !== 'claimed') throw new Error(`черновик не забран: ${claim.kind}`);
    expect(claim.isSelf).toBe(false);
    await pr.recordPendingSent(claim);
    await pr.markPendingOpened(kept!); // после отправки — не открытие

    const dropped = await pr.createPendingRequest({ ...draft, tool: 'create_stay_request', via: 'mcp', isSelf: true });
    expect(dropped).toBeTruthy();
    // Изменение заявки — не новая заявка: ни «собран», ни «истёк».
    const change = await pr.createPendingRequest({ ...draft, tool: pr.PENDING_CHANGE_TOOL, via: 'mcp' });
    expect(change).toBeTruthy();
    await pool.query(`UPDATE mcp_pending_requests SET expires_at = NOW() - INTERVAL '1 minute' WHERE sent_at IS NULL`);
    expect(await pr.sweepPendingRequests()).toBe(2);

    const all = (await pool.query<{ step: string; entity_id: string; source: string; is_self: boolean }>(
      `SELECT step, entity_id, source, is_self FROM funnel_events ORDER BY id`,
    )).rows;
    expect(all).toEqual([
      { step: 'agent_draft_created', entity_id: 'create_lead', source: 'a2a', is_self: false },
      { step: 'agent_draft_opened', entity_id: 'create_lead', source: 'a2a', is_self: false },
      { step: 'agent_draft_sent', entity_id: 'create_lead', source: 'a2a', is_self: false },
      { step: 'agent_draft_created', entity_id: 'create_stay_request', source: 'mcp', is_self: true },
      { step: 'agent_draft_expired', entity_id: 'create_stay_request', source: 'mcp', is_self: true },
    ]);
    expect(JSON.stringify(all)).not.toMatch(/Тест|7999000990|черновик/);
  });

  it('отправка черновика — только открытого и не раньше PENDING_MIN_OPEN_SECONDS (PR-1 разведки PT 02.12)', async () => {
    await pool.query('TRUNCATE funnel_events');
    const pr = await import('@/lib/mcp/pending-request');
    const draft = { args: { name: 'Тест Агент', phone: '+79990009901' }, draftText: 'черновик', consentPurposes: [], planRevision: null };
    // Настоящий SQL: NULL opened_at условие не проходит, свежее открытие — тоже.
    const unopened = await pr.createPendingRequest({ ...draft, tool: 'create_lead', via: 'mcp' });
    expect(await pr.claimPendingRequest(unopened!)).toEqual({ kind: 'not_ready', reason: 'not_opened' });
    await pr.markPendingOpened(unopened!);
    expect(await pr.claimPendingRequest(unopened!)).toEqual({ kind: 'not_ready', reason: 'too_early' });
    // Отказ ничего не стёр и не отметил отправку.
    const kept = await pool.query<{ sent_at: Date | null; args: Record<string, unknown> }>(`SELECT sent_at, args FROM mcp_pending_requests WHERE tool = 'create_lead' AND sent_at IS NULL`);
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]!.sent_at).toBeNull();
    expect(kept.rows[0]!.args).toEqual(draft.args);
    await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '4 seconds' WHERE sent_at IS NULL`);
    const ok = await pr.claimPendingRequest(unopened!);
    expect(ok.kind).toBe('claimed');
    // Забранная один раз — «нет», а не «рано».
    expect(await pr.claimPendingRequest(unopened!)).toEqual({ kind: 'gone' });
    // Дверь изменения заявки открытия не требует (opened_at у неё не ставится); чужая дверь — «нет».
    const chg = await pr.createPendingRequest({ ...draft, tool: pr.PENDING_CHANGE_TOOL, via: 'mcp' });
    expect(await pr.claimPendingRequest(chg!)).toEqual({ kind: 'gone' });
    expect((await pr.claimPendingRequest(chg!, 'change')).kind).toBe('claimed');
    // Колонка журнала из миграции 1537 есть и необязательна.
    const col = await pool.query<{ is_nullable: string }>(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'mcp_write_attempts' AND column_name = 'consent_proof'`);
    expect(col.rows).toEqual([{ is_nullable: 'YES' }]);
  });

  it('журнал попыток: основание пишется в consent_proof; колонки нет (миграция не выложена или откачена) — запись идёт без неё', async () => {
    process.env.MCP_HASH_SALT = 'test-salt-funnel-requests';
    const { checkMcpWrite } = await import('@/lib/mcp/write-guard');
    await pool.query('TRUNCATE mcp_write_attempts');
    const call = (phone: string, consentProof?: 'browser' | 'origin') =>
      checkMcpWrite({ ip: '203.0.113.50', userAgent: 'agent', tool: 'create_lead', phone, consent: true, ...(consentProof ? { consentProof } : {}) });
    expect((await call('+79990007701', 'browser')).decision).toBe('allow');
    expect((await call('+79990007702', 'origin')).decision).toBe('allow');
    expect((await call('+79990007703')).decision).toBe('allow');
    expect((await pool.query<{ consent_proof: string | null }>('SELECT consent_proof FROM mcp_write_attempts ORDER BY id')).rows.map((r) => r.consent_proof))
      .toEqual(['browser', 'origin', null]);
    // Откат миграции 1537 раньше кода: заявка со страницы не получает отказ, попытка записана.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await pool.query('ALTER TABLE mcp_write_attempts DROP COLUMN IF EXISTS consent_proof');
    try {
      expect((await call('+79990007704', 'browser')).decision).toBe('allow');
      expect((await pool.query('SELECT 1 FROM mcp_write_attempts')).rowCount).toBe(4);
    } finally {
      await pool.query('ALTER TABLE mcp_write_attempts ADD COLUMN IF NOT EXISTS consent_proof VARCHAR(16)');
      errSpy.mockRestore();
    }
  });

  it('сводка суток и воронка окна: виды, свои отдельно, бронь из запроса мест не дважды', async () => {
    await pool.query('TRUNCATE funnel_events');
    // 22.10 23:00 по Камчатке. Сегодня — с 21.10 12:00 UTC.
    const NOW = new Date('2026-10-22T11:00:00Z');
    const today = (h: number) => new Date(Date.UTC(2026, 9, 21, 12 + h)).toISOString();
    const yesterday = (h: number) => new Date(Date.UTC(2026, 9, 20, 12 + h)).toISOString();
    const ev = (step: string, source: string, at: string, self = false) => pool.query(
      `INSERT INTO funnel_events (step, entity_id, is_self, source, created_at) VALUES ($1, 'x', $2, $3, $4)`, [step, self, source, at]);
    await ev('request_submitted', 'stay:mcp', today(1));
    await ev('request_submitted', 'lead:site_planner', today(2));
    await ev('request_submitted', 'seat:a2a', today(3));
    await ev('booking_submitted', 'website', today(4));
    await ev('booking_submitted', 'agent', today(5));
    await ev('booking_submitted', 'seat_request', today(6)); // ответ на запрос мест — уже в seat
    await ev('booking_rejected', 'website', today(7));       // отказ — не заявка
    await ev('request_submitted', 'trip:mcp', today(8), true); // своя
    await ev('request_submitted', 'charter:site', yesterday(2));
    await ev('request_submitted', 'rental:site', yesterday(1)); // первый шаг учёта — 21.10 по Камчатке
    await ev('agent_draft_created', 'mcp', today(1));
    await ev('agent_draft_created', 'a2a', today(2));
    await ev('agent_draft_opened', 'mcp', today(3));
    await ev('agent_draft_expired', 'a2a', today(4));
    await ev('agent_draft_created', 'mcp', today(5), true); // свой

    const { readDaySummary } = await import('@/lib/analytics/day-summary');
    const s = await readDaySummary(NOW);
    expect(s.requests).toEqual({
      ok: true,
      today: { total: 5, own: 1, by_kind: { stay: 1, lead: 1, seat: 1, tour: 2 }, by_agents: 3, since: '2026-10-21' },
      yesterday: { total: 2, own: 0, by_kind: { charter: 1, rental: 1 }, by_agents: 0, since: '2026-10-21' },
    });
    expect(s.drafts).toEqual({
      ok: true,
      today: { created: 2, opened: 1, sent: 0, expired: 1 },
      yesterday: { created: 0, opened: 0, sent: 0, expired: 0 },
    });

    const { resolveFunnelWindow, buildFunnelReport } = await import('@/lib/analytics/funnel-window');
    const w = resolveFunnelWindow({ range: 'today' }, NOW);
    if (!w.ok) throw new Error(w.error);
    const rep = await buildFunnelReport(w.window, pool);
    expect(rep.all_requests).toBe(5);
  });
});
