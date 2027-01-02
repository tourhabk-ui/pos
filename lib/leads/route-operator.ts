/**
 * Чья заявка с карточки маршрута: компания, чьи туры показаны на этой карточке,
 * если она одна. Две и больше — заявка остаётся без адресата, и продавца за
 * человека никто не выбирает (§0).
 *
 * Туры берутся тем же набором, что блок «Туры по маршруту»
 * (`routeCardToursSql`): витрина, оба номера маршрута, обе записанные связи.
 * До 01.01.2027 здесь стоял свой запрос `operator_tours.route_id = <номер из
 * формы>`. Форма шлёт номер карточки, а тур привязан к номеру строки: у
 * маршрутов, где номера разошлись, компания не находилась никогда, а туры к
 * месту на пути не учитывались вовсе. Зато находился тур, снятый с витрины.
 *
 * Сторож — настоящая база: tests/integration/catalog-place-type.pg.test.ts.
 */
import { pool } from '@/lib/db-pool';
import { routeCardToursSql } from '@/lib/routes/route-tour-price-sql';

/** LIMIT 2: нужно знать только «одна или нет». */
export const ROUTE_OPERATORS_SQL = `
  SELECT DISTINCT ot.operator_id::text AS operator_id
    FROM ${routeCardToursSql('$1::uuid')} r
    JOIN operator_tours ot ON ot.id::text = r.tour_id
   WHERE ot.operator_id IS NOT NULL
   LIMIT 2`;

/** Единственная компания маршрута; нет ни одной или их несколько — `null`. Отказ базы — исключением. */
export async function soleRouteOperator(routeId: string): Promise<string | null> {
  const { rows } = await pool.query<{ operator_id: string }>(ROUTE_OPERATORS_SQL, [routeId]);
  return rows.length === 1 ? rows[0]!.operator_id : null;
}
