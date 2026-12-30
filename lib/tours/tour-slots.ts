/**
 * Свободные даты тура — одно чтение, два выхода (слово владельца 07.11,
 * подтверждено 30.11 для #3954; доводка #4132 / страница тура 04.12):
 *
 *  - серверу (крону сверки каналов, проверке заявки) нужны числа мест;
 *  - в браузер и в публичный ответ GET /api/tours/[id]/slots числа не идут —
 *    только дата и что она доступна. Нулевые дни сюда не попадают: дата
 *    либо в списке (доступна), либо нет.
 *
 * SQL занятости тот же, что был в роуте: реальные брони, не счётчик
 * booked_slots. Кэша нет: каждое чтение идёт в базу.
 */
import { occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { pool } from '@/lib/db-pool';
import { FIRST_OFFER_DAY_SQL } from '@/lib/dates/first-offer-day';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { logText } from '@/lib/log/log-text';

export type TourSlotRow = {
  date: string;
  available_slots: number;
  booked_slots: number;
  free_slots: number;
  /** Число мест на дате назвал Ведар (метка 1543, `SLOTS_ORIGIN_PLATFORM` в lib/tours/seats-origin). В браузер не идёт. */
  vedar_seats: boolean;
};

export type PublicTourSlot = { date: string; available: true };

export type LoadTourSlotsResult =
  | { status: 'invalid_id' }
  | { status: 'not_found' }
  | { status: 'ok'; slots: TourSlotRow[] };

export const TOUR_SLOTS_DATES_SQL = `
  SELECT
    ta.date::text AS date,
    ta.available_slots,
    occ.taken AS booked_slots,
    GREATEST(0, LEAST(ta.available_slots, COALESCE(ot.max_participants, ta.available_slots)) - occ.taken) AS free_slots,
    (ta.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar_seats
  FROM tour_availability ta
  JOIN operator_tours ot ON ot.id = ta.operator_tour_id
  CROSS JOIN LATERAL (
    ${occupiedOnDaySql({ booking: 'ob', day: 'ta.date', tourId: 'ta.operator_tour_id' })}
  ) occ
  WHERE ta.operator_tour_id = $1
    AND ta.date >= ${FIRST_OFFER_DAY_SQL}
    AND ta.is_cancelled = false
    AND ta.deleted_at IS NULL
    AND ta.date <= ${KAMCHATKA_TODAY_SQL} + INTERVAL '1 year'
    AND GREATEST(0, LEAST(ta.available_slots, COALESCE(ot.max_participants, ta.available_slots)) - occ.taken) > 0
  ORDER BY ta.date ASC
  -- Было LIMIT 30 — ровно 30 ДАТ, а не 30 дней. Календарь строит по этому
  -- ответу целые месяцы: при сезоне Июн—Сен сентябрь просто не доезжал, и
  -- сетка честно рисовала «мест нет» там, где места есть. Ограничение
  -- нужно (запрос публичный), но по сезону, а не по горстке дат: год
  -- вперёд с запасом покрывает любой сезон, оставаясь конечным.
  LIMIT 400`;

/**
 * Даты с меткой «число мест назвал Ведар» (1543), которые можно выбрать в
 * календаре тура, — сразу для нескольких туров (карточки маршрута, панель дня
 * `/calendar`). Условие «можно выбрать» то же, что у `TOUR_SLOTS_DATES_SQL`
 * (календарь сбоку и GET /slots): дата впереди, не закрыта, не удалена, место
 * есть. Только даты: число мест отсюда не уходит.
 */
export const VEDAR_OPEN_DATES_SQL = `
  SELECT ta.operator_tour_id::text AS id, ta.date::text AS date
  FROM tour_availability ta
  JOIN operator_tours ot ON ot.id = ta.operator_tour_id
  CROSS JOIN LATERAL (
    ${occupiedOnDaySql({ booking: 'ob', day: 'ta.date', tourId: 'ta.operator_tour_id' })}
  ) occ
  WHERE ta.operator_tour_id = ANY($1::bigint[])
    AND ta.slots_origin = 'platform_capacity'
    AND ta.date >= ${FIRST_OFFER_DAY_SQL}
    AND ta.is_cancelled = false
    AND ta.deleted_at IS NULL
    AND ta.date <= ${KAMCHATKA_TODAY_SQL} + INTERVAL '1 year'
    AND GREATEST(0, LEAST(ta.available_slots, COALESCE(ot.max_participants, ta.available_slots)) - occ.taken) > 0
  ORDER BY ta.operator_tour_id, ta.date`;

export type VedarOpenDates =
  | { state: 'ok'; byId: Map<string, string[]> }
  | { state: 'failed' };

/**
 * Даты Ведара по турам. Каждому запрошенному id — список (может быть пуст).
 * Отказ базы — `failed` и строка в логе с SQLSTATE: «не прочиталось» не
 * выдаётся за «дат Ведара нет» (§4.0).
 */
export async function loadVedarOpenDates(tourIds: readonly (string | number)[]): Promise<VedarOpenDates> {
  const ids = [...new Set(tourIds.map((x) => String(x)).filter((x) => /^\d+$/.test(x)))];
  const byId = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return { state: 'ok', byId };
  try {
    const { rows } = await pool.query<{ id: string; date: string }>(VEDAR_OPEN_DATES_SQL, [ids]);
    for (const r of rows) byId.get(String(r.id))?.push(String(r.date));
    return { state: 'ok', byId };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[tour-slots] даты Ведара не прочитаны:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return { state: 'failed' };
  }
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Шаг чтения — в журнал роута, если чтение упало (#3990). */
export class TourSlotsReadError extends Error {
  readonly step: 'visibility' | 'dates';
  readonly cause: unknown;
  constructor(step: 'visibility' | 'dates', cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.step = step;
    this.cause = cause;
    if (cause && typeof cause === 'object' && 'code' in cause) {
      (this as { code?: unknown }).code = (cause as { code?: unknown }).code;
    }
  }
}

/** Полные строки со свободными местами. Для сервера, не для браузера. */
export async function loadTourOpenSlots(tourIdRaw: number | string): Promise<LoadTourSlotsResult> {
  const tourId = typeof tourIdRaw === 'number' ? tourIdRaw : parseInt(String(tourIdRaw), 10);
  if (!tourId) return { status: 'invalid_id' };

  let step: 'visibility' | 'dates' = 'visibility';
  try {
    const visible = await pool.query(
      `SELECT 1 FROM operator_tours ot WHERE ot.id = $1 AND ${tourOpenByLinkSql('ot')}`,
      [tourId],
    );
    if (visible.rowCount === 0) return { status: 'not_found' };

    step = 'dates';
    const { rows } = await pool.query<TourSlotRow>(TOUR_SLOTS_DATES_SQL, [tourId]);
    return {
      status: 'ok',
      slots: rows.map((r) => ({
        date: String(r.date),
        available_slots: num(r.available_slots),
        booked_slots: num(r.booked_slots),
        free_slots: num(r.free_slots),
        vedar_seats: r.vedar_seats === true,
      })),
    };
  } catch (err) {
    throw new TourSlotsReadError(step, err);
  }
}

/** Публичный вид: без вместимости, занятости и остатка мест. */
export function toPublicTourSlots(slots: readonly TourSlotRow[]): PublicTourSlot[] {
  return slots.map((s) => ({ date: s.date, available: true as const }));
}
