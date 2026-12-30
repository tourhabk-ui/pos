/**
 * SQL правила «цена маршрута — из его туров» (само правило — в шапке
 * lib/routes/route-tour-price). Только сервер: модуль тянет подключение к базе,
 * и клиентский импорт роняет сборку.
 */
import { routeMarketplaceSql } from '@/lib/routes/marketplace-view';
import { routeTourLinksSql } from '@/lib/routes/tour-photos';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';
import { ROUTE_PRICE_UNIT } from '@/lib/routes/route-tour-price';

/**
 * Строки вьюхи `v_route_marketplace` (псевдоним `v`), относящиеся к маршруту
 * с номером карточки `arkId` (номер вьюхи `agent_route_knowledge`): по самому
 * номеру и по `kamchatka_routes.id` живой строки, чей `ark_id` равен ему.
 *
 * Номера — массивом, а не через `OR … IN (подзапрос)` (30.12): с `OR` база не
 * берёт индекс по id (1644) и на каждый маршрут списка читает старую таблицу
 * мест целиком.
 */
export function routeToursKeySql(v: string, arkId: string): string {
  return `${v}.route_id = ANY (ARRAY(
         SELECT (${arkId})::uuid
          UNION ALL
         SELECT krk.id FROM kamchatka_routes krk
          WHERE krk.ark_id = ${arkId} AND krk.merged_into_id IS NULL))`;
}

/**
 * Туры маршрута каталога (`arkAlias` — псевдоним `agent_route_knowledge`) —
 * один набор на плашку, фильтры и сортировки (25.12). Связей две:
 *  - вьюха `v_route_marketplace` (тур привязан `agent_route_id`);
 *  - записанные связи `routeTourLinksSql`: `operator_tours.route_id` и главное
 *    место тура на пути маршрута, через тот же шлюз витрины.
 * С #4592 до 25.12 вторую связь знала только плашка: «от N ₽» на карточке
 * стояло, а «Есть туры» и фильтр по цене этот маршрут не находили.
 * Единица не записана — «за человека», как во вьюхе и в расчёте брони
 * (lib/tours/booking-total): иначе один тур шёл бы двумя разными строками.
 * UNION, а не UNION ALL: тур по обеим связям — один тур.
 */
function routeToursSql(arkAlias: string): string {
  return `(
         SELECT DISTINCT r.tour_id, r.price, r.price_unit
           FROM ${routeTourRowsSql(`${arkAlias}.id`)} r
       )`;
}

/** Обе связи построчно; `via_place` — место на пути, к которому идёт тур, у прямой привязки NULL. */
function routeTourRowsSql(arkId: string): string {
  return `(
         SELECT v.tour_id::text AS tour_id, v.tour_price_base AS price, v.price_unit,
                NULL::text AS via_place, 0 AS pos
           FROM ${routeMarketplaceSql('v')}
          WHERE ${routeToursKeySql('v', arkId)}
         UNION ALL
         SELECT ot.id::text, ot.base_price, COALESCE(ot.price_unit, 'per_person'),
                l.place_name, l.pos
           FROM kamchatka_routes krt
          CROSS JOIN LATERAL ${routeTourLinksSql('krt.id')} l
           JOIN operator_tours ot ON ot.id = l.tour_id
           JOIN partners pt ON pt.id = ot.operator_id
          WHERE (krt.id = ${arkId} OR krt.ark_id = ${arkId})
            AND krt.merged_into_id IS NULL
            AND ${publicTourSql('ot')}
            AND ${operatorShownInTourBlocksSql('pt')}
       )`;
}

/**
 * Туры карточки маршрута (30.12): тот же набор, что считает список. До этого
 * карточка читала одну вьюху, привязки `agent_route_id` у живых туров не
 * осталось, и все 31 маршрут с «от N ₽» в каталоге открывались без туров.
 * `via_place` — как тур связан: NULL — записан на сам маршрут, имя — идёт к
 * месту на его пути; карточка говорит это словами.
 */
export function routeCardToursSql(arkId: string): string {
  return `(
         SELECT DISTINCT ON (r.tour_id) r.tour_id, r.via_place
           FROM ${routeTourRowsSql(arkId)} r
          ORDER BY r.tour_id, r.pos
       )`;
}

const PRICED = `rt.price_unit = '${ROUTE_PRICE_UNIT}' AND rt.price > 0`;

/**
 * Самая низкая цена тура за человека по маршруту — скалярным выражением
 * (для WHERE: фильтр по цене стоит и в запросе счёта, где соединений нет).
 * У места и у маршрута без такого тура — NULL.
 */
export function routeTourPriceFromSql(arkAlias: string): string {
  return `(SELECT MIN(rt.price) FROM ${routeToursSql(arkAlias)} rt
            WHERE ${arkAlias}.kind = 'route' AND ${PRICED})`;
}

/** Есть ли у маршрута хотя бы один тур витрины (без Tripster). */
export function routeHasToursSql(arkAlias: string): string {
  return `(${arkAlias}.kind = 'route' AND EXISTS (SELECT 1 FROM ${routeToursSql(arkAlias)} rt))`;
}

/**
 * То же соединением под псевдонимом `alias`: `price_from` и `tours` — цена и
 * число туров с ценой за человека, `all_tours` — все туры маршрута.
 */
export function routeTourPriceLateralSql(arkAlias: string, alias: string): string {
  return `LEFT JOIN LATERAL (
         SELECT MIN(rt.price) FILTER (WHERE ${PRICED}) AS price_from,
                COUNT(*) FILTER (WHERE ${PRICED})::int AS tours,
                COUNT(DISTINCT rt.tour_id)::int AS all_tours
           FROM ${routeToursSql(arkAlias)} rt
          WHERE ${arkAlias}.kind = 'route'
       ) ${alias} ON TRUE`;
}
