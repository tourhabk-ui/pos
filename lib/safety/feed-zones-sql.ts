import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';

/**
 * Районы темы — у всех её действующих записей: лента держит одну строку на
 * заголовок, а «юг края» и «север края» одного штормового могут прийти двумя
 * записями. Выражение для SELECT из ленты с псевдонимом `t`; `$1` — типы ленты.
 * Одно на статус и главную: по районам судят, одно ли это объявление
 * (`filterAndDedupeFeedRows`), и ленты каналов обязаны решать одинаково.
 */
export const FEED_TOPIC_ZONES_SQL = `ARRAY(
                 SELECT DISTINCT z
                   FROM external_alerts e2, unnest(COALESCE(e2.affected_zones, ARRAY[]::text[])) z
                  WHERE lower(e2.title) = lower(t.title)
                    AND e2.expires_at > ${UTC_WALL_NOW_SQL}
                    AND e2.alert_type = ANY($1::text[])
                  ORDER BY z
               )`;
