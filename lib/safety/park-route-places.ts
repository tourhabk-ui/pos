/**
 * Какие места названы в имени открытого маршрута парка (слово владельца 10.12
 * «1», #4266).
 *
 * Открытие маршрута «На Авачинский перевал и экструзию Верблюд: зимний на
 * колёсной технике» снимает межсезонное закрытие с перевала и Верблюда, но не
 * с Авачинского вулкана и не с остальных мест парка. Какие места названы,
 * решает это правило, и оно узкое намеренно: ложное совпадение делает место
 * зелёным при закрытом парке.
 *
 *  - Место названо, если ВСЕ слова его имени есть в имени маршрута.
 *    «Авачинский перевал» — да; «Вулкан Авачинский» — нет: слова «вулкан» в
 *    имени маршрута нет.
 *  - Слово того же корня в другом падеже: основа одного (`stemRu`) — начало
 *    другого, а длины отличаются не больше чем на `MAX_ENDING` букв.
 *    «Экструзия» и «экструзию» — одно слово; «Авача» и «Авачинский» — нет.
 *  - Хотя бы одно слово имени — не общее (`GENERIC`): место по имени
 *    «Перевал» или «Вулкан» из любого маршрута не находится.
 *
 * Модуль чистый: места и имена ему передают. Записывает найденное проход
 * приёма (lib/services/safety/park-route-opening.ts).
 */
import { stemRu } from '@/lib/search/query-words';

/** На сколько букв окончание одного слова длиннее другого: «перевал» — «перевала». */
export const MAX_ENDING = 3;

/**
 * Общие слова географических имён — основами. Имя места только из таких слов
 * («Перевал», «Горячие источники») ни из какого маршрута не находится.
 */
const GENERIC: readonly string[] = [
  'вулк', 'сопк', 'гора', 'горы', 'перев', 'озер', 'река', 'реки', 'руче', 'бухт', 'остр', 'водоп', 'исто', 'долин',
  'кальд', 'крат', 'хреб', 'плат', 'уроч', 'лагун', 'коса', 'база', 'стоян', 'прию', 'кордо', 'троп', 'маршр',
  'экстр', 'пещер', 'ледн', 'горяч', 'термал', 'смотров', 'площад', 'поля', 'полян', 'пляж', 'залив', 'берег',
];

/** Короткие служебные слова — не часть имени для сравнения. */
const STOP = new Set(['под', 'над', 'для', 'при', 'около', 'возле', 'через']);

/** Слова имени: буквы и цифры, от трёх знаков, без служебных; «ё» — «е». */
export function nameWords(name: string): string[] {
  return (name.toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z0-9]+/g) ?? [])
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Одно ли это слово в разных падежах. */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > MAX_ENDING) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.startsWith(stemRu(short));
}

function isGeneric(word: string): boolean {
  return GENERIC.some((g) => word.startsWith(g));
}

/** Названо ли место с именем `placeName` в имени маршрута `routeName`. */
export function placeNamedInRoute(placeName: string, routeName: string): boolean {
  const place = nameWords(placeName);
  if (place.length === 0 || place.every(isGeneric)) return false;
  const route = nameWords(routeName);
  return place.every((w) => route.some((r) => sameWord(w, r)));
}

/** Места, названные в именах маршрутов, — их `ark_id`, без повторов. */
export function placesOpenedByRoutes(
  routes: readonly string[],
  places: ReadonlyArray<{ ark_id: string; name: string }>,
): string[] {
  const out: string[] = [];
  for (const p of places) {
    if (out.includes(p.ark_id)) continue;
    if (routes.some((r) => placeNamedInRoute(p.name, r))) out.push(p.ark_id);
  }
  return out;
}
