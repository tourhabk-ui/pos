/**
 * lib/safety/quake-onshore.ts — эпицентр на суше и угроза цунами: когда
 * землетрясение красит места только три часа (слово владельца 01.12
 * «землетресение согласен 3 часа», продолжение #3904).
 *
 * ── Повод ──────────────────────────────────────────────────────────────────
 *
 * 28.11 ML 6.2 на глубине 189 км, эпицентр на суше у горы Бакенинг: КФ ЕГС —
 * до 3 баллов в городе, угрозы цунами нет. Слово владельца в #3904: «Этот
 * толчок был не в океане, цунами не угрожало, поэтому долгое окрашивание
 * после события не нужно». Окно по магнитуде (3 / 6 / 12 ч, #3908) держит
 * сильный толчок до 12 часов, где бы он ни был. Теперь толчок с эпицентром на
 * суше, пока в ленте нет действующей тревоги цунами, красит места три часа
 * при любой магнитуде (QUAKE_ONSHORE_WINDOW_HOURS в shaking.ts). В океане
 * или при тревоге цунами — прежняя лестница.
 *
 * ── Как решается «на суше» ─────────────────────────────────────────────────
 *
 * Той же сеткой, что «далеко от моря» у морских тревог (lib/safety/
 * marine-inland.ts): контур берега Natural Earth, клетка 0,2°. Эпицентр на
 * суше, только если ВСЯ его клетка на суше: центр на суше и до берега не
 * меньше полудиагонали клетки (около 13 км). Толчок у самого берега, в море,
 * вне рамки контура, без координаты — «не знаем», и окно остаётся прежним:
 * ошибка только в сторону осторожности (§4.0).
 *
 * ── Как решается «без угрозы цунами» ───────────────────────────────────────
 *
 * В ленте нет ни одной записи `tsunami_warning`, срок которой не вышел, — на
 * момент проверки, а не на момент толчка. Запись без срока считается
 * действующей. Тревога, пришедшая позже толчка, возвращает ему лестницу —
 * в сторону осторожности. Отбой разбор сообщений (seismic-parser) пишет
 * отдельной записью `info`, и саму тревогу он не гасит: до конца её срока
 * (12 ч) толчки держат прежнюю лестницу — тоже в сторону осторожности.
 */
import { cellInListSql, cellsFarFromCoast, inlandCellKey } from '@/lib/safety/marine-inland';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';

/** Клетки сетки, целиком лежащие на суше. */
export const ONSHORE_CELLS: readonly number[] = cellsFarFromCoast(0);
const ONSHORE_SET = new Set(ONSHORE_CELLS);

/** Эпицентр на суше. Нет координаты или клетка у берега — «не знаем»: false. */
export function isOnshoreEpicentre(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return ONSHORE_SET.has(inlandCellKey(lat, lng));
}

/** То же в SQL. Имена колонок — только из кода (§4); NULL координаты дают false. */
export function onshoreEpicentreSql(latCol: string, lngCol: string): string {
  return cellInListSql(latCol, lngCol, ONSHORE_CELLS);
}

/** Тип записи тревоги цунами в external_alerts (seismic-parser). */
export const TSUNAMI_ALERT_TYPE = 'tsunami_warning';

/** В ленте есть действующая тревога цунами: срок не вышел или не записан. */
export const TSUNAMI_THREAT_ACTIVE_SQL = `EXISTS (
  SELECT 1 FROM external_alerts tw
   WHERE tw.alert_type = '${TSUNAMI_ALERT_TYPE}'
     AND (tw.expires_at IS NULL OR tw.expires_at > ${UTC_WALL_NOW_SQL})
)`;

/**
 * Толчок красит места коротким окном: эпицентр на суше и тревоги цунами нет.
 * Аргументы — имена колонок толчка из кода вызывающего модуля.
 */
export function onshoreWithoutTsunamiSql(latCol: string, lngCol: string): string {
  return `(${onshoreEpicentreSql(latCol, lngCol)} AND NOT ${TSUNAMI_THREAT_ACTIVE_SQL})`;
}
