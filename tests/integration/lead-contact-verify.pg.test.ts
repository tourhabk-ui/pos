/**
 * Подтверждение контакта заявки (1551, правило владельца 11.12, «да» 14.12)
 * на настоящем PostgreSQL: неподтверждённая заявка не видна кабинету, не
 * попадает в очередь добивки и в передачу через сутки молчания; «Старт» с
 * ключом lv_ подтверждает её ровно один раз и отпускает адресатам.
 *
 * Своя база `lead_contact_verify_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PD_CONSENT_OPERATORS_VERSION, PD_CONSENT_VERSION } from '@/lib/legal/pd-consent';
import { createTestDatabase } from '../helpers/pg-schema';

vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'test' })),
}));
const personal = vi.hoisted(() => vi.fn(async () => ({ state: 'delivered', channel: 'max' })));
vi.mock('@/lib/notifications/lead-notify', async (orig) => ({
  ...(await orig<typeof import('@/lib/notifications/lead-notify')>()),
  notifyPartnerNewLeadPersonally: personal,
}));
vi.mock('@/lib/partners/channel-link', async (orig) => ({
  ...(await orig<typeof import('@/lib/partners/channel-link')>()),
  maxBot: () => 'https://max.ru/vedar_test_bot',
  telegramBot: () => 'vedar_test_bot',
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[lead-contact-verify.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'lead_contact_verify_test';

withPg('подтверждение контакта заявки (1551)', () => {
  let pool: any;
  let partnerA = '';
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    const p = await pool.query(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
       VALUES ('Оператор А', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, 'op-verify-a', 7100001) RETURNING id::text AS id`,
    );
    partnerA = p.rows[0].id;

    const lead = async (name: string, operatorId: string | null, age: string, required: boolean, sourceData: object, consent: string) => {
      const r = await pool.query(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version, contact_verify_required)
         VALUES ($1, '+79990003344', 'тест', 'new', $2, $3::jsonb, NOW() - $4::interval, $5, $6) RETURNING id::text AS id`,
        [name, operatorId, JSON.stringify(sourceData), age, consent, required],
      );
      return r.rows[0].id as string;
    };
    // U1 — без адресата, 3 часа, контакт не подтверждён; O1 — такая же прежняя (до 1551).
    ids.u1 = await lead('Без адресата неподтв.', null, '3 hours', true, { interests: ['hiking'] }, PD_CONSENT_OPERATORS_VERSION);
    ids.o1 = await lead('Без адресата прежняя', null, '3 hours', false, { interests: ['hiking'] }, PD_CONSENT_OPERATORS_VERSION);
    // U2 — адресована А при записи, 10 дней, не подтверждена: молчанием адресата не считается.
    ids.u2 = await lead('Адресату неподтв.', partnerA, '10 days', true, { addressed_at_creation: true }, PD_CONSENT_VERSION);
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('миграция: колонки и CHECK канала', async () => {
    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'leads' AND column_name LIKE 'contact_verif%' ORDER BY 1`,
    );
    expect(cols.rows.map((r: { column_name: string }) => r.column_name)).toEqual([
      'contact_verified_at', 'contact_verified_via', 'contact_verify_expires_at', 'contact_verify_required', 'contact_verify_token_hash',
    ]);
    await expect(pool.query(`UPDATE leads SET contact_verified_via = 'sms' WHERE id = $1`, [ids.o1])).rejects.toThrow(/leads_contact_verified_via_check/);
  });

  it('кабинет: неподтверждённую не видит ни адресат, ни допущенный к ничейным', async () => {
    const { leadScopeCond } = await import('@/lib/leads/ownership');
    const cond = leadScopeCond({ kind: 'owner', partnerId: partnerA, claimUnowned: true }, 1);
    const { rows } = await pool.query(`SELECT id::text AS id FROM leads WHERE TRUE${cond.cond}`, cond.vals);
    const seen = rows.map((r: { id: string }) => r.id);
    expect(seen).toContain(ids.o1);
    expect(seen).not.toContain(ids.u1);
    expect(seen).not.toContain(ids.u2);
    const admin = leadScopeCond({ kind: 'admin' }, 1);
    const all = await pool.query(`SELECT id::text AS id FROM leads WHERE TRUE${admin.cond}`);
    expect(all.rows.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([ids.u1, ids.u2, ids.o1]));
  });

  it('очередь: неподтверждённой нет ни в добивке, ни в передаче через сутки', async () => {
    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    const { rows } = await pool.query(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS]);
    const found = rows.map((r: { id: string }) => r.id);
    expect(found).toContain(ids.o1);
    expect(found).not.toContain(ids.u1);
    expect(found).not.toContain(ids.u2);
  });

  it('«Старт» с ключом: один раз подтверждает, адресату — лично; повтор — «уже»; чужой ключ — «не найдена»', async () => {
    const { issueLeadContactVerify, verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    // Прежней заявке (без требования) ключ не выдаётся.
    expect(await issueLeadContactVerify(ids.o1)).toBeNull();
    const links = await issueLeadContactVerify(ids.u2);
    expect(links?.telegram_link).toMatch(/^https:\/\/t\.me\/vedar_test_bot\?start=lv_[A-Za-z0-9_-]{32}$/);
    const token = links!.code.slice(3);
    const stored = await pool.query(`SELECT contact_verify_token_hash AS h FROM leads WHERE id = $1`, [ids.u2]);
    expect(stored.rows[0].h).not.toBe(token);
    expect(stored.rows[0].h).toMatch(/^[0-9a-f]{64}$/);

    expect(await verifyLeadContact(token, 'telegram')).toEqual({ ok: true, already: false });
    await vi.waitFor(() => expect(personal).toHaveBeenCalledTimes(1));
    expect(personal).toHaveBeenCalledWith(expect.objectContaining({ operatorId: partnerA, leadId: ids.u2 }));
    const row = await pool.query(`SELECT contact_verified_via AS via, contact_verified_at IS NOT NULL AS ok FROM leads WHERE id = $1`, [ids.u2]);
    expect(row.rows[0]).toEqual({ via: 'telegram', ok: true });
    const log = await pool.query(`SELECT action FROM lead_activity_log WHERE lead_id = $1 AND action = 'contact_verified'`, [ids.u2]);
    expect(log.rows).toHaveLength(1);

    expect(await verifyLeadContact(token, 'max')).toEqual({ ok: true, already: true });
    expect(personal).toHaveBeenCalledTimes(1);
    expect(await verifyLeadContact('Z'.repeat(32), 'max')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('устаревший ключ не подтверждает', async () => {
    const { issueLeadContactVerify, verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    const links = await issueLeadContactVerify(ids.u1);
    await pool.query(`UPDATE leads SET contact_verify_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [ids.u1]);
    expect(await verifyLeadContact(links!.code.slice(3), 'max')).toEqual({ ok: false, reason: 'expired' });
  });

  it('после подтверждения: ничейная — в очереди; сутки молчания адресата считаются от подтверждения', async () => {
    const { issueLeadContactVerify, verifyLeadContact } = await import('@/lib/leads/contact-verify-service');
    const links = await issueLeadContactVerify(ids.u1);
    expect(await verifyLeadContact(links!.code.slice(3), 'max')).toEqual({ ok: true, already: false });

    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    let found = (await pool.query(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS])).rows.map((r: { id: string }) => r.id);
    expect(found).toContain(ids.u1);
    // U2 подтверждена только что: адресат видит её с этой минуты — не молчит.
    expect(found).not.toContain(ids.u2);
    // Подтверждена 10 дней назад — сутки рабочего времени прошли: уходит другим.
    await pool.query(`UPDATE leads SET contact_verified_at = NOW() - INTERVAL '10 days' WHERE id = $1`, [ids.u2]);
    found = (await pool.query(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS])).rows.map((r: { id: string }) => r.id);
    expect(found).toContain(ids.u2);
  });

  it('заявка гостя на тур без даты: записана оператору, ему не видна; администратор передаёт её один раз (1653)', async () => {
    const { sendTourRequest } = await import('@/lib/requests/tour-request');
    const { releaseLeadByAdmin } = await import('@/lib/leads/contact-verify-service');
    const { guestTextNeedsLogin } = await import('@/lib/leads/lead-session');
    const { leadScopeCond } = await import('@/lib/leads/ownership');
    const tour = await pool.query(
      `INSERT INTO operator_tours (operator_id, title, base_price, is_active, is_published)
       VALUES ($1, 'Тур гостя', 5000, TRUE, TRUE) RETURNING id`, [partnerA],
    );
    const text = 'Нас двое, хотим спокойный темп и много фотографий';
    const input = {
      tourId: Number(tour.rows[0].id), participants: 2, name: 'Гость', phone: '+79141112233', comment: text,
      consent: { at: new Date(), ip: '203.0.113.5', source: 'tour-form', version: PD_CONSENT_VERSION } as never,
    };
    const out = await sendTourRequest({ ...input, date: null });
    expect(out).toMatchObject({ state: 'sent', created: true, operatorId: partnerA });
    const id = (out as { leadId: string }).leadId;
    // Второй гость с тем же телефоном получает свою заявку: ссылка первого живёт (ревью #4902).
    const { issueLeadContactVerify } = await import('@/lib/leads/contact-verify-service');
    const hashOf = async (lead: string) => (await pool.query('SELECT contact_verify_token_hash AS h FROM leads WHERE id = $1', [lead])).rows[0].h;
    await issueLeadContactVerify(id);
    const before = await hashOf(id);
    const second = await sendTourRequest({ ...input, date: null });
    expect(second).toMatchObject({ created: true });
    await issueLeadContactVerify((second as { leadId: string }).leadId);
    expect((second as { leadId: string }).leadId).not.toBe(id);
    expect(await hashOf(id)).toBe(before);
    // Подтверждённый мессенджером не сливается с неподтверждённой — и сливается со своей отпущенной.
    const viaMax = await sendTourRequest({ ...input, date: null, verifiedVia: 'max' });
    expect(viaMax).toMatchObject({ created: true });
    expect(await sendTourRequest({ ...input, date: null, verifiedVia: 'max' })).toMatchObject({ leadId: (viaMax as { leadId: string }).leadId, created: false });
    // То же — в общем создании заявки: неподтверждённая чужая не повтор, отпущенная своя — повтор.
    const { createLeadDetailed } = await import('@/lib/leads/create');
    const form = { name: 'Гость', phone: '+79141112255', comment: 'Хочу к вулкану', pd_consent: input.consent };
    const open = await createLeadDetailed({ ...form, contact_verify: 'required', distinct: true });
    const mine = await createLeadDetailed({ ...form, contact_verify: 'max' });
    expect(mine).toMatchObject({ created: true });
    expect(mine!.id).not.toBe(open!.id);
    expect(await createLeadDetailed({ ...form, contact_verify: 'max' })).toMatchObject({ id: mine!.id, created: false });
    // Календаря и сезона у тура нет — дата принимается, места подтвердит оператор.
    const dated = await sendTourRequest({ ...input, date: '2099-07-10' });
    expect(dated).toMatchObject({ state: 'sent', created: true });

    // Тот же текст: свой телефон не в счёт, с двух других — вход.
    expect(await guestTextNeedsLogin(text, '+79990000009')).toBe(false);
    await sendTourRequest({ ...input, phone: '+79141112244', date: null });
    expect(await guestTextNeedsLogin(text, '+79990000009')).toBe(true);
    expect(await guestTextNeedsLogin(text, '+79141112244')).toBe(false);

    const cond = leadScopeCond({ kind: 'owner', partnerId: partnerA, claimUnowned: true }, 1);
    const seen = async () => (await pool.query(`SELECT id::text AS id FROM leads WHERE TRUE${cond.cond}`, cond.vals)).rows.map((r: { id: string }) => r.id);
    expect(await seen()).not.toContain(id);
    personal.mockClear();
    expect(await releaseLeadByAdmin(id)).toBe('released');
    expect(await releaseLeadByAdmin(id)).toBe('nothing');
    expect(personal).toHaveBeenCalledTimes(1);
    expect(personal).toHaveBeenCalledWith(expect.objectContaining({ operatorId: partnerA, leadId: id }));
    expect(await seen()).toContain(id);
    expect((await pool.query('SELECT contact_verified_via AS via FROM leads WHERE id = $1', [id])).rows[0].via).toBe('admin');

    // Отменённую клиентом не воскрешаем.
    const cancelled = (dated as { leadId: string }).leadId;
    await pool.query(`UPDATE leads SET status = 'cancelled' WHERE id = $1`, [cancelled]);
    expect(await releaseLeadByAdmin(cancelled)).toBe('nothing');
  });

  it('до подтверждения партнёр не видит заявку нигде: «Входящие», клиенты, гид, счётчики, переписка, отмена; после — видит везде', async () => {
    const { createLeadDetailed } = await import('@/lib/leads/create');
    const { INBOX_SQL } = await import('@/lib/crm/inbox-sql');
    const { INBOX_REMIND_SQL } = await import('@/lib/crm/inbox-reminders');
    const { listContacts } = await import('@/lib/crm/contact-queries');
    const { UNLINKED_PAGE_SQL, cursorStart } = await import('@/lib/crm/source-specs');
    const { loadOwnLeads } = await import('@/lib/guides/own-tours');
    const { LEADS_SQL } = await import('@/lib/crm/report-period');
    const { CHAT_LEAD_SQL } = await import('@/lib/requests/request-chat-service');
    const { notifyRequestOperator } = await import('@/lib/requests/notify-request-operator');
    const { loadOwnedRentalRequest } = await import('@/lib/rental/request-answer-store');
    const { loadCabinetRequests } = await import('@/lib/rental/cabinet-read');
    const { countRentalRequestsWaiting } = await import('@/lib/rental/requests-waiting');
    const { loadCarrierSummary } = await import('@/lib/transfers/carrier-summary-store');
    const { releaseLeadByAdmin } = await import('@/lib/leads/contact-verify-service');
    const partner = (await pool.query(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
       VALUES ('Партнёр Б', 'transfer', '{}', TRUE, TRUE, 'op-verify-b', 7100002) RETURNING id::text AS id`)).rows[0].id as string;
    const write = async (phone: string, source_data: Record<string, unknown>) => (await createLeadDetailed({
      name: 'Скрытый Гость', phone, comment: 'проба', operator_id: partner, source_data, contact_verify: 'required', distinct: true,
      pd_consent: { at: new Date(), ip: '203.0.113.6', source: 'tour-form', version: PD_CONSENT_VERSION } as never,
    }))!.id;
    const tour = await write('+79142220001', { source: 'tour_page' });
    const charter = await write('+79142220002', { kind: 'charter', destination: 'Горелый', date_from: '2099-07-10' });
    const rental = await write('+79142220003', { kind: 'car_rental', company_id: partner });
    const all = [tour, charter, rental];

    const ids = async (sql: string, vals: unknown[]) => (await pool.query(sql, vals)).rows.map((r: { item_id?: string; id?: string }) => r.item_id ?? r.id);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const seen = async () => ({
      inbox: (await ids(INBOX_SQL.lead, [partner, since])).filter((i: string) => all.includes(i)).length,
      charterInbox: await ids(INBOX_SQL.charter_request, [partner, since]),
      remind: (await ids(INBOX_REMIND_SQL.charter_request, [new Date(Date.now() + 3 * 3_600_000), 120, 24])).includes(charter),
      clients: (await listContacts(partner, { q: '', limit: 50, offset: 0 } as never)).total,
      own: (await loadOwnLeads(partner)).length,
      period: (await pool.query(LEADS_SQL, [partner, since, new Date(Date.now() + 86_400_000)])).rows[0].n,
      chat: (await pool.query(CHAT_LEAD_SQL, [tour])).rows[0].partner_id,
      rentalCabinet: await loadCabinetRequests(partner).then((r) => (r.outcome === 'ok' ? r.rows.length : r.outcome)),
      rentalWaiting: await countRentalRequestsWaiting(partner),
      carrier: (await loadCarrierSummary(partner)).requests?.total,
      answer: (await loadOwnedRentalRequest(partner, charter)).outcome,
    });
    expect(await seen()).toEqual({
      inbox: 0, charterInbox: [], remind: false, clients: 0, own: 0, period: 0, chat: null,
      rentalCabinet: 0, rentalWaiting: { outcome: 'ok', n: 0 }, carrier: 0, answer: 'missing',
    });
    // Записана сорок дней назад, подтверждена сейчас — для напоминания это новая заявка.
    await pool.query(`UPDATE leads SET created_at = NOW() - INTERVAL '40 days' WHERE id = ANY($1::uuid[])`, [all]);
    // Суточная досклейка клиентов её тоже не берёт.
    expect(await ids(UNLINKED_PAGE_SQL.lead, [cursorStart('lead'), 1000])).not.toContain(tour);
    const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
    vi.mocked(sendPdAlert).mockClear();
    const told = () => notifyRequestOperator({ operatorId: partner, leadId: tour, text: () => 'Заявка отменена', log: { tag: 'тест', about: 'об отмене' } });
    expect(await told()).toBe('held');
    expect(sendPdAlert).not.toHaveBeenCalled();
    // Отмена до подтверждения: адресата ещё нет — оператору ничего не уходит, узнаёт менеджер.
    const { cancelLeadByClient, CANCEL_LEAD_COLUMNS_SQL, CANCEL_LEAD_JOINS_SQL } = await import('@/lib/requests/cancel-request');
    const dropped = await write('+79142220004', { source: 'tour_page' });
    const readCancel = async () => (await pool.query(
      `SELECT ${CANCEL_LEAD_COLUMNS_SQL} FROM leads l ${CANCEL_LEAD_JOINS_SQL} WHERE l.id = $1`, [dropped])).rows[0];
    expect(await cancelLeadByClient({ lead: await readCancel(), channel: 'max', today: '2026-01-01', reread: readCancel }))
      .toMatchObject({ kind: 'cancelled', told: 'no_addressee', manager: 'told' });
    expect(vi.mocked(sendPdAlert).mock.calls.every(([a]) => !(a as { to?: unknown }).to)).toBe(true);
    expect(vi.mocked(sendPdAlert).mock.calls.map(([x]) => (x as { text: string }).text).join('\n')).toContain('оператор этой заявки не видел');
    // Партнёр успел ответить по неподтверждённой (до 30.12 он её видел) — просьба об отмене идёт ему.
    const answered = await write('+79142220005', { source: 'tour_page' });
    const byManager = await write('+79142220006', { source: 'tour_page' });
    const agreed = await write('+79142220007', { source: 'tour_page' });
    await pool.query(`UPDATE leads SET status = 'converted' WHERE id = $1`, [agreed]);
    await pool.query(`UPDATE leads SET status = 'contacted' WHERE id = ANY($1::uuid[])`, [[answered, byManager]]);
    await pool.query(
      `INSERT INTO crm_events (partner_id, source_kind, source_id, kind, actor_kind, title)
       VALUES ($1::uuid, 'lead', $2, 'status_change', 'partner_user', 'Заявка: связались')`, [partner, answered]);
    const cancel = async (id: string) => {
      const read = async () => (await pool.query(
        `SELECT ${CANCEL_LEAD_COLUMNS_SQL} FROM leads l ${CANCEL_LEAD_JOINS_SQL} WHERE l.id = $1`, [id])).rows[0];
      return cancelLeadByClient({ lead: await read(), channel: 'max', today: '2026-01-01', reread: read });
    };
    expect(await cancel(answered)).toMatchObject({ kind: 'requested', told: 'max', manager: 'not_needed' });
    // Статус поставил менеджер: партнёр заявки не видел — отменяется сразу, партнёру ни слова.
    vi.mocked(sendPdAlert).mockClear();
    expect(await cancel(byManager)).toMatchObject({ kind: 'cancelled', told: 'no_addressee', manager: 'told' });
    // «Договорились» отметил менеджер: просьба — ему, и причина названа верно.
    expect(await cancel(agreed)).toMatchObject({ kind: 'requested', told: 'no_addressee', manager: 'told' });
    expect((vi.mocked(sendPdAlert).mock.calls.at(-1)![0] as { text: string }).text).toContain('оператор этой заявки не видел, но по ней стоит отметка «Договорились»');
    expect(vi.mocked(sendPdAlert).mock.calls.every(([a]) => !(a as { to?: unknown }).to)).toBe(true);

    for (const id of all) expect(await releaseLeadByAdmin(id)).toBe('released');
    // Отвеченная заявка держится в списке по дню прихода к партнёру, а не по дню записи.
    await pool.query(`UPDATE leads SET status = 'contacted' WHERE id = $1`, [tour]);
    expect(await seen()).toEqual({
      inbox: 3, charterInbox: [charter], remind: true, clients: 3, own: 3, period: 3, chat: partner,
      rentalCabinet: 1, rentalWaiting: { outcome: 'ok', n: 1 }, carrier: 1, answer: 'ok',
    });
    expect(await told()).toBe('max');
  });

  it('миграция 1654: карточка из неподтверждённой заявки снимается, работа партнёра и другие источники остаются, выдача заводит заново', async () => {
    const { readFileSync } = await import('node:fs');
    const { createLeadDetailed } = await import('@/lib/leads/create');
    const { releaseLeadByAdmin } = await import('@/lib/leads/contact-verify-service');
    const { getContactCard } = await import('@/lib/crm/contact-queries');
    const sql = readFileSync('migrations/1654_crm_contacts_of_unreleased_leads.sql', 'utf8');
    const partner = (await pool.query(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
       VALUES ('Партнёр В', 'operator', '{}', TRUE, TRUE, 'op-verify-v', 7100003) RETURNING id::text AS id`)).rows[0].id as string;
    // Прежний порядок: заявка записана, карточка заведена сразу.
    const old = async (phone: string, card: { notes?: string; contact?: string } = {}) => {
      const lead = (await createLeadDetailed({
        name: 'Старый Гость', phone, comment: 'проба', operator_id: partner, contact_verify: 'required', distinct: true,
        pd_consent: { at: new Date(), ip: '203.0.113.7', source: 'tour-form', version: PD_CONSENT_VERSION } as never,
      }))!.id;
      const contact = card.contact ?? (await pool.query(
        `INSERT INTO crm_contacts (partner_id, display_name, phone, phone_e164, origin, notes) VALUES ($1, 'Старый Гость', $2, $2, 'lead', $3) RETURNING id::text AS id`,
        [partner, phone, card.notes ?? null])).rows[0].id as string;
      await pool.query(`INSERT INTO crm_contact_links (contact_id, partner_id, source_kind, source_id, occurred_at) VALUES ($1, $2, 'lead', $3, NOW())`, [contact, partner, lead]);
      return { lead, contact };
    };
    const plain = await old('+79143330001');
    const worked = await old('+79143330002', { notes: 'перезвонить' });
    const answered = await old('+79143330003');
    await pool.query(`UPDATE leads SET status = 'contacted' WHERE id = $1`, [answered.lead]);
    const shared = await old('+79143330004');
    await pool.query(`UPDATE leads SET contact_verified_at = NOW() WHERE id = $1`, [shared.lead]);
    const second = await old('+79143330004', { contact: shared.contact });

    // Пока карточка есть, о самой заявке партнёру не говорится ничего.
    expect((await getContactCard(partner, plain.contact))!.sources[0]).toMatchObject({ title: null, person_name: null });
    await pool.query(sql);
    await pool.query(sql);
    const left = (await pool.query(`SELECT id::text AS id FROM crm_contacts WHERE partner_id = $1`, [partner])).rows.map((r: { id: string }) => r.id).sort();
    expect(left).toEqual([worked.contact, answered.contact, shared.contact].sort());
    const links = (await pool.query(`SELECT source_id FROM crm_contact_links WHERE partner_id = $1`, [partner])).rows.map((r: { source_id: string }) => r.source_id);
    expect(links).toContain(shared.lead);
    expect(links).not.toContain(second.lead);

    expect(await releaseLeadByAdmin(plain.lead)).toBe('released');
    expect((await pool.query(`SELECT phone FROM crm_contacts WHERE partner_id = $1 AND phone_e164 = '+79143330001'`, [partner])).rows).toHaveLength(1);
  });
});
