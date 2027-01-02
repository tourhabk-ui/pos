/**
 * Какой источник визитов даёт возврат и пользу, а не только визиты (#4948).
 *
 * Для каждого человеко-дня живого туриста (#4944): источник — по первому
 * просмотру (реферер, без него — метка ссылки, lib/analytics/visit-sources),
 * глубина — больше одной страницы, возврат — ярлык первого просмотра визита
 * «через 1–7 / 8–30 / позже 30 дней» (#4945), польза — чтение страницы
 * инструмента или полезное действие инструмента (шаги TOOL_STEPS, #4946). Группы — те же, что у расширенной
 * статистики визитов в админке.
 *
 * Поисковые запросы, позиции и индекс сюда не входят: это работа по SEO/GEO
 * (lib/seo-geo), её ведёт Фло. Здесь — только собственный журнал визитов.
 */
import { pool } from '@/lib/db-pool';
import { LIVE_TOURIST, READING_MS, SUSPECTED_MIN_REPEATS, SUSPECTED_ROWS, suspectedCte } from '@/lib/analytics/suspected-bot';
import { TOOL_STEPS } from '@/lib/funnel/steps';
import { SOURCE_GROUP_LABEL, sourceGroup, sourceHostOf, type SourceGroup } from '@/lib/analytics/visit-sources';

/** Страница инструмента по пути. Статьи о погоде и рейсах — справка, не инструмент. */
const PAGE_TOOL = `CASE
    WHEN norm_path = '/flights' OR norm_path LIKE '/flights/%' THEN 'flights'
    WHEN norm_path = '/weather' OR norm_path LIKE '/weather/%' THEN 'weather'
    WHEN norm_path = '/map' OR norm_path LIKE '/map/%' THEN 'map'
    WHEN norm_path = '/sos' AND NOT offline_sos THEN 'sos'
  END`;

/**
 * $1 — начало окна, $2 — конец (не входит), $3 — порог повтора, $4 — шаги
 * пользы (TOOL_STEPS). Строка — человеко-день.
 */
export const SOURCE_QUALITY_SQL = `${suspectedCte('$1::timestamptz', '$3', '$2::timestamptz')},
  live AS (
    SELECT visitor_hash, created_at, norm_path, referrer, link_mark, dwell_ms, offline_sos,
           to_jsonb(j) ->> 'return_bucket' AS return_bucket,
           (created_at AT TIME ZONE 'Asia/Kamchatka')::date AS kday
      FROM ${SUSPECTED_ROWS} j
     WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       AND ${LIVE_TOURIST} AND visitor_hash IS NOT NULL
  ),
  acts AS (
    -- Хэш посетителя суточный по UTC и покрывает вечер одних камчатских суток
    -- и утро следующих: польза берётся только из тех же камчатских суток.
    SELECT DISTINCT f.visitor_hash, (f.created_at AT TIME ZONE 'Asia/Kamchatka')::date AS kday
      FROM funnel_events f
     WHERE f.created_at >= $1::timestamptz AND f.created_at < $2::timestamptz
       AND f.is_self = FALSE
       AND f.step = ANY($4::text[])
  ),
  per_day AS (
    SELECT kday, visitor_hash,
           (array_agg(referrer ORDER BY created_at))[1] AS referrer,
           (array_agg(link_mark ORDER BY created_at))[1] AS link_mark,
           COUNT(DISTINCT norm_path) > 1 AS deep,
           bool_or(return_bucket IN ('d1_7', 'd8_30', 'd30_plus')) AS returned,
           bool_or(COALESCE(dwell_ms, 0) >= ${READING_MS} AND ${PAGE_TOOL} IS NOT NULL) AS read_tool
      FROM live
     GROUP BY kday, visitor_hash
  )
  SELECT p.referrer, p.link_mark, p.deep, COALESCE(p.returned, FALSE) AS returned,
         (COALESCE(p.read_tool, FALSE) OR a.visitor_hash IS NOT NULL) AS useful
    FROM per_day p
    LEFT JOIN acts a ON a.visitor_hash = p.visitor_hash AND a.kday = p.kday`;

export interface SourceQualityRow {
  group: SourceGroup;
  label: string;
  /** Человеко-дни. */
  visits: number;
  deep: number;
  returned: number;
  useful: number;
}

export type SourceQualityResult = { ok: true; value: SourceQualityRow[] } | { ok: false; error: string };

type Exec = { query: <R>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }> };

export async function readSourceQuality(from: Date, to: Date, exec: Exec = pool as unknown as Exec): Promise<SourceQualityResult> {
  try {
    const { rows } = await exec.query<{ referrer: string | null; link_mark: string | null; deep: boolean; returned: boolean; useful: boolean }>(
      SOURCE_QUALITY_SQL, [from.toISOString(), to.toISOString(), SUSPECTED_MIN_REPEATS, [...TOOL_STEPS]],
    );
    const by = new Map<SourceGroup, SourceQualityRow>();
    for (const r of rows) {
      const g = sourceGroup(sourceHostOf(r.referrer, r.link_mark));
      const row = by.get(g) ?? { group: g, label: SOURCE_GROUP_LABEL[g], visits: 0, deep: 0, returned: 0, useful: 0 };
      row.visits += 1;
      if (r.deep) row.deep += 1;
      if (r.returned) row.returned += 1;
      if (r.useful) row.useful += 1;
      by.set(g, row);
    }
    return { ok: true, value: [...by.values()].sort((a, b) => b.visits - a.visits || a.group.localeCompare(b.group)) };
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown } | null;
    console.error('[source-quality] источники не прочитаны:', typeof e?.code === 'string' ? e.code : 'нет SQLSTATE',
      typeof e?.message === 'string' ? e.message.slice(0, 200) : '');
    return { ok: false, error: 'не загрузилось' };
  }
}

/** Строка дайджеста: три главных источника — визиты, из них с пользой и вернувшиеся. */
export function sourceQualityLine(r: SourceQualityResult, label: string): string {
  if (!r.ok) return `Источники ${label}: не прочитано`;
  if (r.value.length === 0) return `Источники ${label}: живых визитов нет`;
  const parts = r.value.slice(0, 3).map((s) => `${s.label} ${s.visits} (с делом ${s.useful}, вернулись ${s.returned})`);
  return `Источники ${label}: ${parts.join('; ')}`;
}
