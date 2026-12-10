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
 * Теперь на тур: брони, которые ждут тура (`ACTIVE_BOOKING_STATUSES`, конец
 * поездки не раньше сегодняшнего дня), — отдельным подзапросом; открытые даты
 * впереди (по Камчатке, не отменённые, не снятые) — каждая один раз, со
 * свободными местами по общему правилу (`freeSlotsSql` поверх
 * `occupiedOnDaySql`, lib/bookings/occupancy). Свободные места по датам не
 * складываются: у многодневного тура одно место занято на всех днях выезда, и
 * сумма по дням была бы выдумкой. Названы ближайшая открытая дата с её местами,
 * число открытых дат и число дат со свободными местами.
 *
 * Тур «в любой день сезона» (`schedule_kind = 'any_day'`, lib/tours/schedule-kind)
 * календаря не ведёт: его строки — исключения (закрыть день, ограничить места).
 * Ему строка говорит окно выезда по сезону тем же правилом, что у витрин
 * (`requestWindow`), число закрытых дней и строки с записанным числом мест;
 * «открытых дат нет» такому туру не говорится. Окна сезона нет (сезон не
 * записан, кончился, короче тура или поездка до его конца уже не успевает) —
 * сказано почему и что на деле видит турист: «Любая дата — места подтвердит
 * оператор» и заявку на любой незакрытый день (`acceptsAnyDate`, второй круг
 * проверки: прежняя строка «туристы этого не видят» противоречила витрине).
 */

import { freeSlotsSql, occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { ACTIVE_BOOKING_STATUSES } from '@/lib/bookings/integrity-census';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { ANY_DATE_LINE, requestWindow } from '@/lib/tours/request-window';
import { scheduleKindOf, type ScheduleKind } from '@/lib/tours/schedule-kind';
import { SLOTS_ORIGIN_PLATFORM, vedarSeatsChatTag } from '@/lib/tours/seats-origin';

/** Сегодня по Камчатке: `CURRENT_DATE` берёт пояс сессии базы. */
const KAMCHATKA_TODAY_SQL = `(NOW() AT TIME ZONE 'Asia/Kamchatka')::date`;

const ALIAS = /^[a-z_][a-z0-9_]*$/;

function checkAlias(tour: string): void {
  if (!ALIAS.test(tour)) throw new Error(`tour-seats-summary: недопустимый алиас «${tour}»`);
}

/**
 * Подзапросы мест к туру под алиасом `tour`. Ставится после `FROM operator_tours <tour>`;
 * колонки — `tourSeatsColumnsSql(tour)`. Брони и даты считаются каждая в своём
 * подзапросе, поэтому строк тура остаётся одна и GROUP BY не нужен.
 */
export function tourSeatsJoinsSql(tour: string): string {
  checkAlias(tour);
  const free = freeSlotsSql('ts_a', tour, 'ts_o.taken');
  const active = ACTIVE_BOOKING_STATUSES.map((s) => `'${s}'`).join(', ');
  return `
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS n
      FROM operator_bookings ts_b
     WHERE ts_b.operator_tour_id = ${tour}.id
       AND ts_b.booking_status IN (${active})
       AND ts_b.deleted_at IS NULL
       AND COALESCE(ts_b.end_date, ts_b.booking_date) >= ${KAMCHATKA_TODAY_SQL}
  ) ts_bk ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS open_dates,
           COUNT(*) FILTER (WHERE ts_d.free > 0)::int AS free_dates,
           COUNT(*) FILTER (WHERE ts_d.vedar)::int AS vedar_dates,
           (array_agg(ts_d.date ORDER BY ts_d.date))[1]::text AS next_date,
           (array_agg(ts_d.free ORDER BY ts_d.date))[1] AS next_free,
           (array_agg(ts_d.slots ORDER BY ts_d.date))[1] AS next_slots,
           (array_agg(ts_d.vedar ORDER BY ts_d.date))[1] AS next_vedar,
           (SELECT COUNT(DISTINCT ts_c.date)::int
              FROM tour_availability ts_c
             WHERE ts_c.operator_tour_id = ${tour}.id
               AND ts_c.date >= ${KAMCHATKA_TODAY_SQL}
               AND ts_c.is_cancelled = TRUE
               AND ts_c.deleted_at IS NULL) AS closed_dates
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

/**
 * Колонки к `tourSeatsJoinsSql`. Поля тура для окна сезона — с приставкой
 * `ts_`, чтобы не столкнуться с колонками, которые вызывающий выбирает сам.
 */
export function tourSeatsColumnsSql(tour: string): string {
  checkAlias(tour);
  return `
  COALESCE(ts_bk.n, 0) AS upcoming_bookings,
  COALESCE(ts_ah.open_dates, 0) AS open_dates,
  COALESCE(ts_ah.free_dates, 0) AS free_dates,
  COALESCE(ts_ah.vedar_dates, 0) AS vedar_dates,
  COALESCE(ts_ah.closed_dates, 0) AS closed_dates,
  ts_ah.next_date, ts_ah.next_free, ts_ah.next_slots, ts_ah.next_vedar,
  ${tour}.schedule_kind AS ts_schedule_kind,
  ${tour}.season_start::text AS ts_season_start,
  ${tour}.season_end::text AS ts_season_end,
  ${tour}.duration_type AS ts_duration_type,
  ${tour}.multi_day_count AS ts_multi_day_count,
  ${tour}.duration_hours AS ts_duration_hours,
  ${KAMCHATKA_TODAY_SQL}::text AS ts_today`;
}

/** Сырые колонки так, как их отдаёт драйвер. */
export interface TourSeatsRow {
  upcoming_bookings?: number | string | null;
  open_dates?: number | string | null;
  free_dates?: number | string | null;
  vedar_dates?: number | string | null;
  closed_dates?: number | string | null;
  next_date?: string | null;
  next_free?: number | string | null;
  next_slots?: number | string | null;
  next_vedar?: boolean | null;
  ts_schedule_kind?: string | null;
  ts_season_start?: string | null;
  ts_season_end?: string | null;
  ts_duration_type?: string | null;
  ts_multi_day_count?: number | string | null;
  ts_duration_hours?: number | string | null;
  ts_today?: string | null;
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

/**
 * Тур «в любой день сезона» глазами туриста. Окно сезона есть — витрина пишет
 * «в любой день сезона» и принимает даты окна. Окна нет — витрина пишет
 * «Любая дата — места подтвердит оператор» (`acceptsAnyDate`) и принимает
 * заявку на любой незакрытый день, вне сезона тоже. «Сезон кончился» и «до
 * конца сезона поездка уже не успевает» различаются по концу сезона, как у
 * витрины (`pastSeasonNote`).
 */
export type AnyDayState =
  | { kind: 'window'; from: string; to: string }
  | { kind: 'season_not_recorded' }
  | { kind: 'season_over'; seasonEnd: string }
  | { kind: 'trip_no_longer_fits'; seasonEnd: string }
  | { kind: 'season_shorter_than_tour' };

export interface TourSeats {
  /** Брони, которые ждут тура: новые, подтверждённые, ждут оплаты; поездка не кончилась. */
  upcomingBookings: number;
  /** Как тур выезжает: по своим датам, в любой день сезона, не указано (null). */
  scheduleKind: ScheduleKind | null;
  /** Что видит турист у тура «в любой день сезона»; null — тур не такой. */
  anyDay: AnyDayState | null;
  /** Открытых дат впереди; у тура «в любой день сезона» — строк-исключений с местами. */
  openDates: number;
  /** Из них дат со свободными местами. */
  freeDates: number;
  /** Из них дат, где всего мест поставил Ведар. */
  vedarDates: number;
  /** Закрытых дат впереди (закрыл оператор или Ведар). */
  closedDates: number;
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

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const isoDay = (v: unknown): string | null => (typeof v === 'string' && ISO_DAY.test(v) ? v.slice(0, 10) : null);

function anyDayState(row: TourSeatsRow): AnyDayState {
  const today = isoDay(row.ts_today) ?? kamchatkaToday();
  const seasonEnd = isoDay(row.ts_season_end);
  const w = requestWindow({
    season_start: isoDay(row.ts_season_start),
    season_end: seasonEnd,
    duration_type: row.ts_duration_type ?? null,
    multi_day_count: numberOrNull(row.ts_multi_day_count),
    duration_hours: numberOrNull(row.ts_duration_hours),
  }, today);
  if (w.kind === 'season') return { kind: 'window', from: w.from, to: w.to };
  if (w.why === 'not_recorded' || !seasonEnd) return { kind: 'season_not_recorded' };
  if (w.why === 'too_short') return { kind: 'season_shorter_than_tour' };
  return seasonEnd < today ? { kind: 'season_over', seasonEnd } : { kind: 'trip_no_longer_fits', seasonEnd };
}

export function parseTourSeats(row: TourSeatsRow): TourSeats {
  const date = isoDay(row.next_date);
  const scheduleKind = scheduleKindOf(row.ts_schedule_kind);
  return {
    upcomingBookings: count(row.upcoming_bookings),
    scheduleKind,
    anyDay: scheduleKind === 'any_day' ? anyDayState(row) : null,
    openDates: count(row.open_dates),
    freeDates: count(row.free_dates),
    vedarDates: count(row.vedar_dates),
    closedDates: count(row.closed_dates),
    next: date
      ? { date, free: count(row.next_free), slots: numberOrNull(row.next_slots), vedar: row.next_vedar === true }
      : null,
  };
}

const ddmm = (d: string): string => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const ddmmyyyy = (d: string): string => `${ddmm(d)}.${d.slice(0, 4)}`;

/** Места на дате для строки: свободные, у даты Ведара — общее число с пометкой. */
function seatsOn(next: NextOpenDate): string {
  const seats = next.free > 0 ? `свободно ${next.free}` : 'мест нет';
  return next.vedar ? `${seats}, ${vedarSeatsChatTag(next.slots)}` : seats;
}

/** Что видят туристы у тура «в любой день сезона» без окна сезона. */
const ANY_DATE_SEEN = `туристы видят «${ANY_DATE_LINE}» и оставляют заявку на любой незакрытый день`;

function anyDayHead(a: AnyDayState): string {
  switch (a.kind) {
    case 'window': return `в любой день сезона, выезд с ${ddmmyyyy(a.from)} по ${ddmmyyyy(a.to)}`;
    case 'season_not_recorded':
      return `в любой день сезона, но сезон не записан — ${ANY_DATE_SEEN}; чтобы заявки шли только в сезон, начало и конец сезона ставятся в карточке тура`;
    case 'season_over':
      return `в любой день сезона, но записанный сезон кончился ${ddmmyyyy(a.seasonEnd)} — ${ANY_DATE_SEEN}; новый сезон ставится в карточке тура`;
    case 'trip_no_longer_fits':
      return `в любой день сезона, но до конца сезона (${ddmmyyyy(a.seasonEnd)}) поездка уже не успевает — ${ANY_DATE_SEEN}; новый сезон ставится в карточке тура`;
    case 'season_shorter_than_tour':
      return `в любой день сезона, но сезон короче самого тура — ${ANY_DATE_SEEN}; сезон и длительность правятся в карточке тура`;
  }
}

/** Строка тура «в любой день сезона»: что видит турист, закрытые дни и строки-исключения. */
function anyDayText(s: TourSeats, a: AnyDayState): string {
  const parts: string[] = [anyDayHead(a)];
  if (s.closedDates > 0) parts.push(`закрыто дней впереди: ${s.closedDates}`);
  if (s.next) {
    parts.push(`дней с записанным числом мест: ${s.openDates}, ближайший ${ddmm(s.next.date)} (${seatsOn(s.next)})`);
  }
  return parts.join('; ');
}

/**
 * Места тура одной строкой для оператора. Пометка Ведара стоит у общего числа
 * мест, а не у свободных (`vedarSeatsChatTag`), как в остальных чатах оператора.
 * Возвращает и то, показана ли пометка: объяснение под списком ставит
 * вызывающий, один раз.
 */
export function tourSeatsLine(s: TourSeats): { text: string; vedarShown: boolean } {
  const vedarShown = s.next?.vedar === true;
  if (s.anyDay) return { text: anyDayText(s, s.anyDay), vedarShown };
  if (!s.next) return { text: 'открытых дат впереди нет', vedarShown: false };
  const dates = s.openDates === 1
    ? 'других открытых дат нет'
    : `открыто дат: ${s.openDates}, со свободными местами: ${s.freeDates}`;
  return { text: `ближайшая дата ${ddmm(s.next.date)} (${seatsOn(s.next)}); ${dates}`, vedarShown };
}
