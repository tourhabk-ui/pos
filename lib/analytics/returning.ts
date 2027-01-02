/**
 * Сколько визитов — от вернувшихся людей (#4945). Читает ярлыки первого
 * просмотра визита (lib/analytics/return-visit) по правилу «живой турист».
 *
 * Единица — визит, а не человек: человек, открывший Ведар дважды за день,
 * даст два визита («впервые» и «снова в тот же день»). Людей отсюда не
 * посчитать — идентификатора нет по решению 01.01, и подпись так и говорит.
 * Возврат — нижняя оценка: очищенный браузер выглядит новым человеком.
 */
import { pool } from '@/lib/db-pool';
import { LIVE_TOURIST, SUSPECTED_MIN_REPEATS, SUSPECTED_ROWS, suspectedCte } from '@/lib/analytics/suspected-bot';
import { RETURN_BUCKETS, type ReturnBucket } from '@/lib/analytics/return-visit';

/**
 * $1 — начало окна, $2 — конец (не входит), $3 — порог повтора автоматики.
 * Ярлыки читаются через to_jsonb: до миграции 1671 колонок нет, и отчёт
 * обязан выполниться — тогда ярлыков просто нет (Bugbot на PR 4996).
 */
export const RETURN_BUCKETS_SQL = `${suspectedCte('$1::timestamptz', '$3', '$2::timestamptz')},
  marks AS (
    SELECT j.*, to_jsonb(j) ->> 'return_bucket' AS bucket_mark, to_jsonb(j) ->> 'cohort_week' AS cohort_mark
      FROM ${SUSPECTED_ROWS} j
  )
  SELECT bucket_mark AS bucket, COUNT(*)::int AS visits
    FROM marks
   WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
     AND ${LIVE_TOURIST} AND bucket_mark IS NOT NULL
   GROUP BY 1`;

/**
 * Когорты: неделя визита × неделя первого визита этого браузера, визиты.
 * $1–$3 — как выше. Неделя визита — ISO-неделя камчатских суток.
 */
export const RETURN_COHORTS_SQL = `${suspectedCte('$1::timestamptz', '$3', '$2::timestamptz')},
  marks AS (
    SELECT j.*, to_jsonb(j) ->> 'return_bucket' AS bucket_mark, to_jsonb(j) ->> 'cohort_week' AS cohort_mark
      FROM ${SUSPECTED_ROWS} j
  )
  SELECT to_char((created_at AT TIME ZONE 'Asia/Kamchatka')::date, 'IYYY-"W"IW') AS visit_week,
         cohort_mark AS cohort_week,
         COUNT(*)::int AS visits
    FROM marks
   WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
     AND ${LIVE_TOURIST} AND bucket_mark IS NOT NULL AND cohort_mark IS NOT NULL
   GROUP BY 1, 2
   ORDER BY 1, 2`;

export interface Returning {
  visits: number;
  by: Record<ReturnBucket, number>;
  /** Визиты от тех, кто был раньше в другой день: 1–7, 8–30 и позже 30 дней. */
  returned_other_day: number;
  cohorts: Array<{ visit_week: string; cohort_week: string; visits: number }>;
}

export type ReturningResult = { ok: true; value: Returning } | { ok: false; error: string };

type Exec = { query: <R>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> };

export async function readReturning(from: Date, to: Date, exec: Exec = pool as unknown as Exec): Promise<ReturningResult> {
  const params = [from.toISOString(), to.toISOString(), SUSPECTED_MIN_REPEATS];
  try {
    const { rows } = await exec.query<{ bucket: string; visits: unknown }>(RETURN_BUCKETS_SQL, params);
    const by = Object.fromEntries(RETURN_BUCKETS.map((b) => [b, 0])) as Record<ReturnBucket, number>;
    for (const r of rows) if ((RETURN_BUCKETS as readonly string[]).includes(r.bucket)) by[r.bucket as ReturnBucket] = Number(r.visits) || 0;
    const { rows: cohorts } = await exec.query<{ visit_week: string; cohort_week: string; visits: unknown }>(RETURN_COHORTS_SQL, params);
    return {
      ok: true,
      value: {
        visits: Object.values(by).reduce((s, n) => s + n, 0),
        by,
        returned_other_day: by.d1_7 + by.d8_30 + by.d30_plus,
        cohorts: cohorts.map((c) => ({ visit_week: c.visit_week, cohort_week: c.cohort_week, visits: Number(c.visits) || 0 })),
      },
    };
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown } | null;
    console.error('[returning] возврат не прочитан:', typeof e?.code === 'string' ? e.code : 'нет SQLSTATE',
      typeof e?.message === 'string' ? e.message.slice(0, 200) : '');
    return { ok: false, error: 'не загрузилось' };
  }
}

/** Строка дайджеста: визиты недели и сколько из них от вернувшихся в другой день. */
export function returningLine(r: ReturningResult, label: string): string {
  if (!r.ok) return `Возврат ${label}: не прочитано`;
  const v = r.value;
  if (v.visits === 0) return `Возврат ${label}: визитов с отметкой нет`;
  const unknown = v.by.unknown > 0 ? `, не узнать ${v.by.unknown}` : '';
  return `Возврат ${label}: из ${v.visits} визитов вернулись в другой день ${v.returned_other_day} `
    + `(через 1–7 дней ${v.by.d1_7}, 8–30 — ${v.by.d8_30}, позже — ${v.by.d30_plus}), впервые ${v.by.new}${unknown}`;
}
