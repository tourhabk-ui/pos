/**
 * Поиск места на /map по названию.
 *
 * Повод — снимок владельца 27.12: «музей лосося» при включённом фильтре дал
 * «Список · 0», хотя место в каталоге есть. Поиск искал только среди мест,
 * которые пропустил фильтр. Человек, который назвал место словами, ищет его, а
 * не пересечение с фильтром, поэтому поиск идёт по всем местам карты.
 *
 * Слова запроса разбирает общее правило сайта (`requiredTermGroups`): падеж,
 * порядок слов и «ё» не мешают — «музей лосось» находит «Музей Лосося».
 * Совпасть обязано каждое слово.
 *
 * Названное место стоит первым (31.12, #4917). «Мутновский» давал вулкан
 * третьим, после двух водопадов: название начинается со слова «Вулкан», а не с
 * запроса. Родовое слово («вулкан», «озеро») теперь при сверке имени не мешает.
 */
import { requiredTermGroups } from '@/lib/search/query-words';

export interface SearchablePlace {
  title: string;
  locationType: string | null;
  description?: string;
}

const norm = (s: string): string => s.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');

/** Слова, которые называют род места, а не само место. */
const KIND_WORDS: ReadonlySet<string> = new Set([
  'вулкан', 'сопка', 'гора', 'озеро', 'река', 'бухта', 'мыс', 'остров', 'водопад', 'перевал', 'долина', 'каньон',
  'пляж', 'скала', 'скалы', 'парк', 'заповедник', 'заказник', 'музей', 'источник', 'источники', 'термальные',
  'горячие', 'природный', 'национальный', 'урочище',
]);

const wordsOf = (normalized: string): string[] => normalized.split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
const setKey = (words: readonly string[]): string => [...words].sort().join(' ');

/** Места по запросу: названное место, затем найденные по названию, по роду, по описанию. Пустой запрос — все места как есть. */
export function searchMapPlaces<T extends SearchablePlace>(
  places: readonly T[],
  query: string,
  kindLabel: (type: string | null) => string,
): T[] {
  const whole = norm(query).trim().replace(/\s+/g, ' ');
  if (!whole) return [...places];
  const words = requiredTermGroups(whole).map((group) => group.map((p) => new RegExp(p)));
  const hits = (text: string): boolean =>
    text.includes(whole) || (words.length > 0 && words.every((group) => group.some((re) => re.test(text))));
  const asked = setKey(wordsOf(whole));

  const ranked: Array<{ place: T; rank: number }> = [];
  for (const place of places) {
    const title = norm(place.title);
    const kind = norm(kindLabel(place.locationType));
    const withKind = `${title} ${kind}`;
    const titleWords = wordsOf(title);
    const own = titleWords.filter((w) => !KIND_WORDS.has(w));
    const named = asked === setKey(titleWords)
      || (own.length > 0 && (asked === setKey(own) || asked === setKey([...own, ...wordsOf(kind)])));
    // Одно имя у вулкана и у перевала: первым — вулкан, от него названо остальное.
    const rank = named ? (place.locationType === 'volcano' ? 0 : 1)
      : title.startsWith(whole) || own.join(' ').startsWith(whole) ? 2
      : hits(title) ? 3
      : hits(withKind) ? 4
      : hits(`${withKind} ${norm(place.description ?? '')}`) ? 5
      : -1;
    if (rank >= 0) ranked.push({ place, rank });
  }
  // Сортировка устойчива: внутри ступени порядок списка прежний.
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.place);
}
