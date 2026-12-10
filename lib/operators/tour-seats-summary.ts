/**
 * Места по турам оператора в одной строке на тур (план броней, пункт 0.8).
 *
 * Читают два места: сводка туров помощника кабинета (`op_tours_summary`,
 * lib/agents/agencies/operator-agency) и инструмент помощника `my_tours`
 * (lib/agents/sdk/operator-tools). До этого оба считали места сами и
 * одинаково неверно:
 *
 *  - брони и даты присоединялись к туру одним запросом, и строки множились:
 *    сумма мест умножалась на число броней, число броней — на число дат;
 *  - в сумму шли отменённые и снятые даты, а «ближайшая дата» могла быть
 *    отменённой;
 *  - складывалось ВСЕГО мест по всем датам и называлось «мест» или
 *    «свободные места», хотя брони из него не вычитались;
 *  - число, которое на дате поставил Ведар по вместимости тура (метка 1543,
 *    `slots_origin = 'platform_capacity'`), шло без пометки.
 *
 * Теперь на тур: число действующих броней — отдельным подзапросом; открытые
 * даты впереди (по Камчатке, не отменённые, не снятые) — каждая один раз, со
 * свободными местами по общему правилу (`freeSlotsSql` поверх
 * `occupiedOnDaySql`, lib/bookings/occupancy). Свободные места по датам не
 * складываются: у многодневного тура одно место занято на всех днях выезда, и
 * сумма по дням была бы выдумкой. Названы ближайшая открытая дата с её местами,
 * число открытых дат и число дат со свободными местами.
 */

import { freeSlotsSql, occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { SLOTS_ORIGIN_PLATFORM, vedarSeatsChatTag } from '@/lib/tours/seats-origin';

/** Сегодня по Камчатке: `CURRENT_DATE` берёт пояс сессии базы. */
const KAMCHATKA_TODAY_SQL = `(NOW() AT TIME ZONE 'Asia/Kamchatka')::date`;

/**
 * Подзапросы мест к туру под алиасом `tour`. Ставится после `FROM operator_tours <tour>`;
 * колонки — `TOUR_SEATS_COLUMNS_SQL`. Брони и даты считаются каждая в своём
 * подзапросе, поэтому строк тура остаётся одна и GROUP BY не нужен.
 */
export function tourSeatsJoinsSql(tour: string): string {
  const free = freeSlotsSql('ts_a', tour, 'ts_o.taken');
  return `
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS n
      FROM operator_bookings ts_b
     WHERE ts_b.operator_tour_id = ${tour}.id
       AND ts_b.booking_status NOT IN ('cancelled', 'rejected')
       AND ts_b.deleted_at IS NULL
  ) ts_bk ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS open_dates,
           COUNT(*) FILTER (WHERE ts_d.free > 0)::int AS free_dates,
           COUNT(*) FILTER (WHERE ts_d.vedar)::int AS vedar_dates,
           (array_agg(ts_d.date ORDER BY ts_d.date))[1]::text AS next_date,
           (array_agg(ts_d.free ORDER BY ts_d.date))[1] AS next_free,
           (array_agg(ts_d.slots ORDER BY ts_d.date))[1] AS next_slots,
           (array_agg(ts_d.vedar ORDER BY ts_d.date))[1] AS next_vedar
      FROM (
        SELECT ts_a.date,
               MAX(${free})::int AS free,
               MAX(ts_a.available_slots)::int AS slots,
               bool_or(ts_a.slots_origin IS NOT DISTINCT FROM '${SLOTS_ORIGIN_PLATFORM}') AS vedar
          FROM tour_availability ts_a
          CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ts_ob', day: 'ts_a.date', tourId: 'ts_a.operator_tour_id' })}) ts_o
         WHERE ts_a.operator_tour_id = ${tour}.id
           AND ts_a.date >= ${KAMCHATKA_TODAY_SQL}
           AND COALESCE(ts_a.is_cancelled, false) = false
           AND ts_a.deleted_at IS NULL
         GROUP BY ts_a.date
      ) ts_d
  ) ts_ah ON TRUE`;
}

/** Колонки к `tourSeatsJoinsSql`. */
export const TOUR_SEATS_COLUMNS_SQL = `
  COALESCE(ts_bk.n, 0) AS bookings_count,
  COALESCE(ts_ah.open_dates, 0) AS open_dates,
  COALESCE(ts_ah.free_dates, 0) AS free_dates,
  COALESCE(ts_ah.vedar_dates, 0) AS vedar_dates,
  ts_ah.next_date, ts_ah.next_free, ts_ah.next_slots, ts_ah.next_vedar`;

/** Сырые колонки так, как их отдаёт драйвер. */
export interface TourSeatsRow {
  bookings_count?: number | string | null;
  open_dates?: number | string | null;
  free_dates?: number | string | null;
  vedar_dates?: number | string | null;
  next_date?: string | null;
  next_free?: number | string | null;
  next_slots?: number | string | null;
  next_vedar?: boolean | null;
}

/** Ближайшая открытая дата тура. */
export interface NextOpenDate {
  date: string;
  /** Свободно сейчас: всего мест за вычетом броней и занятых мест, не больше группы тура. */
  free: number;
  /** Всего мест на дате; null — число не прочиталось. */
  slots: number | null;
  /** Всего мест на дате поставил Ведар по вместимости тура, а не оператор. */
  vedar: boolean;
}

export interface TourSeats {
  /** Действующие брони тура: не отменённые, не отклонённые, не снятые. */
  bookings: number;
  /** Открытых дат впереди. */
  openDates: number;
  /** Из них дат со свободными местами. */
  freeDates: number;
  /** Из них дат, где всего мест поставил Ведар. */
  vedarDates: number;
  /** Ближайшая открытая дата; null — открытых дат впереди нет. */
  next: NextOpenDate | null;
}

const count = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

const numberOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function parseTourSeats(row: TourSeatsRow): TourSeats {
  const date = typeof row.next_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(row.next_date) ? row.next_date.slice(0, 10) : null;
  return {
    bookings: count(row.bookings_count),
    openDates: count(row.open_dates),
    freeDates: count(row.free_dates),
    vedarDates: count(row.vedar_dates),
    next: date
      ? { date, free: count(row.next_free), slots: numberOrNull(row.next_slots), vedar: row.next_vedar === true }
      : null,
  };
}

const ddmm = (d: string): string => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/**
 * Места тура одной строкой для оператора. Пометка Ведара стоит у общего числа
 * мест, а не у свободных (`vedarSeatsChatTag`), как в остальных чатах оператора.
 * Возвращает и то, показана ли пометка: объяснение под списком ставит
 * вызывающий, один раз.
 */
export function tourSeatsLine(s: TourSeats): { text: string; vedarShown: boolean } {
  if (!s.next) return { text: 'открытых дат впереди нет', vedarShown: false };
  const seats = s.next.free > 0 ? `свободно ${s.next.free}` : 'мест нет';
  const tag = s.next.vedar ? `, ${vedarSeatsChatTag(s.next.slots)}` : '';
  const dates = s.openDates === 1
    ? 'других открытых дат нет'
    : `открыто дат: ${s.openDates}, со свободными местами: ${s.freeDates}`;
  return { text: `ближайшая дата ${ddmm(s.next.date)} (${seats}${tag}); ${dates}`, vedarShown: s.next.vedar };
}
