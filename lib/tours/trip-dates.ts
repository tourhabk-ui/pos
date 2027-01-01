/**
 * Туры витрины, которые помещаются в дни поездки, — чтение для каталога.
 * Правило — lib/tours/trip-window; «свободна» — то же условие, что у ближайшей
 * свободной даты (lib/tours/nearest-free-date): места по общей занятости.
 * Один запрос на всю витрину. Отказ базы — `failed` и SQLSTATE в лог, а не
 * «на ваши даты ничего нет» (§4.0). Только сервер.
 */
import { pool } from '@/lib/db-pool';
import { freeSlotsSql, occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { firstOfferDay } from '@/lib/dates/first-offer-day';
import { logText } from '@/lib/log/log-text';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { tourForTrip, type TripTour, type TripWindow } from '@/lib/tours/trip-window';

/** id тура → дата выезда из календаря или null («дату подтвердит оператор»). */
export type TripTours = { state: 'ok'; tours: Record<string, string | null> } | { state: 'failed' };

/** `$1`, `$2` — первый и последний день поездки. */
export const TRIP_TOURS_SQL = `
  SELECT ot.id::text AS id, ot.duration_type, ot.multi_day_count, ot.duration_hours,
         ot.season_start::text AS season_start, ot.season_end::text AS season_end,
         ${keepsScheduleSql('ot.id')} AS keeps_schedule,
         COALESCE(cal.free, '{}') AS free, COALESCE(cal.closed, '{}') AS closed, COALESCE(cal.full_days, '{}') AS "full"
    FROM operator_tours ot
    LEFT JOIN LATERAL (
      SELECT array_agg(d.day ORDER BY d.day) FILTER (WHERE NOT d.closed AND d.free > 0) AS free,
             array_agg(d.day) FILTER (WHERE d.closed) AS closed,
             array_agg(d.day) FILTER (WHERE NOT d.closed AND d.free <= 0) AS full_days
        FROM (
          SELECT ta_tr.date::text AS day, COALESCE(ta_tr.is_cancelled, false) AS closed,
                 ${freeSlotsSql('ta_tr', 'ot', 'occ_tr.taken')} AS free
            FROM tour_availability ta_tr
            CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_tr', day: 'ta_tr.date', tourId: 'ta_tr.operator_tour_id' })}) occ_tr
           WHERE ta_tr.operator_tour_id = ot.id
             AND ta_tr.deleted_at IS NULL
             AND ta_tr.date BETWEEN $1::date AND $2::date
        ) d
    ) cal ON TRUE
   WHERE ${publicTourSql('ot')}`;

export async function loadToursForTrip(trip: TripWindow): Promise<TripTours> {
  try {
    const { rows } = await pool.query<TripTour & { id: string }>(TRIP_TOURS_SQL, [trip.from, trip.to]);
    const firstDay = firstOfferDay();
    const tours: Record<string, string | null> = {};
    for (const r of rows) {
      const fit = tourForTrip(r, trip, firstDay);
      if (fit) tours[String(r.id)] = fit.date;
    }
    return { state: 'ok', tours };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    console.error(
      '[trip-dates] туры на дни поездки не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return { state: 'failed' };
  }
}
