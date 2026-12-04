/**
 * «Пульс Ведара» на настоящем PostgreSQL (этап 2.1, память и приговор).
 *
 * Судится то, что решает база, а мок ответил бы на любой SQL:
 *  - семь запросов блока и запрос памяти выполняются на настоящей схеме: ни
 *    одной таблицы или колонки мимо (42P01, 42703), ни одного вывода типов
 *    (42P08, 42883); пустые таблицы — честные нули или «без входа»;
 *  - память читает строки, записанные настоящим `logAgentRun`: две за одну
 *    дату — ранняя; `failed` и чужой агент не читаются; даты нет — снимка нет;
 *    пустой журнал — одна строка из NULL; jsonb проходит круг без порчи;
 *  - писатель: первый прогон за сутки пишет, второй — `already_today`; через
 *    семь дней блок видит этот снимок в колонке «7 дней назад».
 *  - петля самоулучшения (04.12): день последнего снимка читается тем же
 *    журналом — поздний успешный снимок «Пульса»; пустой журнал — «снимков
 *    нет», а не отказ.
 *
 * Своя база `vedar_pulse_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[vedar-pulse.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'vedar_pulse_test';
const DAY = 86_400_000;
/** 29.11 13:00 UTC — 30.11 01:00 по Камчатке (по UTC ещё 29.11); «тогда» — 23.11. */
const NOW = Date.parse('2026-11-29T13:00:00Z');

withPg('Пульс Ведара: память и чтение на настоящей схеме', () => {
  let pool: import('pg').Pool;
  let logAgentRun: typeof import('@/lib/agents/run-logger').logAgentRun;
  let pulseRead: typeof import('@/lib/agents/pulse/pulse-read');
  let memoryMod: typeof import('@/lib/agents/pulse/pulse-memory');
  let writer: typeof import('@/lib/agents/pulse/pulse-write');

  const snap = (date: string, kuzmich: number) => ({
    v: 1, pulse_date: date, measured_at: `${date}T00:30:00.000Z`,
    signals: { kuzmich: { primary: kuzmich, guard: 40 }, fruitless_agents: { code: '57014' } },
  });
  const run = (status: 'success' | 'failed', at: string, metadata: Record<string, unknown> | undefined, agent = 'vedar-pulse') =>
    logAgentRun({ agent_id: agent, status, started_at: new Date(at), duration_ms: 1000, items_processed: 1, metadata });
  const memoryFor = async (date: string) => {
    const r = await pool.query(memoryMod.PULSE_MEMORY_SQL, ['vedar-pulse', date]);
    return r.rows;
  };

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Две строки этапа 2.3 читаются из GitHub — проверка на базе в сеть не ходит.
    process.env.VEDAR_PULSE_GITHUB = 'off';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ({ logAgentRun } = await import('@/lib/agents/run-logger'));
    pulseRead = await import('@/lib/agents/pulse/pulse-read');
    memoryMod = await import('@/lib/agents/pulse/pulse-memory');
    writer = await import('@/lib/agents/pulse/pulse-write');
  });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('пустой журнал — одна строка из NULL; восемь запросов на настоящей схеме без отказов схемы', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    expect(await memoryFor('2026-11-23')).toEqual([{ first_date: null, last_at: null, past: null }]);

    const r = await pulseRead.readVedarPulse(NOW);
    const codes = r.unavailable.filter((u) => u.source !== 'hands' && u.source !== 'owner_github').map((u) => u.code);
    for (const bad of ['42P01', '42703', '42883', '42P08', 'compute_error']) expect(codes, bad).not.toContain(bad);
    expect(codes.every((c) => c === 'no_rows'), codes.join(',')).toBe(true);
    expect(r.unavailable.filter((u) => u.code === 'switched_off').map((u) => u.source).sort()).toEqual(['hands', 'owner_github']);
    expect(r.signals).toHaveLength(14);
    // Этап 2.2 на пустой базе: заявок за окно нет — «нет данных»; запросов мест,
    // отказов и замен нет — честный 0.
    expect(r.signals.find((s) => s.key === 'requests_unanswered')?.value).toBeNull();
    for (const k of ['seat_requests', 'refusals', 'refusal_replaced']) {
      expect(r.signals.find((s) => s.key === k)?.value?.primary, k).toBe(0);
    }
    // Правки туров на проверке на пустой базе — честный 0, а не «нет данных».
    expect(r.signals.find((s) => s.key === 'owner_tour_edits')?.value?.primary).toBe(0);
    expect(r.memory).toEqual({ state: 'read', past_date: '2026-11-23', first_date: null, last_snapshot_at: null });
    // Ноль событий у Кузьмича — число 0, а не «нет данных»; приговор — «рано».
    const kuz = r.signals.find((s) => s.key === 'kuzmich')!;
    expect(kuz.value?.primary).toBe(0);
    expect(kuz.past?.verdict).toMatchObject({ outcome: 'too_early', reason: 'memory_young' });
  });

  it('этап 2.2: судьба заявки — правила «без ответа» сторожа, окно 30 дней и 48 часов, отказы и замена', async () => {
    const q = (sql: string, params: unknown[] = []) => pool.query(sql, params);
    const one = async (sql: string, params: unknown[] = []) => (await q(sql, params)).rows[0] as { id: string };
    const partner = (await one(`INSERT INTO partners (name, category, contact) VALUES ('Пульс 2.2', 'operator', '{}') RETURNING id::text AS id`)).id;
    const other = (await one(`INSERT INTO partners (name, category, contact) VALUES ('Пульс 2.2 другая', 'operator', '{}') RETURNING id::text AS id`)).id;
    const tour = (await one(`INSERT INTO operator_tours (operator_id, title, base_price) VALUES ($1, 'Пульс тур', 5000) RETURNING id::text AS id`, [partner])).id;

    // Брони: в окне — «новая» (без ответа) и подтверждённая; моложе 48 часов и старше 30 дней — вне окна.
    const book = (status: string, age: string) => q(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, tourist_name, tourist_email, created_at)
       VALUES ($1::bigint, CURRENT_DATE + 10, 1, $2, 'Турист', 't@example.test', NOW() - $3::interval)`, [tour, status, age]);
    await book('new', '3 days');
    await book('confirmed', '3 days');
    await book('new', '1 hour');
    await book('new', '40 days');

    // Заявки: без ответа; с ответом хозяина в переписке; разобранная человеком; псевдолид виджета — не в счёт.
    const lead = async (status: string, age: string, extra = '') => (await one(
      `INSERT INTO leads (name, phone, comment, status, created_at${extra ? ', source_data' : ''})
       VALUES ($1, $2, 'пульс', $3, NOW() - $4::interval${extra ? ", $5::jsonb" : ''}) RETURNING id::text AS id`,
      extra ? ['Widget: чат', '', status, age, extra] : ['Анна', '+79990001122', status, age],
    )).id;
    await lead('new', '3 days');
    const answered = await lead('ai_qualified', '3 days');
    await q(`INSERT INTO request_messages (lead_id, author, door, body) VALUES ($1::uuid, 'owner', 'max', 'Ответ')`, [answered]);
    await lead('contacted', '3 days');
    await lead('new', '3 days', '{"type":"widget"}');

    // Жильё: без ответа хозяина и с ответом «свободно».
    const acc = (await one(`INSERT INTO accommodations (name, type, coordinates, contact_phone)
       VALUES ('Пульс дом', 'guesthouse', '{"lat":53.0,"lng":158.6}', '+70000000001') RETURNING id::text AS id`)).id;
    const stay = (age: string) => one(
      `INSERT INTO stay_requests (accommodation_id, check_in_date, check_out_date, guests, guest_name, guest_phone,
                                  pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version, created_at)
       VALUES ($1::uuid, CURRENT_DATE + 30, CURRENT_DATE + 32, 2, 'Гость', '+79990001133', NOW(), '203.0.113.9', 'site', 'v1',
               NOW() - $2::interval) RETURNING id::text AS id`, [acc, age]);
    await stay('3 days');
    const freeStay = (await stay('3 days')).id;
    await q(`UPDATE stay_requests SET owner_answer = 'free', owner_answered_at = NOW(), owner_answer_via = 'site' WHERE id = $1::uuid`, [freeStay]);
    // Хозяин ответил только в переписке — это ответ, как у напоминаний «Входящих» (Bugbot #4037).
    const chatStay = (await stay('3 days')).id;
    await q(`INSERT INTO request_messages (stay_request_id, author, door, body) VALUES ($1::uuid, 'owner', 'max', 'Свободно')`, [chatStay]);

    // Запросы мест за 7 дней: просрочен кроном; ждёт после срока; отказан (ответ); ждёт в срок. Девятидневный — вне окна.
    let seatDay = 20;
    const seat = (status: string, deadline: string, created: string, answered: boolean) => q(
      `INSERT INTO tour_seat_requests (tour_id, operator_id, tour_date, participants, tourist_name, tourist_phone,
         reply_channel, status_token_hash, deadline_at, pd_consent_at, status, created_at, answered_at)
       VALUES ($1::bigint, $2::uuid, CURRENT_DATE + $7::int, 2, 'Турист', '+79140007788', 'telegram',
               encode(sha256(gen_random_uuid()::text::bytea), 'hex'), NOW() + $4::interval, NOW(), $3,
               NOW() - $5::interval, CASE WHEN $6::boolean THEN NOW() END)`,
      [tour, partner, status, deadline, created, answered, seatDay++]);
    await seat('expired', '-1 hour', '3 hours', false);
    await seat('pending', '-1 hour', '3 hours', false);
    await seat('declined', '1 hour', '1 hour', true);
    await seat('pending', '1 hour', '1 hour', false);
    await seat('expired', '-1 hour', '9 days', false);

    // Отказы кнопкой: «отказ» с причиной «погода», «мест нет» без причины — это «нет мест»; «беру» — не отказ.
    const notice = async (answer: string, reason: string | null) => {
      const l = await lead('contacted', '1 day');
      const act = await one(`INSERT INTO lead_activity_log (lead_id, action, details) VALUES ($1::uuid, 'partner_answered', '{}'::jsonb) RETURNING id::text AS id`, [l]);
      await q(`INSERT INTO answer_notices (lead_id, activity_id, answer, decline_reason, state) VALUES ($1::uuid, $2::bigint, $3, $4, 'pending')`,
        [l, act.id, answer, reason]);
      return l;
    };
    await notice('decline', 'weather');
    await notice('no_seats', null);

    // Вопрос другим компаниям: по первой заявке одна компания взяла, человеку сообщили; по второй ответа нет.
    const asked1 = await lead('contacted', '1 day');
    const asked2 = await lead('contacted', '1 day');
    const ask = (l: string, p: string, answer: string | null, told: boolean) => q(
      `INSERT INTO other_offer_asks (lead_id, partner_id, tour_id, ask_date, people, asked_at, answer, answered_at, told_at, told_via)
       VALUES ($1::uuid, $2::uuid, $3::bigint, CURRENT_DATE + 20, 2, NOW() - INTERVAL '2 hours', $4,
               CASE WHEN $4::text IS NOT NULL THEN NOW() END, CASE WHEN $5::boolean THEN NOW() END,
               CASE WHEN $5::boolean THEN 'max' END)`,
      [l, p, tour, answer, told]);
    await ask(asked1, partner, 'decline', false);
    await ask(asked1, other, 'take', true);
    await ask(asked2, other, null, false);

    const r = await pulseRead.readVedarPulse(Date.now());
    const val = (k: string) => r.signals.find((s) => s.key === k)?.value;
    expect(r.unavailable.filter((u) => !['hands', 'owner_github', 'tour_seasons', 'park_status', 'partner_sites', 'fruitless_agents', 'client_errors', 'traffic'].includes(u.source))).toEqual([]);
    // Без ответа: бронь 1 из 2, заявки 1 из 3 (псевдолид не в счёт; заявки отказов и вопросов моложе 48 часов),
    // жильё 1 из 3 (ответ кнопкой и ответ в переписке — ответы).
    expect(val('requests_unanswered')).toEqual({
      primary: 3,
      parts: [
        { label: 'брони туров', value: 1 }, { label: 'заявки', value: 1 }, { label: 'жильё', value: 1 },
        { label: 'заявок за окно', value: 8 },
      ],
      guard: 8,
    });
    expect(val('seat_requests')).toEqual({
      primary: 2, parts: [{ label: 'запросов', value: 4 }, { label: 'ответили', value: 1 }], guard: 4,
    });
    expect(val('refusals')?.primary).toBe(2);
    expect(val('refusals')?.parts.filter((p) => p.value > 0)).toEqual([
      { label: 'Нет мест', value: 1 }, { label: 'Погода, безопасность', value: 1 },
    ]);
    expect(val('refusal_replaced')).toEqual({
      primary: 1, parts: [{ label: 'заявок спросили', value: 2 }, { label: 'человеку сообщили', value: 1 }],
    });

    // Утренняя сводка: первая строка о туристах на тех же данных (04.12). Новые
    // заявки — своим запросом; «без ответа», отказы и замена — запросами «Пульса».
    //  - за сутки: только бронь часовой давности. Заявки «день назад» созданы
    //    на миллисекунды раньше границы 24 часов и в сутки не входят;
    //  - за 7 дней: брони 3 (сорокадневная — нет), заявки 7 (псевдолид виджета —
    //    нет), жильё 3.
    const digest = await import('@/lib/agents/kernel-digest');
    const data = await digest.readKernelDigestData(new Date());
    expect(data.read_failures).not.toContain('туристы');
    expect(data.tourists).toEqual({
      day: { bookings: 1, leads: 0, stays: 0 },
      week: { bookings: 3, leads: 7, stays: 3 },
      unanswered: { open: 3, total: 8 },
      refusals: 2,
      replaced: { asked: 2, taken: 1 },
    });
    expect(digest.buildKernelDigest(data, new Date()).text.split('\n')[0]).toBe(
      'Туристы: заявок за сутки 1, за 7 дней 13 (брони туров 3, заявки 7, жильё 3). '
      + 'Без ответа дольше 48 часов: 3 из 8 за 30 дней. '
      + 'Отказов продавцов за 7 дней: 2; после отказа заявку взяла другая компания: 1 из 2.',
    );
    // Удалённая бронь — не заявка.
    await q(`UPDATE operator_bookings SET deleted_at = NOW() WHERE created_at > NOW() - INTERVAL '2 hours'`);
    expect((await digest.readKernelDigestData(new Date())).tourists).toMatchObject({
      day: { bookings: 0 }, week: { bookings: 2 },
    });
  });

  it('две записи за одну дату — ранняя; failed и чужой агент не читаются; jsonb без порчи', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id IN ('vedar-pulse', 'not-pulse')");
    expect(await run('success', '2026-11-22T13:10:00Z', snap('2026-11-23', 20))).toBe(true);
    expect(await run('success', '2026-11-22T14:10:00Z', snap('2026-11-23', 99))).toBe(true);
    // Отказ и чужой агент кончились раньше обеих записей успеха: сними фильтр по
    // статусу или агенту — и ранним взялся бы их снимок (55 или 77).
    expect(await run('failed', '2026-11-22T12:00:00Z', snap('2026-11-23', 55))).toBe(true);
    expect(await run('success', '2026-11-22T11:00:00Z', snap('2026-11-23', 77), 'not-pulse')).toBe(true);
    expect(await run('success', '2026-11-20T13:00:00Z', snap('2026-11-21', 5))).toBe(true);
    // Строка без даты снимка — не память.
    expect(await run('success', '2026-11-19T13:00:00Z', { note: 'без даты' })).toBe(true);

    const rows = await memoryFor('2026-11-23');
    expect(rows).toHaveLength(1);
    const mem = memoryMod.memoryReadOf(rows);
    expect(mem).toMatchObject({ state: 'read', first_date: '2026-11-21' });
    expect(mem.state === 'read' && mem.last_at).toBe('2026-11-22T14:10:01.000Z');
    expect(mem.state === 'read' && mem.past).toEqual(snap('2026-11-23', 20));
    expect(memoryMod.parseSnapshot(mem.state === 'read' ? mem.past : null)).toEqual(snap('2026-11-23', 20));

    // Даты нет — снимка нет, а память есть.
    const none = memoryMod.memoryReadOf(await memoryFor('2026-11-22'));
    expect(none).toMatchObject({ state: 'read', first_date: '2026-11-21', past: null });
    expect(memoryMod.pastSideOf('kuzmich', none, '2026-11-22').side).toMatchObject({ kind: 'absent', why: 'no_snapshot' });
  });

  it('этап 5: приговор по правке читает два снимка тем же журналом — ранний из двух, чужой агент и failed не в счёт', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id IN ('vedar-pulse', 'not-pulse')");
    const edits = await import('@/lib/agents/pulse/pulse-edits-read');
    // Влит 04.12 по Камчатке; «до» — снимок 04.12, «после» — 12.12.
    expect(await run('success', '2026-12-03T12:30:00Z', snap('2026-12-04', 20))).toBe(true);
    // Вторая запись за тот же день позже — не берётся; failed и чужой агент — тоже.
    expect(await run('success', '2026-12-03T14:00:00Z', snap('2026-12-04', 99))).toBe(true);
    expect(await run('failed', '2026-12-03T12:00:00Z', snap('2026-12-04', 55))).toBe(true);
    expect(await run('success', '2026-12-03T11:00:00Z', snap('2026-12-04', 77), 'not-pulse')).toBe(true);
    expect(await run('success', '2026-12-11T12:30:00Z', snap('2026-12-12', 3))).toBe(true);

    const claimed = [{ number: 4100, merged_date: '2026-12-04', keys: ['kuzmich' as const], unknown: [] }];
    const then = await edits.judgeClaimed(claimed, Date.parse('2026-12-12T02:00:00Z'));
    expect(then.state === 'read' && then.edits[0]).toMatchObject({
      pr: 4100, key: 'kuzmich',
      before: { date: '2026-12-04', primary: 20, guard: 40 },
      after: { date: '2026-12-12', primary: 3, guard: 40 },
      verdict: { outcome: 'better', reason: 'down_not_chance' },
    });
    expect(then.state === 'read' && then.tally).toEqual({ better: 1, not_better: 0, too_early: 0, cannot_check: 0 });

    // Заявок нет — база не читается, список пуст, это не отказ.
    expect(await edits.judgeClaimed([], Date.parse('2026-12-12T02:00:00Z'))).toMatchObject({ state: 'read', edits: [] });
    // Выключатель GitHub (он включён в этой проверке) — отказ с кодом, не пустой список.
    expect(await edits.fetchPulseEdits(Date.parse('2026-12-12T02:00:00Z'))).toEqual({ state: 'failed', code: 'switched_off' });
  });

  it('петля самоулучшения: день последнего снимка — поздний успешный; failed, чужой агент и строка без даты не в счёт', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id IN ('vedar-pulse', 'not-pulse')");
    const loopRead = await import('@/lib/agents/pulse/pulse-loop-read');
    // Пустой журнал — «снимков нет», а не отказ чтения: это разрыв на первом шаге.
    expect(await loopRead.readLastSnapshot()).toEqual({ date: null });

    expect(await run('success', '2026-11-26T12:30:00Z', snap('2026-11-27', 20))).toBe(true);
    expect(await run('success', '2026-11-27T12:30:00Z', snap('2026-11-28', 21))).toBe(true);
    // Позже по дате, но не память: отказ, чужой агент, строка без даты снимка.
    expect(await run('failed', '2026-11-29T12:30:00Z', snap('2026-11-30', 55))).toBe(true);
    expect(await run('success', '2026-11-29T12:40:00Z', snap('2026-11-30', 77), 'not-pulse')).toBe(true);
    expect(await run('success', '2026-11-29T12:50:00Z', { note: 'без даты' })).toBe(true);
    expect(await loopRead.readLastSnapshot()).toEqual({ date: '2026-11-28' });

    // 30.11 по Камчатке: последний снимок — за 28.11, двое суток назад → разрыв
    // на шаге 1. GitHub в этой проверке выключен: его шаги не прочитаны и
    // названы так, а не «живы».
    const loop = await loopRead.readPulseLoop(NOW);
    expect(loop.steps[0]).toMatchObject({ state: 'broken', words: 'последний снимок «Пульса» — за 28.11, это 2 дн. назад' });
    expect(loop.broken).toEqual([1]);
    expect(loop.unknown).toEqual([2, 3, 4, 5]);
    for (const n of [2, 3, 4, 5]) expect(loop.steps[n - 1].words, String(n)).toContain('switched_off');

    // Снимок за сегодня появился — первый шаг жив.
    expect(await run('success', '2026-11-29T13:00:00Z', snap('2026-11-30', 22))).toBe(true);
    expect((await loopRead.readPulseLoop(NOW)).steps[0].state).toBe('ok');
  });

  it('писатель: первый прогон за сутки пишет, второй — already_today; через неделю блок видит снимок', async () => {
    await pool.query("DELETE FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    const seen = await pulseRead.readVedarPulse(NOW);
    const first = await writer.rememberPulseIfDue(NOW);
    expect(first).toMatchObject({ state: 'written', pulse_date: '2026-11-30' });
    expect(await writer.rememberPulseIfDue(NOW + 3_600_000)).toEqual({ state: 'already_today', pulse_date: '2026-11-30' });
    const { rows } = await pool.query(
      "SELECT status, items_created, metadata->>'pulse_date' AS d FROM agent_run_history WHERE agent_id = 'vedar-pulse'");
    expect(rows).toEqual([{ status: 'success', items_created: 1, d: '2026-11-30' }]);

    const later = await pulseRead.readVedarPulse(NOW + 7 * DAY);
    expect(later.memory).toMatchObject({ state: 'read', past_date: '2026-11-30', first_date: '2026-11-30' });
    const kuz = later.signals.find((s) => s.key === 'kuzmich')!;
    expect(kuz.past).toMatchObject({ date: '2026-11-30', value: { primary: 0, guard: 0 } });
    // На пустой базе исходов нет ни тогда, ни сейчас: «не смог проверить», а не «лучше».
    expect(kuz.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'zero_input' });
    // Каждая строка через неделю видит ровно то, что блок показал в день записи:
    // число и пару — или код, с которым источник тогда не прочитался.
    const codeThen = new Map(seen.unavailable.map((u) => [u.source, u.code]));
    for (const s of seen.signals) {
      const past = later.signals.find((x) => x.key === s.key)!.past;
      if (s.value) expect(past?.value, s.key).toEqual({ primary: s.value.primary, guard: s.value.guard ?? null });
      else expect(past, s.key).toMatchObject({ value: null, missing: 'not_read', code: codeThen.get(s.key) });
    }
    expect(seen.unavailable.length).toBeGreaterThan(0);
  });
});
