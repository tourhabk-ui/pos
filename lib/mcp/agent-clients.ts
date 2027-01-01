/**
 * Какие ИИ-программы возвращаются к Ведару и что они зовут (#4947).
 *
 * Итог камчатских суток лежит в `agent_clients_daily` (миграция 1660): имя
 * программы, инструмент и числа, без хэша вызывающего. Отчёт читает только его.
 *
 *  - Суток нет в `agent_clients_days` — «не посчитано», а не «никто не пришёл».
 *  - Свои вызовы (`is_self`) и проверки в итог не пишутся. При чтении имя
 *    проверяется ещё раз: программа, узнанная проверкой позже, уходит из
 *    отчёта и задним числом. Сутки, посчитанные по прежнему правилу, крон
 *    пересчитывает, пока целы журналы.
 *  - Имя называет сама программа. Одно имя — это много разных людей, поэтому
 *    «вернулась» — про программу, и экран с дайджестом говорят это словами.
 *  - Вызов инструмента через A2A пишут оба журнала (исполнитель общий). В итог
 *    он идёт один раз, как A2A.
 */
import { pool } from '@/lib/db-pool';
import { DAY_MS, kamchatkaDate, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { PROBE_PARAMS, isProbeClient, probeCallSql, probeRuleId, ruleFingerprint } from '@/lib/mcp/probe-clients';
import { A2A_AGENT_KIND_RULE_ID, A2A_EXTERNAL_PARAMS, a2aAgentKind, a2aExternalSql } from '@/lib/a2a/agent-kind';
import { A2A_CLIENT_REFUSAL_CODES } from '@/lib/a2a/client-refusal-codes';
import { EMPTY_AWARE_TOOLS, NOTHING_FOUND } from '@/lib/mcp/source-note';

type Db = Pick<typeof pool, 'query'>;
type Tx = Db & { release?: () => void };

export const AGENT_WINDOW_DAYS = 30;
/** Журналы целы 90 суток; запас — чтобы крайние сутки не считались по полустёртому. */
export const ROLLUP_BACK_DAYS = 85;
/** Сутки пересчитываются по этому отпечатку: сменился отсев проверок — сменился и он. */
export const AGENT_CLIENTS_RULE_ID = ruleFingerprint([probeRuleId(PROBE_PARAMS), A2A_AGENT_KIND_RULE_ID, 1]);

/** Метки A2A, за которыми нет имени программы (lib/a2a/journal, agentLabel). */
export const UNNAMED_AGENT_LABELS: readonly string[] = ['не представился', 'не разобран', 'браузер'];

/** Вопрос словами по A2A — не инструмент из списка, но самое частое обращение. */
export const A2A_QUESTION_TOOL = 'вопрос словами';

/** $1, $2 — границы суток, $3 — дата, $4–$6 — отсев проверок, $7 — код пустого ответа, $8 — где пустоту видно. */
export const MCP_DAY_SQL = `
INSERT INTO agent_clients_daily (day, via, client, tool, calls, ok_calls, empty_calls)
SELECT $3::date, 'mcp', COALESCE(c.client_name, ''), t.tool, COUNT(*), COUNT(*) FILTER (WHERE t.ok),
       CASE WHEN t.tool = ANY($8::text[])
             AND $1::timestamptz >= (SELECT MIN(f.created_at) FROM mcp_tool_calls f WHERE f.error_code = $7::text)
            THEN COUNT(*) FILTER (WHERE t.ok AND t.error_code = $7::text) END
  FROM mcp_tool_calls t
  LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
 WHERE t.created_at >= $1::timestamptz AND t.created_at < $2::timestamptz
   AND t.is_self = FALSE AND NOT ${probeCallSql('t', '$4', '$5', '$6')}
   AND NOT EXISTS (
     SELECT 1 FROM a2a_requests a
      WHERE a.caller_hash = t.caller_hash AND a.tool = t.tool
        AND a.created_at BETWEEN t.created_at - INTERVAL '1 minute' AND t.created_at + INTERVAL '1 minute')
 GROUP BY 3, 4`;

/** $1, $2 — границы суток, $3 — дата, $4–$6 — отсев реестров и проб, $7 — отказы по закрытому списку и пределу, $8 — метки без имени, $9 — вопрос словами, $10 — где пустоту видно, $11 — код пустого ответа. Пустота записана в строке MCP того же вызова: берём ближайшую по времени. */
export const A2A_DAY_SQL = `
INSERT INTO agent_clients_daily (day, via, client, tool, calls, ok_calls, empty_calls)
SELECT $3::date, 'a2a', CASE WHEN r.agent = ANY($8::text[]) THEN '' ELSE r.agent END,
       COALESCE(r.tool, CASE WHEN r.input = 'text' THEN $9::text ELSE r.op END),
       COUNT(*), COUNT(*) FILTER (WHERE r.ok AND COALESCE(r.state, '') NOT IN ('rejected', 'failed')),
       CASE WHEN BOOL_OR(r.tool = ANY($10::text[]))
             AND $1::timestamptz >= (SELECT MIN(f.created_at) FROM mcp_tool_calls f WHERE f.error_code = $11::text)
            THEN COUNT(*) FILTER (WHERE r.ok AND COALESCE(r.state, '') NOT IN ('rejected', 'failed') AND m.error_code = $11::text) END
  FROM a2a_requests r
  LEFT JOIN LATERAL (
    SELECT t.error_code FROM mcp_tool_calls t
     WHERE t.caller_hash = r.caller_hash AND t.tool = r.tool AND t.ok
       AND t.created_at BETWEEN r.created_at - INTERVAL '1 minute' AND r.created_at + INTERVAL '1 minute'
     ORDER BY ABS(EXTRACT(EPOCH FROM t.created_at - r.created_at)) LIMIT 1) m ON TRUE
 WHERE r.created_at >= $1::timestamptz AND r.created_at < $2::timestamptz
   AND r.op <> 'card' AND ${a2aExternalSql('r', '$4', '$5', '$6')}
   AND COALESCE(r.error_code, '') <> ALL($7::text[])
 GROUP BY 3, 4`;

/** Одни сутки целиком, на клиенте открытой транзакции: прежний итог суток снимается. */
export async function countAgentClientsDay(tx: Db, day: string): Promise<void> {
  const from = kamchatkaDayStart(day);
  const to = new Date(from.getTime() + DAY_MS);
  await tx.query('DELETE FROM agent_clients_daily WHERE day = $1::date', [day]);
  await tx.query(MCP_DAY_SQL, [from, to, day, ...PROBE_PARAMS, NOTHING_FOUND, [...EMPTY_AWARE_TOOLS]]);
  await tx.query(A2A_DAY_SQL, [from, to, day, ...A2A_EXTERNAL_PARAMS, [...A2A_CLIENT_REFUSAL_CODES], [...UNNAMED_AGENT_LABELS], A2A_QUESTION_TOOL, [...EMPTY_AWARE_TOOLS], NOTHING_FOUND]);
  await tx.query(
    `INSERT INTO agent_clients_days (day, rule_id) VALUES ($1::date, $2)
     ON CONFLICT (day) DO UPDATE SET rule_id = EXCLUDED.rule_id, counted_at = NOW()`,
    [day, AGENT_CLIENTS_RULE_ID],
  );
}

export interface RollupResult { counted: number; failed: Array<{ day: string; reason: string }> }

/**
 * Досчитать закрытые сутки, которых в итоге нет или которые посчитаны по
 * прежнему правилу. Сутки независимы: упавшие названы, остальные записаны.
 */
export async function rollupAgentClients(now: Date, db: { connect: () => Promise<Tx>; query: Db['query'] } = pool): Promise<RollupResult> {
  const today = kamchatkaDate(now);
  const { rows } = await db.query<{ day: string }>(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day
       FROM generate_series($1::date, $2::date, INTERVAL '1 day') d
      WHERE NOT EXISTS (SELECT 1 FROM agent_clients_days c WHERE c.day = d::date AND c.rule_id = $3)
      ORDER BY d`,
    [shiftDate(today, -ROLLUP_BACK_DAYS), shiftDate(today, -1), AGENT_CLIENTS_RULE_ID],
  );
  const result: RollupResult = { counted: 0, failed: [] };
  for (const { day } of rows) {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await countAgentClientsDay(tx, day);
      await tx.query('COMMIT');
      result.counted += 1;
    } catch (err) {
      const reason = `${(err as { code?: string })?.code ?? 'нет SQLSTATE'}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200);
      console.error(`[agent-clients] сутки ${day} не посчитаны:`, reason);
      result.failed.push({ day, reason });
      await tx.query('ROLLBACK').catch((e: unknown) => console.error('[agent-clients] откат не прошёл:', e instanceof Error ? e.message : String(e)));
    } finally {
      tx.release?.();
    }
  }
  return result;
}

export interface AgentClientRow { via: 'mcp' | 'a2a'; client: string; days: number; calls: number; ok_calls: number }
/** `empty_of` — у скольких вызовов пустоту было видно; null — у инструмента она не различается. */
export interface AgentToolRow { tool: string; repeat: number; once: number; calls: number; ok_calls: number; empty: number | null; empty_of: number | null }
export interface AgentBridge { links: number; links_opened: number; links_acted: number; drafts: number; drafts_opened: number; drafts_sent: number }
export interface AgentClientsReport {
  from: string; to: string;
  /** Сколько суток окна посчитано; меньше 30 — числа неполные. */
  days_counted: number;
  /** Программы с именем; «вернулись» — были в двух и больше разных сутках. */
  named: number; returned: number;
  clients: AgentClientRow[];
  /** Вызовы без имени программы: сколько их программ, неизвестно. */
  unnamed: { calls: number; ok_calls: number; days: number };
  tools: AgentToolRow[];
  /** Тридцать суток перед окном; null — посчитаны не все. */
  previous: { named: number; returned: number } | null;
  bridge: AgentBridge;
}

interface DailyRow { day: string; via: 'mcp' | 'a2a'; client: string; tool: string; calls: number; ok_calls: number; empty_calls: number | null }

/** Имя, которое нынешнее правило считает внешней программой. */
const external = (r: Pick<DailyRow, 'via' | 'client'>): boolean =>
  r.client === '' || (r.via === 'mcp' ? !isProbeClient(r.client, null) : a2aAgentKind(r.client, '', false) === 'external');

function clientsOf(rows: readonly DailyRow[]): AgentClientRow[] {
  const map = new Map<string, AgentClientRow & { seen: Set<string> }>();
  for (const r of rows) {
    if (r.client === '') continue;
    const key = `${r.via}|${r.client}`;
    const c = map.get(key) ?? { via: r.via, client: r.client, days: 0, calls: 0, ok_calls: 0, seen: new Set<string>() };
    c.seen.add(r.day);
    c.calls += r.calls;
    c.ok_calls += r.ok_calls;
    map.set(key, c);
  }
  return [...map.values()]
    .map(({ seen, ...c }) => ({ ...c, days: seen.size }))
    .sort((a, b) => b.days - a.days || b.calls - a.calls || a.client.localeCompare(b.client));
}

/** Отчёт из строк итога. Чистая функция; проверяется без базы. */
export function buildAgentClients(
  all: readonly DailyRow[], counted: readonly string[], bridge: AgentBridge, now: Date,
): AgentClientsReport {
  const to = shiftDate(kamchatkaDate(now), -1);
  const from = shiftDate(to, 1 - AGENT_WINDOW_DAYS);
  const rows = all.filter(external);
  const current = rows.filter((r) => r.day >= from);
  const clients = clientsOf(current);
  const back = new Set(clients.filter((c) => c.days >= 2).map((c) => `${c.via}|${c.client}`));
  const tools = new Map<string, AgentToolRow>();
  const unnamedDays = new Set<string>();
  const unnamed = { calls: 0, ok_calls: 0, days: 0 };
  for (const r of current) {
    const t = tools.get(r.tool) ?? { tool: r.tool, repeat: 0, once: 0, calls: 0, ok_calls: 0, empty: null, empty_of: null };
    t.calls += r.calls;
    t.ok_calls += r.ok_calls;
    if (r.empty_calls !== null) { t.empty = (t.empty ?? 0) + r.empty_calls; t.empty_of = (t.empty_of ?? 0) + r.calls; }
    if (r.client === '') {
      unnamedDays.add(r.day); unnamed.calls += r.calls; unnamed.ok_calls += r.ok_calls;
    } else if (back.has(`${r.via}|${r.client}`)) t.repeat += r.calls;
    else t.once += r.calls;
    tools.set(r.tool, t);
  }
  unnamed.days = unnamedDays.size;
  const before = clientsOf(rows.filter((r) => r.day < from));
  const daysBefore = counted.filter((d) => d < from).length;
  return {
    from, to, days_counted: counted.filter((d) => d >= from).length,
    named: clients.length, returned: back.size, clients, unnamed,
    tools: [...tools.values()].sort((a, b) => b.repeat - a.repeat || b.calls - a.calls || a.tool.localeCompare(b.tool)),
    previous: daysBefore === AGENT_WINDOW_DAYS ? { named: before.length, returned: before.filter((c) => c.days >= 2).length } : null,
    bridge,
  };
}

/** Ссылки «продолжить в Ведаре» и черновики заявок: что из выданного агентом открыл человек. */
export const BRIDGE_SQL = `
SELECT (SELECT COUNT(*) FROM mcp_handoffs h WHERE h.created_at >= $1::timestamptz AND h.created_at < $2::timestamptz)::int AS links,
       (SELECT COUNT(*) FROM mcp_handoffs h WHERE h.created_at >= $1::timestamptz AND h.created_at < $2::timestamptz AND h.first_opened_at IS NOT NULL)::int AS links_opened,
       (SELECT COUNT(DISTINCT e.handoff_id) FROM mcp_handoff_events e JOIN mcp_handoffs h ON h.id = e.handoff_id
         WHERE h.created_at >= $1::timestamptz AND h.created_at < $2::timestamptz AND e.event_type = 'attributed_action')::int AS links_acted,
       COALESCE(SUM(d.created), 0)::int AS drafts, COALESCE(SUM(d.opened), 0)::int AS drafts_opened, COALESCE(SUM(d.sent), 0)::int AS drafts_sent
  FROM (SELECT created, opened, sent FROM mcp_pending_daily
         WHERE is_self = FALSE AND day >= $3::date AND day <= $4::date
        UNION ALL
        SELECT 1, (opened_at IS NOT NULL)::int, (sent_at IS NOT NULL)::int FROM mcp_pending_requests
         WHERE is_self = FALSE AND created_at >= $1::timestamptz AND created_at < $2::timestamptz) d`;

/** Отчёт за 30 закрытых суток. Бросает, когда база не ответила: «не прочитано», а не нули. */
export async function loadAgentClients(now: Date, db: Db = pool): Promise<AgentClientsReport> {
  const today = kamchatkaDate(now);
  const start = shiftDate(today, -2 * AGENT_WINDOW_DAYS);
  const from = shiftDate(today, -AGENT_WINDOW_DAYS);
  const daily = await db.query<DailyRow>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, via, client, tool, calls, ok_calls, empty_calls
       FROM agent_clients_daily WHERE day >= $1::date AND day < $2::date`, [start, today]);
  const days = await db.query<{ day: string }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day FROM agent_clients_days WHERE day >= $1::date AND day < $2::date`, [start, today]);
  const bridge = await db.query<AgentBridge>(BRIDGE_SQL, [kamchatkaDayStart(from), kamchatkaDayStart(today), from, shiftDate(today, -1)]);
  if (!bridge.rows[0]) throw new Error('счёт ссылок вернулся пустым');
  return buildAgentClients(daily.rows, days.rows.map((r) => r.day), bridge.rows[0], now);
}

/** Три строки для утренней сводки владельцу. */
export function agentClientsWords(r: AgentClientsReport | null): string[] {
  if (!r) return ['ИИ-агенты: не прочитано'];
  if (r.days_counted === 0) return ['ИИ-агенты: ещё не посчитано'];
  const part = r.days_counted < AGENT_WINDOW_DAYS ? ` (посчитано суток: ${r.days_counted} из ${AGENT_WINDOW_DAYS})` : '';
  const before = r.previous ? `; за 30 дней до этого — ${r.previous.named} и ${r.previous.returned}` : '';
  const top = r.tools.filter((t) => t.repeat > 0).slice(0, 3).map((t) => `${t.tool} ${t.repeat}`).join(', ');
  return [
    `ИИ-агенты за 30 дней${part}: программ с именем ${r.named}, из них вернулись ${r.returned}${before}. Вернулась программа, а не человек.`,
    ...(top ? [`Вернувшиеся чаще всего зовут: ${top}.`] : []),
    `Человек открыл ссылок от агентов: ${r.bridge.links_opened} из ${r.bridge.links}; черновиков заявок: открыто ${r.bridge.drafts_opened} из ${r.bridge.drafts}, отправлено ${r.bridge.drafts_sent}.`,
  ];
}
