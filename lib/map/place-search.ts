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
 */
import { requiredTermGroups } from '@/lib/search/query-words';

export interface SearchablePlace {
  title: string;
  locationType: string | null;
  description?: string;
}

const norm = (s: string): string => s.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');

/** Места по запросу: сперва найденные по названию, затем по роду, затем по описанию. Пустой запрос — все места как есть. */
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

  const ranked: Array<{ place: T; rank: number }> = [];
  for (const place of places) {
    const title = norm(place.title);
    const withKind = `${title} ${norm(kindLabel(place.locationType))}`;
    const rank = title.startsWith(whole) ? 0
      : hits(title) ? 1
      : hits(withKind) ? 2
      : hits(`${withKind} ${norm(place.description ?? '')}`) ? 3
      : -1;
    if (rank >= 0) ranked.push({ place, rank });
  }
  // Сортировка устойчива: внутри ступени порядок списка прежний.
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.place);
}
