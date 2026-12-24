/**
 * lib/safety/unnamed-road-closure.ts — дорожное закрытие, которое не называет дорогу.
 *
 * Случай 23.12: первой строкой мини-приложения стояло «Движение закрыто в связи
 * с ограниченной видимостью, снежными осадками, сильным ветром и метелью» — а
 * где, не сказано. Ниже той же важности лежало закрытие с названием дороги.
 *
 * Запись не прячется и не переписывается: закрытие настоящее, а дорогу мы не
 * знаем и не угадываем (§4.0). Меняются две вещи: среди дорожных строк одной
 * важности названные идут первыми, а под неназванной стоит пометка.
 *
 * Сомнение толкуется в пользу «названа»: заглавная буква внутри строки, цифра,
 * кавычка или слово-ориентир (перевал, аэропорт, мост) — и пометки нет.
 */

export const UNNAMED_ROAD_NOTE = 'Дорога в сообщении не названа';

const ROAD_RE = /движени|проезд|дорог|автозимник|трасс|переправ/i;
const LIMIT_RE = /закры|перекры|ограничен[аоы]?(?![а-яё])|ограничени|запрещ|приостановлен/i;
/** Имена, которые дорогу не называют: край целиком и ведомства. */
const NOT_A_ROAD_NAME = /(?:Камчат[а-яё]*(?:\s+кра[а-яё]+)?|МЧС|ГИБДД|ГАИ|Росси[а-яё]*|Минтранс[а-яё]*)/g;
// Слово целиком от начала: «мост» есть внутри «видимостью», «порт» — внутри «транспорта».
const LANDMARK_RE = /(?:^|[^а-яё])(?:перевал|аэропорт|мост|вулкан|пос[её]л|сел[оауе](?![а-яё])|город|пляж|озер|рек[аиуе](?![а-яё])|источник|порт)/i;

/** Строка о дорожном ограничении. */
export function isRoadLimit(title: string): boolean {
  return ROAD_RE.test(title) && LIMIT_RE.test(title);
}

/** Ограничение есть, а какой дороги — из заголовка не видно. */
export function isUnnamedRoadClosure(title: string | null | undefined): boolean {
  if (!title || !isRoadLimit(title)) return false;
  const rest = title.trim().replace(NOT_A_ROAD_NAME, ' ').trim();
  if (/[0-9«»"“”„]/.test(rest) || LANDMARK_RE.test(rest)) return false;
  // Первая буква строки заглавная всегда — имя ищется дальше неё.
  return !/[А-ЯЁA-Z]/.test(rest.slice(1));
}

/**
 * Среди дорожных строк одной важности названные дороги встают раньше
 * неназванных. Строки меняются местами только между собой: вулканы, погода и
 * строки другой важности остаются на своих местах.
 */
export function namedRoadsFirst<T extends { title: string; severity?: number | null }>(rows: readonly T[]): T[] {
  const out = [...rows];
  const groups = new Map<number | null, number[]>();
  rows.forEach((r, i) => {
    if (!isRoadLimit(r.title)) return;
    const key = r.severity ?? null;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const at of groups.values()) {
    const named = at.filter((i) => !isUnnamedRoadClosure(rows[i]!.title));
    const unnamed = at.filter((i) => isUnnamedRoadClosure(rows[i]!.title));
    [...named, ...unnamed].forEach((from, k) => { out[at[k]!] = rows[from]!; });
  }
  return out;
}
