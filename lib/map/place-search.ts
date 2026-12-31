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
import { swapLayout, translitToRu } from '@/lib/search/keyboard';
import { requiredTermGroups, stemRu } from '@/lib/search/query-words';
import { typoDistance } from '@/lib/search/typo';

export interface SearchablePlace {
  title: string;
  locationType: string | null;
  description?: string;
  /** Другие имена места (place_aliases); нет поля — старый пакет или не прочиталось. */
  aliases?: readonly string[] | null;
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

/**
 * Имя для алфавита — без родового слова (#4936): «Вулкан Авачинский» ищут под
 * «А», рядом с «Асачей», а не под «В». Одни родовые слова — имя как есть.
 */
function alphabetName(title: string): string {
  const words = wordsOf(norm(title));
  return words.filter((w) => !KIND_WORDS.has(w)).join(' ') || words.join(' ');
}

const RU = new Intl.Collator('ru', { numeric: true });

/** Места по алфавиту собственного имени — для списка, панели и указателя под картой. */
export function byPlaceName<T>(items: readonly T[], title: (item: T) => string): T[] {
  return items
    .map((item) => ({ item, name: alphabetName(title(item)), full: title(item) }))
    .sort((a, b) => RU.compare(a.name, b.name) || RU.compare(a.full, b.full))
    .map((x) => x.item);
}

export interface PlaceHit<T> {
  place: T;
  /** Другое имя, по которому место нашлось, — когда своё название не подошло. */
  alias: string | null;
}

/** Ступень совпадения имени; -1 — имя не подошло. */
function nameRank(name: string, kind: string, whole: string, asked: string, hits: (t: string) => boolean): number {
  const words = wordsOf(name);
  const own = words.filter((w) => !KIND_WORDS.has(w));
  if (asked === setKey(words) || (own.length > 0 && (asked === setKey(own) || asked === setKey([...own, ...wordsOf(kind)])))) return 1;
  if (name.startsWith(whole) || own.join(' ').startsWith(whole)) return 2;
  return hits(name) ? 3 : -1;
}

/** Точное совпадение: названное место, затем найденные по имени, по роду, по описанию. */
function exactHits<T extends SearchablePlace>(
  places: readonly T[],
  query: string,
  kindLabel: (type: string | null) => string,
): PlaceHit<T>[] {
  const whole = norm(query).trim().replace(/\s+/g, ' ');
  if (!whole) return places.map((place) => ({ place, alias: null }));
  const words = requiredTermGroups(whole).map((group) => group.map((p) => new RegExp(p)));
  const hits = (text: string): boolean =>
    text.includes(whole) || (words.length > 0 && words.every((group) => group.some((re) => re.test(text))));
  const asked = setKey(wordsOf(whole));

  const ranked: Array<PlaceHit<T> & { rank: number }> = [];
  for (const place of places) {
    const title = norm(place.title);
    const kind = norm(kindLabel(place.locationType));
    const own = nameRank(title, kind, whole, asked, hits);
    let rank = own;
    let alias: string | null = null;
    for (const other of place.aliases ?? []) {
      const r = nameRank(norm(other), kind, whole, asked, hits);
      if (r < 0 || (rank >= 0 && r >= rank)) continue;
      rank = r;
      // Своё название тоже подходит — второе имя в строке ничего не объяснит.
      alias = own < 0 ? other : null;
    }
    // Одно имя у вулкана и у перевала: первым — вулкан, от него названо остальное.
    if (rank > 0) rank -= place.locationType === 'volcano' ? 0.5 : 0;
    else if (hits(`${title} ${kind}`)) rank = 4;
    else if (hits(`${title} ${kind} ${norm(place.description ?? '')}`)) rank = 5;
    if (rank >= 0) ranked.push({ place, alias, rank });
  }
  // Сортировка устойчива: внутри ступени порядок списка прежний.
  return ranked.sort((a, b) => a.rank - b.rank).map(({ place, alias }) => ({ place, alias }));
}

/** Места по запросу как набрано. Пустой запрос — все места как есть. */
export function searchMapPlaces<T extends SearchablePlace>(
  places: readonly T[],
  query: string,
  kindLabel: (type: string | null) => string,
): T[] {
  return exactHits(places, query, kindLabel).map((h) => h.place);
}

/** Похожие по написанию — только с наименьшим числом ошибок, иначе хвост случайный. `queries` — прочтения одного запроса. */
function typoHits<T extends SearchablePlace>(places: readonly T[], queries: readonly string[]): PlaceHit<T>[] {
  const distance = (name: string): number | null =>
    queries.map((q) => typoDistance(q, name)).reduce((a, b) => (a === null || (b !== null && b < a) ? b : a), null);
  const found: Array<PlaceHit<T> & { d: number }> = [];
  for (const place of places) {
    let d = distance(place.title);
    let alias: string | null = null;
    for (const other of place.aliases ?? []) {
      const o = distance(other);
      if (o !== null && (d === null || o < d)) { d = o; alias = other; }
    }
    if (d !== null) found.push({ place, alias, d });
  }
  const best = Math.min(...found.map((f) => f.d));
  return found
    .filter((f) => f.d === best)
    // Короткое имя ближе к запросу: «Долина гейзеров» раньше «Вида на гейзер (Долина гейзеров)».
    .sort((a, b) => Number(b.place.locationType === 'volcano') - Number(a.place.locationType === 'volcano')
      || a.place.title.length - b.place.title.length)
    .map(({ place, alias }) => ({ place, alias }));
}

/**
 * Как запрос прочитан, если не так, как набран. Человеку это говорится: список
 * по другому слову без объяснения выглядел бы ошибкой.
 */
export type QueryReading =
  | { kind: 'layout'; typed: 'en' | 'ru'; text: string }
  | { kind: 'translit'; text: string }
  | { kind: 'typo'; text: string };

export interface PlaceSearch<T> {
  hits: PlaceHit<T>[];
  reading: QueryReading | null;
}

/**
 * Поиск карты целиком (#4932): как набрано → другая раскладка → латиница
 * русскими буквами → опечатка. Следующий шаг пробуется, только когда прежний не
 * нашёл ничего. Работает в браузере по списку карты, поэтому с сетью и без неё
 * ответ один. `asTyped` — человек попросил искать как набрано.
 */
export function findMapPlaces<T extends SearchablePlace>(
  places: readonly T[],
  query: string,
  kindLabel: (type: string | null) => string,
  asTyped = false,
): PlaceSearch<T> {
  const typed = exactHits(places, query, kindLabel);
  if (typed.length > 0 || asTyped) return { hits: typed, reading: null };

  const layout = swapLayout(query);
  if (layout) {
    const hits = exactHits(places, layout.text, kindLabel);
    if (hits.length > 0) return { hits, reading: { kind: 'layout', ...layout } };
  }
  const ru = translitToRu(query);
  if (ru) {
    const hits = exactHits(places, ru, kindLabel);
    if (hits.length > 0) return { hits, reading: { kind: 'translit', text: ru } };
  }
  // Латиница с опечаткой — это и чужая раскладка, и русское слово латиницей:
  // верно то прочтение, где ошибок меньше.
  const near = typoHits(places, [ru, layout?.typed === 'en' ? layout.text : null].filter((t) => t !== null).concat(ru ? [] : query));
  if (near.length > 0) return { hits: near, reading: { kind: 'typo', text: near[0]!.alias ?? near[0]!.place.title } };
  return { hits: [], reading: null };
}

/** Куски названия: совпавшее с запросом начало слова — отдельно, чтобы его выделить. */
export function matchedParts(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const asked = wordsOf(norm(query)).filter((w) => w.length > 1);
  const out: Array<{ text: string; hit: boolean }> = [];
  const push = (t: string, hit: boolean): void => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.hit === hit) last.text += t;
    else out.push({ text: t, hit });
  };
  for (const piece of text.split(/([^\p{L}\p{N}]+)/u)) {
    const word = norm(piece);
    let len = 0;
    for (const q of asked) {
      let i = 0;
      while (i < q.length && i < word.length && q[i] === word[i]) i += 1;
      // Не основа слова, а пара общих букв — не совпадение.
      if (i >= stemRu(q).length && i > len) len = i;
    }
    push(piece.slice(0, len), true);
    push(piece.slice(len), false);
  }
  return out;
}
