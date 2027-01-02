/**
 * get_tour_availability — свободные даты и места конкретного тура.
 *
 * Один мозг — два протокола: инструмент живёт в реестре Кузьмича и через него
 * же отдаётся публичному MCP (Эволюция 3.0, п.4 — MCP-бронирование, владелец
 * 08.08: «делай»). Занятость — ТОЛЬКО из fetchAvailabilityForTour (движок
 * планера, реальные брони) — тот же расчёт, что у гейта брони и share-API
 * плана. Свой SQL по tour_availability здесь запрещён: разойдётся с гейтом,
 * и агент пообещает места, по которым бронь отклонят.
 */

import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { howConfirmedFor } from '@/lib/bookings/how-confirmed';
import { tourKeepsSchedule } from '@/lib/seat-requests/service';
import { getPublicBaseUrl } from '@/lib/config';
import { tourPath } from '@/lib/tours/tour-url';
import { tourRequestHref } from '@/lib/booking/request-prefill';
import { createPlannerCache, fetchAvailabilityForTour } from '@/lib/planner';
import { priceForAgent, priceWithUnitWords } from '@/lib/tours/price-label';
import { containsPattern, escapeLike } from '@/lib/db/like';
import { firstOfferDay, LAST_OFFER_HOUR } from '@/lib/dates/first-offer-day';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { PriceTierMissError } from '@/lib/tours/price-tiers';
import { honestTourPrice, loadPricingContext, composeHonestPrice } from '@/lib/tours/honest-price';
import { dateInWindow, pastSeasonAgentWords, requestWindow, seasonWindowView, windowLabel, type RequestWindow } from '@/lib/tours/request-window';
import { acceptableRequestDate } from '@/lib/booking/date-param';
import { SEASON_NOT_RECORDED } from '@/lib/tours/season-words';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql, anyDayLine, scheduleKindOf } from '@/lib/tours/schedule-kind';
import { orderOffersBy } from '@/lib/tours/offer-order';
import { loadPlaceOffersForTour } from '@/lib/places/place-tours';
import { ruPlacePath } from '@/lib/zh/pages';
import { plural } from '@/lib/home/data-freshness';
import { operatorPagePath } from '@/lib/operators/page-link';
import { ACTIVITY_ALIASES, ACTIVITY_LABELS, activityLabel } from '@/lib/tours/labels';
import { typeMatches } from '@/lib/kuzmich/tour-filter';
import { stemRu } from '@/lib/search/query-words';
import { GROUP_TOTAL_EXCLUDES_SENTENCE, groupTotalLabel, type GroupTotal } from '@/lib/tours/group-total';
import { datesClosedByPlatform } from '@/lib/tours/date-closure';
import { tourDurationDays } from '@/lib/bookings/duration';
import { loadClosedDays, tripEnd, tripHitsClosed } from '@/lib/tours/closed-days';
import { readCalendarDate, type CalendarDateRead } from '@/lib/analytics/kamchatka-day';
import { McpUserError } from '@/lib/mcp/jsonrpc';
import { loadTourGroupFacts, shortDateOutcome } from '@/lib/mcp/booking-capacity';
import { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_NO_PEOPLE_NOTE, VEDAR_SEATS_SHORT_NOTE, VEDAR_SEATS_TAG, groupDateForAgent, seatsForAgent as seatsForAgentOriginal } from '@/lib/tours/seats-origin';
import { isPublicTourOutput } from '@/lib/mcp/public-tour-output';

export { groupTotalLabel, type GroupTotal } from '@/lib/tours/group-total';

function seatsForAgent(remaining: number, vedar: boolean | null | undefined): string {
  if (isPublicTourOutput() && vedar !== true) return remaining > 0 ? 'есть места' : 'нет мест';
  return seatsForAgentOriginal(remaining, vedar);
}

export interface ResolvedTour {
  id: number;
  title: string;
  operator_id: string | null;
  /** Адрес карточки (ЧПУ, 1114). NULL — только по числу. */
  slug?: string | null;
  base_price: number | null;
  /** За что назначена цена; null — не записано. */
  price_unit: string | null;
  /** Длительность — для цены «за человека в день» (tourDurationDays). */
  multi_day_count?: number | null;
  duration_hours?: number | null;
  /** Сезон — окно дат без календаря (lib/tours/request-window). */
  duration_type?: string | null;
  season_start?: string | null;
  season_end?: string | null;
  /** Как тур выезжает (`schedule_kind`, 1457): `any_day` — любой день сезона. */
  schedule_kind?: string | null;
}

/**
 * Тур по названию, ключевому слову, номеру или имени продавца — один резолвер
 * для get_tour_details, get_tour_availability, create_booking_request, handoff
 * и брони в мессенджере. Только тур на витрине (publicTourSql): черновик
 * оператора (is_published = false) через MCP не находился бы ни картой, ни
 * заявкой. Отказ базы — исключение (с логом), а не «тура нет» (§4.0).
 *
 * Ранг совпадения названия (17.10): точное название → начинается с запроса →
 * содержит запрос → совпало только описание, вид или место. «Долина гейзеров
 * (вертолёт)» начинается с запроса и обходит «Дачные источники (Малая Долина
 * гейзеров)».
 *
 * Несколько предложений (слово владельца 29.10, «1в 2б 3 да»). До 29.10 при
 * равном ранге побеждало короче название, затем самый дешёвый — и заявка
 * «на Горелый» уходила той компании, чьё название короче. Выбор продавца по
 * длине строки — ровно то, чего правило 1в не допускает. Исходы:
 *   - `one` — лучший ранг у туров одной компании: продавец ясен, тур внутри
 *     компании — первый по правилу 1в (lib/tours/offer-order);
 *   - `ambiguous` — лучший ранг у туров двух и более компаний: инструмент,
 *     который пишет (заявка), не выбирает продавца за человека, а называет
 *     всех в порядке правила и просит номер тура;
 *   - `weak` — ни у одного тура нет всех слов запроса (ниже);
 *   - `seller` — запрос назвал продавца, а не тур (ниже);
 *   - `none` — такого тура нет.
 *
 * ── Имя продавца и частичное совпадение (ловушка MCP 29.10, name-search) ──
 *
 * Резолвер не знал имён продавцов. get_tour_details на фамилию гида или на
 * отличительное слово из имени компании отвечал «тура нет», хотя get_tours в
 * ту же минуту отдавал их туры. А на полное имя компании из двух слов —
 * «подходят туры 2 компаний» и ни одного её тура: запасной путь по основам
 * пропускал тур, если совпала ЛЮБАЯ одна основа из N, и общее слово имени
 * («Камчатка») находило чужие туры. Будь компания одна — исход `one`, и
 * create_booking_request писал заявку с телефоном человека продавцу, которого
 * тот не называл.
 *
 * Теперь:
 *   - запасной путь по основам: лучший ранг покрывает НЕ все значимые основы
 *     запроса — исход `weak`, а не `one`, при любом числе компаний; пишущий
 *     инструмент по нему заявку не создаёт. Кандидат держится за слово в
 *     названии или месте, а покрытие считается по тем же четырём полям, где
 *     ищет фраза (название, место, описание, вид): слово из описания тура —
 *     совпавшее, а не «не найдено». Ответ различает три рода слов: совпавшие
 *     у туров списка, те, что есть только в других турах, и те, которых нет
 *     ни в одном туре, найденном по остальным словам (ревью 29.10);
 *   - «ё» и «е» — одна буква и в базе, и в запросе (yo/noYo): «облет»
 *     находит «Облёт», «Толмачёва» — «Толмачева». Пока покрытие всех слов
 *     обязательно, слово с «ё» иначе не засчитывалось бы никогда;
 *   - продавец по вхождению имени (matchSellerName): в запросе есть слова
 *     имени живого продавца — в любом порядке и падеже, той же нормализацией,
 *     что у tourQueryStems. Продавец — партнёр хотя бы с одним туром на
 *     витрине (тот же шлюз): туроператор или гид с авторскими турами; одни
 *     черновики продавцом не делают;
 *   - продавцом запрос считается только по ОТЛИЧИТЕЛЬНОМУ слову имени: такому,
 *     которого нет в названии, описании, виде и месте живых туров других
 *     компаний; не проверилось — не отличительное (§4.0). Остаток запроса
 *     ищется среди его туров — фразой (и видом отдыха, если остаток его
 *     называет словами: «вертолёт» — helicopter), затем основами по одной во
 *     всех четырёх полях:
 *       · остатка нет — `seller`: его туры по правилу 1в и его страница;
 *       · ровно один его тур на лучшем ранге — `one` (только при полном имени);
 *       · несколько — `seller` со списком этих туров: первый по 1в выбрал бы
 *         тур за человека, а в записи — тем более (ревью 29.10);
 *       · не нашёлся — `seller` со всеми его турами и словами «по словам «X»
 *         совпадений не нашлось»: это поиск по словам, а не «такого тура нет»;
 *   - часть имени (одно слово: фамилия или имя гида, слово из названия
 *     компании) — продавец, но запрос может быть и не о нём: исхода `one` тогда
 *     нет вовсе, а при остатке рядом идут туры других компаний по остатку —
 *     оба списка, выбирает человек. «Ольховый с Саввой» — не заявка гиду
 *     Савве: Ольховый мог быть и у другой компании;
 *   - имя из одних общих слов («Северная Рыбалка») продавца не поднимает (§0).
 *     Запрос — это имя целиком и больше ничего: `seller` с основой `words` —
 *     туры ВСЕХ компаний по словам запроса одним правилом, а продавец только
 *     назван со ссылкой на свою страницу; заявки нет — человек мог назвать и
 *     компанию. Есть другие слова или только часть такого имени — продавца в
 *     ответе нет, поиск идёт как без него;
 *   - точное название тура сильнее всего: его имя продавца не перебивает.
 *     Фраза внутри названия (ранги 1–2) уступает только отличительному имени
 *     — тогда все такие туры и так его (слова нет ни у кого другого), и ответ
 *     — его список, а не первый тур: слово имени в скобках своего же тура
 *     (имя гостиницы, например) — не выбор тура. Имя из общих слов ответ по
 *     названию не меняет: туры, где фраза стоит в названии, называются как
 *     раньше, без строки о продавце.
 */

/** «ё» и «е» — одна буква: колонка без «ё» (запрос — через noYo). */
function yo(col: string): string {
  return `translate(${col}, 'Ёё', 'Ее')`;
}

/** Текст запроса без «ё»: сравнивается с колонками через yo(). */
function noYo(s: string): string {
  return s.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

const TITLE_RANK_SQL = `(CASE WHEN lower(${yo('ot.title')}) = lower($2) THEN 0 WHEN ${yo('ot.title')} ILIKE $3 THEN 1 WHEN ${yo('ot.title')} ILIKE $1 THEN 2 ELSE 3 END)`;

/** Колонки кандидата: тур, продавец, главное место (если видимо) и ближайшая свободная дата. */
const CANDIDATE_COLUMNS = `ot.id, ot.title, ot.operator_id, ot.base_price, ot.price_unit, ot.slug,
       ot.multi_day_count, ot.duration_hours, ot.duration_type,
       ot.season_start::text AS season_start, ot.season_end::text AS season_end,
       ot.schedule_kind,
       ot.main_place_id,
       p.name AS operator_name,
       pl.name AS place_name, pl.slug AS place_slug, pl.ark_id::text AS place_ark_id,
       ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open`;

/** Откуда и шлюз витрины — одной строкой: запрос кандидатов без шлюза не собрать. */
const CANDIDATE_FROM = `FROM operator_tours ot
  LEFT JOIN partners p ON p.id = ot.operator_id
  LEFT JOIN places pl ON pl.id = ot.main_place_id AND pl.is_visible = TRUE AND pl.merged_into_id IS NULL
 WHERE ${publicTourSql('ot')}`;

function startsPattern(q: string): string {
  return `${escapeLike(q)}%`;
}

/** Слово текста: как написано и нормализованное (нижний регистр, ё → е). */
interface TextWord {
  raw: string;
  norm: string;
}

/** Слова текста; граница — всё, что не буква и не цифра (кавычки, дефис, скобки). */
function wordsOf(text: string): TextWord[] {
  return text.split(/[^a-zA-Zа-яА-ЯёЁ0-9]+/).filter(Boolean)
    .map((raw) => ({ raw, norm: raw.toLowerCase().replace(/ё/g, 'е') }));
}

/** Основа слова: без двух последних букв у длинных, не короче четырёх — общее правило ПОИСКА (lib/search/query-words). */
const stemOf = stemRu;

/**
 * Служебные слова — не тур и не имя: «туры Тихой Заимки» — запрос о
 * продавце без остатка, «гид Кедровец» — тоже. В покрытии слов запасного
 * пути они не требуются: «туры Толбачик» не становится частичным совпадением
 * из-за того, что слова «туры» нет в названии.
 */
const FILLER_WORDS = new Set([
  'тур', 'туры', 'тура', 'туров', 'туру', 'туром', 'турах',
  'экскурсия', 'экскурсии', 'экскурсию', 'экскурсией', 'экскурсий',
  'гид', 'гида', 'гиду', 'гидом', 'гиде',
  'компания', 'компании', 'компанию', 'компанией',
  'оператор', 'оператора', 'оператору', 'оператором', 'туроператор', 'туроператора',
  'продавец', 'продавца', 'хочу', 'хотим', 'нужен', 'нужна', 'нужно', 'интересует',
  'покажи', 'расскажи', 'какие', 'какой', 'есть', 'весь', 'все', 'всех',
  'от', 'у', 'к', 'в', 'на', 'с', 'со', 'по', 'из', 'и', 'про', 'для',
  'tour', 'tours', 'guide', 'company', 'operator',
]);

interface StemWord {
  stem: string;
  /** Слово запроса, как написано: для ответа «совпали только слова …». */
  word: string;
  filler: boolean;
}

/** Значимые слова запроса (от 4 букв) с основами, без повторов основы, не больше пяти. */
function queryStemWords(q: string): StemWord[] {
  const out: StemWord[] = [];
  for (const w of wordsOf(q)) {
    if (w.norm.length < 4) continue;
    const stem = stemOf(w.norm);
    if (!out.some((s) => s.stem === stem)) out.push({ stem, word: w.raw, filler: FILLER_WORDS.has(w.norm) });
  }
  return out.slice(0, 5);
}

/** Основы значимых слов запроса (от 4 букв), не больше пяти. */
export function tourQueryStems(q: string): string[] {
  return queryStemWords(q).map((s) => s.stem);
}

function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Окончание из одних букв словоизменения («ой», «ая», «ов», «ем»): «Тихой» и «Тихая» — одно слово. */
const INFLECTION_TAIL = /^[аяоеиыуюйьмхв]{0,3}$/;

/**
 * Одно ли это слово в разных падежах (слова нормализованы): «Кедровца» и
 * «Кедровец», «Кедровцем» и «Кедровец» (беглая гласная), «Заимкой» и
 * «Заимка», «Тихой» и «Тихая», «вулканы» и «вулканов». Совпадение — одно из
 * четырёх: основы равны; каждое слово начинается с основы другого; общее
 * начало от пяти букв, и разнятся не больше трёх последних букв длинного
 * слова; общее начало от трёх букв, а дальше у обоих — только окончание.
 * «Рыбака» — не «рыбалка», «брусника» — не «Брусничкин», «сопка» — не
 * «сопло». Похожести и триграмм нет намеренно: у тёзок они совпадают.
 */
export function sameWord(a: string, b: string): boolean {
  const sa = stemOf(a);
  const sb = stemOf(b);
  if (sa === sb) return true;
  if (a.startsWith(sb) && b.startsWith(sa)) return true;
  const common = commonPrefixLength(a, b);
  if (common >= 5 && common >= Math.max(a.length, b.length) - 3) return true;
  return common >= 3 && INFLECTION_TAIL.test(a.slice(common)) && INFLECTION_TAIL.test(b.slice(common));
}

/** Общее начало двух совпавших слов, не длиннее короткой основы: им ищется слово у других компаний. */
function sharedKey(a: string, b: string): string {
  return a.slice(0, Math.min(commonPrefixLength(a, b), stemOf(a).length, stemOf(b).length));
}

export interface SellerNameMatch {
  /** full — в запросе все значимые слова имени; partial — только часть. */
  coverage: 'full' | 'partial';
  /** Общее начало каждого совпавшего слова имени со словом запроса: им судится отличительность. */
  keys: string[];
  /** Номера слов запроса, покрывших имя: остаток запроса считается без них. */
  used: number[];
}

/**
 * Есть ли в запросе имя продавца. Значимые слова имени — от четырёх букв, без
 * служебных («ООО», «ИП» короче и отпадают сами); нет таких — имени не
 * сопоставить, null. Порядок слов и падеж не важны.
 */
export function matchSellerName(query: string, name: string | null | undefined): SellerNameMatch | null {
  if (typeof name !== 'string') return null;
  const nameWords: string[] = [];
  for (const w of wordsOf(name)) {
    if (w.norm.length >= 4 && !FILLER_WORDS.has(w.norm) && !nameWords.includes(w.norm)) nameWords.push(w.norm);
  }
  if (nameWords.length === 0) return null;
  const queryWords = wordsOf(query);
  const keys: string[] = [];
  const used: number[] = [];
  for (const n of nameWords) {
    const i = queryWords.findIndex((w) => w.norm.length >= 4 && !FILLER_WORDS.has(w.norm) && sameWord(w.norm, n));
    if (i < 0) continue;
    keys.push(sharedKey(queryWords[i].norm, n));
    if (!used.includes(i)) used.push(i);
  }
  if (keys.length === 0) return null;
  return { coverage: keys.length === nameWords.length ? 'full' : 'partial', keys, used };
}

/**
 * Остаток запроса без слов имени продавца и служебных слов; короткие слова по
 * краям («у», «от») отрезаются. Нет ничего от четырёх букв — остатка нет.
 */
export function queryRemainder(query: string, used: readonly number[]): string | null {
  const rest = wordsOf(query).filter((w, i) => !used.includes(i) && !FILLER_WORDS.has(w.norm));
  let s = 0;
  let e = rest.length;
  while (s < e && rest[s].norm.length < 4) s++;
  while (e > s && rest[e - 1].norm.length < 4) e--;
  return e > s ? rest.slice(s, e).map((w) => w.raw).join(' ') : null;
}

/** Слова продавца в единственном числе: «компании X», «оператора X». Множественное («операторы») — общий вопрос. */
const SELLER_MARKERS = new Set([
  'компания', 'компании', 'компанию', 'компанией', 'оператор', 'оператора', 'оператору', 'оператором',
  'туроператор', 'туроператора', 'туроператору', 'туроператором', 'фирма', 'фирмы', 'фирму', 'фирмой',
  'агентство', 'агентства', 'агентству', 'агентством',
]);

/**
 * Названо ли имя продавца ЯВНО: в кавычках, где кроме имени ничего нет
 * («Покажи туры «Края Вулканов»»), или сразу после слова продавца в
 * единственном числе («туры компании Край Вулканов»). Имя из общих слов без
 * таких примет — то ли продавец, то ли «Камчатка — край вулканов» (§0, ревью
 * 29.10), и явным не считается.
 */
export function namesSellerExplicitly(text: string, name: string | null | undefined): boolean {
  if (typeof name !== 'string' || !text) return false;
  for (const m of text.matchAll(/[«"„“]([^«»"„“”]{1,80})[»"“”]/g)) {
    const seg = m[1];
    const hit = matchSellerName(seg, name);
    if (hit?.coverage === 'full' && queryRemainder(seg, hit.used) === null) return true;
  }
  const words = wordsOf(text);
  const nameLen = wordsOf(name).filter((w) => w.norm.length >= 4 && !FILLER_WORDS.has(w.norm)).length;
  if (nameLen === 0) return false;
  for (let i = 0; i < words.length - 1; i++) {
    if (!SELLER_MARKERS.has(words[i].norm)) continue;
    const after = words.slice(i + 1, i + 1 + nameLen).map((w) => w.raw).join(' ');
    if (matchSellerName(after, name)?.coverage === 'full') return true;
  }
  return false;
}

/** Главное место тура, если оно записано и видимо. */
export interface CandidatePlace {
  id: string;
  name: string;
  slug: string | null;
  ark_id: string | null;
}

export interface TourCandidate extends ResolvedTour {
  /** Витринное имя продавца (partners.name); null — не прочитано. */
  operator_name: string | null;
  main_place_id: string | null;
  /** Главное место, если записано и видимо; иначе null. */
  place: CandidatePlace | null;
  /** Ближайшая дата со свободными местами (lib/tours/nearest-free-date). */
  nearest_free_date: string | null;
  /** Тур «в любой день сезона» открыт сейчас (lib/tours/schedule-kind). */
  any_day_open: boolean | null;
}

/** Продавец, найденный по имени: для подписи и ссылки на его страницу. */
export interface SellerMatch {
  id: string;
  name: string;
  /** partners.category: 'guide' — «гид», иначе «компания». */
  category: string | null;
  slug: string | null;
  is_public: boolean | null;
}

/** Как слова запроса разошлись по турам, когда тура со всеми словами нет. */
export interface WordsSplit {
  /** Совпали у туров списка (лучшего ранга). */
  matched: string[];
  /** Есть только в других турах — без слов из matched. */
  apart: string[];
  /** Нет ни в одном туре, найденном по остальным словам. */
  missing: string[];
}

export type TourChoice =
  | { kind: 'one'; tour: TourCandidate }
  | { kind: 'ambiguous'; candidates: TourCandidate[] }
  /** Ни у одного тура нет всех значимых слов запроса; candidates — туры лучшего ранга. */
  | ({ kind: 'weak'; candidates: TourCandidate[] } & WordsSplit)
  | {
      kind: 'seller';
      sellers: SellerMatch[];
      /**
       * own — имя отличительное: tours — туры названного продавца (все или
       * совпавшие с остатком запроса). words — имя из одних общих слов, и
       * запрос — это имя целиком: tours — туры ВСЕХ компаний по словам
       * запроса одним правилом, продавец только назван со своей страницей.
       */
      basis: 'own' | 'words';
      tours: TourCandidate[];
      /** own: совпала только часть имени — запрос может быть и не о продавце. */
      partialName: boolean;
      /** own: остаток запроса после имени и нашёлся ли он среди туров продавца (found — tours сужен до совпавших). */
      rest: { text: string; found: boolean } | null;
      /** own, часть имени с остатком: туры других компаний по остатку (partial — совпала часть его слов). */
      others: { tours: TourCandidate[]; partial: boolean } | null;
      /** words: тура со всеми словами нет — как слова разошлись; иначе null. */
      words: WordsSplit | null;
      /**
       * own: имя продавца из одних общих слов, но названо явно — в кавычках
       * или после «компании», «оператора» (namesSellerExplicitly). Туры — его,
       * а ответ говорит, что имя общее и где туры всех компаний по этим словам.
       */
      generalName?: boolean;
    }
  | { kind: 'none' };

export type SellerChoice = Extract<TourChoice, { kind: 'seller' }>;
export type WeakChoice = Extract<TourChoice, { kind: 'weak' }>;

interface CandidateRow {
  id: number | string;
  title: string;
  operator_id: string | null;
  base_price: number | string | null;
  price_unit: string | null;
  slug: string | null;
  multi_day_count: number | null;
  duration_hours: number | string | null;
  duration_type: string | null;
  season_start: string | null;
  season_end: string | null;
  schedule_kind?: string | null;
  main_place_id: string | null;
  operator_name: string | null;
  place_name: string | null;
  place_slug: string | null;
  place_ark_id: string | null;
  nearest_free_date: string | null;
  any_day_open: boolean | null;
  /** Ранг: меньше — лучше. */
  rank?: number | string | null;
  /** Запасной путь: есть ли каждая основа запроса в названии, месте, описании или виде (по порядку основ). */
  stem_hits?: boolean[] | null;
  /** Запасной путь: есть ли каждая основа в названии или месте. */
  stem_title_hits?: boolean[] | null;
}

function toCandidate(r: CandidateRow): TourCandidate {
  const placeId = typeof r.main_place_id === 'string' && r.main_place_id !== '' ? r.main_place_id : null;
  return {
    id: Number(r.id),
    title: String(r.title ?? ''),
    operator_id: r.operator_id ?? null,
    slug: r.slug ?? null,
    base_price: r.base_price == null ? null : Number(r.base_price),
    price_unit: r.price_unit ?? null,
    multi_day_count: r.multi_day_count ?? null,
    duration_hours: r.duration_hours == null ? null : Number(r.duration_hours),
    duration_type: r.duration_type ?? null,
    season_start: r.season_start ?? null,
    season_end: r.season_end ?? null,
    schedule_kind: r.schedule_kind ?? null,
    operator_name: r.operator_name ?? null,
    main_place_id: placeId,
    place: placeId && r.place_name
      ? { id: placeId, name: r.place_name, slug: r.place_slug ?? null, ark_id: r.place_ark_id ?? null }
      : null,
    nearest_free_date: r.nearest_free_date ?? null,
    any_day_open: typeof r.any_day_open === 'boolean' ? r.any_day_open : null,
  };
}

/** Ключ компании: продавец; тур без продавца — сам себе компания. */
function companyKey(t: TourCandidate): string {
  return t.operator_id ?? `tour:${t.id}`;
}

const byOfferOrder = (t: TourCandidate) => ({ id: t.id, nearestFreeDate: t.nearest_free_date, anyDayOpen: t.any_day_open ?? null });

/** Кандидаты лучшего ранга — по правилу 1в: тот же порядок, что у витрин. */
function bestCandidates(rows: CandidateRow[], rankOf: (r: CandidateRow) => number): TourCandidate[] {
  if (rows.length === 0) return [];
  const best = Math.min(...rows.map(rankOf));
  return orderOffersBy(rows.filter((r) => rankOf(r) === best).map(toCandidate), byOfferOrder);
}

/**
 * Из строк лучшего ранга — исход. Порядок кандидатов — правило 1в: тот же,
 * что у витрин, ничего не решает длина названия или цена.
 */
function choose(rows: CandidateRow[], rankOf: (r: CandidateRow) => number): TourChoice {
  const ordered = bestCandidates(rows, rankOf);
  if (ordered.length === 0) return { kind: 'none' };
  // Несколько туров — выбор за человеком, даже у одной компании: «рыбалка»
  // при трёх турах базы не должна молча становиться первым (экзамен 01.11).
  return ordered.length > 1 ? { kind: 'ambiguous', candidates: ordered } : { kind: 'one', tour: ordered[0] };
}

const phraseRank = (r: CandidateRow) => Number(r.rank ?? 3);

/** Круг поиска по продавцам: только их туры, все кроме их или вся витрина (null). */
type SellerScope = { only: string[] } | { except: string[] } | null;

function scopeClause(scope: SellerScope, n: number): { sql: string; params: unknown[] } {
  if (!scope) return { sql: '', params: [] };
  return 'only' in scope
    ? { sql: ` AND ot.operator_id = ANY($${n}::uuid[])`, params: [scope.only] }
    : { sql: ` AND (ot.operator_id IS NULL OR NOT (ot.operator_id = ANY($${n}::uuid[])))`, params: [scope.except] };
}

/**
 * Фраза целиком — в названии, описании, виде или месте; rank — ранг названия.
 * types — виды отдыха, которые фраза называет словами (только в кругу
 * продавца): тур такого вида — совпадение ранга 3, как фраза в описании.
 */
async function phraseRows(q: string, scope: SellerScope, types: readonly string[] = []): Promise<CandidateRow[]> {
  const nq = noYo(q);
  const params: unknown[] = [containsPattern(nq), nq, startsPattern(nq)];
  let byType = '';
  if (types.length > 0) {
    params.push([...types]);
    byType = ` OR ot.activity_type = ANY($${params.length}::text[])`;
  }
  const sc = scopeClause(scope, params.length + 1);
  const { rows } = await pool.query<CandidateRow>(
    `SELECT ${CANDIDATE_COLUMNS}, ${TITLE_RANK_SQL} AS rank ${CANDIDATE_FROM}
        AND (${yo('ot.title')} ILIKE $1 OR ${yo('ot.short_description')} ILIKE $1 OR ${yo('ot.activity_type')} ILIKE $1 OR ${yo('ot.location_name')} ILIKE $1${byType})${sc.sql}`,
    [...params, ...sc.params],
  );
  return rows;
}

interface Found {
  choice: TourChoice;
  /** Кандидаты лучшего ранга по правилу 1в (у `one` — все туры компании, а не первый). */
  candidates: TourCandidate[];
}

const NOTHING: Found = { choice: { kind: 'none' }, candidates: [] };

function fromPhrase(rows: CandidateRow[]): Found {
  return { choice: choose(rows, phraseRank), candidates: bestCandidates(rows, phraseRank) };
}

interface WordsMode {
  /** С какого числа значимых слов искать по основам. */
  minStems: number;
  /** Где должна стоять хоть одна основа, чтобы тур стал кандидатом: в названии или месте — или в любом из четырёх полей. */
  anchor: 'title' | 'any';
}

/** Общий путь: от двух слов (одно слово — дело фразы), кандидат держится за слово в названии или месте. */
const GENERAL_WORDS: WordsMode = { minStems: 2, anchor: 'title' };

/**
 * Запасной путь по основам: фраза целиком не нашлась («Авачинский
 * восхождение» — слова из перевода стоят не подряд). Отметки совпадений
 * ставит база по каждой основе — в четырёх полях фразы и отдельно в названии
 * и месте. Ранг: больше основ где угодно, при равенстве — больше в названии и
 * месте. Служебные слова («туры») ищутся, только если других нет.
 *
 * Лучший ранг покрывает не все основы — `weak`: частичное совпадение
 * «подходит» не называется, и заявка по нему не пишется (ловушка 29.10).
 * Слово, которого нет у туров списка, называется по правде: есть в других
 * турах или нет ни в одном найденном (ревью 29.10: «Толбачик» из запроса
 * «Курильское озеро Толбачик» звучал «не найдено» при пяти турах на Толбачик).
 */
async function wordsSearch(q: string, scope: SellerScope, mode: WordsMode = GENERAL_WORDS): Promise<Found | null> {
  const all = queryStemWords(q);
  if (all.length === 0 || all.length < mode.minStems) return null;
  const real = all.filter((s) => !s.filler);
  const stems = real.length > 0 ? real : all;
  const inTitle = (i: number) => `(${yo('ot.title')} ILIKE $${i + 1} OR ${yo('ot.location_name')} ILIKE $${i + 1})`;
  const anywhere = (i: number) => `(${inTitle(i)} OR ${yo('ot.short_description')} ILIKE $${i + 1} OR ${yo('ot.activity_type')} ILIKE $${i + 1})`;
  const each = (f: (i: number) => string, sep: string) => stems.map((_, i) => f(i)).join(sep);
  const sc = scopeClause(scope, stems.length + 1);
  const { rows } = await pool.query<CandidateRow>(
    `SELECT ${CANDIDATE_COLUMNS}, ARRAY[${each(anywhere, ', ')}] AS stem_hits, ARRAY[${each(inTitle, ', ')}] AS stem_title_hits ${CANDIDATE_FROM}
        AND (${each(mode.anchor === 'title' ? inTitle : anywhere, ' OR ')})${sc.sql}`,
    [...stems.map((s) => containsPattern(s.stem)), ...sc.params],
  );
  if (rows.length === 0) return NOTHING;
  // Совпадения считает база; строки без отметок ничего не покрывают — «не
  // знаю» не равно «совпало» (§4.0).
  const marks = (r: CandidateRow, col: 'stem_hits' | 'stem_title_hits') => {
    const a = r[col];
    return stems.map((_, i) => Array.isArray(a) && a[i] === true);
  };
  const count = (xs: boolean[]) => xs.filter(Boolean).length;
  const rankOf = (r: CandidateRow) => -(count(marks(r, 'stem_hits')) * 10 + count(marks(r, 'stem_title_hits')));
  const candidates = bestCandidates(rows, rankOf);
  const best = Math.min(...rows.map(rankOf));
  const top = rows.filter((r) => rankOf(r) === best).map((r) => marks(r, 'stem_hits'));
  if (top[0].every(Boolean)) return { choice: choose(rows, rankOf), candidates };
  const inTop = stems.map((_, i) => top.some((h) => h[i]));
  const inAny = stems.map((_, i) => rows.some((r) => marks(r, 'stem_hits')[i]));
  const words = (keep: (i: number) => boolean) => stems.filter((_, i) => keep(i)).map((s) => s.word);
  return {
    choice: {
      kind: 'weak', candidates,
      matched: words((i) => inTop[i]),
      apart: words((i) => !inTop[i] && inAny[i]),
      missing: words((i) => !inAny[i]),
    },
    candidates,
  };
}

/** Виды отдыха, которые остаток запроса называет словами (словарь видов, typeMatches): «вертолёт» — helicopter. */
function activityTypesFor(text: string): string[] {
  const keys = Object.keys(ACTIVITY_LABELS).filter((slug) => typeMatches(slug, text, activityLabel));
  const aliases = Object.entries(ACTIVITY_ALIASES).filter(([, to]) => keys.includes(to)).map(([from]) => from);
  return [...keys, ...aliases];
}

/**
 * Остаток запроса в кругу продавцов (туры названного или, при части имени,
 * все кроме его): фраза и названный словами вид отдыха, затем основы по одной
 * во всех четырёх полях. Туров в кругу мало, и слово в другом падеже
 * («Мутновский» при «Мутновского» в описании) иначе звучало бы «не нашлось».
 */
async function restSearch(rest: string, scope: SellerScope): Promise<Found> {
  const phrase = await phraseRows(rest, scope, activityTypesFor(rest));
  if (phrase.length > 0) return fromPhrase(phrase);
  return (await wordsSearch(rest, scope, { minStems: 1, anchor: 'any' })) ?? NOTHING;
}

interface SellerRow {
  seller_id: string;
  seller_name: string | null;
  seller_category: string | null;
  seller_slug: string | null;
  seller_is_public: boolean | null;
}

interface NamedSeller {
  row: SellerRow;
  m: SellerNameMatch;
}

/**
 * Есть ли основа слова имени у живых туров ДРУГИХ компаний — в названии,
 * описании, виде или месте (те же поля, где ищет фраза). Ответ — по паре
 * «продавец:основа»; пара без ответа — «не знаю», и отличительным такое слово
 * не считается (§4.0).
 */
async function keysElsewhere(pairs: ReadonlyArray<{ sellerId: string; key: string }>): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  if (pairs.length === 0) return out;
  const { rows } = await pool.query<{ seller_id: string; key: string; elsewhere: boolean | null }>(
    `SELECT k.seller_id::text AS seller_id, k.key,
            EXISTS (SELECT 1 FROM operator_tours ot
                     WHERE ${publicTourSql('ot')}
                       AND ot.operator_id IS DISTINCT FROM k.seller_id
                       AND (${yo('ot.title')} ILIKE k.pattern OR ${yo('ot.short_description')} ILIKE k.pattern
                            OR ${yo('ot.activity_type')} ILIKE k.pattern OR ${yo('ot.location_name')} ILIKE k.pattern)) AS elsewhere
       FROM unnest($1::uuid[], $2::text[], $3::text[]) AS k(seller_id, key, pattern)`,
    [pairs.map((p) => p.sellerId), pairs.map((p) => p.key), pairs.map((p) => containsPattern(p.key))],
  );
  for (const r of rows) {
    if (typeof r.elsewhere === 'boolean') out.set(`${r.seller_id}:${r.key}`, r.elsewhere);
  }
  return out;
}

function sellerMatches(named: readonly NamedSeller[]): SellerMatch[] {
  return named.map(({ row }) => ({
    id: row.seller_id,
    name: String(row.seller_name),
    category: row.seller_category ?? null,
    slug: row.seller_slug ?? null,
    is_public: row.seller_is_public ?? null,
  })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

const usedWords = (named: readonly NamedSeller[]) => [...new Set(named.flatMap(({ m }) => m.used))];

/**
 * Продавец по имени в запросе (шапка выше). Кандидаты — партнёры хотя бы с
 * одним туром на витрине; имя сопоставляется в коде (matchSellerName),
 * отличительность совпавших слов — запросом по турам других компаний.
 * phrase — строки фразы запроса по всей витрине: стоит она в названии тура —
 * в счёт идёт только отличительное имя. null — продавца в запросе нет, поиск
 * идёт как без него.
 */
async function sellerChoice(q: string, phrase: CandidateRow[], context?: string): Promise<TourChoice | null> {
  if (!wordsOf(q).some((w) => w.norm.length >= 4 && !FILLER_WORDS.has(w.norm))) return null;
  const { rows } = await pool.query<SellerRow>(
    `SELECT p.id::text AS seller_id, p.name AS seller_name, p.category AS seller_category,
            p.slug AS seller_slug, p.is_public AS seller_is_public
       FROM partners p
      WHERE EXISTS (SELECT 1 FROM operator_tours ot WHERE ot.operator_id = p.id AND ${publicTourSql('ot')})`,
  );
  const matched: NamedSeller[] = rows.flatMap((row) => {
    const m = typeof row.seller_id === 'string' ? matchSellerName(q, row.seller_name) : null;
    return m ? [{ row, m }] : [];
  });
  if (matched.length === 0) return null;
  const elsewhere = await keysElsewhere(matched.flatMap(({ row, m }) => m.keys.map((key) => ({ sellerId: row.seller_id, key }))));
  const distinct = matched.filter(({ row, m }) => m.keys.some((key) => elsewhere.get(`${row.seller_id}:${key}`) === false));
  const distinctFull = distinct.filter(({ m }) => m.coverage === 'full');
  const named = distinctFull.length > 0 ? distinctFull : distinct;
  if (named.length > 0) return ownSellerChoice(q, named);
  // Отличительного слова нет ни у кого. Фраза стоит в названии тура — ответ
  // по названию: имя из общих слов его не меняет и строкой о себе не звучит.
  const full = matched.filter(({ m }) => m.coverage === 'full');
  // Имя из общих слов, названное ЯВНО — в кавычках или после «компании»,
  // «оператора»: человек спрашивает о продавце, а не о вулканах вообще.
  // Ответ — его туры по его номеру (слово владельца 17.11 «го»: ночной эвал,
  // «Покажи туры «Края Вулканов»» давал двенадцать туров других компаний по
  // слову «вулканов»). Явность судится по запросу и по вопросу человека
  // (context): модель передаёт в инструмент имя без кавычек.
  const explicit = full.filter(({ row }) => namesSellerExplicitly(q, row.seller_name)
    || (context !== undefined && namesSellerExplicitly(context, row.seller_name)));
  if (explicit.length > 0) return ownSellerChoice(q, explicit, { generalName: true });
  if (phrase.some((r) => phraseRank(r) <= 2)) return null;
  // Продавец с именем из общих слов звучит, только если запрос — его имя
  // целиком и ничего больше; иначе поиск идёт как без него (§0, ревью 29.10).
  if (full.length === 0 || queryRemainder(q, usedWords(full)) !== null) return null;
  return wordsSellerChoice(q, full, phrase);
}

/** Отличительное имя: туры продавца, остаток запроса — среди них (шапка выше). */
async function ownSellerChoice(q: string, named: readonly NamedSeller[], opts: { generalName?: boolean } = {}): Promise<TourChoice | null> {
  const ids = named.map(({ row }) => row.seller_id);
  const { rows: tourRows } = await pool.query<CandidateRow>(
    `SELECT ${CANDIDATE_COLUMNS} ${CANDIDATE_FROM}
        AND ot.operator_id = ANY($1::uuid[])`,
    [ids],
  );
  const all = orderOffersBy(tourRows.map(toCandidate), byOfferOrder);
  // Туры сняли между двумя запросами — продавца на витрине уже нет.
  if (all.length === 0) return null;
  const partialName = named.some(({ m }) => m.coverage === 'partial');
  const base: SellerChoice = {
    kind: 'seller', basis: 'own', sellers: sellerMatches(named), tours: all,
    partialName, rest: null, others: null, words: null,
    ...(opts.generalName ? { generalName: true } : {}),
  };
  const rest = queryRemainder(q, usedWords(named));
  if (!rest) return base;
  const inner = await restSearch(rest, { only: ids });
  const found = inner.choice.kind === 'one' || inner.choice.kind === 'ambiguous';
  // Один тур — только при полном имени и ровно одном его туре на лучшем
  // ранге. Несколько — список: первый по 1в выбрал бы тур за человека (ревью 29.10).
  if (found && !partialName && inner.candidates.length === 1) return { kind: 'one', tour: inner.candidates[0] };
  // Часть имени — запрос может быть и не о продавце: туры других компаний по
  // остатку идут рядом, ни один список не прячется.
  const others = partialName ? await restSearch(rest, { except: ids }) : null;
  return {
    ...base,
    tours: found ? inner.candidates : all,
    rest: { text: rest, found },
    others: others ? { tours: others.candidates, partial: others.choice.kind === 'weak' } : null,
  };
}

/**
 * Имя из одних общих слов, запрос — это имя целиком: туры всех компаний по
 * словам запроса — тем же правилом, что без продавца (фраза, иначе основы;
 * одно слово тоже ищется основой). Туры продавца в списке — только те, где
 * слова есть, как у всех; остальные — на его странице.
 */
async function wordsSellerChoice(q: string, named: readonly NamedSeller[], phrase: CandidateRow[]): Promise<TourChoice> {
  const general = phrase.length > 0
    ? fromPhrase(phrase)
    : (await wordsSearch(q, null, { minStems: 1, anchor: 'title' })) ?? NOTHING;
  const c = general.choice;
  return {
    kind: 'seller', basis: 'words', sellers: sellerMatches(named), tours: general.candidates,
    partialName: false, rest: null, others: null,
    words: c.kind === 'weak' ? { matched: c.matched, apart: c.apart, missing: c.missing } : null,
  };
}

/**
 * context — вопрос человека этого хода (чат Кузьмича): по нему видно, назвал
 * ли он продавца явно, когда модель передала в инструмент имя без кавычек.
 * Тур по контексту не ищется — только явность имени, уже совпавшего с запросом.
 */
export async function resolveTourChoice(query: string, opts: { context?: string } = {}): Promise<TourChoice> {
  const q = query.trim();
  if (!q) return { kind: 'none' };
  try {
    const idMatch = /^(?:id\s*)?(\d+)$/i.exec(q);
    if (idMatch) {
      const { rows } = await pool.query<CandidateRow>(
        `SELECT ${CANDIDATE_COLUMNS} ${CANDIDATE_FROM}
            AND ot.id = $1`,
        [Number(idMatch[1])],
      );
      // Номер, которого нет на витрине, — это «тура нет», а не повод искать
      // «%7%» по названиям: так заявка на снятый тур 7 уходила по самому
      // дешёвому туру, где в описании есть семёрка (проверка MCP 29.09).
      return rows[0] ? { kind: 'one', tour: toCandidate(rows[0]) } : { kind: 'none' };
    }
    const phrase = await phraseRows(q, null);
    // Точное название тура — самое сильное совпадение: имя продавца его не перебивает.
    if (phrase.some((r) => phraseRank(r) === 0)) return choose(phrase, phraseRank);
    const seller = await sellerChoice(q, phrase, opts.context);
    if (seller) return seller;
    if (phrase.length > 0) return choose(phrase, phraseRank);
    return (await wordsSearch(q, null))?.choice ?? { kind: 'none' };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[tour-availability] тур не прочитан', { sqlstate: e?.code, message: e?.message });
    throw err;
  }
}

/**
 * Продавец в свободном тексте — для брони в мессенджере, где запрос — целое
 * сообщение человека, а не имя тура. Мессенджер ищет тур по словам вида
 * отдыха, и имя компании со словом «рыбалка» становилось «рыбалкой» — туром
 * ДРУГОЙ компании (ревью 29.10). Поэтому сначала — назван ли продавец, тем
 * же правилом, что у resolveTourChoice; null — продавца нет (или текст —
 * точное название тура), и мессенджер ищет по словам вида, как раньше.
 */
export async function resolveSellerInText(text: string): Promise<TourChoice | null> {
  const q = text.trim();
  if (!q) return null;
  try {
    const phrase = await phraseRows(q, null);
    if (phrase.some((r) => phraseRank(r) === 0)) return null;
    return await sellerChoice(q, phrase);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[tour-availability] продавец в тексте не прочитан', { sqlstate: e?.code, message: e?.message });
    throw err;
  }
}

/**
 * Старый вход «один тур или ничего». Неоднозначность здесь — тоже null:
 * выбрать продавца за человека резолвер не вправе. Новые вызовы — только
 * resolveTourChoice, где неоднозначность названа.
 */
export async function resolveTourByQuery(query: string): Promise<ResolvedTour | null> {
  const choice = await resolveTourChoice(query);
  return choice.kind === 'one' ? choice.tour : null;
}

const CANDIDATES_SHOWN = 10;

/**
 * Список кандидатов для агента: номер, название, компания, цена с единицей.
 * Больше десяти — «и ещё N» с подсказкой, где остальные.
 */
export function candidateLines(candidates: readonly TourCandidate[], limit = CANDIDATES_SHOWN, moreHint = 'get_tours'): string[] {
  const lines = candidates.slice(0, limit).map((c) => {
    const price = priceWithUnitWords(c.base_price, c.price_unit) ?? 'цена не указана';
    return `- ID${c.id} «${c.title}» — ${c.operator_name ?? 'компания не записана'} — ${price}`;
  });
  if (candidates.length > limit) lines.push(`- и ещё ${candidates.length - limit} — ${moreHint}`);
  return lines;
}

/** Строка о неоднозначности для чтения (детали, даты): о ком ответ и кого ещё назвать. */
export function ambiguityNote(query: string, candidates: readonly TourCandidate[]): string {
  const companies = new Set(candidates.map(companyKey)).size;
  const list = candidates.slice(0, CANDIDATES_SHOWN)
    .map((c) => `ID${c.id} — ${c.operator_name ?? 'компания не записана'}`).join('; ');
  const more = candidates.length > CANDIDATES_SHOWN ? `; и ещё ${candidates.length - CANDIDATES_SHOWN}` : '';
  const n = candidates.length;
  // Одна компания — «несколько туров компании X», а не «туры 1 компании» (экзамен 01.11).
  const head = companies === 1
    ? `По запросу «${query}» подходят ${n} ${plural(n, 'тур', 'тура', 'туров')} ${candidates[0].operator_name ? `компании «${candidates[0].operator_name}»` : 'одной компании'}`
    : `По запросу «${query}» подходят туры ${companies} ${plural(companies, 'компании', 'компаний', 'компаний')}`;
  return `${head}: ${list}${more}. `
    + 'Ниже — первый по порядку платформы (правило, а не рекомендация). Назови человеку все и уточни номер тура; '
    + (companies === 1 ? 'не выбирай тур за него.' : 'не выбирай компанию за него.');
}

/** «гид «…»» или «компания «…»» — как продавец назван в ответе. */
export function sellerLabel(s: SellerMatch): string {
  return `${s.category === 'guide' ? 'гид' : 'компания'} «${s.name}»`;
}

/** То же в родительном падеже: «у гида «…»», «страница компании «…»». */
export function sellerGenitive(s: SellerMatch): string {
  return `${s.category === 'guide' ? 'гида' : 'компании'} «${s.name}»`;
}

/** Полный адрес собственной страницы продавца; null — страницы нет (карточка закрыта или без адреса). */
export function sellerPageUrl(s: SellerMatch): string | null {
  const path = operatorPagePath({ slug: s.slug, is_public: s.is_public });
  return path ? `${getPublicBaseUrl()}${path}` : null;
}

/** Как разошлись слова запроса — одной фразой, без отрицаний сверх данных. */
export function wordsSplitText(s: WordsSplit): string {
  const quoted = (ws: readonly string[]) => ws.map((w) => `«${w}»`).join(', ');
  if (s.matched.length === 0) return 'тура со всеми словами нет';
  if (s.apart.length === 0 && s.missing.length === 0) {
    return `тура со всеми словами нет — слова ${quoted(s.matched)} встречаются только в разных турах`;
  }
  return [
    `тура со всеми словами нет — совпали только слова ${quoted(s.matched)}`,
    ...(s.apart.length > 0 ? [`${quoted(s.apart)} — есть в других турах, без этих слов`] : []),
    ...(s.missing.length > 0
      ? [`${quoted(s.missing)} — нет ни в одном из туров, найденных по другим словам (искал в названии, месте, описании и виде отдыха)`]
      : []),
  ].join('; ');
}

/** Ответ о продавце с отличительным именем: кто он, его страница, его туры (все или по остатку запроса). */
function ownSellerLines(query: string, c: SellerChoice): string[] {
  const one = c.sellers.length === 1;
  const who = c.sellers.map(sellerLabel).join(', ');
  const whose = one ? 'продавца' : 'этих продавцов';
  const lines = [c.partialName
    ? `По запросу «${query}» совпала часть имени ${one ? 'продавца' : 'продавцов'} — ${who}. `
      + `Запрос может быть и не о ${one ? 'нём' : 'них'}: не выбирай компанию за человека.`
    : `По запросу «${query}» найден ${one ? 'продавец' : 'не один продавец'} — ${who}. Это имя продавца, а не название тура.`];
  // Имя из общих слов, названное явно: туры — его, но слова имени есть и в
  // турах других компаний. Где те туры — сказано, сами они не подмешиваются.
  if (c.generalName) {
    lines.push('Имя продавца состоит из общих слов, и человек назвал его явно (в кавычках или словом «компания»). '
      + 'Ниже — только туры этого продавца. Если человек спрашивал не о нём, а о самих словах, туры всех компаний — get_tours по этим словам.');
  }
  for (const s of c.sellers) {
    const url = sellerPageUrl(s);
    const of = one ? 'продавца' : sellerGenitive(s);
    lines.push(url ? `Страница ${of} на Ведаре: ${url}` : `Своей страницы на Ведаре у ${of} нет.`);
  }
  // Куда за остальными турами продавца: get_tours имён продавцов не ищет
  // (ловушка MCP 29.10, filter-coverage) и сам отсылает сюда — подсказка
  // «и ещё N — get_tours» вела по кругу (ревью 29.10). Страница есть у всех —
  // остальные там; нет хоть у одного — список целиком.
  const allHavePages = c.sellers.every((s) => sellerPageUrl(s) !== null);
  const more = one ? 'все на странице продавца' : 'все на страницах продавцов (адреса выше)';
  const shown = allHavePages ? CANDIDATES_SHOWN : c.tours.length;
  if (c.rest?.found) {
    lines.push(
      `Туры ${whose} по словам «${c.rest.text}» — ${c.tours.length} (порядок — правило платформы, а не рекомендация); назови все, выбирает человек:`,
      ...candidateLines(c.tours, shown, more),
    );
  } else {
    if (c.rest) {
      lines.push(`По словам «${c.rest.text}» среди туров ${whose} совпадений не нашлось (искал в названии, месте, описании и виде отдыха). `
        + 'Это поиск по словам, а не ответ «такого тура нет»: проверь список ниже.'
        + (c.others ? '' : ` Туры «${c.rest.text}» других компаний — get_tour_details с запросом «${c.rest.text}» без имени продавца.`));
    }
    lines.push(
      `Туры ${whose} на витрине — ${c.tours.length} (порядок — правило платформы, а не рекомендация):`,
      ...candidateLines(c.tours, shown, more),
    );
  }
  if (c.others && c.rest) {
    lines.push(
      `Туры других компаний по словам «${c.rest.text}»${c.others.partial ? ' (совпала только часть слов)' : ''} — назови человеку оба списка, выбирает он:`,
      ...(c.others.tours.length > 0 ? candidateLines(c.others.tours) : ['- по этим словам туров других компаний не нашлось']),
    );
  }
  return lines;
}

/** Ответ на имя из общих слов: туры всех компаний по словам запроса и продавец со своей страницей — без выделения. */
function wordsSellerLines(query: string, c: SellerChoice): string[] {
  const who = c.sellers.map(sellerLabel).join(', ');
  const lines = [
    `Запрос «${query}» совпал с именем продавца на Ведаре — ${who}, — но этими словами его не отличить от туров других компаний. `
      + 'Ниже — туры всех компаний по словам запроса, одним правилом; продавец не выделен (порядок — правило платформы, а не рекомендация):',
  ];
  if (c.words) {
    const split = wordsSplitText(c.words);
    lines.push(`${split[0].toUpperCase()}${split.slice(1)}. Это частичное совпадение: не называй эти туры подходящими.`);
  }
  lines.push(...(c.tours.length > 0 ? candidateLines(c.tours) : ['- по этим словам туров на витрине не нашлось']));
  for (const s of c.sellers) {
    const url = sellerPageUrl(s);
    lines.push(url ? `Все туры ${sellerGenitive(s)} — на странице продавца на Ведаре: ${url}` : `Своей страницы на Ведаре у ${sellerGenitive(s)} нет.`);
  }
  lines.push('Назови человеку и список, и продавца: кого он имел в виду, решает он.');
  return lines;
}

/**
 * Ответ о продавце: кто он, его страница, его туры по правилу 1в; при части
 * имени — и туры других компаний по остатку; при имени из общих слов — туры
 * всех компаний по словам запроса. Ни один список не прячется, первым тур не
 * выбирается (§0).
 */
export function sellerChoiceLines(query: string, c: SellerChoice): string[] {
  return c.basis === 'words' ? wordsSellerLines(query, c) : ownSellerLines(query, c);
}

/** Ответ о частичном совпадении: какие слова совпали, какие нет, и туры, где совпала часть. */
export function weakChoiceLines(query: string, c: WeakChoice): string[] {
  return [
    `По запросу «${query}» ${wordsSplitText(c)}. Это частичное совпадение: не называй эти туры подходящими.`,
    'Туры, где совпала часть слов (порядок — правило платформы, а не рекомендация):',
    ...candidateLines(c.candidates),
  ];
}

/** Строки ответа-списка: о продавце или о частичном совпадении. */
export function choiceListLines(query: string, c: SellerChoice | WeakChoice): string[] {
  return c.kind === 'seller' ? sellerChoiceLines(query, c) : weakChoiceLines(query, c);
}

/** Почему тур не выбран — для отказа пишущего инструмента. */
export function choiceListReason(c: SellerChoice | WeakChoice): string {
  if (c.kind === 'weak') return 'нет тура со всеми словами';
  if (c.basis === 'words') return 'запрос совпал и с именем продавца, и со словами в турах разных компаний';
  if (c.partialName) return 'совпала только часть имени продавца — запрос может быть и не о нём';
  if (c.rest?.found) return 'у продавца по этим словам несколько туров';
  return 'найден продавец, а не тур';
}

/** Ответ читающего инструмента (детали, даты) на продавца или частичное совпадение — список без дат и деталей одного тура. */
export function choiceListAnswer(query: string, c: SellerChoice | WeakChoice): string {
  return [
    ...choiceListLines(query, c),
    'Детали и даты — get_tour_details или get_tour_availability с номером тура (ID). '
      + 'Не выбирай тур и компанию за человека — назови список и спроси, какой нужен.',
  ].join('\n');
}

/**
 * Хвост ответа о туре: «к месту ещё N предложений» (слово владельца 29.10,
 * «3 да»). Только по записанной связи тура с местом; нет связи, никого
 * больше или отказ чтения — пусто (отказ уже в логе загрузчика).
 */
export async function samePlaceOffersLine(tour: TourCandidate): Promise<string> {
  const r = await loadPlaceOffersForTour({ id: tour.id, main_place_id: tour.main_place_id });
  if (r.state !== 'ok' || r.others === 0) return '';
  return `К месту «${r.place.name}» ещё ${r.others} ${plural(r.others, 'предложение', 'предложения', 'предложений')} других туров — `
    + `get_place_info(«${r.place.name}») или ${getPublicBaseUrl()}${ruPlacePath(r.place)}#tours`;
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

/** Дата с годом, если год не текущий: окно сезона бывает в следующем году. */
function dayIn(iso: string, today: string): string {
  return iso.slice(0, 4) === today.slice(0, 4) ? shortDate(iso) : `${shortDate(iso)}.${iso.slice(0, 4)}`;
}

/** Окно дат без календаря для тура (lib/tours/request-window). */
export function tourRequestWindow(tour: ResolvedTour, today: string): RequestWindow {
  return requestWindow({
    season_start: tour.season_start ?? null, season_end: tour.season_end ?? null,
    duration_type: tour.duration_type ?? null, multi_day_count: tour.multi_day_count ?? null,
    duration_hours: tour.duration_hours ?? null,
  }, today);
}

/**
 * Сколько человек: 1–30 (тот же потолок, что у группы в регистрации и брони).
 * Не дано или не число — null: итог не считается, а не считается «за одного».
 */
export function parsePeople(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const k = Math.trunc(n);
  return k >= 1 && k <= 30 ? k : null;
}

/**
 * Итог за людей на дату — ТЕМ ЖЕ расчётом, что у самой брони
 * (honestTourPrice → reserveBooking): правила цены тура, ступени группы и
 * заполненность даты. Один расчёт для окна дат get_tour_availability и для
 * сравнения туров (compare_tours): свой расчёт где-то ещё разошёлся бы с
 * суммой брони. Отказ — `failed` со строкой в логе, а не «от» и не ноль.
 */
export async function groupTotalOn(tour: ResolvedTour, date: string, people: number): Promise<GroupTotal> {
  if (tour.base_price == null) return { kind: 'no_price' };
  try {
    const p = await honestTourPrice({
      tourId: tour.id, tourDate: date,
      baseUnitPrice: Number(tour.base_price), priceUnit: tour.price_unit,
      participants: people,
      duration: { multi_day_count: tour.multi_day_count ?? null, duration_hours: tour.duration_hours ?? null },
    });
    return { kind: 'total', total: p.total };
  } catch (err) {
    // Группа вне ступеней цены — не сбой расчёта: оператор называет цену
    // сам. Отличать это от «итог не посчитан» обязательно: во втором
    // случае можно повторить, в первом — нет (#2246).
    if (err instanceof PriceTierMissError) return { kind: 'tier_miss' };
    const e = err as { code?: string; message?: string };
    console.error('[tour-availability] итог не посчитан', { tourId: tour.id, date, sqlstate: e?.code, message: e?.message });
    return { kind: 'failed' };
  }
}

/** Даты окна по порядку, оба края включительно. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Подряд идущие даты с одинаковой подписью — одним диапазоном: четырнадцать
 * одинаковых строк агент пересказал бы человеку как четырнадцать фактов.
 * Подпись сменилась (сезонное правило цены с середины окна) — новый диапазон.
 */
export function collapseRuns(items: ReadonlyArray<{ date: string; label: string }>): Array<{ from: string; to: string; label: string }> {
  const runs: Array<{ from: string; to: string; label: string }> = [];
  for (const it of items) {
    const last = runs[runs.length - 1];
    const prevDay = last ? new Date(Date.parse(`${last.to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : null;
    if (last && last.label === it.label && prevDay === it.date) last.to = it.date;
    else runs.push({ from: it.date, to: it.date, label: it.label });
  }
  return runs;
}


/**
 * Тур без расписания: все даты окна свободны для заявки (решение владельца
 * 08.10: «сделай все даты свободными, можно только отправить заявку
 * оператору»).
 *
 * До этого инструмент отвечал «свободные даты узнать нельзя» — и внешний
 * агент так и пересказывал человеку все одиннадцать туров «Края Вулканов»:
 * дат нет, ничего не узнать. Правда другая: оператор собирает группу под
 * запрос, и закрытых дат у него нет. Поэтому даты называются свободными —
 * для заявки, с итогом на группу тем же расчётом, что у самой заявки.
 *
 * Чего здесь нет намеренно: числа мест. Календаря у тура нет, и «свободно
 * 10» было бы выдумкой (§4.0). И строк в tour_availability под такие туры
 * никто не заводит: по ним работает автоподтверждение оператора
 * (lib/bookings/auto-confirm), и выдуманный календарь подтверждал бы заявки
 * на даты, которых оператор не давал.
 */
async function onRequestWindow(
  tour: ResolvedTour, from: string, to: string, peopleRaw: string | undefined, notes: string[],
  window: RequestWindow, today: string,
): Promise<{ lines: string[]; firstDate: string | null; people: number | null }> {
  const people = parsePeople(peopleRaw);
  if (peopleRaw != null && peopleRaw.trim() !== '' && people === null) {
    notes.push(`Число людей «${peopleRaw}» не распознано (нужно 1–30) — итог не посчитан.`);
  }
  // Дни, которые оператор закрыл в календаре (#3476 шаг 3), — не «свободно
  // для заявки»: заявка на них до него не дойдёт. Не прочитались — даты
  // остаются, а оговорка говорит, что закрытые дни не проверены (§4.0).
  // Длина поездки — правилом брони (lib/bookings/duration): закрытый день
  // судит та же длина, что DATE_BLOCKED в брони (ревью #3484).
  const tripDays = tourDurationDays({
    multi_day_count: tour.multi_day_count ?? null, duration_hours: tour.duration_hours ?? null,
  });
  const closed = await loadClosedDays(tour.id, from, tripEnd(to, tripDays));
  const allDates = datesBetween(from, to);
  const dates = closed ? allDates.filter((d) => !tripHitsClosed(d, tripDays, closed)) : allDates;
  if (closed === null) notes.push('Закрытые оператором дни прочитать не удалось — дату подтвердит он сам.');
  else if (dates.length < allDates.length) {
    const shut = allDates.filter((d) => !dates.includes(d));
    notes.push(`Оператор закрыл в календаре: ${shut.map((d) => shortDate(d)).join(', ')} — эти даты для заявки не предлагай.`);
  }
  let labels: string[];
  if (people !== null && tour.base_price != null) {
    try {
      // Правила цены и ступени группы от даты не зависят — читаются один
      // раз; дата участвует в самом расчёте (сезонные правила).
      const { rules, tiers } = await loadPricingContext(tour.id, from);
      labels = dates.map((d) => {
        try {
          const p = composeHonestPrice({
            baseUnitPrice: Number(tour.base_price), priceUnit: tour.price_unit, participants: people,
            duration: { multi_day_count: tour.multi_day_count ?? null, duration_hours: tour.duration_hours ?? null },
            rules, tiers, ctx: { tourDate: d, guests: people, occupancyPct: 0 },
          });
          return groupTotalLabel({ kind: 'total', total: p.total }, people);
        } catch (err) {
          if (err instanceof PriceTierMissError) return groupTotalLabel({ kind: 'tier_miss' }, people);
          throw err;
        }
      });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      console.error('[tour-availability] итог не посчитан', { tourId: tour.id, sqlstate: e?.code, message: e?.message });
      labels = dates.map(() => groupTotalLabel({ kind: 'failed' }, people));
    }
  } else {
    const price = priceForAgent(tour.base_price, tour.price_unit);
    labels = dates.map(() => price || 'цену называет оператор');
  }
  const runs = collapseRuns(dates.map((date, i) => ({ date, label: labels[i] })));
  // Сезон не записан и расписания нет (#3487, тур ID67): дни ниже — не
  // «свободные даты сезона». В какие месяцы тур выезжает, в данных нет ни
  // слова; называть ноябрь свободным для вертолётного тура к нересту нерки
  // значило бы выдать окно правила за слово оператора. Слова о сезоне — те же,
  // что на карточке (lib/tours/season-words).
  const seasonUnknown = window.kind === 'unbounded' && window.why === 'not_recorded';
  // Сезон записан, но кончился, а следующего нет (#3487, сверка 24.11, туры
  // ID4, 7, 10, 11): это тоже не «свободные даты».
  const seasonPast = pastSeasonAgentWords({
    season_start: tour.season_start ?? null, season_end: tour.season_end ?? null,
    duration_type: tour.duration_type ?? null, multi_day_count: tour.multi_day_count ?? null,
    duration_hours: tour.duration_hours ?? null,
  }, today);
  const head = window.kind === 'season' && scheduleKindOf(tour.schedule_kind) === 'any_day'
    ? `Тур "${tour.title}" (ID${tour.id}): ${anyDayLine(window)}:`
    : window.kind === 'season'
    ? `Тур "${tour.title}" (ID${tour.id}): расписания в системе нет — только заявка оператору на дату сезона (${windowLabel(window)}), это не бронь; даты сезона свободны для заявки, оператор собирает группу под запрос:`
    : seasonUnknown
    ? `Тур "${tour.title}" (ID${tour.id}): сезон ${SEASON_NOT_RECORDED}; расписания в системе нет. `
      + 'Это не свободные даты сезона: в какие месяцы тур выезжает, не записано, и выезд в эти дни не подтверждён. '
      + 'Ниже — дни, на которые можно отправить заявку оператору (это не бронь); подтвердит ли он дату, скажет он сам:'
    : seasonPast
    ? `Тур "${tour.title}" (ID${tour.id}): расписания в системе нет, ${seasonPast}. `
      + 'Это не свободные даты сезона: выезд в эти дни не подтверждён. '
      + 'Ниже — дни, на которые можно отправить заявку оператору (это не бронь); возьмёт ли он дату, скажет он сам:'
    : `Тур "${tour.title}" (ID${tour.id}): расписания в системе нет — все даты свободны для заявки, оператор собирает группу под запрос:`;
  const runWord = seasonUnknown || seasonPast ? 'можно отправить заявку оператору' : 'свободно для заявки';
  const lines = [
    head,
    ...runs.map((r) => `- ${r.from === r.to ? dayIn(r.from, today)
      : `${r.from.slice(0, 4) === r.to.slice(0, 4) ? shortDate(r.from) : dayIn(r.from, today)}–${dayIn(r.to, today)}`}: ${runWord}, ${r.label}`),
    'Числа мест у тура без календаря нет — дату и группу подтверждает оператор. '
      + 'Заявку на дату отправляет create_booking_request; дойдёт ли она до оператора напрямую — в строке «Как подтвердится» ниже. Не обещай, что место закреплено, до его ответа.',
    ...(people !== null && tour.base_price != null
      ? [`Итог — сумма, которую посчитает заявка на эту дату и число людей (правила цены тура). ${GROUP_TOTAL_EXCLUDES_SENTENCE}`]
      : ['Итоговую сумму за группу на дату даёт этот же инструмент с параметром people.']),
  ];
  return { lines, firstDate: dates[0] ?? null, people };
}

/**
 * Строка «заявка на странице» под датами тура (#3955, пункт 1). До 11.12 тут
 * стоял адрес с заглушкой `?date=<дата>`: модель или внешний агент должны были
 * подставить дату сами, а могли передать человеку и саму заглушку — ссылку,
 * которую форма не понимает. Теперь адрес собран из того, что инструмент уже
 * знает: первая дата списка, на которую заявку можно отправить, и число людей,
 * если его назвали (форма тура читает оба, lib/booking/request-prefill).
 *
 * Дата идёт в адрес, только если форма её примет: то же правило, что у формы
 * (acceptableRequestDate с окном сезона seasonWindowView) — иначе форма молча
 * снимет дату, а строка обещала бы её (Bugbot, PR 4275). Число людей форма
 * урезает до предела группы тура, которого здесь нет, — это сказано словами.
 * Чего не знаем — в адрес не ставим. Другая дата — та же ссылка с другим date=.
 */
export function requestPageLine(
  tour: Pick<ResolvedTour, 'id' | 'slug' | 'season_start' | 'season_end' | 'duration_type' | 'multi_day_count' | 'duration_hours'>,
  date: string | null,
  people: number | null,
  today: string = kamchatkaToday(),
): string {
  const window = requestWindow({
    season_start: tour.season_start ?? null, season_end: tour.season_end ?? null,
    duration_type: tour.duration_type ?? null, multi_day_count: tour.multi_day_count ?? null,
    duration_hours: tour.duration_hours ?? null,
  }, today);
  const formDate = date && acceptableRequestDate(date, { today, season: seasonWindowView(window) }) ? date : null;
  const url = `${getPublicBaseUrl()}${tourRequestHref(tourPath(tour), { date: formDate ?? undefined, guests: people ?? undefined })}`;
  if (!formDate) return `Заявка оператору на странице: ${url}.`;
  const filled = people
    ? `датой ${shortDate(formDate)} и числом людей ${people} (больше предела группы тура форма не поставит)`
    : `датой ${shortDate(formDate)}`;
  return `Заявка оператору на странице: ${url} — форма откроется с ${filled}; для другой даты из списка замени date= в адресе (ГГГГ-ММ-ДД).`;
}

/** День через n суток (n может быть отрицательным), YYYY-MM-DD. */
function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/**
 * Горизонт поиска ближайшей даты — тот же день через год, как `INTERVAL
 * '1 year'` в nearestFreeDateSql (дата «Ближайшая дата» каталога get_tours):
 * 29.02 даёт 28.02, а не 01.03. «+365 дней» разошёлся бы с ним на день в
 * високосный год.
 */
export function yearAhead(today: string): string {
  const md = today.slice(5);
  return `${Number(today.slice(0, 4)) + 1}-${md === '02-29' ? '02-28' : md}`;
}

/**
 * Объяснение пометки «места не подтверждены оператором» — одно на ответ и
 * только там, где пометка стоит (lib/tours/seats-origin). «Заявку отправить
 * можно» в нём уточняется (ревью #4193): без числа людей — что о группе этот
 * ответ не говорит (`people` null); `shortMarked` — у даты с пометкой для
 * этой группы сказано «мест не хватит», и на неё заявку на всю группу не шлют.
 */
function withVedarSeatsNote(lines: string[], people: number | null, shortMarked = false): string[] {
  if (!lines.some((l) => l.includes(VEDAR_SEATS_TAG))) return lines;
  return [
    ...lines,
    VEDAR_SEATS_AGENT_NOTE,
    ...(people === null ? [VEDAR_SEATS_NO_PEOPLE_NOTE] : []),
    ...(shortMarked ? [VEDAR_SEATS_SHORT_NOTE] : []),
  ];
}

/**
 * Хвост строки даты, где мест на группу меньше, а гейт заявки из-за мест её не
 * отклоняет и шлёт оператору запросом (shortDateOutcome, ревью #4193): тур без
 * предела группы, группа сверх потолка тура, тур без календаря или «в любой
 * день сезона» — на дате внутри сезона. Что заявка ушла, хвост не обещает:
 * у гейта есть отказы не из-за мест (оператору не дозвониться, цены на такую
 * группу нет, день закрыт) — о них скажет ответ самой заявки.
 */
const GROUP_REQUEST_TAIL = 'из-за мест заявку на всю группу не отклонят: оператору она уходит запросом';

/** Что делать с датой, где группа уйдёт запросом, — одной строкой на ответ. */
function groupRequestLine(people: number): string {
  return `На даты, где сказано «${GROUP_REQUEST_TAIL}», create_booking_request не откажет группе на ${people} чел. из-за мест: `
    + 'заявка идёт оператору запросом, и он отвечает, возьмёт ли всю группу. Мест и итога не обещай; '
    + 'ушла ли заявка, скажет ответ create_booking_request.';
}

/**
 * Как гейт заявки поступит с группой на дате, где мест меньше, чем людей, —
 * тем же правилом (shortDateOutcome). Расписание и потолок тура читаются один
 * раз на ответ; расписание, уже прочитанное вызывающим, передаётся в
 * `knownKeeps` и второй раз не читается. Потолок — только у тура с
 * календарём: без календаря гейт отправляет запрос и так, если дата в окне
 * заявок тура (сезон — тем же requestWindow, что у гейта). Не прочиталось —
 * исход гейта на этот случай (`refuse`, его называет shortDateOutcome), со
 * строкой в логе от читателя.
 */
async function shortDateOutcomeFor(
  tour: ResolvedTour, people: number, today: string, knownKeeps?: boolean,
): Promise<(s: { date: string; remaining: number }) => 'request' | 'refuse'> {
  const keeps = knownKeeps ?? await tourKeepsSchedule(tour.id);
  const facts = keeps === true ? await loadTourGroupFacts(tour.id) : null;
  const window = tourRequestWindow(tour, today);
  return (s) => shortDateOutcome(facts, {
    participants: people, remaining: s.remaining, keepsSchedule: keeps, inRequestWindow: dateInWindow(window, s.date),
  });
}

export type NearestSlot =
  /** `vedar` — число мест на дате назвал Ведар (1543): агенту — пометка, не число. */
  | { state: 'found'; date: string; remaining: number; vedar: boolean }
  | { state: 'none' }
  | { state: 'failed' };

/**
 * Первая дата диапазона со свободными местами — тем же движком, что окно и
 * гейт брони (шапка файла). С числом людей — первая, где мест хватит на всех:
 * дату «свободно 2» при группе из четырёх гейт create_booking_request
 * отклонил бы. Отказ чтения — `failed` со строкой в логе (SQLSTATE пишет сам
 * планер), а не «дат нет» и не общий «занятость недоступна» (§4.0).
 *
 * Без LIMIT: до года строк одного тура, и только в пустой ветке.
 */
async function firstFreeSlot(
  tourId: number, from: string, to: string, people: number | null, side: string, cache: ReturnType<typeof createPlannerCache>,
): Promise<NearestSlot> {
  try {
    const slots = await fetchAvailabilityForTour(String(tourId), from, to, cache);
    const hit = slots.find((s) => s.remaining >= (people ?? 1));
    return hit ? { state: 'found', date: hit.date, remaining: hit.remaining, vedar: hit.vedarSeats === true } : { state: 'none' };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[tour-availability] ближайшая дата вне окна не прочитана', { tourId, side, sqlstate: e?.code, message: e?.message });
    return { state: 'failed' };
  }
}

/**
 * Первая дата в пределах года от сегодня, где мест хватит на `people` (без
 * числа — на одного), — тем же движком, что окно дат и гейт брони. Для
 * сравнения туров (compare_tours): дата, на которую посчитан итог за группу.
 */
export async function nearestSlotFor(tourId: number, people: number | null, today: string): Promise<NearestSlot> {
  const first = firstOfferDay();
  return firstFreeSlot(tourId, first > today ? first : today, yearAhead(today), people, 'сравнение', createPlannerCache());
}

/**
 * Окно пусто, а расписание у тура есть (ловушка MCP 29.10, availability-nearest).
 *
 * До 29.10 ответ был одной фразой «свободных мест с … по … нет, можно
 * проверить другое окно или другой тур». Тур 79 в окне 29.10–11.11 так и
 * отвечал, а get_tours в ту же минуту называл его «Ближайшая дата: 19 июля»:
 * два инструмента одного канала расходились, и агент уводил человека к
 * другому туру, хотя свободный выезд был и платформа его знала. Описание
 * инструмента в MCP при этом обещало «nearest open dates».
 *
 * Теперь пустое окно называет соседей тем же движком:
 *   - после окна — до горизонта в год (тот же, что у «Ближайшей даты»);
 *   - раньше окна — если смотрели не с сегодня: иначе свободная дата раньше
 *     окна осталась бы невидимой, а совет «другой тур» — той же ловушкой,
 *     только для позднего окна;
 *   - окно дальше года — так и сказано, а не молчание.
 * «Другой тур» советуется, только когда пусто и до, и после окна. Дата
 * соседа — НЕ строкой слота «- ДД.ММ (…): свободно N»: сверка каналов
 * (lib/quality/channel-parity) засчитала бы её датой окна.
 *
 * nearest_free_date кандидата здесь не годится: она считается от сегодня, без
 * числа людей, и при date_from в будущем указывает раньше окна.
 */
/**
 * Даты окна, которые закрыл Ведар по описанию тура (миграции 1421, 1435), —
 * одной строкой. Занятость называет их «мест нет» наравне с разобранными и
 * закрытыми оператором, а это другое: оператора никто не спрашивал, и заявка
 * на такую дату уходит ему вопросом (create_booking_request, этап 6). Не
 * прочиталось — строки нет: «закрыл Ведар» не утверждается по догадке.
 */
async function platformClosedLines(tourId: number | string, from: string, to: string, today: string): Promise<string[]> {
  const dates = await datesClosedByPlatform(tourId, from, to);
  if (!dates || dates.length === 0) return [];
  const one = dates.length === 1;
  const dayMs = 86_400_000;
  const contiguous = dates.every((d, i) => i === 0 || Date.parse(d) - Date.parse(dates[i - 1]!) === dayMs);
  const SHOWN_CLOSED = 5;
  const span = one ? dayIn(dates[0]!, today)
    : contiguous ? `с ${dayIn(dates[0]!, today)} по ${dayIn(dates[dates.length - 1]!, today)}`
      : `${dates.slice(0, SHOWN_CLOSED).map((d) => dayIn(d, today)).join(', ')}${dates.length > SHOWN_CLOSED ? ` и ещё ${dates.length - SHOWN_CLOSED}` : ''}`;
  return [
    `${one ? 'Дату' : 'Даты'} ${span} в календаре закрыл Ведар по описанию тура — оператор ${one ? 'её' : 'их'} не закрывал и не подтверждал. `
    + `Мест на ${one ? 'неё' : 'них'} в системе нет, но это не отказ оператора: create_booking_request на такую дату отправит ему заявку вопросом, ходит ли он в этот день.`,
  ];
}

/**
 * Окно, где свободных дат нет, у тура с календарём: `keepsSchedule` — уже
 * прочитанное вызывающим расписание (тур без календаря и «не прочиталось»
 * идут своими путями раньше).
 */
async function emptyWindowAnswer(
  tour: ResolvedTour, from: string, to: string, today: string, people: number | null,
  cache: ReturnType<typeof createPlannerCache>, keepsSchedule: true, seen: AvailabilityCheck,
): Promise<string[]> {
  const horizon = yearAhead(today);
  const afterFrom = addDays(to, 1);
  const beforeTo = addDays(from, -1) < horizon ? addDays(from, -1) : horizon;
  const firstDay = firstOfferDay();
  const earliest = firstDay > today ? firstDay : today;
  const before = from > earliest
    ? await firstFreeSlot(tour.id, earliest, beforeTo, people, 'раньше окна', cache)
    : null;
  const after = afterFrom <= horizon
    ? await firstFreeSlot(tour.id, afterFrom, horizon, people, 'после окна', cache)
    : null;
  if (before?.state === 'failed' || after?.state === 'failed') seen.outcome = 'failed';
  const forGroup = people !== null ? ` на ${people} чел.` : '';
  // Группу, которую гейт заявки берёт запросом и без мест на дате (тур без
  // предела группы, группа сверх потолка тура), «другим туром» не отсылаем:
  // заявка на дату окна уйдёт оператору (shortDateOutcome, ревью #4193).
  const groupOutcome = people !== null ? await shortDateOutcomeFor(tour, people, today, keepsSchedule) : null;
  // Окно и сезон — отрезки: оба конца окна в запросе — значит, и каждая дата между ними.
  const viaRequest = groupOutcome !== null
    && groupOutcome({ date: from, remaining: 0 }) === 'request' && groupOutcome({ date: to, remaining: 0 }) === 'request';
  const lines = [
    `Тур "${tour.title}" (ID${tour.id}): свободных мест с ${dayIn(from, today)} по ${dayIn(to, today)} нет — по расписанию и броням; не обещай места на эти даты.`,
    ...(viaRequest && people !== null
      ? [`Группе на ${people} чел. create_booking_request не откажет из-за мест на дату этого окна: заявка идёт оператору запросом на всю группу, и он отвечает, возьмёт ли. `
        + 'Ушла ли заявка, скажет ответ create_booking_request.']
      : []),
  ];
  if (before?.state === 'found') {
    lines.push(`Раньше этого окна есть ${people !== null ? groupDateForAgent(people, before.vedar) : 'свободная дата'} — ${dayIn(before.date, today)}, ${seatsForAgent(before.remaining, before.vedar)}; её покажет get_tour_availability с date_from=${before.date}.`);
  } else if (before?.state === 'none') {
    lines.push(`Раньше этого окна, с ${dayIn(earliest, today)} по ${dayIn(beforeTo, today)}, свободных дат${forGroup} тоже нет.`);
  } else if (before?.state === 'failed') {
    lines.push('Свободные даты раньше этого окна проверить не смог — не говори, что их нет.');
  }
  if (after === null) {
    lines.push(`Дальше года от сегодняшнего дня (после ${dayIn(horizon, today)}) не смотрю.`);
  } else if (after.state === 'found') {
    lines.push(`Ближайшая ${people !== null ? groupDateForAgent(people, after.vedar, 'после этого окна') : 'свободная дата после этого окна'} — ${dayIn(after.date, today)}, ${seatsForAgent(after.remaining, after.vedar)}; её и следующие покажет get_tour_availability с date_from=${after.date}. До неё мест не обещай.`);
  } else if (after.state === 'none') {
    const elsewhere = before === null || before.state === 'none';
    lines.push(`После этого окна до ${dayIn(horizon, today)} свободных дат${forGroup} нет — выезды заняты или не открыты.`
      + (elsewhere && !viaRequest ? ' Не обещай места; предложи другой тур.' : ''));
  } else {
    lines.push('Ближайшую свободную дату после этого окна проверить не смог — не говори, что дат нет; предложи повторить позже или страницу тура.');
  }
  return withVedarSeatsNote(lines, people);
}

/**
 * Группа больше свободных мест хотя бы на одной показанной дате (30.10).
 * Строка слота называет «на N чел. мест не хватит» сама; здесь — что делать:
 * ближайшая дата, где мест хватит на всех, — в окне (первая подходящая) или
 * после него тем же движком, что пустое окно. Дата — НЕ строкой слота
 * «- ДД.ММ (…): свободно N» (сверка каналов, см. emptyWindowAnswer).
 */
async function shortGroupLines(
  tour: ResolvedTour, slots: Array<{ date: string; remaining: number; vedarSeats?: boolean }>, people: number,
  to: string, today: string, cache: ReturnType<typeof createPlannerCache>, seen: AvailabilityCheck,
): Promise<string[]> {
  // Дату узнают по словам строки, а не по «свободно N»: на дате с пометкой
  // (число мест назвал Ведар) числа в строке нет.
  const head = `На даты, где сказано «на ${people} чел. мест не хватит», не называй итог и не отправляй заявку на всю группу.`;
  const inWindow = slots.find((s) => s.remaining >= people);
  if (inWindow) {
    return [`${head} Ближайшая ${groupDateForAgent(people, inWindow.vedarSeats)} — ${dayIn(inWindow.date, today)}, ${seatsForAgent(inWindow.remaining, inWindow.vedarSeats)}.`];
  }
  const horizon = yearAhead(today);
  const afterFrom = addDays(to, 1);
  if (afterFrom > horizon) {
    return [`${head} В этом окне такой даты нет, а дальше года от сегодняшнего дня (после ${dayIn(horizon, today)}) не смотрю.`];
  }
  const after = await firstFreeSlot(tour.id, afterFrom, horizon, people, 'для группы', cache);
  if (after.state === 'found') {
    return [`${head} В этом окне такой даты нет; ближайшая ${groupDateForAgent(people, after.vedar, 'после окна')} — ${dayIn(after.date, today)}, ${seatsForAgent(after.remaining, after.vedar)}; её покажет get_tour_availability с date_from=${after.date}.`];
  }
  if (after.state === 'none') {
    return [`${head} До ${dayIn(horizon, today)} даты, где хватит мест на ${people} чел., нет — предложи разделить группу или другой тур.`];
  }
  seen.outcome = 'failed';
  return [`${head} Ближайшую дату, где хватит мест на ${people} чел., после этого окна проверить не смог — не говори, что её нет.`];
}

/** context — вопрос человека этого хода (resolveTourChoice): явное имя продавца. */
type AvailabilityArgs = { tour?: string; date_from?: string; days?: string; people?: string; context?: string };

/**
 * Отказ на явно переданную недату (#2793, аудит MCP 25.10). Пустое поле —
 * «с сегодня»; «not-a-date» и 2026-02-30 сегодняшним окном не становятся:
 * агент, получивший места на другой день, продолжил бы подбор так, будто
 * его дата принята. 2026-13-01 раньше роняло ответ в «внутреннюю ошибку».
 */
export function invalidDateFromText(raw: string): string {
  return `Дата «${raw}» не принята: нужен настоящий календарный день в виде ГГГГ-ММ-ДД по Камчатке. `
    + 'Свободные места не проверены — уточни дату у человека.';
}

/**
 * Чем кончилась проверка дат. Исход говорит тот, кто проверял: по словам ответа
 * сбой не узнать — «этим запросом не получены» читалось бы как «проверено».
 * none — даты не смотрели: тур не назван, не найден или назван список.
 */
export type AvailabilityOutcome = 'checked' | 'failed' | 'none';
export interface AvailabilityCheck { outcome: AvailabilityOutcome }

/** seen — куда записать исход; тому, кому нужен только текст, он не нужен. */
export async function getTourAvailabilityForKuzmich(
  args: AvailabilityArgs, seen: AvailabilityCheck = { outcome: 'none' },
): Promise<string> {
  const tourQuery = (args.tour ?? '').trim();
  if (!tourQuery) return 'Укажи тур: название, ключевое слово или ID.';

  // «Сегодня» — по Камчатке: даты туров местные. Дата проверяется раньше
  // тура: «тур не найден» на недату читалось бы как принятая дата.
  const today = kamchatkaToday();
  const dateFrom = readCalendarDate(args.date_from, today);
  if (dateFrom.kind === 'invalid') throw new McpUserError(invalidDateFromText(dateFrom.raw), 'invalid_date');

  const choice = await resolveTourChoice(tourQuery, { context: args.context });
  if (choice.kind === 'none') {
    return `Тур по запросу "${tourQuery}" не найден среди активных. Не выдумывай даты — предложи выбрать тур через get_tours.`;
  }
  // Продавец или частичное совпадение слов — список без дат: даты первого
  // тура из списка выбрали бы тур за человека (ловушка name-search, 29.10).
  if (choice.kind === 'seller' || choice.kind === 'weak') return choiceListAnswer(tourQuery, choice);
  // Туры нескольких компаний: ответ — о первом по правилу 1в, а первой
  // строкой названы все (агент спрашивает человека, а не выбирает за него).
  const tour = choice.kind === 'one' ? choice.tour : choice.candidates[0];
  seen.outcome = 'checked';
  const body = await availabilityForTour(tour, args, dateFrom, today, seen);
  const head = choice.kind === 'ambiguous' ? [ambiguityNote(tourQuery, choice.candidates)] : [];
  const tail = choice.kind === 'one' ? await samePlaceOffersLine(choice.tour) : '';
  // Как подтвердится заявка и свежи ли даты — до заявки, а не после (#4478).
  return [...head, body, await howConfirmedFor(tour.id), ...(tail ? [tail] : [])].join('\n');
}

async function availabilityForTour(
  tour: ResolvedTour,
  args: AvailabilityArgs,
  dateFrom: Exclude<CalendarDateRead, { kind: 'invalid' }>,
  today: string,
  seen: AvailabilityCheck,
): Promise<string> {

  // «Сегодня» — по Камчатке: даты туров местные. По UTC с 12:00 до 24:00
  // сегодняшнее число на Камчатке уже следующее, и инструмент предлагал
  // вчерашний день как свободный (проба MCP 29.09, 22:05 UTC — «29.09
  // свободно 12» при 30.09 на Камчатке).
  const pastFrom = dateFrom.kind === 'date' && dateFrom.past;
  // Вечером сегодняшний выезд не предлагаем — как витрина (lib/dates/first-offer-day).
  const firstDay = firstOfferDay();
  const asked = dateFrom.kind === 'date' && !dateFrom.past ? dateFrom.date : null;
  const from = asked !== null && asked >= firstDay ? asked : firstDay > today ? firstDay : today;
  const daysRaw = Number(args.days);
  const days = Number.isFinite(daysRaw) ? Math.min(Math.max(Math.trunc(daysRaw), 1), 31) : 14;
  // Поправки запроса называются, а не делаются молча: агент должен знать,
  // что смотрели не то окно, которое он просил.
  const notes = [
    pastFrom ? `Дата ${args.date_from} уже прошла — показываю с ${from === today ? 'сегодняшнего' : 'завтрашнего'} дня по Камчатке.` : '',
    asked !== null && asked < from ? `На Камчатке уже больше ${LAST_OFFER_HOUR}:00, выезд сегодня не предлагаю — показываю с завтрашнего дня.` : '',
    Number.isFinite(daysRaw) && Math.trunc(daysRaw) > 31 ? 'Окно больше 31 дня не смотрю — показываю 31.' : '',
  ].filter(Boolean);
  const to = new Date(Date.parse(from) + (days - 1) * 86400000).toISOString().slice(0, 10);

  try {
    const cache = createPlannerCache();
    const slots = await fetchAvailabilityForTour(String(tour.id), from, to, cache);
    if (slots.length === 0) {
      // «Мест нет» — только когда расписание есть и места разобраны. Тур без
      // календаря (оператор берёт без него) — иной случай: места уточняются у
      // оператора, и create_booking_request отправит ему запрос. До 29.09 оба
      // звучали «реальная занятость из броней», и агент до запроса не доходил.
      const keeps = await tourKeepsSchedule(Number(tour.id));
      if (keeps === false) {
        // Только по сезону (#2244, #2245): окно запроса обрезается сезоном
        // тура. Запрос целиком до сезона — показывается начало сезона, а не
        // пустота: «в ближайшие 14 дней ничего» агент пересказал бы как «дат
        // нет», хотя сезон впереди. Целиком после — следующего сезона в данных
        // нет, и это так и говорится.
        const window = tourRequestWindow(tour, today);
        let wFrom = from;
        let wTo = to;
        if (window.kind === 'season') {
          if (from > window.to) {
            return [...notes,
              `Тур "${tour.title}" (ID${tour.id}): заявки принимаются только по сезону (${windowLabel(window)}), даты с ${dayIn(from, today)} — вне сезона. `
              + 'Следующий сезон в системе не записан — не обещай даты, предложи уточнить у оператора.',
            ].join('\n');
          }
          if (to < window.from) {
            notes.push(`Тур принимает заявки только по сезону (${windowLabel(window)}) — показываю с начала сезона.`);
            wFrom = window.from;
            wTo = new Date(Date.parse(window.from) + (days - 1) * 86400000).toISOString().slice(0, 10);
          } else if (from < window.from) {
            wFrom = window.from;
          }
          if (wTo > window.to) wTo = window.to;
          if (wFrom !== from || wTo !== to) {
            if (to >= window.from) notes.push(`Окно обрезано по сезону тура (${windowLabel(window)}).`);
          }
        }
        // Сначала тело: оно дописывает в notes («число людей не распознано»),
        // и раскрыть notes раньше значило бы потерять эту оговорку.
        const body = await onRequestWindow(tour, wFrom, wTo, args.people, notes, window, today);
        return [
          ...notes, ...body.lines,
          `${requestPageLine(tour, body.firstDate, body.people, today)} Данные на ${shortDate(today)} (по Камчатке).`,
        ].join('\n');
      }
      if (keeps === null) {
        seen.outcome = 'failed';
        return [...notes,
          `Тур "${tour.title}" (ID${tour.id}): свободных дат с ${shortDate(from)} по ${shortDate(to)} не нашёл, а проверить, ведёт ли тур расписание, не смог. `
          + 'Не утверждай, что мест нет, — предложи уточнить у оператора или повторить позже.',
        ].join('\n');
      }
      const people = parsePeople(args.people);
      if (args.people != null && args.people.trim() !== '' && people === null) {
        notes.push(`Число людей «${args.people}» не распознано (нужно 1–30) — ближайшую дату ищу без него.`);
      }
      // Отказ поиска за окном — свой третий исход внутри emptyWindowAnswer,
      // а не внешний «Занятость временно недоступна»: окно-то прочитано.
      const body = await emptyWindowAnswer(tour, from, to, today, people, cache, keeps, seen);
      return [...notes, ...body, ...await platformClosedLines(tour.id, from, to, today)].join('\n');
    }
    const SHOWN = 12;
    const people = parsePeople(args.people);
    if (args.people != null && args.people.trim() !== '' && people === null) {
      notes.push(`Число людей «${args.people}» не распознано (нужно 1–30) — итог не посчитан.`);
    }
    const shown = slots.slice(0, SHOWN);
    // Итог — ТЕМ ЖЕ расчётом, что у самой брони (honestTourPrice → reserveBooking):
    // правила цены тура и заполненность даты. Свой расчёт здесь разошёлся бы
    // с суммой брони, и ассистент назвал бы человеку не ту цифру (разбор UCP
    // 03.10: полная стоимость — до подтверждения). Отказ расчёта на дате —
    // «итог не посчитан», а не пропуск строки и не «от».
    // Группа вне ступеней — «цену называет оператор», сбой — «итог не
    // посчитан» (groupTotalOn): одни слова с окном без календаря и сравнением.
    // Группа больше свободных мест (30.10): на такой дате итог не
    // называется — «свободно 2; итого за 4 чел.» агент пересказал бы как
    // готовую к заявке сумму, а гейт create_booking_request её отклонит.
    const short = (s: { remaining: number }) => people !== null && s.remaining < people;
    // Что гейт заявки сделает на такой дате — тем же правилом (ревью #4193):
    // отказ или заявка оператору запросом. «Не отправляй» — только про отказ.
    const outcome = people !== null && shown.some(short) ? await shortDateOutcomeFor(tour, people, today) : null;
    const viaRequest = (s: { date: string; remaining: number }) => short(s) && outcome?.(s) === 'request';
    const refused = (s: { date: string; remaining: number }) => short(s) && !viaRequest(s);
    const totals = people !== null && tour.base_price != null
      ? await Promise.all(shown.map((s) => (short(s) ? null : groupTotalOn(tour, s.date, people))))
      : null;
    const lines = shown.map((s, i) => {
      // Единица — из тура, а не «р/чел»: у многодневок цена за группу, и
      // агент, прочитавший «140 000 р/чел», называл цену с человека (29.09).
      // Цена на дату может быть переопределена, но единица у неё та же.
      const price = priceForAgent(s.priceOverride ?? tour.base_price, tour.price_unit);
      const t = totals?.[i];
      const total = people !== null && short(s)
        ? (viaRequest(s) ? `; на ${people} чел. мест по календарю не хватит, но ${GROUP_REQUEST_TAIL}` : `; на ${people} чел. мест не хватит`)
        : t && people !== null ? `; ${groupTotalLabel(t, people)}` : '';
      // Число мест назвал Ведар (1543) — пометка вместо числа, объяснение одно на ответ.
      return `- ${shortDate(s.date)} (${s.date}): ${seatsForAgent(s.remaining, s.vedarSeats)}${price ? `, ${price}` : ''}${total}`;
    });
    const more = slots.length > SHOWN
      ? [`…и ещё ${slots.length - SHOWN} дат с местами до ${shortDate(to)} — чтобы увидеть их, сдвиньте date_from.`]
      : [];
    const groupLines = people !== null
      ? [
        ...(shown.some(refused) ? await shortGroupLines(tour, slots, people, to, today, cache, seen) : []),
        ...(shown.some(viaRequest) ? [groupRequestLine(people)] : []),
      ]
      : [];
    return [
      ...notes,
      `Тур "${tour.title}" (ID${tour.id}) — свободные даты (реальная занятость мест):`,
      ...withVedarSeatsNote([...lines, ...more, ...groupLines], people, shown.some((s) => refused(s) && s.vedarSeats === true)),
      ...await platformClosedLines(tour.id, from, to, today),
      // Ссылка — полным адресом: относительная у внешнего агента никуда не
      // ведёт (проверка MCP 29.09).
      `${requestPageLine(tour, shown.find((s) => !refused(s))?.date ?? null, people, today)} Данные на ${shortDate(today)} (по Камчатке).`,
      ...(totals
        ? [`Итог — сумма, которую посчитает заявка на эту дату и число людей (правила цены тура и заполненность даты). ${GROUP_TOTAL_EXCLUDES_SENTENCE}`]
        : ['Итоговую сумму за группу на дату даёт этот же инструмент с параметром people.']),
    ].join('\n');
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[tour-availability] занятость не прочитана', { tourId: tour.id, sqlstate: e?.code, message: e?.message });
    seen.outcome = 'failed';
    return 'Свободные даты по туру этим запросом не получены — не называй даты по памяти; места и дату подтвердит оператор по заявке, предложи оставить заявку или страницу тура.';
  }
}
