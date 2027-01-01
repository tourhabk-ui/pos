/**
 * Полезные действия инструмента за окно (#4946): погода, рейсы, карта,
 * навигатор, SOS, офлайн, Кузьмич, избранное.
 *
 * Единица — человеко-день: хэш посетителя суточный, тот же человек на другой
 * день — новый. В «активированные поездки» эти шаги не входят.
 */
import { pool } from '@/lib/db-pool';
import { TOOL_STEPS, type ToolStep } from '@/lib/funnel/steps';
import { WINDOW_SQL, measure, windowParams, type FunnelExecutor, type FunnelWindow } from '@/lib/analytics/funnel-window';

export interface ToolActions {
  /** Человеко-дней, в которые сделано хотя бы одно полезное действие. */
  visitor_days: number;
  /** Все шаги словаря, и с нулями: пропавшая строка читалась бы как «шага нет». */
  by_step: Array<{ step: ToolStep; visitor_days: number; events: number }>;
}

/** null — замер не удался. */
export async function loadToolActions(w: FunnelWindow, exec: FunnelExecutor = pool): Promise<ToolActions | null> {
  const res = await measure('funnel_events.tool_actions', async () => (await exec.query<{ step: string | null; visitor_days: number; events: number }>(
    `SELECT step, COUNT(DISTINCT visitor_hash)::int AS visitor_days, COUNT(*)::int AS events
       FROM funnel_events
      WHERE step = ANY($3::text[]) AND is_self = FALSE AND ${WINDOW_SQL}
      GROUP BY GROUPING SETS ((step), ())`,
    [...windowParams(w), [...TOOL_STEPS]],
  )).rows);
  if (res.failed || !res.value) return null;
  const rows = res.value;
  return {
    visitor_days: rows.find((r) => r.step === null)?.visitor_days ?? 0,
    by_step: TOOL_STEPS.map((step) => {
      const r = rows.find((x) => x.step === step);
      return { step, visitor_days: r?.visitor_days ?? 0, events: r?.events ?? 0 };
    }),
  };
}
