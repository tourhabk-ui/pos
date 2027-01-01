/**
 * lib/agents/kernel-digest.ts
 *
 * Утренняя сводка ядра владельцу в Telegram (шаг 5 серии «ядро», 30.11).
 * Одно короткое сообщение в сутки: что агенты сделали, что ядро запретило, что
 * сломалось, сколько потрачено на LLM из лимита и был ли стоп.
 *
 * Сводка — SQL и шаблон: модель она не зовёт. В спокойный день уходит
 * одна строка, а не молчание: сторож без исправного рупора неотличим от
 * сторожа, которому не о чем доложить (lib/notifications/tg-send.ts). Не пришла
 * сводка — значит сломана сама сводка.
 *
 * Туристы — первой строкой (04.12, слово владельца «действуй»). До этого дня
 * сводка говорила только о здоровье автоматов, и туриста в ней не было. Теперь
 * она начинается с заявок: сколько пришло за сутки и за 7 дней, сколько без
 * ответа дольше 48 часов, сколько отказов продавцов и сколько раз после отказа
 * заявку взяла другая компания. Правила «без ответа», отказов и замены — те
 * же запросы и разбор, что у строк «Пульса» (`lib/agents/pulse/pulse.ts`), а
 * не свои. Только числа: ни имён, ни телефонов, ни текста заявок.
 *
 * Петля самоулучшения (04.12, слово владельца «мне важно чтоб пульс показывал
 * rsi»). Рука не запускалась 14 дней, проверка защищённых зон — полтора дня,
 * и оба числа надо было идти смотреть. Теперь сводка сама называет разрыв:
 * «Петля самоулучшения разорвана на шаге N: причина». Строка есть, только
 * когда шаг разорван или не прочитан; петля замкнута — строки нет. Правило и
 * чтение — `lib/agents/pulse/pulse-loop.ts` и `pulse-loop-read.ts`; это
 * единственное место сводки, где есть сеть (GitHub, с потолком времени и
 * кэшем «Пульса»), и её отказ сводку не задерживает: шаг назван непрочитанным.
 * «Спокойный день» строка петли не отменяет — она идёт второй строкой.
 *
 * ИИ-агенты (01.01.2027, #4947): какие программы вернулись за 30 дней, что они
 * зовут и сколько их ссылок открыл человек. Раз в неделю, по понедельникам: окно
 * в 30 дней за сутки почти не меняется. Счёт — `lib/mcp/agent-clients.ts`.
 *
 * Чего в тексте нет по построению: текста ошибок прогонов, текста исключений
 * из причин отказа, id ресурсов (тур и UUID — как «#…»), персональных данных,
 * токенов. Причина отказа проходит `cleanDenyReason`.
 *
 * Час границы суток стопа не зашит: какой это час по Камчатке, решает пояс
 * сессии БД. Сам момент читается из базы тем же выражением, что считает стоп
 * (`STOP_DAY_START_SQL`), и печатается по Камчатке.
 *
 * Чтение — отдельными выборками: упавшая даёт `null` в своём поле и имя в
 * `read_failures`, а не ноль (CLAUDE.md §4.0). Сборка текста — чистые функции.
 */
import { pool } from '@/lib/db-pool';
import {
  RUNNER_SPEND_SQL, SPEND_PREV_DAY_SQL, SPEND_TODAY_SQL, STOP_DAY_START_SQL, STOP_SPEND_SQL,
} from '@/lib/ai/spend-scope';
import { dailyBudgetUsd } from '@/lib/ai/anon-chat-guard';
import { KAMCHATKA_UTC_OFFSET_HOURS, kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { AGENT_RUNS_SQL, toStats } from '@/lib/agents/agents-value-census';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { FAILING_RUNS_THRESHOLD, findFailingCrons, type CronStatusRow } from '@/lib/agents/cron-failing';
import { findStuckEffects } from '@/lib/agents/kernel/effects';
import { LLM_BUDGET_CAPABILITY } from '@/lib/agents/kernel/llm-budget';
import { redactPII } from '@/lib/security/pii-redact';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';
import { WATCHDOG_MESSAGE_LIMIT } from '@/lib/agents/watchdog-message';
import { loopDigestLines, type PulseLoop } from '@/lib/agents/pulse/pulse-loop';
import {
  PULSE_PARSERS, REFUSALS_SQL, REFUSAL_REPLACED_SQL, REQUESTS_UNANSWERED_SQL, REQUEST_FATE_DAYS, UNANSWERED_HOURS,
} from '@/lib/agents/pulse/pulse';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { agentClientsWords, loadAgentClients, type AgentClientsReport } from '@/lib/mcp/agent-clients';
import { readPulseLoop } from '@/lib/agents/pulse/pulse-loop-read';

/** Под этим id сводка пишет свои прогоны и отметку «отправлено». */
export const KERNEL_DIGEST_AGENT_ID = 'kernel-digest';

/** Окно отправки по Камчатке, минуты от полуночи: с 08:30 включительно до 12:00. */
const WINDOW_FROM_MIN = 8 * 60 + 30;
const WINDOW_TO_MIN = 12 * 60;

/** Зависшим считается эффект, который ждёт дольше этого (как в «Работе Volcano OS»). */
const STUCK_EFFECT_MINUTES = 15;

const VOLCANO_URL = 'https://vedarai.ru/hub/admin/volcano';
const DETAILS_WORDS = 'подробности — Работа Volcano OS';

/**
 * Начало причины, когда проверка перед записью сама упала (lib/agents/kernel/policy.ts).
 * После двоеточия там идёт текст исключения: ошибка базы, SQL, значения. В
 * сводку он не попадает никогда. Тест сверяет эту строку с исходником политики.
 */
export const PRECOMMIT_FAILED_PREFIX = 'pre_commit проверка не выполнена';

/**
 * Начало причины стопа и разделитель её хвоста (LLM_BUDGET_DENY_REASON,
 * lib/agents/kernel/llm-budget.ts). Хвост называет час границы суток словами,
 * а сводка печатает границу из базы: две подписи разошлись бы. Тест сверяет
 * обе строки с настоящей причиной.
 */
export const LLM_BUDGET_DENY_PREFIX = 'дневной бюджет LLM сайта исчерпан';
export const LLM_BUDGET_DENY_TAIL = '; действие, которое тратит ИИ';

const REASON_MAX = 140;
const NAME_MAX = 80;
const MAX_DENIED_LINES = 5;
const MAX_BROKEN_LINES = 5;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const OFFSET_MS = KAMCHATKA_UTC_OFFSET_HOURS * HOUR_MS;

// ── Выключатель и окно ──────────────────────────────────────────────

/** Сводка включена, пока `KERNEL_DIGEST` не равна `off` (регистр и пробелы не важны). */
export function kernelDigestEnabled(raw: string | undefined = process.env.KERNEL_DIGEST): boolean {
  return String(raw ?? '').trim().toLowerCase() !== 'off';
}

/** Идёт ли окно отправки: с 08:30 включительно до 12:00 по Камчатке. */
export function isKernelDigestWindow(now: Date): boolean {
  const k = new Date(now.getTime() + OFFSET_MS);
  const minutes = k.getUTCHours() * 60 + k.getUTCMinutes();
  return minutes >= WINDOW_FROM_MIN && minutes < WINDOW_TO_MIN;
}

/** Камчатская дата — ключ «сегодня уже отправлено». */
export function kernelDigestDate(now: Date): string {
  return kamchatkaDate(now);
}

// ── Данные ───────────────────────────────────────────────────────────

/** Понедельник по Камчатке: в этот день в сводке есть блок об ИИ-агентах. */
export function isAgentClientsDay(now: Date): boolean {
  return new Date(`${kamchatkaDate(now)}T00:00:00Z`).getUTCDay() === 1;
}

export interface DigestAgents {
  runs: number;
  agents: number;
  ok: number;
  partial: number;
  failed: number;
  items_created: number;
  /** Три агента с наибольшим числом созданных записей (только больше нуля). */
  top: Array<{ label: string; items_created: number }>;
}

export interface DigestKernelDone {
  /** Задачи, перешедшие в succeeded за 24 часа (без задачи стопа LLM). */
  succeeded: number;
  /** Задачи, которые сейчас ждут влива. */
  awaiting_merge: number;
}

export interface DigestDeniedGroup {
  capability: string;
  agent_id: string | null;
  n: number;
  /** Причина первого события группы — как записана, до очистки. */
  reason: string | null;
}

export interface DigestLlmDay {
  /** Расход сайта — то, что сверяется с лимитом. */
  spent: number;
  /** Расход раннера GitHub: вне лимита, стоп его не считает. */
  runner: number;
  /** Вызовы сайта без цены: в сумму не вошли. */
  unpriced: number;
  /** Момент записи стопа в ядро (ISO); null — задачи стопа за эти сутки нет. */
  stop_at: string | null;
  /** Сколько агентов упёрлось в стоп. */
  agents_denied: number;
}

export interface DigestLlm {
  /** Момент начала текущих суток стопа (ISO) — из базы, не из приложения. */
  day_start: string;
  limit: number;
  /** Последние закрытые сутки стопа целиком. */
  prev: DigestLlmDay;
  /** Текущие сутки на момент отправки. */
  today: DigestLlmDay;
  /** Прочитаны ли записи стопа; false — о стопе известно только по сумме. */
  stops_read: boolean;
}

/** Заявки одного окна по видам — тем же трём, что у строки «Пульса» «без ответа». */
export interface DigestRequestCounts {
  bookings: number;
  leads: number;
  stays: number;
}

export interface DigestTourists {
  /** Создано за 24 часа. */
  day: DigestRequestCounts;
  /** Создано за 7 дней. */
  week: DigestRequestCounts;
  /**
   * Без ответа дольше 48 часов среди созданных за 30 дней; null — заявок
   * старше 48 часов за окно нет («нет данных», а не «все отвечены»).
   */
  unanswered: { open: number; total: number } | null;
  /** Отказов продавцов кнопкой за 7 дней. */
  refusals: number;
  /** Вопрос Ведара другим компаниям после отказа за 7 дней: спросили и взяли. */
  replaced: { asked: number; taken: number };
}

export interface KernelDigestData {
  /** Заявки туристов; null — не прочитано. */
  tourists: DigestTourists | null;
  agents: DigestAgents | null;
  kernel: DigestKernelDone | null;
  denied: DigestDeniedGroup[] | null;
  /** Кроны, которые сейчас отказывают подряд: только подписи, без текста ошибки. */
  failing: Array<{ label: string }> | null;
  failed_terminal: Array<{ capability: string; n: number }> | null;
  stuck_effects: number | null;
  llm: DigestLlm | null;
  /** Пять шагов петли самоулучшения; null — чтение петли упало целиком. */
  loop: PulseLoop | null;
  /** ИИ-программы за 30 дней; null — не прочитано, поля нет — сегодня не понедельник. */
  agent_clients?: AgentClientsReport | null;
  /** Имена выборок, которые не прочитались. */
  read_failures: string[];
}

// ── Чтение ───────────────────────────────────────────────────────────

const DENIED_SQL = `
  SELECT t.capability,
         e.details->>'agent_id' AS agent_id,
         COUNT(*)::int AS n,
         (ARRAY_AGG(e.details->>'reason' ORDER BY e.created_at ASC, e.seq ASC))[1] AS reason
    FROM agent_events e
    JOIN agent_tasks t ON t.id = e.task_id
   WHERE e.event_type = 'policy_denied'
     AND e.created_at >= NOW() - INTERVAL '24 hours'
   GROUP BY t.capability, e.details->>'agent_id'
   ORDER BY MIN(e.created_at) ASC, t.capability ASC`;

/**
 * Сколько задач перешло в состояние за 24 часа — по событию перехода, а не по
 * `updated_at`: его сдвигает и любая заметка к задаче, и «перешла за сутки»
 * стало бы неотличимо от «получила событие».
 */
const TRANSITIONED_SQL = `
  SELECT t.capability, COUNT(*)::int AS n
    FROM agent_events e
    JOIN agent_tasks t ON t.id = e.task_id
   WHERE e.event_type = 'transition'
     AND e.to_state = $1
     AND e.created_at >= NOW() - INTERVAL '24 hours'
   GROUP BY t.capability
   ORDER BY n DESC, t.capability ASC`;

const AWAITING_MERGE_SQL = `SELECT COUNT(*)::int AS n FROM agent_tasks WHERE state = 'awaiting_merge'`;

/**
 * История на агента: окно каждому своё, иначе частый крон вытеснил бы редкий.
 * Та же форма, что у Watchdog; текст ошибки прогона не выбирается.
 */
const HISTORY_SQL = `
  SELECT h.agent_id, h.status, h.ended_at
    FROM (
      SELECT agent_id, status, ended_at,
             ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY ended_at DESC) AS rn
        FROM agent_run_history
       WHERE agent_id = ANY($1) AND ended_at IS NOT NULL
    ) h
   WHERE h.rn <= $2`;

/** Траты за закрытые и текущие сутки стопа одним запросом, от одной границы. */
const LLM_SPEND_SQL = `
  SELECT ${STOP_DAY_START_SQL} AS day_start,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE ${STOP_SPEND_SQL} AND ${SPEND_PREV_DAY_SQL}), 0)::text AS prev_spent,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE ${STOP_SPEND_SQL} AND ${SPEND_TODAY_SQL}), 0)::text AS today_spent,
         COUNT(*) FILTER (WHERE estimated_cost_usd IS NULL AND ${STOP_SPEND_SQL} AND ${SPEND_PREV_DAY_SQL})::int AS prev_unpriced,
         COUNT(*) FILTER (WHERE estimated_cost_usd IS NULL AND ${STOP_SPEND_SQL} AND ${SPEND_TODAY_SQL})::int AS today_unpriced,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE ${RUNNER_SPEND_SQL} AND ${SPEND_PREV_DAY_SQL}), 0)::text AS prev_runner,
         COALESCE(SUM(estimated_cost_usd) FILTER (WHERE ${RUNNER_SPEND_SQL} AND ${SPEND_TODAY_SQL}), 0)::text AS today_runner
    FROM llm_usage_log
   WHERE created_at >= ${STOP_DAY_START_SQL} - INTERVAL '1 day'`;

/**
 * Записи стопа за закрытые и текущие сутки. Ключ суток строится тем же
 * выражением, что пишет стоп, — своей даты из приложения нет. Задач с одним
 * ключом может быть несколько (уникальность держится только на активных и
 * succeeded): время стопа — самая ранняя, упёршиеся агенты — по всем.
 */
const LLM_STOP_SQL = `
  SELECT d.which,
         s.created_at AS stop_at,
         (SELECT COUNT(DISTINCT e.details->>'agent_id')::int
            FROM agent_events e
            JOIN agent_tasks t2 ON t2.id = e.task_id
           WHERE t2.capability = $1
             AND t2.idempotency_key = d.key
             AND e.event_type = 'policy_denied'
             AND e.details->>'scope' = 'agent') AS agents_denied
    FROM (
      SELECT 'prev' AS which,
             'llm-budget-stop:' || to_char(${STOP_DAY_START_SQL} - INTERVAL '1 day', 'YYYY-MM-DD') AS key
      UNION ALL
      SELECT 'today' AS which,
             'llm-budget-stop:' || to_char(${STOP_DAY_START_SQL}, 'YYYY-MM-DD') AS key
    ) d
    LEFT JOIN LATERAL (
      SELECT t.created_at
        FROM agent_tasks t
       WHERE t.capability = $1 AND t.idempotency_key = d.key
       ORDER BY t.created_at ASC
       LIMIT 1
    ) s ON TRUE`;

/**
 * Новые заявки за 24 часа и за 7 дней по трём видам. Что считается заявкой —
 * как у строки «Пульса» «без ответа» (REQUESTS_UNANSWERED_SQL): брони туров
 * без удалённых, заявки без псевдолидов чата виджета, заявки на жильё.
 */
export const NEW_REQUESTS_SQL = `
SELECT (SELECT COUNT(*) FROM operator_bookings ob
         WHERE ob.deleted_at IS NULL AND ob.created_at >= NOW() - INTERVAL '24 hours')::int AS bookings_day,
       (SELECT COUNT(*) FROM operator_bookings ob
         WHERE ob.deleted_at IS NULL AND ob.created_at >= NOW() - INTERVAL '7 days')::int AS bookings_week,
       (SELECT COUNT(*) FROM leads
         WHERE NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL} AND leads.created_at >= NOW() - INTERVAL '24 hours')::int AS leads_day,
       (SELECT COUNT(*) FROM leads
         WHERE NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL} AND leads.created_at >= NOW() - INTERVAL '7 days')::int AS leads_week,
       (SELECT COUNT(*) FROM stay_requests s
         WHERE s.created_at >= NOW() - INTERVAL '24 hours')::int AS stays_day,
       (SELECT COUNT(*) FROM stay_requests s
         WHERE s.created_at >= NOW() - INTERVAL '7 days')::int AS stays_week`;

const ALREADY_SENT_SQL = `
  SELECT 1
    FROM agent_run_history
   WHERE agent_id = $2
     AND metadata->>'digest_date' = $1
     AND metadata->>'delivered' = 'true'
   LIMIT 1`;

const toIso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();
const num = (v: string | number | null | undefined): number => Number(v ?? 0) || 0;

/** Одна выборка: отказ назван в логе и в `failures`, наружу — null. */
async function part<T>(name: string, failures: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    const code = (err as { code?: string })?.code ?? 'нет';
    console.error(`[kernel-digest] выборка «${name}» не прочиталась: sqlstate=${code}`, err instanceof Error ? err.message : String(err));
    failures.push(name);
    return null;
  }
}

/** Целое неотрицательное из строки ответа; иначе — отказ чтения, а не ноль. */
function countOf(row: Record<string, unknown> | undefined, key: string): number {
  const v = row?.[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error(`поле ${key} не число`);
  return v;
}

/** Часть значения «Пульса» по подписи; нет такой — отказ чтения, а не ноль. */
function partOf(parts: ReadonlyArray<{ label: string; value: number }>, label: string): number {
  const p = parts.find((x) => x.label === label);
  if (!p) throw new Error(`в значении нет части «${label}»`);
  return p.value;
}

async function readTourists(nowMs: number): Promise<DigestTourists> {
  const fresh = (await pool.query<Record<string, unknown>>(NEW_REQUESTS_SQL)).rows[0];
  const counts = (suffix: 'day' | 'week'): DigestRequestCounts => ({
    bookings: countOf(fresh, `bookings_${suffix}`), leads: countOf(fresh, `leads_${suffix}`), stays: countOf(fresh, `stays_${suffix}`),
  });
  // Три строки «Пульса»: те же запросы и тот же разбор, своих правил здесь нет.
  const unanswered = PULSE_PARSERS.requests_unanswered(
    (await pool.query(REQUESTS_UNANSWERED_SQL, [[...UNATTENDED_LEAD_STATUSES], REQUEST_FATE_DAYS, UNANSWERED_HOURS])).rows, nowMs,
  );
  const refusals = PULSE_PARSERS.refusals((await pool.query(REFUSALS_SQL)).rows, nowMs);
  const replaced = PULSE_PARSERS.refusal_replaced((await pool.query(REFUSAL_REPLACED_SQL)).rows, nowMs);
  if (!refusals || !replaced) throw new Error('строка отказов или замены вернулась пустой');
  return {
    day: counts('day'),
    week: counts('week'),
    unanswered: unanswered ? { open: unanswered.primary, total: partOf(unanswered.parts, 'заявок за окно') } : null,
    refusals: refusals.primary,
    replaced: { asked: partOf(replaced.parts, 'заявок спросили'), taken: replaced.primary },
  };
}

async function readAgents(): Promise<DigestAgents> {
  const { rows } = await pool.query<Parameters<typeof toStats>[0]>(AGENT_RUNS_SQL, [1]);
  // Прогоны самой сводки в итог не входят: она отмечается каждые полчаса.
  const stats = rows.map(toStats).filter((s) => s.agent_id !== KERNEL_DIGEST_AGENT_ID);
  const labels = new Map(CRON_REGISTRY.filter((e) => e.agentId !== null).map((e) => [e.agentId as string, e.label]));
  const sum = (pick: (s: (typeof stats)[number]) => number) => stats.reduce((a, s) => a + pick(s), 0);
  return {
    runs: sum((s) => s.runs),
    agents: stats.length,
    ok: sum((s) => s.ok),
    partial: sum((s) => s.partial),
    failed: sum((s) => s.failed),
    items_created: sum((s) => s.items_created),
    top: stats
      .filter((s) => s.items_created > 0)
      .sort((a, b) => b.items_created - a.items_created || a.agent_id.localeCompare(b.agent_id))
      .slice(0, 3)
      .map((s) => ({ label: labels.get(s.agent_id) ?? s.agent_id, items_created: s.items_created })),
  };
}

async function readKernelDone(): Promise<DigestKernelDone> {
  const done = await pool.query<{ capability: string; n: number }>(TRANSITIONED_SQL, ['succeeded']);
  const waiting = await pool.query<{ n: number }>(AWAITING_MERGE_SQL);
  return {
    // Задача стопа LLM тоже уходит в succeeded, но это запись о запрете, а не дело.
    succeeded: done.rows.filter((r) => r.capability !== LLM_BUDGET_CAPABILITY).reduce((a, r) => a + num(r.n), 0),
    awaiting_merge: num(waiting.rows[0]?.n),
  };
}

async function readDenied(): Promise<DigestDeniedGroup[]> {
  const { rows } = await pool.query<{ capability: string; agent_id: string | null; n: number; reason: string | null }>(DENIED_SQL);
  return rows.map((r) => ({ capability: r.capability, agent_id: r.agent_id, n: num(r.n), reason: r.reason }));
}

async function readFailing(): Promise<Array<{ label: string }>> {
  const ids = CRON_REGISTRY.map((e) => e.agentId).filter((id): id is string => id !== null);
  if (ids.length === 0) return [];
  const { rows } = await pool.query<{ agent_id: string; status: string; ended_at: Date | string }>(
    HISTORY_SQL, [ids, FAILING_RUNS_THRESHOLD * 4],
  );
  const history: CronStatusRow[] = rows.map((r) => ({ agent_id: r.agent_id, status: r.status, ended_at: toIso(r.ended_at) }));
  return findFailingCrons(CRON_REGISTRY, history).map((c) => ({ label: c.label }));
}

async function readFailedTerminal(): Promise<Array<{ capability: string; n: number }>> {
  const { rows } = await pool.query<{ capability: string; n: number }>(TRANSITIONED_SQL, ['failed_terminal']);
  return rows.map((r) => ({ capability: r.capability, n: num(r.n) }));
}

interface SpendRow {
  day_start: Date | string;
  prev_spent: string; today_spent: string;
  prev_unpriced: number; today_unpriced: number;
  prev_runner: string; today_runner: string;
}

async function readLlmSpend(): Promise<Omit<DigestLlm, 'stops_read'>> {
  const { rows } = await pool.query<SpendRow>(LLM_SPEND_SQL);
  const r = rows[0];
  // Агрегат без GROUP BY всегда отдаёт одну строку: пусто — отказ чтения, а не «трат нет».
  if (!r || !r.day_start) throw new Error('строка трат не вернулась');
  const day = (spent: string, runner: string, unpriced: number): DigestLlmDay => ({
    spent: num(spent), runner: num(runner), unpriced: num(unpriced), stop_at: null, agents_denied: 0,
  });
  return {
    day_start: toIso(r.day_start),
    limit: dailyBudgetUsd(),
    prev: day(r.prev_spent, r.prev_runner, r.prev_unpriced),
    today: day(r.today_spent, r.today_runner, r.today_unpriced),
  };
}

async function readLlmStops(): Promise<Record<'prev' | 'today', { stop_at: string | null; agents_denied: number }>> {
  const { rows } = await pool.query<{ which: string; stop_at: Date | string | null; agents_denied: number }>(
    LLM_STOP_SQL, [LLM_BUDGET_CAPABILITY],
  );
  const pick = (which: string) => {
    const r = rows.find((x) => x.which === which);
    return { stop_at: r?.stop_at ? toIso(r.stop_at) : null, agents_denied: num(r?.agents_denied) };
  };
  return { prev: pick('prev'), today: pick('today') };
}

/** Всё, из чего собирается сводка. Не бросает: отказ выборки — в `read_failures`. */
export async function readKernelDigestData(now: Date): Promise<KernelDigestData> {
  const failures: string[] = [];
  const tourists = await part('туристы', failures, () => readTourists(now.getTime()));
  const agents = await part('агенты', failures, readAgents);
  const kernel = await part('исполнено ядром', failures, readKernelDone);
  const denied = await part('запреты ядра', failures, readDenied);
  const failing = await part('падающие кроны', failures, readFailing);
  const failed_terminal = await part('провалы ядра', failures, readFailedTerminal);
  const stuck_effects = await part('зависшие эффекты', failures, async () => (await findStuckEffects(STUCK_EFFECT_MINUTES)).length);
  const spend = await part('траты LLM', failures, readLlmSpend);
  let llm: DigestLlm | null = null;
  if (spend) {
    const stops = await part('стоп LLM', failures, readLlmStops);
    llm = {
      ...spend,
      prev: { ...spend.prev, ...(stops?.prev ?? {}) },
      today: { ...spend.today, ...(stops?.today ?? {}) },
      stops_read: stops !== null,
    };
  }
  // Читатель петли сам не бросает: отказ источника — «не прочитан» у своего шага.
  const loop = await part('петля самоулучшения', failures, () => readPulseLoop(now.getTime()));
  const weekly = isAgentClientsDay(now) ? { agent_clients: await part('ИИ-агенты', failures, () => loadAgentClients(now)) } : {};
  return { tourists, agents, kernel, denied, failing, failed_terminal, stuck_effects, llm, loop, ...weekly, read_failures: failures };
}

/** Отправлена ли уже сводка за эти камчатские сутки. Бросает при отказе чтения. */
export async function kernelDigestAlreadySent(digestDate: string): Promise<boolean> {
  const { rows } = await pool.query(ALREADY_SENT_SQL, [digestDate, KERNEL_DIGEST_AGENT_ID]);
  return rows.length > 0;
}

// ── Текст ────────────────────────────────────────────────────────────

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const usd = (n: number): string => `$${n.toFixed(2)}`;

/** Момент по Камчатке: дата «ДД.ММ» и время «ЧЧ:ММ». */
function kmch(iso: string | Date): { date: string; time: string } {
  const k = new Date(new Date(iso).getTime() + OFFSET_MS).toISOString();
  return { date: `${k.slice(8, 10)}.${k.slice(5, 7)}`, time: k.slice(11, 16) };
}

/**
 * Причина отказа для сводки. Порядок шагов важен: сначала отсекается то, что
 * печатать нельзя вовсе, затем маскируются id, и только потом общая очистка.
 */
export function cleanDenyReason(raw: string | null | undefined): string {
  let text = String(raw ?? '').trim();
  if (!text) return 'причина не записана';
  // 1. Проверка перед записью упала: дальше идёт текст исключения — его не печатаем.
  if (text.startsWith(PRECOMMIT_FAILED_PREFIX)) {
    return escapeHtml(`${PRECOMMIT_FAILED_PREFIX} (${DETAILS_WORDS})`);
  }
  // 2. Id ресурса: тур и любой UUID.
  text = text
    .replace(/(некорректный id тура:).*$/s, '$1 #…')
    .replace(/тур\s+\d+/g, 'тур #…')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#…');
  // 2б. Хвост причины бюджета называет час границы суток — он в сводке свой, из базы.
  if (text.startsWith(LLM_BUDGET_DENY_PREFIX)) {
    const tail = text.indexOf(LLM_BUDGET_DENY_TAIL);
    if (tail >= 0) text = text.slice(0, tail);
  }
  // 3. Персональные данные, длина, разметка.
  return escapeHtml(clip(redactPII(text), REASON_MAX));
}

const name = (text: string): string => escapeHtml(clip(text, NAME_MAX));

/** Стоп закрывался: есть запись в ядре либо сумма дошла до лимита. */
const stopped = (day: DigestLlmDay, limit: number): boolean => day.stop_at !== null || day.spent >= limit;

function stopWords(day: DigestLlmDay, llm: DigestLlm): string {
  if (day.stop_at !== null) return `стоп в ${kmch(day.stop_at).time} КМЧ, упёрлось агентов: ${day.agents_denied}`;
  // Записи стопа не прочитались — момент не известен, а не «не записан» (§4.0, находка Bugbot #3949).
  if (day.spent >= llm.limit) {
    return llm.stops_read ? 'стоп по сумме закрыт, момент не записан' : 'стоп по сумме закрыт, записи стопа не прочитаны';
  }
  return llm.stops_read ? 'стоп не срабатывал' : 'записи стопа не прочитаны';
}

/** Подписи двух суток стопа — из момента начала суток, прочитанного в базе. */
function dayLabels(llm: DigestLlm): { prev: string; today: string } {
  const start = new Date(llm.day_start);
  const from = kmch(new Date(start.getTime() - DAY_MS));
  const to = kmch(start);
  return {
    prev: `${from.date} ${from.time} — ${to.date} ${to.time} КМЧ`,
    today: `с ${to.time} КМЧ`,
  };
}

function llmLine(llm: DigestLlm | null): string {
  if (!llm) return 'LLM: не прочитано';
  const labels = dayLabels(llm);
  const lim = usd(llm.limit);
  const unpriced = llm.prev.unpriced + llm.today.unpriced;
  return [
    `LLM: закрытые сутки (${labels.prev}) ${usd(llm.prev.spent)} из ${lim}, ${stopWords(llm.prev, llm)}; раннер вне лимита ${usd(llm.prev.runner)}.`,
    `Текущие (${labels.today}) на момент отправки ${usd(llm.today.spent)} из ${lim}, ${stopWords(llm.today, llm)}; раннер вне лимита ${usd(llm.today.runner)}.`,
    ...(unpriced > 0 ? [`Вызовов без цены: ${unpriced}.`] : []),
  ].join(' ');
}

function quietLine(data: KernelDigestData & { agents: DigestAgents; llm: DigestLlm }): string {
  const labels = dayLabels(data.llm);
  const lim = usd(data.llm.limit);
  return `Ядро за сутки: всё штатно — прогонов ${data.agents.runs}, агентов ${data.agents.agents}. `
    + `LLM: закрытые сутки (${labels.prev}) ${usd(data.llm.prev.spent)} из ${lim}, `
    + `текущие (${labels.today}) на момент отправки ${usd(data.llm.today.spent)} из ${lim}; `
    + `раннер вне лимита ${usd(data.llm.prev.runner)} и ${usd(data.llm.today.runner)}; стоп не срабатывал.`;
}

const sumOf = (c: DigestRequestCounts): number => c.bookings + c.leads + c.stays;

/** Первая строка сводки: заявки туристов. Только числа. */
function touristsLine(t: DigestTourists | null): string {
  if (!t) return 'Туристы: не прочитано';
  const week = sumOf(t.week);
  const kinds = week > 0 ? ` (брони туров ${t.week.bookings}, заявки ${t.week.leads}, жильё ${t.week.stays})` : '';
  const unanswered = t.unanswered
    ? `Без ответа дольше ${UNANSWERED_HOURS} часов: ${t.unanswered.open} из ${t.unanswered.total} за ${REQUEST_FATE_DAYS} дней.`
    : `Заявок старше ${UNANSWERED_HOURS} часов за ${REQUEST_FATE_DAYS} дней нет.`;
  const replaced = t.replaced.asked > 0
    ? `; после отказа заявку взяла другая компания: ${t.replaced.taken} из ${t.replaced.asked}`
    : '';
  return `Туристы: заявок за сутки ${sumOf(t.day)}, за 7 дней ${week}${kinds}. ${unanswered} `
    + `Отказов продавцов за 7 дней: ${t.refusals}${replaced}.`;
}

function agentsLine(a: DigestAgents | null): string {
  if (!a) return 'Агенты: не прочитано';
  const top = a.top.length > 0 ? ` (${a.top.map((t) => `${name(t.label)} ${t.items_created}`).join(', ')})` : '';
  return `Агенты: прогонов ${a.runs}, агентов ${a.agents} — успех ${a.ok}, частично ${a.partial}, отказ ${a.failed}; `
    + `создано записей ${a.items_created}${top}`;
}

function kernelLine(k: DigestKernelDone | null): string {
  return k ? `Ядро: исполнено ${k.succeeded}, ждут влива ${k.awaiting_merge}` : 'Ядро: не прочитано';
}

function deniedLines(groups: DigestDeniedGroup[] | null, max: number): string[] {
  if (groups === null) return ['Запрещено ядром: не прочитано'];
  const total = groups.reduce((a, g) => a + g.n, 0);
  if (groups.length === 0) return ['Запрещено ядром: 0'];
  const shown = groups.slice(0, max).map((g) => {
    const who = g.agent_id ? ` · агент ${name(g.agent_id)}` : '';
    const times = g.n > 1 ? ` (×${g.n})` : '';
    return `• ${name(g.capability)}${who} — ${cleanDenyReason(g.reason)}${times}`;
  });
  const rest = groups.length - shown.length;
  return [`Запрещено ядром: ${total}`, ...shown, ...(rest > 0 ? [`и ещё ${rest}`] : [])];
}

function brokenLines(data: KernelDigestData, max: number): string[] {
  const kernel: string[] = [];
  const terminal = data.failed_terminal ?? [];
  if (terminal.length > 0) {
    const total = terminal.reduce((a, t) => a + t.n, 0);
    const caps = terminal.slice(0, 3).map((t) => `${name(t.capability)} ${t.n}`).join(', ');
    kernel.push(`• ядро: failed_terminal ${total} (${caps}${terminal.length > 3 ? ', …' : ''})`);
  }
  if ((data.stuck_effects ?? 0) > 0) kernel.push(`• ядро: зависших эффектов ${data.stuck_effects}`);
  const failing = data.failing ?? [];
  // Настоящую длину серии дёшево не узнать: сторож смотрит окно длиной в порог.
  const crons = failing
    .slice(0, Math.max(0, max - kernel.length))
    .map((c) => `• ${name(c.label)}: падает подряд (≥${FAILING_RUNS_THRESHOLD} прогонов)`);
  const rest = failing.length - crons.length;
  const lines = [...crons, ...kernel, ...(rest > 0 ? [`и ещё кронов: ${rest}`] : [])];
  return lines.length > 0 ? ['Сломалось:', ...lines] : [];
}

/** Строки о петле самоулучшения: пусто, когда петля замкнута или не прочитана целиком. */
function loopLines(loop: PulseLoop | null): string[] {
  return loop ? loopDigestLines(loop).map((line) => escapeHtml(line)) : [];
}

/** ИИ-программы, которые возвращаются: имена инструментов — из наших же списков. */
function agentClientLines(report: AgentClientsReport | null | undefined): string[] {
  return report === undefined ? [] : agentClientsWords(report).map((line) => escapeLine(line));
}

/**
 * Текст сводки. Чистая функция: тестируется без базы и без сети.
 *
 * `quiet` — день, в котором нечего разбирать: запретов нет, ничего не сломано,
 * всё прочитано и стоп не закрывался ни в закрытых, ни в текущих сутках.
 * Разрыв петли самоулучшения спокойный день не отменяет: строка о нём идёт
 * следом за строкой дня.
 */
export function buildKernelDigest(data: KernelDigestData, now: Date): { text: string; quiet: boolean } {
  const { llm } = data;
  const quiet = data.read_failures.length === 0
    && data.agents !== null
    && llm !== null
    && (data.denied ?? []).length === 0
    && (data.failing ?? []).length === 0
    && (data.failed_terminal ?? []).length === 0
    && (data.stuck_effects ?? 0) === 0
    && !stopped(llm.prev, llm.limit)
    && !stopped(llm.today, llm.limit);
  if (quiet && data.agents !== null && llm !== null) {
    return {
      text: [touristsLine(data.tourists), quietLine({ ...data, agents: data.agents, llm }), ...loopLines(data.loop), ...agentClientLines(data.agent_clients)].join('\n'),
      quiet: true,
    };
  }

  const to = kmch(now);
  const from = kmch(new Date(now.getTime() - DAY_MS));
  const render = (maxDenied: number, maxBroken: number): string => [
    touristsLine(data.tourists),
    `<b>Ядро за сутки</b> · ${from.date} ${from.time} — ${to.date} ${to.time} КМЧ`,
    agentsLine(data.agents),
    kernelLine(data.kernel),
    ...deniedLines(data.denied, maxDenied),
    ...brokenLines(data, maxBroken),
    ...loopLines(data.loop),
    ...agentClientLines(data.agent_clients),
    llmLine(llm),
    ...(data.read_failures.length > 0 ? [`Не прочитано: ${data.read_failures.map((f) => name(f)).join(', ')}`] : []),
    `<a href="${VOLCANO_URL}">${DETAILS_WORDS}</a>`,
  ].join('\n');

  // Не поместилось — режем списки, а не обрываем разметку посреди тега.
  let maxDenied = MAX_DENIED_LINES;
  let maxBroken = MAX_BROKEN_LINES;
  let text = render(maxDenied, maxBroken);
  while (text.length > WATCHDOG_MESSAGE_LIMIT && (maxDenied > 0 || maxBroken > 0)) {
    if (maxDenied >= maxBroken) maxDenied -= 1;
    else maxBroken -= 1;
    text = render(maxDenied, maxBroken);
  }
  return { text, quiet: false };
}

/** Числа для отметки прогона: без текста сводки и без причин. */
export function kernelDigestCounts(
  data: KernelDigestData,
): { denied_groups: number; broken: number; read_failures: number; loop_broken: number | null; loop_unknown: number | null } {
  return {
    // Петля: сколько шагов разорвано и не прочитано; null — петля не прочитана целиком.
    loop_broken: data.loop ? data.loop.broken.length : null,
    loop_unknown: data.loop ? data.loop.unknown.length : null,
    denied_groups: (data.denied ?? []).length,
    broken: (data.failing ?? []).length + (data.failed_terminal ?? []).length + ((data.stuck_effects ?? 0) > 0 ? 1 : 0),
    read_failures: data.read_failures.length,
  };
}
