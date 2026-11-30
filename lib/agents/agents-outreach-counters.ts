/**
 * Счётчики агентов реестра за 7 и 30 дней в панели «AI и автоматизации».
 *
 * Владелец 30.11: «добавь счетчик». По каждой из записей CRON_REGISTRY —
 * запуски (успех / ошибка / частичный) из agent_run_history и, только если
 * есть таблица с отметкой отправки, сколько записей дошло до людей.
 * Прочтение исходящего сообщения агента ни в одной существующей таблице
 * надёжно не атрибутируется: везде «нет данных», а не ноль.
 *
 * Ноль и «нет данных» — разные исходы (§4.0). Нет agentId — запуски неизвестны.
 * Нет таблицы доставки у ключа — доставлено неизвестно, даже если в журнале
 * прогона есть items_processed (это не доказательство доставки человеку).
 *
 * Один SQL с группировкой, только числа, без ПД. Трекинг прочтений — не здесь.
 * Сторож: tests/unit/agents-outreach-counters.test.ts.
 */

import { pool } from '@/lib/db-pool';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';

export const WINDOW_SHORT_DAYS = 7;
export const WINDOW_LONG_DAYS = 30;

/** Ключ реестра → откуда берём факт доставки. Только таблицы с меткой времени. */
export const DELIVERY_SOURCES = Object.freeze({
  'smart-notify': 'smart_notifications_log.created_at',
  'engagement': 'kuzmich_engagement_signals.pushed_at',
  'crm-reminders': 'crm_inbox_reminders.sent_at',
  'trip-reminders': 'trip_situation_notices.created_at',
  'tour-review-request': 'operator_bookings.review_requested_at',
  'kuzmich-route': 'ai_actions_log.kuzmich_post',
  'kuzmich-tour': 'ai_actions_log.kuzmich_tour_post',
  'kuzmich-tip': 'ai_actions_log.kuzmich_tip+kuzmich_safety_post',
} as const);

export type DeliverySourceKey = keyof typeof DELIVERY_SOURCES;

export interface WindowCounts {
  /** null — у записи реестра нет agentId, журналу нечего сказать. */
  runs_ok: number | null;
  runs_failed: number | null;
  runs_partial: number | null;
  /** null — для этого агента нет таблицы доставки с временем. */
  delivered: number | null;
  /** null — прочтение исходящего сообщения в существующих таблицах не атрибутируется. */
  read: number | null;
}

export interface AgentCounterRow {
  key: string;
  label: string;
  tier: string;
  instrumented: boolean;
  delivery_source: string | null;
  d7: WindowCounts;
  d30: WindowCounts;
}

export interface RunMetricRow {
  key: string;
  ok_7: number;
  failed_7: number;
  partial_7: number;
  ok_30: number;
  failed_30: number;
  partial_30: number;
}

export interface DeliveryMetricRow {
  key: string;
  delivered_7: number;
  delivered_30: number;
}

/**
 * Один запрос: запуски за оба окна и доставка из известных таблиц.
 * В выборке только ключ агента и числа — без user_id, текста, metadata.
 */
export const COUNTERS_SQL = `
WITH
run_metrics AS (
  SELECT agent_id AS key,
         COUNT(*) FILTER (WHERE status = 'success'
                            AND started_at > NOW() - INTERVAL '7 days')::int  AS ok_7,
         COUNT(*) FILTER (WHERE status = 'failed'
                            AND started_at > NOW() - INTERVAL '7 days')::int  AS failed_7,
         COUNT(*) FILTER (WHERE status = 'partial'
                            AND started_at > NOW() - INTERVAL '7 days')::int  AS partial_7,
         COUNT(*) FILTER (WHERE status = 'success'
                            AND started_at > NOW() - INTERVAL '30 days')::int AS ok_30,
         COUNT(*) FILTER (WHERE status = 'failed'
                            AND started_at > NOW() - INTERVAL '30 days')::int AS failed_30,
         COUNT(*) FILTER (WHERE status = 'partial'
                            AND started_at > NOW() - INTERVAL '30 days')::int AS partial_30
    FROM agent_run_history
   WHERE started_at > NOW() - INTERVAL '30 days'
   GROUP BY agent_id
),
delivery_events AS (
  SELECT 'smart-notify'::text AS key, created_at AS at
    FROM smart_notifications_log
   WHERE created_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT 'engagement', pushed_at
    FROM kuzmich_engagement_signals
   WHERE pushed_at IS NOT NULL
     AND pushed_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT 'crm-reminders', sent_at
    FROM crm_inbox_reminders
   WHERE channel IN ('max', 'telegram_stub')
     AND sent_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT 'trip-reminders', created_at
    FROM trip_situation_notices
   WHERE outcome = 'sent'
     AND created_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT 'tour-review-request', review_requested_at
    FROM operator_bookings
   WHERE review_requested_at IS NOT NULL
     AND review_requested_at > NOW() - INTERVAL '30 days'
  UNION ALL
  SELECT CASE action_type
           WHEN 'kuzmich_post' THEN 'kuzmich-route'
           WHEN 'kuzmich_tour_post' THEN 'kuzmich-tour'
           WHEN 'kuzmich_tip' THEN 'kuzmich-tip'
           WHEN 'kuzmich_safety_post' THEN 'kuzmich-tip'
         END,
         created_at
    FROM ai_actions_log
   WHERE action_type IN ('kuzmich_post', 'kuzmich_tour_post', 'kuzmich_tip', 'kuzmich_safety_post')
     AND created_at > NOW() - INTERVAL '30 days'
),
delivery_metrics AS (
  SELECT key,
         COUNT(*) FILTER (WHERE at > NOW() - INTERVAL '7 days')::int  AS delivered_7,
         COUNT(*) FILTER (WHERE at > NOW() - INTERVAL '30 days')::int AS delivered_30
    FROM delivery_events
   GROUP BY key
)
SELECT 'runs'::text AS kind, key,
       ok_7, failed_7, partial_7, ok_30, failed_30, partial_30,
       NULL::int AS delivered_7, NULL::int AS delivered_30
  FROM run_metrics
UNION ALL
SELECT 'delivered', key,
       NULL, NULL, NULL, NULL, NULL, NULL,
       delivered_7, delivered_30
  FROM delivery_metrics
`;

interface RawCounterRow {
  kind: 'runs' | 'delivered';
  key: string;
  ok_7: number | string | null;
  failed_7: number | string | null;
  partial_7: number | string | null;
  ok_30: number | string | null;
  failed_30: number | string | null;
  partial_30: number | string | null;
  delivered_7: number | string | null;
  delivered_30: number | string | null;
}

const num = (v: number | string | null | undefined): number => Number(v ?? 0);

export function splitCounterRows(rows: RawCounterRow[]): {
  runs: Map<string, RunMetricRow>;
  delivered: Map<string, DeliveryMetricRow>;
} {
  const runs = new Map<string, RunMetricRow>();
  const delivered = new Map<string, DeliveryMetricRow>();
  for (const r of rows) {
    if (r.kind === 'runs') {
      runs.set(r.key, {
        key: r.key,
        ok_7: num(r.ok_7), failed_7: num(r.failed_7), partial_7: num(r.partial_7),
        ok_30: num(r.ok_30), failed_30: num(r.failed_30), partial_30: num(r.partial_30),
      });
    } else if (r.kind === 'delivered') {
      delivered.set(r.key, {
        key: r.key,
        delivered_7: num(r.delivered_7),
        delivered_30: num(r.delivered_30),
      });
    }
  }
  return { runs, delivered };
}

function emptyRuns(): Pick<WindowCounts, 'runs_ok' | 'runs_failed' | 'runs_partial'> {
  return { runs_ok: 0, runs_failed: 0, runs_partial: 0 };
}

function unknownRuns(): Pick<WindowCounts, 'runs_ok' | 'runs_failed' | 'runs_partial'> {
  return { runs_ok: null, runs_failed: null, runs_partial: null };
}

/** Сводит факты с реестром: ровно одна строка на запись, порядок реестра. */
export function joinCounters(
  runsByAgentId: ReadonlyMap<string, RunMetricRow>,
  deliveredByKey: ReadonlyMap<string, DeliveryMetricRow>,
): AgentCounterRow[] {
  return CRON_REGISTRY.map((e) => {
    const instrumented = e.agentId !== null;
    const run = e.agentId ? runsByAgentId.get(e.agentId) ?? null : null;
    const hasDelivery = e.key in DELIVERY_SOURCES;
    const del = hasDelivery ? deliveredByKey.get(e.key) ?? { key: e.key, delivered_7: 0, delivered_30: 0 } : null;
    const run7 = instrumented
      ? (run ? { runs_ok: run.ok_7, runs_failed: run.failed_7, runs_partial: run.partial_7 } : emptyRuns())
      : unknownRuns();
    const run30 = instrumented
      ? (run ? { runs_ok: run.ok_30, runs_failed: run.failed_30, runs_partial: run.partial_30 } : emptyRuns())
      : unknownRuns();
    return {
      key: e.key,
      label: e.label,
      tier: e.tier,
      instrumented,
      delivery_source: hasDelivery ? DELIVERY_SOURCES[e.key as DeliverySourceKey] : null,
      d7: {
        ...run7,
        delivered: del ? del.delivered_7 : null,
        read: null,
      },
      d30: {
        ...run30,
        delivered: del ? del.delivered_30 : null,
        read: null,
      },
    };
  });
}

/** Число или честное «нет данных» — ноль не подменяет отсутствие источника. */
export function formatMeasured(n: number | null): string {
  return n === null ? 'нет данных' : String(n);
}

export function formatRuns(w: WindowCounts): string {
  if (w.runs_ok === null || w.runs_failed === null || w.runs_partial === null) return 'нет данных';
  const base = `${w.runs_ok} / ${w.runs_failed} ош.`;
  return w.runs_partial > 0 ? `${base} / ${w.runs_partial} част.` : base;
}

export async function readAgentsOutreachCounters(): Promise<AgentCounterRow[]> {
  const { rows } = await pool.query<RawCounterRow>(COUNTERS_SQL);
  const { runs, delivered } = splitCounterRows(rows);
  return joinCounters(runs, delivered);
}
