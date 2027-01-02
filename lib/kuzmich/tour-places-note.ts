/**
 * Обстановка у главных мест туров, названных в ответе (#5003).
 *
 * `get_tour_details` называл статус места с 08.11, а список туров, сравнение,
 * даты и план поездки — нет: агент советовал тур к закрытому месту, не зная
 * об этом, пока сам не звал `get_guardian_context`.
 *
 * Правило статуса — одно с карточкой места (lib/safety/tour-place-status).
 * Туры берутся из самого ответа по их номерам «ID53»: так строка говорит
 * ровно о тех турах, которые человек видит, — и на странице списка, и в плане.
 */
import { pool } from '@/lib/db-pool';
import { EMERGENCY_PRIMARY } from '@/lib/safety/emergency-numbers';
import {
  placeStatePhrase, tourPlaceStatus, tourPlaceStatusJoinSql, type TourPlaceRow, type TourPlaceStatus,
} from '@/lib/safety/tour-place-status';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/** Инструменты, чей ответ называет туры и получает строку об обстановке. */
export const TOUR_PLACES_NOTE_TOOLS: ReadonlySet<string> = new Set([
  'get_tours', 'compare_tours', 'get_tour_availability', 'make_trip_plan', 'edit_trip_plan',
]);

/** Номера туров ответа — в порядке упоминания, без повторов. */
export function tourIdsInAnswer(text: string): number[] {
  const ids = [...text.matchAll(/(?<![\p{L}\d])ID(\d{1,9})(?!\d)/gu)].map((m) => Number(m[1]));
  return [...new Set(ids)];
}

export const TOUR_PLACES_NOT_READ = 'Обстановку у мест этих туров прочитать не удалось — '
  + 'не говорите, что предупреждений нет; её даёт get_guardian_context с названием места.';

interface TourPlaces { id: number; status: TourPlaceStatus | null }

const needsWords = (s: TourPlaceStatus): boolean => s.closed || s.color !== 'green';

/** Чистая сборка строк: место называется один раз, со всеми его турами. */
export function renderTourPlaces(tours: readonly TourPlaces[], offStorefront: readonly number[] = []): string {
  if (tours.length === 0 && offStorefront.length === 0) return '';
  const byPlace = new Map<string, { status: TourPlaceStatus; ids: number[] }>();
  const noPlace: number[] = [];
  for (const t of tours) {
    if (!t.status) { noPlace.push(t.id); continue; }
    const seen = byPlace.get(t.status.place_id);
    if (seen) seen.ids.push(t.id);
    else byPlace.set(t.status.place_id, { status: t.status, ids: [t.id] });
  }
  const idList = (ids: readonly number[]): string => ids.map((id) => `ID${id}`).join(', ');
  const places = [...byPlace.values()];
  const green = places.filter((p) => !needsWords(p.status));
  return [
    'Обстановка на сегодня у главных мест этих туров:',
    ...places.filter((p) => needsWords(p.status)).map((p) => `- «${p.status.place}» (${idList(p.ids)}): ${placeStatePhrase(p.status)}`),
    ...(green.length > 0
      ? [`- статус для выхода ЗЕЛЁНЫЙ: ${green.map((p) => `«${p.status.place}» (${idList(p.ids)})`).join(', ')}.`]
      : []),
    ...(noPlace.length > 0 ? [`- главное место не записано, статуса нет: ${idList(noPlace)}.`] : []),
    // Каталог отдаётся из памяти, и снятый тур в нём ещё бывает: о нём — словами.
    ...(offStorefront.length > 0 ? [`- на витрине сейчас нет, статуса нет: ${idList(offStorefront)}.`] : []),
    'Статус — на сегодня, а не на дату тура, и не гарантия безопасности; состоится ли выезд, решает оператор. '
      + `Предупреждения и опасности места — get_guardian_context. Экстренный вызов — ${EMERGENCY_PRIMARY.phone}.`,
  ].join('\n');
}

/** Ответ со строками об обстановке; туров в ответе нет — ответ как есть. */
export async function withTourPlaces(text: string, now: number = Date.now()): Promise<string> {
  const ids = tourIdsInAnswer(text);
  if (ids.length === 0) return text;
  try {
    const { rows } = await pool.query<TourPlaceRow & { id: string | number }>(
      `SELECT ot.id, tp.* FROM operator_tours ot ${tourPlaceStatusJoinSql('ot')}
        WHERE ot.id = ANY($1::bigint[]) AND ${publicTourSql('ot')}`,
      [ids],
    );
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const tours = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [{ id, status: tourPlaceStatus(row, now) }] : [];
    });
    const note = renderTourPlaces(tours, ids.filter((id) => !byId.has(id)));
    return note ? `${text}\n\n${note}` : text;
  } catch (err) {
    logSwallowedFailure('kuzmich', 'обстановка у мест туров', err);
    return `${text}\n\n${TOUR_PLACES_NOT_READ}`;
  }
}
