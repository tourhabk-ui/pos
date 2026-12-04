/**
 * Перепись «маршрут назван по вулкану, а запрет вулкана до него не доходит»
 * (#4087, слово владельца 04.12 «да, посчитай список»).
 *
 * Запрет подходить к вулкану (охват named) доходит до маршрута, только если
 * путевая точка маршрута (связь не «рядом») — сам вулкан или место,
 * привязанное к нему поимённо (place_volcano_links, 1029), либо маршрут
 * привязан к вулкану сам (route_volcano_links, 1538). «Скитур на Мутновский
 * вулкан» не имел ни того, ни другого и отвечал «Идти» при запрете МЧС.
 *
 * Перепись находит маршруты, в НАЗВАНИИ которых назван вулкан
 * (volcanoMentioned — то же правило, что перепись мест 1029), и говорит, есть
 * ли у запрета этого вулкана путь к маршруту. Ничего не привязывает: список
 * идёт владельцу, решение по каждому — его (шапка 1029, §4.1).
 *
 * Только чтение.
 */
import { volcanoMentioned } from '@/lib/places/volcano-affinity';
import { distanceKm } from '@/lib/routes/place-link';

export interface CensusRoute {
  id: string;
  cardId: string;
  title: string;
  visible: boolean;
  lat: number | null;
  lng: number | null;
}
export interface CensusVolcano { id: string; name: string; lat: number | null; lng: number | null }
export interface CensusWaypoint { routeId: string; placeId: string; linkKind: string }
export interface CensusPlaceLink { placeId: string; volcanoPlaceId: string }
export interface CensusRouteLink { routeId: string; volcanoPlaceId: string }

/** Каким путём запрет вулкана доходит до маршрута; null — не доходит. */
export type ReachPath = 'route_link' | 'waypoint_volcano' | 'waypoint_linked_place' | null;

export interface CensusRow {
  route_id: string;
  card_id: string;
  title: string;
  visible: boolean;
  volcano: string;
  reaches: ReachPath;
  /** Вулкан есть среди точек маршрута, но связью «рядом» — запрет её не считает. */
  nearby_link: boolean;
  /** От координаты маршрута до вулкана; null — у маршрута или вулкана её нет. */
  km: number | null;
}

export function routeVolcanoRows(
  routes: CensusRoute[],
  volcanoes: CensusVolcano[],
  waypoints: CensusWaypoint[],
  placeLinks: CensusPlaceLink[],
  routeLinks: CensusRouteLink[],
): CensusRow[] {
  const linkedTo = new Map<string, Set<string>>();
  for (const l of placeLinks) {
    const s = linkedTo.get(l.volcanoPlaceId) ?? new Set<string>();
    s.add(l.placeId);
    linkedTo.set(l.volcanoPlaceId, s);
  }
  const routeLinked = new Set(routeLinks.map((l) => `${l.routeId}|${l.volcanoPlaceId}`));
  const byRoute = new Map<string, CensusWaypoint[]>();
  for (const w of waypoints) {
    const list = byRoute.get(w.routeId) ?? [];
    list.push(w);
    byRoute.set(w.routeId, list);
  }

  const out: CensusRow[] = [];
  for (const r of routes) {
    for (const v of volcanoes) {
      if (!volcanoMentioned(r.title, v.name)) continue;
      const wps = byRoute.get(r.id) ?? [];
      const onPath = wps.filter((w) => w.linkKind !== 'nearby');
      const linked = linkedTo.get(v.id) ?? new Set<string>();
      let reaches: ReachPath = null;
      if (routeLinked.has(`${r.id}|${v.id}`)) reaches = 'route_link';
      else if (onPath.some((w) => w.placeId === v.id)) reaches = 'waypoint_volcano';
      else if (onPath.some((w) => linked.has(w.placeId))) reaches = 'waypoint_linked_place';
      const km = r.lat !== null && r.lng !== null && v.lat !== null && v.lng !== null
        ? Math.round(distanceKm(r.lat, r.lng, v.lat, v.lng) * 10) / 10
        : null;
      out.push({
        route_id: r.id,
        card_id: r.cardId,
        title: r.title,
        visible: r.visible,
        volcano: v.name,
        reaches,
        nearby_link: wps.some((w) => w.linkKind === 'nearby' && (w.placeId === v.id || linked.has(w.placeId))),
        km,
      });
    }
  }
  // Сначала то, ради чего перепись: видимые маршруты без пути запрета.
  return out.sort((a, b) =>
    Number(a.reaches !== null) - Number(b.reaches !== null)
    || Number(b.visible) - Number(a.visible)
    || a.title.localeCompare(b.title, 'ru'));
}

export type QueryFn = <T>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function runRouteVolcanoCensus(q: QueryFn) {
  const routes = await q<{ id: string; card_id: string; title: string; is_visible: boolean | null; lat: string | null; lng: string | null }>(
    `SELECT id::text AS id, COALESCE(ark_id, id)::text AS card_id, title,
            is_visible, lat::text AS lat, lng::text AS lng
       FROM kamchatka_routes`,
  );
  const volcanoes = await q<{ id: string; name: string; lat: string | null; lng: string | null }>(
    `SELECT id::text AS id, name, lat::text AS lat, lng::text AS lng
       FROM places
      WHERE location_type = 'volcano' AND is_visible = TRUE`,
  );
  const waypoints = await q<{ route_id: string; place_id: string; link_kind: string }>(
    `SELECT rw.route_id::text AS route_id, rw.place_id::text AS place_id,
            COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') AS link_kind
       FROM route_waypoints rw`,
  );
  const placeLinks = await q<{ place_id: string; volcano_place_id: string }>(
    `SELECT place_id, volcano_place_id FROM place_volcano_links`,
  );
  const routeLinks = await q<{ route_id: string; volcano_place_id: string }>(
    `SELECT route_id, volcano_place_id FROM route_volcano_links`,
  );

  const rows = routeVolcanoRows(
    routes.rows.map((r) => ({
      id: r.id, cardId: r.card_id, title: r.title, visible: r.is_visible !== false,
      lat: num(r.lat), lng: num(r.lng),
    })),
    volcanoes.rows.map((v) => ({ id: v.id, name: v.name, lat: num(v.lat), lng: num(v.lng) })),
    waypoints.rows.map((w) => ({ routeId: w.route_id, placeId: w.place_id, linkKind: w.link_kind })),
    placeLinks.rows.map((l) => ({ placeId: l.place_id, volcanoPlaceId: l.volcano_place_id })),
    routeLinks.rows.map((l) => ({ routeId: l.route_id, volcanoPlaceId: l.volcano_place_id })),
  );

  return {
    routes_total: routes.rows.length,
    volcanoes_total: volcanoes.rows.length,
    named_pairs: rows.length,
    without_path: rows.filter((r) => r.reaches === null).length,
    without_path_visible: rows.filter((r) => r.reaches === null && r.visible).length,
    rows,
  };
}
