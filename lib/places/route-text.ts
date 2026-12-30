/**
 * Описания у места нет, а маршрут, названный этим местом, описан: карточка места
 * показывает текст маршрута под его именем и со ссылкой (30.12). Зеркало
 * lib/routes/goal-place — правило имени одно.
 *
 * Тексты модели с карточек мест сняты (слово владельца 22.10), поэтому берётся только
 * описание маршрута с записанным источником. Подходят два маршрута — ни одного.
 */
import { query } from '@/lib/database';
import { stripSourceAttribution } from '@/lib/text/source-attribution';
import { stripFillerLead } from '@/lib/text/filler-lead';
import { routeSlugPath } from '@/lib/routes/url-slug';
import { descriptionVoice } from '@/lib/places/description-voice';
import { titleNamesPlace } from '@/lib/routes/goal-place';
import { routeTextSource, type LastRouteTextWrite } from '@/lib/routes/description-source';

export interface PlaceRouteText {
  title: string;
  /** Адрес карточки маршрута (у маршрута-статьи — статьи): короткий, а нет его — номер карточки. */
  href: string;
  paragraphs: string[];
}

export interface PlaceRouteTextRow {
  id: string;
  slug: string | null;
  title: string;
  description: string;
  chars: number;
  last_write: LastRouteTextWrite | null;
}

/** $1 — places.id места. Двойник места отвечает 308 на саму карточку места — его не берём. */
export const PLACE_ROUTE_TEXT_SQL = `
  SELECT COALESCE(kr.ark_id, kr.id)::text AS id, kr.slug, kr.title, kr.description,
         char_length(kr.description)::int AS chars,
         (SELECT json_build_object('by', dp.written_by, 'chars', dp.chars, 'facts', dp.facts_given)
            FROM description_provenance dp
           WHERE dp.entity_id IN (kr.id, kr.ark_id)
           ORDER BY dp.written_at DESC, dp.id DESC
           LIMIT 1) AS last_write
    FROM route_waypoints rw
    JOIN kamchatka_routes kr ON kr.id = rw.route_id
   WHERE rw.place_id = $1
     AND rw.link_kind <> 'nearby'
     AND kr.is_visible = TRUE
     AND kr.merged_into_id IS NULL
     AND btrim(COALESCE(kr.description, '')) <> ''
     AND NOT EXISTS (SELECT 1 FROM places tp WHERE tp.slug = kr.slug AND tp.is_visible = TRUE)
   ORDER BY kr.title, kr.id`;

export function pickPlaceRouteText(
  place: { name: string; locationType: string | null },
  rows: readonly PlaceRouteTextRow[],
): PlaceRouteText | null {
  const named = rows.filter((r) => titleNamesPlace(r.title, place.name, place.locationType));
  if (named.length !== 1) return null;
  const [route] = named;
  const text = stripFillerLead(stripSourceAttribution(route.description)).trim();
  if (!text || routeTextSource(route.last_write, route.chars) !== 'sourced') return null;
  if (descriptionVoice(text).voice !== 'plain') return null;
  return {
    title: route.title,
    href: routeSlugPath(route.slug ?? route.id),
    paragraphs: text.split('\n').map((p) => p.trim()).filter(Boolean),
  };
}

/** Сбой чтения не роняет карточку: блока нет, причина в логе (§4.0). */
export async function loadPlaceRouteText(
  placePk: string,
  place: { name: string; locationType: string | null },
): Promise<PlaceRouteText | null> {
  try {
    const { rows } = await query<PlaceRouteTextRow>(PLACE_ROUTE_TEXT_SQL, [placePk]);
    return pickPlaceRouteText(place, rows);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '?';
    console.error('[place-route-text] текст маршрута не прочитан, SQLSTATE', code, err instanceof Error ? err.message : err);
    return null;
  }
}
