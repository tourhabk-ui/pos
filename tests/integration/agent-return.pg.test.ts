/**
 * Возвращаются ли ИИ-агенты (#4947) — на настоящем PostgreSQL.
 *
 * Судится то, что решает база: камчатские сутки активности программы, отсев
 * своих вызовов и проверок, безымянные клиенты отдельной строкой, инструменты
 * вернувшихся против разовых, ссылки агентов, открытые людьми, и A2A без
 * визитки и реестра. Строки выдуманные; хэшей живых вызывающих здесь нет.
 * Без KERNEL_PG_TEST_URL файл пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { readAgentReturn, agentReturnLine, RETURN_MIN_DAYS } from '@/lib/analytics/agent-return';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[agent-return.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'agent_return_test';
const now = new Date();
const daysAgo = (d: number, h = 0) => new Date(now.getTime() - d * 86_400_000 - h * 3_600_000).toISOString();

withPg('возврат ИИ-агентов', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('TRUNCATE mcp_tool_calls, mcp_clients, a2a_requests, mcp_handoffs, funnel_events CASCADE');

    const client = (hash: string, at: string, name: string | null) =>
      pool.query(`INSERT INTO mcp_clients (caller_hash, day, client_name, ua_family) VALUES ($1, ($2::timestamptz)::date, $3, 'other') ON CONFLICT DO NOTHING`, [hash, at, name]);
    const call = (hash: string, at: string, tool: string, ok = true, self = false) =>
      pool.query(`INSERT INTO mcp_tool_calls (tool, ok, caller_hash, created_at, is_self) VALUES ($1, $2, $3, $4, $5)`, [tool, ok, hash, at, self]);

    // claude-ai: два разных дня, разные суточные хэши — вернулась программа.
    await client('h-claude-1', daysAgo(1), 'claude-ai');
    await call('h-claude-1', daysAgo(1), 'get_weather');
    await call('h-claude-1', daysAgo(1), 'get_weather');
    await client('h-claude-2', daysAgo(5), 'claude-ai');
    await call('h-claude-2', daysAgo(5), 'get_tours', false);
    // cursor: один день.
    await client('h-cursor', daysAgo(2), 'cursor');
    await call('h-cursor', daysAgo(2), 'search');
    // Безымянные два дня — в «вернувшиеся» не идут.
    await client('h-anon-1', daysAgo(3), null);
    await call('h-anon-1', daysAgo(3), 'get_place_info');
    await client('h-anon-2', daysAgo(4), null);
    await call('h-anon-2', daysAgo(4), 'get_place_info');
    // Проверка каталога, свой вызов и старый вызов за окном — мимо.
    await client('h-probe', daysAgo(1), 'mcp-verifier');
    await call('h-probe', daysAgo(1), 'get_tours');
    await client('h-own', daysAgo(1), 'claude-code');
    await call('h-own', daysAgo(1), 'get_tours', true, true);
    await client('h-old', daysAgo(40), 'claude-ai');
    await call('h-old', daysAgo(40), 'get_tours');

    const a2a = (at: string, op: string, agent: string, ok = true) => pool.query(
      `INSERT INTO a2a_requests (created_at, binding, op, version, ok, agent, ua_family, caller_hash, is_self)
       VALUES ($1, 'jsonrpc', $2, '1.0', $3, $4, 'other', 'a2a-hash', FALSE)`, [at, op, ok, agent]);
    await a2a(daysAgo(1), 'SendMessage', 'TravelBot/2.1');
    await a2a(daysAgo(6), 'SendMessage', 'TravelBot/2.1');
    await a2a(daysAgo(6), 'card', 'TravelBot/2.1');
    await a2a(daysAgo(2), 'SendMessage', 'OnceAgent/1.0', false);
    await a2a(daysAgo(1), 'SendMessage', 'A2A-Registry-TaskProbe/1.0');

    const link = (n: number, opened: boolean) => pool.query(
      `INSERT INTO mcp_handoffs (token_hash, tool_name, target_path, target_type, created_at, expires_at, first_opened_at)
       VALUES ($1, 'make_trip_plan', '/planner', 'planner', $2, $2::timestamptz + INTERVAL '7 days', $3)`,
      [String(n).repeat(64).slice(0, 64), daysAgo(2), opened ? daysAgo(1) : null]);
    await link(1, true);
    await link(2, false);
    await pool.query(
      `INSERT INTO funnel_events (step, entity_id, visitor_hash, is_self, created_at)
       VALUES ('agent_draft_created', 'create_lead', NULL, FALSE, $1), ('agent_draft_opened', 'create_lead', NULL, FALSE, $1),
              ('agent_draft_created', 'create_lead', NULL, TRUE, $1)`, [daysAgo(1)]);
  });

  afterAll(async () => {
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('MCP: программы с днями активности, без проверок, своих и старых', async () => {
    const r = await readAgentReturn(now, pool as never);
    if (!r.mcp.ok) throw new Error(r.mcp.error);
    const byName = Object.fromEntries(r.mcp.value.clients.map((c) => [c.name ?? 'null', c]));
    expect(Object.keys(byName).sort()).toEqual(['claude-ai', 'cursor', 'null']);
    expect(byName['claude-ai']).toMatchObject({ days_active: 2, calls: 3, ok_calls: 2, top_tools: ['get_weather', 'get_tours'] });
    expect(byName.cursor).toMatchObject({ days_active: 1, calls: 1 });
    expect(r.mcp.value).toMatchObject({ named: 2, returned: 1, unnamed_calls: 2 });
  });

  it('инструменты вернувшихся отдельно от разовых и безымянных', async () => {
    const r = await readAgentReturn(now, pool as never);
    if (!r.mcp_tools.ok) throw new Error(r.mcp_tools.error);
    expect(r.mcp_tools.value).toEqual([
      { tool: 'get_weather', returning: 2, once: 0, unnamed: 0 },
      { tool: 'get_tours', returning: 1, once: 0, unnamed: 0 },
      { tool: 'get_place_info', returning: 0, once: 0, unnamed: 2 },
      { tool: 'search', returning: 0, once: 1, unnamed: 0 },
    ]);
  });

  it('A2A: внешний агент два дня, визитка и реестр мимо', async () => {
    const r = await readAgentReturn(now, pool as never);
    if (!r.a2a.ok) throw new Error(r.a2a.error);
    expect(r.a2a.value.agents.map((a) => [a.name, a.days_active, a.calls])).toEqual([
      ['TravelBot/2.1', 2, 2],
      ['OnceAgent/1.0', 1, 1],
    ]);
    expect(r.a2a.value.returned).toBe(1);
  });

  it('мост к человеку: ссылки агентов и черновики без своих', async () => {
    const r = await readAgentReturn(now, pool as never);
    if (!r.bridge.ok) throw new Error(r.bridge.error);
    expect(r.bridge.value).toEqual({ links_issued: 2, links_opened: 1, drafts_created: 1, drafts_opened: 1, drafts_sent: 0 });
  });

  it('строка дайджеста — счёт без имён программ', async () => {
    const line = agentReturnLine(await readAgentReturn(now, pool as never));
    expect(line).toBe('ИИ-агенты за 30 дней: MCP — программ 2, вернулись 1, вызовов без имени 2; A2A — агентов 2, вернулись 1; ссылок людям 2, открыто 1');
    expect(line).not.toMatch(/claude|cursor|TravelBot/i);
    expect(RETURN_MIN_DAYS).toBe(2);
  });

  it('упавший запрос — «не прочитано» у своей части, остальные стоят', async () => {
    const broken = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM a2a_requests')) throw Object.assign(new Error('нет таблицы'), { code: '42P01' });
        return pool.query(sql, params);
      },
    };
    const r = await readAgentReturn(now, broken as never);
    expect(r.a2a.ok).toBe(false);
    expect(r.mcp.ok).toBe(true);
    expect(agentReturnLine(r)).toContain('A2A — не прочитано');
  });
});
