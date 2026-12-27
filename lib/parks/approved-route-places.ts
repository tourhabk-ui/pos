/**
 * Места, названные утверждённым маршрутом парка (#4566, слово владельца 25.12
 * «значит должен читать»).
 *
 * Страница парка говорит статус маршрута: «Озеро Галямаки» — открыт. Чтобы
 * открытый маршрут снимал с места «статус парка не известен», правило «место
 * в парке» (PARK_PAGE_OPEN_SQL, lib/services/safety/alert-place-scope.ts)
 * должно знать, какие места этот маршрут называет. Сравнение имён — код, а не
 * SQL, поэтому связь пишется сюда, в `park_approved_routes.place_ark_ids`
 * (миграция 1575), проходом после чтения страницы парка.
 *
 * Место названо, если все слова его имени есть в имени утверждённого маршрута
 * или в имени нашего маршрута, сверенного с ним человеком
 * (park_approved_route_links). Второе имя нужно, когда парк и каталог пишут
 * объект по-разному: на странице парка «Вулкан Дыгерен-Олегенде», в каталоге
 * место и маршрут — «Гора Дыгерен-Оленгенде». Правило имён — то же, что у
 * открытия маршрута из ленты (lib/safety/park-route-places.ts), и узкое
 * намеренно: ложное совпадение делает место зелёным при закрытом парке.
 *
 * Связь от статуса не зависит: она про имена. Пишется только изменившаяся.
 */
import { placesOpenedByRoutes } from '@/lib/safety/park-route-places';

export type QueryFn = <T>(sql: string, params: unknown[]) => Promise<{ rows: T[] }>;

/** Вариант утверждённого маршрута со всеми его именами и записанными местами. */
export const APPROVED_ROUTE_NAMES_SQL = `
  SELECT a.id::text AS id, a.park_slug, a.title, a.season,
         COALESCE(array_agg(DISTINCT kr.title) FILTER (WHERE kr.title IS NOT NULL), '{}'::text[]) AS linked_titles,
         a.place_ark_ids::text[] AS bound
    FROM park_approved_routes a
    LEFT JOIN park_approved_route_links l ON l.approved_route_id = a.id
    LEFT JOIN kamchatka_routes kr ON kr.id = l.route_id
   GROUP BY a.id
   ORDER BY a.park_slug, a.title, a.season`;

export const PLACES_FOR_BIND_SQL = `SELECT ark_id::text AS ark_id, name FROM places WHERE ark_id IS NOT NULL AND name IS NOT NULL`;

/** Условие «ещё не то же» — в самом UPDATE: соседний прогон мог записать. */
export const WRITE_ROUTE_PLACES_SQL = `
  UPDATE park_approved_routes
     SET place_ark_ids = $2::uuid[]
   WHERE id = $1::bigint
     AND place_ark_ids IS DISTINCT FROM $2::uuid[]
  RETURNING id::text AS id`;

interface RouteRow { id: string; park_slug: string; title: string; season: string; linked_titles: string[] | null; bound: string[] | null }

export interface ApprovedRoutePlacesRun {
  /** Вариантов утверждённых маршрутов в справочнике. */
  routes: number;
  /** Вариантов, у которых связь с местами этим проходом изменилась. */
  changed: number;
  /** «парк · маршрут → места» по вариантам с найденными местами, без повторов сезона. */
  bound: string[];
  /** Маршруты, к которым мест по имени не нашлось. */
  unbound: string[];
}

export async function bindApprovedRoutePlaces(query: QueryFn): Promise<ApprovedRoutePlacesRun> {
  const routes = (await query<RouteRow>(APPROVED_ROUTE_NAMES_SQL, [])).rows;
  if (routes.length === 0) return { routes: 0, changed: 0, bound: [], unbound: [] };
  const places = (await query<{ ark_id: string; name: string }>(PLACES_FOR_BIND_SQL, [])).rows;

  let changed = 0;
  const bound: string[] = [];
  const unbound: string[] = [];
  for (const r of routes) {
    const names = [r.title, ...(r.linked_titles ?? [])];
    const arks = placesOpenedByRoutes(names, places).sort();
    const label = `${r.park_slug} · ${r.title}`;
    if (arks.length === 0) {
      if (!unbound.includes(label)) unbound.push(label);
    } else {
      const placeNames = [...new Set(places.filter((p) => arks.includes(p.ark_id)).map((p) => p.name))].sort();
      const line = `${label} → ${placeNames.join(', ')}`;
      if (!bound.includes(line)) bound.push(line);
    }
    const before = [...(r.bound ?? [])].sort();
    if (before.length === arks.length && before.every((a, i) => a === arks[i])) continue;
    const up = await query<{ id: string }>(WRITE_ROUTE_PLACES_SQL, [r.id, arks]);
    if (up.rows.length > 0) changed += 1;
  }
  return { routes: routes.length, changed, bound, unbound };
}
