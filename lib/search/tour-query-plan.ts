/**
 * ПОИСК · что в запросе туриста — предмет, а что — время и длина поездки
 * (01.01.2027).
 *
 * «Зимние туры», «туры в феврале» и «однодневные туры» не показывали ни одного
 * тура: поиск требовал каждое слово в названии, а «февраль» и «туры» в нём не
 * пишут. Здесь запрос раскладывается один раз — и для поиска в шапке
 * (`tour-query-match`), и для строки каталога (`matchCatalogTourSearch`):
 *   rest   — предмет, который ищется в текстах («рыбалка», «вулканы»);
 *   months — месяцы поездки, сверяются с записанным сезоном тура;
 *   length — «однодневный» или «многодневный».
 *
 * Слова без предмета («туры», «отдых», «Камчатка») снимаются, только когда
 * запрос ими не исчерпан по-прежнему: `narrowed = false` — запрос ищется как
 * набран, этот модуль ничего не меняет.
 */
import { monthsNamedIn, seasonMonths } from '@/lib/tours/season-month';
import { QUERY_STOP_WORDS } from './query-words';
import { isWholeRegion, TOUR_GENERIC_WORDS } from './tour-match';

export interface TourQueryPlan {
  /** Запрос назвал время, длину поездки или просто «туры». */
  narrowed: boolean;
  rest: string;
  months: readonly number[];
  length: 'day' | 'multi_day' | null;
}

const ADJ = '(?:ий|яя|ее|ие|его|ей|ему|их|им|ими|юю|ем)';
/** Времена года. Списки окончаний закрытые: «Зимина» — вулкан, «5 лет» — возраст. */
const SEASONS: ReadonlyArray<[RegExp, readonly number[]]> = [
  [new RegExp(`^(?:зим(?:а|ы|е|у|ой|ою)|зимн${ADJ}|winter)$`), [12, 1, 2, 3]],
  [new RegExp(`^(?:весн(?:а|ы|е|у|ой|ою)|весенн${ADJ})$`), [3, 4, 5]],
  [new RegExp(`^(?:лет(?:о|а|у|ом|е)|летн${ADJ}|summer)$`), [6, 7, 8]],
  [new RegExp(`^(?:осен(?:ь|и|ью)|осенн${ADJ}|autumn)$`), [9, 10, 11]],
];
const ONE_DAY = /^однодневн[а-я]+$/;
const MANY_DAYS = /^многодневн[а-я]+$/;
/** Слова, которые не называют ни места, ни занятия. */
const NO_SUBJECT = /^(?:отдых[а-я]{0,3}|поездк[а-я]{1,3}|поехать|съездить|посмотреть|делать|заняться|куда|можно|20\d\d)$/;

export function tourQueryPlan(query: string): TourQueryPlan {
  const words = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9-]+/).filter(Boolean);
  const months = new Set<number>();
  let length: TourQueryPlan['length'] = null;
  let generic = false;
  const left: string[] = [];
  for (const w of words) {
    const named = monthsNamedIn(w);
    const season = SEASONS.find(([re]) => re.test(w))?.[1];
    if (named.length > 0 || season) { for (const m of named.length > 0 ? named : season ?? []) months.add(m); continue; }
    if (ONE_DAY.test(w)) { length = 'day'; continue; }
    if (MANY_DAYS.test(w)) { length = 'multi_day'; continue; }
    if (TOUR_GENERIC_WORDS.has(w)) { generic = true; continue; }
    left.push(w);
  }
  if (months.size === 0 && !length && !generic) return { narrowed: false, rest: query.trim(), months: [], length: null };
  const subject = left.filter((w) => !NO_SUBJECT.test(w) && !isWholeRegion(w));
  while (subject.length > 0 && QUERY_STOP_WORDS.has(subject[0])) subject.shift();
  while (subject.length > 0 && QUERY_STOP_WORDS.has(subject[subject.length - 1])) subject.pop();
  return { narrowed: true, rest: subject.join(' '), months: [...months], length };
}

/**
 * Подходит ли тур по времени и длине. `null` — у тура не записан сезон или
 * длина, судить нечем. Что делать с «не знаем», решает вызывающий: найденному
 * одним предметом февраль не обещают (как фильтр «Месяц» каталога), а тур, чей
 * текст сам назвал запрос, остаётся. Записанное «не подходит» — всегда отказ.
 */
export function tourFitsPlan(
  tour: { season_start?: unknown; season_end?: unknown; duration_type?: string | null },
  plan: Pick<TourQueryPlan, 'months' | 'length'>,
): boolean | null {
  const season = plan.months.length > 0 ? seasonMonths(tour.season_start, tour.season_end) : null;
  const inSeason = plan.months.length === 0 ? true : season && plan.months.some((m) => season.includes(m));
  const days = tour.duration_type;
  const inLength = !plan.length ? true : !days ? null : (days === 'multi_day') === (plan.length === 'multi_day');
  if (inSeason === false || inLength === false) return false;
  return inSeason && inLength;
}
