/**
 * Кабинет в чате на настоящем PostgreSQL (миграция 1351; слово владельца
 * 30.10 «всё сразу + Telegram»).
 *
 * Судится своим кодом на схеме прода, от нажатия до строки в базе:
 *  - «Дозвонился» пишет касание в ленту клиента ЭТОЙ карточки, повтор за две
 *    минуты второй строки не даёт; чужой клиент — ни строки;
 *  - «Завтра 10:00» заводит задачу клиенту на 10:00 по Камчатке, повтор —
 *    вторую не заводит;
 *  - «Готово» и «На завтра» меняют задачу карточки чата; задача другой
 *    карточки остаётся как была;
 *  - «Найти клиента»: одно ожидание на чат, и два одновременных нажатия —
 *    оба «жду запрос», без ложного отказа; кнопка гасит ожидание причины
 *    отказа брони и сообщения по заявке; другая кнопка кабинета гасит поиск;
 *    кнопке брони, нажатой позже, поиск уступает и запрос никуда не отдаёт;
 *    найденный клиент — только своей карточки;
 *  - утренняя сводка: кандидаты по камчатской дате, кабинет чата — старшая
 *    карточка, замок `sending` — один на сутки, снятие возвращает в очередь;
 *  - миграция 1351 повторяется без вреда, а ожидание не из MAX база не примет;
 *  - напоминание Watchdog партнёру (1453, #3433 п. 6): замок раз в
 *    камчатские сутки, два прогона одновременно — одно сообщение,
 *    недоставка снимает замок, старые строки чистятся;
 *  - «Мои туры» гида (1357, 30.10): фраза «Горелый: цена 16000» — черновик и
 *    «было → станет», в тур не пишет ничего; «Сохранить» пишет общей функцией
 *    сайта, повтор — «уже сохранена»; тур поменяли после предпросмотра — не
 *    пишет и показывает новое «было»; чужой тур, чужой черновик — отказ без
 *    записи; даты своего тура открываются и закрываются кнопкой.
 * Подменены только отправка и чтение «Входящих» сводки — судится база.
 *
 * Своя база `chat_cabinet_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDatabase } from '../helpers/pg-schema';
import { approveTourEdit, pendingTourEdits } from '../helpers/tour-edit-approve';

// Письмо с данными выезда для МЧС (1415): почта подменена, судятся журнал и экраны.
const mail = vi.hoisted(() => ({ send: vi.fn(async (_m: { to: string; subject: string; html: string }) => ({ success: true, messageId: 'pg' })) }));
vi.mock('@/lib/notifications/email-service', () => ({ emailService: { sendEmail: mail.send } }));

vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'доставлено в MAX' })),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[chat-cabinet.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'chat_cabinet_test';
const CHAT = 8_101;
const OTHER_CHAT = 8_102;
/** 30.10 12:00 по Камчатке. */
const NOW = Date.UTC(2026, 9, 30, 0, 0);

withPg('кабинет в чате на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let svc: typeof import('@/lib/chat-cabinet/service');
  let digest: typeof import('@/lib/chat-cabinet/digest');
  let pay: typeof import('@/lib/chat-cabinet/payload')['cabinetPayload'];
  let partnerId = '';
  let otherId = '';
  let youngerId = '';
  let contactId = '';
  let foreignContactId = '';
  let userId = '';

  const press = (payload: string, nowMs = NOW) =>
    svc.handleCabinetPress({ channel: 'max', chatId: CHAT, privateChat: true, payload, nowMs });

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    svc = await import('@/lib/chat-cabinet/service');
    digest = await import('@/lib/chat-cabinet/digest');
    pay = (await import('@/lib/chat-cabinet/payload')).cabinetPayload;

    userId = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-op@example.com', 'Оператор кабинета', 'x', 'operator') RETURNING id`,
    )).rows[0]!.id;
    partnerId = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, max_chat_id, created_at)
       VALUES ('Кабинетный', 'operator', '{}', $1, $2, NOW() - INTERVAL '10 days') RETURNING id`, [userId, CHAT],
    )).rows[0]!.id;
    // Вторая, младшая карточка на том же чате: кабинет чата — старшая.
    youngerId = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, max_chat_id, created_at)
       VALUES ('Младшая', 'guide', '{}', $1, NOW()) RETURNING id`, [CHAT],
    )).rows[0]!.id;
    otherId = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, max_chat_id) VALUES ('Чужой', 'operator', '{}', $1) RETURNING id`, [OTHER_CHAT],
    )).rows[0]!.id;
    contactId = (await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, display_name, phone, phone_e164, origin)
       VALUES ($1, 'Анна Петрова', '+79140001122', '+79140001122', 'manual') RETURNING id`, [partnerId],
    )).rows[0]!.id;
    foreignContactId = (await pool.query<{ id: string }>(
      `INSERT INTO crm_contacts (partner_id, display_name, origin) VALUES ($1, 'Анна Чужая', 'manual') RETURNING id`, [otherId],
    )).rows[0]!.id;
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  const events = async (cid: string) => (await pool.query<{ kind: string; title: string; actor_kind: string; actor_user_id: string | null }>(
    `SELECT kind, title, actor_kind, actor_user_id::text AS actor_user_id FROM crm_events WHERE contact_id = $1 ORDER BY id`, [cid],
  )).rows;

  it('миграция 1351 повторяется без вреда; ожидание не из MAX и чужой статус база не примет', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations', '1351_chat_cabinet.sql'), 'utf8');
    await pool.query(sql);
    await expect(pool.query(
      `INSERT INTO chat_cabinet_waits (channel, chat_id, partner_id, expires_at) VALUES ('telegram', 1, $1, NOW())`, [partnerId],
    )).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(
      `INSERT INTO chat_cabinet_waits (channel, chat_id, partner_id, status, expires_at) VALUES ('max', 1, $1, 'used', NOW())`, [partnerId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('напоминание Watchdog партнёру (1453, #3433 п. 6): замок раз в сутки, недоставка снимает, чистка по сроку', async () => {
    const sql = readFileSync(join(process.cwd(), 'migrations', '1453_partner_nudges.sql'), 'utf8');
    await pool.query(sql); // повтор миграции без вреда
    const nudge = await import('@/lib/partners/daily-nudge');
    const DAY = new Date('2026-11-16T02:00:00Z'); // 14:00 по Камчатке
    await pool.query(`DELETE FROM partner_nudges`);

    const send = vi.fn(async () => 'max' as const);
    expect(await nudge.nudgePartnerOncePerDay(partnerId, 'operator_booking', send, DAY)).toEqual({ status: 'sent', channel: 'max' });
    // Два прогона сторожа одновременно — одно сообщение.
    const both = await Promise.all([
      nudge.nudgePartnerOncePerDay(otherId, 'stay_booking', send, DAY),
      nudge.nudgePartnerOncePerDay(otherId, 'stay_booking', send, DAY),
    ]);
    expect(both.map((o) => o.status).sort()).toEqual(['already_today', 'sent']);
    expect(await nudge.nudgePartnerOncePerDay(partnerId, 'operator_booking', send, DAY)).toEqual({ status: 'already_today' });
    expect(send).toHaveBeenCalledTimes(2);
    const rows = (await pool.query(
      `SELECT partner_id::text AS p, kind, day::text AS day, status, sent_at IS NOT NULL AS sent FROM partner_nudges ORDER BY kind`,
    )).rows;
    expect(rows).toEqual([
      { p: partnerId, kind: 'operator_booking', day: '2026-11-16', status: 'max', sent: true },
      { p: otherId, kind: 'stay_booking', day: '2026-11-16', status: 'max', sent: true },
    ]);

    // Недоставка — строки нет, следующий прогон пробует снова.
    expect(await nudge.nudgePartnerOncePerDay(partnerId, 'gear_rental', async () => null, DAY)).toEqual({ status: 'undelivered' });
    expect((await pool.query(`SELECT 1 FROM partner_nudges WHERE kind = 'gear_rental'`)).rowCount).toBe(0);

    // Строки старше срока чистит следующая отправка; свежие остаются.
    await pool.query(`INSERT INTO partner_nudges (partner_id, kind, day, status, sent_at) VALUES ($1, 'transfer_seat', '2026-10-01', 'max', NOW())`, [partnerId]);
    await nudge.nudgePartnerOncePerDay(partnerId, 'transfer_seat', send, DAY);
    expect((await pool.query(`SELECT day::text AS day FROM partner_nudges WHERE kind = 'transfer_seat'`)).rows).toEqual([{ day: '2026-11-16' }]);

    // Чужой вид и «отправлено» без времени база не примет.
    await expect(pool.query(
      `INSERT INTO partner_nudges (partner_id, kind, day) VALUES ($1, 'tour_booking', '2026-11-17')`, [partnerId],
    )).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query(
      `INSERT INTO partner_nudges (partner_id, kind, day, status) VALUES ($1, 'stay_booking', '2026-11-17', 'max')`, [partnerId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('карточка чата — старшая: кабинет открывается её данными', async () => {
    const s = await press(pay.clients());
    expect(s.text).toContain('Всего: 1.');
    expect(s.rows.flat().map((b) => b.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Анна П\. · \d\d\.\d\d$/)]));
    expect(JSON.stringify(s)).not.toContain('Чужая');
  });

  it('«Дозвонился» — касание в ленту клиента своей карточки её аккаунтом; повтор за две минуты не пишется', async () => {
    const first = await press(pay.touch('reached', contactId));
    expect(first.text).toContain('Записал в ленту клиента: «Звонок: дозвонился».');
    const again = await press(pay.touch('reached', contactId));
    expect(again.text).toContain('уже записан только что');
    expect(await events(contactId)).toEqual([{ kind: 'call', title: 'Звонок: дозвонился', actor_kind: 'partner_user', actor_user_id: userId }]);
    // Другой итог — другая запись.
    await press(pay.touch('agreed', contactId));
    expect((await events(contactId)).map((e) => e.kind)).toEqual(['call', 'note']);
  });

  it('чужой клиент — «нет в вашей CRM», ни события, ни задачи', async () => {
    expect((await press(pay.touch('reached', foreignContactId))).text).toContain('Такого клиента в вашей CRM нет');
    expect((await press(pay.remind('tomorrow', foreignContactId))).text).toContain('Такого клиента в вашей CRM нет');
    expect(await events(foreignContactId)).toEqual([]);
    const t = await pool.query(`SELECT 1 FROM crm_tasks WHERE contact_id = $1`, [foreignContactId]);
    expect(t.rowCount).toBe(0);
  });

  it('«Завтра 10:00» — задача клиенту на 10:00 по Камчатке; повтор вторую не заводит', async () => {
    await press(pay.remind('tomorrow', contactId));
    const again = await press(pay.remind('tomorrow', contactId));
    expect(again.text).toContain('уже есть — вторую не завожу');
    const { rows } = await pool.query<{ title: string; due: string; origin: string; created_by: string | null }>(
      `SELECT title, to_char(due_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI') AS due, origin, created_by::text AS created_by
         FROM crm_tasks WHERE contact_id = $1`, [contactId],
    );
    expect(rows).toEqual([{ title: 'Связаться с клиентом', due: '2026-10-31 10:00', origin: 'manual', created_by: userId }]);
  });

  it('«На завтра» и «Готово» — только задача карточки чата; чужая остаётся как была', async () => {
    const mine = (await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, title, due_at, reminded_at, reminder_channel)
       VALUES ($1, 'Счёт группе', $2, NOW(), 'max') RETURNING id`, [partnerId, new Date(NOW + 3 * 3_600_000).toISOString()],
    )).rows[0]!.id;
    const theirs = (await pool.query<{ id: string }>(
      `INSERT INTO crm_tasks (partner_id, title, due_at) VALUES ($1, 'Чужая задача', $2) RETURNING id`, [otherId, new Date(NOW).toISOString()],
    )).rows[0]!.id;

    const moved = await press(pay.taskTomorrow(mine));
    expect(moved.text).toContain('Перенёс «Счёт группе» на завтра, 10:00.');
    const after = (await pool.query<{ due: string; reminded: boolean }>(
      `SELECT to_char(due_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI') AS due, reminded_at IS NOT NULL AS reminded
         FROM crm_tasks WHERE id = $1`, [mine],
    )).rows[0];
    // Новый срок — новое напоминание (lib/crm/tasks updateTask).
    expect(after).toEqual({ due: '2026-10-31 10:00', reminded: false });

    expect((await press(pay.taskDone(theirs))).text).toContain('не найдена среди ваших');
    expect((await press(pay.taskTomorrow(theirs))).text).toContain('не найдена среди ваших');
    const t = (await pool.query<{ done: boolean; due: string }>(
      `SELECT done_at IS NOT NULL AS done, due_at::text AS due FROM crm_tasks WHERE id = $1`, [theirs],
    )).rows[0];
    expect(t?.done).toBe(false);

    const done = await press(pay.taskDone(mine));
    expect(done.text).toContain('Готово: «Счёт группе».');
    const row = (await pool.query<{ done_by: string | null }>(`SELECT done_by::text AS done_by FROM crm_tasks WHERE id = $1`, [mine])).rows[0];
    expect(row?.done_by).toBe(userId);
    expect((await press(pay.taskDone(mine))).text).toContain('уже закрыта');
  });

  describe('поиск клиента', () => {
    const waits = async () => (await pool.query<{ status: string }>(
      `SELECT status FROM chat_cabinet_waits WHERE chat_id = $1 ORDER BY created_at, id`, [CHAT],
    )).rows.map((r) => r.status);
    const reasonWait = async () => (await pool.query<{ id: string }>(
      `INSERT INTO partner_chat_actions (partner_id, channel, chat_id, subject_kind, subject_id, action, status, expires_at)
       VALUES ($1, 'max', $2, 'booking', '501', 'cancel', 'awaiting_reason', NOW() + INTERVAL '15 minutes') RETURNING id`,
      [partnerId, CHAT],
    )).rows[0]!.id;
    const partner = async () => {
      const { findPartnerByChat } = await import('@/lib/kuzmich/operator-chat');
      const r = await findPartnerByChat('max', CHAT);
      if (r.outcome !== 'found') throw new Error('карточка чата не найдена');
      return r.partner;
    };

    it('кнопка гасит ожидание причины отказа брони; одно ожидание поиска на чат', async () => {
      const reason = await reasonWait();
      await press(pay.search());
      await press(pay.search());
      expect(await waits()).toEqual(['superseded', 'waiting']);
      const r = await pool.query<{ status: string }>(`SELECT status FROM partner_chat_actions WHERE id = $1`, [reason]);
      expect(r.rows[0]?.status).toBe('superseded');
    });

    it('следующий текст — запрос: свой клиент найден, чужой с тем же именем — нет; ожидание исполнено', async () => {
      const s = await svc.captureCabinetSearch({ chatId: CHAT, partner: await partner(), text: 'анна' });
      expect(s?.text).toContain('Найдено: 1.');
      expect(s?.rows.flat().map((b) => b.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Анна П\. · /)]));
      expect(JSON.stringify(s)).not.toContain('Чужая');
      expect((await waits()).at(-1)).toBe('used');
      // Ожидание исполнено — следующий текст не запрос.
      expect(await svc.captureCabinetSearch({ chatId: CHAT, partner: await partner(), text: 'анна' })).toBeNull();
    });

    it('кнопка брони, нажатая после поиска, главная: поиск гаснет, а текст не уходит ни в поиск, ни дальше', async () => {
      await press(pay.search());
      // Чуть позже — «Отклонить» под бронью: её ожидание создано после поиска.
      await new Promise((r) => setTimeout(r, 15));
      await reasonWait();
      expect(await svc.awaitsCabinetSearch(CHAT)).toBe(true);
      const s = await svc.captureCabinetSearch({ chatId: CHAT, partner: await partner(), text: 'анна' });
      expect(s?.text).toContain('Поиск клиента снят');
      expect(s?.text).not.toContain('Найдено');
      expect((await waits()).at(-1)).toBe('superseded');
      expect(await svc.awaitsCabinetSearch(CHAT)).toBe(false);
    });

    it('другая кнопка кабинета («Задачи») снимает поиск: следующий текст — не запрос', async () => {
      await press(pay.search());
      expect(await svc.awaitsCabinetSearch(CHAT)).toBe(true);
      await press(pay.tasks());
      expect((await waits()).at(-1)).toBe('superseded');
      expect(await svc.captureCabinetSearch({ chatId: CHAT, partner: await partner(), text: 'запиши звонок Анне' })).toBeNull();
    });

    it('два одновременных «Найти клиента» (повтор апдейта) — оба «жду запрос», ожидание одно', async () => {
      const [a, b] = await Promise.all([press(pay.search()), press(pay.search())]);
      for (const x of [a, b]) {
        expect(x.text).toContain('<b>Найти клиента</b>');
        expect(x.text).not.toContain('База не ответила');
      }
      const n = await pool.query(`SELECT 1 FROM chat_cabinet_waits WHERE chat_id = $1 AND status = 'waiting'`, [CHAT]);
      expect(n.rowCount).toBe(1);
      await press(pay.searchCancel());
    });

    it('«не надо» — отмена; кнопка «Не надо» — тоже', async () => {
      await press(pay.search());
      const s = await svc.captureCabinetSearch({ chatId: CHAT, partner: await partner(), text: 'Не надо' });
      expect(s?.text).toContain('Поиск отменён.');
      expect((await waits()).at(-1)).toBe('cancelled');
      await press(pay.search());
      expect((await press(pay.searchCancel())).text).toContain('Поиск отменён.');
      expect((await waits()).at(-1)).toBe('cancelled');
    });
  });

  describe('утренняя сводка', () => {
    /** 30.10 08:12 по Камчатке. */
    const AT = new Date(Date.UTC(2026, 9, 29, 20, 12));

    it('кандидаты: кабинет чата — старшая карточка; после строки сводки — не кандидат до следующих суток', async () => {
      const { rows } = await pool.query<{ partner_id: string; max_cabinet: boolean }>(digest.DIGEST_CANDIDATES_SQL, ['2026-10-30', 50, 'morning']);
      const byId = new Map(rows.map((r) => [r.partner_id, r.max_cabinet]));
      expect(byId.get(partnerId)).toBe(true);
      expect(byId.get(youngerId)).toBe(false);
      expect(byId.get(otherId)).toBe(true);

      const claim = await pool.query(digest.DIGEST_CLAIM_SQL, [partnerId, '2026-10-30', 'sending']);
      expect(claim.rowCount).toBe(1);
      expect((await pool.query(digest.DIGEST_CLAIM_SQL, [partnerId, '2026-10-30', 'sending'])).rowCount).toBe(0);
      await pool.query(digest.DIGEST_RELEASE_SQL, [partnerId, '2026-10-30']);
      expect((await pool.query(digest.DIGEST_CLAIM_SQL, [partnerId, '2026-10-30', 'sending'])).rowCount).toBe(1);
      // «Отправляется» — не разобран: счёт дня его не видит.
      expect((await pool.query<{ n: number }>(digest.DIGEST_DONE_TODAY_SQL, ['2026-10-30'])).rows[0]?.n).toBe(0);
      await pool.query(digest.DIGEST_FINISH_SQL, [partnerId, '2026-10-30', 'max']);
      expect((await pool.query<{ n: number }>(digest.DIGEST_DONE_TODAY_SQL, ['2026-10-30'])).rows[0]?.n).toBe(1);
      // Итог записан — снятие его не трогает.
      await pool.query(digest.DIGEST_RELEASE_SQL, [partnerId, '2026-10-30']);
      const left = await pool.query<{ partner_id: string }>(digest.DIGEST_CANDIDATES_SQL, ['2026-10-30', 50, 'morning']);
      expect(left.rows.map((r) => r.partner_id)).not.toContain(partnerId);
      const tomorrow = await pool.query<{ partner_id: string }>(digest.DIGEST_CANDIDATES_SQL, ['2026-10-31', 50, 'morning']);
      expect(tomorrow.rows.map((r) => r.partner_id)).toContain(partnerId);
      await expect(pool.query(digest.DIGEST_CLAIM_SQL, [otherId, '2026-10-30', 'late'])).rejects.toMatchObject({ code: '23514' });
    });

    it('прогон целиком: настоящие задачи и строки, отправка подменена', async () => {
      await pool.query(`DELETE FROM crm_chat_digests`);
      const r = await digest.runChatDigest(AT, { sendTelegram: async () => true });
      expect(r.window).toBe(true);
      expect(r.query_failed).toBe(false);
      const rows = await pool.query<{ partner_id: string; channel: string }>(
        `SELECT partner_id::text AS partner_id, channel FROM crm_chat_digests WHERE digest_date = '2026-10-30'`,
      );
      const by = new Map(rows.rows.map((x) => [x.partner_id, x.channel]));
      // У кабинетной задача по клиенту — на завтра, «Счёт группе» закрыт, входящих нет: сводка не нужна.
      expect(by.get(partnerId)).toBe('empty');
      expect(by.get(youngerId)).toBe('unreachable');
      // Чужая карточка: её задача на сегодня — сводка ушла в MAX.
      expect(by.get(otherId)).toBe('max');
      // Второй прогон того же утра — никому второй сводки.
      const again = await digest.runChatDigest(AT, { sendTelegram: async () => true });
      expect(again.sent_max + again.sent_tg + again.sent_stub).toBe(0);
    });

    it('время сводки (1354): кнопка пишет карточке чата; кандидат — только в своё окно; «не присылать» — никогда', async () => {
      const at = (slot: string) => pool.query<{ partner_id: string }>(digest.DIGEST_CANDIDATES_SQL, ['2026-11-02', 50, slot]);
      const ids = async (slot: string) => (await at(slot)).rows.map((r) => r.partner_id);
      // Строки нет — утром.
      expect(await ids('morning')).toContain(otherId);
      expect(await ids('evening')).not.toContain(otherId);
      const chosen = await svc.handleCabinetPress({ channel: 'max', chatId: OTHER_CHAT, privateChat: true, payload: pay.digestSet('evening'), nowMs: NOW });
      expect(chosen.text).toContain('вечером, с 18:00');
      const row = (await pool.query<{ digest: string }>(`SELECT digest FROM chat_cabinet_settings WHERE partner_id = $1`, [otherId])).rows[0];
      expect(row?.digest).toBe('evening');
      expect(await ids('morning')).not.toContain(otherId);
      expect(await ids('evening')).toContain(otherId);
      // Повтор того же нажатия — та же строка, не вторая.
      await svc.handleCabinetPress({ channel: 'max', chatId: OTHER_CHAT, privateChat: true, payload: pay.digestSet('off'), nowMs: NOW });
      const all = await pool.query(`SELECT 1 FROM chat_cabinet_settings WHERE partner_id = $1`, [otherId]);
      expect(all.rowCount).toBe(1);
      for (const slot of ['morning', 'day', 'evening']) expect(await ids(slot)).not.toContain(otherId);
      // Утро записало «ждать нечего», карточка выбрала вечер — строка дня снята,
      // вечернее окно сегодня посмотрит заново; ушедшая сводка остаётся.
      await pool.query(`DELETE FROM crm_chat_digests WHERE partner_id = $1 AND digest_date = '2026-10-30'`, [otherId]);
      await pool.query(`INSERT INTO crm_chat_digests (partner_id, digest_date, channel) VALUES ($1, '2026-10-30', 'empty')`, [otherId]);
      await svc.handleCabinetPress({ channel: 'max', chatId: OTHER_CHAT, privateChat: true, payload: pay.digestSet('evening'), nowMs: NOW });
      const left = await pool.query(`SELECT channel FROM crm_chat_digests WHERE partner_id = $1 AND digest_date = '2026-10-30'`, [otherId]);
      expect(left.rowCount).toBe(0);
      await pool.query(`INSERT INTO crm_chat_digests (partner_id, digest_date, channel) VALUES ($1, '2026-10-30', 'max')`, [otherId]);
      const after = await svc.handleCabinetPress({ channel: 'max', chatId: OTHER_CHAT, privateChat: true, payload: pay.digestSet('day'), nowMs: NOW });
      expect(after.text).toContain('Сегодняшняя уже была — по новому времени с завтра.');
      const kept = await pool.query(`SELECT channel FROM crm_chat_digests WHERE partner_id = $1 AND digest_date = '2026-10-30'`, [otherId]);
      expect(kept.rows).toEqual([{ channel: 'max' }]);
      await expect(pool.query(
        `INSERT INTO chat_cabinet_settings (partner_id, digest) VALUES ($1, 'night')`, [partnerId],
      )).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('менеджер команды и счёт (1354)', () => {
    const MEMBER_CHAT = 8_201;
    let memberUser = '';
    let memberRow = '';

    beforeAll(async () => {
      memberUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-mgr@example.com', 'Менеджер кабинета', 'x', 'operator') RETURNING id`,
      )).rows[0]!.id;
      memberRow = (await pool.query<{ id: string }>(
        `INSERT INTO operator_members (partner_id, user_id, status, accepted_at, max_chat_id, channel_bound_at)
         VALUES ($1, $2, 'active', NOW(), $3, NOW()) RETURNING id`, [partnerId, memberUser, MEMBER_CHAT],
      )).rows[0]!.id;
    });

    it('чат менеджера — его карточка оператора и его аккаунт; снят — чата нет', async () => {
      const { findMemberByChat } = await import('@/lib/operators/member-chat');
      const found = await findMemberByChat('max', MEMBER_CHAT);
      expect(found).toMatchObject({ outcome: 'found', member: { memberId: memberRow, partner: { partnerId, userId: memberUser } } });
      expect(await findMemberByChat('telegram', MEMBER_CHAT)).toEqual({ outcome: 'none' });
      await pool.query(`UPDATE operator_members SET status = 'revoked', revoked_at = NOW() WHERE id = $1`, [memberRow]);
      expect(await findMemberByChat('max', MEMBER_CHAT)).toEqual({ outcome: 'none' });
      await pool.query(`UPDATE operator_members SET status = 'active', revoked_at = NULL WHERE id = $1`, [memberRow]);
    });

    it('один чат у менеджеров двух команд — свой исход «ambiguous», а не чей-то кабинет; считаются все строки, не две первые', async () => {
      const { findMemberByChat } = await import('@/lib/operators/member-chat');
      const otherUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-mgr2@example.com', 'Второй', 'x', 'operator') RETURNING id`,
      )).rows[0]!.id;
      const twin = (await pool.query<{ id: string }>(
        `INSERT INTO operator_members (partner_id, user_id, status, accepted_at, max_chat_id, channel_bound_at)
         VALUES ($1, $2, 'active', NOW(), $3, NOW()) RETURNING id`, [otherId, otherUser, MEMBER_CHAT],
      )).rows[0]!.id;
      expect(await findMemberByChat('max', MEMBER_CHAT)).toEqual({ outcome: 'ambiguous' });
      // Две строки свежее — одной команды, третья — другой: всё равно две команды.
      const thirdUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-mgr3@example.com', 'Третий', 'x', 'operator') RETURNING id`,
      )).rows[0]!.id;
      const third = (await pool.query<{ id: string }>(
        `INSERT INTO operator_members (partner_id, user_id, status, accepted_at, max_chat_id, channel_bound_at)
         VALUES ($1, $2, 'active', NOW(), $3, NOW() + INTERVAL '1 minute') RETURNING id`, [partnerId, thirdUser, MEMBER_CHAT],
      )).rows[0]!.id;
      await pool.query(`UPDATE operator_members SET channel_bound_at = NOW() - INTERVAL '1 day' WHERE id = $1`, [twin]);
      expect(await findMemberByChat('max', MEMBER_CHAT)).toEqual({ outcome: 'ambiguous' });
      await pool.query(`DELETE FROM operator_members WHERE id = ANY($1::uuid[])`, [[twin, third]]);
      const gate = await svc.handleCabinetPress({ channel: 'max', chatId: MEMBER_CHAT, privateChat: true, payload: pay.tasks(), nowMs: NOW });
      expect(gate.text).toContain('Задачи');
    });

    it('кнопка из чата менеджера: «Готово» пишет менеджер; сводку он не настраивает; счёт — с местом member', async () => {
      const task = (await pool.query<{ id: string }>(
        `INSERT INTO crm_tasks (partner_id, title, due_at) VALUES ($1, 'Счёт менеджеру', $2) RETURNING id`,
        [partnerId, new Date(NOW + 3_600_000).toISOString()],
      )).rows[0]!.id;
      const m = (payload: string) => svc.handleCabinetPress({ channel: 'max', chatId: MEMBER_CHAT, privateChat: true, payload, nowMs: NOW });
      expect((await m(pay.taskDone(task))).text).toContain('Готово: «Счёт менеджеру».');
      const done = (await pool.query<{ done_by: string | null }>(`SELECT done_by::text AS done_by FROM crm_tasks WHERE id = $1`, [task])).rows[0];
      expect(done?.done_by).toBe(memberUser);
      await m(pay.digestSet('off'));
      const set = await pool.query(`SELECT 1 FROM chat_cabinet_settings WHERE partner_id = $1`, [partnerId]);
      expect(set.rowCount).toBe(0);
      const usage = await pool.query<{ seat: string; action: string; outcome: string; n: number }>(
        `SELECT seat, action, outcome, n FROM chat_cabinet_usage WHERE partner_id = $1 AND seat = 'member' ORDER BY action`, [partnerId],
      );
      expect(usage.rows).toEqual([
        { seat: 'member', action: 'digest_set', outcome: 'ok', n: 1 },
        { seat: 'member', action: 'task_done', outcome: 'ok', n: 1 },
        // «Задачи» из проверки двух команд выше — тоже менеджером.
        { seat: 'member', action: 'tasks', outcome: 'ok', n: 1 },
      ]);
    });

    it('счёт: повтор того же дня складывается в одну строку; день — камчатский; лишнее место база не примет', async () => {
      const before = (await pool.query<{ n: number }>(
        `SELECT COALESCE(SUM(n), 0)::int AS n FROM chat_cabinet_usage WHERE partner_id = $1 AND action = 'clients' AND seat = 'owner'`, [partnerId],
      )).rows[0]!.n;
      await press(pay.clients());
      await press(pay.clients());
      const rows = (await pool.query<{ day: string; n: number }>(
        `SELECT day::text AS day, n FROM chat_cabinet_usage WHERE partner_id = $1 AND action = 'clients' AND seat = 'owner'`, [partnerId],
      )).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({ day: '2026-10-30', n: before + 2 });
      const { CABINET_USAGE_SQL } = await import('@/lib/chat-cabinet/usage');
      await expect(pool.query(CABINET_USAGE_SQL, ['2026-10-30', partnerId, 'guest', 'max', 'tasks', 'ok'])).rejects.toMatchObject({ code: '23514' });
    });

    it('перепись: числа на настоящей схеме, без чатов и текстов', async () => {
      process.env.CRON_SECRET = 'census-secret-for-test';
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/chat-cabinet-census/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/chat-cabinet-census?days=400', {
        headers: { authorization: 'Bearer census-secret-for-test' },
      }));
      expect(res.status).toBe(200);
      const body = await res.json() as Record<string, { refused?: boolean; data?: unknown }> & { days: number; totals: { ok: number } | null };
      expect(body.days).toBe(90);
      for (const k of ['by_action', 'by_day', 'by_partner', 'reachable_partners', 'reachable_members', 'digests']) {
        expect(body[k]?.refused, k).toBe(false);
      }
      expect(body.totals?.ok).toBeGreaterThan(0);
      expect(body.reachable_members?.data).toBe(1);
      // Знаменатель: младшая карточка на чате старшей — не отдельный кабинет.
      expect(body.reachable_partners?.data).toEqual({ partners: 2, with_max: 2, with_telegram: 0 });
      const { CABINET_PARTNERS_SQL } = await import('@/app/api/cron/chat-cabinet-census/route');
      // Пилот проката со своей строкой — не кабинет в чате.
      await pool.query(`UPDATE partners SET slug = 'cab-pilot-test' WHERE id = $1`, [otherId]);
      const withoutPilot = (await pool.query<{ partners: number }>(CABINET_PARTNERS_SQL, [['cab-pilot-test']])).rows[0];
      expect(withoutPilot?.partners).toBe(1);
      await pool.query(`UPDATE partners SET slug = NULL WHERE id = $1`, [otherId]);
      const text = JSON.stringify(body);
      // Номер чата ищется отдельным числом: «8201» как хвост случайного id
      // партнёра (…7a9ba7b38201, kernel-pg 11.11) — не утечка чата.
      for (const chat of [CHAT, MEMBER_CHAT]) expect(text, String(chat)).not.toMatch(new RegExp(`(?<![0-9A-Za-z-])${chat}(?![0-9A-Za-z-])`));
      for (const leak of ['Анна', 'Петрова', '+79140001122']) expect(text, leak).not.toContain(leak);
      const unauth = await GET(new NextRequest('http://localhost/api/cron/chat-cabinet-census'));
      expect(unauth.status).toBe(401);
    });
  });

  describe('«Мои туры» гида: правка тура и даты кнопками (1357)', () => {
    const GUIDE_CHAT = 8_201;
    const STRANGER_CHAT = 8_202;
    let guideId = '';
    let gorely = '';
    let kur3 = '';
    let kur4 = '';
    let foreignTour = '';
    let flow: typeof import('@/lib/guides/tour-edit/flow');
    let store: typeof import('@/lib/guides/tour-edit/store');
    let partner: import('@/lib/kuzmich/operator-chat').PartnerChatContext;
    const gpress = (payload: string, chatId = GUIDE_CHAT, nowMs = NOW) =>
      svc.handleCabinetPress({ channel: 'max', chatId, privateChat: true, payload, nowMs });
    const tour = async (id: string) => (await pool.query<{
      base_price: string; description: string | null; what_to_bring: string[] | null; program: unknown;
    }>(`SELECT base_price, description, what_to_bring, program FROM operator_tours WHERE id = $1`, [id])).rows[0]!;
    const draftOf = (s: { rows: Array<Array<{ text: string } & Partial<{ payload: string }>>> }, text: string) =>
      s.rows.flat().find((b) => b.text === text && 'payload' in b)?.payload ?? '';
    const addTour = async (operatorId: string, title: string, extra: Record<string, unknown> = {}) => {
      const cols = {
        operator_id: operatorId, title, slug: `ge-${Math.random().toString(36).slice(2, 10)}`,
        activity_type: 'hiking', base_price: 15000, price_unit: 'per_person', min_participants: 1, max_participants: 8,
        duration_hours: 12, difficulty: 'medium', is_active: true, is_published: true, ...extra,
      };
      const keys = Object.keys(cols);
      return (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id::text`,
        Object.values(cols),
      )).rows[0]!.id;
    };

    beforeAll(async () => {
      flow = await import('@/lib/guides/tour-edit/flow');
      store = await import('@/lib/guides/tour-edit/store');
      const guideUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('cab-guide@example.com', 'Гид кабинета', 'x', 'guide') RETURNING id`,
      )).rows[0]!.id;
      guideId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, user_id, max_chat_id, telegram_chat_id)
         VALUES ('Гид со своими турами', 'guide', '{}', $1, $2, $2) RETURNING id`, [guideUser, GUIDE_CHAT],
      )).rows[0]!.id;
      gorely = await addTour(guideId, 'Восхождение на вулкан Горелый', { description: 'Старое описание.' });
      kur3 = await addTour(guideId, 'Курильское озеро 3 дня');
      kur4 = await addTour(guideId, 'Курильское озеро 4 дня');
      foreignTour = await addTour(otherId, 'Чужой тур на Горелый');
      const found = await (await import('@/lib/kuzmich/operator-chat')).findPartnerByChat('max', GUIDE_CHAT);
      if (found.outcome !== 'found') throw new Error('карточка гида не найдена по чату');
      partner = found.partner;
      expect(partner.sellsTours).toBe(true);
    });

    it('миграция 1357 повторяется без вреда; чужое поле и сохранённый черновик без тура база не примет', async () => {
      await pool.query(readFileSync(join(process.cwd(), 'migrations', '1357_tour_chat_edits.sql'), 'utf8'));
      await expect(pool.query(
        `INSERT INTO tour_chat_edits (partner_id, channel, chat_id, field, new_value, expires_at)
         VALUES ($1, 'max', 1, 'is_published', 'true', NOW())`, [guideId],
      )).rejects.toMatchObject({ code: '23514' });
      await expect(pool.query(
        `INSERT INTO tour_chat_edits (partner_id, channel, chat_id, field, new_value, status, decided_at, expires_at)
         VALUES ($1, 'max', 1, 'description', '"x"', 'saved', NOW(), NOW())`, [guideId],
      )).rejects.toMatchObject({ code: '23514' });
    });

    it('«Горелый: цена 16 000» — «было → станет», в тур без кнопки не пишется; «Сохранить» пишет, повтор — «уже сохранена»', async () => {
      const shown = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Горелый: цена 16 000' });
      // formatRub ставит неразрывный пробел — сверяем слова, а не вид пробела.
      const words = (shown?.text ?? '').replace(/\u00a0/g, ' ');
      expect(words).toContain('Было: 15 000 ₽ за человека');
      expect(words).toContain('Станет: <b>16 000 ₽ за человека</b>');
      expect(Number((await tour(gorely)).base_price)).toBe(15000);
      const save = draftOf(shown!, 'Сохранить');
      expect(save).toMatch(/^cb:e:s:/);
      // Чужой чат той же кнопкой не сохраняет.
      const stranger = await gpress(save, STRANGER_CHAT);
      expect(stranger.text).not.toMatch(/^(Сохранено|Принято)/);
      expect(Number((await tour(gorely)).base_price)).toBe(15000);
      expect(await pendingTourEdits(gorely)).toBe(0);
      // Тур на витрине: «Сохранить» кладёт цену на проверку, витрина прежняя
      // (план готовности 23.11, этап 4). «На сайте — сразу» чат не говорит.
      const saved = await gpress(save);
      expect(saved.text).toMatch(/^Принято: цена тура «Восхождение на вулкан Горелый»/);
      expect(saved.text).toContain('отправлена на проверку');
      expect(saved.text).not.toContain('На сайте — сразу');
      expect(Number((await tour(gorely)).base_price)).toBe(15000);
      await approveTourEdit(gorely);
      expect(Number((await tour(gorely)).base_price)).toBe(16000);
      expect((await gpress(save)).text).toBe('Эта правка уже сохранена.');
    });

    it('тур поменяли после предпросмотра — «Сохранить» не пишет и показывает новое «было»', async () => {
      const shown = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Горелый: описание: Новое описание гида.' });
      const save = draftOf(shown!, 'Сохранить');
      await pool.query(`UPDATE operator_tours SET description = 'Правка на сайте.' WHERE id = $1`, [gorely]);
      const stale = await gpress(save);
      expect(stale.text).toMatch(/изменили/);
      expect(stale.text).toContain('Правка на сайте.');
      expect((await tour(gorely)).description).toBe('Правка на сайте.');
      expect((await gpress(save)).text).toMatch(/^Принято/);
      expect((await tour(gorely)).description).toBe('Правка на сайте.');
      await approveTourEdit(gorely);
      expect((await tour(gorely)).description).toBe('Новое описание гида.');
    });

    it('«Курильское: что взять: …» — выбор тура кнопкой; пишется только выбранный', async () => {
      const shown = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Курильское: что взять: ботинки, куртка, перчатки' });
      expect(shown?.text).toMatch(/подходит несколько/);
      const second = shown!.rows.flat().find((b) => b.text === 'Курильское озеро 4 дня' && 'payload' in b) as { payload: string };
      const preview = await gpress(second.payload);
      expect(preview.text).toContain('• ботинки');
      expect((await tour(kur4)).what_to_bring).toBeNull();
      expect((await gpress(draftOf(preview, 'Сохранить'))).text).toMatch(/^Принято/);
      expect((await tour(kur4)).what_to_bring).toBeNull();
      await approveTourEdit(kur4);
      expect((await tour(kur4)).what_to_bring).toEqual(['ботинки', 'куртка', 'перчатки']);
      expect((await tour(kur3)).what_to_bring).toBeNull();
    });

    it('новая правка снимает прежний черновик: его «Сохранить» больше не пишет', async () => {
      const first = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Горелый: описание: Первый вариант.' });
      const second = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Горелый: описание: Второй вариант.' });
      expect((await gpress(draftOf(first!, 'Сохранить'))).text).toMatch(/заменило/);
      expect((await tour(gorely)).description).toBe('Новое описание гида.');
      expect((await gpress(draftOf(second!, 'Отмена'))).text).toMatch(/^Отменено/);
      expect((await tour(gorely)).description).toBe('Новое описание гида.');
    });

    it('чужой тур: не находится, не правится общей записью, даты не закрываются', async () => {
      expect((await gpress(`cb:u:${foreignTour}`)).text).toMatch(/Тур не найден среди ваших/);
      const day = '2026-11-03';
      const closed = await gpress(`cb:w:c:${foreignTour}:${day.replace(/-/g, '')}`);
      expect(closed.text).toMatch(/Среди ваших туров этого нет/);
      expect((await pool.query(`SELECT 1 FROM tour_availability WHERE operator_tour_id = $1`, [foreignTour])).rows).toHaveLength(0);
      const { writeTourPatch } = await import('@/lib/tours/tour-write');
      const c = await pool.connect();
      try {
        const r = await writeTourPatch(c, { tourId: foreignTour, ownerId: guideId, input: { base_price: 1 }, current: {} });
        expect(r.outcome).toBe('not_found');
      } finally {
        c.release();
      }
      expect(Number((await tour(foreignTour)).base_price)).toBe(15000);
      // Фраза про чужой тур — не находит его и ничего не заводит.
      const said = await flow.captureGuideTourEdit({ channel: 'max', chatId: GUIDE_CHAT, partner, text: 'Чужой тур: цена 1000' });
      expect(said?.text).toMatch(/не нашёл среди ваших/);
    });

    it('даты своего тура: «Открыть» — на всю группу той же функцией, что сайт; «Закрыть» спрашивает причину и закрывает по ней (#5013)', async () => {
      const day = '2026-11-03';
      const opened = await gpress(`cb:w:o:${gorely}:20261103`);
      expect(opened.text).toMatch(/^03\.11: открыта, 8 мест\./);
      const row = async () => (await pool.query<{ available_slots: number; is_cancelled: boolean }>(
        `SELECT available_slots, is_cancelled FROM tour_availability WHERE operator_tour_id = $1 AND date = $2`, [gorely, day],
      )).rows[0];
      expect(await row()).toMatchObject({ available_slots: 8, is_cancelled: false });
      expect(draftOf(opened, 'Закрыть 03.11')).toBe(`cb:w:c:${gorely}:20261103`);
      const ask = await gpress(`cb:w:c:${gorely}:20261103`);
      expect(ask.text).toMatch(/Закрыть 3 ноября[\s\S]*Почему закрываете/);
      expect(await row()).toMatchObject({ is_cancelled: false });
      expect((await gpress(draftOf(ask, 'Погода'))).text).toMatch(/Готово\. 3 ноября закрыто/);
      expect(await row()).toMatchObject({ is_cancelled: true });
      expect((await gpress(`cb:w:o:${gorely}:20261103`)).text).toMatch(/^03\.11: открыта снова/);
      expect(await row()).toMatchObject({ available_slots: 8, is_cancelled: false });
    });

    it('документ гида (.docx, 1361): по полю и «Сохранить всё» — общей функцией сайта; правка на сайте после предпросмотра не затирается', async () => {
      await pool.query(readFileSync(join(process.cwd(), 'migrations', '1361_tour_doc_drafts.sql'), 'utf8'));
      // Название, анонс и цену документ не пишет — база не примет и такой черновик.
      await expect(pool.query(
        `INSERT INTO tour_doc_drafts (partner_id, channel, chat_id, doc_values, expires_at)
         VALUES ($1, 'max', 1, '{"base_price": 1}', NOW())`, [guideId],
      )).rejects.toMatchObject({ code: '23514' });
      const { docx, GUIDE_DOC } = await import('../helpers/docx');
      const doc = await import('@/lib/guides/tour-edit/doc-flow');
      const full = async () => (await pool.query<{
        description: string | null; what_to_bring: string[] | null; included: string[] | null; program: unknown; safety_notes: string[] | null;
      }>(`SELECT description, what_to_bring, included, program, safety_notes FROM operator_tours WHERE id = $1`, [gorely])).rows[0]!;
      const before = await full();
      const shown = await doc.captureGuideTourDoc({
        channel: 'max', chatId: GUIDE_CHAT, partner, fileName: 'Горелый.docx', caption: 'Горелый', bytes: docx(GUIDE_DOC),
      });
      expect(shown?.text).toMatch(/^<b>Документ → тур «Восхождение на вулкан Горелый»<\/b>/);
      expect(await full()).toEqual(before);
      // Чужой чат той же кнопкой не пишет.
      const one = draftOf(shown!, 'Сохранить: Что взять с собой');
      expect(one).toMatch(/^cb:q:f:/);
      expect((await gpress(one, STRANGER_CHAT)).text).not.toMatch(/Сохранено|Принято/);
      expect(await full()).toEqual(before);
      // Тур на витрине: поле уходит на проверку, витрина прежняя до одобрения.
      const saved = await gpress(one);
      expect(saved.text).toMatch(/Принято: что взять с собой/);
      expect(saved.text).toContain('отправлена на проверку');
      expect(await full()).toEqual(before);
      await approveTourEdit(gorely);
      expect((await full()).what_to_bring).toEqual(['треккинговые ботинки;', 'ветрозащитная куртка & шапка <тёплая>;']);
      expect((await full()).included).toEqual(before.included);
      // Описание правят на сайте после предпросмотра — «Сохранить всё» его не трогает.
      await pool.query(`UPDATE operator_tours SET description = 'Правка на сайте поверх документа.' WHERE id = $1`, [gorely]);
      const all = await gpress(draftOf(saved, 'Сохранить всё (4)'));
      expect(all.text).toMatch(/Не записал: описание/);
      await approveTourEdit(gorely);
      const after = await full();
      expect(after.description).toBe('Правка на сайте поверх документа.');
      expect(after.included).toEqual(['Трансфер на внедорожнике.']);
      expect(after.safety_notes).toEqual(['Сколько длится: Около 12 часов.', 'К активной воронке близко не подходить.']);
      expect(after.program).toEqual([
        { title: 'Дорога на перевал', text: 'Выезд в 7:00, дорога около 2,5 часов.' },
        { title: 'Восхождение', text: '2–3 часа по лавовым полям.' },
      ]);
      // Описание осталось — гид видит новое «было» и решает сам.
      const last = await gpress(draftOf(all, 'Сохранить: Описание'));
      expect(last.text).toMatch(/Всё из документа принято: на сайте появится после проверки/);
      expect((await full()).description).toBe('Правка на сайте поверх документа.');
      await approveTourEdit(gorely);
      expect((await full()).description).toBe('Вулкан Горелый (1829 м) — действующий вулкан на юге Камчатки.');
      expect((await pool.query(`SELECT status FROM tour_doc_drafts WHERE chat_id = $1 ORDER BY created_at DESC LIMIT 1`, [GUIDE_CHAT])).rows[0]).toEqual({ status: 'saved' });
    }, 20_000); // модули документа импортируются в самом тесте: на холодном раннере CI один импорт съел 5 с (PR #2911), локально тест идёт 0,2 с
  });

  describe('новый тур гида и его витрина (1362, 31.10)', () => {
    const NEW_CHAT = 8_401;
    const FRESH_CHAT = 8_402;
    const STRANGER = 8_403;
    let guideId = '';
    let guideUser = '';
    let freshId = '';
    let flow: typeof import('@/lib/guides/tour-edit/flow');
    let pub: typeof import('@/lib/guides/own-tour-publish');
    let partner: import('@/lib/kuzmich/operator-chat').PartnerChatContext;
    let fresh: import('@/lib/kuzmich/operator-chat').PartnerChatContext;
    const press = (payload: string, chatId = NEW_CHAT) =>
      svc.handleCabinetPress({ channel: 'max', chatId, privateChat: true, payload, nowMs: NOW });
    const button = (s: { rows: Array<Array<{ text: string } & Partial<{ payload: string }>>> }, text: string) =>
      s.rows.flat().find((b) => b.text === text && 'payload' in b)?.payload ?? '';
    const toursOf = async (owner: string) => (await pool.query<{
      id: string; title: string; is_active: boolean; is_published: boolean; base_price: string; price_unit: string;
      max_participants: number; description: string | null; weather_dependent: boolean | null; created_by: string | null;
      program: unknown; what_to_bring: string[] | null; on_storefront: boolean;
    }>(
      `SELECT ot.id::text AS id, ot.title, ot.is_active, ot.is_published, ot.base_price, ot.price_unit, ot.max_participants,
              ot.description, ot.weather_dependent, ot.created_by::text AS created_by, ot.program, ot.what_to_bring,
              (ot.is_active = true AND ot.is_published = true AND ot.deleted_at IS NULL) AS on_storefront
         FROM operator_tours ot WHERE ot.operator_id = $1 AND ot.deleted_at IS NULL ORDER BY ot.id`, [owner],
    )).rows;
    const findByChat = async (chatId: number) => {
      const found = await (await import('@/lib/kuzmich/operator-chat')).findPartnerByChat('max', chatId);
      if (found.outcome !== 'found') throw new Error('карточка гида не найдена по чату');
      return found.partner;
    };

    beforeAll(async () => {
      flow = await import('@/lib/guides/tour-edit/flow');
      pub = await import('@/lib/guides/own-tour-publish');
      guideUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('new-tour-guide@example.com', 'Гид нового тура', 'x', 'guide') RETURNING id`,
      )).rows[0]!.id;
      // Одобренный платформой гид (как 1338) — его туры могут выйти на сайт.
      guideId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, user_id, max_chat_id, profile_status, is_public, status)
         VALUES ('Гид одобренный', 'guide', '{}', $1, $2, 'approved', TRUE, 'active') RETURNING id`, [guideUser, NEW_CHAT],
      )).rows[0]!.id;
      const freshUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('fresh-guide@example.com', 'Новый гид', 'x', 'guide') RETURNING id`,
      )).rows[0]!.id;
      // Гид без своих туров и без одобрения анкеты.
      freshId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, user_id, max_chat_id) VALUES ('Гид без туров', 'guide', '{}', $1, $2) RETURNING id`,
        [freshUser, FRESH_CHAT],
      )).rows[0]!.id;
      partner = await findByChat(NEW_CHAT);
      fresh = await findByChat(FRESH_CHAT);
      expect(partner.sellsTours).toBe(false);
      expect(fresh.sellsTours).toBe(false);
    });

    it('миграция 1362 повторяется без вреда; черновик без цены и «создан» без тура база не примет', async () => {
      await pool.query(readFileSync(join(process.cwd(), 'migrations', '1362_tour_create_drafts.sql'), 'utf8'));
      await expect(pool.query(
        `INSERT INTO tour_create_drafts (partner_id, channel, chat_id, source, draft_values, expires_at)
         VALUES ($1, 'max', 1, 'phrase', '{"title": "Тур", "max_participants": 4, "description": "x"}', NOW())`, [guideId],
      )).rejects.toMatchObject({ code: '23514' });
      await expect(pool.query(
        `INSERT INTO tour_create_drafts (partner_id, channel, chat_id, source, draft_values, status, decided_at, expires_at)
         VALUES ($1, 'max', 1, 'phrase', '{"title": "Тур", "base_price": 1, "max_participants": 4, "description": "x"}', 'created', NOW(), NOW())`,
        [guideId],
      )).rejects.toMatchObject({ code: '23514' });
    });

    it('гид без своих туров: «Ещё» — «Мои туры», там «Новый тур»', async () => {
      const more = await press('cb:m', FRESH_CHAT);
      expect(button(more, 'Мои туры')).toBe('cb:u');
      const mine = await press('cb:u', FRESH_CHAT);
      expect(mine.text).toMatch(/Своих туров пока нет/);
      expect(button(mine, 'Новый тур')).toBe('cb:u:n');
      expect((await press('cb:u:n', FRESH_CHAT)).text).toMatch(/новый тур: Восхождение на Горелый; цена 15000; группа 4; описание:/);
    });

    it('фраза «новый тур: …» — предпросмотр, в туры без кнопки ничего; «Создать черновик» — тур черновиком общей функцией; повтор второго не заводит', async () => {
      const phrase = 'новый тур: Восхождение на Горелый; цена 15 000; группа 4; описание: Подъём на действующий вулкан, кратер и кислотное озеро.';
      const shown = await flow.captureGuideTourEdit({ channel: 'max', chatId: NEW_CHAT, partner, text: phrase });
      const words = (shown?.text ?? '').replace(/\u00a0/g, ' ');
      expect(words).toContain('Название: <b>Восхождение на Горелый</b>');
      expect(words).toContain('Цена: 15 000 ₽ за человека. Группа: до 4 чел.');
      expect(await toursOf(guideId)).toEqual([]);
      const create = button(shown!, 'Создать черновик');
      expect(create).toMatch(/^cb:e:c:/);
      // Чужой чат той же кнопкой не создаёт.
      expect((await press(create, STRANGER)).text).not.toMatch(/Создан черновик/);
      expect(await toursOf(guideId)).toEqual([]);
      const made = await press(create);
      expect(made.text).toMatch(/^Создан черновик тура «Восхождение на Горелый»/);
      const rows = await toursOf(guideId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        title: 'Восхождение на Горелый', is_active: true, is_published: false, on_storefront: false,
        price_unit: 'per_person', max_participants: 4, weather_dependent: null, created_by: guideUser,
        description: 'Подъём на действующий вулкан, кратер и кислотное озеро.',
      });
      expect(Number(rows[0]!.base_price)).toBe(15000);
      // Одобренному гиду с описанием и ценой до сайта всего хватает — кнопка есть.
      // Кнопка — просьба о проверке (план готовности 23.11, этап 4), не «Опубликовать».
      expect(button(made, 'На проверку')).toBe(`cb:u:p:${rows[0]!.id}`);
      expect(button(made, 'Опубликовать')).toBe('');
      expect(made.text).toContain('на сайт тур выйдет после одобрения администратором');
      const again = await press(create);
      expect(again.text).toMatch(/уже создан — второй не заводил/);
      expect(await toursOf(guideId)).toHaveLength(1);
      expect((await pool.query(`SELECT status, tour_id::text AS tour_id FROM tour_create_drafts WHERE chat_id = $1`, [NEW_CHAT])).rows)
        .toEqual([{ status: 'created', tour_id: rows[0]!.id }]);
    });

    it('без цены или группы — что не хватает, ничего не заведено; «Отмена» — тур не создан', async () => {
      const lacking = await flow.captureGuideTourEdit({ channel: 'max', chatId: NEW_CHAT, partner, text: 'новый тур: Вачкажец; описание: Горный массив.' });
      expect(lacking?.text).toMatch(/Не хватает: цена, размер группы/);
      expect(await pool.query(`SELECT 1 FROM tour_create_drafts WHERE chat_id = $1 AND status = 'pending'`, [NEW_CHAT])).toMatchObject({ rowCount: 0 });
      const shown = await flow.captureGuideTourEdit({ channel: 'max', chatId: NEW_CHAT, partner, text: 'новый тур: Вачкажец и озёрки; цена 9000; группа 6; описание: Горный массив.' });
      expect((await press(button(shown!, 'Отмена'))).text).toBe('Отменено. Тур не создан.');
      expect((await toursOf(guideId)).map((t) => t.title)).toEqual(['Восхождение на Горелый']);
    });

    it('«Опубликовать» — общей функцией: тур на витрине по шлюзу каталога; «Снять с сайта» — снова черновик; чужой чат не публикует', async () => {
      const [t] = await toursOf(guideId);
      expect((await press(`cb:u:p:${t!.id}`, STRANGER)).text).not.toMatch(/^Опубликовано|отправлен на проверку/);
      expect((await toursOf(guideId))[0]!.on_storefront).toBe(false);
      expect(await pendingTourEdits(t!.id)).toBe(0);
      // «Опубликовать» — просьба: на витрину тур ставит одобрение
      // администратора (план готовности 23.11, этап 4).
      const asked = await press(`cb:u:p:${t!.id}`);
      expect(asked.text).toMatch(/«Восхождение на Горелый» отправлен на проверку/);
      expect((await toursOf(guideId))[0]!.on_storefront).toBe(false);
      expect((await press(`cb:u:p:${t!.id}`)).text).toMatch(/уже ждёт проверки администратором/);
      expect(await pendingTourEdits(t!.id)).toBe(1);
      // Экран тура: просьба ждёт — второй кнопки «На проверку» нет.
      const waiting = await press(`cb:u:${t!.id}`);
      expect(waiting.text).toContain('Тур ждёт проверки администратором: на сайт он выйдет после одобрения.');
      expect(button(waiting, 'На проверку')).toBe('');
      // Новый тур без календаря публикуется только с датами сезона (#3959);
      // эта сцена судит кнопки чата, поэтому сезон — записью в базу.
      await pool.query(`UPDATE operator_tours SET season_start = '2027-06-01', season_end = '2027-09-30' WHERE id = $1::bigint`, [t!.id]);
      await approveTourEdit(t!.id);
      expect((await toursOf(guideId))[0]!.on_storefront).toBe(true);
      const shown = await press(`cb:u:${t!.id}`);
      expect(button(shown, 'Снять с сайта')).toBe(`cb:u:s:${t!.id}`);
      expect((await press(`cb:u:p:${t!.id}`)).text).toMatch(/уже на сайте — ничего не менял/);
      const off = await press(`cb:u:s:${t!.id}`);
      expect(off.text).toMatch(/^Снято с сайта: «Восхождение на Горелый» — теперь черновик/);
      expect((await toursOf(guideId))[0]).toMatchObject({ is_published: false, on_storefront: false });
    });

    it('гейт — в SQL публикации: без описания и у неодобренного гида тур остаётся черновиком с перечнем; чужой тур — «не найден»', async () => {
      // Черновик старого образца (1338): цена есть, описания нет.
      const bare = (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants, is_active, is_published)
         VALUES ($1, 'Бухта Русская', 19000, 'per_person', 4, TRUE, FALSE) RETURNING id::text`, [guideId],
      )).rows[0]!.id;
      partner = await findByChat(NEW_CHAT);
      const screen = await press(`cb:u:${bare}`);
      expect(screen.text).toContain('Чего не хватает до сайта:\n• нет описания тура');
      expect(button(screen, 'На проверку')).toBe('');
      const refused = await press(`cb:u:p:${bare}`);
      expect(refused.text).toMatch(/Не опубликовал «Бухта Русская»: тур остался черновиком/);
      expect((await toursOf(guideId)).find((x) => x.id === bare)).toMatchObject({ is_published: false });
      // Мимо экрана — сама функция в своей транзакции: тот же отказ, ни строки.
      const c = await pool.connect();
      try {
        expect(await pub.publishOwnTour(c, { ownerId: guideId, tourId: bare })).toEqual({
          outcome: 'blocked', title: 'Бухта Русская', blockers: ['description'],
        });
        expect(await pub.publishOwnTour(c, { ownerId: freshId, tourId: bare })).toEqual({ outcome: 'not_found' });
        expect(await pub.unpublishOwnTour(c, { ownerId: freshId, tourId: bare })).toEqual({ outcome: 'not_found' });
      } finally {
        c.release();
      }
      // Неодобренный гид создаёт тур, но на сайт он не выходит.
      const shown = await flow.captureGuideTourEdit({
        channel: 'max', chatId: FRESH_CHAT, partner: fresh, text: 'новый тур: Авачинский перевал; цена 8000 за группу; группа 5; описание: Прогулка у подножия.',
      });
      expect((shown?.text ?? '').replace(/\u00a0/g, ' ')).toContain('Цена: 8 000 ₽ за группу.');
      const made = await press(button(shown!, 'Создать черновик'), FRESH_CHAT);
      expect(made.text).toContain('анкету гида ещё не одобрила платформа');
      expect(button(made, 'На проверку')).toBe('');
      const [own] = await toursOf(freshId);
      expect(own).toMatchObject({ price_unit: 'per_tour', is_published: false });
      expect((await press(`cb:u:p:${own!.id}`, FRESH_CHAT)).text).toMatch(/Не опубликовал/);
      expect((await toursOf(freshId))[0]!.on_storefront).toBe(false);
      // Чтение раздела «Свои туры» на сайте — тот же гейт тем же SQL.
      const { loadOwnTours } = await import('@/lib/guides/own-tours');
      expect((await loadOwnTours(freshId)).map((x) => [x.title, x.on_storefront, x.blockers])).toEqual([
        ['Авачинский перевал', false, ['guide_not_public']],
      ]);
      expect((await loadOwnTours(guideId)).find((x) => x.id === bare)?.blockers).toEqual(['description']);
    });

    it('документ Word, тура из которого нет среди своих: подпись — цена и группа; «Создать черновик» — тур с программой и списками', async () => {
      const { docx } = await import('../helpers/docx');
      const doc = await import('@/lib/guides/tour-edit/doc-flow');
      const bytes = docx([
        '«Мутновский вулкан и водопад Опасный»',
        'Описание маршрута',
        'Подъём к кратеру Мутновского и спуск к каньону Опасный.',
        'Программа дня',
        'Дорога',
        'Выезд в 7:00.',
        'Что взять с собой',
        { text: 'ботинки', list: true },
        { text: 'дождевик', list: true },
      ]);
      const before = (await toursOf(guideId)).length;
      const lacking = await doc.captureGuideTourDoc({ channel: 'max', chatId: NEW_CHAT, partner, fileName: 'm.docx', caption: '', bytes });
      expect(lacking?.text).toMatch(/не нашёл среди ваших/);
      expect(lacking?.text).toMatch(/Не хватает: цена, размер группы/);
      const shown = await doc.captureGuideTourDoc({ channel: 'max', chatId: NEW_CHAT, partner, fileName: 'm.docx', caption: 'цена 21000; группа 6', bytes });
      expect(shown?.text).toContain('Название: <b>Мутновский вулкан и водопад Опасный</b>');
      expect((await toursOf(guideId)).length).toBe(before);
      const made = await press(button(shown!, 'Создать черновик'));
      expect(made.text).toMatch(/^Создан черновик тура «Мутновский вулкан и водопад Опасный»/);
      const t = (await toursOf(guideId)).find((x) => x.title === 'Мутновский вулкан и водопад Опасный');
      expect(t).toMatchObject({
        is_published: false, max_participants: 6, description: 'Подъём к кратеру Мутновского и спуск к каньону Опасный.',
        program: [{ title: 'Дорога', text: 'Выезд в 7:00.' }], what_to_bring: ['ботинки', 'дождевик'],
      });
      expect((await pool.query(`SELECT source FROM tour_create_drafts WHERE tour_id = $1`, [t!.id])).rows).toEqual([{ source: 'doc' }]);
    });

    it('новое действие снимает черновик нового тура: его кнопка больше не создаёт', async () => {
      const first = await flow.captureGuideTourEdit({ channel: 'max', chatId: NEW_CHAT, partner, text: 'новый тур: Тур на Авачу; цена 9000; группа 6; описание: Восхождение.' });
      partner = await findByChat(NEW_CHAT);
      await flow.captureGuideTourEdit({ channel: 'max', chatId: NEW_CHAT, partner, text: 'Горелый: цена 16000' });
      expect((await press(button(first!, 'Создать черновик'))).text).toMatch(/заменило ваше следующее действие/);
      expect((await toursOf(guideId)).some((x) => x.title === 'Тур на Авачу')).toBe(false);
    });
  });

  describe('роль гида, этап 2: отзыв, профиль, команда, расписание, заработок (1360)', () => {
    const G_CHAT = 8_301;
    const G_STRANGER = 8_302;
    let gid = '';
    let otherGuide = '';
    let opA = '';
    let opB = '';
    let touristId = '';
    let reviewId = '';
    let foreignReview = '';
    let role: typeof import('@/lib/guides/chat-role/flow');
    let partner: import('@/lib/kuzmich/operator-chat').PartnerChatContext;
    const rpress = (payload: string, chatId = G_CHAT, channel: 'max' | 'telegram' = 'max') =>
      svc.handleCabinetPress({ channel, chatId, privateChat: true, payload, nowMs: NOW });
    const say = (text: string, chatId = G_CHAT) => role.captureGuideRoleText({ channel: 'max', chatId, partner, text });
    const btn = (s: { rows: Array<Array<{ text: string } & Partial<{ payload: string }>>> } | null, text: string) =>
      s?.rows.flat().find((b) => b.text === text && 'payload' in b)?.payload ?? '';
    const reply = async (id: string) => (await pool.query<{ guide_reply: string | null; guide_reply_at: string | null }>(
      `SELECT guide_reply, guide_reply_at::text FROM guide_reviews WHERE id = $1`, [id],
    )).rows[0]!;

    beforeAll(async () => {
      role = await import('@/lib/guides/chat-role/flow');
      const guideUser = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('role-guide@example.com', 'Гид роли', 'x', 'guide') RETURNING id`,
      )).rows[0]!.id;
      gid = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, user_id, max_chat_id, telegram_chat_id, description)
         VALUES ('Гид без своих туров', 'guide', '{}', $1, $2, $2, 'Старое о себе.') RETURNING id`, [guideUser, G_CHAT],
      )).rows[0]!.id;
      otherGuide = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Другой гид', 'guide', '{}') RETURNING id`,
      )).rows[0]!.id;
      opA = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Оператор А', 'operator', '{}') RETURNING id`,
      )).rows[0]!.id;
      opB = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Оператор Б', 'operator', '{}') RETURNING id`,
      )).rows[0]!.id;
      touristId = (await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ('role-tourist@example.com', 'Анна Петрова', 'x', 'tourist') RETURNING id`,
      )).rows[0]!.id;
      reviewId = (await pool.query<{ id: string }>(
        `INSERT INTO guide_reviews (guide_id, tourist_id, rating, comment, is_public)
         VALUES ($1, $2, 5, 'Отличный гид <b>!</b>', TRUE) RETURNING id::text`, [gid, touristId],
      )).rows[0]!.id;
      foreignReview = (await pool.query<{ id: string }>(
        `INSERT INTO guide_reviews (guide_id, tourist_id, rating, comment) VALUES ($1, $2, 3, 'Чужой отзыв') RETURNING id::text`,
        [otherGuide, touristId],
      )).rows[0]!.id;
      const found = await (await import('@/lib/kuzmich/operator-chat')).findPartnerByChat('max', G_CHAT);
      if (found.outcome !== 'found') throw new Error('карточка гида не найдена по чату');
      partner = found.partner;
    });

    it('миграция 1360 повторяется без вреда; черновик без цели и чужой вид база не примет', async () => {
      await pool.query(readFileSync(join(process.cwd(), 'migrations', '1360_guide_chat_drafts.sql'), 'utf8'));
      await expect(pool.query(
        `INSERT INTO guide_chat_drafts (partner_id, channel, chat_id, kind, live_value, status, expires_at)
         VALUES ($1, 'max', 1, 'reply', 'null', 'pending', NOW())`, [gid],
      )).rejects.toMatchObject({ code: '23514' });
      await expect(pool.query(
        `INSERT INTO guide_chat_drafts (partner_id, channel, chat_id, kind, field, new_value, live_value, status, expires_at)
         VALUES ($1, 'max', 1, 'profile', 'name', '"x"', 'null', 'pending', NOW())`, [gid],
      )).rejects.toMatchObject({ code: '23514' });
      // Показанный ответ без «станет» база не примет; снятое ожидание — примет.
      await expect(pool.query(
        `INSERT INTO guide_chat_drafts (partner_id, channel, chat_id, kind, review_id, live_value, status, expires_at)
         VALUES ($1, 'max', 1, 'reply', $2, 'null', 'pending', NOW())`, [gid, reviewId],
      )).rejects.toMatchObject({ code: '23514' });
      await pool.query(
        `INSERT INTO guide_chat_drafts (partner_id, channel, chat_id, kind, review_id, live_value, status, decided_at, expires_at)
         VALUES ($1, 'max', 1, 'reply', $2, 'null', 'superseded', NOW(), NOW())`, [gid, reviewId],
      );
    });

    it('«Ещё» гида — расписание, заработок, профиль, отзывы', async () => {
      const more = await rpress('cb:m');
      expect(more.rows.flat().map((b) => b.text)).toEqual(expect.arrayContaining(['Расписание', 'Заработок', 'Профиль', 'Отзывы']));
    });

    it('ответ на отзыв: «Ответить» → текст → «было → станет»; без кнопки не пишется; «Опубликовать» — общей функцией сайта, туристу уведомление', async () => {
      const card = await rpress(`cb:o:gv:${reviewId}`);
      expect(card.text).toContain('Автор: Анна П.');
      expect(card.text).not.toContain('Петрова');
      expect(card.text).toContain('&lt;b&gt;!&lt;/b&gt;');
      // В Telegram — без подписи автора.
      const tg = await rpress(`cb:a:v:${reviewId}`, G_CHAT, 'telegram');
      expect(tg.text).not.toContain('Анна');
      const ask = await rpress(btn(card, 'Ответить'));
      expect(ask.text).toMatch(/Пришлите текст ответа/);
      const preview = await say('Спасибо, <приезжайте> ещё!');
      expect(preview?.text).toContain('Спасибо, &lt;приезжайте&gt; ещё!');
      expect((await reply(reviewId)).guide_reply).toBeNull();
      const publish = btn(preview, 'Опубликовать');
      expect(publish).toMatch(/^cb:b:s:/);
      // Чужой чат той же кнопкой не пишет.
      expect((await rpress(publish, G_STRANGER)).text).not.toMatch(/Опубликовано/);
      expect((await reply(reviewId)).guide_reply).toBeNull();
      const done = await rpress(publish);
      expect(done.text).toMatch(/Опубликовано/);
      const r = await reply(reviewId);
      expect(r.guide_reply).toBe('Спасибо, <приезжайте> ещё!');
      expect(r.guide_reply_at).not.toBeNull();
      const notes = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'guide_reply'`, [touristId]);
      expect(notes.rows).toHaveLength(1);
      expect((await rpress(publish)).text).toBe('Это уже записано.');
    });

    it('изменить ответ: правка на сайте после предпросмотра — не пишет и показывает новое «было»; удалить — кнопкой', async () => {
      await rpress(`cb:a:r:${reviewId}`);
      const preview = await say('Новый ответ.');
      await pool.query(`UPDATE guide_reviews SET guide_reply = 'Правка на сайте.' WHERE id = $1`, [reviewId]);
      const stale = await rpress(btn(preview, 'Опубликовать'));
      expect(stale.text).toMatch(/изменили/);
      expect((await reply(reviewId)).guide_reply).toBe('Правка на сайте.');
      expect((await rpress(btn(preview, 'Опубликовать'))).text).toMatch(/Опубликовано/);
      expect((await reply(reviewId)).guide_reply).toBe('Новый ответ.');
      const del = await rpress(`cb:a:d:${reviewId}`);
      expect(del.text).toContain('Новый ответ.');
      expect((await reply(reviewId)).guide_reply).toBe('Новый ответ.');
      expect((await rpress(btn(del, 'Удалить'))).text).toMatch(/Ответ удалён/);
      expect(await reply(reviewId)).toMatchObject({ guide_reply: null, guide_reply_at: null });
    });

    it('чужой отзыв — «не найден», общая запись с карточкой гида его не трогает', async () => {
      expect((await rpress(`cb:a:r:${foreignReview}`)).text).toMatch(/не найден/);
      expect((await rpress(`cb:a:v:${foreignReview}`)).text).toMatch(/не найден/);
      const { writeGuideReviewReply } = await import('@/lib/guides/review-reply');
      const w = await writeGuideReviewReply((t, p) => pool.query(t, p), {
        owner: { partnerId: gid }, reviewId: foreignReview, action: 'post', reply: 'чужое',
      });
      expect(w.outcome).toBe('not_found');
      expect((await reply(foreignReview)).guide_reply).toBeNull();
    });

    it('ожидание ответа: другая кнопка его снимает; «отмена» — тоже; тур- и профиль-фраза ответом не становятся', async () => {
      await rpress(`cb:a:r:${reviewId}`);
      await rpress('cb:i');
      expect(await say('Просто вопрос помощнику')).toBeNull();
      await rpress(`cb:a:r:${reviewId}`);
      expect((await say('отмена'))?.text).toMatch(/не опубликован/);
      await rpress(`cb:a:r:${reviewId}`);
      const profile = await say('опыт: 12');
      expect(profile?.text).toContain('Опыт');
      expect(btn(profile, 'Сохранить')).toMatch(/^cb:b:s:/);
      expect((await reply(reviewId)).guide_reply).toBeNull();
    });

    it('профиль: «о себе: …» — «было → станет», без кнопки не пишется; «Сохранить» — общей функцией сайта', async () => {
      const desc = async () => (await pool.query<{ description: string | null; experience_years: number | null; languages: string[] | null }>(
        `SELECT description, experience_years, languages FROM partners WHERE id = $1`, [gid],
      )).rows[0]!;
      const preview = await say('о себе: Вожу на вулканы с 2010 года.');
      expect(preview?.text).toContain('Старое о себе.');
      expect((await desc()).description).toBe('Старое о себе.');
      expect((await rpress(btn(preview, 'Сохранить'))).text).toMatch(/Сохранено/);
      expect((await desc()).description).toBe('Вожу на вулканы с 2010 года.');
      const langs = await say('языки: русский, английский');
      await rpress(btn(langs, 'Сохранить'));
      expect((await desc()).languages).toEqual(['русский', 'английский']);
      expect((await say('опыт: 99'))?.text).toMatch(/от 0 до 60/);
    });

    it('команда: «Принять» из «Входящих» пишет членство; второе приглашение — «другая команда»; «Выйти» — после «Да»', async () => {
      const invA = (await pool.query<{ id: string }>(
        `INSERT INTO guide_operator_invites (operator_id, guide_partner_id) VALUES ($1, $2) RETURNING id::text`, [opA, gid],
      )).rows[0]!.id;
      const invB = (await pool.query<{ id: string }>(
        `INSERT INTO guide_operator_invites (operator_id, guide_partner_id) VALUES ($1, $2) RETURNING id::text`, [opB, gid],
      )).rows[0]!.id;
      const team = async () => (await pool.query<{ guide_operator_id: string | null }>(
        `SELECT guide_operator_id::text FROM partners WHERE id = $1`, [gid],
      )).rows[0]!.guide_operator_id;
      const card = await rpress(`cb:o:gi:${invA}`);
      expect(card.text).toContain('Оператор А');
      // Чужой чат кнопкой «Принять» членство не пишет.
      await rpress(btn(card, 'Принять'), G_STRANGER);
      expect(await team()).toBeNull();
      expect((await rpress(btn(card, 'Принять'))).text).toMatch(/Вы в команде оператора/);
      expect(await team()).toBe(opA);
      expect((await rpress(`cb:p:a:${invB}`)).text).toMatch(/уже в команде другого оператора/);
      expect(await team()).toBe(opA);
      const ask = await rpress('cb:p:l');
      expect(ask.text).toMatch(/Выйти из команды оператора «Оператор А»/);
      expect(await team()).toBe(opA);
      expect((await rpress(btn(ask, 'Да, выйти'))).text).toMatch(/Вы вышли из команды/);
      expect(await team()).toBeNull();
      expect((await rpress('cb:p:n:' + invB)).text).toMatch(/Приглашение отклонено/);
    });

    it('расписание на 14 дней: запись календаря; заработок за 30 дней: сумма начислений, нет данных — не «0 ₽»', async () => {
      const empty = await rpress('cb:j');
      expect(empty.text).toMatch(/не записано — это не «заработано 0 ₽»/);
      await pool.query(
        `INSERT INTO guide_schedule (guide_id, tour_date, start_time, end_time, title, status)
         VALUES ($1, '2026-11-02', '09:00', '18:00', 'Выход на Авачу', 'scheduled')`, [gid],
      );
      // Дата — от сегодняшнего дня базы: окно заработка — CURRENT_DATE − 30 дней
      // (lib/guides/earnings-read.ts). Зашитая «2026-10-20» выпала из окна 20.11
      // и сделала тест красным без правки кода.
      await pool.query(`INSERT INTO guide_earnings (guide_id, amount, payment_status, payment_date) VALUES ($1, 7000, 'paid', CURRENT_DATE - 5)`, [gid]);
      const sch = await rpress('cb:s');
      expect(sch.text).toContain('09:00–18:00 Выход на Авачу (запланировано)');
      const earn = await rpress('cb:j');
      expect(earn.text.replace(/\u00a0/g, ' ')).toContain('Начислено: 7 000 ₽');
    });

    it('срок аттестата: за 7 дней — строка сводки; чужой срок и отклонённый — нет', async () => {
      const { listGuideCertifications, certReminderLines } = await import('@/lib/guides/cert-reminders');
      await pool.query(
        `INSERT INTO guide_certifications (guide_id, name, issuing_authority, certificate_number, issue_date, expiry_date, is_verified, source)
         VALUES ($1, 'Инструктор-проводник', 'ФСТР', 'N1', '2025-01-10', '2026-11-06', TRUE, 'guide'),
                ($1, 'Отклонённый', 'ФСТР', 'N2', '2025-01-10', '2026-11-06', FALSE, 'guide')`, [gid],
      );
      await pool.query(`UPDATE guide_certifications SET reviewed_at = NOW() WHERE name = 'Отклонённый'`);
      const lines = certReminderLines(await listGuideCertifications(gid), '2026-10-30');
      expect(lines).toEqual(['Аттестат «Инструктор-проводник» истекает через 7 дней, 06.11. Новый — в кабинете на сайте, раздел «Аттестаты».']);
      expect(certReminderLines(await listGuideCertifications(gid), '2026-10-31')).toEqual([]);
    });
  });

  describe('«Регистрация в МЧС»: выезды и выезд на схеме прода (10.11)', () => {
    const ROUTE = '7b1c0a52-0000-4000-8000-00000000c0de';
    /** 20.11.2026 — через 21 день после NOW (30.10). */
    const DAY = '2026-11-20';
    let store: typeof import('@/lib/chat-cabinet/mchs-store');
    let routed = '';
    let bare = '';
    let foreign = '';
    let teamGuide = '';
    let looseGuide = '';

    const tourOf = async (operatorId: string, title: string, routeId: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit, min_participants, max_participants,
                                   duration_hours, difficulty, is_active, is_published, route_id)
       VALUES ($1, $2, $3, 'hiking', 15000, 'per_person', 1, 8, 12, 'medium', TRUE, TRUE, $4) RETURNING id::text`,
      [operatorId, title, `mc-${Math.random().toString(36).slice(2, 10)}`, routeId],
    )).rows[0]!.id;
    const book = (tourId: string, status: string, people: number, name: string, extra: { guide?: string; end?: string } = {}) => pool.query(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, participants, booking_status, payment_status,
                                      tourist_name, tourist_phone, guide_partner_id)
       VALUES ($1::bigint, $2::date, $3::date, $4, $5, 'pending', $6, '+70000000000', $7)`,
      [tourId, DAY, extra.end ?? null, people, status, name, extra.guide ?? null],
    );

    beforeAll(async () => {
      store = await import('@/lib/chat-cabinet/mchs-store');
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, is_visible, mchs_registration_required, mchs_phone)
         VALUES ($1, 'trekking', 'Пробный маршрут к вулкану', TRUE, TRUE, '8 (4152) 00-00-00')`, [ROUTE],
      );
      routed = await tourOf(partnerId, 'Пробное восхождение', ROUTE);
      bare = await tourOf(partnerId, 'Пробный тур без маршрута', null);
      foreign = await tourOf(otherId, 'Чужой пробный тур', ROUTE);
      teamGuide = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, guide_operator_id) VALUES ('Гид команды', 'guide', '{}', $1) RETURNING id`, [partnerId],
      )).rows[0]!.id;
      looseGuide = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Гид вне команды', 'guide', '{}') RETURNING id`,
      )).rows[0]!.id;
      await book(routed, 'confirmed', 2, 'Тест', { guide: teamGuide, end: '2026-11-22' });
      await book(routed, 'pending_payment', 3, 'Тест второй', { guide: looseGuide });
      await book(routed, 'new', 4, 'Неподтверждённый');
      await book(routed, 'cancelled', 5, 'Отменивший');
      await book(bare, 'confirmed', 1, 'Тест третий');
      await book(foreign, 'confirmed', 7, 'Чужой турист');
    });

    it('оператор: выезды своих туров по подтверждённым броням, с фактами маршрута и без имён', async () => {
      const list = await store.loadMchsDepartures(partnerId, '2026-10-30', '2026-12-29');
      expect(list).toEqual([
        { date: DAY, endDate: '2026-11-22', tourId: routed, title: 'Пробное восхождение', people: 5, bookings: 2,
          routeTitle: 'Пробный маршрут к вулкану', required: true, mchsPhone: '8 (4152) 00-00-00' },
        { date: DAY, endDate: DAY, tourId: bare, title: 'Пробный тур без маршрута', people: 1, bookings: 1,
          routeTitle: null, required: null, mchsPhone: null },
      ]);
      // Окно дат режет: выезд 20.11 вне окна не виден.
      expect(await store.loadMchsDepartures(partnerId, '2026-10-30', '2026-11-19')).toEqual([]);
    });

    it('кнопка «Регистрация в МЧС» и выезд — от нажатия до экрана: срок, требование, контактные лица в MAX', async () => {
      const list = await press(pay.mchs());
      expect(list.pd).toBe(false);
      expect(list.text).toContain('<b>20.11</b> · Пробное восхождение — 5 чел.');
      expect(list.text).toContain('Маршрут требует регистрации в МЧС.');
      expect(list.text).toContain('Маршрут к туру не привязан');
      expect(list.text).toContain('выдерживается');
      expect(JSON.stringify(list)).not.toContain('Тест');
      const one = await press(pay.mchsGroup(routed, DAY));
      expect(one.pd).toBe(true);
      expect(one.text).toContain('Даты: 20.11.2026 — 22.11.2026');
      expect(one.text).toContain('Группа: 5 чел., броней — 2');
      expect(one.text).toContain('Тест, тел. +70000000000, 2 чел.');
      expect(one.text).toContain('Телефон МЧС из записи маршрута: 8 (4152) 00-00-00.');
      expect(one.text).not.toMatch(/Неподтверждённый|Отменивший|Чужой/);
    });

    it('без контактов запрос исполняется и не несёт имён; чужой тур и чужая карточка — выезда нет', async () => {
      const plain = await store.loadMchsGroup(partnerId, routed, DAY, false);
      expect(plain).toMatchObject({ people: 5, bookings: 2, contacts: null });
      expect(JSON.stringify(plain)).not.toContain('Тест');
      expect(await store.loadMchsGroup(partnerId, foreign, DAY, true)).toBeNull();
      expect(await store.loadMchsGroup(otherId, routed, DAY, true)).toBeNull();
      expect((await press(pay.mchsGroup(foreign, DAY))).text).toContain('Выезда с подтверждёнными бронями на эту дату нет');
    });

    it('гид команды видит только назначенную ему бронь; гид вне команды — ничего', async () => {
      const mine = await store.loadMchsGroup(teamGuide, routed, DAY, true);
      expect(mine).toMatchObject({ people: 2, bookings: 1, contacts: [{ name: 'Тест', phone: '+70000000000', participants: 2 }] });
      expect((await store.loadMchsDepartures(teamGuide, '2026-10-30', '2026-12-29'))).toMatchObject([{ tourId: routed, people: 2, bookings: 1 }]);
      expect(await store.loadMchsDepartures(looseGuide, '2026-10-30', '2026-12-29')).toEqual([]);
      expect(await store.loadMchsGroup(looseGuide, routed, DAY, true)).toBeNull();
    });

    describe('письмо с данными выезда — тест на ящик Ведара (1415)', () => {
      const letters = async () => (await pool.query<{
        channel: string; sent_to: string; is_test: boolean; outcome: string; error: string | null; people: number; bookings: number;
      }>(
        `SELECT channel, sent_to, is_test, outcome, error, people, bookings FROM mchs_letters
          WHERE partner_id = $1 AND operator_tour_id = $2::bigint ORDER BY created_at`, [partnerId, routed],
      )).rows;

      beforeAll(() => {
        vi.stubEnv('SMTP_USER', 'robot');
        vi.stubEnv('SMTP_PASS', 'x');
      });
      afterAll(() => { vi.unstubAllEnvs(); });

      it('миграция 1415 повторяется без вреда; чужой исход, канал и ноль броней база не примет', async () => {
        await pool.query(readFileSync(join(process.cwd(), 'migrations', '1415_mchs_letters.sql'), 'utf8'));
        const bad = (channel: string, outcome: string, bookings: number) => pool.query(
          `INSERT INTO mchs_letters (partner_id, operator_tour_id, departure_date, channel, sent_to, is_test, outcome, people, bookings)
           VALUES ($1, $2::bigint, $3::date, $4, 'x@vedarai.ru', TRUE, $5, 1, $6)`, [partnerId, routed, DAY, channel, outcome, bookings],
        );
        await expect(bad('max', 'registered', 1)).rejects.toMatchObject({ code: '23514' });
        await expect(bad('sms', 'sent', 1)).rejects.toMatchObject({ code: '23514' });
        await expect(bad('max', 'sent', 0)).rejects.toMatchObject({ code: '23514' });
        expect(await letters()).toEqual([]);
      });

      it('«Да, отправить»: письмо с контактами уходит на ящик Ведара, строка журнала — без имён, экран — без ПД', async () => {
        mail.send.mockClear();
        const s = await press(pay.mchsLetterSend(routed, DAY));
        expect(mail.send).toHaveBeenCalledTimes(1);
        const sent = mail.send.mock.calls[0]![0];
        expect(sent.to).toBe('flo@vedarai.ru');
        expect(sent.subject).toContain('[ТЕСТ] Регистрация туристской группы: Пробное восхождение, 20.11.2026 — 22.11.2026');
        expect(sent.html).toContain('Тест, тел. +70000000000, 2 чел.');
        expect(sent.html).toContain('В МЧС не отправлялось');
        expect(s.pd).toBe(false);
        expect(s.text).toContain('ушло на тестовый ящик Ведара. В МЧС оно не отправлено');
        expect(s.text).not.toMatch(/Тест|\+7/);
        expect(await letters()).toEqual([
          { channel: 'max', sent_to: 'flo@vedarai.ru', is_test: true, outcome: 'sent', error: null, people: 5, bookings: 2 },
        ]);
      });

      it('повтор сразу — второго письма и второй строки нет; под выездом видно, что письмо уже уходило', async () => {
        mail.send.mockClear();
        const again = await press(pay.mchsLetterSend(routed, DAY));
        expect(mail.send).not.toHaveBeenCalled();
        expect(again.text).toContain('уже ушло на тестовый ящик Ведара');
        expect(await letters()).toHaveLength(1);
        const group = await press(pay.mchsGroup(routed, DAY));
        expect(group.text).toContain('Письмо (тест) по этому выезду уже уходило на ящик Ведара');
        // Своё письмо обо всём выезде: счёт назван, приписки о чужой карточке нет.
        expect(group.text).toContain('в нём 5 чел., броней — 2. В МЧС — нет.');
        expect(group.text).not.toContain('с другой карточки');
        expect(again.text).not.toContain('с другой карточки');
        expect(group.rows.flat().some((b) => 'payload' in b && b.payload === pay.mchsLetterAsk(routed, DAY))).toBe(true);
      });

      it('через десять минут письмо можно отправить снова; отказ почты пишется в журнал своим исходом', async () => {
        await pool.query(`UPDATE mchs_letters SET created_at = NOW() - INTERVAL '11 minutes' WHERE partner_id = $1`, [partnerId]);
        mail.send.mockClear();
        mail.send.mockResolvedValueOnce({ success: false, error: '554 rejected' } as never);
        const bad = await press(pay.mchsLetterSend(routed, DAY));
        expect(bad.failed).toBe(true);
        expect(bad.text).toContain('Письмо не ушло: 554 rejected');
        // Отказ не считается отправкой: следующее нажатие шлёт сразу.
        const ok = await press(pay.mchsLetterSend(routed, DAY));
        expect(ok.text).toContain('ушло на тестовый ящик Ведара');
        expect((await letters()).map((l) => l.outcome)).toEqual(['sent', 'failed', 'sent']);
      });

      it('два нажатия одновременно — одно письмо и одна строка: замок выезда (аудит 10.11)', async () => {
        await pool.query(`UPDATE mchs_letters SET created_at = NOW() - INTERVAL '11 minutes' WHERE operator_tour_id = $1::bigint`, [routed]);
        const before = (await letters()).length;
        mail.send.mockClear();
        const [a, b] = await Promise.all([press(pay.mchsLetterSend(routed, DAY)), press(pay.mchsLetterSend(routed, DAY))]);
        expect(mail.send).toHaveBeenCalledTimes(1);
        expect(await letters()).toHaveLength(before + 1);
        expect([a.text, b.text].filter((t) => t.includes('ушло на тестовый ящик Ведара. В МЧС оно не отправлено'))).toHaveLength(1);
        expect([a.text, b.text].some((t) => /как раз отправляется|уже ушло/.test(t))).toBe(true);
        // Замок снят: выезд не заперт до перезапуска.
        const c = await pool.connect();
        try {
          const free = await c.query<{ got: boolean }>(
            `SELECT pg_try_advisory_lock(hashtext('mchs_letter'), hashtext($1::bigint::text || ':' || $2::date::text)) AS got`, [routed, DAY],
          );
          expect(free.rows[0]!.got).toBe(true);
          await c.query(`SELECT pg_advisory_unlock(hashtext('mchs_letter'), hashtext($1::bigint::text || ':' || $2::date::text))`, [routed, DAY]);
        } finally {
          c.release();
        }
      });

      it('другое написание номера тура держит тот же замок (ревью PR 3188)', async () => {
        await pool.query(`UPDATE mchs_letters SET created_at = NOW() - INTERVAL '11 minutes' WHERE operator_tour_id = $1::bigint`, [routed]);
        const c = await pool.connect();
        try {
          const held = await c.query<{ got: boolean }>(
            `SELECT pg_try_advisory_lock(hashtext('mchs_letter'), hashtext($1::bigint::text || ':' || $2::date::text)) AS got`,
            [`000${routed}`, DAY],
          );
          expect(held.rows[0]!.got).toBe(true);
          mail.send.mockClear();
          const s = await press(pay.mchsLetterSend(routed, DAY));
          expect(s.text).toContain('как раз отправляется');
          expect(mail.send).not.toHaveBeenCalled();
        } finally {
          await c.query(`SELECT pg_advisory_unlock(hashtext('mchs_letter'), hashtext($1::bigint::text || ':' || $2::date::text))`, [`000${routed}`, DAY]);
          c.release();
        }
      });

      it('два нажатия разом, одно с нулями впереди номера тура, — письмо одно (ревью PR 3188)', async () => {
        // Проверка выше берёт замок своим же нормализованным запросом и жмёт
        // кнопку с обычным номером — у него сырой и нормализованный ключ
        // совпадают, и на прежнем ключе из текста она тоже зелёная. Здесь оба
        // ключа считает сервис: разойдись они — уйдут два письма.
        const padded = `000${routed}`;
        // Кнопку с таким номером сервер выписывает сам: чтение выезда не подписано.
        const ask = await press(pay.mchsLetterAsk(padded, DAY));
        expect(JSON.stringify(ask.rows)).toContain(`cb:mc:s:${padded}:${DAY.replace(/-/g, '')}`);

        for (let round = 0; round < 3; round += 1) {
          await pool.query(`UPDATE mchs_letters SET created_at = NOW() - INTERVAL '11 minutes' WHERE operator_tour_id = $1::bigint`, [routed]);
          // Соединения — заранее: иначе первое нажатие успевает закончиться,
          // пока второе подключается, и проверка зеленеет и без замка.
          const { pool: appPool } = await import('@/lib/db-pool');
          const warm = await Promise.all(Array.from({ length: 6 }, () => appPool.connect()));
          warm.forEach((c) => c.release());
          const before = (await letters()).length;
          mail.send.mockClear();
          const [a, b] = await Promise.all([
            press(pay.mchsLetterSend(routed, DAY)),
            press(pay.mchsLetterSend(padded, DAY)),
          ]);
          expect(mail.send, `круг ${round}`).toHaveBeenCalledTimes(1);
          expect(await letters(), `круг ${round}`).toHaveLength(before + 1);
          expect([a.text, b.text].some((t) => /как раз отправляется|уже ушло/.test(t)), `круг ${round}`).toBe(true);
        }
      });

      it('чужой тур — письма нет и строки нет', async () => {
        mail.send.mockClear();
        const s = await press(pay.mchsLetterSend(foreign, DAY));
        expect(s.text).toContain('Выезда с подтверждёнными бронями на эту дату нет');
        expect(mail.send).not.toHaveBeenCalled();
        const n = await pool.query(`SELECT 1 FROM mchs_letters WHERE operator_tour_id = $1::bigint`, [foreign]);
        expect(n.rowCount).toBe(0);
      });

      it('письмо гида о его бронях владельцу тура не мешает; письмо владельца покрывает гида (ревью PR 3188)', async () => {
        // Журнал — по выезду, а состав письма — по карточке: гид команды видит
        // только назначенную ему бронь (2 чел.), владелец тура — весь выезд (5 чел.).
        // Раньше письмо гида выдавалось владельцу за «уже отправлено» о пяти.
        const GUIDE_CHAT = 8_501;
        await pool.query(`UPDATE partners SET max_chat_id = $2 WHERE id = $1`, [teamGuide, GUIDE_CHAT]);
        const guidePress = (payload: string) =>
          svc.handleCabinetPress({ channel: 'max', chatId: GUIDE_CHAT, privateChat: true, payload, nowMs: NOW });
        // Чистый журнал: прежние письма владельца покрывали бы его группу, и строка под выездом показала бы их.
        await pool.query(`DELETE FROM mchs_letters WHERE operator_tour_id = $1::bigint`, [routed]);

        mail.send.mockClear();
        const g = await guidePress(pay.mchsLetterSend(routed, DAY));
        expect(g.text).toContain('ушло на тестовый ящик Ведара. В МЧС оно не отправлено');
        expect(mail.send).toHaveBeenCalledTimes(1);
        expect(mail.send.mock.calls[0]![0].html).toContain('Группа: 2 чел., броней — 1');

        // Владелец тура открывает тот же выезд: чужое письмо названо со счётом.
        const view = await press(pay.mchsGroup(routed, DAY));
        expect(view.text).toContain('Группа: 5 чел., броней — 2');
        expect(view.text).toMatch(/уже уходило на ящик Ведара \d\d\.\d\d \d\d:\d\d по Камчатке: в нём 2 чел\., броней — 1, отправлено с другой карточки этого выезда\. Это письмо о части выезда — остальных броней в нём нет\. В МЧС — нет\./);
        // И отправляет своё — обо всех пяти, не дожидаясь десяти минут.
        const o = await press(pay.mchsLetterSend(routed, DAY));
        expect(mail.send).toHaveBeenCalledTimes(2);
        expect(mail.send.mock.calls[1]![0].html).toContain('Группа: 5 чел., броней — 2');
        expect(o.text).toContain('ушло на тестовый ящик Ведара. В МЧС оно не отправлено');

        // Журнал глазами каждой карточки — на настоящей базе: чьё письмо и весь ли в нём выезд.
        const { sentMchsLetters } = await import('@/lib/safety/mchs-letter');
        const forOwner = await sentMchsLetters(routed, DAY, partnerId);
        if (forOwner === 'failed') throw new Error('журнал не прочитался');
        expect(forOwner.senderWhole).toBe(true);
        expect(forOwner.letters.slice(0, 2).map(({ at: _at, ...l }) => l)).toEqual([
          { recent: true, mine: true, whole: true, people: 5, bookings: 2 },
          { recent: true, mine: false, whole: false, people: 2, bookings: 1 },
        ]);
        const forGuide = await sentMchsLetters(`000${routed}`, DAY, teamGuide);
        if (forGuide === 'failed') throw new Error('журнал не прочитался');
        expect(forGuide.senderWhole).toBe(false);
        expect(forGuide.letters.slice(0, 2).map(({ at: _at, ...l }) => l)).toEqual([
          { recent: true, mine: false, whole: true, people: 5, bookings: 2 },
          { recent: true, mine: true, whole: false, people: 2, bookings: 1 },
        ]);

        // Наоборот: свежее письмо владельца тура несёт все брони — повтор гида не уходит,
        // и экран называет именно то письмо, которое его покрыло.
        const g2 = await guidePress(pay.mchsLetterSend(routed, DAY));
        expect(mail.send).toHaveBeenCalledTimes(2);
        expect(g2.text).toMatch(/уже ушло на тестовый ящик Ведара \d\d\.\d\d \d\d:\d\d по Камчатке: в нём 5 чел\., броней — 2, отправлено с другой карточки этого выезда/);
        // Под выездом каждый видит письмо, которое несёт его группу: и владелец, и гид — письмо обо всём выезде.
        const ownerView = await press(pay.mchsGroup(routed, DAY));
        expect(ownerView.text).toMatch(/уже уходило на ящик Ведара \d\d\.\d\d \d\d:\d\d по Камчатке: в нём 5 чел\., броней — 2\. В МЧС — нет\./);
        const guideView = await guidePress(pay.mchsGroup(routed, DAY));
        expect(guideView.text).toContain('Группа: 2 чел., броней — 1');
        expect(guideView.text).toMatch(/уже уходило на ящик Ведара \d\d\.\d\d \d\d:\d\d по Камчатке: в нём 5 чел\., броней — 2, отправлено с другой карточки этого выезда\. В МЧС — нет\./);
        // Владелец сразу повторить своё тоже не может — своё письмо свежее.
        const o2 = await press(pay.mchsLetterSend(routed, DAY));
        expect(mail.send).toHaveBeenCalledTimes(2);
        expect(o2.text).toMatch(/уже ушло на тестовый ящик Ведара \d\d\.\d\d \d\d:\d\d по Камчатке: в нём 5 чел\., броней — 2\. Повторно/);
      });
    });
  });
});
