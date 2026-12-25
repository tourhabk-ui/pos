/**
 * Цена маршрута — из его туров (слово владельца 18.11 «1»).
 *
 * У маршрута своей цены нет: маршрут — инструкция, тур — коммерция (§10).
 * До 17.11 каталог показывал «от N ₽» из `payload.price_from` — число со
 * статьи-источника, без тура за ним. Владелец снял его (17.11 «1 да»), а
 * затем вернул цену в каталог как цену туров: «иначе как выбирать».
 *
 * Правило одно на каталог, страницу категории и карточку маршрута:
 *
 *  - туры маршрута — из `v_route_marketplace` (живые, опубликованные, компания
 *    на витрине) и с 25.12 по записанным связям (`routeToursSql`). Блок «Туры
 *    по маршруту» на странице маршрута читает пока только вьюху;
 *  - тур ищется по ОБОИМ номерам маршрута. Номер карточки — номер вьюхи
 *    `COALESCE(ark_id, id)`, а тур привязан `agent_route_id` к номеру вьюхи
 *    своего времени. До 18.11 карточка искала туры только по `kamchatka_routes.id`
 *    и теряла туры маршрутов, у которых номера разошлись (тот же урок, что
 *    #3302: перепись 13.11 насчитала 77 таких маршрутов из 368);
 *  - цена тура — та, что на его карточке (§11): `base_price`. Вьюха отдаёт
 *    ещё `effective_price = COALESCE(price_old, base_price)`, а `price_old` —
 *    ЗАЧЁРКНУТАЯ старая цена (поле «Зачёркнутая» в кабинете). Карточка
 *    маршрута показывала её действующей ценой; теперь не показывает;
 *  - цена маршрута — самая низкая цена тура ЗА ЧЕЛОВЕКА. Цену за группу и за
 *    день с ценой с человека не сравнить, и «от» по ним было бы неправдой;
 *  - «от» — только когда таких туров несколько (правило #3487: у одного тура
 *    одно число, «от» ему дописывал бы форматтер).
 *
 * Тура с ценой за человека нет — цены нет (`null`), а не ноль: «не знаем» не
 * дешевле (§4.0). Сортировка по цене ставит такие маршруты в конец, фильтр по
 * цене их не пропускает.
 *
 * Сторож: tests/unit/route-tour-price.test.tsx.
 */
import { routeMarketplaceSql } from '@/lib/routes/marketplace-view';
import { routeTourLinksSql } from '@/lib/routes/tour-photos';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';

/** Единица цены, по которой у маршрута считается «от»: за человека. */
export const ROUTE_PRICE_UNIT = 'per_person';

/**
 * Цена тура так, как её показывает его карточка (§11): `base_price`.
 * Нет, ноль или не число — `null` (ноль невозможен по CHECK колонки).
 */
export function offerShownPrice(o: { priceBase: number | null | undefined }): number | null {
  const p = o.priceBase;
  return typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null;
}

/**
 * Строки вьюхи `v_route_marketplace` (псевдоним `v`), относящиеся к маршруту
 * с номером карточки `arkId` (номер вьюхи `agent_route_knowledge`): по самому
 * номеру и по `kamchatka_routes.id` живой строки, чей `ark_id` равен ему.
 */
export function routeToursKeySql(v: string, arkId: string): string {
  return `(${v}.route_id = ${arkId}
       OR ${v}.route_id IN (SELECT krk.id FROM kamchatka_routes krk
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
         SELECT v.tour_id::text AS tour_id, v.tour_price_base AS price, v.price_unit
           FROM ${routeMarketplaceSql('v')}
          WHERE ${routeToursKeySql('v', `${arkAlias}.id`)}
         UNION
         SELECT ot.id::text, ot.base_price, COALESCE(ot.price_unit, 'per_person')
           FROM kamchatka_routes krt
          CROSS JOIN LATERAL ${routeTourLinksSql('krt.id')} l
           JOIN operator_tours ot ON ot.id = l.tour_id
           JOIN partners pt ON pt.id = ot.operator_id
          WHERE (krt.id = ${arkAlias}.id OR krt.ark_id = ${arkAlias}.id)
            AND krt.merged_into_id IS NULL
            AND ${publicTourSql('ot')}
            AND ${operatorShownInTourBlocksSql('pt')}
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

/** Цена маршрута в данных каталога: самая низкая цена тура за человека и число таких туров. */
export interface RouteTourPrice {
  priceFrom: number;
  tours: number;
}

/** Строка запроса → цена маршрута; цены нет — `null`. */
export function routeTourPriceOf(priceFrom: unknown, tours: unknown): RouteTourPrice | null {
  const p = priceFrom == null ? NaN : Number(priceFrom);
  if (!Number.isFinite(p) || p <= 0) return null;
  const n = Number(tours);
  return { priceFrom: p, tours: Number.isInteger(n) && n > 0 ? n : 1 };
}

/** «из 2 туров», «из 21 тура»: родительный падеж после «из». */
function fromTours(n: number): string {
  return `из ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'тура' : 'туров'}`;
}

/**
 * Слова цены маршрута для карточки каталога: «от 18 000 ₽ за человека» и
 * подпись, откуда цена, — «самая низкая из 3 туров» / «цена тура».
 * Цены нет — `null`: вызывающий ничего не рисует.
 */
export function routeTourPriceWords(price: RouteTourPrice | null | undefined): { price: string; note: string } | null {
  if (!price) return null;
  const sum = `${price.priceFrom.toLocaleString('ru-RU')} ₽ за человека`;
  return price.tours > 1
    ? { price: `от ${sum}`, note: `самая низкая ${fromTours(price.tours)}` }
    : { price: sum, note: 'цена тура' };
}

/** Подпись к сортировке и фильтру по цене на странице каталога. */
export const ROUTE_PRICE_NOTE_RU =
  'Цена маршрута — самая низкая цена его тура за человека. Маршрута без такого тура в фильтре по цене нет, в сортировке по цене он в конце.';
