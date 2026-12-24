/**
 * Маршрут к каждому месту Топ-16 МЧС — для экрана «Еду сам» в мини-приложении
 * (#4467; слово владельца 22.12: «будем тут показывать только места с
 * маршрутом пока популярные 16 из сводки мчс и то посмотрим по сложности»).
 *
 * Одно место — одна строка, порядок списка — как в отчёте МЧС
 * (lib/mchs-top16). Место без живого маршрута в ответ не попадает: какие это
 * места, решают данные, а не список в коде.
 *
 * Маршрут живой и связан с местом точкой пути — то же правило, что у «места,
 * куда есть маршрут» (lib/places/on-route): `nearby` («рядом, загляните») о пути
 * не говорит. Из нескольких берётся размеченная точка пути, затем самый похожий
 * по названию (к Горелому — «Вулкан Горелый», а не сквозной переход), затем с
 * записанной длиной. Сложность, которой противоречат цифры маршрута, и длина
 * линии, в которую влит подъезд, — по тем же правилам, что на карточке.
 */
import { query } from '@/lib/database';
import { MCHS_TOP16_PLACES, MCHS_TOP16_SLUGS } from '@/lib/mchs-top16';
import { shownDifficultyCode, type DifficultyLevel } from '@/lib/routes/difficulty-scale';
import { toPlaceRouteRow, type PlaceRouteLineFields, type PlaceRouteRow } from '@/lib/places/place-routes';

/** $1 — slug мест. id маршрута — в пространстве карточки: COALESCE(ark_id, id). */
export const TOP16_ROUTES_SQL = `
  SELECT DISTINCT ON (p.slug)
         p.slug AS place_slug,
         COALESCE(kr.ark_id, kr.id)::text AS id, kr.slug, kr.title,
         COALESCE(NULLIF(btrim(kr.difficulty), ''), NULLIF(btrim(kr.metadata->>'difficulty'), '')) AS difficulty,
         kr.distance_km, kr.distance_note, kr.elevation_gain_m, rw.link_kind,
         kr.lat AS route_lat, kr.lng AS route_lng,
         kr.geometry->'coordinates' AS line_coords
    FROM places p
    JOIN route_waypoints rw ON rw.place_id = p.id
    JOIN kamchatka_routes kr ON kr.id = rw.route_id
   WHERE p.slug = ANY($1::text[])
     AND p.is_visible IS NOT FALSE
     AND p.merged_into_id IS NULL
     AND rw.link_kind <> 'nearby'
     AND kr.is_visible = TRUE
     AND kr.merged_into_id IS NULL
   ORDER BY p.slug,
            (rw.link_kind = 'waypoint') DESC,
            similarity(kr.title, p.name) DESC,
            (kr.distance_km > 0) DESC NULLS LAST,
            kr.title, kr.id`;

export interface Top16Route {
  /** id маршрута для /m/route/<id> и /api/routes/<id>. */
  id: string;
  title: string;
  /** Длина маршрута; null — не записана или в линию влит подъезд. */
  distanceKm: number | null;
  /** Пометка паспорта: «в одну сторону» / «в обе стороны». */
  distanceNote: string | null;
  /** Длина вместе с подъездом, когда длиной тропы её назвать нельзя. */
  distanceWithApproachKm: number | null;
  /** null — сложность не записана или её опровергают цифры маршрута. */
  difficulty: DifficultyLevel | null;
  place: { slug: string; label: string };
}

type Row = PlaceRouteRow & PlaceRouteLineFields & { place_slug: string };

const positive = (v: unknown): number | null => {
  const n = v == null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export type RouteBriefFacts = Pick<Top16Route, 'distanceKm' | 'distanceNote' | 'distanceWithApproachKm' | 'difficulty'>;

/** Длина и сложность строки списка — одно правило на популярные места и поиск. */
export function routeBriefFacts(raw: PlaceRouteRow & PlaceRouteLineFields): RouteBriefFacts {
  const r = toPlaceRouteRow(raw);
  const km = positive(r.distance_km);
  const approach = positive(r.distance_with_approach_km);
  return {
    distanceKm: km,
    distanceNote: r.distance_note?.trim() || null,
    distanceWithApproachKm: approach,
    difficulty: shownDifficultyCode(r.difficulty, km ?? approach, positive(r.elevation_gain_m)),
  };
}

export async function loadTop16Routes(): Promise<Top16Route[]> {
  const { rows } = await query<Row>(TOP16_ROUTES_SQL, [[...MCHS_TOP16_SLUGS]]);
  const byPlace = new Map(rows.map((raw) => [raw.place_slug, raw]));
  return MCHS_TOP16_PLACES.flatMap((place) => {
    const raw = byPlace.get(place.slug);
    if (!raw) return [];
    return [{
      id: raw.id,
      title: raw.title,
      ...routeBriefFacts(raw),
      place: { slug: place.slug, label: place.label },
    }];
  });
}
