/**
 * Числа суток в админке на настоящем PostgreSQL (слово владельца 22.10:
 * «нужна расшифровка по дням mcp кто звал чем интересовался при нажатии на
 * информационные кнопки с числами» и «в главной админской панели покажи
 * числа люди mcp и A2A и кол-во взаимодействий с Кузьмичем за сутки»).
 *
 * Судится то, что решает база, а мок ответил бы на любой SQL:
 *  - камчатские сутки: вызов в 23:59 по Камчатке — вчера, в 00:00 — сегодня;
 *  - люди: разные посетители без ботов и своих заходов;
 *  - MCP: без метки владельца и без проверок (соединение с mcp_clients по
 *    суточному ключу, как у числа на странице);
 *  - A2A: без чтения визитки, своих, реестра и проб — и SQL-правило совпадает
 *    с a2aAgentKind на тех же агентах;
 *  - Кузьмич: ответы по поверхностям, чужие записи журнала мимо;
 *  - отказ одного запроса — «не загрузилось» у одного числа, прочие стоят;
 *  - расшифровка MCP: программа, разных вызывающих, инструменты, темы,
 *    род вызова, исход, пропуск суток, хвост тем числом;
 *  - журнал ошибок прода: обрыв соединения узнаётся одинаково в SQL и в
 *    коде, в перепись ошибок, объектив эволюции и счёт сорванных броней не
 *    идёт (слово владельца 19.11 «1»);
 *  - попытки оценки Кузьмича: место под оценку отдаёт номер строки, исход
 *    пишется в неё же, перепись считает попытки по камчатским дням с исходами,
 *    строки до 19.11 — «не записан» (#3179, слово владельца 19.11 «1 да»);
 *  - утренняя сводка ядра (30.11): запреты и переходы за 24 часа, самая ранняя
 *    из двух записей стопа с одним ключом, траты двух суток стопа на их
 *    границе, отметка «отправлено» в журнале прогонов.
 *
 *  - итог ленты бюллетеней VONA в журнале прогона kvert-acc (#4541).
 *
 * Своя база `admin_day_counts_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { a2aAgentKind } from '@/lib/a2a/agent-kind';
import type { TranslationOutcome } from '@/lib/ai/translate-text';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[admin-day-counts.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'admin_day_counts_test';

// 22.10 23:00 по Камчатке. Сегодня — с 21.10 12:00 UTC, вчера — с 20.10 12:00 UTC.
const NOW = new Date('2026-10-22T11:00:00Z');
const TODAY_AT = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 21, 12 + h, m)).toISOString();
const YESTERDAY_AT = (h: number, m = 0) => new Date(Date.UTC(2026, 9, 20, 12 + h, m)).toISOString();

withPg('числа суток в админке', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Утренняя сводка читает петлю самоулучшения из GitHub — проверка на базе
    // в сеть не ходит: шаги GitHub названы непрочитанными (`switched_off`).
    process.env.VEDAR_PULSE_GITHUB = 'off';
    await pool.query('TRUNCATE page_views, mcp_tool_calls, mcp_clients, a2a_requests, ai_actions_log, a2a_dialogs, chat_sessions, tg_conversations CASCADE');

    const view = (at: string, hash: string, flags: { bot?: boolean; self?: boolean } = {}) =>
      pool.query(`INSERT INTO page_views (path, visitor_hash, created_at, is_bot, is_self) VALUES ('/', $1, $2, $3, $4)`,
        [hash, at, flags.bot ?? false, flags.self ?? false]);
    await view(TODAY_AT(0), 'vA');            // ровно полночь по Камчатке — сегодня
    await view(TODAY_AT(5), 'vA');
    await view(TODAY_AT(6), 'vB');
    await view(TODAY_AT(7), 'vBot', { bot: true });
    await view(TODAY_AT(8), 'vSelf', { self: true });
    await view(YESTERDAY_AT(23, 59), 'vC');   // 23:59 по Камчатке — вчера
    await view(YESTERDAY_AT(-1), 'vOld');     // позавчера — мимо

    // MCP: программа (суточный ключ), затем вызовы.
    const client = (hash: string, at: string, name: string | null, family: string | null) =>
      pool.query(`INSERT INTO mcp_clients (caller_hash, day, client_name, ua_family) VALUES ($1, ($2::timestamptz)::date, $3, $4)`,
        [hash, at, name, family]);
    const call = (hash: string, at: string, tool: string, o: { key?: string; value?: string; ok?: boolean; kind?: string; self?: boolean } = {}) =>
      pool.query(
        `INSERT INTO mcp_tool_calls (tool, ok, error_kind, caller_hash, created_at, is_self, arg_key, arg_value)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [tool, o.ok ?? true, o.kind ?? null, hash, at, o.self ?? false, o.key ?? null, o.value ?? null],
      );
    await client('hClaude', TODAY_AT(1), 'claude-ai', 'other');
    await call('hClaude', TODAY_AT(1), 'get_place_info', { key: 'name', value: 'Мутновский' });
    await call('hClaude', TODAY_AT(2), 'get_place_info', { key: 'name', value: 'Мутновский' });
    await call('hClaude', TODAY_AT(3), 'get_weather', { key: 'place', value: 'Эссо' });
    await call('hClaude', TODAY_AT(4), 'create_lead', { key: 'name', ok: false, kind: 'refused' });
    await client('hCursor', TODAY_AT(2), null, 'node');
    await call('hCursor', TODAY_AT(2), 'get_tours', { key: 'query', value: 'рыбалка' });
    await call('hCursor', TODAY_AT(2, 30), 'get_tours', { ok: false, kind: 'execution' });
    await client('hSmoke', TODAY_AT(3), 'vedar-deploy-smoke', 'node');
    await call('hSmoke', TODAY_AT(3), 'safety_status');
    await client('hOwner', TODAY_AT(4), 'claude-ai', 'other');
    await call('hOwner', TODAY_AT(4), 'get_tours', { self: true });
    await call('hAnon', TODAY_AT(5), 'get_volcano_status', { key: 'volcano', value: 'Ключевская' }); // клиента не знаем
    await client('hYest', YESTERDAY_AT(23, 59), 'claude-ai', 'other');
    await call('hYest', YESTERDAY_AT(23, 59), 'search', { key: 'query', value: 'медведи' });
    // Хвост тем: у одной программы вчера 13 разных тем.
    await client('hMany', YESTERDAY_AT(10), 'many-topics', 'other');
    for (let i = 0; i < 13; i++) await call('hMany', YESTERDAY_AT(10, i), 'get_place_info', { key: 'name', value: `Место ${i}` });

    // A2A.
    const a2a = (at: string, agent: string, o: { family?: string; op?: string; self?: boolean; hash?: string; errorCode?: string } = {}) =>
      pool.query(
        `INSERT INTO a2a_requests (created_at, binding, op, version, ok, error_code, agent, ua_family, caller_hash, is_self)
         VALUES ($1, 'jsonrpc', $2, '1.0', $7, $8, $3, $4, $5, $6)`,
        [at, o.op ?? 'SendMessage', agent, o.family ?? 'other', o.hash ?? `a-${agent}`, o.self ?? false, !o.errorCode, o.errorCode ?? null],
      );
    await a2a(TODAY_AT(1), 'TravelAgent/2.1', { hash: 'aX' });
    await a2a(TODAY_AT(2), 'TravelAgent/2.1', { hash: 'aX', op: 'GetTask' });
    await a2a(TODAY_AT(2), 'TravelAgent/2.1', { hash: 'aX', op: 'card' });
    await a2a(TODAY_AT(3), 'A2A-Registry-TaskProbe/1.0');
    await a2a(TODAY_AT(3), 'agent-probe/0.1');
    // Своя проверка по имени (перепись 12.11): в счёт внешних не идёт.
    await a2a(TODAY_AT(3), 'vedar-eval', { hash: 'aE' });
    await a2a(TODAY_AT(3), 'curl/8.5', { family: 'curl' });
    await a2a(TODAY_AT(4), 'OwnerAgent/1', { self: true });
    // Отказ клиенту по чёрному списку и пределу (lib/a2a/client-throttle, 13.12) — в сводку не идёт.
    await a2a(TODAY_AT(4), 'Oliver-World-Agent-Network', { op: 'invalid', hash: 'aO', errorCode: 'ClientBlocked' });
    await a2a(TODAY_AT(5), 'LoopBot', { hash: 'aL', errorCode: 'ClientRateLimited' });
    await a2a(YESTERDAY_AT(12), 'OtherAgent/1', { hash: 'aY' });

    // Кузьмич.
    const answer = (at: string, surface: string | null, action = 'kuzmich_answer') =>
      pool.query(`INSERT INTO ai_actions_log (action_type, metadata, created_at) VALUES ($1, $2::jsonb, $3)`,
        [action, JSON.stringify(surface ? { surface } : {}), at]);
    await answer(TODAY_AT(1), 'web');
    await answer(TODAY_AT(2), 'web-stream');
    await answer(TODAY_AT(3), 'telegram');
    await answer(TODAY_AT(4), null);
    await answer(TODAY_AT(5), 'web', 'kuzmich_post');
    await answer(YESTERDAY_AT(20), 'widget');
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end();
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('сводка суток: люди, MCP, A2A, Кузьмич — сегодня и вчера по Камчатке', async () => {
    const { readDaySummary } = await import('@/lib/analytics/day-summary');
    const s = await readDaySummary(NOW);
    expect({ today: s.today, yesterday: s.yesterday }).toEqual({ today: '2026-10-22', yesterday: '2026-10-21' });
    expect(s.people).toEqual({ ok: true, today: { visitors: 2, views: 3, bot_views: 1 }, yesterday: { visitors: 1, views: 1, bot_views: 0 } });
    // Внешние: claude-ai (4), node без имени (2), не представился (1); без смоука и своего.
    expect(s.mcp).toEqual({ ok: true, today: { calls: 7, callers: 3 }, yesterday: { calls: 14, callers: 2 } });
    expect(s.a2a).toEqual({ ok: true, today: { requests: 2, callers: 1 }, yesterday: { requests: 1, callers: 1 } });
    expect(s.kuzmich).toEqual({
      ok: true,
      today: { answers: 4, by_surface: { web: 1, 'web-stream': 1, telegram: 1, other: 1 } },
      yesterday: { answers: 1, by_surface: { widget: 1 } },
    });
  });

  it('сводка за 7 дней: последние 7 камчатских дней против 7 дней перед ними, и с какого дня учёт', async () => {
    const { readDaySummary } = await import('@/lib/analytics/day-summary');
    // Окна: 16.10–22.10 и 09.10–15.10. Края — секунда до полуночи и сама полночь по Камчатке.
    const rows: Array<[string, string]> = [
      ['2026-10-15T12:00:00Z', 'w1'], ['2026-10-15T11:59:59Z', 'w2'], ['2026-10-08T12:00:00Z', 'w3'], ['2026-10-08T11:59:59Z', 'w4'],
    ];
    for (const [at, hash] of rows) await pool.query(`INSERT INTO page_views (path, visitor_hash, created_at) VALUES ('/w', $1, $2)`, [hash, at]);
    try {
      const s = await readDaySummary(NOW, 7);
      expect({ today: s.today, yesterday: s.yesterday, days: s.days }).toEqual({ today: '2026-10-16', yesterday: '2026-10-09', days: 7 });
      // Сегодня vA, vB; вчера vC; позавчера vOld; и w1 в полночь 16.10.
      expect(s.people.ok && s.people.today.visitors).toBe(5);
      expect(s.people.ok && s.people.yesterday.visitors).toBe(2);
      expect(s.mcp).toEqual({ ok: true, today: { calls: 21, callers: 5 }, yesterday: { calls: 0, callers: 0 } });
      expect(s.starts).toMatchObject({ people: '2026-10-08', mcp: '2026-10-21', a2a: '2026-10-21', kuzmich: '2026-10-21' });
      expect((await readDaySummary(NOW)).starts).toBeUndefined();

      // Один отпечаток по обе стороны камчатской полуночи — по разу в каждые сутки: число за
      // период обязано равняться сумме суточных.
      await pool.query(`INSERT INTO page_views (path, visitor_hash, created_at) VALUES ('/w', 'vMid', '2026-10-18T11:59:00Z'), ('/w', 'vMid', '2026-10-18T12:01:00Z')`);
      const again = await readDaySummary(NOW, 7);
      expect(again.people.ok && again.people.today.visitors).toBe(7);

      // Запись старше отметки своих заходов: сравнивать можно только с 03.10.
      await pool.query(`INSERT INTO page_views (path, visitor_hash, created_at) VALUES ('/w', 'vPre', '2026-08-01T00:00:00Z')`);
      expect((await readDaySummary(NOW, 7)).starts?.people).toBe('2026-10-03');
    } finally {
      await pool.query(`DELETE FROM page_views WHERE path = '/w'`);
    }
  });

  it('выгрузка A2A по датам: границы дней камчатские, оба дня включительно', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin' }) }));
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/admin/analytics/a2a/export/route');
    try {
      for (const [at, agent] of [
        ['2026-09-09T11:59:59Z', 'DayBefore'], ['2026-09-09T12:00:00Z', 'FirstMoment'],
        ['2026-09-11T11:59:59Z', 'LastMoment'], ['2026-09-11T12:00:00Z', 'DayAfter'],
      ]) {
        await pool.query(
          `INSERT INTO a2a_requests (created_at, binding, op, version, ok, state, reject_code, agent, ua_family, caller_hash, context_key)
           VALUES ($1, 'rest', 'SendMessage', '1.0', TRUE, 'rejected', 'no_consent', $2, 'other', 'hash-secret', 'abcdefgh12345678')`, [at, agent]);
        await pool.query(
          `INSERT INTO a2a_dialogs (created_at, agent, ua_family, caller_hash, question, answer, state, client_ip, user_agent)
           VALUES ($1, $2, 'other', 'hash-secret', 'Вопрос; с точкой', 'Ответ', 'completed', '203.0.113.9', 'Raw/9.9 (secret)')`, [at, agent]);
      }
      for (const kind of ['requests', 'dialogs']) {
        const res = await GET(new NextRequest(`https://vedarai.ru/api/admin/analytics/a2a/export?kind=${kind}&from=2026-09-10&to=2026-09-11`));
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(res.headers.get('x-rows')).toBe('2');
        expect(text.indexOf('FirstMoment')).toBeLessThan(text.indexOf('LastMoment'));
        expect(text).toContain('2026-09-10 00:00:00');
        expect(text).toContain('2026-09-11 23:59:59');
        expect(text).not.toMatch(/DayBefore|DayAfter|hash-secret|203\.0\.113\.9|Raw\/9\.9|12345678/);
      }
    } finally {
      await pool.query(`DELETE FROM a2a_requests WHERE caller_hash = 'hash-secret'`);
      await pool.query(`DELETE FROM a2a_dialogs WHERE caller_hash = 'hash-secret'`);
      vi.doUnmock('@/lib/auth/middleware');
    }
  });

  it('выгрузка MCP по датам: род вызова тот же, что у чисел страницы, хэша в файле нет', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin' }) }));
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/admin/analytics/mcp/export/route');
    try {
      const res = await GET(new NextRequest('https://vedarai.ru/api/admin/analytics/mcp/export?from=2026-10-22&to=2026-10-22'));
      expect(res.status).toBe(200);
      const text = await res.text();
      const lines = text.split('\n').slice(1).map((l) => l.split(';'));
      expect(lines.map((c) => [c[0].slice(0, 13), c[1], c[3], c[4], c[7], c[8]])).toEqual([
        ['2026-10-22 01', 'claude-ai', 'внешний', 'get_place_info', 'Мутновский', 'выполнено'],
        ['2026-10-22 02', 'claude-ai', 'внешний', 'get_place_info', 'Мутновский', 'выполнено'],
        ['2026-10-22 02', 'node', 'внешний', 'get_tours', 'рыбалка', 'выполнено'],
        ['2026-10-22 02', 'node', 'внешний', 'get_tours', '', 'сбой'],
        ['2026-10-22 03', 'claude-ai', 'внешний', 'get_weather', 'Эссо', 'выполнено'],
        ['2026-10-22 03', 'vedar-deploy-smoke', 'проверка', 'safety_status', '', 'выполнено'],
        ['2026-10-22 04', 'claude-ai', 'внешний', 'create_lead', '', 'отказ'],
        ['2026-10-22 04', 'claude-ai', 'свой', 'get_tours', '', 'выполнено'],
        ['2026-10-22 05', 'не известно', 'внешний', 'get_volcano_status', 'Ключевская', 'выполнено'],
      ]);
      expect(text).not.toMatch(/hClaude|hCursor|hOwner|hAnon/);
    } finally {
      vi.doUnmock('@/lib/auth/middleware');
    }
  });

  it('A2A: правило SQL совпадает с a2aAgentKind на тех же агентах', async () => {
    const { A2A_EXTERNAL_PARAMS, a2aExternalSql } = await import('@/lib/a2a/agent-kind');
    const samples: Array<[string, string, boolean]> = [
      ['TravelAgent/2.1', 'other', false], ['A2A-Registry-TaskProbe/1.0', 'other', false],
      ['a2a-registry-smoke/1.0', 'other', false], ['agent-probe/0.1', 'other', false],
      ['TendleReview/1', 'other', false], ['curl/8.5', 'curl', false], ['OwnerAgent/1', 'other', true],
      ['Claude-User', 'browser', false],
      // Проверки по имени (перепись 12.11): образец ремесла их не узнаёт. Регистр не важен; похожее имя — не оно.
      ['vedar-eval', 'other', false], ['Vedar-Eval', 'other', false], ['vedar-evaluator', 'other', false],
      ['connectors-manager', 'node', false],
    ];
    const { rows } = await pool.query<{ i: number; ext: boolean }>(
      `SELECT v.i, ${a2aExternalSql('v', '$1', '$2', '$3')} AS ext
         FROM (SELECT * FROM jsonb_to_recordset($4::jsonb) AS x(i int, agent text, ua_family text, is_self boolean)) v
        ORDER BY v.i`,
      [...A2A_EXTERNAL_PARAMS, JSON.stringify(samples.map(([agent, ua_family, is_self], i) => ({ i, agent, ua_family, is_self })))],
    );
    expect(rows.map((r) => r.ext)).toEqual(samples.map(([a, f, self]) => a2aAgentKind(a, f, self) === 'external'));
    // Правило не выродилось: свой экзамен — проверка, чужое похожее имя — внешний.
    expect(a2aAgentKind('vedar-eval', 'other', false)).toBe('probe');
    expect(a2aAgentKind('Vedar-Eval', 'other', false)).toBe('probe');
    expect(a2aAgentKind('vedar-evaluator', 'other', false)).toBe('external');
  });

  it('отказ одного запроса — «не загрузилось» у одного числа, остальные стоят', async () => {
    const { readDaySummary } = await import('@/lib/analytics/day-summary');
    await pool.query('ALTER TABLE a2a_requests RENAME TO a2a_requests_gone');
    try {
      const s = await readDaySummary(NOW);
      expect(s.a2a).toEqual({ ok: false, error: 'не загрузилось' });
      expect(s.people.ok && s.mcp.ok && s.kuzmich.ok).toBe(true);
    } finally {
      await pool.query('ALTER TABLE a2a_requests_gone RENAME TO a2a_requests');
    }
  });

  it('расшифровка «внешних сегодня»: кто звал, сколько разных, какими инструментами, о чём', async () => {
    const { readMcpBreakdown } = await import('@/lib/mcp/day-breakdown');
    const b = await readMcpBreakdown({ origin: 'external', outcome: 'all', days: 1, skip: 0 }, NOW);
    expect({ from: b.from, to: b.to }).toEqual({ from: '2026-10-22', to: '2026-10-22' });
    expect(b.days).toHaveLength(1);
    const d = b.days[0];
    expect({ day: d.day, calls: d.calls, callers: d.callers }).toEqual({ day: '2026-10-22', calls: 7, callers: 3 });
    expect(d.clients.map((c) => [c.client, c.kind, c.calls, c.callers])).toEqual([
      ['claude-ai', 'представился', 4, 1],
      ['node', 'по заголовку', 2, 1],
      ['не представился', 'неизвестно', 1, 1],
    ]);
    const claude = d.clients[0];
    expect(claude.tools).toEqual([{ tool: 'get_place_info', calls: 2 }, { tool: 'create_lead', calls: 1 }, { tool: 'get_weather', calls: 1 }]);
    expect(claude.topics[0]).toEqual({ tool: 'get_place_info', key: 'name', value: 'Мутновский', n: 2 });
    expect(claude.topics).toContainEqual({ tool: 'create_lead', key: 'name', value: null, n: 1 });
    expect({ failures: claude.failures, refusals: claude.refusals }).toEqual({ failures: 0, refusals: 1 });
    expect(d.clients[1]).toMatchObject({ failures: 1, refusals: 0 });
    expect(d.clients.every((c) => c.origin === 'external')).toBe(true);
  });

  it('свои и проверки — отдельно и с родом; вчера — по пропуску суток; хвост тем — числом', async () => {
    const { readMcpBreakdown, TOPICS_PER_CLIENT } = await import('@/lib/mcp/day-breakdown');
    const own = await readMcpBreakdown({ origin: 'own', outcome: 'all', days: 1, skip: 0 }, NOW);
    expect(own.days[0].clients.map((c) => [c.client, c.origin])).toEqual([['claude-ai', 'self'], ['vedar-deploy-smoke', 'probe']]);
    const self = await readMcpBreakdown({ origin: 'self', outcome: 'all', days: 1, skip: 0 }, NOW);
    expect(self.days[0].clients.map((c) => c.client)).toEqual(['claude-ai']);

    const y = await readMcpBreakdown({ origin: 'external', outcome: 'all', days: 1, skip: 1 }, NOW);
    expect(y.days.map((d) => d.day)).toEqual(['2026-10-21']);
    const many = y.days[0].clients.find((c) => c.client === 'many-topics')!;
    expect(many.topics).toHaveLength(TOPICS_PER_CLIENT);
    expect(many.topics_more).toBe(13 - TOPICS_PER_CLIENT);
    expect(y.days[0].clients.find((c) => c.client === 'claude-ai')?.topics).toEqual([{ tool: 'search', key: 'query', value: 'медведи', n: 1 }]);

    const both = await readMcpBreakdown({ origin: 'external', outcome: 'all', days: 2, skip: 0 }, NOW);
    expect(both.days.map((d) => d.day)).toEqual(['2026-10-22', '2026-10-21']);
  });

  it('исход: сбои и отказы — каждый своим списком', async () => {
    const { readMcpBreakdown } = await import('@/lib/mcp/day-breakdown');
    const fail = await readMcpBreakdown({ origin: 'external', outcome: 'failure', days: 1, skip: 0 }, NOW);
    expect(fail.days[0].clients.map((c) => [c.client, c.tools])).toEqual([['node', [{ tool: 'get_tours', calls: 1 }]]]);
    const refused = await readMcpBreakdown({ origin: 'external', outcome: 'refusal', days: 1, skip: 0 }, NOW);
    expect(refused.days[0].clients.map((c) => [c.client, c.tools])).toEqual([['claude-ai', [{ tool: 'create_lead', calls: 1 }]]]);
  });

  it('роуты: без админа — отказ; неверный параметр — 400 словами', async () => {
    const { GET } = await import('@/app/api/admin/analytics/mcp/breakdown/route');
    const { NextRequest } = await import('next/server');
    const anon = await GET(new NextRequest('http://localhost/api/admin/analytics/mcp/breakdown?days=1'));
    expect([401, 403]).toContain(anon.status);
    const { GET: SUMMARY } = await import('@/app/api/admin/analytics/day-summary/route');
    const anonSummary = await SUMMARY(new NextRequest('http://localhost/api/admin/analytics/day-summary'));
    expect([401, 403]).toContain(anonSummary.status);
  });

  it('«Переписки»: у каждого разговора вход — сайт, виджет с партнёром, проверка, TG, A2A с агентом', async () => {
    const { vi } = await import('vitest');
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));
    try {
      await pool.query(`INSERT INTO partners (name, slug, category, contact, contacts, is_public, status)
                        VALUES ('Камчатская рыбалка', 'fishingkam', 'operator', '{}'::jsonb, '{}'::jsonb, TRUE, 'active')`);
      const session = (id: string, n: number) => pool.query(
        `INSERT INTO chat_sessions (session_id, user_message_count, messages, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour')`,
        [id, n, JSON.stringify([{ role: 'user', content: 'вопрос' }, { role: 'assistant', content: 'ответ' }])],
      );
      await session('a1b2c3d4-guest', 2);
      await session('widget_fishingkam_abc123', 1);
      await session('safety-eval-1760900000000-benign-medkit', 1);
      await pool.query(`INSERT INTO tg_conversations (chat_id, mode, role, content, platform, user_name)
                        VALUES (171, 'tourist', 'user', 'привет', 'telegram', 'Иван'), (171, 'tourist', 'assistant', 'здравствуйте', 'telegram', NULL)`);
      const dialog = (key: string | null, turn: number, q: string, agent = 'TravelAgent/2.1', self = false) => pool.query(
        `INSERT INTO a2a_dialogs (agent, ua_family, caller_hash, context_key, turn, question, answer, state, is_self, created_at)
         VALUES ($1, 'other', 'h', $2, $3::int, $4, $5, 'completed', $6, NOW() - INTERVAL '10 minutes' + ($3::int * INTERVAL '1 minute'))
         RETURNING id`,
        [agent, key, turn, q, `ответ на «${q}»`, self],
      );
      await dialog('ctx-1', 1, 'Какая погода на Авачинском?');
      await dialog('ctx-1', 2, 'А завтра?');
      const lone = await dialog(null, 1, 'Туры на рыбалку', 'A2A-Registry-TaskProbe/1.0');

      // Переписка партнёра и WhatsApp: до 1314 их род не проходил CHECK, а
      // пустой catch в saveMsg глотал отказ — строк не было, и Кузьмич
      // партнёра не помнил прошлой реплики.
      const { saveMsg, getHistory } = await import('@/lib/kuzmich/core');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      await saveMsg(501, 'operator_tg', 'user', 'сколько броней на субботу?', null, 'Оператор');
      await saveMsg(501, 'operator_tg', 'assistant', 'две', null, null);
      await saveMsg(502, 'whatsapp', 'user', 'есть туры на рыбалку?', null, 'Гость WA');
      await saveMsg(503, 'tourist', 'user', 'привет', null, 'Турист');
      await saveMsg(504, 'max', 'user', 'привет', null, 'Турист MAX');
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
      expect((await getHistory(501, 'operator_tg')).map((m) => [m.role, m.content]))
        .toEqual([['user', 'сколько броней на субботу?'], ['assistant', 'две']]);
      expect(await getHistory(502, 'whatsapp')).toHaveLength(1);

      const { GET } = await import('@/app/api/admin/ai-analytics/chats/route');
      const { NextRequest } = await import('next/server');
      const list = await (await GET(new NextRequest('http://localhost/api/admin/ai-analytics/chats'))).json();
      const web = Object.fromEntries(list.webChats.map((c: { sessionId: string; source: string; partner: string | null }) => [c.sessionId, [c.source, c.partner]]));
      expect(web).toEqual({
        'a1b2c3d4-guest': ['web', null],
        'widget_fishingkam_abc123': ['widget', 'Камчатская рыбалка'],
        'safety-eval-1760900000000-benign-medkit': ['probe', null],
      });
      const tg = (list.tgChats as Array<{ chatId: string; platform: string; userName: string; userMsgs: number; partnerChat: boolean }>)
        .map((c) => [c.chatId, c.platform, c.userName, c.userMsgs, c.partnerChat])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      expect(tg).toEqual([
        ['171', 'telegram', 'Иван', 1, false],
        ['501', 'telegram', 'Оператор', 1, true],
        ['502', 'whatsapp', 'Гость WA', 1, false],
        ['503', 'telegram', 'Турист', 1, false],
        ['504', 'max', 'Турист MAX', 1, false],
      ]);
      expect(list.a2aChats.map((c: { dialogKey: string; agent: string; kind: string; turns: number }) => [c.dialogKey, c.agent, c.kind, c.turns]))
        .toEqual([['ctx-1', 'TravelAgent/2.1', 'external', 2], [`row:${lone.rows[0].id}`, 'A2A-Registry-TaskProbe/1.0', 'registry', 1]]);

      // Числа каналов (жалоба владельца 22.12) — те же строки, другим роутом:
      // WhatsApp не затирает Telegram, виджет и проверка — не сайт, чат
      // администратора с ботом и история tg_ в чатах сайта не считаются.
      await pool.query(`INSERT INTO tg_conversations (chat_id, mode, role, content, platform) VALUES (900, 'admin', 'user', 'сводка', 'telegram')`);
      await pool.query(`INSERT INTO tg_conversations (chat_id, mode, role, content, platform, created_at) VALUES (505, 'max', 'user', 'давно', 'max', NOW() - INTERVAL '90 days')`);
      await session('tg_171', 4);
      // Чаты, начатые до окна (ревью #4493): 9 и 7 сообщений за всю жизнь, а в
      // окне — две реплики со временем у сайта и одна без времени у виджета.
      const now = Date.now();
      const old = (id: string, n: number, messages: unknown) => pool.query(
        `INSERT INTO chat_sessions (session_id, user_message_count, messages, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW() - INTERVAL '60 days', NOW() - INTERVAL '1 hour')`, [id, n, JSON.stringify(messages)]);
      await old('old-guest', 9, [
        { role: 'user', content: 'давно', timestamp: now - 60 * 86_400_000 },
        { role: 'user', content: 'снова', timestamp: now - 7_200_000 },
        { role: 'assistant', content: 'ответ', timestamp: now - 7_100_000 },
        { role: 'user', content: 'и ещё', timestamp: now - 3_600_000 },
      ]);
      await old('widget_fishingkam_old', 7, [{ role: 'user', content: 'без времени' }]);
      const analytics = await import('@/app/api/admin/ai-analytics/route');
      const stats = await (await analytics.GET(new NextRequest('http://localhost/api/admin/ai-analytics'))).json();
      expect(stats.failed).toEqual([]);
      const nums = Object.fromEntries(['telegram', 'max', 'whatsapp', 'web', 'widget', 'a2a']
        .map((k) => [k, [stats.channels[k].chats, stats.channels[k].msgs]]));
      expect(nums).toEqual({ telegram: [3, 3], max: [1, 1], whatsapp: [1, 1], web: [2, 4], widget: [2, 2], a2a: [1, 2] });
      expect(stats.channels.probes).toEqual({ web: 1, a2a: 1 });
      expect(Number.isNaN(Date.parse(stats.channels.web.last))).toBe(false);
      const total = (k: string) => stats.trend.reduce((n: number, d: Record<string, number>) => n + d[k], 0);
      expect(['telegram', 'max', 'web', 'widget', 'whatsapp'].map(total)).toEqual([3, 1, 4, 2, 1]);
      await pool.query(`DELETE FROM tg_conversations WHERE chat_id IN (900, 505)`);
      await pool.query(`DELETE FROM chat_sessions WHERE session_id IN ('tg_171', 'old-guest', 'widget_fishingkam_old')`);

      const hist = await (await GET(new NextRequest('http://localhost/api/admin/ai-analytics/chats?chat_id=ctx-1&platform=a2a'))).json();
      expect(hist.messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
        ['user', 'Какая погода на Авачинском?'], ['assistant', 'ответ на «Какая погода на Авачинском?»'],
        ['user', 'А завтра?'], ['assistant', 'ответ на «А завтра?»'],
      ]);
      const one = await (await GET(new NextRequest(`http://localhost/api/admin/ai-analytics/chats?chat_id=row:${lone.rows[0].id}&platform=a2a`))).json();
      expect(one.messages).toHaveLength(2);
    } finally {
      // Последний тест, который зовёт роуты: уже загруженные с подменой админа
      // дальше никто не зовёт; проверка «без админа — отказ» идёт раньше.
      vi.doUnmock('@/lib/auth/middleware');
    }
  });

  /**
   * Перевод реплик журнала общения A2A (миграция 1437; слово владельца 13.11:
   * «нужно кнопку в журнал добавить перевести, много китайцев подключилось»).
   * Судится то, что решает база: ограничения миграции, типы параметров записи,
   * «пишется только пустое поле» при гонке двух администраторов, уборка
   * строки вместе с переводом. Переводчик подставной: модель здесь не нужна.
   * Сцены стоят в этом файле, а не в своём: таблица та же, а новый pg-файл —
   * это ещё одна база на каждый прогон CI (сторож pg-tests-run-in-ci).
   */
  describe('перевод реплик журнала A2A', () => {
    const ZH_Q = '我们2个人，想11月17日去穆特诺夫斯基火山';
    const RU_Q = 'Нас 2 человека, хотим 17 ноября на Мутновский вулкан';
    const RU_A = 'На Мутновском 17 ноября ветер 12 м/с, перевал открыт.';
    const fake = (map: Record<string, string>) => async (text: string): Promise<TranslationOutcome> =>
      map[text] ? { status: 'translated', text: map[text], model: 'ai-quality' } : { status: 'not_needed' };
    const insert = async (question: string, answer: string, at = 'NOW()'): Promise<number> => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO a2a_dialogs (agent, ua_family, caller_hash, turn, question, answer, state, created_at)
         VALUES ('DeerFlow', 'other', 'h', 1, $1, $2, 'completed', ${at}) RETURNING id`,
        [question, answer],
      );
      return Number(rows[0].id);
    };

    it('миграция 1437: пустой перевод и перевод без отметки база не принимает', async () => {
      const id = await insert(ZH_Q, RU_A);
      await expect(pool.query(`UPDATE a2a_dialogs SET question_ru = '  ', translated_at = NOW(), translation_model = 'x' WHERE id = $1`, [id]))
        .rejects.toMatchObject({ code: '23514', constraint: 'a2a_dialogs_question_ru_not_blank' });
      await expect(pool.query(`UPDATE a2a_dialogs SET answer_ru = '', translated_at = NOW(), translation_model = 'x' WHERE id = $1`, [id]))
        .rejects.toMatchObject({ code: '23514', constraint: 'a2a_dialogs_answer_ru_not_blank' });
      await expect(pool.query(`UPDATE a2a_dialogs SET question_ru = 'Перевод' WHERE id = $1`, [id]))
        .rejects.toMatchObject({ code: '23514', constraint: 'a2a_dialogs_translation_stamped' });
    });

    it('перевод записан в строку, а повтор и чужой перевод его не затирают', async () => {
      const { translateDialog } = await import('@/lib/a2a/dialog-translate');
      const id = await insert(ZH_Q, RU_A);

      expect(await translateDialog(id, fake({ [ZH_Q]: RU_Q }))).toEqual({
        found: true, id, question: { status: 'translated', text: RU_Q }, answer: { status: 'not_needed' },
      });
      const first = await pool.query(`SELECT question_ru, answer_ru, translated_at, translation_model FROM a2a_dialogs WHERE id = $1`, [id]);
      expect(first.rows[0]).toMatchObject({ question_ru: RU_Q, answer_ru: null, translation_model: 'ai-quality' });
      expect(first.rows[0].translated_at).toBeInstanceOf(Date);

      // Повтор: перевод уже лежит — отдаётся он, даже если модель теперь сказала бы иначе.
      expect(await translateDialog(id, fake({ [ZH_Q]: 'Другой перевод' }))).toMatchObject({
        found: true, question: { status: 'stored', text: RU_Q },
      });

      // Гонка двух администраторов: наш перевод опоздал — в строке остаётся первый.
      const raced = await insert(ZH_Q, RU_A);
      const late = async (text: string): Promise<TranslationOutcome> => {
        if (text !== ZH_Q) return { status: 'not_needed' };
        await pool.query(`UPDATE a2a_dialogs SET question_ru = 'Перевод первого', translated_at = NOW(), translation_model = 'ai-quality' WHERE id = $1`, [raced]);
        return { status: 'translated', text: RU_Q, model: 'ai-quality' };
      };
      expect(await translateDialog(raced, late)).toMatchObject({ found: true, question: { status: 'stored', text: 'Перевод первого' } });
      const kept = await pool.query(`SELECT question_ru FROM a2a_dialogs WHERE id = $1`, [raced]);
      expect(kept.rows[0].question_ru).toBe('Перевод первого');
    });

    it('строки нет — «не найдено»; срез журнала отдаёт номер строки и перевод', async () => {
      const { translateDialog } = await import('@/lib/a2a/dialog-translate');
      expect(await translateDialog(9_000_000_000, fake({}))).toEqual({ found: false });

      const { readDialogs } = await import('@/app/api/admin/analytics/a2a/route');
      const { items } = await readDialogs();
      const done = items.find((d) => d.question_ru === RU_Q);
      expect(done).toMatchObject({ question: ZH_Q, question_ru: RU_Q, answer_ru: null, question_foreign: true, answer_foreign: false });
      expect(Number.isInteger(done!.id)).toBe(true);
    });

    it('уборка писателя удаляет старую строку вместе с переводом', async () => {
      const { translateDialog } = await import('@/lib/a2a/dialog-translate');
      const { logA2aDialog, RETENTION_DAYS } = await import('@/lib/a2a/dialog-log');
      const old = await insert(ZH_Q, RU_A, `NOW() - INTERVAL '${RETENTION_DAYS + 1} days'`);
      expect(await translateDialog(old, fake({ [ZH_Q]: RU_Q }))).toMatchObject({ found: true, question: { status: 'translated' } });
      logA2aDialog({ question: 'Что на Горелом сегодня?', answer: 'Ветер.', state: 'completed', turn: 1, ip: '127.0.0.1', userAgent: 'curl/8', self: false });
      // Запись журнала — fire-and-forget: ждём, пока новая реплика ляжет.
      let written = false;
      for (let i = 0; i < 50 && !written; i += 1) {
        const { rows } = await pool.query(`SELECT 1 FROM a2a_dialogs WHERE question = 'Что на Горелом сегодня?'`);
        written = rows.length > 0;
        if (!written) await new Promise((r) => setTimeout(r, 100));
      }
      expect(written).toBe(true);
      const { rows } = await pool.query(`SELECT 1 FROM a2a_dialogs WHERE id = $1`, [old]);
      expect(rows).toHaveLength(0);
    });
  });

  /**
   * Причина отказа задаче A2A (миграция 1438, слово владельца 13.11: заявки
   * агентов «отклонены по причине нет согласия… может, согласие не доходит?»).
   *
   * Судится то, что решает база: ограничения колонки, запись настоящим
   * писателем журнала (17-й параметр доходит до своей колонки), сводка по
   * причинам настоящим запросом среза.
   */
  describe('причина отказа в журнале A2A', () => {
    const row = (state: string | null, code: string | null, agent = 'ReasonBot') => pool.query(
      `INSERT INTO a2a_requests (binding, op, version, ok, input, tool, state, agent, ua_family, caller_hash, is_self, reject_code)
       VALUES ('jsonrpc', 'SendMessage', '1.0', TRUE, 'tool', 'create_booking_request', $1, $2, 'other', 'h', FALSE, $3)`,
      [state, agent, code],
    );

    it('ограничения: причина только у отклонённой задачи и только кодом', async () => {
      await expect(row('completed', 'no_consent')).rejects.toMatchObject({ code: '23514', constraint: 'a2a_requests_reject_code_only_rejected' });
      await expect(row('failed', 'no_consent')).rejects.toMatchObject({ code: '23514', constraint: 'a2a_requests_reject_code_only_rejected' });
      await expect(row(null, 'no_consent')).rejects.toMatchObject({ code: '23514', constraint: 'a2a_requests_reject_code_only_rejected' });
      for (const bad of ['Нет согласия', 'NO_CONSENT', 'no consent', '', 'invalid_args:Tour', 'a:b:c']) {
        await expect(row('rejected', bad), bad).rejects.toMatchObject({ code: '23514', constraint: 'a2a_requests_reject_code_shape' });
      }
      // Отказ без причины допустим: так лежат строки до миграции.
      await expect(row('rejected', null, 'OldBot')).resolves.toBeTruthy();
    });

    it('писатель журнала кладёт код в свою колонку; у выполненной задачи колонка пуста', async () => {
      const { logA2aRequest } = await import('@/lib/a2a/journal');
      const base = { binding: 'jsonrpc' as const, op: 'SendMessage' as const, version: '1.0', versionDeclared: true, ok: true, input: 'tool' as const, tool: 'create_booking_request', ip: '127.0.0.1', self: false };
      logA2aRequest({ ...base, state: 'rejected', rejectCode: 'no_consent', userAgent: 'ReasonBot/1' });
      logA2aRequest({ ...base, state: 'rejected', rejectCode: 'no_consent', userAgent: 'ReasonBot/1' });
      logA2aRequest({ ...base, state: 'rejected', rejectCode: 'invalid_args:tour', userAgent: 'OtherBot/2' });
      logA2aRequest({ ...base, state: 'rejected', rejectCode: 'Иван +79001234567', userAgent: 'OtherBot/2' });
      logA2aRequest({ ...base, state: 'completed', rejectCode: 'no_consent', userAgent: 'ReasonBot/1' });
      // Запись журнала — fire-and-forget: ждём, пока лягут все пять.
      let written = 0;
      for (let i = 0; i < 50 && written < 5; i += 1) {
        const { rows } = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM a2a_requests WHERE agent IN ('ReasonBot', 'OtherBot')`);
        written = rows[0].n;
        if (written < 5) await new Promise((r) => setTimeout(r, 100));
      }
      expect(written).toBe(5);
      const { rows } = await pool.query<{ agent: string; state: string; reject_code: string | null; n: number }>(
        `SELECT agent, state, reject_code, COUNT(*)::int AS n FROM a2a_requests
          WHERE agent IN ('ReasonBot', 'OtherBot') GROUP BY 1, 2, 3 ORDER BY 1, 2, 3 NULLS LAST`,
      );
      expect(rows).toEqual([
        { agent: 'OtherBot', state: 'rejected', reject_code: 'invalid_args:tour', n: 1 },
        // Не код — «other»: ни имени, ни телефона в колонке нет.
        { agent: 'OtherBot', state: 'rejected', reject_code: 'other', n: 1 },
        { agent: 'ReasonBot', state: 'completed', reject_code: null, n: 1 },
        { agent: 'ReasonBot', state: 'rejected', reject_code: 'no_consent', n: 2 },
      ]);
    });

    it('срез журнала: отказы по причинам с числами и словами; сумма равна отказам по агентам', async () => {
      const { readA2a } = await import('@/app/api/admin/analytics/a2a/route');
      const a2a = await readA2a(7);
      const mine = a2a.by_reason.filter((r) => r.tool === 'create_booking_request');
      expect(mine).toEqual([
        { code: 'no_consent', tool: 'create_booking_request', tasks: 2, agents: 1, label: 'нет согласия человека на обработку данных' },
        { code: 'invalid_args:tour', tool: 'create_booking_request', tasks: 1, agents: 1, label: 'не то в поле tour' },
        { code: 'other', tool: 'create_booking_request', tasks: 1, agents: 1, label: 'причина записана не кодом' },
        { code: null, tool: 'create_booking_request', tasks: 1, agents: 1, label: 'причина не записана' },
      ]);
      const byReason = a2a.by_reason.reduce((s, r) => s + r.tasks, 0);
      const byAgent = a2a.by_agent.reduce((s, r) => s + r.rejected, 0);
      expect(byReason).toBe(byAgent);
      // Последние запросы несут причину словами только у отказа.
      const recent = a2a.recent.filter((r) => r.agent === 'ReasonBot');
      expect(recent.filter((r) => r.state === 'rejected').map((r) => r.reject_label)).toEqual(['нет согласия человека на обработку данных', 'нет согласия человека на обработку данных']);
      expect(recent.find((r) => r.state === 'completed')?.reject_label).toBeNull();
    });
  });
  // Слово владельца 19.11 «1»: обрыв соединения в журнале ошибок прода — не
  // «Прод 500». Правило в SQL и в коде одно (lib/server-errors/connection-abort),
  // и здесь оба судят одни и те же строки на настоящей базе.
  describe('обрыв соединения в журнале ошибок', () => {
    const MSG = 'controller[kState].transformAlgorithm is not a function';
    const FRAME2 = 'at node:internal/webstreams/transformstream:568:16';
    // Строка журнала прода 19.11 слово в слово (проверка прода, прогон 195).
    const STACK =
      'at transformStreamDefaultControllerPerformTransform (node:internal/webstreams/transformstream:527:37) | ' +
      `${FRAME2} | at process.processTicksAndRejections (node:internal/process/task_queues:103:5)`;
    const log = (route: string, message: string, stack: string | null) => pool.query(
      `INSERT INTO ai_actions_log (action_type, metadata, created_at)
       VALUES ('server_error', $1::jsonb, NOW() - INTERVAL '1 hour')`,
      [JSON.stringify({ route, message, stack, method: 'GET', kind: 'render' })],
    );
    const saved = process.env.CRON_SECRET;

    beforeAll(async () => {
      process.env.CRON_SECRET = 'cron-pg-test';
      await pool.query(`DELETE FROM ai_actions_log WHERE action_type = 'server_error'`);
      await log('/map', MSG, STACK);
      await log('/map', MSG, `  ${STACK}`);
      await log('/catalog', MSG, STACK);
      await log('/map', 'Cannot read properties of undefined (reading x)', 'at Page (/app/.next/server/app/map/page.js:1:2)');
      await log('/routes/[id]', MSG, STACK.replace(FRAME2, 'at renderPage (/app/.next/server/chunks/1.js:1:2)'));
      await log('/places/[id]', MSG, STACK.replace(FRAME2, 'at /app/.next/server/app/places/page.js:1:1'));
      await log('/tours', MSG, null);
      await log('/weather', MSG, STACK.replace(FRAME2, 'at node:internal/x (/app/lib/stream.js:1:1)'));
      await log('/api/hub/bookings/create', MSG, STACK);
      await log('/api/hub/bookings/create', 'duplicate key', 'at create (/app/.next/server/app/api/hub/bookings/create/route.js:1:1)');
    });
    afterAll(() => {
      if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
    });

    it('правило SQL совпадает с правилом кода на каждой строке', async () => {
      const { CONNECTION_ABORT_SQL, isConnectionAbort } = await import('@/lib/server-errors/connection-abort');
      const { rows } = await pool.query<{ route: string; m: string | null; s: string | null; a: boolean }>(
        `SELECT metadata->>'route' AS route, metadata->>'message' AS m, metadata->>'stack' AS s,
                ${CONNECTION_ABORT_SQL} AS a
           FROM ai_actions_log WHERE action_type = 'server_error'`,
      );
      expect(rows).toHaveLength(10);
      for (const r of rows) expect(r.a, `${r.route}: ${r.s}`).toBe(isConnectionAbort(r.m, r.s));
      expect(rows.filter((r) => r.a).map((r) => r.route).sort())
        .toEqual(['/api/hub/bookings/create', '/catalog', '/map', '/map']);
    });

    it('перепись: обрывы своим списком, в счёт ошибок не входят', async () => {
      const { GET } = await import('@/app/api/cron/prod-errors/route');
      const { NextRequest } = await import('next/server');
      const body = await (await GET(new NextRequest('http://localhost/api/cron/prod-errors?hours=25', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }))).json() as {
        ok: boolean; total: number; errors: Array<{ route: string; n: number }>;
        connection_aborts: Array<{ route: string; n: number }>; connection_aborts_total: number;
      };
      expect(body.ok).toBe(true);
      const byRoute = (list: Array<{ route: string; n: number }>) =>
        Object.fromEntries(list.map((r) => [r.route, r.n]));
      expect(byRoute(body.errors)).toEqual({
        '/map': 1, '/routes/[id]': 1, '/places/[id]': 1, '/tours': 1, '/weather': 1, '/api/hub/bookings/create': 1,
      });
      expect(byRoute(body.connection_aborts)).toEqual({ '/map': 2, '/catalog': 1, '/api/hub/bookings/create': 1 });
      expect(body.total).toBe(6);
      expect(body.connection_aborts_total).toBe(4);
    });

    it('объектив эволюции: находки «Прод 500» из обрывов нет', async () => {
      const { scanProdErrors } = await import('@/lib/agents/evo/growth-agent');
      const found = await scanProdErrors();
      const titles = Object.fromEntries(found.map((f) => [f.title, f.description]));
      expect(Object.keys(titles).sort()).toEqual([
        'Прод 500: /api/hub/bookings/create', 'Прод 500: /map', 'Прод 500: /places/[id]',
        'Прод 500: /routes/[id]', 'Прод 500: /tours', 'Прод 500: /weather',
      ]);
      expect(titles['Прод 500: /map']).toContain('серверных ошибок на /map (GET): 1.');
      // Модуль объектива большой: первый импорт на холодном раннере дольше 5 с.
    }, 60_000);

    it('перепись попыток брони: обрыв — не сорванная попытка', async () => {
      const { GET } = await import('@/app/api/cron/booking-attempts/route');
      const { NextRequest } = await import('next/server');
      const body = await (await GET(new NextRequest('http://localhost/api/cron/booking-attempts?days=7', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }))).json() as { failed_500_total: number | null; failed_with_500: Array<{ route: string; n: number }> | null };
      expect(body.failed_500_total).toBe(1);
      expect(body.failed_with_500).toEqual([expect.objectContaining({ route: '/api/hub/bookings/create', n: 1 })]);
    }, 30_000);

    it('перепись попыток брони: касания формы — за окно запроса, начало счёта — за всё время', async () => {
      const { GET } = await import('@/app/api/cron/booking-attempts/route');
      const { NextRequest } = await import('next/server');
      const read = async (days: number) => (await (await GET(new NextRequest(`http://localhost/api/cron/booking-attempts?days=${days}`, {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }))).json()) as { form_touches: number | null; measurable_since: string | null };
      const before = { week: (await read(7)).form_touches ?? 0, year: (await read(365)).form_touches ?? 0 };
      await pool.query(`INSERT INTO funnel_events (entity_id, step, created_at)
        VALUES ('touch-now', 'booking_start', NOW()), ('touch-old', 'booking_start', NOW() - INTERVAL '40 days')`);
      const week = await read(7);
      expect(week.form_touches).toBe(before.week + 1);
      expect((await read(365)).form_touches).toBe(before.year + 2);
      expect(new Date(week.measurable_since!).getTime()).toBeLessThan(Date.now() - 39 * 86_400_000);
      await pool.query(`DELETE FROM funnel_events WHERE entity_id IN ('touch-now', 'touch-old')`);
    }, 30_000);
  });

  // #3179, слово владельца 19.11 «1 да»: сколько раз звали оценщика и чем это
  // кончилось. SQL берётся из исходника и исполняется здесь же.
  describe('попытки оценки Кузьмича', () => {
    const saved = process.env.CRON_SECRET;
    beforeAll(() => { process.env.CRON_SECRET = 'cron-pg-test'; });
    afterAll(() => {
      if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
    });

    it('место отдаёт номер строки, исход ложится в неё, перепись считает по дням', async () => {
      const { TAKE_GRADE_SLOT_SQL, GRADE_SLOT_LOCK_SQL, MARK_GRADE_RESULT_SQL } = await import('@/lib/agents/managed/kuzmich-outcomes');
      await pool.query(`DELETE FROM ai_actions_log WHERE action_type = 'kuzmich_grade'`);
      // Строка до 19.11: места занимались и раньше, исхода у них нет.
      await pool.query(`INSERT INTO ai_actions_log (action_type, metadata, created_at)
                        VALUES ('kuzmich_grade', '{"surface":"web"}'::jsonb, NOW() - INTERVAL '3 days')`);
      const take = async (cap: number) => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query(GRADE_SLOT_LOCK_SQL);
          const r = await c.query<{ id: string }>(TAKE_GRADE_SLOT_SQL, [JSON.stringify({ surface: 'max' }), cap]);
          await c.query('COMMIT');
          return r;
        } finally { c.release(); }
      };
      const a = await take(2);
      const b = await take(2);
      const over = await take(2);
      expect([a.rowCount, b.rowCount, over.rowCount]).toEqual([1, 1, 0]);
      expect(over.rows).toEqual([]);
      const idA = a.rows[0]!.id;
      const idB = b.rows[0]!.id;
      expect(idA).not.toBe(idB);

      await pool.query(MARK_GRADE_RESULT_SQL, [idA, 'saved']);
      await pool.query(MARK_GRADE_RESULT_SQL, [idB, 'judge_no_json']);
      // Чужая строка журнала с тем же номером рода не меняется.
      const other = await pool.query<{ id: string }>(`INSERT INTO ai_actions_log (action_type, metadata) VALUES ('server_error', '{}'::jsonb) RETURNING id`);
      const miss = await pool.query(MARK_GRADE_RESULT_SQL, [other.rows[0]!.id, 'saved']);
      expect(miss.rowCount).toBe(0);
      const { rows: marked } = await pool.query<{ id: string; metadata: Record<string, unknown> }>(
        `SELECT id::text, metadata FROM ai_actions_log WHERE id = ANY($1::bigint[]) ORDER BY id`, [[idA, idB]]);
      expect(marked.map((r) => r.metadata)).toEqual([
        { surface: 'max', result: 'saved' },
        { surface: 'max', result: 'judge_no_json' },
      ]);

      const { GET } = await import('@/app/api/cron/kuzmich-quality-census/route');
      const { NextRequest } = await import('next/server');
      const body = await (await GET(new NextRequest('http://localhost/api/cron/kuzmich-quality-census?days=7', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }))).json() as { ok: boolean; attempts_total: number; attempts_by_day: Array<Record<string, number | string>> };
      expect(body.ok).toBe(true);
      expect(body.attempts_total).toBe(3);
      expect(body.attempts_by_day).toHaveLength(2);
      const [today, older] = body.attempts_by_day;
      expect(today).toMatchObject({ attempts: 2, saved: 1, judge_no_answer: 1, good_not_saved: 0, failed: 0, not_recorded: 0 });
      expect(older).toMatchObject({ attempts: 1, saved: 0, not_recorded: 1 });
      expect(String(today.day) > String(older.day)).toBe(true);
      const { rows: [kam] } = await pool.query<{ d: string }>(
        `SELECT to_char((NOW() AT TIME ZONE 'Asia/Kamchatka')::date, 'YYYY-MM-DD') AS d`);
      expect(today.day).toBe(kam.d);
    }, 30_000);
  });

  // Слово владельца 19.11 «у судьи баланса нет возьми на себя его работу пока»:
  // выгрузка диалогов для оценки вместо судьи. Запросы — из исходника роута,
  // на схеме из миграций; тексты наружу — только шифром.
  describe('диалоги Кузьмича для оценки вместо судьи', () => {
    const saved = process.env.CRON_SECRET;
    beforeAll(() => { process.env.CRON_SECRET = 'cron-pg-test'; });
    afterAll(() => {
      if (saved === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = saved;
    });

    it('веб-чат без виджета и завершённый A2A за окно; старое, виджет и сбой — мимо', async () => {
      await pool.query('DELETE FROM chat_sessions');
      await pool.query('DELETE FROM a2a_dialogs');
      const msgs = (q: string, a: string) => JSON.stringify([{ role: 'user', content: q }, { role: 'assistant', content: a }]);
      await pool.query(
        `INSERT INTO chat_sessions (session_id, role, messages, updated_at, widget_origin) VALUES
           ('rv-web', 'tourist', $1::jsonb, NOW() - INTERVAL '1 day', NULL),
           ('rv-old', 'tourist', $2::jsonb, NOW() - INTERVAL '20 days', NULL),
           ('rv-widget', 'tourist', $3::jsonb, NOW() - INTERVAL '1 day', '{"host":"example.org"}'::jsonb)`,
        [msgs('Можно ли завтра на Горелый?', 'Завтра там ветер.'), msgs('старое', 'старый ответ'), msgs('виджет', 'ответ виджета')],
      );
      await pool.query(
        `INSERT INTO a2a_dialogs (agent, ua_family, caller_hash, context_key, turn, question, answer, state, created_at) VALUES
           ('TestAgent', 'other', 'h1', NULL, 1, 'volcano tours?', 'Туров к вулканам три.', 'completed', NOW() - INTERVAL '2 days'),
           ('TestAgent', 'other', 'h1', NULL, 2, 'second?', 'сбой', 'failed', NOW() - INTERVAL '2 days')`,
      );
      const { REVIEW_WEB_SQL, REVIEW_A2A_SQL } = await import('@/app/api/cron/kuzmich-review-batch/route');
      const web = await pool.query<{ day: string; role: string; messages: unknown }>(REVIEW_WEB_SQL, [7, 40]);
      expect(web.rows).toHaveLength(1);
      expect(web.rows[0]!.role).toBe('tourist');
      expect(Array.isArray(web.rows[0]!.messages)).toBe(true);
      expect(web.rows[0]!.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const a2a = await pool.query<{ agent: string; is_self: boolean; question: string }>(REVIEW_A2A_SQL, [7, 40]);
      expect(a2a.rows).toEqual([expect.objectContaining({ agent: 'TestAgent', is_self: false, question: 'volcano tours?' })]);
      // Предел — параметром.
      expect((await pool.query(REVIEW_WEB_SQL, [30, 1])).rows).toHaveLength(1);

      const { GET } = await import('@/app/api/cron/kuzmich-review-batch/route');
      const { NextRequest } = await import('next/server');
      const res = await GET(new NextRequest('http://localhost/api/cron/kuzmich-review-batch?days=7', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }));
      expect(res.status).toBe(200);
      const raw = await res.text();
      expect(raw).not.toContain('Горелый');
      expect(raw).not.toContain('Туров к вулканам');
      expect(JSON.parse(raw)).toMatchObject({ ok: true, web_sessions_read: 1, web_pairs: 1, a2a_read: 1, a2a_dialogs: 1 });
    }, 30_000);
  });

  // Слово владельца 23.11 «1 да»: суточный стоп считает только расход сайта.
  // В тот день стоп закрылся на $7,60 при пороге $5, а $7,02 дала проверка
  // безопасности PR на раннере GitHub. Здесь база сама решает, что считает
  // сумма стопа: умолчание колонки, строки до миграции 1510 и отметку раннера.
  describe('траты LLM за сутки: стоп считает расход сайта (23.11)', () => {
    const add = (cost: number, where: 'default' | 'prod' | 'runner' | null, yesterday = false) =>
      where === 'default'
        ? pool.query(
          `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, created_at)
           VALUES ('deepseek-chat', 10, 10, 20, $1, ${yesterday ? "DATE_TRUNC('day', NOW()) - INTERVAL '1 hour'" : 'NOW()'})`,
          [cost])
        : pool.query(
          `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, spent_where, created_at)
           VALUES ('deepseek-chat', 10, 10, 20, $1, $2, ${yesterday ? "DATE_TRUNC('day', NOW()) - INTERVAL '1 hour'" : 'NOW()'})`,
          [cost, where]);

    beforeAll(async () => {
      process.env.CRON_SECRET = 'cron-pg-test';
      await pool.query('TRUNCATE llm_usage_log');
      await add(1.0, 'default');     // сайт: умолчание колонки
      await add(0.5, null);          // строка до миграции — место не записано
      await add(7.02, 'runner');     // проверка безопасности PR на раннере
      await add(100, 'default', true); // вчера — мимо суток
    });

    it('новая строка без отметки — сайт; сумма стопа — сайт и строки без отметки, раннер мимо', async () => {
      const { rows } = await pool.query<{ spent_where: string | null; n: string }>(
        `SELECT spent_where, COUNT(*)::text AS n FROM llm_usage_log GROUP BY 1 ORDER BY 1 NULLS LAST`);
      expect(rows).toEqual([
        { spent_where: 'prod', n: '2' },
        { spent_where: 'runner', n: '1' },
        { spent_where: null, n: '1' },
      ]);
      const { readLlmSpendToday, readLlmSpendWithDayKey } = await import('@/lib/ai/anon-chat-guard');
      expect(await readLlmSpendToday()).toBeCloseTo(1.5, 6);
      // Сумма и ключ суток одним SQL (PR 1a серии «ядро»): та же сумма, ключ —
      // сутки окна стопа на часах БД.
      const withKey = await readLlmSpendWithDayKey();
      expect(withKey.spentUsd).toBeCloseTo(1.5, 6);
      const { rows: today } = await pool.query<{ k: string }>(`SELECT to_char(DATE_TRUNC('day', NOW()), 'YYYY-MM-DD') AS k`);
      expect(withKey.dayKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(withKey.dayKey).toBe(today[0].k);
    });

    it('приём расхода раннера пишет отметку «runner», и стоп его не считает', async () => {
      const { POST } = await import('@/app/api/admin/llm-usage/report/route');
      const { NextRequest } = await import('next/server');
      const res = await POST(new NextRequest('http://localhost/api/admin/llm-usage/report', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-pg-test', 'content-type': 'application/json' },
        body: JSON.stringify({ rows: [{ model: 'deepseek-chat', prompt_tokens: 1000, completion_tokens: 100, agent_id: 'security-review' }] }),
      }));
      expect(res.status).toBe(200);
      const { rows } = await pool.query<{ spent_where: string | null }>(
        `SELECT spent_where FROM llm_usage_log WHERE agent_id = 'security-review'`);
      expect(rows).toEqual([{ spent_where: 'runner' }]);
      const { readLlmSpendToday } = await import('@/lib/ai/anon-chat-guard');
      expect(await readLlmSpendToday()).toBeCloseTo(1.5, 6);
    });

    it('крон тревоги: с порогом — сайт, раннер — отдельной строкой', async () => {
      process.env.AI_DAILY_BUDGET_USD = '5';
      const { GET } = await import('@/app/api/cron/llm-budget-check/route');
      const res = await GET(new Request('http://localhost/api/cron/llm-budget-check', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }));
      const body = await res.json() as { status: string; spent_usd: number; runner_spent_usd: number };
      expect(body.status).toBe('ok');
      expect(body.spent_usd).toBeCloseTo(1.5, 6);
      expect(body.runner_spent_usd).toBeGreaterThanOrEqual(7.02);
    });

    it('чужая отметка базой не принимается; повтор миграции прежние строки не размечает', async () => {
      await expect(add(1, 'github' as 'prod')).rejects.toMatchObject({ code: '23514' });
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const migration = readFileSync(join(process.cwd(), 'migrations/1510_llm_usage_spent_where.sql'), 'utf-8');
      await pool.query(migration);
      const { rows } = await pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM llm_usage_log WHERE spent_where IS NULL`);
      expect(rows[0]?.n).toBe('1');

      // Первый прогон на базе с прежними строками: колонки ещё нет. Строки,
      // лежавшие до миграции, остаются без отметки — «сайт» им не ставится,
      // иначе расход раннера прошлых дней числился бы расходом сайта.
      await pool.query('ALTER TABLE llm_usage_log DROP COLUMN spent_where CASCADE');
      await pool.query(migration);
      const after = await pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM llm_usage_log WHERE spent_where IS NOT NULL`);
      expect(after.rows[0]?.n).toBe('0');
      await add(0.25, 'default');
      const fresh = await pool.query<{ spent_where: string | null }>(
        `SELECT spent_where FROM llm_usage_log WHERE estimated_cost_usd = 0.25`);
      expect(fresh.rows).toEqual([{ spent_where: 'prod' }]);
    });
  });

  // Шаг 5 серии «ядро» (30.11). Юнит-тесты сводки спрашивают подменённую базу,
  // а она ответит на любой SQL. Здесь база сама решает: что попало в 24 часа,
  // какая из двух записей стопа с одним ключом ранняя, по какую сторону границы
  // суток стопа легла строка трат и видна ли отметка, которую пишет журнал.
  describe('утренняя сводка ядра: чтение с настоящей базы (30.11)', () => {
    const STOP = 'llm.budget_stop';
    const DAY = "DATE_TRUNC('day', NOW())";
    const LEAK = 'connect ECONNREFUSED пароль=hunter2';
    let failingLabel = '';
    let earlyStopAt = '';
    let dayStart = '';
    let seq = 0;

    interface TaskRef { id: string; trace_id: string; created_at: Date }
    const task = async (capability: string, state: string, createdAtSql: string, key: string | null = null): Promise<TaskRef> => {
      const { rows } = await pool.query<TaskRef>(
        `INSERT INTO agent_tasks (trace_id, principal, capability, risk, state, idempotency_key, created_at, updated_at)
         VALUES (gen_random_uuid(), 'operator:77', $1, 'safe', $2, $3, ${createdAtSql}, NOW())
         RETURNING id, trace_id, created_at`,
        [capability, state, key]);
      return rows[0]!;
    };
    const event = (t: TaskRef, type: string, atSql: string, extra: { to?: string; details?: Record<string, unknown> } = {}) =>
      pool.query(
        `INSERT INTO agent_events (task_id, trace_id, seq, event_type, to_state, actor, details, created_at)
         VALUES ($1, $2, $3, $4, $5, 'kernel', $6::jsonb, ${atSql})`,
        [t.id, t.trace_id, ++seq, type, extra.to ?? null, JSON.stringify(extra.details ?? {})]);
    const spend = (cost: number | null, where: 'prod' | 'runner' | null, atSql: string) =>
      pool.query(
        `INSERT INTO llm_usage_log (route, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, spent_where, created_at)
         VALUES ('deepseek-chat', 10, 10, 20, $1, $2, ${atSql})`,
        [cost, where]);

    beforeAll(async () => {
      process.env.CRON_SECRET = 'cron-pg-test';
      process.env.AI_DAILY_BUDGET_USD = '5';
      // TRUNCATE построчный триггер журнала событий не вызывает.
      await pool.query('TRUNCATE agent_effects, agent_events, agent_tasks CASCADE');
      await pool.query('TRUNCATE agent_run_history, llm_usage_log');

      const { rows: keys } = await pool.query<{ prev: string; day_start: Date }>(
        `SELECT to_char(${DAY} - INTERVAL '1 day', 'YYYY-MM-DD') AS prev, ${DAY} AS day_start`);
      const prevKey = `llm-budget-stop:${keys[0]!.prev}`;
      dayStart = keys[0]!.day_start.toISOString();

      // Стоп закрытых суток: две задачи с одним ключом — ранняя упала, поздняя
      // исполнена. Вместе они живут: уникальность ключа держит только активные
      // состояния и succeeded.
      const early = await task(STOP, 'failed_terminal', `${DAY} - INTERVAL '20 hours'`, prevKey);
      const late = await task(STOP, 'succeeded', `${DAY} - INTERVAL '10 hours'`, prevKey);
      earlyStopAt = early.created_at.toISOString();
      await task(STOP, 'succeeded', `${DAY} - INTERVAL '60 hours'`, 'llm-budget-stop:2000-01-01'); // чужие сутки
      await event(early, 'policy_denied', "NOW() - INTERVAL '30 hours'", { details: { scope: 'site', reason: 'стоп закрыт' } });
      await event(early, 'policy_denied', "NOW() - INTERVAL '30 hours'", { details: { scope: 'agent', agent_id: 'editor', reason: 'r' } });
      await event(late, 'policy_denied', "NOW() - INTERVAL '30 hours'", { details: { scope: 'agent', agent_id: 'editor', reason: 'r' } });
      await event(late, 'policy_denied', "NOW() - INTERVAL '30 hours'", { details: { scope: 'agent', agent_id: 'leads', reason: 'r' } });
      await event(late, 'policy_denied', "NOW() - INTERVAL '1 hour'", { details: { scope: 'agent', agent_id: 'scout', reason: 'бюджет исчерпан' } });
      await event(late, 'transition', "NOW() - INTERVAL '1 hour'", { to: 'succeeded' });       // запись о запрете — не дело
      await event(early, 'transition', "NOW() - INTERVAL '30 hours'", { to: 'failed_terminal' }); // раньше суток

      // Запреты за 24 часа: два в одной группе, причина — самая ранняя; третий старше.
      const denied = await task('tour.set_published', 'rejected', "NOW() - INTERVAL '26 hours'");
      await event(denied, 'policy_denied', "NOW() - INTERVAL '25 hours'", { details: { reason: 'вне окна' } });
      await event(denied, 'policy_denied', "NOW() - INTERVAL '3 hours'", { details: { reason: 'тур 77 принадлежит другому оператору' } });
      await event(denied, 'policy_denied', "NOW() - INTERVAL '2 hours'", { details: { reason: 'поздняя причина' } });

      // Переходы: за сутки — один исполненный и один провал. У третьей задачи
      // updated_at свежий (его сдвинула заметка), а переход был раньше суток.
      const done = await task('tour.set_published', 'succeeded', "NOW() - INTERVAL '5 hours'");
      await event(done, 'transition', "NOW() - INTERVAL '1 hour'", { to: 'succeeded' });
      const old = await task('tour.set_published', 'succeeded', "NOW() - INTERVAL '40 hours'");
      await event(old, 'transition', "NOW() - INTERVAL '30 hours'", { to: 'succeeded' });
      await event(old, 'note', 'NOW()');
      const broken = await task('code.merge', 'failed_terminal', "NOW() - INTERVAL '4 hours'");
      await event(broken, 'transition', "NOW() - INTERVAL '2 hours'", { to: 'failed_terminal' });
      await task('code.merge', 'awaiting_merge', "NOW() - INTERVAL '4 hours'");

      await pool.query(
        `INSERT INTO agent_effects (task_id, effect_key, status, created_at) VALUES
           ($1, 'stuck', 'pending', NOW() - INTERVAL '20 minutes'),
           ($1, 'fresh', 'pending', NOW() - INTERVAL '5 minutes'),
           ($1, 'done', 'committed', NOW() - INTERVAL '50 minutes')`, [done.id]);

      // Траты: строки стоят на самих границах суток стопа.
      await spend(1.2, 'prod', `${DAY} - INTERVAL '1 day'`);                           // начало закрытых суток — входит
      await spend(0.3, null, `${DAY} - INTERVAL '1 microsecond'`);                     // последний миг закрытых суток
      await spend(7.02, 'runner', `${DAY} - INTERVAL '12 hours'`);
      await spend(null, 'prod', `${DAY} - INTERVAL '5 hours'`);                        // вызов без цены
      await spend(50, 'prod', `${DAY} - INTERVAL '1 day' - INTERVAL '1 microsecond'`); // позавчера — мимо
      await spend(0.4, 'prod', DAY);                                                   // первый миг текущих суток
      await spend(0.05, 'runner', DAY);

      // Журнал прогонов пишет настоящий писатель.
      const { logAgentRun } = await import('@/lib/agents/run-logger');
      const { CRON_REGISTRY } = await import('@/lib/agents/cron-registry');
      const { KERNEL_DIGEST_AGENT_ID } = await import('@/lib/agents/kernel-digest');
      const [failing, working] = CRON_REGISTRY.filter((e) => e.agentId !== null && e.agentId !== KERNEL_DIGEST_AGENT_ID);
      failingLabel = failing!.label;
      const run = (agent_id: string, status: 'success' | 'failed', minAgo: number, extra: { items_created?: number; error_msg?: string } = {}) =>
        logAgentRun({ agent_id, status, started_at: new Date(Date.now() - minAgo * 60_000), duration_ms: 1000, ...extra });
      await run(failing!.agentId!, 'success', 100);
      await run(failing!.agentId!, 'failed', 40, { error_msg: LEAK });
      await run(failing!.agentId!, 'failed', 10, { error_msg: LEAK });
      await run(working!.agentId!, 'success', 60, { items_created: 5 });
      await run(working!.agentId!, 'success', 30, { items_created: 7 });
      await run(working!.agentId!, 'success', 60 * 30, { items_created: 100 }); // раньше суток
      await run(KERNEL_DIGEST_AGENT_ID, 'success', 30, { items_created: 1 });   // сама сводка в итог не входит
    }, 60_000);

    afterAll(async () => {
      await pool.query('TRUNCATE agent_effects, agent_events, agent_tasks CASCADE');
      await pool.query('TRUNCATE agent_run_history, llm_usage_log');
    });

    it('все выборки исполняются и отдают то, что лежит в базе', async () => {
      const { readKernelDigestData, buildKernelDigest } = await import('@/lib/agents/kernel-digest');
      const data = await readKernelDigestData(new Date());
      expect(data.read_failures).toEqual([]);

      expect(data.agents).toMatchObject({ runs: 5, agents: 2, ok: 3, partial: 0, failed: 2, items_created: 12 });
      expect(data.agents!.top).toHaveLength(1);
      expect(data.kernel).toEqual({ succeeded: 1, awaiting_merge: 1 });
      expect(data.denied).toEqual([
        { capability: 'tour.set_published', agent_id: null, n: 2, reason: 'тур 77 принадлежит другому оператору' },
        { capability: STOP, agent_id: 'scout', n: 1, reason: 'бюджет исчерпан' },
      ]);
      expect(data.failing).toEqual([{ label: failingLabel }]);
      expect(data.failed_terminal).toEqual([{ capability: 'code.merge', n: 1 }]);
      expect(data.stuck_effects).toBe(1);

      expect(data.llm).toEqual({
        day_start: dayStart, limit: 5, stops_read: true,
        // Время стопа — по самой ранней задаче ключа; упёршиеся агенты — по обеим.
        prev: { spent: 1.5, runner: 7.02, unpriced: 1, stop_at: earlyStopAt, agents_denied: 3 },
        today: { spent: 0.4, runner: 0.05, unpriced: 0, stop_at: null, agents_denied: 0 },
      });

      const { text, quiet } = buildKernelDigest(data, new Date());
      expect(quiet).toBe(false);
      expect(text).toContain('$1.50 из $5.00, стоп в ');
      expect(text).toContain('упёрлось агентов: 3');
      expect(text).toContain('тур #… принадлежит другому оператору');
      expect(text).toContain(`• ${failingLabel}: падает подряд`);
      expect(text).not.toMatch(/hunter2|ECONNREFUSED|operator:77|тур 77/);
    });

    it('отметка «отправлено»: видна после настоящей записи, только своя и только за свои сутки', async () => {
      const { kernelDigestAlreadySent, KERNEL_DIGEST_AGENT_ID } = await import('@/lib/agents/kernel-digest');
      const { logAgentRun } = await import('@/lib/agents/run-logger');
      const mark = (agent_id: string, status: 'success' | 'failed', metadata: Record<string, unknown>) =>
        logAgentRun({ agent_id, status, started_at: new Date(), duration_ms: 5, metadata });

      expect(await kernelDigestAlreadySent('2026-12-01')).toBe(false);
      await mark(KERNEL_DIGEST_AGENT_ID, 'failed', { digest_date: '2026-12-01', delivered: false });
      await mark(KERNEL_DIGEST_AGENT_ID, 'success', { skip_reason: 'already_sent', digest_date: '2026-12-01' });
      await mark('editor', 'success', { digest_date: '2026-12-01', delivered: true });
      expect(await kernelDigestAlreadySent('2026-12-01')).toBe(false);

      expect(await mark(KERNEL_DIGEST_AGENT_ID, 'success', { digest_date: '2026-12-01', delivered: true, quiet: false })).toBe(true);
      expect(await kernelDigestAlreadySent('2026-12-01')).toBe(true);
      expect(await kernelDigestAlreadySent('2026-12-02')).toBe(false);
    });

    it('пробный прогон роута: текст собран с базы, в журнал и в аренду ничего не записано', async () => {
      const count = async () => (await pool.query<{ runs: string; leases: string }>(
        `SELECT (SELECT COUNT(*) FROM agent_run_history)::text AS runs, (SELECT COUNT(*) FROM cron_leases)::text AS leases`)).rows[0];
      const before = await count();
      const { GET } = await import('@/app/api/cron/kernel-digest/route');
      const res = await GET(new Request('http://localhost/api/cron/kernel-digest?dry=1', {
        headers: { Authorization: 'Bearer cron-pg-test' },
      }));
      expect(res.status).toBe(200);
      const body = await res.json() as { ok: boolean; dry: boolean; quiet: boolean; text: string };
      expect(body).toMatchObject({ ok: true, dry: true, quiet: false });
      expect(body.text).toContain('Запрещено ядром: 3');
      expect(body.text).not.toContain('Не прочитано');
      // Петля на настоящей базе: снимков «Пульса» здесь нет — разрыв на первом
      // шаге; шаги GitHub выключены и названы непрочитанными, а не живыми.
      expect(body.text).toContain('Петля самоулучшения разорвана на шаге 1 («Видит»): снимков «Пульса» нет');
      expect(body.text).toMatch(/Петля: не прочитано — шаг 2 [^\n]*switched_off/);
      expect(await count()).toEqual(before);
    });
  });

  it('итог ленты VONA: пишет прогон kvert-acc, читает ответ о вулканах (#4541)', async () => {
    const { logAgentRun } = await import('@/lib/agents/run-logger');
    const { loadVonaFeed } = await import('@/lib/kuzmich/volcano-tool');
    const run = (minAgo: number, metadata: Record<string, unknown> | undefined) => logAgentRun({
      agent_id: 'kvert-acc', status: 'success', started_at: new Date(Date.now() - minAgo * 60_000), duration_ms: 1, metadata,
    });
    // Прогоны без итога ленты — «не знаем», а не «прочитано».
    await run(90, undefined);
    await run(80, { vona: null });
    expect(await loadVonaFeed()).toBeNull();
    const latestIssued = { number: 201, issuedAt: '2026-12-15T20:00:00.000Z', volcano: 'Шивелуч' };
    await run(60, { vona: { latest: 201, latestIssued, read: 1, newer: 0, applied: [], failed: [], truncated: false } });
    expect(await loadVonaFeed()).toEqual({ latest: 201, latestIssued, failed: [], truncated: false, error: null, readAt: expect.any(String) });
    await run(1, { vona: { latest: null, read: 0, newer: 0, applied: [], failed: [], error: 'лента VONA не ответила' } });
    expect((await loadVonaFeed())?.error).toBe('лента VONA не ответила');
  });

  it('итог ИИ-программ: имя без хэша, проверки и свои мимо, A2A-вызов один раз, упавшие сутки — «не посчитано» (#4947)', async () => {
    const { rollupAgentClients, loadAgentClients, ROLLUP_BACK_DAYS } = await import('@/lib/mcp/agent-clients');
    await pool.query('TRUNCATE mcp_tool_calls, mcp_clients, a2a_requests, mcp_pending_daily, mcp_pending_requests, mcp_handoffs, agent_clients_daily, agent_clients_days CASCADE');
    const now = new Date('2026-12-10T00:00:00Z'); // 10.12, полдень по Камчатке
    const call = (at: string, hash: string, tool: string, o: { ok?: boolean; code?: string; self?: boolean } = {}) => pool.query(
      `INSERT INTO mcp_tool_calls (tool, ok, caller_hash, created_at, is_self, error_code) VALUES ($1, $2, $3, $4, $5, $6)`,
      [tool, o.ok ?? true, hash, at, o.self ?? false, o.code ?? null]);
    const client = (at: string, hash: string, name: string | null, ua: string | null = null) => pool.query(
      `INSERT INTO mcp_clients (caller_hash, day, client_name, ua_family) VALUES ($1, $2::timestamptz::date, $3, $4)`, [hash, at, name, ua]);
    const a2a = (at: string, agent: string, hash: string, o: { tool?: string; op?: string; state?: string; code?: string } = {}) => pool.query(
      `INSERT INTO a2a_requests (created_at, binding, op, version, ok, input, tool, state, error_code, agent, ua_family, caller_hash)
       VALUES ($1, 'jsonrpc', $2, '1.0', TRUE, $3, $4, $5, $6, $7, 'other', $8)`,
      [at, o.op ?? 'SendMessage', o.tool ? 'tool' : 'text', o.tool ?? null, o.state ?? 'completed', o.code ?? null, agent, hash]);

    await call('2026-12-07T01:00:00Z', 'h1', 'get_tours');                                // пустых ещё не различали
    await client('2026-12-07T01:00:00Z', 'h1', 'claude-ai');
    await call('2026-12-08T01:00:00Z', 'h2', 'get_place_info', { code: 'nothing_found' });
    await client('2026-12-08T01:00:00Z', 'h2', 'claude-ai');
    await call('2026-12-09T01:00:00Z', 'h3', 'get_tours', { code: 'nothing_found' });
    await call('2026-12-09T01:05:00Z', 'h3', 'get_tours');
    await call('2026-12-09T01:06:00Z', 'h3', 'get_weather', { ok: false });
    await client('2026-12-09T01:00:00Z', 'h3', 'claude-ai');
    await call('2026-12-09T02:00:00Z', 'h4', 'get_tours');                                // не представился
    await call('2026-12-09T02:00:00Z', 'h5', 'get_tours', { self: true });
    await call('2026-12-09T02:00:00Z', 'h6', 'get_tours');
    await client('2026-12-09T02:00:00Z', 'h6', 'verifymcp-probe');
    await call('2026-12-09T02:00:00Z', 'h7', 'get_tours');
    await client('2026-12-09T02:00:00Z', 'h7', null, 'curl');
    await call('2026-12-09T13:00:00Z', 'h8', 'get_tours');                                // уже 10.12 по Камчатке
    await call('2026-12-09T03:00:00Z', 'hA', 'get_tours', { code: 'nothing_found' });     // тот же вызов пишет и A2A
    await a2a('2026-12-09T03:00:01Z', 'TravelBot', 'hA', { tool: 'get_tours' });
    await a2a('2026-12-09T02:59:59Z', 'TravelBot', 'hA', { tool: 'get_tours', state: 'failed' }); // сбой — не «пусто»
    await call('2026-12-09T03:00:30Z', 'hA', 'get_tours');                                // а этот ответил делом
    await a2a('2026-12-09T03:00:31Z', 'TravelBot', 'hA', { tool: 'get_tours' });
    await a2a('2026-12-09T03:10:00Z', 'TravelBot', 'hA', { state: 'failed' });
    await a2a('2026-12-09T03:10:00Z', 'TravelBot', 'hA', { op: 'card' });
    await a2a('2026-12-09T03:10:00Z', 'TravelBot', 'hA', { code: 'ClientBlocked' });
    await a2a('2026-12-09T03:10:00Z', 'A2A-Registry-Smoke', 'hR');
    await a2a('2026-12-09T03:10:00Z', 'браузер', 'hB');
    await pool.query(`INSERT INTO mcp_handoffs (token_hash, tool_name, target_path, target_type, created_at, expires_at, first_opened_at)
      VALUES ('t1', 'get_tours', '/catalog', 'tour', '2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z', '2026-12-08T01:00:00Z'),
             ('t2', 'get_tours', '/catalog', 'tour', '2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z', NULL),
             ('t3', 'get_tours', '/catalog', 'tour', '2026-10-08T00:00:00Z', '2026-10-09T00:00:00Z', NULL)`);
    await pool.query(`INSERT INTO mcp_handoff_events (handoff_id, event_type) SELECT id, 'attributed_action' FROM mcp_handoffs WHERE token_hash = 't1'`);
    await pool.query(`INSERT INTO mcp_pending_daily (day, tool, via, is_self, created, opened, sent) VALUES
      ('2026-12-08', 'create_lead', 'mcp', FALSE, 3, 2, 1), ('2026-12-08', 'create_lead', 'mcp', TRUE, 9, 9, 9)`);

    // Убранный черновик ложится в камчатские сутки: первый — первые часы окна, второй — уже сегодня.
    await pool.query(`INSERT INTO mcp_pending_requests (token_hash, tool, args, draft_text, via, created_at, expires_at, opened_at) VALUES
      ('p-first', 'create_lead', '{}', 'd', 'mcp', '2026-11-09T13:00:00Z', '2026-11-09T14:00:00Z', '2026-11-09T13:05:00Z'),
      ('p-today', 'create_lead', '{}', 'd', 'mcp', '2026-12-09T13:00:00Z', '2026-12-09T14:00:00Z', NULL)`);
    const { sweepPendingRequests } = await import('@/lib/mcp/pending-request');
    expect(await sweepPendingRequests((sql, params) => pool.query(sql, params))).toBe(2);

    // Одни сутки упали — остальные посчитаны, эти остаются непосчитанными.
    await pool.query(`ALTER TABLE agent_clients_days ADD CONSTRAINT scene_bad_day CHECK (day <> '2026-12-01')`);
    const first = await rollupAgentClients(now, pool);
    expect(first.counted).toBe(ROLLUP_BACK_DAYS - 1);
    expect(first.failed.map((f) => f.day)).toEqual(['2026-12-01']);
    await pool.query('ALTER TABLE agent_clients_days DROP CONSTRAINT scene_bad_day');

    const rows = (await pool.query(`SELECT to_char(day, 'MM-DD') AS day, via, client, tool, calls, ok_calls, empty_calls FROM agent_clients_daily ORDER BY day, via, client, tool`)).rows
      .map((r) => [r.day, r.via, r.client, r.tool, r.calls, r.ok_calls, r.empty_calls]);
    expect(rows).toEqual([
      ['12-07', 'mcp', 'claude-ai', 'get_tours', 1, 1, null],
      ['12-08', 'mcp', 'claude-ai', 'get_place_info', 1, 1, null],
      ['12-09', 'a2a', '', 'вопрос словами', 1, 1, null],
      ['12-09', 'a2a', 'TravelBot', 'get_tours', 3, 2, 1],
      ['12-09', 'a2a', 'TravelBot', 'вопрос словами', 1, 0, null],
      ['12-09', 'mcp', '', 'get_tours', 1, 1, 0],
      ['12-09', 'mcp', 'claude-ai', 'get_tours', 2, 2, 1],
      ['12-09', 'mcp', 'claude-ai', 'get_weather', 1, 0, null],
    ]);
    const report = await loadAgentClients(now, pool);
    expect([report.days_counted, report.named, report.returned]).toEqual([29, 2, 1]);
    expect(report.bridge).toEqual({ links: 2, links_opened: 1, links_acted: 1, drafts: 4, drafts_opened: 3, drafts_sent: 1 });

    // Повтор досчитывает только пропущенное; сменилось правило отсева — сутки считаются заново.
    expect(await rollupAgentClients(now, pool)).toEqual({ counted: 1, failed: [] });
    expect(await rollupAgentClients(now, pool)).toEqual({ counted: 0, failed: [] });
    await pool.query(`UPDATE agent_clients_days SET rule_id = 'old' WHERE day = '2026-12-09'`);
    expect(await rollupAgentClients(now, pool)).toEqual({ counted: 1, failed: [] });
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM agent_clients_daily`)).rows[0].n).toBe(8);
  });
});
