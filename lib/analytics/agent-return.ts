/**
 * Возвращаются ли ИИ-агенты (#4947): кто из внешних программ зовёт Ведар не
 * один день, что зовут вернувшиеся и открывает ли человек то, что дал агент.
 *
 * Цель Ведара — чтобы ИИ-агенты приходили к нему напрямую через MCP и A2A.
 * Must-have для агента — тот же клиент возвращается и зовёт инструменты по
 * делу, а человек открывает выданную ссылку. До этого журналы отвечали только
 * «сколько за сутки»: хэш вызывающего суточный (152-ФЗ, миграции 861 и 872).
 *
 * Как без слежки: «тот же клиент» — это имя ПРОГРАММЫ, которым клиент сам
 * представляется в `initialize` (`mcp_clients.client_name`) или заголовком
 * A2A (`a2a_requests.agent`). Это не человек: одно «claude-ai» — тысячи разных
 * людей, и «вернулся» здесь значит «вернулась программа». Клиент без имени —
 * отдельной строкой: сложить безымянных в одного вернувшегося нельзя.
 *
 * Отсев тот же, что у сводки суток: свои вызовы, проверки, реестр и каталоги
 * (lib/mcp/probe-clients, lib/a2a/agent-kind). Пустой ответ инструмента журнал
 * не пишет — его здесь нет и не выдумывается; отказ (ok = false) — есть.
 */
import { pool } from '@/lib/db-pool';
import { PROBE_PARAMS, probeCallSql } from '@/lib/mcp/probe-clients';
import { A2A_EXTERNAL_PARAMS, a2aExternalSql } from '@/lib/a2a/agent-kind';

export const AGENT_RETURN_DAYS = 30;
/** Клиент «вернулся», если звал Ведар хотя бы в столько разных камчатских суток. */
export const RETURN_MIN_DAYS = 2;
/** Подпись безымянного клиента: программа не назвала себя. */
export const UNNAMED_CLIENT = 'не представился';

const KDAY = (col: string) => `(${col} AT TIME ZONE 'Asia/Kamchatka')::date`;

/**
 * MCP по программам. $1–$3 — правило проверок, $4 — начало окна.
 * top_tools — три самых вызываемых инструмента программы.
 */
export const MCP_CLIENTS_RETURN_SQL = `
  WITH calls AS (
    SELECT t.tool, t.ok, ${KDAY('t.created_at')} AS kday, c.client_name
      FROM mcp_tool_calls t
      LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
     WHERE t.created_at >= $4::timestamptz
       AND t.is_self = FALSE
       AND NOT ${probeCallSql('t', '$1', '$2', '$3')}
  ),
  per_tool AS (
    SELECT client_name, tool, COUNT(*) AS n,
           ROW_NUMBER() OVER (PARTITION BY client_name ORDER BY COUNT(*) DESC, tool) AS rn
      FROM calls GROUP BY client_name, tool
  )
  SELECT c.client_name,
         COUNT(DISTINCT c.kday)::int            AS days_active,
         COUNT(*)::int                          AS calls,
         COUNT(*) FILTER (WHERE c.ok)::int      AS ok_calls,
         (SELECT array_agg(p.tool ORDER BY p.rn) FROM per_tool p
           WHERE p.client_name IS NOT DISTINCT FROM c.client_name AND p.rn <= 3) AS top_tools
    FROM calls c
   GROUP BY c.client_name
   ORDER BY days_active DESC, calls DESC
   LIMIT 30`;

/**
 * Инструменты у вернувшихся программ против разовых. $1–$3 — правило проверок,
 * $4 — начало окна, $5 — порог дней. Безымянные — отдельно, в returning их нет.
 */
export const MCP_TOOLS_BY_RETURN_SQL = `
  WITH calls AS (
    SELECT t.tool, ${KDAY('t.created_at')} AS kday, c.client_name
      FROM mcp_tool_calls t
      LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
     WHERE t.created_at >= $4::timestamptz
       AND t.is_self = FALSE
       AND NOT ${probeCallSql('t', '$1', '$2', '$3')}
  ),
  clients AS (
    SELECT client_name, COUNT(DISTINCT kday) AS days FROM calls GROUP BY client_name
  )
  SELECT calls.tool,
         CASE WHEN calls.client_name IS NULL THEN 'unnamed'
              WHEN cl.days >= $5::int THEN 'returning'
              ELSE 'once' END AS cohort,
         COUNT(*)::int AS calls
    FROM calls JOIN clients cl ON cl.client_name IS NOT DISTINCT FROM calls.client_name
   GROUP BY 1, 2
   ORDER BY calls DESC, calls.tool`;

/** A2A по самоназванию агента. $1–$3 — правило внешнего агента, $4 — начало окна. */
export const A2A_AGENTS_RETURN_SQL = `
  SELECT r.agent,
         COUNT(DISTINCT ${KDAY('r.created_at')})::int AS days_active,
         COUNT(*)::int                               AS requests,
         COUNT(*) FILTER (WHERE r.ok)::int           AS ok_requests
    FROM a2a_requests r
   WHERE r.created_at >= $4::timestamptz
     AND r.op <> 'card'
     AND ${a2aExternalSql('r', '$1', '$2', '$3')}
   GROUP BY r.agent
   ORDER BY days_active DESC, requests DESC
   LIMIT 30`;

/** Ссылки, которые агенты выдали людям, и черновики заявок. $1 — начало окна. */
export const AGENT_BRIDGE_SQL = `
  SELECT (SELECT COUNT(*) FROM mcp_handoffs WHERE created_at >= $1::timestamptz)::int AS links_issued,
         (SELECT COUNT(*) FROM mcp_handoffs WHERE created_at >= $1::timestamptz AND first_opened_at IS NOT NULL)::int AS links_opened,
         (SELECT COUNT(*) FROM funnel_events WHERE step = 'agent_draft_created' AND is_self = FALSE AND created_at >= $1::timestamptz)::int AS drafts_created,
         (SELECT COUNT(*) FROM funnel_events WHERE step = 'agent_draft_opened' AND is_self = FALSE AND created_at >= $1::timestamptz)::int AS drafts_opened,
         (SELECT COUNT(*) FROM funnel_events WHERE step = 'agent_draft_sent' AND is_self = FALSE AND created_at >= $1::timestamptz)::int AS drafts_sent`;

export interface ClientReturn {
  /** null — программа не представилась. */
  name: string | null;
  days_active: number;
  calls: number;
  ok_calls: number;
  top_tools: string[];
}

export interface ToolCohort { tool: string; returning: number; once: number; unnamed: number }

export interface AgentBridge {
  links_issued: number;
  links_opened: number;
  drafts_created: number;
  drafts_opened: number;
  drafts_sent: number;
}

/** Три исхода (§4.0): посчитано, не посчитано — и это не ноль. */
export type Part<T> = { ok: true; value: T } | { ok: false; error: string };

export interface AgentReturn {
  days: number;
  since: string;
  mcp: Part<{ clients: ClientReturn[]; named: number; returned: number; unnamed_calls: number }>;
  mcp_tools: Part<ToolCohort[]>;
  a2a: Part<{ agents: ClientReturn[]; returned: number }>;
  bridge: Part<AgentBridge>;
  /** Чего этот отчёт не знает по построению — пишется в подпись, а не прячется. */
  unknowns: string[];
}

type Exec = { query: <R>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> };

async function part<T>(name: string, run: () => Promise<T>): Promise<Part<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown } | null;
    console.error(`[agent-return] ${name} не прочитано:`, typeof e?.code === 'string' ? e.code : 'нет SQLSTATE',
      typeof e?.message === 'string' ? e.message.slice(0, 200) : '');
    return { ok: false, error: 'не загрузилось' };
  }
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function readAgentReturn(now: Date = new Date(), exec: Exec = pool as unknown as Exec): Promise<AgentReturn> {
  const since = new Date(now.getTime() - AGENT_RETURN_DAYS * 86_400_000).toISOString();

  // Запросы по одному: на общем пуле это разные соединения, но отказ одного
  // не должен ронять соседей, и порядок чтения — один на все прогоны.
  const mcp = await part('MCP по программам', async () => {
    const { rows } = await exec.query<{ client_name: string | null; days_active: unknown; calls: unknown; ok_calls: unknown; top_tools: string[] | null }>(
      MCP_CLIENTS_RETURN_SQL, [...PROBE_PARAMS, since],
    );
    const clients = rows.map((r) => ({
      name: r.client_name, days_active: num(r.days_active), calls: num(r.calls), ok_calls: num(r.ok_calls),
      top_tools: Array.isArray(r.top_tools) ? r.top_tools : [],
    }));
    const named = clients.filter((c) => c.name !== null);
    return {
      clients,
      named: named.length,
      returned: named.filter((c) => c.days_active >= RETURN_MIN_DAYS).length,
      unnamed_calls: clients.filter((c) => c.name === null).reduce((s, c) => s + c.calls, 0),
    };
  });

  const mcpTools = await part('MCP: инструменты вернувшихся', async () => {
    const { rows } = await exec.query<{ tool: string; cohort: 'returning' | 'once' | 'unnamed'; calls: unknown }>(
      MCP_TOOLS_BY_RETURN_SQL, [...PROBE_PARAMS, since, RETURN_MIN_DAYS],
    );
    const by = new Map<string, ToolCohort>();
    for (const r of rows) {
      const t = by.get(r.tool) ?? { tool: r.tool, returning: 0, once: 0, unnamed: 0 };
      t[r.cohort] += num(r.calls);
      by.set(r.tool, t);
    }
    return [...by.values()].sort((a, b) => b.returning - a.returning || (b.once + b.unnamed) - (a.once + a.unnamed) || a.tool.localeCompare(b.tool));
  });

  const a2a = await part('A2A по агентам', async () => {
    const { rows } = await exec.query<{ agent: string; days_active: unknown; requests: unknown; ok_requests: unknown }>(
      A2A_AGENTS_RETURN_SQL, [...A2A_EXTERNAL_PARAMS, since],
    );
    const agents = rows.map((r) => ({
      name: r.agent, days_active: num(r.days_active), calls: num(r.requests), ok_calls: num(r.ok_requests), top_tools: [],
    }));
    return { agents, returned: agents.filter((a) => a.days_active >= RETURN_MIN_DAYS).length };
  });

  const bridge = await part('ссылки агентов', async () => {
    const { rows: [r] } = await exec.query<Record<keyof AgentBridge, unknown>>(AGENT_BRIDGE_SQL, [since]);
    if (!r) throw new Error('нет строки');
    return {
      links_issued: num(r.links_issued), links_opened: num(r.links_opened),
      drafts_created: num(r.drafts_created), drafts_opened: num(r.drafts_opened), drafts_sent: num(r.drafts_sent),
    };
  });

  return {
    days: AGENT_RETURN_DAYS,
    since,
    mcp,
    mcp_tools: mcpTools,
    a2a,
    bridge,
    unknowns: [
      'вернулась программа, а не человек: одно имя клиента — много разных людей',
      'пустой ответ инструмента журнал не пишет — видны только отказы',
    ],
  };
}

/** Строка дайджеста: три числа, по которым видно, возвращаются ли агенты. Не прочитано — так и сказано. */
export function agentReturnLine(r: AgentReturn): string {
  const mcp = r.mcp.ok
    ? `MCP — программ ${r.mcp.value.named}, вернулись ${r.mcp.value.returned}${r.mcp.value.unnamed_calls > 0 ? `, вызовов без имени ${r.mcp.value.unnamed_calls}` : ''}`
    : 'MCP — не прочитано';
  const a2a = r.a2a.ok ? `A2A — агентов ${r.a2a.value.agents.length}, вернулись ${r.a2a.value.returned}` : 'A2A — не прочитано';
  const bridge = r.bridge.ok
    ? `ссылок людям ${r.bridge.value.links_issued}, открыто ${r.bridge.value.links_opened}`
    : 'ссылки — не прочитано';
  return `ИИ-агенты за ${r.days} дней: ${mcp}; ${a2a}; ${bridge}`;
}
