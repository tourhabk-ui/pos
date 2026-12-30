/**
 * Крон добивки лидов на настоящем PostgreSQL: адресованная заявка другому
 * партнёру не уходит (решение владельца 13.10 «да, только без адресата», #2447).
 *
 * До 13.10 отбор брал все `new` старше 2 часов. Заявка на машину перевозчика
 * (адресат — перевозчик, интересов нет) через 2 часа уходила запасной веткой
 * «любой оператор» с именем и телефоном человека; заявка на тур — оператору
 * с той же активностью, то есть конкуренту. Мок ответил бы на любой SQL,
 * поэтому сцена разыгрывается на схеме baseline прода плюс всех миграций, а
 * крон вызывается целиком — своим обработчиком, с настоящими запросами к
 * partners и operator_tours. Подменена только отправка в мессенджер.
 *
 * Сцена:
 *   оператор A — с каналом MAX и туром «hiking» (тот, кому крон отдаёт);
 *   оператор B — адресат заявки на тур, канала нет;
 *   перевозчик C — адресат заявки на машину;
 *   перевозчик D — адресат заявки на машину, затем удалён: внешний ключ
 *     `ON DELETE SET NULL` обнуляет адресата, и заявка выглядит «без адресата»;
 *   L1 — без адресата, 3 часа, интерес «hiking»   → уходит A;
 *   L2 — машина C, 3 часа, интересов нет          → остаётся у C;
 *   L3 — тур B, 3 часа, интерес «hiking»          → остаётся у B;
 *   L4 — без адресата, 30 минут                   → ещё рано;
 *   L5 — машина удалённого D, 3 часа              → не уходит никому (род
 *     заявки и согласие «перевозчику» — второй замок отбора);
 *   L6 — псевдолид чата виджета (до 15.10): `Widget: mestechko`, телефона
 *     нет, `source_data.type = 'widget'`, без адресата, 3 часа → не заявка:
 *     ни добивке, ни счёту сторожа «лиды >2ч» (аудит 15.10, WID-safety);
 *   прокатчик E — адресат заявки на прокат автомобиля (23.10, схема 1317);
 *   прокатчик F — адресат заявки на прокат, затем удалён (адресат обнулён);
 *   L7 — прокат E, 3 часа                         → остаётся у E;
 *   L8 — прокат удалённого F, 3 часа              → не уходит никому (род
 *     `car_rental` и согласие «прокату автомобилей» — тот же второй замок).
 *
 * Вторая часть (аудит 15.10, W3-pseudo) — остальные читатели `new`, где
 * псевдолид рождает тревогу или работу модели: счёт «лидов без обработки
 * > 6ч» у крона health и команды /health админ-бота, «лидов без ответа >24ч»
 * у рассылки bulk_notify, очередь дайджеста, конвейер leads-process, пакет
 * process-batch и квалификация LeadAgency. К сцене добавляются настоящие
 * заявки R1–R4 и псевдолиды P1–P2 старше 6 и 24 часов, и каждый читатель
 * вызывается целиком — своим кодом, на этих строках. Подменены только
 * модель, конвейер ИИ и отправка в Telegram: судится отбор, а не они.
 *
 * Своя база `leads_followup_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { PD_CONSENT_CARRIER_VERSION, PD_CONSENT_OPERATORS_VERSION, PD_CONSENT_RENTAL_VERSION, PD_CONSENT_VERSION } from '@/lib/legal/pd-consent';
import { createTestDatabase } from '../helpers/pg-schema';

/**
 * Короткий номер заявки — первые восемь знаков случайного UUID, и в нём
 * бывают «914» и «123» (прогон CI 25.12: номер 45da914d соседней заявки).
 * Сцены ищут отрезки телефона, поэтому номера заявок из текста убираются.
 */
function withoutLeadIds(text: string): string {
  return text.replace(/\b[0-9a-f]{8}\b/g, '');
}

vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'test' })),
}));

// Сообщение компании о заявке без адресата (11.12) — без имени и телефона, в
// любой её чат (`sendPartnerNotice`). По умолчанию «чат не принял»: так вела
// себя настоящая отправка без токенов, и прочие сцены файла (сторож лидов)
// видят прежний исход. Сцены очереди включают доставку сами (`deliverNotices`).
vi.mock('@/lib/partners/notice', () => ({
  sendPartnerNotice: vi.fn(async () => null),
}));

// Тихие часы очереди (22:00–08:00 по Камчатке) судит юнит на подменённых часах
// (tests/unit/leads-followup-p1.test.ts). Здесь прогон не должен зависеть от
// времени суток, а подменять дату нельзя: отбор сравнивает `last_followup` и
// возраст заявки с NOW() базы.
const quietHours = vi.hoisted(() => ({ now: false }));
vi.mock('@/lib/crm/reminders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/crm/reminders')>();
  return { ...actual, isQuietHour: () => quietHours.now };
});

// Аренда окна — настоящая (таблица cron_leases). Выключатель нужен одной сцене:
// два прогона разом. В жизни оба проходят аренду на стыке получасовых окон
// (12:29:58 и 12:30:01) либо когда аренда не ответила (`unknown` пускает к
// работе) — здесь второй случай: подменять часы нельзя, отбор сверяется с NOW() базы.
const leaseGate = vi.hoisted(() => ({ unknown: false }));
vi.mock('@/lib/agents/cron-lease', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agents/cron-lease')>();
  return {
    ...actual,
    claimCronWindow: (...args: Parameters<typeof actual.claimCronWindow>) =>
      (leaseGate.unknown ? Promise.resolve('unknown' as const) : actual.claimCronWindow(...args)),
  };
});

// Вход администратора — настоящий (`requireAdmin`). Выключатель нужен одной
// сцене: дверь живости кронов читает журнал прогонов, и судится её запрос на
// настоящей базе, а не вход. Остальные сцены файла идут через настоящую проверку.
const adminGate = vi.hoisted(() => ({ open: false }));
vi.mock('@/lib/auth/middleware', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/middleware')>();
  return {
    ...actual,
    requireAdmin: (...args: Parameters<typeof actual.requireAdmin>) =>
      (adminGate.open ? Promise.resolve({ id: 'admin' }) : actual.requireAdmin(...args)),
  };
});

// Модель не зовётся: читателям нужен ответ, судится то, ЧТО им отобрано.
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/providers')>();
  return {
    ...actual,
    callAIWithModel: vi.fn(async () => ({ text: '{"analysis":[],"recommendation":""}', model_used: 'test' })),
    callAIWithModelDirect: vi.fn(async () => 'Оценка дня: тест'),
    callDeepSeek: vi.fn(async () => 'ок'),
    callQwen: vi.fn(async () => 'ок'),
    callXai: vi.fn(async () => 'ок'),
    callOpenrouter: vi.fn(async () => 'ок'),
  };
});

// Конвейер ИИ подменён: крон leads-process судится по тому, кого он ВЗЯЛ.
vi.mock('@/lib/services/operators/lead-processor.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/services/operators/lead-processor.service')>();
  return { ...actual, leadProcessor: { process: vi.fn(async () => ({})) } };
});

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[leads-followup.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'leads_followup_test';
const CRON_SECRET = 'leads-followup-test-secret';
const A_MAX_CHAT = '7000001';

/** Сообщение компании, как его получил `sendPartnerNotice`: кому, что и о какой заявке. */
interface SentNotice { maxChatId: string | null; body: string; leadId: string }

/** Включить доставку сообщений компаниям и вернуть чистый мок. */
async function deliverNotices(answer: 'max' | 'telegram' | null = 'max') {
  const { sendPartnerNotice } = await import('@/lib/partners/notice');
  const mock = vi.mocked(sendPartnerNotice);
  mock.mockReset();
  mock.mockResolvedValue(answer);
  return mock;
}

/** Все сообщения компаниям этого прогона; заявка — по ссылке «Открыть заявку». */
async function sentNotices(): Promise<SentNotice[]> {
  const { sendPartnerNotice } = await import('@/lib/partners/notice');
  return vi.mocked(sendPartnerNotice).mock.calls.map(([to, body, link]) => ({
    maxChatId: to.maxChatId, body, leadId: link.url.split('/').at(-1) ?? '',
  }));
}

/** Отметка очереди в том виде, в каком она её пишет: `new Date().toISOString()`. */
const ISO_MARK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Момент базы в виде отметки очереди — тем же выражением, что в lib/leads/followup-scope. */
const markSql = (moment: string): string => `to_char((${moment}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

withPg('крон добивки лидов на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  const ids = { l1: '', l2: '', l3: '', l4: '', l5: '', l6: '', l7: '', l8: '', l9: '' };

  /**
   * «Прошло время»: отметки очереди в заявке («когда предлагали», «когда взяли
   * в работу») сдвигаются назад на срок, как будто он прошёл между прогонами.
   * Подменять часы нельзя: отбор и взятие в работу сравнивают отметки с NOW()
   * базы. Отметку не своего вида сдвиг не трогает.
   */
  const ageQueueMarks = (leadId: string, interval: string) => pool.query(
    `UPDATE leads
        SET source_data = source_data || COALESCE((
              SELECT jsonb_object_agg(k, ${markSql(`(source_data->>k)::timestamptz - $2::interval`)})
                FROM unnest(ARRAY['last_followup', 'followup_started_at']) AS k
               WHERE source_data->>k ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
            ), '{}'::jsonb)
      WHERE id = $1`,
    [leadId, interval],
  );

  // С П1 (11.12) добивка берёт аренду окна на 30 минут: тесты зовут крон по несколько раз
  // подряд, и каждый вызов — «новое окно». Сама аренда проверена в cron-lease.test.ts.
  beforeEach(async () => {
    if (pool) await pool.query(`DELETE FROM cron_leases WHERE agent_id IN ('leads-followup', 'lead-followups')`);
  });

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    // Крон читает пул приложения — ему нужен тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    process.env.CRON_SECRET = CRON_SECRET;

    const partner = async (name: string, category: string, slug: string, maxChat: string | null) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
         VALUES ($1, $2, '{"phone":"+70000000000"}', TRUE, TRUE, $3, $4::bigint) RETURNING id`,
        [name, category, slug, maxChat],
      );
      return r.rows[0].id;
    };
    const a = await partner('Оператор А', 'operator', 'op-a', A_MAX_CHAT);
    const b = await partner('Оператор Б', 'operator', 'op-b', null);
    const c = await partner('Перевозчик В', 'transfer', 'carrier-c', null);
    const d = await partner('Перевозчик Г', 'transfer', 'carrier-d', null);
    const e = await partner('Прокат Д', 'cars', 'rental-e', null);
    const f = await partner('Прокат Е', 'cars', 'rental-f', null);
    for (const operatorId of [a, b]) {
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Вулкан Горелый', 15000, 10, TRUE, TRUE, 'hiking', 'easy', 8)`,
        [operatorId],
      );
    }

    const lead = async (name: string, operatorId: string | null, age: string, sourceData: object, consent: string | null = null) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version)
         VALUES ($1, '+79990001122', 'тест', 'new', $2, $3::jsonb, NOW() - $4::interval, $5) RETURNING id::text AS id`,
        [name, operatorId, JSON.stringify(sourceData), age, consent],
      );
      return r.rows[0].id;
    };
    // Согласие — «туроператорам — партнёрам Ведара», как его пишет форма без
    // адресата (§23): без записанного согласия очередь компаниям заявку не предлагает.
    ids.l1 = await lead('Без адресата', null, '3 hours', { interests: ['hiking'] }, PD_CONSENT_OPERATORS_VERSION);
    ids.l2 = await lead('Заказчик машины', c, '3 hours', { kind: 'charter' }, PD_CONSENT_CARRIER_VERSION);
    ids.l3 = await lead('Заявка на тур Б', b, '3 hours', { interests: ['hiking'] });
    ids.l4 = await lead('Свежая без адресата', null, '30 minutes', {});
    ids.l5 = await lead('Машина удалённого', d, '3 hours', { kind: 'charter' }, PD_CONSENT_CARRIER_VERSION);
    await pool.query(`DELETE FROM partners WHERE id = $1`, [d]);
    ids.l7 = await lead('Арендатор машины', e, '3 hours', { kind: 'car_rental' }, PD_CONSENT_RENTAL_VERSION);
    ids.l8 = await lead('Прокат удалённого', f, '3 hours', { kind: 'car_rental' }, PD_CONSENT_RENTAL_VERSION);
    await pool.query(`DELETE FROM partners WHERE id = $1`, [f]);
    // Часть поездки, которую ведёт менеджер (create_trip_request: машина без
    // перевозчика, жильё на подбор), — без адресата и с согласием версии
    // «туроператору», как её пишет executeCreateLead. До разбора 06.11 крон
    // отдавал её имя и телефон первому туроператору.
    ids.l9 = await lead('Поездка менеджеру', null, '3 hours',
      { source: 'mcp', kind: 'trip_manager', trip_id: 'TRIP-abc123', trip_parts: ['transfer', 'stay'] }, '2026-10-08');
    // Так его писал чат виджета до 15.10: createLead без телефона и согласия.
    const pseudo = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, source_channel, created_at)
       VALUES ('Widget: mestechko', '', 'Какие туры на вертолёте?', 'new', NULL,
               '{"type":"widget","partner_id":"mestechko","partner_name":"Местечко Камчатка"}'::jsonb,
               'widget', NOW() - INTERVAL '3 hours') RETURNING id::text AS id`,
    );
    ids.l6 = pseudo.rows[0].id;
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('отбор берёт только лид без адресата и старше 2 часов', async () => {
    // Предпосылка второго замка: у заявки удалённого перевозчика адресата больше нет.
    const orphan = await pool.query<{ operator_id: string | null }>(
      `SELECT operator_id::text AS operator_id FROM leads WHERE id = ANY($1::uuid[])`, [[ids.l5, ids.l8]],
    );
    expect(orphan.rows.map((r) => r.operator_id)).toEqual([null, null]);

    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    const { rows } = await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS]);
    expect(rows.map((r) => r.id)).toEqual([ids.l1]);
  });

  it('крон отдаёт оператору только лид без адресата; заявки на машину и на чужой тур не трогает', async () => {
    const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
    const send = vi.mocked(sendPdAlert);
    send.mockClear();
    await deliverNotices();

    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/leads-followup', {
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    }));
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; leads_found: number; processed: number };
    expect(body.ok).toBe(true);
    expect(body.leads_found).toBe(1);
    expect(body.processed).toBe(1);

    // Ровно одно сообщение — оператору A, о лиде без адресата. Имени и
    // телефона человека в нём нет (11.12): их открывает взятие заявки в кабинете.
    const notices = await sentNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]!.maxChatId).toBe(A_MAX_CHAT);
    expect(notices[0]!.leadId).toBe(ids.l1);
    expect(notices[0]!.body).toContain('Интересы:');
    expect(notices[0]!.body).not.toMatch(/Без адресата|\+7999|0001122/);
    // Менеджеру в этом прогоне не ушло ничего: заявку есть кому предложить.
    expect(send).not.toHaveBeenCalled();

    const state = await pool.query<{ id: string; status: string; notified: unknown; last_followup: string | null }>(
      `SELECT id::text AS id, status, source_data->'notified_operators' AS notified,
              source_data->>'last_followup' AS last_followup
         FROM leads WHERE id = ANY($1::uuid[]) ORDER BY name`,
      [[ids.l1, ids.l2, ids.l3, ids.l5, ids.l6, ids.l7, ids.l8, ids.l9]],
    );
    const byId = new Map(state.rows.map((r) => [r.id, r]));
    expect(byId.get(ids.l1)?.notified).toEqual(['op-a']);
    for (const addressed of [ids.l2, ids.l3, ids.l5, ids.l6, ids.l7, ids.l8, ids.l9]) {
      expect(byId.get(addressed)?.status).toBe('new');
      expect(byId.get(addressed)?.notified).toBeNull();
      expect(byId.get(addressed)?.last_followup).toBeNull();
    }
  });

  it('предикат псевдолида узкий: NULL в полях и настоящие заявки виджета не задевает', async () => {
    // Отбор выполняется настоящим PostgreSQL на литеральных строках: NULL в
    // source_data, phone или name под NOT дал бы NULL — строка выпала бы из
    // отбора добивки и счёта сторожа молча.
    const { WIDGET_CHAT_PSEUDO_LEAD_SQL } = await import('@/lib/leads/widget-chat-pseudo');
    const { rows } = await pool.query<{ label: string; excluded: boolean }>(
      `SELECT label, ${WIDGET_CHAT_PSEUDO_LEAD_SQL} AS excluded
         FROM (VALUES
           ('псевдолид чата',          '{"type":"widget"}'::jsonb,           ''::text,           'Widget: mestechko'::text),
           ('псевдолид, телефон NULL', '{"type":"widget"}'::jsonb,           NULL,               'Widget: fishingkam'),
           ('все поля NULL',           NULL::jsonb,                          NULL,               NULL),
           ('форма виджета',           '{"source":"partner_widget"}'::jsonb, '+79990001122',     'Анна'),
           ('тип widget с телефоном',  '{"type":"widget"}'::jsonb,           '+79990001122',     'Widget: mestechko'),
           ('тип widget, своё имя',    '{"type":"widget"}'::jsonb,           '',                 'Анна')
         ) AS leads(label, source_data, phone, name)`,
    );
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.excluded]));
    expect(byLabel).toEqual({
      'псевдолид чата': true,
      'псевдолид, телефон NULL': true,
      'все поля NULL': false,
      'форма виджета': false,
      'тип widget с телефоном': false,
      'тип widget, своё имя': false,
    });
  });

  it('сторож «лиды >2ч» не считает псевдолид чата виджета', async () => {
    const { UNATTENDED_LEAD_STATUSES } = await import('@/lib/types/statuses');
    const all = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM leads
        WHERE status = ANY($1::text[]) AND created_at < NOW() - INTERVAL '2 hours'`,
      [[...UNATTENDED_LEAD_STATUSES]],
    );
    // Предпосылка: псевдолид в сцене есть и сам по себе попал бы в счёт.
    const pseudo = await pool.query<{ status: string }>(`SELECT status FROM leads WHERE id = $1`, [ids.l6]);
    expect(UNATTENDED_LEAD_STATUSES).toContain(pseudo.rows[0]?.status);

    const { runWatchdog } = await import('@/lib/agents/watchdog');
    const result = await runWatchdog();
    const alert = result.alerts.find((a) => a.type === 'unprocessed_lead');
    expect(alert?.count).toBe(all.rows[0].n - 1);
    // Проверка выполнилась, а не упала: «не смог» здесь — не «хорошо».
    expect(result.checks.failed.map((f) => f.check)).not.toContain('checkUnprocessedLeads');
  }, 120_000);

  it('сторож «лиды >2ч»: ответ партнёра клиенту в переписке по заявке — реакция (1350)', async () => {
    const { runWatchdog } = await import('@/lib/agents/watchdog');
    const lead = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, created_at)
       VALUES ('Клиент переписки', '+79990004455', 'вахтовка на перевал', 'new', NOW() - INTERVAL '3 hours') RETURNING id::text AS id`,
    );
    const count = async () => (await runWatchdog()).alerts.find((a) => a.type === 'unprocessed_lead')?.count ?? 0;
    const before = await count();
    await pool.query(
      `INSERT INTO request_messages (lead_id, author, door, body) VALUES ($1::uuid, 'owner', 'max', 'Подача в 7:00')`,
      [lead.rows[0].id],
    );
    expect(await count()).toBe(before - 1);
    // Сообщение клиента — не реакция партнёра.
    await pool.query(`DELETE FROM request_messages WHERE lead_id = $1::uuid`, [lead.rows[0].id]);
    await pool.query(
      `INSERT INTO request_messages (lead_id, author, door, body) VALUES ($1::uuid, 'guest', 'page', 'Есть новости?')`,
      [lead.rows[0].id],
    );
    expect(await count()).toBe(before);
    await pool.query(`DELETE FROM leads WHERE id = $1::uuid`, [lead.rows[0].id]);
  }, 120_000);

  // Аудит 15.10, W3-pseudo. Строки добавляются ПОСЛЕ тестов выше: отбор
  // добивки там сверяется с точным набором, а здесь нужны лиды старше 6 и
  // 24 часов. Ожидаемое число считается по известным id псевдолидов, а не
  // тем же предикатом: иначе сторож сверял бы правило само с собой.
  it('сторож «брони без ответа дольше суток» называет операторов и число броней у каждого (#3960)', async () => {
    const tours = await pool.query<{ id: string; slug: string }>(
      `SELECT ot.id::text AS id, p.slug FROM operator_tours ot JOIN partners p ON p.id = ot.operator_id
        WHERE p.slug IN ('op-a', 'op-b')`,
    );
    const tourOf = (slug: string) => tours.rows.find((r) => r.slug === slug)!.id;
    const made: string[] = [];
    const booking = async (tour: string, status: string, age: string) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, created_at)
         VALUES ($1::bigint, CURRENT_DATE + 10, 2, $2, NOW() - $3::interval) RETURNING id::text AS id`,
        [tour, status, age],
      );
      made.push(r.rows[0]!.id);
    };
    try {
      await booking(tourOf('op-a'), 'new', '30 hours');
      await booking(tourOf('op-a'), 'new', '26 hours');
      await booking(tourOf('op-a'), 'new', '5 hours'); // срок не прошёл
      await booking(tourOf('op-a'), 'confirmed', '30 hours'); // ответ есть
      await booking(tourOf('op-b'), 'new', '50 hours');

      const { runWatchdog } = await import('@/lib/agents/watchdog');
      const result = await runWatchdog();
      expect(result.checks.failed.map((f) => f.check)).not.toContain('checkUnconfirmedBookings');
      const alert = result.alerts.find((a) => a.type === 'unconfirmed_booking');
      expect(alert?.count).toBe(3);
      expect(alert?.details).toBe('3 брони без ответа оператора дольше 24 часов: «Оператор А» — 2, «Оператор Б» — 1. Старейшая — 50 ч назад.');
    } finally {
      await pool.query(`DELETE FROM operator_bookings WHERE id = ANY($1::bigint[])`, [made]);
    }
  }, 120_000);

  describe('прочие читатели new: псевдолид не тревога и не работа модели', () => {
    const real: string[] = [];
    const pseudo: string[] = [];
    const realComments: string[] = [];
    const pseudoComments: string[] = ['Какие туры на вертолёте?'];

    /** Сколько лидов под условием — всего и без псевдолидов (по id). */
    const countWithAndWithout = async (where: string) => {
      const { rows } = await pool.query<{ total: number; honest: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE NOT (id = ANY($1::uuid[])))::int AS honest
           FROM leads WHERE ${where}`,
        [pseudo],
      );
      return rows[0];
    };

    beforeAll(async () => {
      pseudo.push(ids.l6);
      const insertReal = async (label: string, age: string) => {
        const comment = `Настоящая заявка ${label}: группа 4 человека, август`;
        const r = await pool.query<{ id: string }>(
          `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
           VALUES ($1, '+79990003344', $2, 'new', NULL, '{"source":"route_page"}'::jsonb, NOW() - $3::interval)
           RETURNING id::text AS id`,
          [`Турист ${label}`, comment, age],
        );
        real.push(r.rows[0].id);
        realComments.push(comment);
      };
      const insertPseudo = async (label: string, age: string) => {
        const comment = `Вопрос из чата ${label}: есть ли рыбалка?`;
        const r = await pool.query<{ id: string }>(
          `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, source_channel, created_at)
           VALUES ('Widget: fishingkam', '', $1, 'new', NULL,
                   '{"type":"widget","partner_id":"fishingkam"}'::jsonb, 'widget', NOW() - $2::interval)
           RETURNING id::text AS id`,
          [comment, age],
        );
        pseudo.push(r.rows[0].id);
        pseudoComments.push(comment);
      };
      await insertReal('R1', '25 hours');
      await insertPseudo('P1', '25 hours');
      await insertReal('R2', '25 hours');
      await insertReal('R3', '7 hours');
      await insertPseudo('P2', '7 hours');
      await insertReal('R4', '7 hours');
    });

    /** Заявка, которую конвейер разобрал (`ai_qualified`), а человек ей не ответил: 7 часов. */
    const qualifiedUnanswered = async (): Promise<string> => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Турист разобранный', '+79990003344', 'разобрана конвейером, ответа человека нет', 'ai_qualified', NULL,
               '{"source":"route_page"}'::jsonb, NOW() - INTERVAL '7 hours')
       RETURNING id::text AS id`,
    )).rows[0]!.id;

    it('крон health: «лидов без обработки > 6ч» — заявки без ответа человека, и разобранные конвейером тоже; без псевдолидов', async () => {
      // Конвейер переводит заявку в `ai_qualified` за секунды: счёт по одному
      // `new` не видел почти ни одной заявки без ответа (П1, 11.12).
      const qualified = await qualifiedUnanswered();
      try {
        const onlyNew = await countWithAndWithout(`status = 'new' AND created_at < NOW() - INTERVAL '6 hours'`);
        const n = await countWithAndWithout(
          `status IN ('new','ai_processing','ai_qualified') AND created_at < NOW() - INTERVAL '6 hours'`,
        );
        // Предпосылки: псевдолиды в окне есть, а настоящих больше порога (3),
        // так что тревога обязана прозвучать — и назвать именно их число.
        expect(n.total - n.honest).toBe(2);
        expect(onlyNew.honest).toBeGreaterThan(3);
        expect(n.honest).toBe(onlyNew.honest + 1);

        const { checkDB } = await import('@/app/api/cron/health/route');
        const issues = await checkDB();
        const leadIssues = issues.filter((i) => i.text.includes('лидов без обработки'));
        expect(leadIssues.map((i) => i.text)).toEqual([
          `${n.honest} лидов без обработки > 6ч (leads-followup?)`,
        ]);
      } finally {
        await pool.query(`DELETE FROM leads WHERE id = $1`, [qualified]);
      }
    });

    it('команда /health админ-бота считает только статус new: разобранную заявку без ответа она не видит', async () => {
      // Бот лежит в защищённой зоне «Вход через мессенджеры» и с П1 не менялся:
      // крон health на тех же строках называет на одну заявку больше. Сцена
      // записывает расхождение как есть, а не обещает «считает так же».
      const qualified = await qualifiedUnanswered();
      const n = await countWithAndWithout(`status = 'new' AND created_at < NOW() - INTERVAL '6 hours'`);
      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (body.text) sent.push(body.text);
        return new Response('{"ok":true}', { status: 200 });
      });
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevOwner = process.env.TELEGRAM_OWNER_ID;
      const prevCron = process.env.CRON_SECRET;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_OWNER_ID = '1';
      // GET админ-бота — только с CRON_SECRET (25.10: анонимный GET публиковал в каналы).
      process.env.CRON_SECRET = 'cron-secret-for-pg-test';
      try {
        const { NextRequest } = await import('next/server');
        const { GET } = await import('@/app/api/telegram/admin/route');
        const res = await GET(new NextRequest('http://localhost/api/telegram/admin?command=health', {
          headers: { 'x-forwarded-for': '10.0.0.7', authorization: 'Bearer cron-secret-for-pg-test' },
        }));
        expect(res.status).toBe(200);
      } finally {
        fetchSpy.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevOwner === undefined) delete process.env.TELEGRAM_OWNER_ID; else process.env.TELEGRAM_OWNER_ID = prevOwner;
        if (prevCron === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prevCron;
      }
      try {
        const report = sent.find((t) => t.includes('БД:'));
        expect(report).toBeDefined();
        expect(report).toContain(`${n.honest} лидов без обработки > 6ч`);
        expect(report).not.toContain('Не смог проверить лиды');
        const { checkDB } = await import('@/app/api/cron/health/route');
        const cron = (await checkDB()).filter((i) => i.text.includes('лидов без обработки')).map((i) => i.text);
        expect(cron).toEqual([`${n.honest + 1} лидов без обработки > 6ч (leads-followup?)`]);
      } finally {
        await pool.query(`DELETE FROM leads WHERE id = $1`, [qualified]);
      }
    });

    it('рассылка bulk_notify: «лидов без ответа >24ч» — только настоящие заявки', async () => {
      const n = await countWithAndWithout(
        `status IN ('new','contacted') AND created_at < NOW() - INTERVAL '24 hours'`,
      );
      expect(n.total - n.honest).toBe(1);
      expect(n.honest).toBeGreaterThan(0);

      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (body.text) sent.push(body.text);
        return new Response('{"ok":true}', { status: 200 });
      });
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevChat = process.env.TELEGRAM_CHAT_ID;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_CHAT_ID = '1';
      try {
        const { executeInitiativeEffect } = await import('@/lib/agents/execution/initiative-executor');
        await executeInitiativeEffect({
          approval_id: '00000000-0000-4000-8000-000000000001',
          executor_agent_id: 'admin',
          action_type: 'bulk_notify',
          description: 'сторож W3-pseudo',
          context: {},
          due_date: new Date().toISOString(),
        });
      } finally {
        fetchSpy.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevChat;
      }
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain(`Лидов без ответа (&gt;24ч): <b>${n.honest}</b>`);
    });

    it('дайджест: очередь «Новые (не обработаны)» и список для модели — без псевдолидов', async () => {
      // «Не обработаны» — без ответа человека (UNATTENDED_LEAD_STATUSES, П1 11.12), не только `new`.
      const n = await countWithAndWithout(`status IN ('new','ai_processing','ai_qualified')`);
      expect(n.total - n.honest).toBe(pseudo.length);

      const { callAIWithModelDirect } = await import('@/lib/ai/providers');
      const ai = vi.mocked(callAIWithModelDirect);
      ai.mockClear();

      // Telegram подменён: дайджест, который он не принял, — не «отправлен» (502, П1 11.12).
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"ok":true}', { status: 200 }));
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevChat = process.env.TELEGRAM_CHAT_ID;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_CHAT_ID = '1';
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/digest/route');
      let res: Response;
      try {
        res = await GET(new NextRequest('http://localhost/api/cron/digest?force=1', {
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        }));
      } finally {
        fetchSpy.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevChat;
      }
      expect(res.status).toBe(200);
      const body = await res.json() as { ok: boolean; leadsNew: number };
      expect(body.leadsNew).toBe(n.honest);

      expect(ai).toHaveBeenCalledTimes(1);
      const prompt = ai.mock.calls[0][0].map((m) => m.content).join('\n');
      expect(prompt).toContain(`Новые (не обработаны): ${n.honest}`);
      for (const id of pseudo) expect(prompt).not.toContain(id.slice(0, 8));
    });

    it('дайджест: комментарий с телефоном, именем, почтой и знаком «<» уходит без контактов и текстом, а не разметкой', async () => {
      // Заявку разобрал конвейер (`ai_qualified`): до П1 дайджест показывал один
      // `new`, и такой комментарий в него не попадал. Названия маршрута нет —
      // «что просят» берётся из комментария, свободного ввода публичной формы.
      const comment = 'Бюджет <50000 & дети, <b>срочно</b>. Звоните +7 914 123-45-67, Иван Петров, ivan@example.com';
      const { rows: [fresh] } = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
         VALUES ('Иван Петров', '+79141234567', $1, 'ai_qualified', NULL, '{"source":"website"}'::jsonb, NOW())
         RETURNING id::text AS id`,
        [comment],
      );
      const { callAIWithModelDirect } = await import('@/lib/ai/providers');
      const ai = vi.mocked(callAIWithModelDirect);
      ai.mockClear();
      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (body.text) sent.push(body.text);
        return new Response('{"ok":true}', { status: 200 });
      });
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevChat = process.env.TELEGRAM_CHAT_ID;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_CHAT_ID = '1';
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/digest/route');
      let res: Response;
      try {
        res = await GET(new NextRequest('http://localhost/api/cron/digest?force=1', {
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        }));
      } finally {
        fetchSpy.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevChat;
        await pool.query(`DELETE FROM leads WHERE id = $1`, [fresh!.id]);
      }
      expect(res.status).toBe(200);

      const short = fresh!.id.slice(0, 8);
      const telegram = sent.join('\n');
      const line = telegram.split('\n').find((l) => l.includes(`<code>${short}</code>`));
      // Строка заявки: контакты закрыты маской, разметка человека — текстом.
      expect(line).toContain('<i>Бюджет &lt;50000 &amp; дети, &lt;b&gt;срочно&lt;/b&gt;. Звоните [телефон], [имя], [email]</i>');
      expect(line).not.toContain('<b>срочно');

      expect(ai).toHaveBeenCalledTimes(1);
      const prompt = ai.mock.calls[0][0].map((m) => m.content).join('\n');
      const promptLine = prompt.split('\n').find((l) => l.includes(`заявка ${short}`));
      expect(promptLine).toContain('[телефон], [имя], [email]');
      for (const [where, text] of [['Telegram', telegram], ['промпт', prompt]] as const) {
        for (const pd of ['914', '123-45-67', '79141234567', 'ivan@example.com', 'Иван Петров']) {
          expect(withoutLeadIds(text), `${where}: ${pd}`).not.toContain(pd);
        }
      }
      for (const text of [line, promptLine]) expect(text).not.toMatch(/Иван|Петров/);
    });

    it('дайджест: длинный комментарий, разрезанный чтением базы посреди телефона, — обрубка нет ни в Telegram, ни в промпте', async () => {
      // База отдаёт LEFT(comment, n). Строка ровно в предел чтения читалась
      // целой, и половина телефона на границе проходила маску (ревью 11.12).
      // Ссылка впереди маскируется в «[ссылка]», и строка укладывается в показ.
      const { DIGEST_TEXT_READ_MAX } = await import('@/lib/leads/daily-digest');
      const url = `https://example.com/${'a'.repeat(DIGEST_TEXT_READ_MAX - 10 - 'https://example.com/'.length)}`;
      const { rows: [fresh] } = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
         VALUES ('Иван Петров', '+79141234567', $1, 'ai_qualified', NULL, '{"source":"website"}'::jsonb, NOW())
         RETURNING id::text AS id`,
        [`${url} +7 914 123-45-67 и ещё про вулкан`],
      );
      const { callAIWithModelDirect } = await import('@/lib/ai/providers');
      const ai = vi.mocked(callAIWithModelDirect);
      ai.mockClear();
      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (body.text) sent.push(body.text);
        return new Response('{"ok":true}', { status: 200 });
      });
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevChat = process.env.TELEGRAM_CHAT_ID;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_CHAT_ID = '1';
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/digest/route');
      try {
        const res = await GET(new NextRequest('http://localhost/api/cron/digest?force=1', {
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        }));
        expect(res.status).toBe(200);
      } finally {
        fetchSpy.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevChat;
        await pool.query(`DELETE FROM leads WHERE id = $1`, [fresh!.id]);
      }
      const short = fresh!.id.slice(0, 8);
      const line = sent.join('\n').split('\n').find((l) => l.includes(`<code>${short}</code>`));
      const promptLine = ai.mock.calls[0]![0].map((m) => m.content).join('\n').split('\n').find((l) => l.includes(`заявка ${short}`));
      for (const [where, text] of [['Telegram', line], ['промпт', promptLine]] as const) {
        expect(text, where).toContain('[ссылка]');
        expect(withoutLeadIds(text ?? ''), where).not.toMatch(/\+7|914|123/);
      }
    });

    it('конвейер leads-process берёт настоящие заявки и не берёт псевдолиды', async () => {
      const { leadProcessor } = await import('@/lib/services/operators/lead-processor.service');
      const processed = vi.mocked(leadProcessor.process);
      processed.mockClear();

      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/leads-process/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/leads-process', {
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }));
      expect(res.status).toBe(200);
      const taken = processed.mock.calls.map((c) => c[0]);
      // Положительный контроль: самые старые настоящие заявки взяты — отбор
      // работает, а не молча вернул ноль.
      expect(taken).toEqual(expect.arrayContaining(real));
      for (const id of pseudo) expect(taken).not.toContain(id);
    });

    it('пакет /api/admin/leads/process-batch не отдаёт псевдолиды модели', async () => {
      const { NextRequest } = await import('next/server');
      const { POST } = await import('@/app/api/admin/leads/process-batch/route');
      const res = await POST(new NextRequest('http://localhost/api/admin/leads/process-batch', {
        method: 'POST',
        headers: { 'x-cron-secret': CRON_SECRET, 'content-type': 'application/json' },
        // dryRun: отбор тот же, что у боевого прогона, модель не зовётся.
        body: JSON.stringify({ limit: 50, status: 'new', dryRun: true }),
      }));
      expect(res.status).toBe(200);
      const body = await res.json() as { results: Array<{ leadId: string }> };
      const taken = body.results.map((r) => String(r.leadId));
      expect(taken).toEqual(expect.arrayContaining(real));
      for (const id of pseudo) expect(taken).not.toContain(id);
    });

    it('квалификация LeadAgency: в промпт идут только настоящие заявки', async () => {
      const n = await countWithAndWithout(`status = 'new'`);
      const { callAIWithModel } = await import('@/lib/ai/providers');
      const ai = vi.mocked(callAIWithModel);
      ai.mockClear();

      const { LeadAgency } = await import('@/lib/agents/agencies/lead-agency');
      const result = await new LeadAgency().qualifyLeads({ limit: 100 });
      expect(result).toMatchObject({ analyzed: n.honest });

      expect(ai).toHaveBeenCalledTimes(1);
      const prompt = ai.mock.calls[0][0].map((m) => m.content).join('\n');
      for (const c of realComments) expect(prompt).toContain(c);
      for (const c of pseudoComments) expect(prompt).not.toContain(c);
    });
  });
  it('адресат молчит сутки рабочего времени — заявка уходит другой компании, адресат в журнале и в списке уведомлённых (правило 2 владельца 11.12)', async () => {
    const partnerOf = async (name: string, slug: string, maxChat: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
       VALUES ($1, 'operator', '{"phone":"+79001112244"}', TRUE, TRUE, $2, $3::bigint) RETURNING id`, [name, slug, maxChat],
    )).rows[0]!.id;
    const opA = await partnerOf('Тишина А', 'silent-op-a', '7000091');
    const opB = await partnerOf('Тишина Б', 'silent-op-b', null);
    for (const op of [opA, opB]) {
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Тур тишины', 15000, 10, TRUE, TRUE, 'silent_probe', 'easy', 8)`, [op],
      );
    }
    // Заявка на тур Б с согласием «туроператору» (create_booking_request).
    const ins = async (name: string, age: string, opts: { status?: string; consent?: string | null; sd?: object; operatorId?: string | null } = {}) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version)
       VALUES ($1, '+79990005566', 'тест', $2, $3, $4::jsonb, NOW() - $5::interval, $6) RETURNING id::text AS id`,
      [name, opts.status ?? 'new', opts.operatorId === undefined ? opB : opts.operatorId,
        JSON.stringify({ source: 'mcp', interests: ['silent_probe'], ...(opts.operatorId === null ? {} : { addressed_at_creation: true }), ...opts.sd }), age,
        opts.consent === undefined ? PD_CONSENT_VERSION : opts.consent],
    )).rows[0].id;
    // Трое календарных суток — 36 рабочих часов при любом часе создания.
    const silent = await ins('Тишина трое суток', '3 days');
    const qualified = await ins('Тишина разобрана ИИ', '3 days', { status: 'ai_qualified' });
    const fresh = await ins('Тишина три часа', '3 hours');
    const button = await ins('Ответил кнопкой', '3 days');
    const wrote = await ins('Ответил в переписке', '3 days');
    const contacted = await ins('Связались', '3 days', { status: 'contacted' });
    const noConsent = await ins('Без согласия', '3 days', { consent: null });
    const tooOld = await ins('Старше потолка', '20 days');
    // Ничейная трёхсуточная, взятая Б в кабинете («Взять заявку»): взятие — действие,
    // счёт от создания её у только что взявшей компании не отнимает (ревью Bugbot #4338).
    const claimed = await ins('Взята в кабинете', '3 days', { operatorId: null });
    const { changeLeadStatus } = await import('@/lib/leads/owner-lead-status');
    const took = await changeLeadStatus({
      leadId: claimed, actor: { kind: 'partner_user', userId: null },
      scope: { kind: 'owner', partnerId: opB, claimUnowned: true }, via: 'site',
    });
    expect(took).toMatchObject({ kind: 'ok' });
    // Заявка до этого правила (дверь создания ещё не ставила отметку адресата) —
    // взятая в кабинете раньше или адресованная, не различить: остаётся у адресата.
    const queued = await ins('До правила', '3 days', { sd: { addressed_at_creation: undefined } });
    await pool.query(
      `INSERT INTO partner_incoming_answers (partner_id, subject_kind, subject_id, answer, decline_reason, subject_date)
       VALUES ($1, 'lead', $2, 'no_seats', NULL, NULL)`, [opB, button],
    );
    await pool.query(`INSERT INTO request_messages (lead_id, author, door, body) VALUES ($1::uuid, 'owner', 'max', 'Перезвоню')`, [wrote]);
    // Сообщение человека — не ответ адресата.
    await pool.query(`INSERT INTO request_messages (lead_id, author, door, body) VALUES ($1::uuid, 'guest', 'page', 'Есть новости?')`, [silent]);

    const claimedMark = await pool.query<{ operator_id: string | null; at: string | null }>(
      `SELECT operator_id::text AS operator_id, source_data->>'claimed_at' AS at FROM leads WHERE id = $1`, [claimed],
    );
    expect(claimedMark.rows[0]!.operator_id).toBe(opB);
    expect(claimedMark.rows[0]!.at).toMatch(ISO_MARK);

    const mine = [silent, qualified, fresh, button, wrote, contacted, noConsent, tooOld, claimed, queued];
    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    const { rows } = await pool.query<{ id: string; addressee_slug: string | null; addressee_silent: boolean }>(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS]);
    const picked = rows.filter((r) => mine.includes(r.id));
    expect(picked.map((r) => r.id).sort()).toEqual([silent, qualified].sort());
    expect(picked.every((r) => r.addressee_slug === 'silent-op-b' && r.addressee_silent === true)).toBe(true);

    await deliverNotices();
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const run = () => GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect((await run()).status).toBe(200);
    const about = async (leadId: string) => (await sentNotices()).filter((n) => n.leadId === leadId);
    expect((await about(silent)).map((n) => n.maxChatId)).toEqual(['7000091']);
    expect((await about(qualified)).map((n) => n.maxChatId)).toEqual(['7000091']);
    for (const untouched of [fresh, button, wrote, contacted, noConsent, tooOld, claimed, queued]) expect(await about(untouched)).toEqual([]);

    // Заявка стала ничейной, статус прежний; молчавший адресат — в «уведомлённых» и в метке передачи.
    const st = await pool.query<{ status: string; operator_id: string | null; notified: string[]; from: string | null; reason: string | null; at: string | null }>(
      `SELECT status, operator_id::text AS operator_id, source_data->'notified_operators' AS notified,
              source_data->>'handed_off_from' AS from, source_data->>'handed_off_reason' AS reason,
              source_data->>'handed_off_at' AS at FROM leads WHERE id = $1`, [silent],
    );
    expect(st.rows[0]).toMatchObject({ status: 'new', operator_id: null, notified: ['silent-op-b', 'silent-op-a'], from: 'silent-op-b', reason: 'no_reply_24h' });
    expect(st.rows[0]!.at).toMatch(ISO_MARK);
    // История: запись в журнале заявки — у кого была и почему ушла.
    const log = await pool.query<{ actor: string; details: Record<string, unknown> }>(
      `SELECT actor, details FROM lead_activity_log WHERE lead_id = $1::uuid AND action = 'handed_off_no_reply'`, [silent],
    );
    expect(log.rows).toEqual([{ actor: 'system', details: { from_operator_id: opB, from: 'silent-op-b', reason: 'no_reply_24h', working_hours: 24 } }]);
    // Ответившие и свежая — у адресата, журнала передачи у них нет.
    const kept = await pool.query<{ id: string; operator_id: string | null }>(
      `SELECT id::text AS id, operator_id::text AS operator_id FROM leads WHERE id = ANY($1::uuid[])`,
      [[fresh, button, wrote, contacted, noConsent, tooOld, claimed, queued]],
    );
    expect(kept.rows.every((r) => r.operator_id === opB)).toBe(true);
    expect((await pool.query(`SELECT 1 FROM lead_activity_log WHERE lead_id = ANY($1::uuid[]) AND action = 'handed_off_no_reply'`,
      [[fresh, button, wrote, contacted, noConsent, tooOld, claimed, queued]])).rowCount).toBe(0);
    // Молчавший адресат — в списке уведомлённых, но счёт предложений его не включает.
    const { queueStateOf } = await import('@/lib/leads/followup-state');
    const sd = (await pool.query<{ sd: unknown }>(`SELECT source_data AS sd FROM leads WHERE id = $1`, [silent])).rows[0]!.sd;
    expect(queueStateOf({ ...(sd as object), followup_count: undefined }).offered).toBe(1);

    // Второй прогон сразу следом: той же компании второй раз не уходит, адресату — тоже.
    await deliverNotices();
    expect((await run()).status).toBe(200);
    expect(await about(silent)).toEqual([]);

    await pool.query(`DELETE FROM request_messages WHERE lead_id = ANY($1::uuid[])`, [mine]);
    await pool.query(`DELETE FROM partner_incoming_answers WHERE subject_id = ANY($1)`, [mine]);
    await pool.query(`DELETE FROM lead_activity_log WHERE lead_id = ANY($1::uuid[])`, [mine]);
    await pool.query(`DELETE FROM leads WHERE id = ANY($1::uuid[])`, [mine]);
  });

  it('рабочее время по Камчатке: тихие часы 21:00–09:00 не считаются, сутки — 24 рабочих часа', async () => {
    const { kamchatkaWorkingTimeSql } = await import('@/lib/leads/followup-scope');
    const hours = async (from: string, to: string) => Number((await pool.query<{ h: string }>(
      `SELECT (EXTRACT(EPOCH FROM ${kamchatkaWorkingTimeSql('$1::timestamptz', '$2::timestamptz')}) / 3600)::text AS h`, [from, to],
    )).rows[0]!.h);
    // Пришла в 20:00 — к 20:00 завтра у адресата 1 + 11 = 12 рабочих часов, не 24.
    expect(await hours('2026-12-14 20:00+12', '2026-12-15 20:00+12')).toBe(12);
    // Двое суток с 20:00: 1 + 12 + 11 = 24 — ровно срок.
    expect(await hours('2026-12-14 20:00+12', '2026-12-16 20:00+12')).toBe(24);
    expect(await hours('2026-12-14 08:00+12', '2026-12-14 22:00+12')).toBe(12);
    expect(await hours('2026-12-14 22:00+12', '2026-12-15 08:59+12')).toBe(0);
    expect(await hours('2026-12-14 10:30+12', '2026-12-14 11:00+12')).toBe(0.5);
    // Граница суток в UTC не мешает: 23:30 UTC — 11:30 по Камчатке.
    expect(await hours('2026-12-13 23:30Z', '2026-12-14 00:30Z')).toBe(1);
    expect(await hours('2026-12-15 10:00+12', '2026-12-14 10:00+12')).toBe(0);
  });

  it('заявка на большую группу после отказа адресата — другим операторам того же вида, не ему (слово владельца 08.11)', async () => {
    // Свои операторы и свой вид туров: крон берёт первого подходящего, и чужие
    // фикстуры файла не должны решать, кому уйдёт заявка.
    const partnerOf = async (name: string, slug: string, maxChat: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
       VALUES ($1, 'operator', '{"phone":"+79001112233"}', TRUE, TRUE, $2, $3::bigint) RETURNING id`, [name, slug, maxChat],
    )).rows[0]!.id;
    const opA = await partnerOf('Группы А', 'group-op-a', '7000077');
    const opB = await partnerOf('Группы Б', 'group-op-b', '7000078');
    for (const op of [opA, opB]) {
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Тур для группы', 15000, 4, TRUE, TRUE, 'big_group_probe', 'easy', 8)`, [op],
      );
    }
    // Согласие — «туроператору», как его пишет заявка на тур (create_booking_request).
    const ins = async (name: string, status: string, sd: object) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version)
       VALUES ($1, '+79990003344', 'тест', $2, $3, $4::jsonb, NOW() - INTERVAL '3 hours', $5) RETURNING id::text AS id`,
      [name, status, opB, JSON.stringify(sd), PD_CONSENT_VERSION],
    )).rows[0].id;
    const group = { source: 'mcp', tool: 'create_booking_request', group_over_seats: true, interests: ['big_group_probe'], participants: 24, date: '2099-07-15' };
    const declined = await ins('Группа 24 отказ', 'lost', group);
    const silent = await ins('Группа 24 тишина', 'new', group);
    const plainDeclined = await ins('Обычная с отказом', 'lost', { source: 'mcp', interests: ['big_group_probe'] });
    const otherAnswered = await ins('Группа 24 ответил не адресат', 'lost', group);
    // 1422: «Нет мест» на прежнюю дату — человек сам выбрал другую, о новой
    // адресат ещё не ответил; отказ по погоде — группу не передают.
    // «Нет мест» на текущую дату (decline_reason NULL) — передаётся, как и отказ.
    const noSeats = await ins('Группа 24 нет мест', 'new', group);
    const movedOn = await ins('Группа 24 перенесла дату', 'new', { ...group, date: '2099-07-20' });
    const weather = await ins('Группа 24 погода', 'lost', group);
    // Ревью 2б: конвейер разбора за полчаса переводит заявку в ai_qualified, а
    // человеку после «Нет мест» обещано «увидят другие операторы» — добивка её
    // берёт. Посреди разбора (ai_processing) — нет: конвейер затёр бы сброс адресата.
    const qualified = await ins('Группа 24 разобрана ИИ', 'ai_qualified', group);
    const processing = await ins('Группа 24 разбор идёт', 'ai_processing', group);
    // Дата ответа — та, что в заявке на момент ответа (как пишет recordChatAnswer).
    const answer = (partner: string, leadId: string, ans: string, reason: string | null = ans === 'decline' ? 'group' : null, date: string | null = '2099-07-15') => pool.query(
      `INSERT INTO partner_incoming_answers (partner_id, subject_kind, subject_id, answer, decline_reason, subject_date)
       VALUES ($1, 'lead', $2, $3, $4, $5)`, [partner, leadId, ans, reason, date],
    );
    await answer(opB, declined, 'decline');
    await answer(opB, plainDeclined, 'no_seats', null, null);
    await answer(opA, otherAnswered, 'no_seats');
    await answer(opB, noSeats, 'no_seats');
    await answer(opB, movedOn, 'no_seats');
    await answer(opB, weather, 'decline', 'weather');
    await answer(opB, qualified, 'no_seats');
    await answer(opB, processing, 'no_seats');

    const mine = [declined, silent, plainDeclined, otherAnswered, noSeats, movedOn, weather, qualified, processing];
    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    const { rows } = await pool.query<{ id: string; addressee_slug: string | null }>(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS]);
    const picked = rows.filter((r) => mine.includes(r.id));
    expect(picked.map((r) => r.id).sort()).toEqual([declined, noSeats, qualified].sort());
    expect(picked.every((r) => r.addressee_slug === 'group-op-b')).toBe(true);

    // Крон отдаёт её оператору A — не отказавшемуся B; чей тур и чей отказ — не называет.
    await deliverNotices();
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res.status).toBe(200);
    const notices = await sentNotices();
    const about = (leadId: string) => notices.filter((n) => n.leadId === leadId);
    expect(about(declined).map((n) => n.maxChatId)).toEqual(['7000077']);
    expect(about(noSeats).map((n) => n.maxChatId)).toEqual(['7000077']);
    expect(about(qualified).map((n) => n.maxChatId)).toEqual(['7000077']);
    expect(about(processing)).toEqual([]);
    expect(about(declined)[0]!.body).toContain('24 чел., 15.07.2099 — исполнитель выбранного тура не смог взять всю группу');
    // Имени и телефона человека компания не получает и здесь.
    expect(about(declined)[0]!.body).not.toMatch(/Группа 24 отказ|\+7999|0003344/);
    for (const untouched of [silent, plainDeclined, movedOn, weather]) expect(about(untouched)).toEqual([]);
    // Заявка стала ничейной: кабинет оператора A её откроет, отказавшийся B — в списке уведомлённых.
    const st = await pool.query<{ status: string; operator_id: string | null; notified: string[]; declined_by: string | null }>(
      `SELECT status, operator_id::text AS operator_id, source_data->'notified_operators' AS notified,
              source_data->>'declined_by' AS declined_by FROM leads WHERE id = $1`, [declined],
    );
    expect(st.rows[0]).toEqual({ status: 'new', operator_id: null, notified: ['group-op-b', 'group-op-a'], declined_by: 'group-op-b' });
    // Молчащий адресат заявку держит: она по-прежнему его.
    const kept = await pool.query<{ operator_id: string | null }>(`SELECT operator_id::text AS operator_id FROM leads WHERE id = $1`, [silent]);
    expect(kept.rows[0]!.operator_id).toBe(opB);

    await pool.query(`DELETE FROM partner_incoming_answers WHERE subject_id = ANY($1)`, [mine]);
    await pool.query(`DELETE FROM leads WHERE id = ANY($1::uuid[])`, [mine]);
  });

  it('следующий оператор — победитель жребия дня компании, а не первая строка базы (слово владельца 12.11)', async () => {
    // До 12.11 оба запроса кандидатов кончались LIMIT 1 без ORDER BY: лид
    // получал тот, чью строку база вернула первой. Свои операторы и свой вид
    // туров, как в сцене выше: чужие фикстуры файла исход не решают.
    const { pickNextOperator } = await import('@/lib/leads/next-operator');
    const { offerOrderDay } = await import('@/lib/tours/offer-order');
    const made: Array<{ id: string; slug: string; chat: string }> = [];
    for (let i = 0; i < 6; i++) {
      const slug = `lot-op-${i + 1}`;
      const chat = String(7100001 + i);
      // Сначала скрытые: кандидатами они станут ниже, в выбранном порядке.
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
         VALUES ($1, 'operator', '{"phone":"+79001112244"}', TRUE, FALSE, $2, $3::bigint) RETURNING id::text AS id`,
        [`Жребий ${i + 1}`, slug, chat],
      );
      made.push({ id: rows[0]!.id, slug, chat });
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Тур жребия', 15000, 4, TRUE, TRUE, 'lot_probe', 'easy', 8)`, [rows[0]!.id],
      );
    }
    const dayBefore = offerOrderDay();
    const winner = pickNextOperator(made, dayBefore)!;
    // Победителя открываем ПОСЛЕДНИМ: его строка ложится в таблицу после
    // остальных, и «первая строка базы» им не окажется. Сам исход от этого
    // порядка не зависит — на нём краснеет только прежний код.
    for (const op of [...made.filter((o) => o.id !== winner.id), winner]) {
      await pool.query(`UPDATE partners SET is_public = TRUE WHERE id = $1`, [op.id]);
    }
    const lead = (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version)
       VALUES ('Лид жребия', '+79990005566', 'тест', 'new', NULL, $1::jsonb, NOW() - INTERVAL '3 hours', $2) RETURNING id::text AS id`,
      [JSON.stringify({ source: 'mcp', interests: ['lot_probe'] }), PD_CONSENT_OPERATORS_VERSION],
    )).rows[0]!.id;

    const send = await deliverNotices();
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res.status).toBe(200);

    // Прогон мог перейти полночь по Камчатке: победитель — по дню до или после.
    const winners = new Set([winner.chat, pickNextOperator(made, offerOrderDay())!.chat]);
    const sent = (await sentNotices()).filter((n) => n.leadId === lead);
    expect(sent).toHaveLength(1);
    expect(winners.has(String(sent[0]!.maxChatId))).toBe(true);
    const st = await pool.query<{ notified: string[] }>(`SELECT source_data->'notified_operators' AS notified FROM leads WHERE id = $1`, [lead]);
    expect(st.rows[0]!.notified).toHaveLength(1);
    expect(made.find((o) => o.slug === st.rows[0]!.notified[0])?.chat).toBe(String(sent[0]!.maxChatId));

    // Второй шаг добивки — через два часа: уже получивший лид в жребии не
    // участвует, следующий — победитель среди остальных.
    await ageQueueMarks(lead, '3 hours');
    send.mockClear();
    const rest = made.filter((o) => o.slug !== st.rows[0]!.notified[0]);
    await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'leads-followup'`);
    const res2 = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res2.status).toBe(200);
    const second = (await sentNotices()).filter((n) => n.leadId === lead);
    expect(second).toHaveLength(1);
    const seconds = new Set([pickNextOperator(rest, dayBefore)!.chat, pickNextOperator(rest, offerOrderDay())!.chat]);
    expect(seconds.has(String(second[0]!.maxChatId))).toBe(true);
    expect(String(second[0]!.maxChatId)).not.toBe(String(sent[0]!.maxChatId));

    await pool.query(`DELETE FROM leads WHERE id = $1`, [lead]);
    await pool.query(`UPDATE partners SET is_public = FALSE WHERE slug LIKE 'lot-op-%'`);
  });

  it('миграция 1411: «Кутха» в Авачинской зоне планера — объект встаёт в подбор ночёвок', async () => {
    const { rows } = await pool.query<{ planner_zone: string | null }>(
      `SELECT planner_zone FROM accommodations WHERE LOWER(name) = 'кутха'`,
    );
    if (rows.length === 0) return; // база без «Кутхи» (1179) — проверять нечего, и это не «зелёный»
    expect(rows.map((r) => r.planner_zone)).toEqual(['avachinsky']);
  });

  it('миграция 1410: у туров гида andrey-zaporozhets группа не ограничена, слова «не больше четырёх» сняты, бухта Русская — своим числом', async () => {
    const { rows } = await pool.query<{ slug: string; unlimited: boolean; max: number; old_words: boolean }>(
      `SELECT t.slug, t.group_size_unlimited AS unlimited, t.max_participants AS max,
              (position('не больше четыр' IN coalesce(t.description, '') || coalesce(t.price_note, '')) > 0
               OR position('до 4 человек' IN coalesce(t.short_description, '') || coalesce(t.price_note, '')) > 0) AS old_words
         FROM operator_tours t JOIN partners p ON p.id = t.operator_id
        WHERE p.slug = 'andrey-zaporozhets' AND t.deleted_at IS NULL`,
    );
    if (rows.length === 0) return; // база без туров гида (1338) — проверять нечего, и это не «зелёный»
    expect(rows.every((r) => r.unlimited), JSON.stringify(rows.filter((r) => !r.unlimited))).toBe(true);
    expect(rows.filter((r) => r.old_words)).toEqual([]);
    expect(rows.find((r) => r.slug === 'zaporozhets-bukhta-russkaya')?.max).toBe(10);
    expect(rows.filter((r) => r.slug !== 'zaporozhets-bukhta-russkaya').every((r) => r.max === 12)).toBe(true);
  });

  // ── П1 «Ни одна заявка не лежит молча» (разбор лидов 11.12) ──────────────
  // Что держит блок — поведением, а не чтением исходника:
  //  - добивка берёт лид без ответа человека во ВСЕХ статусах UNATTENDED_LEAD_STATUSES
  //    (new, ai_qualified, зависший ai_processing) и не берёт contacted/lost/cancelled,
  //    живой разбор конвейера и заявки старше потолка возраста (14 дней);
  //  - ?dryRun=1 отдаёт кандидатов и ничего не меняет: ни сообщений, ни записей в leads,
  //    ни аренды окна, ни отметки прогона;
  //  - эскалация к менеджеру оставляет статус как был и кладёт метку;
  //  - lead_followups по закрытым и обработанным заявкам не уходят, а закрываются skipped;
  //  - прогон добивки оставляет отметку в agent_run_history, второй вызов в окне — «окно занято».
  // Блок стоит ПОСЛЕДНИМ в файле: он чистит таблицу leads для себя.
  describe('П1: ни одна заявка не лежит молча', () => {
    // Один оператор с MAX и туром: следующий для добивки (свои — чтобы не зависеть от прочих тестов файла).
    beforeAll(async () => {
      const op = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
         VALUES ('Оператор П1', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, 'op-p1', 7100001::bigint) RETURNING id`,
      );
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Вулкан П1', 15000, 10, TRUE, TRUE, 'hiking', 'easy', 8)`,
        [op.rows[0].id],
      );
    });

    beforeEach(async () => {
      // Чистая доска: каждый тест сам заводит своих лидов; аренда и журнал — с нуля.
      // Отметка прогона предыдущего теста пишется «выстрелил и забыл» — даём ей долететь, чтобы она не легла в чужой тест.
      await new Promise((r) => setTimeout(r, 150));
      await pool.query(`DELETE FROM lead_followups`);
      await pool.query(`DELETE FROM leads`);
      await pool.query(`DELETE FROM cron_leases`);
      await pool.query(`DELETE FROM agent_run_history WHERE agent_id IN ('leads-followup', 'digest')`);
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      vi.mocked(sendPdAlert).mockClear();
      await deliverNotices();
      quietHours.now = false;
      leaseGate.unknown = false;
    });

    /**
     * Лид с заданным статусом и возрастом; `updatedAgo` — когда его в последний
     * раз трогали; `consent: null` — согласие на передачу не записано.
     */
    const lead = async (
      name: string, status: string, age: string,
      opts: {
        updatedAgo?: string; sourceData?: object | null; operatorId?: string | null; consent?: string | null; isSelf?: boolean;
      } = {},
    ): Promise<string> => {
      // `sourceData: null` — заявка с главной: форма ничего не прислала, и в базе лежит NULL.
      const sourceData = opts.sourceData === null ? null : JSON.stringify(opts.sourceData ?? { interests: ['hiking'] });
      const r = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, updated_at, pd_consent_version, is_self)
         VALUES ($1, '+79990003344', 'тест', $2, $5, $3::jsonb, NOW() - $4::interval, NOW() - $6::interval, $7, $8) RETURNING id::text AS id`,
        [name, status, sourceData, age, opts.operatorId ?? null, opts.updatedAgo ?? age,
          opts.consent === undefined ? '2026-09-01' : opts.consent, opts.isSelf ?? false],
      );
      return r.rows[0].id;
    };

    /** Заявка, как она лежит в базе: статус, адресат, данные формы вместе с состоянием очереди. */
    const stored = async (leadId: string) => (await pool.query<{
      status: string; operator_id: string | null; sd: Record<string, unknown> | null; updated_at: string;
    }>(
      `SELECT status, operator_id::text AS operator_id, source_data AS sd, updated_at::text AS updated_at FROM leads WHERE id = $1`,
      [leadId],
    )).rows[0]!;

    /**
     * Компании, которым очередь может написать: оператор на витрине с чатом.
     * `key` — ключ компании в списках очереди (slug, а у карточки без него — id).
     */
    const reachable = async (): Promise<Array<{ key: string; chat: string }>> => (await pool.query<{ key: string; chat: string }>(
      `SELECT COALESCE(slug, id::text) AS key, max_chat_id::text AS chat FROM partners
        WHERE category = 'operator' AND is_public = TRUE AND max_chat_id IS NOT NULL ORDER BY 1`,
    )).rows;

    /** Ключи всех операторов файла: заявка с ними в списке «уже предложена всем». */
    const everyone = async (): Promise<string[]> => (await pool.query<{ key: string }>(
      `SELECT COALESCE(slug, id::text) AS key FROM partners WHERE category = 'operator'`,
    )).rows.map((r) => r.key);

    /** Кому ушли сообщения прогона — ключами компаний, по подписи отправки «оператору <ключ> о заявке <id>». */
    const triedCompanies = async (leadId?: string): Promise<string[]> => {
      const { sendPartnerNotice } = await import('@/lib/partners/notice');
      return vi.mocked(sendPartnerNotice).mock.calls
        .map((call) => /оператору (\S+) о заявке (\S+)/.exec(String(call[3])))
        .filter((m): m is RegExpExecArray => m !== null && (leadId === undefined || m[2] === leadId))
        .map((m) => m[1]!);
    };

    /** Сообщения менеджеру этого прогона: текст для MAX и заглушка для Telegram. */
    const managerAlerts = async (): Promise<Array<{ text: string; stub: string }>> => {
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      return vi.mocked(sendPdAlert).mock.calls.map((c) => c[0] as { text: string; stub: string });
    };

    /** Следующий плановый прогон: новое окно аренды, отметки очереди старше на срок. */
    const nextRun = async (leadIds: string[], passed: string) => {
      for (const id of leadIds) await ageQueueMarks(id, passed);
      await pool.query(`DELETE FROM cron_leases`);
    };

    /** Строка прогона в журнале: отметка пишется «выстрелил и забыл», поэтому ждём её. */
    const cronRun = async (): Promise<Array<{ status: string; items_processed: number; metadata: Record<string, unknown> | null }>> => {
      const read = () => pool.query<{ status: string; items_processed: number; metadata: Record<string, unknown> | null }>(
        `SELECT status, items_processed, metadata FROM agent_run_history WHERE agent_id = 'leads-followup'`,
      );
      let run = await read();
      for (let i = 0; i < 40 && run.rowCount === 0; i++) {
        await new Promise((r) => setTimeout(r, 50));
        run = await read();
      }
      return run.rows;
    };

    const callFollowup = async (query = '') => {
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/leads-followup/route');
      const res = await GET(new NextRequest(`http://localhost/api/cron/leads-followup${query}`, {
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }));
      return { res, body: await res.json() as Record<string, unknown> };
    };

    const snapshot = async () => (await pool.query(
      `SELECT id::text AS id, status, source_data, updated_at::text AS updated_at FROM leads ORDER BY id`,
    )).rows;

    it('отбор: new и ai_qualified берёт, contacted/lost/cancelled, живой разбор и лид старше 14 дней — нет', async () => {
      const a = await lead('A new', 'new', '3 hours');
      const b = await lead('B ai_qualified', 'ai_qualified', '3 hours');
      const stuck = await lead('C ai_processing завис', 'ai_processing', '3 hours');
      const live = await lead('D ai_processing идёт разбор', 'ai_processing', '3 hours', { updatedAgo: '1 minute' });
      const contacted = await lead('E contacted', 'contacted', '3 hours');
      const lost = await lead('F lost', 'lost', '3 hours');
      const cancelled = await lead('G cancelled', 'cancelled', '3 hours');
      const ancient = await lead('H new 20 дней', 'new', '20 days');
      const ancientQualified = await lead('I ai_qualified 20 дней', 'ai_qualified', '20 days');
      const fresh = await lead('J new 30 минут', 'new', '30 minutes');

      const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      const { rows } = await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams());
      const got = new Set(rows.map((r) => r.id));
      expect(got).toEqual(new Set([a, b, stuck]));
      for (const skipped of [live, contacted, lost, cancelled, ancient, ancientQualified, fresh]) {
        expect(got.has(skipped), `${skipped} не должен попадать в добивку`).toBe(false);
      }

      // Потолок настраивается: с 30 днями старые заявки возвращаются.
      const wide = await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams(30));
      expect(new Set(wide.rows.map((r) => r.id))).toEqual(new Set([a, b, stuck, ancient, ancientQualified]));
    });

    it('dryRun=1: кандидаты названы, но сообщений нет, записей в leads нет, аренды и отметки прогона нет', async () => {
      const a = await lead('A new', 'new', '3 hours');
      const b = await lead('B ai_qualified', 'ai_qualified', '3 hours');
      await lead('E contacted', 'contacted', '3 hours');
      await lead('H старая', 'new', '20 days');

      const before = await snapshot();
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');

      for (const q of ['?dryRun=1', '?dry_run=1']) {
        const { res, body } = await callFollowup(q);
        expect(res.status).toBe(200);
        expect(body.dryRun).toBe(true);
        expect(body.candidates).toBe(2);
        expect(new Set(body.lead_ids as string[])).toEqual(new Set([a, b]));
        expect(body.max_age_days).toBe(14);
        expect(body.without_consent).toBe(0);
        expect(body.quiet_hours_now).toBe(false);
        // Имя и телефон в ответ не идут.
        expect(JSON.stringify(body)).not.toMatch(/\+7999|A new|B ai_qualified/);
      }

      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
      expect(await sentNotices()).toEqual([]);
      expect(await snapshot()).toEqual(before);
      expect((await pool.query(`SELECT 1 FROM cron_leases WHERE agent_id = 'leads-followup'`)).rowCount).toBe(0);
      expect((await pool.query(`SELECT 1 FROM agent_run_history WHERE agent_id = 'leads-followup'`)).rowCount).toBe(0);
    });

    it('боевой прогон: new и ai_qualified уходят следующему оператору, статус остаётся как был, отметка прогона записана', async () => {
      const a = await lead('A new', 'new', '3 hours');
      const b = await lead('B ai_qualified', 'ai_qualified', '3 hours');
      const contacted = await lead('E contacted', 'contacted', '3 hours');
      const ancient = await lead('H старая', 'new', '20 days');

      const { res, body } = await callFollowup();
      expect(res.status).toBe(200);
      expect(body.processed).toBe(2);

      // По одному сообщению компании на заявку; менеджеру — ничего.
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
      expect((await sentNotices()).map((n) => n.leadId).sort()).toEqual([a, b].sort());

      const state = new Map((await pool.query<{ id: string; status: string; notified: string[] | null }>(
        `SELECT id::text AS id, status, source_data->'notified_operators' AS notified FROM leads`,
      )).rows.map((r) => [r.id, r]));
      // Кому именно — решает жребий дня среди операторов файла; важно, что лид ушёл ровно одному.
      expect(state.get(a)?.status).toBe('new');
      expect(state.get(a)?.notified).toHaveLength(1);
      expect(state.get(b)?.status).toBe('ai_qualified');
      expect(state.get(b)?.notified).toHaveLength(1);
      expect(state.get(contacted)?.notified).toBeNull();
      expect(state.get(ancient)?.notified).toBeNull();

      // Отметка пишется «выстрелил и забыл» (recordCronRun не блокирует ответ крона) — ждём строку.
      expect((await cronRun()).map((r) => ({ status: r.status, items_processed: r.items_processed })))
        .toEqual([{ status: 'success', items_processed: 2 }]);

      // Второй вызов в том же получасе — окно занято: ничего не делает и отметки не пишет.
      await deliverNotices();
      const again = await callFollowup();
      expect(again.body.skipped).toBe('lease_held');
      expect(await sentNotices()).toEqual([]);
      expect((await pool.query(`SELECT 1 FROM agent_run_history WHERE agent_id = 'leads-followup'`)).rowCount).toBe(1);
    });

    it('эскалация: операторов не осталось — статус лида НЕ меняется, ложатся escalated_to_admin и escalated_at, повторно не добивается', async () => {
      // Все операторы файла уже получали эти заявки — следующего нет.
      const all = await everyone();
      const q = await lead('Q ai_qualified', 'ai_qualified', '3 hours', { sourceData: { interests: ['hiking'], notified_operators: all } });
      const n = await lead('N new', 'new', '4 hours', { sourceData: { notified_operators: all } });

      const { body } = await callFollowup();
      expect(body.escalated_to_admin).toBe(2);
      expect(body.no_operator_found).toBe(2);

      // Менеджеру — по сообщению на заявку, с именем и телефоном только в тексте
      // для MAX; компаниям — ничего.
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      const alerts = vi.mocked(sendPdAlert).mock.calls.map((c) => c[0]);
      expect(alerts).toHaveLength(2);
      for (const alert of alerts) {
        expect(alert.to).toBeUndefined();
        expect(alert.text).toContain('+79990003344');
        expect(alert.stub).not.toMatch(/\+7999|0003344|Q ai_qualified|N new/);
      }
      expect(await sentNotices()).toEqual([]);

      const { rows } = await pool.query<{ id: string; status: string; esc: string | null; esc_at: string | null; reason: string | null }>(
        `SELECT id::text AS id, status, source_data->>'escalated_to_admin' AS esc, source_data->>'escalated_at' AS esc_at,
                source_data->>'escalated_reason' AS reason FROM leads`,
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(q)).toMatchObject({ status: 'ai_qualified', esc: 'true', reason: 'no_operators' });
      expect(byId.get(n)).toMatchObject({ status: 'new', esc: 'true', reason: 'no_operators' });
      expect(Number.isNaN(Date.parse(String(byId.get(q)?.esc_at)))).toBe(false);

      // Следующие прогоны: переданную менеджеру заявку очередь не берёт — ни
      // сразу, ни когда срок «недавно предлагали» давно прошёл. Сразу после
      // передачи заявку держит ещё и свежая отметка last_followup, поэтому
      // судит правило только прогон после срока: без него менеджер получал бы
      // то же сообщение каждые два часа.
      const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_COUNT_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      for (const passed of ['1 minute', '3 hours', '2 days']) {
        await nextRun([q, n], passed);
        expect((await pool.query(FOLLOWUP_LEADS_SQL, followupLeadsParams())).rowCount, `отбор, прошло ${passed}`).toBe(0);
        expect((await pool.query(FOLLOWUP_LEADS_COUNT_SQL, followupLeadsParams())).rows[0], `счёт, прошло ${passed}`)
          .toMatchObject({ total: 0 });
        const later = await callFollowup();
        expect(later.body, `прогон, прошло ${passed}`).toMatchObject({ ok: true, processed: 0 });
      }
      expect(vi.mocked(sendPdAlert).mock.calls).toHaveLength(2);
      expect(await sentNotices()).toEqual([]);
    });

    it('эскалация не дошла никуда — метки «передана» нет, в заявке отметка попытки, через два часа очередь пробует снова', async () => {
      const n = await lead('N new', 'new', '4 hours', { sourceData: { notified_operators: await everyone() } });
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      vi.mocked(sendPdAlert).mockResolvedValueOnce({ channel: 'none', delivered: false, reason: 'test: ни MAX, ни Telegram' });

      const { body } = await callFollowup();
      expect(body).toMatchObject({ processed: 1, escalated_to_admin: 0, undelivered: 1 });
      const after = await stored(n);
      expect(after.status).toBe('new');
      expect(after.sd).not.toHaveProperty('escalated_to_admin');
      expect(after.sd).not.toHaveProperty('escalated_at');
      // Отметка попытки: без неё заявка оставалась первой в отборе каждого прогона.
      expect(String(after.sd!.last_followup)).toMatch(ISO_MARK);
      expect((await cronRun()).map((r) => r.status)).toEqual(['partial']);

      // Ближайший прогон её не берёт …
      const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      expect((await pool.query(FOLLOWUP_LEADS_SQL, followupLeadsParams())).rowCount).toBe(0);
      // … а через два часа очередь возвращается, и дошедшее сообщение ставит метку.
      await nextRun([n], '3 hours');
      expect((await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams())).rows.map((r) => r.id)).toEqual([n]);
      vi.mocked(sendPdAlert).mockClear();
      const second = await callFollowup();
      expect(second.body).toMatchObject({ processed: 1, escalated_to_admin: 1, undelivered: 0 });
      expect(vi.mocked(sendPdAlert)).toHaveBeenCalledTimes(1);
      expect((await stored(n)).sd).toMatchObject({ escalated_to_admin: true, escalated_reason: 'no_operators' });
    });

    it('двадцать заявок, о которых не удалось сообщить менеджеру, не закрывают очередь для заявок новее', async () => {
      // Отбор берёт двадцать самых давних. Пока канал менеджера лежит, двадцать
      // заявок без согласия занимали каждый прогон целиком, и заявку новее,
      // которую можно предложить компании, очередь не видела.
      const stuck: string[] = [];
      for (let i = 0; i < 20; i++) stuck.push(await lead(`Без согласия ${i}`, 'new', `${5 + i} hours`, { consent: null }));
      const newer = await lead('Новее, с согласием', 'new', '3 hours');
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      vi.mocked(sendPdAlert).mockResolvedValue({ channel: 'none', delivered: false, reason: 'test: канал менеджера лежит' });
      try {
        const first = await callFollowup();
        expect(first.body).toMatchObject({ leads_found: 20, processed: 20, undelivered: 20, escalated_to_admin: 0 });
        expect(vi.mocked(sendPdAlert)).toHaveBeenCalledTimes(20);
        expect(await sentNotices()).toEqual([]);
        expect((await stored(newer)).sd).toEqual({ interests: ['hiking'] });

        // Следующий плановый прогон, через полчаса: двадцать ждут своих двух часов, очередь дошла до заявки новее.
        await nextRun([...stuck, newer], '31 minutes');
        vi.mocked(sendPdAlert).mockClear();
        const second = await callFollowup();
        expect(second.body).toMatchObject({ leads_found: 1, processed: 1, undelivered: 0 });
        expect((await sentNotices()).map((x) => x.leadId)).toEqual([newer]);
        expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
        for (const id of stuck) expect((await stored(id)).sd).not.toHaveProperty('escalated_to_admin');
      } finally {
        vi.mocked(sendPdAlert).mockReset().mockResolvedValue({ channel: 'max', delivered: true, reason: 'test' });
      }
    });

    it('заявка без записанного согласия: компаниям не предлагается, уходит менеджеру Ведара', async () => {
      // Так её пишет присланный контакт в MAX: имя и телефон есть, согласия нет.
      const bare = await lead('Без согласия', 'ai_qualified', '3 hours', { consent: null });
      const agreed = await lead('С согласием', 'new', '3 hours');

      const dry = await callFollowup('?dryRun=1');
      expect(dry.body).toMatchObject({ candidates: 2, without_consent: 1 });

      const { body } = await callFollowup();
      expect(body).toMatchObject({ processed: 2, escalated_to_admin: 1, no_consent: 1, no_operator_found: 0 });

      // Компании — только заявка с согласием.
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([agreed]);
      // Менеджеру — заявка без согласия: имя и телефон в тексте для MAX, в заглушке их нет.
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      const alerts = vi.mocked(sendPdAlert).mock.calls.map((c) => c[0]);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]!.to).toBeUndefined();
      expect(alerts[0]!.text).toContain('Без согласия');
      expect(alerts[0]!.text).toContain('+79990003344');
      expect(alerts[0]!.text).toContain('Согласия на передачу данных компаниям у заявки нет');
      expect(alerts[0]!.stub).not.toMatch(/Без согласия|\+7999|0003344/);
      expect(alerts[0]!.stub).toContain(bare);

      const { rows } = await pool.query<{ status: string; operator_id: string | null; esc: string | null; reason: string | null; notified: unknown }>(
        `SELECT status, operator_id::text AS operator_id, source_data->>'escalated_to_admin' AS esc,
                source_data->>'escalated_reason' AS reason, source_data->'notified_operators' AS notified
           FROM leads WHERE id = $1`, [bare],
      );
      expect(rows[0]).toEqual({ status: 'ai_qualified', operator_id: null, esc: 'true', reason: 'no_consent', notified: null });

      // Отданная менеджеру заявка в очередь больше не встаёт.
      await pool.query(`DELETE FROM cron_leases`);
      const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      const again = await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams());
      expect(again.rows.map((r) => r.id)).not.toContain(bare);
    });

    it('сообщение не принял ни один чат: компания не «получила», заявка остаётся в очереди и уходит следующей', async () => {
      // Компаний с чатом больше трёх: после трёх попыток ещё есть кому предложить.
      expect((await reachable()).length).toBeGreaterThan(3);
      const a = await lead('A new', 'new', '3 hours');
      const send = await deliverNotices(null);

      const first = await callFollowup();
      // За прогон очередь пробует не больше трёх компаний.
      expect(send).toHaveBeenCalledTimes(3);
      const tried = await triedCompanies(a);
      expect(new Set(tried).size).toBe(3);
      expect(first.body).toMatchObject({ processed: 1, undelivered: 3, escalated_to_admin: 0 });
      expect(await managerAlerts()).toEqual([]);

      const st = (await stored(a)).sd!;
      expect(st).not.toHaveProperty('notified_operators');
      expect(st.undelivered_operators).toEqual(tried);
      // Ни «отправляли», ни «дошло» не выросли: сообщение не принял никто.
      expect(st).not.toHaveProperty('followup_count');
      expect(st).not.toHaveProperty('delivered_count');
      // Без `last_followup` заявка возвращается следующим прогоном, а не через два часа.
      expect(st).not.toHaveProperty('last_followup');
      expect((await cronRun()).map((r) => r.status)).toEqual(['partial']);

      // Следующий плановый прогон: чат принял — уходит компании, которой ещё не пробовали.
      await nextRun([a], '31 minutes');
      const again = await deliverNotices('max');
      await callFollowup();
      expect(again).toHaveBeenCalledTimes(1);
      const st2 = (await stored(a)).sd!;
      expect(st2.notified_operators).toHaveLength(1);
      expect(tried).not.toContain((st2.notified_operators as string[])[0]);
      expect(st2.undelivered_operators).toEqual(tried);
      expect(st2).toMatchObject({ followup_count: 1, delivered_count: 1 });
    });

    it('три попытки пришлись на последние три компании — менеджер узнаёт в том же прогоне, а не через полчаса', async () => {
      const companies = await reachable();
      expect(companies.length).toBeGreaterThan(3);
      // Трём последним ещё не предлагали; остальным сообщение раньше не дошло.
      const left = companies.slice(-3).map((c) => c.key);
      const before = companies.slice(0, -3).map((c) => c.key);
      const a = await lead('Последние три', 'new', '3 hours', { sourceData: { interests: ['hiking'], undelivered_operators: before } });
      // Для сравнения: этой заявке после трёх попыток ещё есть кому предложить.
      const more = await lead('Есть четвёртая', 'new', '2 hours 30 minutes');
      const send = await deliverNotices(null);

      const { body } = await callFollowup();
      expect(send).toHaveBeenCalledTimes(6);
      expect([...(await triedCompanies(a))].sort()).toEqual([...left].sort());
      expect(body).toMatchObject({ processed: 2, undelivered: 6, escalated_to_admin: 1, no_operator_found: 1 });

      // Менеджеру — одна заявка, та, которую предложить больше некому.
      const alerts = await managerAlerts();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]!.stub).toContain(a);
      expect(alerts[0]!.text).toContain(`Не дошло компаниям: ${companies.length} — их чаты сообщение не приняли.`);
      expect(alerts[0]!.text).toContain('Компаний, которым её ещё можно предложить, не осталось.');
      expect(alerts[0]!.text).not.toContain('получили компаний');

      const escalated = (await stored(a)).sd!;
      expect(escalated).toMatchObject({ escalated_to_admin: true, escalated_reason: 'no_operators' });
      expect([...(escalated.undelivered_operators as string[])].sort()).toEqual(companies.map((c) => c.key).sort());
      const waiting = (await stored(more)).sd!;
      expect(waiting).not.toHaveProperty('escalated_to_admin');
      expect(waiting).not.toHaveProperty('last_followup');
      expect(waiting.undelivered_operators).toHaveLength(3);
    });

    it('чат первой компании не принял, второй принял: в базе «получила» только вторая, первая — в «не дошло»', async () => {
      const a = await lead('A new', 'new', '3 hours');
      const send = await deliverNotices();
      send.mockResolvedValueOnce(null);

      const { body } = await callFollowup();
      expect(send).toHaveBeenCalledTimes(2);
      const [failed, reached] = await triedCompanies(a);
      expect(failed).toBeTruthy();
      expect(reached).toBeTruthy();
      expect(reached).not.toBe(failed);
      expect(body).toMatchObject({ processed: 1, undelivered: 1, escalated_to_admin: 0 });

      const st = (await stored(a)).sd!;
      expect(st.notified_operators).toEqual([reached]);
      expect(st.undelivered_operators).toEqual([failed]);
      // Отправляли одной — той, чей чат принял: недошедшее в счёт не идёт.
      expect(st).toMatchObject({ followup_count: 1, delivered_count: 1 });
      // Сообщение дошло — заявка ждёт два часа до следующей компании.
      expect(String(st.last_followup)).toMatch(ISO_MARK);
      expect((await cronRun()).map((r) => r.status)).toEqual(['partial']);

      // Через полчаса заявку не трогают: два часа ещё не прошли.
      await nextRun([a], '31 minutes');
      const tooEarly = await deliverNotices();
      await callFollowup();
      expect(tooEarly).not.toHaveBeenCalled();

      // Через два часа: ни той, ни другой компании второй раз не пишем.
      await nextRun([a], '3 hours');
      const again = await deliverNotices();
      await callFollowup();
      const third = await triedCompanies(a);
      expect(third).toHaveLength(1);
      expect([failed, reached]).not.toContain(third[0]);
      const st2 = (await stored(a)).sd!;
      expect(st2.notified_operators).toEqual([reached, third[0]]);
      expect(st2.undelivered_operators).toEqual([failed]);
      expect(st2).toMatchObject({ followup_count: 2, delivered_count: 2 });
      expect(again).toHaveBeenCalledTimes(1);
    });

    it('заявку взяла компания, пока прогон шёл по списку: «её никто не взял» другой компании не уходит', async () => {
      const older = await lead('Первая', 'new', '4 hours');
      const taken = await lead('Вторая', 'new', '3 hours');
      const taker = (await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'op-p1'`)).rows[0]!.id;
      const send = await deliverNotices();
      // Пока сообщение о первой заявке уходит, вторую берут в кабинете.
      send.mockImplementationOnce(async () => {
        await pool.query(`UPDATE leads SET operator_id = $1 WHERE id = $2`, [taker, taken]);
        return 'max';
      });

      const { body } = await callFollowup();
      expect(body).toMatchObject({ leads_found: 2, processed: 1 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([older]);
      const { rows } = await pool.query<{ notified: unknown; operator_id: string | null }>(
        `SELECT source_data->'notified_operators' AS notified, operator_id::text AS operator_id FROM leads WHERE id = $1`, [taken],
      );
      expect(rows[0]).toEqual({ notified: null, operator_id: taker });
    });

    it('статус сменили, пока прогон шёл по списку: с человеком связались, ему ушло предложение, он отменил — компаниям такие заявки не уходят', async () => {
      const older = await lead('Первая', 'new', '5 hours');
      const contacted = await lead('Менеджер отметил «связались»', 'ai_qualified', '4 hours');
      const proposed = await lead('Конвейер отправил предложение', 'ai_qualified', '4 hours');
      const cancelled = await lead('Клиент отменил', 'new', '4 hours');
      const send = await deliverNotices();
      // Пока сообщение о первой заявке уходит, три остальные меняют статус. Адресата
      // ни у одной нет: менеджер отмечает «связались», не занимая заявку.
      send.mockImplementationOnce(async () => {
        await pool.query(`UPDATE leads SET status = 'contacted' WHERE id = $1`, [contacted]);
        await pool.query(`UPDATE leads SET status = 'proposal_sent' WHERE id = $1`, [proposed]);
        await pool.query(`UPDATE leads SET status = 'cancelled' WHERE id = $1`, [cancelled]);
        return 'max';
      });

      const { body } = await callFollowup();
      expect(body).toMatchObject({ leads_found: 4, processed: 1, failed: 0, escalated_to_admin: 0 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([older]);
      expect(await managerAlerts()).toEqual([]);
      for (const [id, status] of [[contacted, 'contacted'], [proposed, 'proposal_sent'], [cancelled, 'cancelled']] as const) {
        const row = await stored(id);
        expect(row.status, status).toBe(status);
        // Ни отметки «в работе», ни состояния очереди: заявку не трогали.
        expect(row.sd, status).toEqual({ interests: ['hiking'] });
      }
    });

    it('тихие часы: прогон никому не пишет и заявок не трогает, отметка прогона остаётся', async () => {
      await lead('A new', 'new', '3 hours');
      await lead('Без согласия', 'new', '3 hours', { consent: null });
      const before = await snapshot();
      quietHours.now = true;

      const dry = await callFollowup('?dryRun=1');
      expect(dry.body).toMatchObject({ candidates: 2, quiet_hours_now: true });

      const { res, body } = await callFollowup();
      expect(res.status).toBe(200);
      expect(body).toMatchObject({ ok: true, processed: 0, quiet_hours: true });
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
      expect(await sentNotices()).toEqual([]);
      expect(await snapshot()).toEqual(before);
      const run = await cronRun();
      // Пропуск, а не прогон с работой: панель не покажет его последним прогоном.
      expect(run.map((r) => ({ status: r.status, items: r.items_processed, quiet: r.metadata?.quiet_hours, skip: r.metadata?.skip_reason })))
        .toEqual([{ status: 'success', items: 0, quiet: true, skip: 'quiet_hours' }]);

      // Утром те же заявки уходят: одна — компании, одна — менеджеру.
      quietHours.now = false;
      await pool.query(`DELETE FROM cron_leases`);
      const morning = await callFollowup();
      expect(morning.body).toMatchObject({ processed: 2, no_consent: 1 });
    });

    // ── Состояние очереди в данных формы (проверка 11.12, lib/leads/followup-state) ──

    it('пустые данные формы (source_data NULL): заявка проходит весь путь — каждой компании по разу, затем менеджеру', async () => {
      // Форма главной шлёт только имя и телефон, и в базе лежит NULL. `NULL || jsonb`
      // в PostgreSQL — NULL: запись состояния «проходила» и ничего не записывала,
      // и заявку каждые полчаса получала одна и та же компания.
      const companies = await reachable();
      const a = await lead('С главной', 'new', '3 hours', { sourceData: null });
      expect((await stored(a)).sd).toBeNull();

      const got: string[] = [];
      for (let step = 0; step < companies.length; step++) {
        await deliverNotices();
        const { body } = await callFollowup();
        expect(body, `шаг ${step}`).toMatchObject({ processed: 1, escalated_to_admin: 0 });
        const tried = await triedCompanies(a);
        expect(tried, `шаг ${step}`).toHaveLength(1);
        got.push(tried[0]!);
        expect((await stored(a)).sd, `шаг ${step}`).toMatchObject({
          notified_operators: got, followup_count: step + 1, delivered_count: step + 1,
        });
        await nextRun([a], '3 hours');
      }
      // Каждая компания получила заявку ровно один раз.
      expect([...got].sort()).toEqual(companies.map((c) => c.key).sort());

      // Предлагать больше некому — менеджеру, с настоящим числом получивших.
      await deliverNotices();
      const last = await callFollowup();
      expect(last.body).toMatchObject({ processed: 1, escalated_to_admin: 1, no_operator_found: 1 });
      expect(await sentNotices()).toEqual([]);
      const alerts = await managerAlerts();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]!.text).toContain(`Сообщение о заявке получили компаний: ${companies.length}. Её никто не взял.`);
      expect((await stored(a)).sd).toMatchObject({ escalated_to_admin: true, escalated_reason: 'no_operators' });
    });

    it('кривые ключи в данных формы не останавливают ни отбор, ни прогон', async () => {
      // Публичная форма принимает source_data целиком. Значение не того вида —
      // «не записано», а не ошибка: до 11.12 одна такая строка роняла отбор
      // (22007, 22P02) или прогон (TypeError) для всех заявок очереди.
      const crooked = {
        interests: 'volcano',
        notified_operators: 5,
        undelivered_operators: { a: 1 },
        last_followup: 'вчера',
        escalated_to_admin: 'да',
        followup_count: 'семь',
        delivered_count: -3,
        followup_started_at: 'только что',
        declined_by: ['кто-то'],
        group_over_seats: 'много',
      };
      const inQueue: string[] = [await lead('Раньше кривых', 'new', '6 hours')];
      for (const [key, value] of Object.entries(crooked)) {
        inQueue.push(await lead(`Кривой ключ ${key}`, 'new', `5 hours ${inQueue.length} minutes`, { sourceData: { [key]: value } }));
      }
      inQueue.push(await lead('Все кривые ключи разом', 'ai_qualified', '4 hours', { sourceData: crooked }));
      inQueue.push(await lead('Позже кривых', 'new', '3 hours'));
      // Тот же мусор у заявок вне очереди: условия отбора читают и их ключи.
      const taker = (await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'op-p1'`)).rows[0]!.id;
      const taken = await lead('Взята компанией, с мусором', 'contacted', '4 hours', { sourceData: crooked, operatorId: taker });
      const refused = await lead('Отказ, с мусором', 'lost', '4 hours', { sourceData: crooked, operatorId: taker });

      const dry = await callFollowup('?dryRun=1');
      expect(dry.res.status).toBe(200);
      expect(dry.body).toMatchObject({ candidates: inQueue.length, next_run: inQueue.length });

      const { res, body } = await callFollowup();
      expect(res.status).toBe(200);
      expect(body).toMatchObject({ leads_found: inQueue.length, processed: inQueue.length, failed: 0, undelivered: 0, escalated_to_admin: 0 });

      // Каждая заявка очереди предложена одной компании, и состояние легло как положено.
      const notices = await sentNotices();
      expect(notices).toHaveLength(inQueue.length);
      for (const id of inQueue) {
        expect(notices.filter((x) => x.leadId === id), id).toHaveLength(1);
        const sd = (await stored(id)).sd!;
        expect(sd.notified_operators, id).toHaveLength(1);
        expect(sd, id).toMatchObject({ followup_count: 1, delivered_count: 1 });
        expect(String(sd.last_followup), id).toMatch(ISO_MARK);
      }
      for (const id of [taken, refused]) expect((await stored(id)).sd, id).toEqual(crooked);
      expect((await cronRun()).map((r) => r.status)).toEqual(['success']);
    });

    it('компания без адреса страницы (slug NULL): очередь называет её по id — не теряет её и не теряет из-за неё остальных', async () => {
      // Карточку без slug создаёт обычная регистрация. В списки очереди она
      // попадала как null, а `NOT (slug = ANY(...))` с null в списке не
      // пропускает никого: заявка уходила менеджеру со словами «компаний не
      // осталось», хотя остальным её не предлагали.
      const x = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
         VALUES ('Без адреса страницы', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, NULL, 7200001::bigint) RETURNING id::text AS id`,
      )).rows[0]!.id;
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Тур компании без адреса', 15000, 10, TRUE, TRUE, 'noslug_probe', 'easy', 8)`,
        [x],
      );
      try {
        // (а) Её чат сообщение не принял — очередь идёт к следующей компании.
        const a = await lead('Интерес компании без адреса', 'new', '3 hours', { sourceData: { interests: ['noslug_probe'] } });
        const send = await deliverNotices();
        send.mockImplementation(async (to) => (String(to.maxChatId) === '7200001' ? null : 'max'));
        const first = await callFollowup();
        expect(first.body).toMatchObject({ processed: 1, undelivered: 1, escalated_to_admin: 0 });
        const tried = await triedCompanies(a);
        expect(tried).toHaveLength(2);
        expect(tried[0]).toBe(x);
        expect(tried[1]).not.toBe(x);
        expect((await stored(a)).sd).toMatchObject({ undelivered_operators: [x], notified_operators: [tried[1]] });
        expect(await managerAlerts()).toEqual([]);

        // (б) Её чат принял — в «получивших» она своим id, и второй раз заявку ей не предлагают.
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM cron_leases`);
        const b = await lead('Получит компания без адреса', 'new', '3 hours', { sourceData: { interests: ['noslug_probe'] } });
        await deliverNotices();
        await callFollowup();
        expect(await triedCompanies(b)).toEqual([x]);
        expect((await stored(b)).sd).toMatchObject({ notified_operators: [x], followup_count: 1, delivered_count: 1 });
        await nextRun([b], '3 hours');
        await deliverNotices();
        const second = await callFollowup();
        expect(second.body).toMatchObject({ processed: 1, escalated_to_admin: 0 });
        const next = await triedCompanies(b);
        expect(next).toHaveLength(1);
        expect(next[0]).not.toBe(x);

        // (в) Она — адресат заявки на большую группу и отказалась: заявка
        // освобождается и идёт другим. По голому slug такая заявка выбиралась
        // каждым прогоном и молча пропускалась.
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM cron_leases`);
        const group = await lead('Группа у компании без адреса', 'lost', '3 hours', {
          operatorId: x, sourceData: { group_over_seats: true, interests: ['hiking'], participants: 24, date: '2099-07-15' },
        });
        await pool.query(
          `INSERT INTO partner_incoming_answers (partner_id, subject_kind, subject_id, answer, decline_reason, subject_date)
           VALUES ($1, 'lead', $2, 'decline', 'group', '2099-07-15')`,
          [x, group],
        );
        const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
        const picked = await pool.query<{ id: string; addressee_slug: string | null }>(FOLLOWUP_LEADS_SQL, followupLeadsParams());
        expect(picked.rows.map((r) => ({ id: r.id, addressee_slug: r.addressee_slug }))).toEqual([{ id: group, addressee_slug: x }]);
        await deliverNotices();
        const third = await callFollowup();
        expect(third.body).toMatchObject({ processed: 1, escalated_to_admin: 0 });
        const offered = await triedCompanies(group);
        expect(offered).toHaveLength(1);
        expect(offered[0]).not.toBe(x);
        const freed = await stored(group);
        expect(freed).toMatchObject({ status: 'new', operator_id: null });
        expect(freed.sd).toMatchObject({ declined_by: x, notified_operators: [x, offered[0]] });
      } finally {
        await pool.query(`DELETE FROM partner_incoming_answers WHERE partner_id = $1`, [x]);
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM operator_tours WHERE operator_id = $1`, [x]);
        await pool.query(`DELETE FROM partners WHERE id = $1`, [x]);
      }
    });

    it('своя проба владельца (is_self) в очередь не входит: компаниям её не предлагают, менеджеру о ней не пишут', async () => {
      const probe = await lead('Проба владельца', 'new', '3 hours', { isSelf: true });
      const probeNoConsent = await lead('Проба без согласия', 'ai_qualified', '3 hours', { isSelf: true, consent: null });
      const real = await lead('Настоящая', 'new', '3 hours');
      const before = await stored(probe);

      const dry = await callFollowup('?dryRun=1');
      expect(dry.body).toMatchObject({ candidates: 1, without_consent: 0, lead_ids: [real] });
      const { body } = await callFollowup();
      expect(body).toMatchObject({ leads_found: 1, processed: 1, escalated_to_admin: 0 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([real]);
      expect(await managerAlerts()).toEqual([]);
      expect(await stored(probe)).toEqual(before);
      expect((await stored(probeNoConsent)).sd).toEqual({ interests: ['hiking'] });
    });

    it('потолок возраста: заявку, которую очередь ведёт, он не обрывает; ту, которой не занимались, — отсекает', async () => {
      const stamp = (leadId: string, ago: string) => pool.query(
        `UPDATE leads SET source_data = source_data || jsonb_build_object('last_followup', ${markSql('NOW() - $2::interval')}) WHERE id = $1`,
        [leadId, ago],
      );
      const untouched = await lead('20 дней, очередь не касалась', 'new', '20 days');
      const led = await lead('20 дней, предлагали 3 дня назад', 'ai_qualified', '20 days');
      await stamp(led, '3 days');
      const ledLongAgo = await lead('40 дней, предлагали 16 дней назад', 'new', '40 days');
      await stamp(ledLongAgo, '16 days');
      const ledJustNow = await lead('20 дней, предлагали час назад', 'new', '20 days');
      await stamp(ledJustNow, '1 hour');
      // Отметка не того вида — «очередь не касалась»: потолок считается от создания.
      const foreignMark = await lead('20 дней, отметка не того вида', 'new', '20 days', {
        sourceData: { interests: ['hiking'], last_followup: '2026-12-10 10:00' },
      });
      // Заявка на группу, освобождённая отказом адресата, дальше идёт без адресата.
      const group = { interests: ['hiking'], group_over_seats: true, declined_by: 'op-p1', notified_operators: ['op-p1'] };
      const declinedLately = await lead('20 дней, адресат отказался вчера', 'new', '20 days', { sourceData: group });
      const declinedLongAgo = await lead('40 дней, адресат отказался 20 дней назад', 'new', '40 days', { sourceData: group });
      const addressee = (await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'op-p1'`)).rows[0]!.id;
      const declinedAt = (leadId: string, ago: string) => pool.query(
        `INSERT INTO partner_incoming_answers (partner_id, subject_kind, subject_id, answer, decline_reason, created_at)
         VALUES ($1, 'lead', $2, 'decline', 'group', NOW() - $3::interval)`,
        [addressee, leadId, ago],
      );
      await declinedAt(declinedLately, '1 day');
      await declinedAt(declinedLongAgo, '20 days');
      try {
        const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
        const pick = async (days?: number) => new Set(
          (await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams(days))).rows.map((r) => r.id),
        );
        expect(await pick()).toEqual(new Set([led, declinedLately]));
        // С потолком в 30 дней возвращаются и те, кого отсекали возраст и давность касания.
        expect(await pick(30)).toEqual(new Set([untouched, led, ledLongAgo, foreignMark, declinedLately, declinedLongAgo]));
        // Заявку, которой касались час назад, не берёт ни один потолок: два часа не прошли.
        expect((await pick(60)).has(ledJustNow)).toBe(false);

        // Боевой прогон ведёт их дальше: одну — компании, вторую — тоже, отказавшемуся адресату — нет.
        const { body } = await callFollowup();
        expect(body).toMatchObject({ leads_found: 2, processed: 2 });
        expect([...(await sentNotices()).map((x) => x.leadId)].sort()).toEqual([led, declinedLately].sort());
        expect(await triedCompanies(declinedLately)).not.toContain('op-p1');
      } finally {
        await pool.query(`DELETE FROM partner_incoming_answers WHERE subject_id = ANY($1)`, [[declinedLately, declinedLongAgo]]);
      }
    });

    it('потолок возраста: заявку, которую очередь брала в работу и никому не отдала, он не обрывает', async () => {
      // Три чата подряд не приняли сообщение, а компании ещё остались: прогон
      // пишет только «не дошло», без `last_followup`, чтобы заявка вернулась
      // следующим прогоном. Взятая у края потолка, она на следующий день
      // выпадала из очереди без следа: ни компаниям, ни менеджеру (ревью 11.12).
      const startedAgo = (leadId: string, ago: string) => pool.query(
        `UPDATE leads SET source_data = source_data
                || jsonb_build_object('followup_started_at', ${markSql('NOW() - $2::interval')}, 'undelivered_operators', '["op-gone"]'::jsonb)
          WHERE id = $1`,
        [leadId, ago],
      );
      const takenLately = await lead('15 дней, взята в работу вчера', 'ai_qualified', '15 days');
      await startedAgo(takenLately, '1 day');
      const takenLongAgo = await lead('40 дней, взята 20 дней назад', 'new', '40 days');
      await startedAgo(takenLongAgo, '20 days');
      const notTaken = await lead('15 дней, очередь не брала', 'new', '15 days');

      const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      const pick = async (days?: number) => new Set(
        (await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, followupLeadsParams(days))).rows.map((r) => r.id),
      );
      expect(await pick()).toEqual(new Set([takenLately]));
      expect(await pick(30)).toEqual(new Set([takenLately, takenLongAgo, notTaken]));

      // Боевой прогон доводит её: компания получает, «не дошло» остаётся записанным.
      const { body } = await callFollowup();
      expect(body).toMatchObject({ leads_found: 1, processed: 1 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([takenLately]);
      expect((await stored(takenLately)).sd).toMatchObject({ undelivered_operators: ['op-gone'], followup_count: 1, delivered_count: 1 });
    });

    it('компании дали адрес страницы позже: записанный id её узнаёт — второй раз заявку ей не предлагают', async () => {
      // Ключ компании без slug — её id. Администратор даёт ей slug, ключ
      // меняется, и по одному ключу очередь компанию уже не узнавала: та же
      // заявка приходила ей второй раз, а адресат, отказавшийся от заявки на
      // группу, получал свою отказанную (ревью 11.12, проба на PostgreSQL).
      const x = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, max_chat_id)
         VALUES ('Адрес дали позже', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, NULL, 7200002::bigint) RETURNING id::text AS id`,
      )).rows[0]!.id;
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
         VALUES ($1, 'Тур компании, которой дали адрес', 15000, 10, TRUE, TRUE, 'slug_later_probe', 'easy', 8)`,
        [x],
      );
      try {
        // (а) Заявку получила компания без адреса — в списке её id. Ей дали адрес.
        const a = await lead('Интерес компании без адреса', 'new', '3 hours', { sourceData: { interests: ['slug_later_probe'] } });
        await callFollowup();
        expect(await triedCompanies(a)).toEqual([x]);
        expect((await stored(a)).sd).toMatchObject({ notified_operators: [x] });
        await pool.query(`UPDATE partners SET slug = 'slug-given-later' WHERE id = $1`, [x]);
        await nextRun([a], '3 hours');
        await deliverNotices();
        await callFollowup();
        const second = await triedCompanies(a);
        expect(second).toHaveLength(1);
        expect(second).not.toContain('slug-given-later');
        expect((await stored(a)).sd!.notified_operators).not.toContain('slug-given-later');

        // (б) Она — адресат заявки на группу и отказалась без адреса, адрес ей дали потом.
        await pool.query(`UPDATE partners SET slug = NULL WHERE id = $1`, [x]);
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM cron_leases`);
        await deliverNotices();
        const group = await lead('Группа у компании без адреса', 'lost', '3 hours', {
          operatorId: x, sourceData: { group_over_seats: true, interests: ['slug_later_probe', 'hiking'], participants: 24, date: '2099-07-15' },
        });
        await pool.query(
          `INSERT INTO partner_incoming_answers (partner_id, subject_kind, subject_id, answer, decline_reason, subject_date)
           VALUES ($1, 'lead', $2, 'decline', 'group', '2099-07-15')`,
          [x, group],
        );
        await callFollowup();
        const first = await triedCompanies(group);
        expect(first).toHaveLength(1);
        expect(first).not.toContain(x);
        // Страница заявки видит отказ адресата — и пока адреса у него нет, и
        // когда его дали: из отказа построен вид «заявка передана другим операторам».
        const { REQUEST_STATUS_BY_LEAD_SQL } = await import('@/lib/mcp/request-status');
        const answerId = (await pool.query<{ id: string }>(
          `SELECT id::text AS id FROM partner_incoming_answers WHERE partner_id = $1 AND subject_id = $2`, [x, group],
        )).rows[0]!.id;
        const before = (await pool.query(REQUEST_STATUS_BY_LEAD_SQL, [group])).rows[0];
        expect(before).toMatchObject({ lead_declined_by: x, lead_declined_answer: 'decline', lead_addressed: false });
        expect(String(before.lead_declined_answer_id)).toBe(answerId);
        await pool.query(`UPDATE partners SET slug = 'slug-given-later' WHERE id = $1`, [x]);
        const view = (await pool.query(REQUEST_STATUS_BY_LEAD_SQL, [group])).rows[0];
        expect(view).toMatchObject({ lead_declined_by: x, lead_declined_answer: 'decline', lead_addressed: false });
        expect(String(view.lead_declined_answer_id)).toBe(answerId);
        await nextRun([group], '3 hours');
        await deliverNotices();
        await callFollowup();
        expect(await triedCompanies(group)).not.toContain('slug-given-later');
      } finally {
        await pool.query(`DELETE FROM partner_incoming_answers WHERE partner_id = $1`, [x]);
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM operator_tours WHERE operator_id = $1`, [x]);
        await pool.query(`DELETE FROM partners WHERE id = $1`, [x]);
      }
    });

    it('ступень «по интересам»: заявку получает компания на витрине с живым туром — не скрытая, не тестовая и не с выключенным туром', async () => {
      // Совпадение с интересом — первый ключ, жребий дня решает ничью внутри
      // ступени. Роли раздаются по жребию сегодняшнего дня: скрытая, тестовая и
      // компания с выключенным туром стоят в жребии раньше той, что должна
      // получить заявку. Пропусти ступень любое из условий — заявка ушла бы им.
      const { companyLot, offerOrderDay } = await import('@/lib/tours/offer-order');
      const day = offerOrderDay();
      const [hidden, test, off, live] = [0, 1, 2, 3]
        .map((i) => `5e1f0c2d-0000-4000-8000-00000000010${i}`)
        .sort((a, b) => companyLot(day, a) - companyLot(day, b) || (a < b ? -1 : 1));
      const companies: Array<[string, string, boolean, boolean, boolean, number]> = [
        // id, slug, на витрине, тестовый профиль, тур включён, чат
        [hidden!, 'sf-hidden', false, false, true, 7300001],
        [test!, 'sf-test', false, true, true, 7300002],
        [off!, 'sf-off', true, false, false, 7300003],
        [live!, 'sf-live', true, false, true, 7300004],
      ];
      try {
        for (const [id, slug, isPublic, isTest, tourOn, chat] of companies) {
          await pool.query(
            `INSERT INTO partners (id, name, category, contact, is_verified, is_public, is_test, slug, max_chat_id)
             VALUES ($1::uuid, $2, 'operator', '{"phone":"+70000000000"}', TRUE, $3, $4, $2, $5::bigint)`,
            [id, slug, isPublic, isTest, chat],
          );
          await pool.query(
            `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
             VALUES ($1::uuid, 'Тур проверки витрины', 15000, 10, $2, TRUE, 'storefront_probe', 'easy', 8)`,
            [id, tourOn],
          );
        }
        const l = await lead('Интерес к туру проверки витрины', 'new', '3 hours', { sourceData: { interests: ['storefront_probe'] } });
        await callFollowup();
        expect(await triedCompanies(l)).toEqual(['sf-live']);
        expect((await stored(l)).sd).toMatchObject({ notified_operators: ['sf-live'] });
      } finally {
        const ids = companies.map(([id]) => id);
        await pool.query(`DELETE FROM leads`);
        await pool.query(`DELETE FROM operator_tours WHERE operator_id = ANY($1::uuid[])`, [ids]);
        await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [ids]);
      }
    });

    // ── Взятие заявки в работу и счёт пробного прогона (проверка 11.12) ────────

    it('два прогона разом: заявку ведёт один — компания получает её один раз, менеджер — тоже', async () => {
      // Аренда окна разводит планировщики только внутри одного получаса. На
      // стыке окон (и когда аренда не ответила) идут оба, читают один список —
      // и одна компания получала одну заявку дважды.
      const offered: string[] = [];
      for (let i = 0; i < 8; i++) offered.push(await lead(`Разом ${i}`, i % 2 ? 'ai_qualified' : 'new', `${3 + i} hours`));
      const bare = await lead('Разом, без согласия', 'new', '3 hours', { consent: null });
      const total = offered.length + 1;
      // Отправка занимает время: оба прогона успевают прочитать список до первой записи.
      const pause = () => new Promise((r) => setTimeout(r, 30));
      const send = await deliverNotices();
      send.mockImplementation(async () => { await pause(); return 'max'; });
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      vi.mocked(sendPdAlert).mockImplementation(async () => { await pause(); return { channel: 'max', delivered: true, reason: 'test' }; });
      leaseGate.unknown = true;
      try {
        const [one, two] = await Promise.all([callFollowup(), callFollowup()]);
        expect(one.res.status).toBe(200);
        expect(two.res.status).toBe(200);
        // Предпосылка: оба прогона прошли аренду и прочитали все заявки.
        expect([one.body.leads_found, two.body.leads_found]).toEqual([total, total]);
        // Обработал каждую заявку один из двух.
        expect(Number(one.body.processed) + Number(two.body.processed)).toBe(total);

        const notices = await sentNotices();
        for (const id of offered) expect(notices.filter((x) => x.leadId === id), id).toHaveLength(1);
        expect(notices).toHaveLength(offered.length);
        const alerts = await managerAlerts();
        expect(alerts).toHaveLength(1);
        expect(alerts[0]!.stub).toContain(bare);
        for (const id of offered) {
          const sd = (await stored(id)).sd!;
          expect(sd.notified_operators, id).toHaveLength(1);
          expect(sd, id).toMatchObject({ followup_count: 1, delivered_count: 1 });
        }
      } finally {
        leaseGate.unknown = false;
        vi.mocked(sendPdAlert).mockReset().mockResolvedValue({ channel: 'max', delivered: true, reason: 'test' });
      }
    });

    it('взятие в работу: свежую отметку другого прогона уважает, устаревшую и не своего вида — нет', async () => {
      const { TAKE_LEAD_INTO_WORK_SQL, LEAD_IN_WORK_MIN, takeLeadParams } = await import('@/lib/leads/followup-scope');
      const { LEAD_CLIENT_CANCELLED } = await import('@/lib/types/statuses');
      const take = async (id: string, groupAfterDecline = false): Promise<boolean> =>
        (await pool.query<{ ok: boolean }>(TAKE_LEAD_INTO_WORK_SQL, takeLeadParams(id, groupAfterDecline))).rows.length === 1;
      const startedAgo = (leadId: string, ago: string) => pool.query(
        `UPDATE leads SET source_data = source_data || jsonb_build_object('followup_started_at', ${markSql('NOW() - $2::interval')}) WHERE id = $1`,
        [leadId, ago],
      );

      // Заявка с главной: данных формы нет — отметка ложится в пустой объект.
      const bare = await lead('С главной', 'new', '3 hours', { sourceData: null });
      const before = await stored(bare);
      expect(await take(bare)).toBe(true);
      const after = await stored(bare);
      expect(Object.keys(after.sd!)).toEqual(['followup_started_at']);
      expect(String(after.sd!.followup_started_at)).toMatch(ISO_MARK);
      // Время правки взятие сдвигает, как любая запись в заявку: его ставит
      // триггер базы (`trg_leads_updated_at`), а не запрос.
      expect(after.updated_at).not.toBe(before.updated_at);
      expect(Date.parse(after.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
      // Второй раз подряд взять нельзя: заявку ведёт первый.
      expect(await take(bare)).toBe(false);

      // Четыре прогона берут одну заявку разом: строку получает ровно один.
      for (let round = 0; round < 6; round++) {
        const id = await lead(`Гонка ${round}`, 'new', '3 hours');
        const got = await Promise.all([take(id), take(id), take(id), take(id)]);
        expect(got.filter(Boolean), `круг ${round}`).toHaveLength(1);
      }

      // Отметка старше срока не мешает, свежее — мешает.
      const stale = await lead('Отметка устарела', 'new', '3 hours');
      await startedAgo(stale, `${LEAD_IN_WORK_MIN + 1} minutes`);
      expect(await take(stale)).toBe(true);
      const fresh = await lead('Отметка свежая', 'new', '3 hours');
      await startedAgo(fresh, `${LEAD_IN_WORK_MIN - 1} minutes`);
      expect(await take(fresh)).toBe(false);

      // Отметка не своего вида — «не записано»: заявку берут, отметка переписана своей.
      for (const junk of ['вчера', 5, { a: 1 }, '2099-01-01', '2099-01-01T00:00:00Z', '']) {
        const id = await lead(`Мусор ${JSON.stringify(junk)}`, 'new', '3 hours', { sourceData: { followup_started_at: junk } });
        expect(await take(id), JSON.stringify(junk)).toBe(true);
        expect(String((await stored(id)).sd!.followup_started_at), JSON.stringify(junk)).toMatch(ISO_MARK);
      }

      // Состояние очереди за время прогона сменил другой прогон — не берут:
      // предложил заявку компании (`last_followup` моложе двух часов) или
      // передал менеджеру. Снимок отбора этого не знал, и прогон, дошедший до
      // заявки позже срока отметки, слал её той же компании второй раз (ревью 11.12).
      const offerMark = (leadId: string, ago: string) => pool.query(
        `UPDATE leads SET source_data = source_data
                || jsonb_build_object('last_followup', ${markSql('NOW() - $2::interval')}, 'notified_operators', '["op-p1"]'::jsonb)
          WHERE id = $1`,
        [leadId, ago],
      );
      const offeredMeanwhile = await lead('Предложена другим прогоном', 'new', '3 hours');
      await offerMark(offeredMeanwhile, '10 minutes');
      expect(await take(offeredMeanwhile)).toBe(false);
      const escalatedMeanwhile = await lead('Передана менеджеру другим прогоном', 'new', '3 hours', {
        sourceData: { interests: ['hiking'], escalated_to_admin: true },
      });
      expect(await take(escalatedMeanwhile)).toBe(false);
      // Предложена давно — берут, и строка взятия несёт состояние из базы: по
      // нему прогон считает, кому заявку уже предлагали.
      const offeredLongAgo = await lead('Предложена три часа назад', 'new', '3 hours');
      await offerMark(offeredLongAgo, '3 hours');
      const row = (await pool.query<{ source_data: Record<string, unknown> }>(
        TAKE_LEAD_INTO_WORK_SQL, takeLeadParams(offeredLongAgo, false),
      )).rows;
      expect(row).toHaveLength(1);
      expect(row[0]!.source_data).toEqual((await stored(offeredLongAgo)).sd);
      expect(row[0]!.source_data).toMatchObject({ notified_operators: ['op-p1'], followup_started_at: expect.stringMatching(ISO_MARK) });

      // Статус за время прогона сменили — заявку не берут и ничего в ней не
      // меняют: отменил клиент, менеджер отметил «связались» или «отказ»,
      // конвейер отправил предложение. Статусы без ответа человека — берут.
      for (const status of [LEAD_CLIENT_CANCELLED, 'contacted', 'lost', 'converted', 'proposal_sent', 'qualified', 'awaiting_confirm']) {
        const id = await lead(`Статус сменили: ${status}`, status, '3 hours');
        expect(await take(id), status).toBe(false);
        expect((await stored(id)).sd, status).toEqual({ interests: ['hiking'] });
      }
      for (const status of ['new', 'ai_processing', 'ai_qualified']) {
        expect(await take(await lead(`Без ответа: ${status}`, status, '3 hours')), status).toBe(true);
      }

      // Заявку без адресата за это время взяла компания — не берут. Группу
      // после отказа адресата берут вместе с адресатом, и статусы у неё свои:
      // «отказ» (его поставил адресат) — да, «связались» и разбор посреди — нет.
      const owner = (await pool.query<{ id: string }>(`SELECT id::text AS id FROM partners WHERE slug = 'op-p1'`)).rows[0]!.id;
      const owned = await lead('Взята компанией', 'new', '3 hours', { operatorId: owner });
      expect(await take(owned)).toBe(false);
      expect((await stored(owned)).sd).toEqual({ interests: ['hiking'] });
      expect(await take(owned, true)).toBe(true);
      expect((await stored(owned)).operator_id).toBe(owner);
      for (const [status, ok] of [['lost', true], ['ai_qualified', true], ['contacted', false], ['ai_processing', false], [LEAD_CLIENT_CANCELLED, false]] as const) {
        const id = await lead(`Группа у адресата: ${status}`, status, '3 hours', { operatorId: owner });
        expect(await take(id, true), status).toBe(ok);
      }
    });

    it('заявку ведёт другой прогон: этот её не предлагает и ничего в ней не меняет, а через полчаса берёт', async () => {
      const busy = await lead('Её ведёт другой прогон', 'new', '4 hours');
      const free = await lead('Свободная', 'new', '3 hours');
      await pool.query(
        `UPDATE leads SET source_data = source_data || jsonb_build_object('followup_started_at', ${markSql(`NOW() - INTERVAL '2 minutes'`)}) WHERE id = $1`,
        [busy],
      );
      const before = await stored(busy);

      const { body } = await callFollowup();
      expect(body).toMatchObject({ leads_found: 2, processed: 1, failed: 0 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([free]);
      expect(await stored(busy)).toEqual(before);

      // Следующий плановый прогон: отметка устарела, заявку берут.
      await nextRun([busy, free], '31 minutes');
      await deliverNotices();
      const second = await callFollowup();
      expect(second.body).toMatchObject({ leads_found: 1, processed: 1 });
      expect((await sentNotices()).map((x) => x.leadId)).toEqual([busy]);
    });

    it('dryRun=1 при очереди длиннее одного прогона: названо число всех подходящих, номера — только ближайшего прогона', async () => {
      const { FOLLOWUP_LEADS_PER_RUN } = await import('@/lib/leads/followup-scope');
      const total = FOLLOWUP_LEADS_PER_RUN + 3;
      // Без согласия — две из ближайшего прогона и одна за его пределом.
      const noConsent = new Set([0, 1, FOLLOWUP_LEADS_PER_RUN + 1]);
      const queue: string[] = [];
      // Самые давние — первыми: их и возьмёт ближайший прогон.
      for (let i = 0; i < total; i++) {
        queue.push(await lead(`Очередь ${i}`, i % 2 ? 'ai_qualified' : 'new', `${60 - i} hours`, noConsent.has(i) ? { consent: null } : {}));
      }
      await lead('Не в очереди: с ней связались', 'contacted', '5 hours');
      await lead('Не в очереди: своя проба', 'new', '5 hours', { isSelf: true });
      const before = await snapshot();

      const { res, body } = await callFollowup('?dryRun=1');
      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        ok: true, dryRun: true, max_age_days: 14,
        candidates: total, without_consent: noConsent.size,
        per_run: FOLLOWUP_LEADS_PER_RUN, next_run: FOLLOWUP_LEADS_PER_RUN,
      });
      expect(body.lead_ids).toEqual(queue.slice(0, FOLLOWUP_LEADS_PER_RUN));
      expect(await snapshot()).toEqual(before);
      expect(await sentNotices()).toEqual([]);
      expect(await managerAlerts()).toEqual([]);

      // Боевой прогон берёт ровно названные заявки; оставшиеся три — следующим.
      const live = await callFollowup();
      expect(live.body).toMatchObject({ leads_found: FOLLOWUP_LEADS_PER_RUN, processed: FOLLOWUP_LEADS_PER_RUN, no_consent: 2 });
      const rest = await callFollowup('?dryRun=1');
      expect(rest.body).toMatchObject({ candidates: 3, without_consent: 1, next_run: 3, lead_ids: queue.slice(FOLLOWUP_LEADS_PER_RUN) });
    });

    it('заявку вела прежняя очередь: менеджеру — «отправляла», а не «получили»; новая доставка считается отдельно', async () => {
      // До 11.12 очередь повышала `followup_count` и дописывала компанию в
      // список на каждую отправку — дошла она или нет. По таким заявкам
      // «получили компаний: N» говорить нечем.
      const companies = (await reachable()).map((c) => c.key);
      const [last, ...sentBefore] = companies;
      const all = await everyone();
      const old = await lead('Прежняя очередь: отправляли всем', 'new', '5 hours', {
        sourceData: { interests: ['hiking'], notified_operators: all, followup_count: 4 },
      });
      const mid = await lead('Прежняя очередь: одна компания осталась', 'ai_qualified', '4 hours', {
        sourceData: { interests: ['hiking'], notified_operators: all.filter((key) => key !== last), followup_count: sentBefore.length },
      });

      const { body } = await callFollowup();
      expect(body).toMatchObject({ processed: 2, escalated_to_admin: 1, no_operator_found: 1 });
      const alerts = await managerAlerts();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]!.stub).toContain(old);
      for (const words of [alerts[0]!.text, alerts[0]!.stub]) {
        expect(words).toContain('Раньше очередь отправляла заявку компаниям: 4 — дошло ли сообщение, тогда не записывалось. Её никто не взял.');
        expect(words).not.toContain('получили компаний');
      }

      // Оставшейся компании сообщение дошло: «дошло» начинается с единицы, «отправляли» растёт дальше.
      expect(await triedCompanies(mid)).toEqual([last]);
      const sd = (await stored(mid)).sd!;
      expect(sd).toMatchObject({ followup_count: sentBefore.length + 1, delivered_count: 1 });
      expect((sd.notified_operators as string[]).at(-1)).toBe(last);

      // Через два часа и её некому предложить: менеджеру — оба счёта, каждый своими словами.
      await nextRun([mid], '3 hours');
      vi.mocked((await import('@/lib/notifications/pd-alert')).sendPdAlert).mockClear();
      await callFollowup();
      const second = await managerAlerts();
      expect(second).toHaveLength(1);
      expect(second[0]!.text).toContain(
        `Сообщение о заявке получили компаний: 1. Раньше очередь отправляла заявку компаниям: ${sentBefore.length} — дошло ли сообщение, тогда не записывалось. Её никто не взял.`,
      );
    });

    // ── Дайджест и живость (П1, 11.12) ─────────────────────────────────────────

    it('дайджест в своём окне: уходит раз в камчатские сутки, отказ Telegram повторяется в следующем получасе, вне окна — пропуск', async () => {
      await lead('Без ответа', 'ai_qualified', '3 hours');
      // Часы подменены только у приложения (окно, аренда, отметки журнала):
      // запросы дайджеста с NOW() базы на исход не влияют.
      const real = new Date();
      const [y, m, d] = [real.getUTCFullYear(), real.getUTCMonth(), real.getUTCDate()];
      // 09:00–12:00 по Камчатке — это 21:00–24:00 UTC предыдущих суток.
      const utc = (dayOffset: number, hour: number, minute: number) => new Date(Date.UTC(y, m, d + dayOffset, hour, minute));
      const kamchatkaDay = (dayOffset: number) => new Date(Date.UTC(y, m, d + dayOffset)).toISOString().slice(0, 10);

      let telegramAccepts = true;
      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        if (!telegramAccepts) return new Response('{"ok":false}', { status: 502 });
        if (body.text) sent.push(body.text);
        return new Response('{"ok":true}', { status: 200 });
      });
      const digests = () => sent.filter((t) => t.includes('Дайджест TourHab')).length;
      const prevToken = process.env.TELEGRAM_BOT_TOKEN;
      const prevChat = process.env.TELEGRAM_CHAT_ID;
      process.env.TELEGRAM_BOT_TOKEN = 'test-token';
      process.env.TELEGRAM_CHAT_ID = '1';
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/digest/route');
      const callAt = async (at: Date) => {
        vi.setSystemTime(at);
        const res = await GET(new NextRequest('http://localhost/api/cron/digest', {
          headers: { authorization: `Bearer ${CRON_SECRET}` },
        }));
        return { status: res.status, body: await res.json() as Record<string, unknown> };
      };
      /** Строки журнала дайджеста: пропуски пишутся «выстрелил и забыл», поэтому ждём нужное число. */
      const journal = async (expected: number) => {
        const read = () => pool.query<{ status: string; metadata: Record<string, unknown> | null }>(
          `SELECT status, metadata FROM agent_run_history WHERE agent_id = 'digest' ORDER BY started_at`,
        );
        let rows = (await read()).rows;
        for (let i = 0; i < 40 && rows.length < expected; i++) {
          await new Promise((r) => setTimeout(r, 50));
          rows = (await read()).rows;
        }
        return rows;
      };

      // Утренняя сводка ядра пишет в тот же журнал такую же отметку дня под своим
      // именем. Чужая отметка дайджест заявок не гасит (перепроверка 11.12).
      const { KERNEL_DIGEST_AGENT_ID } = await import('@/lib/agents/kernel-digest');
      await pool.query(
        `INSERT INTO agent_run_history (agent_id, status, started_at, ended_at, duration_ms, items_processed, metadata)
         VALUES ($1, 'success', NOW(), NOW(), 10, 0, $2::jsonb)`,
        [KERNEL_DIGEST_AGENT_ID, JSON.stringify({ digest_date: kamchatkaDay(1), delivered: true })],
      );

      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        // 09:10 по Камчатке: Telegram не принял — «не отправлено», отметки дня нет.
        telegramAccepts = false;
        const refused = await callAt(utc(0, 21, 10));
        expect(refused).toMatchObject({ status: 502, body: { ok: false, error: 'Telegram не принял дайджест' } });
        expect(await journal(1)).toMatchObject([{ status: 'failed', metadata: { digest_date: kamchatkaDay(1), delivered: false } }]);

        // Тот же получас: окно аренды занято — второй планировщик работу не повторяет.
        telegramAccepts = true;
        const held = await callAt(utc(0, 21, 20));
        expect(held.body).toMatchObject({ skipped: 'lease_held', agent_id: 'digest' });
        expect(digests()).toBe(0);

        // Следующий получас окна: дайджест уходит, отметка дня ложится.
        const delivered = await callAt(utc(0, 21, 40));
        expect(delivered).toMatchObject({ status: 200, body: { ok: true, leadsNew: 1, analysis: 'ok' } });
        expect(digests()).toBe(1);
        expect((await journal(2)).at(-1)).toMatchObject({
          status: 'success', metadata: { digest_date: kamchatkaDay(1), delivered: true, leads_new: 1, analysis: 'ok' },
        });

        // Ещё получас: за эту камчатскую дату уже отправлено — второй раз не шлём.
        const again = await callAt(utc(0, 22, 10));
        expect(again).toMatchObject({ status: 200, body: { ok: true, skipped: 'already_sent', digest_date: kamchatkaDay(1) } });
        expect(digests()).toBe(1);

        // 14:10 по Камчатке: вне окна. Супервизор стучится круглые сутки.
        const outside = await callAt(utc(1, 2, 10));
        expect(outside).toMatchObject({ status: 200, body: { ok: true, skipped: 'outside_window' } });
        expect(digests()).toBe(1);
        expect((await journal(4)).slice(2).map((r) => r.metadata?.skip_reason)).toEqual(['already_sent', 'outside_window']);

        // Следующие камчатские сутки — новый дайджест.
        const nextDay = await callAt(utc(1, 21, 10));
        expect(nextDay).toMatchObject({ status: 200, body: { ok: true, analysis: 'ok' } });
        expect(digests()).toBe(2);
        expect((await journal(5)).at(-1)).toMatchObject({ status: 'success', metadata: { digest_date: kamchatkaDay(2), delivered: true } });
      } finally {
        vi.useRealTimers();
        fetchSpy.mockRestore();
        errors.mockRestore();
        if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevToken;
        if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevChat;
        await pool.query(`DELETE FROM agent_run_history WHERE agent_id = $1`, [KERNEL_DIGEST_AGENT_ID]);
      }
    });

    // Слово владельца 29.12: люди отдельно от роботов, прошедшие сутки вместо
    // «сегодня», из туров — только пробел расписания в сезон.
    it('дайджест: сутки по Камчатке, люди без роботов и своих, туры без дат — только с витрины и в сезон', async () => {
      const { digestPeriod } = await import('@/lib/leads/daily-digest');
      const { shiftDate, kamchatkaDate } = await import('@/lib/analytics/kamchatka-day');
      const { callAIWithModelDirect } = await import('@/lib/ai/providers');
      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/cron/digest/route');
      const period = digestPeriod(new Date());
      const today = kamchatkaDate(new Date());
      const sec = (from: Date, n: number) => new Date(from.getTime() + n * 1000);
      const sent: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        sent.push((JSON.parse(String(init?.body ?? '{}')) as { text?: string }).text ?? '');
        return new Response('{"ok":true}', { status: 200 });
      });
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const prev = { t: process.env.TELEGRAM_BOT_TOKEN, c: process.env.TELEGRAM_CHAT_ID };
      Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '1' });
      const run = async () => {
        sent.length = 0;
        vi.mocked(callAIWithModelDirect).mockClear();
        const res = await GET(new NextRequest('http://localhost/api/cron/digest?force=1', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
        expect(res.status).toBe(200);
        const body = await res.json() as { toursNoSlots: number | null };
        return { message: sent[0]!, total: body.toursNoSlots };
      };
      const tourIds: string[] = [];
      try {
        await pool.query(`DELETE FROM page_views`);
        const before = await run();
        // Ни один запрос не упал: «не прочитано» на живой схеме — это ошибка в SQL.
        expect(errors.mock.calls.flat().filter((x) => String(x).includes('не прочитано'))).toEqual([]);
        expect(before.message).not.toContain('не прочитано');

        const view = (hash: string, at: Date, o: { bot?: boolean; self?: boolean; dwell?: number; ip?: string; ref?: string } = {}) => pool.query(
          `INSERT INTO page_views (path, referrer, visitor_hash, session_id, is_bot, is_self, client_beacon, dwell_ms, ip_hash, created_at)
           VALUES ('/places', $1, $2, $3, $4, $5, TRUE, $6, $7, $8)`,
          [o.ref ?? null, hash, `${hash}-${at.getTime()}`, o.bot ?? false, o.self ?? false, o.dwell ?? null, o.ip ?? null, at],
        );
        await view('chelovek-1', sec(period.dayFrom, 0), { ref: 'https://ya.ru/', dwell: 45_000 });
        await view('chelovek-1', sec(period.dayFrom, 60), { ref: 'https://ya.ru/', dwell: 2_000 });
        await view('chelovek-2', sec(period.to, -1), { ref: 'https://ya.ru/', dwell: 3_000 });
        await view('robot', sec(period.dayFrom, 100), { bot: true });
        await view('svoj', sec(period.dayFrom, 100), { self: true });
        // Три пустых захода с одного адреса — подозрительный повтор, не человек.
        for (const n of [1, 2, 3]) await view(`povtor-${n}`, sec(period.dayFrom, 200 + n), { ip: 'adres' });
        // Вчерашняя полночь и сегодняшнее утро в сутки не входят; первый — в неделю.
        await view('ranshe', sec(period.dayFrom, -1), { ref: 'https://ya.ru/' });
        await view('segodnya', sec(period.to, 1), { ref: 'https://ya.ru/' });
        await view('davno', sec(period.weekFrom, -1), { ref: 'https://ya.ru/' });

        const leadAt = async (at: Date, self: boolean) => pool.query(
          `INSERT INTO leads (name, phone, status, is_self, created_at) VALUES ('Гость', '+79000000000', 'contacted', $1, $2)`, [self, at]);
        await leadAt(sec(period.dayFrom, 10), false);
        await leadAt(sec(period.dayFrom, 10), true);
        await leadAt(sec(period.dayFrom, -10), false);
        await leadAt(sec(period.to, 10), false);

        const { rows: [op] } = await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'op-p1'`);
        const tour = async (title: string, o: { from?: number; to?: number; kind?: string; published?: boolean; date?: number } = {}) => {
          const d = (n?: number) => (n === undefined ? null : shiftDate(today, n));
          const { rows: [t] } = await pool.query<{ id: string }>(
            `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours, season_start, season_end, schedule_kind)
             VALUES ($1, $2, 1000, 10, TRUE, $3, 'hiking', 'easy', 8, $4, $5, $6) RETURNING id::text AS id`,
            [op!.id, title, o.published ?? true, d(o.from), d(o.to), o.kind ?? null],
          );
          tourIds.push(t!.id);
          if (o.date !== undefined) {
            await pool.query(`INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2, 5)`, [t!.id, d(o.date)]);
          }
        };
        await tour('Летний', { from: 150, to: 250 });
        await tour('Кончился', { from: -90, to: -1 });
        await tour('Снят с витрины', { from: -10, to: 60, published: false });
        await tour('Любой день', { from: -10, to: 60, kind: 'any_day' });
        await tour('Любой день, сезон не записан', { kind: 'any_day' });
        await tour('С датой', { from: -10, to: 60, date: 7 });
        await tour('Без сезона, даты летом', { date: 150 });
        await tour('Пробел в сезоне', { from: -10, to: 60, date: 45 });
        await tour('Без сезона и дат');

        const after = await run();
        expect(after.message).toContain('Люди за сутки: 2, из них дольше 10 секунд на странице — 1');
        expect(after.message).toContain('Люди за неделю: 3, из них дольше 10 секунд на странице — 1');
        expect(after.message).toContain('Роботы за неделю: просмотров — 4; ваши и сотрудников — 1');
        expect(after.message).toContain('Лиды: 1 за сутки / 2 за неделю');
        expect(after.total! - before.total!).toBe(2);
        const line = after.message.split('\n').find((l) => l.startsWith('В сезоне, но без свободных дат'))!;
        expect(line).toContain('Без сезона и дат (Оператор П1), Пробел в сезоне (Оператор П1)');
        expect(line).not.toMatch(/Летний|Кончился|Снят с витрины|Любой день|С датой|даты летом/);
      } finally {
        fetchSpy.mockRestore();
        errors.mockRestore();
        if (prev.t === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prev.t;
        if (prev.c === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prev.c;
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id::text = ANY($1::text[])`, [tourIds]);
        await pool.query(`DELETE FROM operator_tours WHERE id::text = ANY($1::text[])`, [tourIds]);
        await pool.query(`DELETE FROM page_views`);
      }
    });

    it('дверь живости: «последний прогон» дайджеста и очереди — прогон с работой, а не пропуск', async () => {
      const run = (agent: string, status: string, ago: string, metadata: object | null) => pool.query(
        `INSERT INTO agent_run_history (agent_id, status, started_at, ended_at, duration_ms, items_processed, metadata)
         VALUES ($1, $2, NOW() - $3::interval, NOW() - $3::interval, 10, 0, $4::jsonb)`,
        [agent, status, ago, metadata === null ? null : JSON.stringify(metadata)],
      );
      // Дайджест ушёл 26 часов назад; с тех пор супервизор стучался, и роут писал пропуски.
      await run('digest', 'success', '26 hours', { digest_date: '2026-12-10', delivered: true });
      await run('digest', 'success', '3 hours', { skip_reason: 'outside_window' });
      await run('digest', 'success', '5 minutes', { skip_reason: 'already_sent', digest_date: '2026-12-10' });
      // Очередь: у прогона без находок `metadata` бывает пустым — это тоже прогон.
      await run('leads-followup', 'partial', '200 minutes', { undelivered: 2 });
      await run('leads-followup', 'success', '100 minutes', null);

      const { NextRequest } = await import('next/server');
      const { GET } = await import('@/app/api/admin/agents/liveness/route');
      const external = async () => {
        adminGate.open = true;
        try {
          const res = await GET(new NextRequest('http://localhost/api/admin/agents/liveness'));
          expect(res.status).toBe(200);
          const body = await res.json() as { outside: { external: Array<Record<string, unknown>> } };
          return (endpoint: string) => body.outside.external.find((e) => e.endpoint === `/api/cron/${endpoint}`)!;
        } finally {
          adminGate.open = false;
        }
      };
      const near = (value: unknown, minutes: number) => {
        expect(value).toBeGreaterThanOrEqual(minutes - 1);
        expect(value).toBeLessThanOrEqual(minutes + 1);
      };

      let of = await external();
      // Не «5 минут назад, успех»: последние две строки дайджеста — пропуски.
      expect(of('digest')).toMatchObject({ agent_id: 'digest', last_status: 'success', expected_every_min: 1440, run_liveness: 'alive', liveness: 'unverifiable' });
      near(of('digest').minutes_since, 26 * 60);
      // Очередь раз в полчаса: сто минут тишины — «опоздал».
      expect(of('leads-followup')).toMatchObject({ agent_id: 'leads-followup', last_status: 'success', expected_every_min: 30, run_liveness: 'late' });
      near(of('leads-followup').minutes_since, 100);

      // Отказ отправки — тоже прогон с работой: о нём панель говорит, а не прячет за пропуском.
      await run('digest', 'failed', '20 minutes', { digest_date: '2026-12-11', delivered: false });
      of = await external();
      expect(of('digest')).toMatchObject({ last_status: 'failed', run_liveness: 'alive' });
      near(of('digest').minutes_since, 20);

      // Одни пропуски: прогона с работой не было — так и сказано.
      await pool.query(`DELETE FROM agent_run_history WHERE agent_id = 'digest' AND COALESCE(metadata->>'skip_reason', '') = ''`);
      of = await external();
      expect(of('digest')).toMatchObject({ last_run: null, last_status: null, minutes_since: null, run_liveness: 'never' });

      // Тихие часы: ночной пропуск очереди говорит «жив», но последним прогоном
      // с работой не становится — сбой прогона перед ним остаётся виден, а не
      // прячется за ночным «успехом» до утра (ревью 11.12).
      await run('leads-followup', 'failed', '40 minutes', { error: 'sqlstate=22007' });
      await run('leads-followup', 'success', '5 minutes', { quiet_hours: true, skip_reason: 'quiet_hours' });
      of = await external();
      expect(of('leads-followup')).toMatchObject({ last_status: 'failed', run_liveness: 'alive' });
      near(of('leads-followup').minutes_since, 40);
      // Ночь длиннее периода — очередь не «опоздала»: она стучится и молчит по правилу.
      await pool.query(`DELETE FROM agent_run_history WHERE agent_id = 'leads-followup'`);
      await run('leads-followup', 'success', '9 hours', { processed: 3 });
      await run('leads-followup', 'success', '10 minutes', { quiet_hours: true, skip_reason: 'quiet_hours' });
      of = await external();
      expect(of('leads-followup')).toMatchObject({ last_status: 'success', run_liveness: 'alive' });
      near(of('leads-followup').minutes_since, 9 * 60);

      // Без входа администратора дверь не отвечает.
      const closed = await GET(new NextRequest('http://localhost/api/admin/agents/liveness'));
      expect(closed.status).toBe(401);
    });

    it('lead_followups: по lost/contacted/cancelled/converted напоминание не уходит и закрывается skipped; по ai_qualified — уходит', async () => {
      const mk = async (status: string) => {
        const id = await lead(`F ${status}`, status, '2 days');
        await pool.query(
          `INSERT INTO lead_followups (lead_id, followup_type, scheduled_at, status) VALUES ($1::uuid, 'day1', NOW() - INTERVAL '1 hour', 'pending')`,
          [id],
        );
        return id;
      };
      const closed = [await mk('lost'), await mk('contacted'), await mk('cancelled'), await mk('converted')];
      const open = await mk('ai_qualified');
      // Заявку разбирает модель — напоминание ждёт конца разбора: не уходит и не закрывается.
      const processing = await mk('ai_processing');

      const { NextRequest } = await import('next/server');
      // Замок окна крона напоминаний (14.12): каждый вызов сцены — своё окно.
      await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'lead-followups'`);
      const { GET } = await import('@/app/api/cron/followups/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/followups', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
      expect(res.status).toBe(200);
      const body = await res.json() as { sent: number; skipped: number };
      expect(body).toMatchObject({ sent: 1, skipped: 4 });

      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      expect(vi.mocked(sendPdAlert)).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(vi.mocked(sendPdAlert).mock.calls[0]![0])).toContain(open);

      const { rows } = await pool.query<{ lead_id: string; status: string }>(`SELECT lead_id::text AS lead_id, status FROM lead_followups`);
      const st = new Map(rows.map((r) => [r.lead_id, r.status]));
      for (const id of closed) expect(st.get(id), id).toBe('skipped');
      expect(st.get(open)).toBe('sent');
      expect(st.get(processing)).toBe('pending');
    });

    it('lead_followups: заявку, которую прежняя очередь отдала менеджеру со «связались», напоминание не бросает; живое идёт раньше старых закрытых', async () => {
      // Прежняя очередь при передаче ставила `contacted` сама. С человеком
      // никто не говорил, и вид заявки обещает «менеджер свяжется» — напоминание
      // менеджеру по ней уходит, как до П1 (ревью 11.12).
      const remind = async (leadId: string, dueAgo: string) => pool.query(
        `INSERT INTO lead_followups (lead_id, followup_type, scheduled_at, status) VALUES ($1::uuid, 'day5', NOW() - $2::interval, 'pending')`,
        [leadId, dueAgo],
      );
      const legacy = await lead('Отдана прежней очередью', 'contacted', '3 days', { sourceData: { interests: ['hiking'], escalated_to_admin: true } });
      await remind(legacy, '2 hours');
      // Та же метка, но причина передачи записана (очередь П1) — «связались» ставил человек.
      const contactedByPerson = await lead('Связались после передачи', 'contacted', '3 days', {
        sourceData: { interests: ['hiking'], escalated_to_admin: true, escalated_reason: 'no_operators' },
      });
      await remind(contactedByPerson, '2 hours');
      // Двенадцать старых напоминаний по закрытым заявкам — до П1 они не выбирались и копились.
      const backlog: string[] = [];
      for (let i = 0; i < 12; i++) {
        const id = await lead(`Старая закрытая ${i}`, i % 2 === 0 ? 'converted' : 'cancelled', '40 days');
        await remind(id, `${30 + i} days`);
        backlog.push(id);
      }
      const live = await lead('Живая без ответа', 'ai_qualified', '3 days');
      await remind(live, '1 hour');

      const { REQUEST_STATUS_BY_LEAD_SQL, buildRequestView } = await import('@/lib/mcp/request-status');
      const view = buildRequestView((await pool.query(REQUEST_STATUS_BY_LEAD_SQL, [legacy])).rows[0], Date.now());
      expect(view.human).toBe('Заявка передана менеджеру Ведара для ручной обработки.');
      // Причину передачи вид читает из базы: «связались» после передачи П1 ставил человек.
      const personRow = (await pool.query(REQUEST_STATUS_BY_LEAD_SQL, [contactedByPerson])).rows[0];
      expect(personRow.lead_escalated_reason).toBe('no_operators');
      expect(buildRequestView(personRow, Date.now()).human).not.toBe('Заявка передана менеджеру Ведара для ручной обработки.');

      const { NextRequest } = await import('next/server');
      // Замок окна крона напоминаний (14.12): каждый вызов сцены — своё окно.
      await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'lead-followups'`);
      const { GET } = await import('@/app/api/cron/followups/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/followups', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
      expect(res.status).toBe(200);
      // Одного прогона хватает: живое и отданное менеджеру — первыми, закрытые — на остальные места.
      expect(await res.json()).toMatchObject({ processed: 10, sent: 2, skipped: 8 });
      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      const sentFor = vi.mocked(sendPdAlert).mock.calls.map((c) => JSON.stringify(c[0]));
      expect(sentFor).toHaveLength(2);
      expect(sentFor.some((t) => t.includes(live))).toBe(true);
      expect(sentFor.some((t) => t.includes(legacy))).toBe(true);
      const states = async () => new Map((await pool.query<{ lead_id: string; status: string }>(
        `SELECT lead_id::text AS lead_id, status FROM lead_followups`,
      )).rows.map((r) => [r.lead_id, r.status]));
      let st = await states();
      expect(st.get(live)).toBe('sent');
      expect(st.get(legacy)).toBe('sent');
      expect(backlog.filter((id) => st.get(id) === 'skipped')).toHaveLength(8);

      // Следующий прогон закрывает остальное; «связались» после передачи П1 — тоже закрыто, без сообщения.
      vi.mocked(sendPdAlert).mockClear();
      await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'lead-followups'`);
      const again = await GET(new NextRequest('http://localhost/api/cron/followups', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
      expect(await again.json()).toMatchObject({ processed: 5, sent: 0, skipped: 5 });
      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
      st = await states();
      expect(st.get(contactedByPerson)).toBe('skipped');
      expect(backlog.every((id) => st.get(id) === 'skipped')).toBe(true);
    });
  });
});

// ── Перепись пользы агентов (05.11): журнал прогонов кронов на схеме прода ──
//
// Крон добивки лидов — один из агентов, которых эта перепись судит; файл уже
// поднимает схему прода из шаблона, а бюджет pg-файлов CI исчерпан
// (pg-tests-run-in-ci), поэтому проверка живёт здесь, в своей базе.
// AGENT_RUNS_SQL (lib/agents/agents-value-census) исполняется на baseline +
// миграциях: make_interval с параметром, FILTER и агрегаты по колонкам 143 и
// 705 статикой не судятся. Посев — полезный, холостой (меряли — ноль), без
// меры (числа не названы) и старый прогон за окном.
withPg('перепись пользы агентов на схеме прода', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'agents_value_census_test');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query(
      `INSERT INTO agent_run_history (agent_id, status, started_at, ended_at, items_processed, items_created, llm_calls, estimated_cost_usd) VALUES
         ('probe-useful', 'success', NOW() - interval '1 day', NOW() - interval '1 day', 5, 1, 2, 0.25),
         ('probe-useful', 'failed',  NOW() - interval '2 day', NOW() - interval '2 day', NULL, NULL, NULL, NULL),
         ('probe-idle',   'success', NOW() - interval '1 day', NOW() - interval '1 day', 0, 0, NULL, NULL),
         ('probe-blind',  'success', NOW() - interval '1 day', NOW() - interval '1 day', NULL, NULL, NULL, NULL),
         ('probe-old',    'success', NOW() - interval '60 day', NOW() - interval '60 day', 9, 0, NULL, NULL)`,
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  it('исполняется и раскладывает полезного, холостого и без меры; старое за окном не считается', async () => {
    // Импорт внутри теста: модуль тянет пул приложения, и статический импорт
    // поднял бы его раньше, чем крон добивки выше задаёт DATABASE_URL.
    const { AGENT_RUNS_SQL, toStats, classifyAgentValue } = await import('@/lib/agents/agents-value-census');
    const { rows } = await pool.query(AGENT_RUNS_SQL, [30]);
    const by = new Map(rows.map((r) => [r.agent_id as string, toStats(r)]));
    const useful = by.get('probe-useful')!;
    expect(useful).toMatchObject({ runs: 2, ok: 1, failed: 1, productive_runs: 1, items_processed: 5, items_created: 1, llm_calls: 2, cost_usd: 0.25 });
    expect(useful.last_productive).not.toBeNull();
    expect(classifyAgentValue('probe-useful', useful)).toBe('productive');
    expect(classifyAgentValue('probe-idle', by.get('probe-idle')!)).toBe('idle');
    expect(classifyAgentValue('probe-blind', by.get('probe-blind')!)).toBe('unmeasured');
    expect(by.has('probe-old')).toBe(false);
  });

  it('книги расхода: сумма по агенту, строки без цены и без агента названы, старое за окном не считается', async () => {
    await pool.query(
      `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, agent_id, created_at) VALUES
         ('m', 10, 5, 15, 1.5,  'evo-judge', NOW() - interval '1 day'),
         ('m', 10, 5, 15, 1.25, 'evo-judge', NOW() - interval '2 day'),
         ('m', 10, 5, 15, NULL, 'evo-judge', NOW() - interval '2 day'),
         ('m', 10, 5, 15, 0.5,  NULL,        NOW() - interval '1 day'),
         ('m', 10, 5, 15, NULL, 'probe-unpriced', NOW() - interval '1 day'),
         ('m', 10, 5, 15, 9,    'evo-judge', NOW() - interval '60 day')`,
    );
    const { LLM_SPEND_SQL, toSpend } = await import('@/lib/agents/agents-value-census');
    const { rows } = await pool.query(LLM_SPEND_SQL, [30]);
    const by = new Map(rows.map((r) => [r.agent_id as string | null, toSpend(r)]));
    expect(by.get('evo-judge')).toEqual({ calls: 3, cost_usd: 2.75, unpriced_calls: 1 });
    expect(by.get(null)).toEqual({ calls: 1, cost_usd: 0.5, unpriced_calls: 0 });
    expect(by.get('probe-unpriced')).toEqual({ calls: 1, cost_usd: null, unpriced_calls: 1 });
  });

  it('книги по агенту и модели: модель — из route, дни — календарные, частые первыми, старое за окном не считается', async () => {
    const { LLM_SPEND_BY_MODEL_SQL, toModelSpend } = await import('@/lib/agents/agents-value-census');
    const { rows } = await pool.query(LLM_SPEND_BY_MODEL_SQL, [30]);
    const list = rows.map(toModelSpend);
    expect(list[0]).toMatchObject({ agent_id: 'evo-judge', model: 'm', calls: 3, cost_usd: 2.75, unpriced_calls: 1, days_active: 2 });
    expect(list.find((r) => r.agent_id === null)).toMatchObject({ model: 'm', calls: 1, days_active: 1 });
    expect(list.reduce((n, r) => n + r.calls, 0)).toBe(5);
    // Токены пары и верхняя граница (v4): кэш не сообщён — null, не ноль.
    expect(list[0]).toMatchObject({ prompt_tokens: 30, completion_tokens: 15, cache_read_tokens: null, upper_bound_calls: 0 });

    await pool.query(
      `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, cost_basis,
                                  agent_id, cache_read_tokens, created_at) VALUES
         ('deepseek:deepseek-v4-pro', 400, 50, 450, 0.2, 'model_catalog_cache_upper_bound', 'eval-x', 9000, NOW() - interval '1 day'),
         ('deepseek:deepseek-v4-pro', 600, 70, 670, 0.1, 'cost_table_fallback',             'eval-x', NULL, NOW() - interval '1 day')`,
    );
    const again = (await pool.query(LLM_SPEND_BY_MODEL_SQL, [30])).rows.map(toModelSpend);
    expect(again.find((r) => r.agent_id === 'eval-x')).toMatchObject({
      model: 'deepseek:deepseek-v4-pro', calls: 2,
      prompt_tokens: 1000, completion_tokens: 120, cache_read_tokens: 9000, upper_bound_calls: 1,
    });
  });

  // Вкладка «Деньги» страницы «Расходы AI» (07.11): окна 1/7/30 по агенту,
  // «дороже — выше, без цены — в конце», и сутки той же границей, что у крона
  // тревоги о бюджете (`created_at >= DATE_TRUNC('day', NOW())`). Строки
  // «сегодня» стоят на NOW() и на самой границе; строка за секунду до
  // полуночи в сутки не входит. Строки соседних тестов — сутки назад и
  // раньше, в «сегодня» не попадают никогда.
  it('книги для вкладки «Деньги»: окна по агенту, порядок по цене и граница суток', async () => {
    await pool.query(
      `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, agent_id, created_at) VALUES
         ('m', 10, 5, 15, 0.5,  'money-probe',    NOW()),
         ('m', 10, 5, 15, NULL, 'money-probe',    NOW()),
         ('m', 10, 5, 15, 1.0,  'money-probe',    NOW() - interval '3 day'),
         ('m', 10, 5, 15, 2.0,  'money-probe',    NOW() - interval '20 day'),
         ('m', 10, 5, 15, 9,    'money-probe',    NOW() - interval '40 day'),
         ('m', 1, 1, 2,   0.25, 'money-edge',     DATE_TRUNC('day', NOW())),
         ('m', 1, 1, 2,   NULL, 'money-edge',     DATE_TRUNC('day', NOW())),
         ('m', 1, 1, 2,   0.01, 'money-edge',     DATE_TRUNC('day', NOW()) - interval '1 second'),
         ('m', 1, 1, 2,   NULL, 'money-unpriced', NOW() - interval '2 day')`,
    );
    const { AGENT_SPEND_SQL, toAgentSpend, SPEND_TODAY_SQL, toSpendToday } = await import('@/lib/ai/model-spend');

    const list = (await pool.query(AGENT_SPEND_SQL)).rows.map(toAgentSpend);
    expect(list[0]).toEqual({
      agent_id: 'money-probe', label: 'money-probe',
      d1: { calls: 2, tokens: 30, cost_usd: 0.5, unknown_cost_calls: 1 },
      d7: { calls: 3, tokens: 45, cost_usd: 1.5, unknown_cost_calls: 1 },
      d30: { calls: 4, tokens: 60, cost_usd: 3.5, unknown_cost_calls: 1 },
    });
    // Без единой цены — в конце, и цена у них «не посчитана», а не ноль.
    const firstUnpriced = list.findIndex((a) => a.d30.cost_usd === null);
    expect(list[firstUnpriced]).toBeDefined();
    expect(list.slice(firstUnpriced).every((a) => a.d30.cost_usd === null)).toBe(true);
    expect(list.find((a) => a.agent_id === 'money-unpriced')?.d30).toEqual({ calls: 1, tokens: 2, cost_usd: null, unknown_cost_calls: 1 });

    const today = toSpendToday((await pool.query(SPEND_TODAY_SQL)).rows[0]);
    const { rows: [{ d }] } = await pool.query(`SELECT DATE_TRUNC('day', NOW()) AS d`);
    expect(today).toEqual({ since: (d as Date).toISOString(), calls: 4, cost_usd: 0.75, unpriced_calls: 2 });
  });
});
