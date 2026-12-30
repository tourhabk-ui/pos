import { occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { ApiResponse } from '@/types';
import { TourCheckRow, AvailabilityDateRow } from '@/lib/types/db-rows';
import { dateInWindow, outOfSeasonText, requestWindow, windowLabel } from '@/lib/tours/request-window';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { groupSizeOf } from '@/lib/tours/card-facts';
import { tourSeasonWords } from '@/lib/tours/season-words';
import { VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';

export const dynamic = 'force-dynamic';

interface AvailabilityDate {
  date: string;
  available: boolean;
  /**
   * null — дату открыл Ведар, а не оператор (метка 1543): на такой дате
   * `max_participants - занято` совпадает с числом мест, которое назвал
   * Ведар, поэтому числа нет, а есть `seatsNote` (lib/tours/seats-origin).
   */
  spotsLeft: number | null;
  /** Слова вместо числа мест на дате с меткой; иначе поля нет. */
  seatsNote?: string;
  price: number;
  reason?: string;
}

/**
 * GET /api/tours/[id]/availability
 * Проверка доступности дат для тура
 * Public by design: availability check for tour selection.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    if (!startDate || !endDate) {
      return NextResponse.json({
        success: false,
        error: 'Start and end dates are required'
      } as ApiResponse<null>, { status: 400 });
    }

    // Проверяем существование тура.
    // min_participants: колонки min_group_size в operator_tours НЕТ (алиас с
    // таким именем живёт только во VIEW миграции 056) — запрос падал 42703 на
    // КАЖДОМ вызове, роут не отработал ни разу. Шлюз витрины — общий
    // (lib/tours/public-visibility): снятый с витрины тур не должен отдавать
    // календарь доступности (миграции 807/808/837).
    const tourQuery = `
      SELECT id, title AS name, max_participants AS max_group_size,
             min_participants AS min_group_size, base_price AS price, is_active,
             season_start::text AS season_start, season_end::text AS season_end,
             duration_type, duration_hours, multi_day_count
      FROM operator_tours
      WHERE id = $1 AND ${tourOpenByLinkSql('')}
    `;
    const tourResult = await query<TourCheckRow>(tourQuery, [id]);

    if (tourResult.rows.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'Tour not found'
      } as ApiResponse<null>, { status: 404 });
    }

    // Отдельной проверки is_active больше нет: она входит в шлюз витрины, и
    // выключенный тур отвечает так же, как снятый и удалённый — «не найден».
    // Два разных ответа на одно состояние («тура для туриста нет») учили
    // различать то, что различать не нужно.
    const tour = tourResult.rows[0];
    const maxGroupSize = groupSizeOf(tour.max_group_size);

    // Дата без строки календаря — только по сезону (#3487), тем же правилом,
    // что заявка MCP и бронь (lib/tours/request-window). До 17.11 роут сезона
    // не знал вовсе: у тура с сезоном 2027 года ноябрь 2026 стоял свободным.
    // Строка календаря сильнее сезона: дату, открытую оператором, правило не
    // трогает; закрытую — не открывает.
    const window = requestWindow({
      season_start: tour.season_start ?? null,
      season_end: tour.season_end ?? null,
      duration_type: tour.duration_type ?? null,
      multi_day_count: tour.multi_day_count == null ? null : Number(tour.multi_day_count),
      duration_hours: tour.duration_hours == null ? null : Number(tour.duration_hours),
    }, kamchatkaToday());
    const calendar = await query<{ d: string; closed: boolean; vedar: boolean | null }>(
      `SELECT ta.date::text AS d, ta.is_cancelled AS closed,
              (ta.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar
         FROM tour_availability ta
        WHERE ta.operator_tour_id = $1
          AND ta.deleted_at IS NULL
          AND ta.date BETWEEN $2::date AND $3::date`,
      [id, startDate, endDate],
    );
    const calendarDay = new Map(calendar.rows.map((r) => [r.d, r.closed === true]));
    const vedarDay = new Set(calendar.rows.filter((r) => r.vedar === true).map((r) => r.d));

    // Генерируем даты в диапазоне
    const availabilityQuery = `
      WITH RECURSIVE date_series AS (
        SELECT $1::date AS date
        UNION ALL
        SELECT date + 1
        FROM date_series
        WHERE date < $2::date
      )
      -- Занятость считается ПО ДНЮ интервалом, а не группировкой по дате
      -- начала. Прежняя редакция собирала CTE booking_counts с GROUP BY
      -- DATE(booking_date) и подшивала его LEFT JOIN'ом — то есть пятидневная
      -- бронь давала вклад ровно в день выезда, а дни 2..5 оставались
      -- пустыми. Заодно у неё было ДВА отличия от гейта:
      --
      --   1. booking_status IN (confirmed,new) — предикат вида, при
      --      котором pending_payment (оплата уже начата) НЕ занимает место;
      --   2. DATE(booking_date) BETWEEN 1 AND 2 — бронь, начавшаяся ДО
      --      окна и накрывающая его серединой, не попадала в счёт вовсе.
      --      С интервальным предикатом этот фильтр не просто лишний, он
      --      был бы неверен: такую бронь надо считать.
      SELECT
        ds.date::text,
        occ.taken as booked,
        $4::integer as max_capacity,
        ($4::integer - occ.taken) as spots_left,
        CASE
          WHEN ds.date < ${KAMCHATKA_TODAY_SQL} THEN 'past'
          WHEN occ.taken >= $4::integer THEN 'full'
          ELSE 'available'
        END as status
      FROM date_series ds
      CROSS JOIN LATERAL (
        ${occupiedOnDaySql({ booking: 'b', day: 'ds.date', tourId: '$3' })}
      ) occ
      ORDER BY ds.date
    `;

    const availResult = await query<AvailabilityDateRow>(availabilityQuery, [
      startDate,
      endDate,
      id,
      maxGroupSize
    ]);

    const availability: AvailabilityDate[] = availResult.rows.map(row => {
      const closed = calendarDay.get(row.date) === true;
      const outOfSeason = !calendarDay.has(row.date) && !dateInWindow(window, row.date);
      const available = row.status === 'available' && !closed && !outOfSeason;
      const spotsLeft = parseInt(row.spots_left);

      let reason: string | undefined;
      if (row.status === 'past') {
        reason = 'Дата в прошлом';
      } else if (closed) {
        reason = 'Дата закрыта в календаре тура';
      } else if (outOfSeason && window.kind === 'season') {
        reason = outOfSeasonText(window, row.date);
      } else if (row.status === 'full') {
        reason = 'Все места заняты';
      }

      const vedar = available && vedarDay.has(row.date);
      return {
        date: row.date,
        available,
        spotsLeft: vedar ? null : available ? spotsLeft : 0,
        ...(vedar ? { seatsNote: VEDAR_SEATS_TAG } : {}),
        price: parseFloat(tour.price),
        reason
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        tourId: id,
        tourName: tour.name,
        availability,
        maxGroupSize,
        minGroupSize: groupSizeOf(tour.min_group_size),
        // Сезон словами — той же строкой, что карточка и MCP.
        season: window.kind === 'season' ? windowLabel(window) : tourSeasonWords(tour),
      }
    } as ApiResponse<unknown>);

  } catch (error) {
    return NextResponse.json({
      success: false,
      error: 'Failed to check availability',
      message: error instanceof Error ? error.message : 'Unknown error'
    } as ApiResponse<null>, { status: 500 });
  }
}



