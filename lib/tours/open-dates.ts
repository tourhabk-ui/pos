/**
 * Есть ли у тура даты, на которые можно записаться, — для Offer.availability
 * в разметке карточки (аудит vedarai.ru 01.10).
 *
 * Разметка объявляла `InStock` у каждого тура всегда: и вне сезона, и когда
 * все даты разобраны, и когда оператор дат не публиковал вовсе. Выдача
 * обещала «в наличии» тому, кто потом не находил ни одной даты.
 *
 * Отбор дат тот же, что у витрины дат в форме брони (GET /api/tours/[id]/slots):
 * год вперёд, не отменённые, не удалённые, вместимость с потолком
 * max_participants (`freeSlotsSql`), занятость — общим правилом `occupiedOnDaySql`.
 *
 * Записанные даты считаются с сегодняшнего дня, свободные — с первого
 * предлагаемого (вечером это завтра): тур, у которого осталась только
 * сегодняшняя дата, вечером «мест нет», а не «дат не записано».
 *
 * Три ответа и четвёртый — «не смогли спросить» (§4.0):
 * - есть свободная дата — `InStock`;
 * - даты есть, свободных нет — `SoldOut`;
 * - дат не записано — `null`: оператор работает по запросу или ещё не
 *   опубликовал даты, и утверждать в разметке нечего;
 * - запрос упал — `null` и строка в логе.
 */
import { pool } from '@/lib/db-pool';
import { FIRST_OFFER_DAY_SQL } from '@/lib/dates/first-offer-day';
import { KAMCHATKA_TODAY_SQL } from '@/lib/dates/kamchatka-today-sql';
import { occupiedOnDaySql, freeSlotsSql } from '@/lib/bookings/occupancy';

export type OfferAvailability = 'https://schema.org/InStock' | 'https://schema.org/SoldOut';

export interface DatesCount {
  recorded: number;
  open: number;
  /**
   * Первая и последняя записанная дата календаря в том же окне (#3487): у тура
   * без записанного сезона карточка называет их вместо молчания. Нет дат —
   * null.
   */
  first?: string | null;
  last?: string | null;
}

/**
 * Отбор записанных дат календаря — один на счёт карточки и на MCP
 * (`get_tour_details`): год вперёд, не отменённые, не удалённые.
 */
export function calendarDatesWhereSql(ta: string, tourIdExpr: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(ta)) throw new Error(`calendarDatesWhereSql: недопустимый алиас «${ta}»`);
  // Id тура — только параметр запроса ($n) или колонка alias.column: строка
  // встаёт в текст SQL, и значение снаружи сюда попасть не должно.
  if (!/^(\$[1-9][0-9]*|[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)$/.test(tourIdExpr)) {
    throw new Error(`calendarDatesWhereSql: недопустимое выражение id тура «${tourIdExpr}»`);
  }
  return `${ta}.operator_tour_id = ${tourIdExpr}
         AND ${ta}.date >= ${KAMCHATKA_TODAY_SQL}
         AND ${ta}.is_cancelled = false
         AND ${ta}.deleted_at IS NULL
         AND ${ta}.date <= ${KAMCHATKA_TODAY_SQL} + INTERVAL '1 year'`;
}

/** День из ответа базы (`::text`); прочее — null. */
function dayOrNull(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/** Ответ разметки по счёту дат. */
export function availabilityFromDates(c: DatesCount | null): OfferAvailability | null {
  if (c === null || c.recorded === 0) return null;
  return c.open > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut';
}

/**
 * Offer.availability тура (новые проблемы seomator 20.11: у туров без
 * календаря поля не было вовсе). Календарь записан — по свободным местам
 * (availabilityFromDates). Календаря нет, а окно выездов по сезону открыто
 * (lib/tours/request-window, `season`) — InStock: заявка принимается на любой
 * день окна, дату подтверждает оператор. Сезона нет, он прошёл или счёт дат
 * не прочитался — поля нет: «не знаем» не равно «в наличии».
 */
export function offerAvailability(
  c: DatesCount | null,
  window: { kind: 'season' } | { kind: 'unbounded' },
): OfferAvailability | null {
  if (c === null) return null;
  const byDates = availabilityFromDates(c);
  if (byDates) return byDates;
  return window.kind === 'season' ? 'https://schema.org/InStock' : null;
}

export async function countTourDates(tourId: number): Promise<DatesCount | null> {
  try {
    const { rows } = await pool.query<{ recorded: string; open: string; first_date?: string | null; last_date?: string | null }>(
      `SELECT
         COUNT(*)::text AS recorded,
         MIN(ta.date)::text AS first_date,
         MAX(ta.date)::text AS last_date,
         COUNT(*) FILTER (
           WHERE ta.date >= ${FIRST_OFFER_DAY_SQL}
             AND ${freeSlotsSql('ta', 'ot', 'occ.taken')} > 0
         )::text AS open
       FROM tour_availability ta
       JOIN operator_tours ot ON ot.id = ta.operator_tour_id
       CROSS JOIN LATERAL (
         ${occupiedOnDaySql({ booking: 'ob', day: 'ta.date', tourId: 'ta.operator_tour_id' })}
       ) occ
       WHERE ${calendarDatesWhereSql('ta', '$1')}`,
      [tourId],
    );
    const r = rows[0];
    return {
      recorded: Number(r?.recorded ?? 0), open: Number(r?.open ?? 0),
      first: dayOrNull(r?.first_date), last: dayOrNull(r?.last_date),
    };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[open-dates] даты тура не сосчитаны', { tourId, sqlstate: e?.code, message: e?.message });
    return null;
  }
}
