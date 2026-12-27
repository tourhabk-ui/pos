/**
 * Визиты людей с метками из журнала просмотров — одно чтение на реестр и аналитику.
 *
 * Правила те же, что на экране «SEO и ИИ-поиск»: визит — session_id, а без него
 * один просмотр; роботы и свои заходы не в счёт. Визит относится к камчатским
 * суткам своего первого просмотра: переход через полночь не считается дважды.
 */
import { pool } from '@/lib/db-pool';
import { utmKey, type UtmVisitKey } from './utm-sets';

/** Визиты с метками, начавшиеся в [$1, $2). Дальше — SELECT по таблице v. */
export const UTM_VISITS_CTE = `
  WITH v AS (
    SELECT COALESCE(session_id, id::text) AS visit, utm_source, utm_medium, utm_campaign,
           MIN(created_at) AS first_at,
           (array_agg(split_part(split_part(path, '?', 1), '#', 1) ORDER BY created_at, id))[1] AS landing,
           string_agg(target_step, '+') AS steps
      FROM page_views
     WHERE utm_source IS NOT NULL AND is_bot IS NOT TRUE AND is_self IS NOT TRUE
       AND created_at >= $1::timestamptz AND created_at < $2::timestamptz
     GROUP BY 1, 2, 3, 4)`;

export interface UtmDay extends UtmVisitKey {
  /** Камчатские сутки, YYYY-MM-DD. */
  day: string;
  visits: number;
}

export async function loadUtmDays(from: Date, to: Date): Promise<UtmDay[]> {
  const { rows } = await pool.query<{ day: string; utm_source: string; utm_medium: string | null; utm_campaign: string | null; visits: number }>(
    `${UTM_VISITS_CTE}
     SELECT to_char(first_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day, utm_source, utm_medium, utm_campaign, COUNT(*)::int AS visits
       FROM v GROUP BY 1, 2, 3, 4`, [from.toISOString(), to.toISOString()]);
  return rows.map((r) => {
    const set = { source: r.utm_source, medium: r.utm_medium, campaign: r.utm_campaign };
    return { ...set, key: utmKey(set), day: r.day, visits: r.visits };
  });
}

/** Сочетания меток, каждое один раз. */
export function visitKeys(days: readonly UtmDay[]): UtmVisitKey[] {
  return [...new Map(days.map(({ key, source, medium, campaign }) => [key, { key, source, medium, campaign }])).values()];
}
