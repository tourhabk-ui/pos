/**
 * Ненайденная часть запроса — словами каталога (#3955, пункт 2).
 *
 * Разбор 30.11: на сайте Кузьмич отвечал на часть вопроса и молчал о другой,
 * хотя инструмент туров о ней сказал прямо. MCP отдаёт внешнему агенту ту же
 * строку, и тот её передаёт; модель Кузьмича — не всегда.
 *
 * Строку не пишем заново. `get_tours` у MCP и у Кузьмича — один вызов одного
 * фильтра (lib/kuzmich/tour-filter, `filterTourCatalog`), и его первая строка
 * говорит, какого вида нет: «Тура с типом «дайвинг» нет.» или «Туров «…» у
 * операторов платформы сейчас нет — …». Сторож находит её в выводе
 * инструмента этого хода и, если ответ о виде молчит, дописывает её как есть.
 * Поэтому туристу на сайте и агенту по MCP достаются одни и те же слова.
 *
 * Второй источник — сам вопрос. Модель могла не искать «дайвинг» вовсе, и
 * тогда в её вызовах строки о нём нет. Дописка списка туров
 * (`completeAnswerTours` в lib/kuzmich/core.ts) уже зовёт `get_tours` по
 * словам вопроса; слова, которые называют вид отдыха из словаря
 * (`questionKindWords`), она теперь тоже передаёт инструменту, и строка
 * «ничего не нашлось» из его вывода уходит в журнал хода — сюда.
 *
 * Ненайденным считается только вид, по которому не нашлось ничего: строка
 * «нет» и за ней весь каталог «для замены». Если по виду есть туры, где
 * слово стоит в описании (блок «упоминают…»), часть запроса нашлась, и
 * дописывать «нет» было бы лишним.
 *
 * Чего сторож не делает:
 * - не сочиняет вид, которого инструмент не называл: нет вызова `get_tours` с
 *   таким ответом — нечего и дописывать;
 * - не дописывает, если ответ вид назвал хоть одним словом (по основе слова:
 *   «дайвинга нет» — названо);
 * - не судит, верно ли модель выбрала слово для поиска: это её вызов.
 */

import { CATALOG_AS_SUBSTITUTE, noToursSentence, noTypeSentence, typeMatches } from '@/lib/kuzmich/tour-filter';
import { ACTIVITY_LABELS, activityLabel } from '@/lib/tours/labels';
import { stemRu } from '@/lib/search/query-words';

/** Вид, которого каталог не нашёл, и строка каталога о нём. */
export interface MissingKind {
  want: string;
  line: string;
}

// Строки собирают те же функции, что пишут вывод `get_tours`: шаблон один.
const NO_TYPE = /^Тура с типом «([^»\n]+)» нет\./;
const NO_TOURS = /^Туров «([^»\n]+)» у операторов платформы сейчас нет — /;

/**
 * Какие виды вывод `get_tours` назвал ненайденными, в порядке появления.
 * Строка «нет» считается, только если на ней же стоит каталог «для замены»:
 * так фильтр пишет ответ, когда по слову не нашлось ни одного тура.
 */
export function missingKindsInCatalog(output: string): MissingKind[] {
  const found = new Map<string, MissingKind>();
  for (const l of output.split('\n')) {
    if (!l.includes(CATALOG_AS_SUBSTITUTE)) continue;
    const none = NO_TOURS.exec(l);
    if (none) {
      if (!found.has(none[1])) found.set(none[1], { want: none[1], line: noToursSentence(none[1]) });
      continue;
    }
    const noType = NO_TYPE.exec(l);
    if (noType && !found.has(noType[1])) found.set(noType[1], { want: noType[1], line: noTypeSentence(noType[1]) });
  }
  return [...found.values()];
}

/** Первые строки вывода о ненайденном — для журнала хода (весь каталог «для замены» там не нужен). */
export function missingKindJournal(output: string): string {
  return output.split('\n').filter((l) => l.includes(CATALOG_AS_SUBSTITUTE) && missingKindsInCatalog(l).length > 0).join('\n');
}

/** Ключ «прочее» (подпись «Маршрут») — не вид отдыха: по нему ничего не спрашивают. */
const NOT_A_KIND = new Set(['other']);

/**
 * Слова вопроса, которые называют вид отдыха из словаря: «дайвинг»,
 * «сёрфинг», «рыбалку». Сравнение — тем же правилом, что фильтр туров
 * (`typeMatches`), чтобы инструмент понял слово так же. Слова короче
 * четырёх букв не берутся.
 */
export function questionKindWords(question: string, max = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const types = Object.keys(ACTIVITY_LABELS).filter((t) => !NOT_A_KIND.has(t));
  for (const w of norm(question).split(/[^a-zа-я]+/)) {
    if (w.length < 4 || seen.has(stemRu(w))) continue;
    if (!types.some((t) => typeMatches(t, w, activityLabel))) continue;
    seen.add(stemRu(w));
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

function norm(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е');
}

/**
 * Назван ли вид в ответе. Слова короче трёх букв («на», «юг») не в счёт:
 * по ним не отличить вид от предлога. Вид из одних коротких слов считается
 * названным — дописывать нечем проверенное.
 */
function kindMentioned(answer: string, want: string): boolean {
  const words = norm(want).split(/[^a-zа-я0-9]+/).filter((w) => w.length >= 3);
  if (words.length === 0) return true;
  const text = norm(answer);
  return words.some((w) => text.includes(stemRu(w)));
}

/**
 * Дописывает строку каталога о ненайденном виде, если ответ о нём молчит.
 * Берутся только выводы `get_tours` этого хода.
 */
export function appendMissingKinds(
  answer: string,
  toolRuns: ReadonlyArray<{ name?: string; output?: string }> | null,
): string {
  if (!answer.trim()) return answer;
  const kinds = new Map<string, MissingKind>();
  for (const run of toolRuns ?? []) {
    if (run.name !== 'get_tours' || !run.output) continue;
    for (const k of missingKindsInCatalog(run.output)) if (!kinds.has(k.want)) kinds.set(k.want, k);
  }
  const silent = [...kinds.values()].filter((k) => !kindMentioned(answer, k.want));
  if (silent.length === 0) return answer;
  return `${answer.trim()}\n\n${silent.map((k) => k.line).join(' ')}`;
}
