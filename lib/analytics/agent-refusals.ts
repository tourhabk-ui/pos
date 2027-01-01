/**
 * Отказы ИИ-агентам по лимиту запросов (#5041, шаг 1 — замер).
 *
 * `middleware.ts` держит один предел на всех — запросов в минуту с IP. Агенты
 * ChatGPT, Claude и агентских браузеров ходят с общих адресов своих облаков,
 * и агент одного туриста может получить 429 из-за чужих запросов. Случалось
 * ли это, не видел никто: ответ 429 агенту уже пишется в
 * `ai_crawler_hits_daily` (прокси start.js сообщает код каждого ответа
 * семейства ИИ), но нигде не показывался. Здесь — только чтение, защищённая
 * зона не тронута; шаг 2 (ключ лимита по подписи агента) — по замеру и слову
 * владельца.
 *
 * Чего замер не видит, названо: агента, чей User-Agent себя не называет, и
 * подписи Web Bot Auth — заголовки в журнал не пишутся.
 */

export const AGENT_REFUSALS_WINDOW_DAYS = 14;

export const AGENT_REFUSALS_SQL = `
  SELECT ua_family,
         COALESCE(SUM(hits) FILTER (WHERE status_code = 429), 0)::int AS refused,
         COALESCE(SUM(hits), 0)::int AS total
    FROM ai_crawler_hits_daily
   WHERE day > (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - $1::int
   GROUP BY ua_family`;

export interface AgentRefusalRow { ua_family: string; refused: number; total: number }

export interface AgentRefusals {
  days: number;
  total: number;
  refused: number;
  /** Семейства с отказами, больше отказов — выше. */
  byFamily: AgentRefusalRow[];
}

export function summarizeAgentRefusals(rows: readonly AgentRefusalRow[], days = AGENT_REFUSALS_WINDOW_DAYS): AgentRefusals {
  const clean = rows
    .map((r) => ({ ua_family: String(r.ua_family), refused: Math.max(0, Number(r.refused) || 0), total: Math.max(0, Number(r.total) || 0) }));
  return {
    days,
    total: clean.reduce((s, r) => s + r.total, 0),
    refused: clean.reduce((s, r) => s + r.refused, 0),
    byFamily: clean.filter((r) => r.refused > 0).sort((a, b) => b.refused - a.refused || a.ua_family.localeCompare(b.ua_family)),
  };
}

/** Одна строка для админки. Ноль запросов — «замерять нечего», а не «отказов нет». */
export function agentRefusalsLine(s: AgentRefusals): string {
  const n = (x: number) => x.toLocaleString('ru-RU');
  if (s.total === 0) return `За ${s.days} дней запросов ИИ-агентов в журнале нет — замерять нечего.`;
  if (s.refused === 0) return `За ${s.days} дней отказов по лимиту ИИ-агентам нет: 0 из ${n(s.total)} запросов.`;
  return `За ${s.days} дней ИИ-агенты получили отказ по лимиту ${n(s.refused)} раз из ${n(s.total)} запросов.`;
}
