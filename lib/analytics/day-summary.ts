/**
 * Сводка суток для обзора админки (слово владельца 22.10: «в главной
 * админской панели покажи числа: люди, MCP и A2A и кол-во взаимодействий с
 * Кузьмичом за сутки»).
 *
 * Четыре числа за камчатские сутки «сегодня» и «вчера», каждое — своим
 * запросом и со своим исходом: одно не прочиталось — остальные стоят, а у
 * несчитанного вместо числа ошибка (§4.0: «не загрузилось» ≠ 0).
 *
 * Правила счёта — те же, что на подробных страницах, а не свои:
 * - люди — уникальные посетители `page_views` без ботов и своих заходов,
 *   как визиты воронки (lib/analytics/funnel-window);
 * - MCP — внешние вызовы: без метки владельца и без проверок
 *   (lib/mcp/probe-clients), как на /hub/admin/mcp;
 * - A2A — обращения внешних агентов без чтения визитки (op = 'card'), без
 *   своих, реестра A2A и проб (lib/a2a/agent-kind), как на /hub/admin/a2a;
 *   без отказов клиенту по чёрному списку и пределу (lib/a2a/client-refusal-codes,
 *   13.12): агент на цикле не забивает число;
 * - Кузьмич — ответы (`ai_actions_log`, `kuzmich_answer`, по строке на ответ
 *   на любой поверхности, пишется с 15.10). Метки «свой» у ответа нет: ответы
 *   владельцу в числе — так и подписано на экране.
 * - заявки — шаги воронки (`funnel_events`, #3951): брони тура
 *   (booking_submitted) и записанные заявки остальных видов
 *   (request_submitted). Бронь, заведённая ответом оператора на запрос мест
 *   (source 'seat_request'), не считается второй раз: запрос уже в числе.
 *   Свои и тестовые — отдельным числом, не в общем.
 * - черновики агентов — шаги agent_draft_*, без своих.
 *
 * Окно бывает длиннее суток (слово владельца 29.12: переключатель «7 / 30 / 90 дней»
 * стоял над этими числами и их не менял). Запросы те же, двигаются только границы:
 * последние N камчатских дней против N дней перед ними. Человека мы узнаём только в
 * пределах дня, поэтому разные посетители и вызывающие за N дней — сумма их суточных
 * чисел (dailyUnique), а не «разные за период».
 */

import { pool } from '@/lib/db-pool';
import { kamchatkaDate, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { PROBE_PARAMS, probeCallSql } from '@/lib/mcp/probe-clients';
import { A2A_EXTERNAL_PARAMS, a2aExternalSql } from '@/lib/a2a/agent-kind';
import { A2A_CLIENT_REFUSAL_CODES } from '@/lib/a2a/client-refusal-codes';
import { KUZMICH_ANSWER_ACTION } from '@/lib/kuzmich/answer-ceiling';
import { SEAT_ANSWER_BOOKING_SOURCE } from '@/lib/funnel/steps';
import { LIVE_TOURIST, SUSPECTED_MIN_REPEATS, SUSPECTED_ROWS, suspectedCte } from '@/lib/analytics/suspected-bot';

export type { Metric, DaySummary } from '@/lib/analytics/day-summary-types';
import type { Metric, DaySummary, SummaryDays, SummaryKey } from '@/lib/analytics/day-summary-types';

/** Границы окон: [вчера, сегодня) и [сегодня, сейчас]; при days = N — по N суток каждое. */
export function dayWindows(now: Date, days: SummaryDays = 1): { today: string; yesterday: string; from: Date; split: Date; to: Date } {
  const today = shiftDate(kamchatkaDate(now), 1 - days);
  const yesterday = shiftDate(today, -days);
  return { today, yesterday, from: kamchatkaDayStart(yesterday), split: kamchatkaDayStart(today), to: now };
}

type Day = 'today' | 'yesterday';
const DAY_OF = (col: string, splitParam: string) => `CASE WHEN ${col} >= ${splitParam}::timestamptz THEN 'today' ELSE 'yesterday' END`;

/** Двери ИИ-агентов в `source` заявки («вид:дверь») и у брони тура. */
export const AGENT_DOORS = ['mcp', 'a2a'] as const;
export const AGENT_BOOKING_SOURCE = 'agent';

/**
 * Заявки за двое суток по виду, двери и метке «свой». $1 — начало вчера,
 * $2 — начало сегодня, $3 — сейчас, $4 — источник брони из запроса мест.
 */
export const REQUESTS_DAY_SQL = `SELECT ${DAY_OF('created_at', '$2')} AS d,
                CASE WHEN step = 'booking_submitted' THEN 'tour' ELSE split_part(source, ':', 1) END AS kind,
                CASE WHEN step = 'booking_submitted' THEN COALESCE(source, '') ELSE split_part(source, ':', 2) END AS door,
                is_self, COUNT(*)::int AS n
           FROM funnel_events
          WHERE created_at >= $1::timestamptz AND created_at <= $3::timestamptz
            AND (step = 'request_submitted'
                 OR (step = 'booking_submitted' AND COALESCE(source, '') <> $4::text))
          GROUP BY 1, 2, 3, 4`;

/** Первый записанный шаг «заявка записана» — с него идёт учёт (#3951). */
export const REQUESTS_SINCE_SQL = `SELECT MIN(created_at) AS first_at FROM funnel_events WHERE step = 'request_submitted'`;

/** Шаги черновиков за двое суток без своих. $1..$3 — как у заявок. */
export const DRAFTS_DAY_SQL = `SELECT ${DAY_OF('created_at', '$2')} AS d,
                step, COUNT(*)::int AS n
           FROM funnel_events
          WHERE created_at >= $1::timestamptz AND created_at <= $3::timestamptz
            AND step IN ('agent_draft_created', 'agent_draft_opened', 'agent_draft_sent', 'agent_draft_expired')
            AND is_self = FALSE
          GROUP BY 1, 2`;

/** Разные за каждые камчатские сутки, сложенные по дням: за одни сутки — просто разные. */
const dailyUnique = (col: string, hash: string) => `COUNT(DISTINCT ((${col} AT TIME ZONE 'Asia/Kamchatka')::date, ${hash})) FILTER (WHERE ${hash} IS NOT NULL`;

/**
 * Свои заходы и вызовы отмечаются со 2 октября 2026 (миграция 1142), задним числом
 * отметки нет. Первый целый день — 3 октября: раньше в числах есть и владелец.
 */
export const SELF_MARKED_SINCE = '2026-10-03';

/**
 * Люди за двое окон по правилу «живой турист» (#4944) — тому же, что у Пульса,
 * дайджеста и вкладки «Люди» журнала. «Роботы» — всё, что не живой турист и не
 * свой: боты, аномалия по адресу и подозрение на автоматику.
 * $1 — начало вчера, $2 — начало сегодня, $3 — сейчас, $4 — порог повтора.
 */
export const PEOPLE_DAY_SQL = `${suspectedCte('$1::timestamptz', '$4')}
  SELECT ${DAY_OF('created_at', '$2')} AS d,
         ${dailyUnique('created_at', 'visitor_hash')} AND ${LIVE_TOURIST})::int AS visitors,
         COUNT(*) FILTER (WHERE ${LIVE_TOURIST})::int                                AS views,
         COUNT(*) FILTER (WHERE NOT ${LIVE_TOURIST} AND NOT is_self)::int            AS bot_views
    FROM ${SUSPECTED_ROWS}
   WHERE created_at >= $1::timestamptz AND created_at <= $3::timestamptz
   GROUP BY 1`;

/** Самая ранняя запись каждого числа. У заявок — вид, который пишется последним. */
export const STARTS_SQL = `SELECT
    (SELECT MIN(created_at) FROM page_views) AS people,
    (SELECT MIN(created_at) FROM mcp_tool_calls) AS mcp,
    (SELECT MIN(created_at) FROM a2a_requests) AS a2a,
    (SELECT MIN(created_at) FROM ai_actions_log WHERE action_type = $1) AS kuzmich,
    (SELECT MIN(created_at) FROM funnel_events WHERE step = 'request_submitted') AS requests,
    (SELECT MIN(created_at) FROM funnel_events WHERE step = 'agent_draft_created') AS drafts`;

async function readStarts(): Promise<DaySummary['starts']> {
  try {
    const { rows: [r] } = await pool.query<Record<SummaryKey, Date | string | null>>(STARTS_SQL, [KUZMICH_ANSWER_ACTION]);
    if (!r) return null;
    const day = (v: Date | string | null) => (v ? kamchatkaDate(new Date(v)) : null);
    const marked = (v: Date | string | null) => {
      const d = day(v);
      return d && d < SELF_MARKED_SINCE ? SELF_MARKED_SINCE : d;
    };
    return { people: marked(r.people), mcp: marked(r.mcp), a2a: day(r.a2a), kuzmich: day(r.kuzmich), requests: day(r.requests), drafts: day(r.drafts) };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    console.error('[day-summary] начало учёта не прочитано:', typeof code === 'string' ? code : 'нет SQLSTATE');
    return null;
  }
}

async function settle<T>(name: string, run: () => Promise<{ today: T; yesterday: T }>): Promise<Metric<T>> {
  try {
    return { ok: true, ...(await run()) };
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown } | null;
    console.error(`[day-summary] ${name} не прочитано:`, typeof e?.code === 'string' ? e.code : 'нет SQLSTATE',
      typeof e?.message === 'string' ? e.message.slice(0, 200) : '');
    return { ok: false, error: 'не загрузилось' };
  }
}

function pick<R extends { d: Day }, T>(rows: R[], empty: T, map: (r: R) => T): { today: T; yesterday: T } {
  const by = new Map(rows.map((r) => [r.d, r]));
  const at = (d: Day) => { const r = by.get(d); return r ? map(r) : empty; };
  return { today: at('today'), yesterday: at('yesterday') };
}

export async function readDaySummary(now: Date = new Date(), days: SummaryDays = 1): Promise<DaySummary> {
  const w = dayWindows(now, days);
  const [people, mcp, a2a, kuzmich, requests, drafts, starts] = await Promise.all([
    settle('люди', async () => {
      const { rows } = await pool.query<{ d: Day; visitors: number; views: number; bot_views: number }>(
        PEOPLE_DAY_SQL,
        [w.from, w.split, w.to, SUSPECTED_MIN_REPEATS],
      );
      return pick(rows, { visitors: 0, views: 0, bot_views: 0 }, (r) => ({ visitors: r.visitors, views: r.views, bot_views: r.bot_views }));
    }),
    settle('MCP', async () => {
      const { rows } = await pool.query<{ d: Day; calls: number; callers: number }>(
        `SELECT ${DAY_OF('t.created_at', '$5')} AS d,
                COUNT(*)::int AS calls, ${dailyUnique('t.created_at', 't.caller_hash')})::int AS callers
           FROM mcp_tool_calls t
          WHERE t.created_at >= $4::timestamptz AND t.created_at <= $6::timestamptz
            AND t.is_self = FALSE AND NOT ${probeCallSql('t', '$1', '$2', '$3')}
          GROUP BY 1`,
        [...PROBE_PARAMS, w.from, w.split, w.to],
      );
      return pick(rows, { calls: 0, callers: 0 }, (r) => ({ calls: r.calls, callers: r.callers }));
    }),
    settle('A2A', async () => {
      const { rows } = await pool.query<{ d: Day; requests: number; callers: number }>(
        `SELECT ${DAY_OF('r.created_at', '$5')} AS d,
                COUNT(*)::int AS requests, ${dailyUnique('r.created_at', 'r.caller_hash')})::int AS callers
           FROM a2a_requests r
          WHERE r.created_at >= $4::timestamptz AND r.created_at <= $6::timestamptz
            AND r.op <> 'card' AND ${a2aExternalSql('r', '$1', '$2', '$3')}
            AND COALESCE(r.error_code, '') <> ALL($7::text[])
          GROUP BY 1`,
        [...A2A_EXTERNAL_PARAMS, w.from, w.split, w.to, [...A2A_CLIENT_REFUSAL_CODES]],
      );
      return pick(rows, { requests: 0, callers: 0 }, (r) => ({ requests: r.requests, callers: r.callers }));
    }),
    settle('Кузьмич', async () => {
      const { rows } = await pool.query<{ d: Day; surface: string; n: number }>(
        `SELECT ${DAY_OF('created_at', '$3')} AS d,
                COALESCE(metadata->>'surface', 'other') AS surface, COUNT(*)::int AS n
           FROM ai_actions_log
          WHERE action_type = $1 AND created_at >= $2::timestamptz AND created_at <= $4::timestamptz
          GROUP BY 1, 2`,
        [KUZMICH_ANSWER_ACTION, w.from, w.split, w.to],
      );
      const day = (d: Day) => {
        const by_surface: Record<string, number> = {};
        let answers = 0;
        for (const r of rows) if (r.d === d) { by_surface[r.surface] = r.n; answers += r.n; }
        return { answers, by_surface };
      };
      return { today: day('today'), yesterday: day('yesterday') };
    }),
    settle('заявки', async () => {
      const [{ rows }, { rows: [first] }] = await Promise.all([
        pool.query<{ d: Day; kind: string; door: string; is_self: boolean; n: number }>(
          REQUESTS_DAY_SQL, [w.from, w.split, w.to, SEAT_ANSWER_BOOKING_SOURCE]),
        pool.query<{ first_at: Date | string | null }>(REQUESTS_SINCE_SQL),
      ]);
      const since = first?.first_at ? kamchatkaDate(new Date(first.first_at)) : null;
      return { today: requestsDay(rows, 'today', since), yesterday: requestsDay(rows, 'yesterday', since) };
    }),
    settle('черновики агентов', async () => {
      const { rows } = await pool.query<{ d: Day; step: string; n: number }>(DRAFTS_DAY_SQL, [w.from, w.split, w.to]);
      const day = (d: Day) => {
        const n = (step: string) => rows.find((r) => r.d === d && r.step === step)?.n ?? 0;
        return { created: n('agent_draft_created'), opened: n('agent_draft_opened'), sent: n('agent_draft_sent'), expired: n('agent_draft_expired') };
      };
      return { today: day('today'), yesterday: day('yesterday') };
    }),
    days > 1 ? readStarts() : undefined,
  ]);
  return { today: w.today, yesterday: w.yesterday, days, ...(days > 1 ? { starts } : {}), people, mcp, a2a, kuzmich, requests, drafts };
}

/** Строки запроса заявок → число суток: общее без своих, свои отдельно, виды, агенты. */
export function requestsDay(
  rows: Array<{ d: Day; kind: string; door: string; is_self: boolean; n: number }>,
  d: Day,
  since: string | null,
): { total: number; own: number; by_kind: Record<string, number>; by_agents: number; since: string | null } {
  let total = 0;
  let own = 0;
  let byAgents = 0;
  const byKind: Record<string, number> = {};
  for (const r of rows) {
    if (r.d !== d) continue;
    if (r.is_self) { own += r.n; continue; }
    total += r.n;
    const kind = r.kind || 'не записан';
    byKind[kind] = (byKind[kind] ?? 0) + r.n;
    if ((AGENT_DOORS as readonly string[]).includes(r.door) || r.door === AGENT_BOOKING_SOURCE) byAgents += r.n;
  }
  return { total, own, by_kind: byKind, by_agents: byAgents, since };
}
