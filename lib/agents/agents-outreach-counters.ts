/**
 * Счётчики агентов реестра за 7 и 30 дней в панели «AI и автоматизации».
 *
 * Владелец 30.11: «добавь счетчик». По каждой из записей CRON_REGISTRY —
 * запуски (успех / ошибка / частичный) из agent_run_history и, только если
 * есть таблица с отметкой отправки, сколько сообщений ушло людям.
 * Прочтение исходящего сообщения агента ни в одной существующей таблице
 * надёжно не атрибутируется: везде «нет данных», а не ноль.
 *
 * Ноль и «нет данных» — разные исходы (§4.0). Нет agentId — запуски неизвестны.
 * Нет таблицы доставки у ключа — доставлено неизвестно, даже если в журнале
 * прогона есть items_processed (это не доказательство доставки человеку).
 *
 * Что именно считает каждый источник (ревью свежим взглядом #3970):
 *  - smart-notify — только channel='telegram'; результат отправки крон не
 *    проверяет, поэтому это «попыток», а не «доставлено»;
 *  - crm-reminders — сообщения, а не предметы: одно напоминание партнёру
 *    покрывает несколько входящих (одна пара partner_id + sent_at) или задач
 *    (partner_id + reminded_at), плюс сводки кабинета (crm_chat_digests);
 *  - kuzmich-route / kuzmich-tip — посты в ai_actions_log пишут и крон, и ручные
 *    пути (admin/channels/test, telegram/admin, platform-agent), отличить
 *    нельзя: «нет данных» с пояснением, а не чужие посты в счёте крона;
 *  - kuzmich-tour — postKuzmichTour зовёт только крон: «постов в канал»;
 *  - safety-ingest — сумма details.sent событий traveller_notified;
 *  - checkin-watchdog — route_registration_notifications со status='sent'.
 *
 * Каждый источник — свой запрос: нет одной таблицы — «нет данных» только у
 * этого агента. Таймаут и транзакция — в agents-outreach-counters-read.ts.
 * Модуль чистый (без пула БД): его форматтеры импортирует клиент панели.
 * Сторож: tests/unit/agents-outreach-counters.test.ts.
 */

import { CRON_REGISTRY } from '@/lib/agents/cron-registry';

export const WINDOW_SHORT_DAYS = 7;
export const WINDOW_LONG_DAYS = 30;

/** Потолок одного запроса счётчиков: пул общий с SOS и оплатой. */
export const COUNTERS_STATEMENT_TIMEOUT_MS = 3_000;

/** Что значит число в колонке доставки. */
export type DeliveryKind = 'delivered' | 'attempts' | 'posts';

export interface DeliverySpec {
  /** Таблица и колонка времени — показывается в ответе API. */
  source: string;
  kind: DeliveryKind;
  /** Одна строка: d7, d30. Только числа, без ПД. */
  sql: string;
}

const W30 = `NOW() - INTERVAL '30 days'`;
const W7 = `NOW() - INTERVAL '7 days'`;

/**
 * Запуски за оба окна. Фильтр — по индексу (status, created_at DESC):
 * created_at — момент записи прогона, started_at без индекса.
 */
export const RUNS_SQL = `
SELECT agent_id AS key,
       COUNT(*) FILTER (WHERE status = 'success' AND created_at > ${W7})::int  AS ok_7,
       COUNT(*) FILTER (WHERE status = 'failed'  AND created_at > ${W7})::int  AS failed_7,
       COUNT(*) FILTER (WHERE status = 'partial' AND created_at > ${W7})::int  AS partial_7,
       COUNT(*) FILTER (WHERE status = 'success')::int AS ok_30,
       COUNT(*) FILTER (WHERE status = 'failed')::int  AS failed_30,
       COUNT(*) FILTER (WHERE status = 'partial')::int AS partial_30
  FROM agent_run_history
 WHERE status IN ('success', 'failed', 'partial')
   AND created_at > ${W30}
 GROUP BY agent_id`;

const countBy = (at: string, from: string, where: string) => `
SELECT COUNT(*) FILTER (WHERE ${at} > ${W7})::int AS d7,
       COUNT(*)::int AS d30
  FROM ${from}
 WHERE ${where}
   AND ${at} > ${W30}`;

/** Ключ реестра → откуда берём факт отправки. Только таблицы с меткой времени. */
export const DELIVERY_SOURCES = Object.freeze({
  'smart-notify': {
    source: "smart_notifications_log.created_at (channel='telegram')",
    kind: 'attempts',
    sql: countBy('created_at', 'smart_notifications_log', `channel = 'telegram'`),
  },
  'engagement': {
    source: 'kuzmich_engagement_signals.pushed_at',
    kind: 'delivered',
    // Пуш уходит за 23–72 ч после сигнала (lib/kuzmich/engagement.ts):
    // нижняя граница по created_at отсекает старые строки.
    sql: countBy('pushed_at', 'kuzmich_engagement_signals',
      `pushed_at IS NOT NULL AND created_at > NOW() - INTERVAL '33 days'`),
  },
  'crm-reminders': {
    source: 'crm_inbox_reminders.sent_at + crm_tasks.reminded_at + crm_chat_digests.created_at (сообщения)',
    kind: 'delivered',
    sql: `
SELECT COALESCE(SUM(d7), 0)::int AS d7, COALESCE(SUM(d30), 0)::int AS d30
  FROM (
    SELECT COUNT(*) FILTER (WHERE at > ${W7}) AS d7, COUNT(*) AS d30
      FROM (SELECT DISTINCT partner_id, sent_at AS at
              FROM crm_inbox_reminders
             WHERE channel IN ('max', 'telegram_stub')
               AND sent_at > ${W30}) inbox_messages
    UNION ALL
    SELECT COUNT(*) FILTER (WHERE at > ${W7}), COUNT(*)
      FROM (SELECT DISTINCT partner_id, reminded_at AS at
              FROM crm_tasks
             WHERE reminder_channel IN ('max', 'telegram_stub', 'team')
               AND reminded_at > ${W30}) task_messages
    UNION ALL
    SELECT COUNT(*) FILTER (WHERE created_at > ${W7}), COUNT(*)
      FROM crm_chat_digests
     WHERE channel IN ('max', 'telegram')
       AND created_at > ${W30}
  ) parts`,
  },
  'trip-reminders': {
    source: "trip_situation_notices.created_at (outcome='sent')",
    kind: 'delivered',
    sql: countBy('created_at', 'trip_situation_notices', `outcome = 'sent'`),
  },
  'wishlist-departures': {
    source: 'tourist_wishlist.notified_at',
    kind: 'delivered',
    // Одно сообщение отмечает все свои туры одним временем — до микросекунды своим.
    sql: countBy('notified_at', '(SELECT DISTINCT notified_at FROM tourist_wishlist) messages', 'notified_at IS NOT NULL'),
  },
  'tour-review-request': {
    source: 'operator_bookings.review_requested_at',
    kind: 'delivered',
    // Запрос уходит не позже 14 дней после последнего дня тура, а тот не
    // раньше booking_date: граница по индексу booking_date вместо полного скана.
    sql: countBy('review_requested_at', 'operator_bookings',
      `review_requested_at IS NOT NULL AND booking_date > CURRENT_DATE - 180`),
  },
  'kuzmich-tour': {
    source: "ai_actions_log.created_at (action_type='kuzmich_tour_post')",
    kind: 'posts',
    sql: countBy('created_at', 'ai_actions_log', `action_type = 'kuzmich_tour_post'`),
  },
  'safety-ingest': {
    source: "safety_decision_events.created_at (traveller_notified, details.sent)",
    kind: 'delivered',
    sql: `
SELECT COALESCE(SUM((details->>'sent')::int) FILTER (WHERE created_at > ${W7}), 0)::int AS d7,
       COALESCE(SUM((details->>'sent')::int), 0)::int AS d30
  FROM safety_decision_events
 WHERE event_type = 'traveller_notified'
   AND actor_id = 'safety-ingest.dispatchPushAlerts'
   AND created_at > ${W30}`,
  },
  'checkin-watchdog': {
    source: "route_registration_notifications.sent_at (status='sent')",
    kind: 'delivered',
    sql: countBy('sent_at', 'route_registration_notifications', `status = 'sent'`),
  },
} satisfies Record<string, DeliverySpec>);

export type DeliverySourceKey = keyof typeof DELIVERY_SOURCES;

/**
 * Источник есть, но записи крона не отличить от ручных — честное «нет данных».
 * Новый трекинг сюда не добавляется (поведение Кузьмича для туристов не трогаем).
 */
export const DELIVERY_UNATTRIBUTED: Readonly<Record<string, string>> = Object.freeze({
  'kuzmich-route': 'посты kuzmich_post пишут и крон, и ручные пути — крон не отличить',
  'kuzmich-tip': 'посты kuzmich_tip пишут и крон, и ручные пути — крон не отличить',
});

export interface WindowCounts {
  /** null — у записи реестра нет agentId или журнал не прочитался. */
  runs_ok: number | null;
  runs_failed: number | null;
  runs_partial: number | null;
  /** null — для этого агента нет надёжного источника или он не прочитался. */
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
  /** Что значит число доставки; null — источника нет. */
  delivery_kind: DeliveryKind | null;
  /** Почему «нет данных» в доставке, если причина известна. */
  delivery_note: string | null;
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

export interface DeliveryMetric {
  d7: number;
  d30: number;
}

type Num = number | string | null | undefined;
const num = (v: Num): number => Number(v ?? 0);

export interface RawRunRow {
  key: string;
  ok_7: Num; failed_7: Num; partial_7: Num;
  ok_30: Num; failed_30: Num; partial_30: Num;
}

export function parseRunRows(rows: RawRunRow[]): Map<string, RunMetricRow> {
  const out = new Map<string, RunMetricRow>();
  for (const r of rows) {
    out.set(r.key, {
      key: r.key,
      ok_7: num(r.ok_7), failed_7: num(r.failed_7), partial_7: num(r.partial_7),
      ok_30: num(r.ok_30), failed_30: num(r.failed_30), partial_30: num(r.partial_30),
    });
  }
  return out;
}

export function parseDeliveryRow(row: { d7: Num; d30: Num } | undefined): DeliveryMetric {
  return { d7: num(row?.d7), d30: num(row?.d30) };
}

/** Код отказа источника → подпись. Только SQLSTATE, без текста ошибки. */
export function failureNote(code: string): string {
  if (code === '42P01' || code === '42703') return 'таблица или колонка источника не найдена';
  if (code === '57014') return 'источник не ответил за таймаут';
  return `источник не прочитан (${code})`;
}

const RUNS_UNKNOWN = { runs_ok: null, runs_failed: null, runs_partial: null } as const;

/**
 * Сводит факты с реестром: ровно одна строка на запись, порядок реестра.
 * runsByAgentId === null — журнал запусков не прочитался: запуски у всех null.
 * failedSources — ключ → SQLSTATE: доставка этого агента null, остальные целы.
 */
export function joinCounters(
  runsByAgentId: ReadonlyMap<string, RunMetricRow> | null,
  deliveredByKey: ReadonlyMap<string, DeliveryMetric>,
  failedSources: ReadonlyMap<string, string> = new Map(),
): AgentCounterRow[] {
  return CRON_REGISTRY.map((e) => {
    const instrumented = e.agentId !== null;
    const spec = (DELIVERY_SOURCES as Record<string, DeliverySpec>)[e.key] ?? null;
    const failCode = spec ? failedSources.get(e.key) ?? null : null;
    const del: DeliveryMetric | null = spec && !failCode
      ? deliveredByKey.get(e.key) ?? { d7: 0, d30: 0 }
      : null;
    const note = failCode ? failureNote(failCode) : DELIVERY_UNATTRIBUTED[e.key] ?? null;

    const runsFor = (w: 7 | 30) => {
      if (!instrumented || runsByAgentId === null) return { ...RUNS_UNKNOWN };
      const run = runsByAgentId.get(e.agentId!);
      if (!run) return { runs_ok: 0, runs_failed: 0, runs_partial: 0 };
      return w === 7
        ? { runs_ok: run.ok_7, runs_failed: run.failed_7, runs_partial: run.partial_7 }
        : { runs_ok: run.ok_30, runs_failed: run.failed_30, runs_partial: run.partial_30 };
    };

    return {
      key: e.key,
      label: e.label,
      tier: e.tier,
      instrumented,
      delivery_source: spec ? spec.source : null,
      delivery_kind: spec ? spec.kind : null,
      delivery_note: note,
      d7: { ...runsFor(7), delivered: del ? del.d7 : null, read: null },
      d30: { ...runsFor(30), delivered: del ? del.d30 : null, read: null },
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

/** Подпись колонки доставки: «попыток» не выдаётся за «доставлено». */
export function deliveryLabel(kind: DeliveryKind | null): string {
  if (kind === 'attempts') return 'попыток';
  if (kind === 'posts') return 'постов в канал';
  return 'доставлено';
}
