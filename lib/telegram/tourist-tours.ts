/**
 * Туры каталога в ответе Telegram-туристу.
 *
 * Модель расписывала июль по календарю «пик сезона», а единственный тур на
 * 5 дней в каталоге шёл 25.08–30.09.2027. Цену и даты сюда кладёт запрос,
 * не текст модели. Кнопки ведут на карточку vedarai.ru.
 */

import { askedActivity, isSightseeingQuestion, wantsTourCards } from '@/lib/ai/booking-intent';
import { namedVolcanoes, volcanoNamePatterns } from '@/lib/ai/tour-place-relevance';
import { pool } from '@/lib/db-pool';
import { calendarDay, coversDay, lastDay, overlapsWindow, parseIsoDate, seasonAccusative, windowForMonths, ymd, type DateWindow } from '@/lib/kuzmich/season-window';
import { rentalHiddenOnSite } from '@/lib/rental/site-pause';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';
import { priceForAgentOrSay, priceWithUnitWords } from '@/lib/tours/price-label';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { orderOffersBy, OFFER_ORDER_NOTE_SHORT_RU } from '@/lib/tours/offer-order';
import { tourPath } from '@/lib/tours/tour-url';
import { stemRu } from '@/lib/search/query-words';

/** Сколько туров называем вместе с карточкой. Остальные — числом, без имён и цен. */
export const NAMED_TOUR_CAP = 8;

const SITE = 'https://vedarai.ru';

const MONTH_WORD: Array<[RegExp, number]> = [
  [/(?<![а-яе])январ/, 1],
  [/(?<![а-яе])феврал/, 2],
  [/(?<![а-яе])март(?![а-яе])/, 3],
  [/(?<![а-яе])апрел/, 4],
  [/(?<![а-яе])ма[йея](?![а-яе])/, 5],
  [/(?<![а-яе])июн/, 6],
  [/(?<![а-яе])июл/, 7],
  [/(?<![а-яе])август/, 8],
  [/(?<![а-яе])сентябр/, 9],
  [/(?<![а-яе])октябр/, 10],
  [/(?<![а-яе])ноябр/, 11],
  [/(?<![а-яе])декабр/, 12],
];

const MONTH_GENITIVE = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

const MONTH_PREP = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
];

export interface CatalogTour {
  id: number;
  slug: string | null;
  title: string;
  base_price: number | string | null;
  price_unit: string | null;
  multi_day_count: number | null;
  activity_type?: string | null;
  location_name?: string | null;
  description?: string | null;
  /**
   * Текст, по которому запрос витрины искал место: название, место и
   * описание целиком. `description` в выборке обрезан до 400 знаков, и вулкан,
   * названный дальше, отбор в коде терял (находка 24.10).
   */
  match_text?: string | null;
  season_start: string | null;
  season_end: string | null;
  /** partners.slug. Пауза проката прячет этого партнёра из источников ответа. */
  operator_slug?: string | null;
  operator_name?: string | null;
  /** Ближайшая свободная дата (lib/tours/nearest-free-date) — ключ правила 1в. */
  nearest_free_date?: string | null;
  /** Тур «в любой день сезона» открыт сейчас (lib/tours/schedule-kind) — ключ правила 1в. */
  any_day_open?: boolean | null;
  /** operator_tours.main_place_id — записанное главное место тура. */
  main_place_id?: string | null;
  /** Адрес карточки главного места (slug, ark_id или id), если оно видимо. */
  main_place_ref?: string | null;
}

export interface CatalogFacts {
  note: string;
  html: string;
  inline?: { inline_keyboard: Array<Array<{ text: string; url: string }>> };
}

/** Названный месяц важнее «летом»: «в июле летом» — это июль. */
export function askedMonths(text: string): number[] | null {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  const named: number[] = [];
  for (const [rx, month] of MONTH_WORD) {
    if (rx.test(t) && !named.includes(month)) named.push(month);
  }
  if (named.length > 0) return named;
  if (/летом/.test(t)) return [6, 7, 8];
  if (/зимой/.test(t)) return [12, 1, 2];
  if (/осенью/.test(t)) return [9, 10, 11];
  if (/весной/.test(t)) return [3, 4, 5];
  return null;
}

export function askedDays(text: string): number | null {
  const m = /(\d{1,2})\s*дн/.exec(text.toLowerCase());
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 30 ? n : null;
}

function yearMonthOf(value: string | null): { y: number; m: number } | null {
  const iso = parseIsoDate(value);
  if (!iso) return null;
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  return m >= 1 && m <= 12 ? { y, m } : null;
}

/**
 * Месяцы сезона по настоящим датам, с годом. Сезон 1 октября 2026 —
 * 31 октября 2027 — все двенадцать: прежний обход от месяца начала до первого
 * месяца конца без года давал один октябрь, и на июль туристу уходило ложное
 * «В июле этого заезда нет» (находка 24.10). Конец раньше начала — null.
 */
function seasonMonths(start: string | null, end: string | null): number[] | null {
  const a = yearMonthOf(start);
  const b = yearMonthOf(end);
  if (a === null || b === null) return null;
  const last = b.y * 12 + b.m;
  let cursor = a.y * 12 + a.m;
  if (cursor > last) return null;
  const out: number[] = [];
  while (cursor <= last && out.length < 12) {
    out.push(((cursor - 1) % 12) + 1);
    cursor += 1;
  }
  return out;
}

/**
 * Месяц вопроса есть среди месяцев сезона, без года.
 * Доступность этим больше не решается: год режет `questionWindow`.
 * Функция остаётся для сверки «июль не входит в август–сентябрь».
 */
export function seasonOverlaps(tour: CatalogTour, months: number[] | null): boolean | null {
  if (!months || months.length === 0) return true;
  const have = seasonMonths(tour.season_start, tour.season_end);
  if (!have) return null;
  return months.some((month) => have.includes(month));
}

/**
 * Окно названного сезона или месяца. Нет сезона в вопросе — null (тогда судит «сегодня»).
 * Если сегодня уже внутри этого окна, начало сдвигается на сегодня: заезд,
 * который кончился в сентябре, 25 октября «осенью» доступным не называется.
 */
export function questionWindow(question: string, now: Date = new Date()): DateWindow | null {
  const months = askedMonths(question);
  if (!months) return null;
  const window = windowForMonths(months, calendarDay(now));
  const today = calendarDay(now).iso;
  if (today > window.start && today <= window.end) {
    return { ...window, start: today };
  }
  return window;
}

export function ruDate(iso: string | null): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return null;
  const month = MONTH_GENITIVE[Number(m[2]) - 1];
  if (!month) return null;
  return `${Number(m[3])} ${month} ${m[1]}`;
}

function seasonPhrase(tour: CatalogTour): string {
  const start = ruDate(tour.season_start);
  const end = ruDate(tour.season_end);
  if (start && end) return `сезон ${start} — ${end}`;
  return 'сезон в каталоге не записан';
}

function daysPhrase(tour: CatalogTour): string {
  return tour.multi_day_count ? `${tour.multi_day_count} дн.` : 'длительность не записана';
}

function durationMatches(tour: CatalogTour, days: number | null): boolean {
  if (days === null || tour.multi_day_count == null) return true;
  return Math.abs(tour.multi_day_count - days) <= 1;
}

function monthList(months: number[]): string {
  return months.map((m) => MONTH_PREP[m - 1] ?? String(m)).join(', ');
}

/**
 * Дни месяца внутри окна вопроса, с годом окна. Месяц, который в этом окне
 * уже прошёл (окно начато сегодняшним днём), — null: о нём не говорим.
 */
function monthInWindow(month: number, window: DateWindow): DateWindow | null {
  const first = Number(window.start.slice(0, 4));
  const last = Number(window.end.slice(0, 4));
  for (let y = first; y <= last; y += 1) {
    const from = ymd(y, month, 1);
    const to = ymd(y, month, lastDay(y, month));
    const start = from > window.start ? from : window.start;
    const end = to < window.end ? to : window.end;
    if (start <= end) return { start, end, label: window.label };
  }
  return null;
}

/**
 * Месяцы вопроса, в которые этот заезд не попадает — по датам окна вопроса,
 * с годом: «июль» осенью 2026 — это июль 2027, и сезон до октября 2027 его
 * накрывает. Сезон без дат — ничего не утверждаем.
 */
function missedMonths(tour: CatalogTour, months: number[] | null, window: DateWindow | null): number[] {
  if (!months || !window) return [];
  if (!parseIsoDate(tour.season_start) || !parseIsoDate(tour.season_end)) return [];
  return months.filter((month) => {
    const span = monthInWindow(month, window);
    if (!span) return false;
    return !overlapsWindow(tour.season_start, tour.season_end, span);
  });
}

/** Модели: не расписывать заезд на месяц, которого в сезоне нет. */
function modelWindow(outside: number[]): string {
  if (outside.length === 0) return '';
  return ` В ${monthList(outside)} этого заезда нет — не расписывай его на эти месяцы, назови фактические даты.`;
}

/** Туристу: факт, без указания модели. */
function humanWindow(outside: number[]): string {
  if (outside.length === 0) return '';
  return `В ${monthList(outside)} этого заезда нет.`;
}

/**
 * Цена на карточке туристу. Предупреждение «не называй ценой с человека»
 * остаётся в записке модели, в сообщение его не кладём.
 */
function touristPrice(tour: CatalogTour): string {
  return priceWithUnitWords(tour.base_price, tour.price_unit) ?? 'цена не указана';
}

/**
 * Чем сужать каталог.
 *
 * Названный вулкан — место, не тип: джип и вертолёт к нему остаются,
 * восхождение на другой вулкан с типом volcano — нет (урок 13.10).
 * «Что посмотреть у реки» — не запрос только сплава: слово «река» в таком
 * вопросе вид занятия не назначает.
 */
export function showcaseLookup(question: string):
  | { kind: 'general' }
  | { kind: 'volcano'; patterns: string[] }
  | { kind: 'activity'; type: string; word: string } {
  const volcanoes = namedVolcanoes(question);
  if (volcanoes.length > 0) {
    const patterns = volcanoNamePatterns(volcanoes);
    if (patterns.length > 0) return { kind: 'volcano', patterns };
  }
  if (isSightseeingQuestion(question)) return { kind: 'general' };
  const hint = askedActivity(question);
  if (!hint.word || !hint.type) return { kind: 'general' };
  return { kind: 'activity', type: hint.type, word: hint.word.replace(/ё/g, 'е') };
}

/** Тот же текст, что искал запрос витрины; без него — то, что есть в строке. */
function tourText(tour: CatalogTour): string {
  if (tour.match_text) return tour.match_text;
  return [tour.title, tour.location_name ?? '', tour.description ?? ''].join(' ');
}

function selectTours(question: string, tours: CatalogTour[]): CatalogTour[] {
  const lookup = showcaseLookup(question);
  if (lookup.kind === 'volcano') {
    const asked = namedVolcanoes(question);
    return tours.filter((tour) => namedVolcanoes(tourText(tour)).some((name) => asked.some((a) => sameVolcanoGroup(a, name))));
  }
  if (lookup.kind === 'activity') {
    return tours.filter((tour) => {
      const title = tour.title.toLowerCase().replace(/ё/g, 'е');
      return tour.activity_type === lookup.type || title.includes(lookup.word);
    });
  }
  return tours;
}

// «э» — «е»: частая опечатка («експедиции»), для сравнения имён одно и то же.
const normWord = (w: string) => w.toLowerCase().replace(/ё/g, 'е').replace(/э/g, 'е');

function lev1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Одно слово вопроса называет это слово имени: та же основа («края» —
 * «край», «лагуны» — «Лагуна») или одна опечатка в слове от пяти букв
 * («еспедиции» — «Экспедиции», прогон 07.12).
 */
function wordNamesIt(asked: string, name: string): boolean {
  const a = normWord(asked);
  const n = normWord(name);
  if (a === n) return true;
  if (Math.min(a.length, n.length) < 4) return false;
  if (a.startsWith(stemRu(n)) || n.startsWith(stemRu(a))) return true;
  if (a.slice(0, 3) === n.slice(0, 3) && Math.abs(a.length - n.length) <= 2 && n.length <= 5) return true;
  return n.length >= 5 && lev1(a, n);
}

const wordsIn = (text: string) => normWord(text).split(/[^a-zа-я0-9]+/).filter(Boolean);

/**
 * Компания, названная в вопросе (#3494): «Покажи туры «Края Вулканов»» —
 * ответ только её туры. До 14.12 витрина сайта компанию не читала и на этот
 * вопрос показывала зимние туры «Лагуны» и других компаний.
 * Совпали все слова имени компании. Одно общее слово («вулканов»,
 * «камчатка», «рыбалка») компанию не называет: имя из одного слова
 * засчитывается, только если оно стоит рядом со словом «компания»,
 * «оператор», «у» или в кавычках — иначе это место или вид отдыха.
 */
export function askedOperator(question: string, tours: ReadonlyArray<Pick<CatalogTour, "operator_name">>): string | null {
  const names = [...new Set(tours.map((t) => t.operator_name ?? '').filter(Boolean))];
  const qw = wordsIn(question);
  const hits = names.filter((name) => {
    const nw = wordsIn(name).filter((w) => w.length >= 3);
    if (nw.length === 0) return false;
    if (!nw.every((n) => qw.some((q) => wordNamesIt(q, n)))) return false;
    if (nw.length > 1) return true;
    const t = normWord(question);
    const one = stemRu(nw[0]);
    return new RegExp(`(компани|оператор|\bу|«|")\s*\S*${one}`).test(t);
  });
  if (hits.length === 0) return null;
  return hits.sort((a, b) => b.length - a.length)[0];
}

/**
 * Вулканы одной группы: «Толбачик» и его конусы «Плоский Толбачик».
 * Справочник держит их отдельными записями (разные конусы), и до 14.12 на
 * «Есть тур на Толбачик дешевле 70 000?» тур «Вулкан Плоский Толбачик» за
 * 60 000 ₽ отсеивался как тур другого вулкана — ответ был «нет тура» (#3494).
 */
function sameVolcanoGroup(asked: string, tourName: string): boolean {
  if (asked === tourName) return true;
  const a = wordsIn(asked);
  const b = wordsIn(tourName);
  return a.every((w) => b.includes(w)) || b.every((w) => a.includes(w));
}

const PLACE_SKIP = new Set([
  'какие', 'какой', 'какая', 'какое', 'есть', 'покажи', 'покажите', 'подбери', 'подобрать', 'хочу', 'нужен', 'нужна',
  'дешевле', 'дешевый', 'дешевые', 'дороже', 'бюджет', 'стоит', 'стоимость', 'цена', 'цены', 'сколько',
  'летом', 'зимой', 'осенью', 'весной', 'захватывают', 'захватывает', 'заходят', 'заходит', 'включают', 'включает',
  'камчатка', 'камчатке', 'камчатки', 'камчатку', 'можно', 'сейчас', 'сегодня', 'пожалуйста', 'посоветуй', 'посоветуйте',
  'компания', 'компании', 'оператор', 'оператора', 'человек', 'человека', 'рублей', 'руб',
]);

/**
 * Место из вопроса, если это не вулкан и не вид отдыха: слова вопроса от
 * пяти букв, которые встречаются в текстах туров каталога. «Какие туры
 * захватывают Налычево?» до 14.12 получал общий зимний список без единого
 * тура в Налычево (#3494).
 */
export function askedPlaceWords(question: string, tours: readonly CatalogTour[], operator: string | null): string[] {
  const opWords = new Set(operator ? wordsIn(operator).map((w) => stemRu(w)) : []);
  const hay = tours.map((t) => ` ${wordsIn(tourText(t)).join(' ')} `);
  const out: string[] = [];
  for (const w of wordsIn(question)) {
    if (w.length < 5 || PLACE_SKIP.has(w) || /^\d+$/.test(w)) continue;
    if (/^(январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)/.test(w)) continue;
    const st = stemRu(w);
    if (opWords.has(st)) continue;
    if (namedVolcanoes(w).length > 0) continue;
    if (!hay.some((h) => h.includes(` ${st}`))) continue;
    if (!out.includes(st)) out.push(st);
  }
  return out;
}

function tourHasStems(tour: CatalogTour, stems: readonly string[]): boolean {
  const h = ` ${wordsIn(tourText(tour)).join(' ')} `;
  return stems.every((st) => h.includes(` ${st}`));
}

function tourUrl(tour: CatalogTour): string {
  return `${SITE}${tourPath({ id: tour.id, slug: tour.slug })}`;
}

function endSentence(price: string): string {
  return /[.!?…]$/.test(price) ? price : `${price}.`;
}

const BUTTON_MAX = 64;

/**
 * Подпись кнопки читает человек: цена — как в карточке, без указания модели
 * (прежде на кнопку уходил обрубок «…не называй её ценой с че…», находка 24.10).
 * Не влезает — укорачивается название, а не цена: обрывок фразы про цену
 * хуже короткого названия, карточка по кнопке назовёт его целиком.
 */
function buttonLabel(tour: CatalogTour): string {
  const price = touristPrice(tour).replace(' (за что назначена цена — не записано)', ', за что — не записано');
  const room = BUTTON_MAX - price.length - 3;
  const title = tour.title.length <= room
    ? tour.title
    : `${tour.title.slice(0, Math.max(room - 1, 1)).trimEnd()}…`;
  const raw = `${title} · ${price}`;
  return raw.length <= BUTTON_MAX ? raw : `${raw.slice(0, BUTTON_MAX - 1)}…`;
}

const EMPTY: CatalogFacts = { note: '', html: '' };

export interface PickedTours {
  kind: 'not_tour' | 'unread' | 'none' | 'list';
  /** Что сказать, когда списка нет. */
  line: string;
  tours: CatalogTour[];
  unnamedMore: number;
  window: DateWindow | null;
  /** Подпись окна или «сегодня, …». Именительный: «зима 2026–2027». */
  windowLabel: string | null;
  /**
   * Туры того же запроса, чей сезон не пересекает окно, ближайшие по датам.
   * Доступными в окне их не называют: в строке — фактический сезон и карточка.
   */
  nearest: CatalogTour[];
}

function onSite(tour: CatalogTour, now: Date): boolean {
  if (!tour.operator_slug) return true;
  return !rentalHiddenOnSite(tour.operator_slug, now);
}

const NEAREST_CAP = 3;

function dayStamp(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
}

/** Сутки от сезона до окна, если они не пересекаются. Дат нет — null, не «рядом». */
function daysOutside(tour: CatalogTour, window: DateWindow): number | null {
  const start = parseIsoDate(tour.season_start);
  const end = parseIsoDate(tour.season_end);
  if (!start || !end) return null;
  if (start <= window.end && window.start <= end) return 0;
  if (end < window.start) return Math.round((dayStamp(window.start) - dayStamp(end)) / 86_400_000);
  if (start > window.end) return Math.round((dayStamp(start) - dayStamp(window.end)) / 86_400_000);
  return null;
}

function nearestOutside(tours: readonly CatalogTour[], window: DateWindow): CatalogTour[] {
  return tours
    .map((tour) => ({ tour, dist: daysOutside(tour, window) }))
    .filter((row): row is { tour: CatalogTour; dist: number } => row.dist !== null && row.dist > 0)
    .sort((a, b) => a.dist - b.dist || a.tour.id - b.tour.id)
    .slice(0, NEAREST_CAP)
    .map((row) => row.tour);
}

function nearestSentence(tours: readonly CatalogTour[]): string {
  if (tours.length === 0) return '';
  const bits = tours.map((tour) => `«${tour.title}»${tour.operator_name ? ` — ${tour.operator_name}` : ''} — ${seasonPhrase(tour)} — ${tourUrl(tour)}`);
  return `Ближайшие по сезону в это окно не попадают: ${bits.join('; ')}. Доступными в названное окно их не называю.`;
}

/**
 * Туры, которые можно назвать доступными на этот вопрос.
 * Сезон без пересечения с окном (или с сегодняшним днём) в список не входит.
 * Партнёр на паузе проката из источников убран.
 */
export function pickToursForAnswer(
  question: string,
  loaded: { ok: true; tours: CatalogTour[]; complete?: boolean } | { ok: false },
  now: Date = new Date(),
): PickedTours {
  const empty: PickedTours = { kind: 'not_tour', line: '', tours: [], unnamedMore: 0, window: null, windowLabel: null, nearest: [] };
  if (!wantsTourCards(question)) return empty;
  if (!loaded.ok) {
    if (!insistsOnTours(question)) return empty;
    return {
      ...empty,
      kind: 'unread',
      line: 'Каталог туров сейчас не прочитан. Цены и названия туров не называю — их не из чего взять.',
    };
  }
  const window = questionWindow(question, now);
  const today = calendarDay(now);
  const lookup = showcaseLookup(question);
  const onSiteTours = loaded.tours.filter((tour) => onSite(tour, now));
  // Компания и место из вопроса (#3494, 14.12): список витрины сужается до
  // туров названной компании и до туров, где названо место вопроса.
  const operator = askedOperator(question, onSiteTours);
  const placeWords = lookup.kind === 'general' ? askedPlaceWords(question, onSiteTours, operator) : [];
  const matched = selectTours(question, onSiteTours)
    .filter((tour) => operator === null || tour.operator_name === operator)
    .filter((tour) => placeWords.length === 0 || tourHasStems(tour, placeWords));
  const narrowed = operator !== null || placeWords.length > 0;
  const sawAll = loaded.complete !== false;
  if ((lookup.kind !== 'general' || narrowed) && matched.length === 0 && loaded.tours.length > 0) {
    if (!sawAll) return empty;
    if (narrowed) {
      const who = operator ? ` у «${operator}»` : '';
      return { ...empty, kind: 'none', line: `В каталоге Ведара нет тура по этому запросу${who}. Тур другой компании или другого места вместо него не называю и цену не выдумываю.` };
    }
    const line = lookup.kind === 'volcano'
      ? 'В каталоге Ведара нет живого тура к этому вулкану. Тур к другому вулкану вместо него не называю и цену не выдумываю.'
      : 'В каталоге Ведара нет живого тура этого вида. Чужой тур вместо него не называю и цену не выдумываю.';
    return { ...empty, kind: 'none', line };
  }
  const poolTours = matched;
  const days = askedDays(question);
  const byDuration = poolTours.filter((tour) => durationMatches(tour, days));
  const source = byDuration.length > 0 ? byDuration : poolTours;
  const running = source.filter((tour) => (
    window
      ? overlapsWindow(tour.season_start, tour.season_end, window)
      : coversDay(tour.season_start, tour.season_end, today.iso)
  ));
  const windowLabel = window?.label ?? `сегодня, ${ruDate(today.iso) ?? today.iso}`;
  if (running.length === 0) {
    if (!insistsOnTours(question) && lookup.kind === 'general' && !window) return empty;
    const when = window
      ? `На ${seasonAccusative(window.label)} (${ruDate(window.start) ?? window.start} — ${ruDate(window.end) ?? window.end}) в каталоге нет тура, который идёт.`
      : `На сегодня (${ruDate(today.iso) ?? today.iso}) в каталоге нет тура, который идёт.`;
    // Без окна (судит «сегодня») ближайшие по сезону тоже называются (#3494,
    // 14.12): «Есть тур на Толбачик дешевле 70 000?» в декабре получал
    // «нет тура, который идёт. Цену не называю», хотя тур за 60 000 ₽ есть —
    // его сезон лето 2027.
    const span: DateWindow = window ?? { start: today.iso, end: today.iso, label: 'сегодня' };
    const nearest = nearestOutside(source, span);
    const undated = source.filter((tour) => daysOutside(tour, span) === null);
    // Туры без записанного сезона тоже называются с ценой (#3494): иначе
    // «Цену не называю» скрывал туры, которые в каталоге есть.
    const undatedNote = undated.length > 0
      ? `Сезон в каталоге не записан у туров: ${undated.slice(0, NEAREST_CAP).map((tour) => `«${tour.title}»${tour.operator_name ? ` — ${tour.operator_name}` : ''} — ${tourUrl(tour)}`).join('; ')}. Идущими их не называю.`
      : '';
    const aside = [nearestSentence(nearest), undatedNote].filter(Boolean).join(' ');
    return {
      ...empty,
      kind: 'none',
      line: `${when} Заезд другого года доступным не называю. Цену не называю.${aside ? ` ${aside}` : ''}`,
      window,
      windowLabel,
      nearest,
    };
  }
  const tours = running.slice(0, NAMED_TOUR_CAP);
  return {
    kind: 'list',
    line: '',
    tours,
    unnamedMore: running.length - tours.length,
    window,
    windowLabel,
    nearest: [],
  };
}

/** Вопрос именно к витрине: пустой каталог надо сказать, а не промолчать. */
function insistsOnTours(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  return isSightseeingQuestion(t)
    || /подобрать тур|покажи\s+тур|какие\s+тур|(?<![а-яе])тур(ы|ов|а|е|у)?(?![а-яе])/.test(t);
}

export function catalogFacts(
  question: string,
  loaded: { ok: true; tours: CatalogTour[]; complete?: boolean } | { ok: false },
  now: Date = new Date(),
): CatalogFacts {
  const picked = pickToursForAnswer(question, loaded, now);
  if (picked.kind === 'not_tour') return EMPTY;
  if (picked.kind !== 'list') return { note: picked.line, html: picked.line };
  const show = picked.tours;
  const months = picked.window ? askedMonths(question) : null;
  const window = picked.window;
  const when = picked.windowLabel
    ? `Вопрос про ${seasonAccusative(picked.windowLabel)}.`
    : 'Месяц в вопросе не назван. Называю только туры, чей сезон идёт сегодня.';
  const rows = show.map((tour) => {
    const windowNote = modelWindow(missedMonths(tour, months, window));
    return `«${tour.title}»${tour.operator_name ? ` (${tour.operator_name})` : ''}: ${daysPhrase(tour)}, ${seasonPhrase(tour)}, ${endSentence(priceForAgentOrSay(tour.base_price, tour.price_unit))} Карточка: ${tourUrl(tour)}.${windowNote}`;
  });
  const more = picked.unnamedMore > 0
    ? `Ещё ${picked.unnamedMore} на эти даты в каталоге. Названия и цены здесь не повторяю.`
    : '';
  const note = [
    'ФАКТЫ КАТАЛОГА НА ЭТОТ ВОПРОС. Цену, название и даты бери только отсюда. Чего нет в списке — не называй. Заезд вне этого окна доступным не называй.',
    when,
    ...rows,
    more,
  ].filter(Boolean).join('\n');

  const htmlRows = show.map((tour) => {
    const aside = humanWindow(missedMonths(tour, months, window));
    // Компания — у каждого тура: туры к одному месту продают разные компании (29.10).
    const company = tour.operator_name ? ` — ${escapeLine(tour.operator_name)}` : '';
    return `<a href="${tourUrl(tour)}">${escapeLine(tour.title)}</a>${company} — ${escapeHtml(daysPhrase(tour))}, ${escapeHtml(seasonPhrase(tour))}, ${escapeHtml(endSentence(touristPrice(tour)))}${aside ? ` ${escapeHtml(aside)}` : ''}`;
  });
  // Правило порядка названо и в кнопке «Туры» (§0, ревью 29.10).
  const order = show.length > 1 || picked.unnamedMore > 0 ? [`<i>${escapeHtml(OFFER_ORDER_NOTE_SHORT_RU)}</i>`] : [];
  const html = [`<b>Из каталога Ведара</b>`, ...htmlRows, ...order].join('\n');
  const inline = {
    inline_keyboard: show.map((tour) => [{ text: buttonLabel(tour), url: tourUrl(tour) }]),
  };
  return { note, html, inline };
}

const SHOWCASE_SELECT = `SELECT ot.id, ot.slug, ot.title, ot.base_price, ot.price_unit, ot.multi_day_count,
              ot.activity_type, ot.location_name, LEFT(ot.description, 400) AS description,
              concat_ws(' ', ot.title, ot.location_name, coalesce(ot.description, '')) AS match_text,
              ot.season_start::text AS season_start, ot.season_end::text AS season_end,
              p.slug AS operator_slug, p.name AS operator_name,
              ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open,
              ot.main_place_id,
              (SELECT COALESCE(NULLIF(pl.slug, ''), pl.ark_id::text, pl.id)
                 FROM places pl
                WHERE pl.id = ot.main_place_id AND pl.is_visible = TRUE AND pl.merged_into_id IS NULL) AS main_place_ref
         FROM operator_tours ot
         JOIN partners p ON p.id = ot.operator_id
        WHERE ${publicTourSql('ot')}`;

/**
 * Запрос витрины: место и вид ищутся по всему каталогу. Порядка и среза в
 * SQL нет (слово владельца 29.10, «1в»): до 29.10 здесь стояли «многодневные
 * первыми, затем дешёвые» и срез 40 — порядок, которого турист не видел и
 * проверить не мог. Порядок задаёт правило 1в в loadShowcaseTours.
 */
export function showcaseQuery(question: string): { sql: string; params: unknown[] } {
  const lookup = showcaseLookup(question);
  if (lookup.kind === 'volcano') {
    return {
      sql: `${SHOWCASE_SELECT}
          AND translate(concat_ws(' ', ot.title, ot.location_name, coalesce(ot.description, '')), 'Ёё', 'Ее') ILIKE ANY($1::text[])`,
      params: [lookup.patterns],
    };
  }
  if (lookup.kind === 'activity') {
    return {
      sql: `${SHOWCASE_SELECT}
          AND (ot.activity_type = $1 OR translate(ot.title, 'Ёё', 'Ее') ILIKE $2)`,
      params: [lookup.type, `%${lookup.word}%`],
    };
  }
  return { sql: SHOWCASE_SELECT, params: [] };
}

export async function loadShowcaseTours(question = ''): Promise<{ ok: true; tours: CatalogTour[]; complete: boolean } | { ok: false }> {
  try {
    const { sql, params } = showcaseQuery(question);
    const { rows } = await pool.query<CatalogTour>(sql, params);
    // Среза нет — список полный всегда; порядок — правило 1в.
    const tours = orderOffersBy(rows, (t) => ({ id: t.id, nearestFreeDate: t.nearest_free_date ?? null, anyDayOpen: t.any_day_open ?? null }));
    return { ok: true, tours, complete: true };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    console.error('[tourist-tours] каталог не прочитан', code ? `SQLSTATE ${code}` : (err instanceof Error ? err.message.slice(0, 200) : 'нет SQLSTATE'));
    return { ok: false };
  }
}
