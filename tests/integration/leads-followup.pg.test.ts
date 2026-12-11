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
import { PD_CONSENT_CARRIER_VERSION, PD_CONSENT_RENTAL_VERSION } from '@/lib/legal/pd-consent';
import { createTestDatabase } from '../helpers/pg-schema';

vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'test' })),
}));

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

withPg('крон добивки лидов на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  const ids = { l1: '', l2: '', l3: '', l4: '', l5: '', l6: '', l7: '', l8: '', l9: '' };

  // С П1 (11.12) добивка берёт аренду окна на 30 минут: тесты зовут крон по несколько раз
  // подряд, и каждый вызов — «новое окно». Сама аренда проверена в cron-lease.test.ts.
  beforeEach(async () => {
    if (pool) await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'leads-followup'`);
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
    ids.l1 = await lead('Без адресата', null, '3 hours', { interests: ['hiking'] });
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

    // Ровно одно сообщение — оператору A, и в нём лид без адресата.
    expect(send).toHaveBeenCalledTimes(1);
    const params = send.mock.calls[0][0];
    expect(params.to?.maxChatId).toBe(A_MAX_CHAT);
    expect(params.text).toContain('Без адресата');
    expect(params.text).not.toContain('Заказчик машины');
    expect(params.text).not.toContain('Заявка на тур Б');
    expect(params.text).not.toContain('Машина удалённого');
    expect(params.text).not.toContain('Арендатор машины');
    expect(params.text).not.toContain('Прокат удалённого');
    expect(params.text).not.toContain('Widget: mestechko');
    expect(params.text).not.toContain('Поездка менеджеру');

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

    it('крон health: «лидов без обработки > 6ч» — только настоящие заявки', async () => {
      const n = await countWithAndWithout(`status = 'new' AND created_at < NOW() - INTERVAL '6 hours'`);
      // Предпосылки: псевдолиды в окне есть, а настоящих больше порога (3),
      // так что тревога обязана прозвучать — и назвать именно их число.
      expect(n.total - n.honest).toBe(2);
      expect(n.honest).toBeGreaterThan(3);

      const { checkDB } = await import('@/app/api/cron/health/route');
      const issues = await checkDB();
      const leadIssues = issues.filter((i) => i.text.includes('лидов без обработки'));
      expect(leadIssues.map((i) => i.text)).toEqual([
        `${n.honest} лидов без обработки > 6ч (leads-followup?)`,
      ]);
    });

    it('команда /health админ-бота считает так же, как крон health', async () => {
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
      const report = sent.find((t) => t.includes('БД:'));
      expect(report).toBeDefined();
      expect(report).toContain(`${n.honest} лидов без обработки > 6ч`);
      expect(report).not.toContain('Не смог проверить лиды');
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
    const ins = async (name: string, status: string, sd: object) => (await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ($1, '+79990003344', 'тест', $2, $3, $4::jsonb, NOW() - INTERVAL '3 hours') RETURNING id::text AS id`,
      [name, status, opB, JSON.stringify(sd)],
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
    const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
    const send = vi.mocked(sendPdAlert);
    send.mockClear();
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res.status).toBe(200);
    const sentGroup = send.mock.calls.map((c) => c[0]).filter((p) => p.text.includes('Группа 24 отказ'));
    expect(sentGroup).toHaveLength(1);
    expect(sentGroup[0]!.to?.maxChatId).toBe('7000077');
    const sentNoSeats = send.mock.calls.map((c) => c[0]).filter((p) => p.text.includes('Группа 24 нет мест'));
    expect(sentNoSeats.map((p) => p.to?.maxChatId)).toEqual(['7000077']);
    const sentQualified = send.mock.calls.map((c) => c[0]).filter((p) => p.text.includes('Группа 24 разобрана ИИ'));
    expect(sentQualified.map((p) => p.to?.maxChatId)).toEqual(['7000077']);
    expect(send.mock.calls.some((c) => c[0].text.includes('Группа 24 разбор идёт'))).toBe(false);
    expect(sentGroup[0]!.text).toContain('24 чел., 2099-07-15 — исполнитель выбранного тура не смог взять всю группу');
    expect(send.mock.calls.some((c) => ['Группа 24 тишина', 'Обычная с отказом', 'Группа 24 перенесла дату', 'Группа 24 погода']
      .some((name) => c[0].text.includes(name)))).toBe(false);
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
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Лид жребия', '+79990005566', 'тест', 'new', NULL, $1::jsonb, NOW() - INTERVAL '3 hours') RETURNING id::text AS id`,
      [JSON.stringify({ source: 'mcp', interests: ['lot_probe'] })],
    )).rows[0]!.id;

    const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
    const send = vi.mocked(sendPdAlert);
    send.mockClear();
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/cron/leads-followup/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res.status).toBe(200);

    // Прогон мог перейти полночь по Камчатке: победитель — по дню до или после.
    const winners = new Set([winner.chat, pickNextOperator(made, offerOrderDay())!.chat]);
    const sent = send.mock.calls.map((c) => c[0]).filter((x) => x.text.includes('Лид жребия'));
    expect(sent).toHaveLength(1);
    expect(winners.has(String(sent[0]!.to?.maxChatId))).toBe(true);
    const st = await pool.query<{ notified: string[] }>(`SELECT source_data->'notified_operators' AS notified FROM leads WHERE id = $1`, [lead]);
    expect(st.rows[0]!.notified).toHaveLength(1);
    expect(made.find((o) => o.slug === st.rows[0]!.notified[0])?.chat).toBe(String(sent[0]!.to?.maxChatId));

    // Второй шаг добивки: уже получивший лид в жребии не участвует, следующий
    // — победитель среди остальных.
    await pool.query(`UPDATE leads SET source_data = source_data - 'last_followup' WHERE id = $1`, [lead]);
    send.mockClear();
    const rest = made.filter((o) => o.slug !== st.rows[0]!.notified[0]);
    await pool.query(`DELETE FROM cron_leases WHERE agent_id = 'leads-followup'`);
    const res2 = await GET(new NextRequest('http://localhost/api/cron/leads-followup', { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
    expect(res2.status).toBe(200);
    const second = send.mock.calls.map((c) => c[0]).filter((x) => x.text.includes('Лид жребия'));
    expect(second).toHaveLength(1);
    const seconds = new Set([pickNextOperator(rest, dayBefore)!.chat, pickNextOperator(rest, offerOrderDay())!.chat]);
    expect(seconds.has(String(second[0]!.to?.maxChatId))).toBe(true);
    expect(String(second[0]!.to?.maxChatId)).not.toBe(String(sent[0]!.to?.maxChatId));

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
    });

    /** Лид с заданным статусом и возрастом; `updatedAgo` — когда его в последний раз трогали. */
    const lead = async (
      name: string, status: string, age: string,
      opts: { updatedAgo?: string; sourceData?: object; operatorId?: string | null } = {},
    ): Promise<string> => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, updated_at, pd_consent_version)
         VALUES ($1, '+79990003344', 'тест', $2, $5, $3::jsonb, NOW() - $4::interval, NOW() - $6::interval, '2026-09-01') RETURNING id::text AS id`,
        [name, status, JSON.stringify(opts.sourceData ?? { interests: ['hiking'] }), age, opts.operatorId ?? null, opts.updatedAgo ?? age],
      );
      return r.rows[0].id;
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
        // Имя и телефон в ответ не идут.
        expect(JSON.stringify(body)).not.toMatch(/\+7999|A new|B ai_qualified/);
      }

      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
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

      const { sendPdAlert } = await import('@/lib/notifications/pd-alert');
      expect(vi.mocked(sendPdAlert)).toHaveBeenCalledTimes(2);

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
      let run = await pool.query<{ status: string; items_processed: number }>(
        `SELECT status, items_processed FROM agent_run_history WHERE agent_id = 'leads-followup'`,
      );
      for (let i = 0; i < 40 && run.rowCount === 0; i++) {
        await new Promise((r) => setTimeout(r, 50));
        run = await pool.query(`SELECT status, items_processed FROM agent_run_history WHERE agent_id = 'leads-followup'`);
      }
      expect(run.rows).toEqual([{ status: 'success', items_processed: 2 }]);

      // Второй вызов в том же получасе — окно занято: ничего не делает и отметки не пишет.
      vi.mocked(sendPdAlert).mockClear();
      const again = await callFollowup();
      expect(again.body.skipped).toBe('lease_held');
      expect(vi.mocked(sendPdAlert)).not.toHaveBeenCalled();
      expect((await pool.query(`SELECT 1 FROM agent_run_history WHERE agent_id = 'leads-followup'`)).rowCount).toBe(1);
    });

    it('эскалация: операторов не осталось — статус лида НЕ меняется, ложатся escalated_to_admin и escalated_at, повторно не добивается', async () => {
      // Все операторы файла уже получали эти заявки — следующего нет.
      const everyone = (await pool.query<{ slug: string }>(`SELECT slug FROM partners WHERE category = 'operator'`)).rows.map((r) => r.slug);
      const q = await lead('Q ai_qualified', 'ai_qualified', '3 hours', { sourceData: { interests: ['hiking'], notified_operators: everyone } });
      const n = await lead('N new', 'new', '4 hours', { sourceData: { notified_operators: everyone } });

      const { body } = await callFollowup();
      expect(body.escalated_to_admin).toBe(2);

      const { rows } = await pool.query<{ id: string; status: string; esc: string | null; esc_at: string | null }>(
        `SELECT id::text AS id, status, source_data->>'escalated_to_admin' AS esc, source_data->>'escalated_at' AS esc_at FROM leads`,
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(q)).toMatchObject({ status: 'ai_qualified', esc: 'true' });
      expect(byId.get(n)).toMatchObject({ status: 'new', esc: 'true' });
      expect(Number.isNaN(Date.parse(String(byId.get(q)?.esc_at)))).toBe(false);

      // Следующий прогон (новое окно): уже эскалированные добивка не берёт.
      await pool.query(`DELETE FROM cron_leases`);
      const { FOLLOWUP_LEADS_SQL, followupLeadsParams } = await import('@/lib/leads/followup-scope');
      const again = await pool.query(FOLLOWUP_LEADS_SQL, followupLeadsParams());
      expect(again.rowCount).toBe(0);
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

      const { NextRequest } = await import('next/server');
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
