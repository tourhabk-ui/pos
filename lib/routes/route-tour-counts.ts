/**
 * Туры маршрута для белой плашки цены на карточке /routes (фаза 2B, #4592).
 *
 * Цена маршрута в каталоге считалась по вьюхе v_route_marketplace, где тур
 * связан с маршрутом через operator_tours.agent_route_id. На живом /routes
 * 25.12 у всех 359 маршрутов tourCount = 0 и minTourPrice = null, а
 * ?has_tours=1 отвечает «0 маршрутов»: по этой связи туров у маршрутов нет,
 * и плашки «от <цена> ₽» не появлялись ни на одной карточке.
 *
 * Здесь туры берутся по записанным связям, тем же, по которым карточка
 * маршрута берёт снимок тура (lib/routes/tour-photos, routeTourLinksSql):
 *   - тур записан на этот маршрут (operator_tours.route_id);
 *   - главное место тура — точка пути маршрута (link_kind = 'waypoint').
 * Витрина та же, что у туров мест: publicTourSql и operatorShownInTourBlocksSql
 * (без Tripster, без тестовых и снятых с витрины операторов).
 *
 * Сбой — state 'failed' и причина в логе: карточка тогда остаётся с прежними
 * числами, а не говорит «туров нет».
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';
import { routeTourLinksSql } from '@/lib/routes/tour-photos';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const ROUTE_TOUR_COUNTS_SQL = `
  SELECT c.rid AS route_view_id,
         COUNT(DISTINCT ot.id)::int AS tours,
         MIN(ot.base_price) FILTER (WHERE ot.base_price > 0) AS min_price
    FROM unnest($1::text[]) AS c(rid)
    JOIN kamchatka_routes kr ON (kr.id::text = c.rid OR kr.ark_id::text = c.rid) AND kr.merged_into_id IS NULL
    CROSS JOIN LATERAL ${routeTourLinksSql('kr.id')} l
    JOIN operator_tours ot ON ot.id = l.tour_id
    JOIN partners p ON p.id = ot.operator_id
   WHERE ${publicTourSql('ot')}
     AND ${operatorShownInTourBlocksSql('p')}
   GROUP BY c.rid`;

export type RouteTourCounts =
  | { state: 'ok'; counts: Map<string, number>; minPrices: Map<string, number> }
  | { state: 'failed' };

export async function loadRouteTourCounts(routeViewIds: string[]): Promise<RouteTourCounts> {
  if (routeViewIds.length === 0) return { state: 'ok', counts: new Map(), minPrices: new Map() };
  try {
    const { rows } = await pool.query<{ route_view_id: string; tours: number; min_price: string | number | null }>(
      ROUTE_TOUR_COUNTS_SQL,
      [routeViewIds],
    );
    const counts = new Map<string, number>();
    const minPrices = new Map<string, number>();
    for (const r of rows) {
      counts.set(String(r.route_view_id), Number(r.tours));
      const p = r.min_price == null ? NaN : Number(r.min_price);
      if (Number.isFinite(p) && p > 0) minPrices.set(String(r.route_view_id), p);
    }
    return { state: 'ok', counts, minPrices };
  } catch (err) {
    logSwallowedFailure('route-tour-counts', 'число туров маршрутов', err);
    return { state: 'failed' };
  }
}
