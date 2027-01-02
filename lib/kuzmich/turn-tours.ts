/**
 * Туры по вопросу хода — блок данных Кузьмича: подходящие по теме и даты, на
 * которые у них есть места.
 *
 * Что было (разбор ответа гостю сайта 22.12, слово владельца 23.12 «исправь
 * ответы Кузьмича целиком»). Блок «Свободные места» вопроса не читал: брал
 * десять ближайших строк календаря всей витрины. На «Горячие источники на
 * выходные» это были десять туров одной компании на один день, без ссылки на
 * тему и на выходные. Он же называл число мест на датах, которые открыл
 * Ведар, а не оператор (решение владельца 06.12: словами, без числа), и
 * считал «сегодня» по поясу базы.
 *
 * Что стало. Тема вопроса (вид занятия или названный вулкан) ищется тем же
 * указателем каталога, что у get_tours; даты вопроса — `asked-dates`, месяц
 * или сезон — `questionWindow`; места на даты — общей занятостью
 * (`loadFreeDatesInWindow`). Порядок — правило 1в кругом компаний, как у
 * каталога. Строка тура — строка каталога: второго описания тура нет.
 *
 * Ни темы, ни дат в вопросе нет — блока нет: ближайшие даты всех туров уже
 * стоят в каталоге выше. В вопросе об обстановке и в беде — тоже нет: там
 * нужен ответ о безопасности, а не витрина.
 *
 * Каталог передаёт вызывающий (lib/kuzmich/core). Сторожа:
 * tests/unit/kuzmich-turn-tours.test.ts, tests/integration/public-tour-gate.pg.test.ts.
 */
import { askedActivities, isCarRentalAsk, isSafetyOrSituationAsk, wantsTourCards } from '@/lib/ai/booking-intent';
import { namedVolcanoes } from '@/lib/ai/tour-place-relevance';
import { askedDates } from '@/lib/kuzmich/asked-dates';
import { ruDate, type DateWindow } from '@/lib/kuzmich/season-window';
import { questionWindow } from '@/lib/telegram/tourist-tours';
import { detectEmergency } from '@/lib/safety/sos-detector';
import { matchTour, type TourMatchEntry } from '@/lib/search/tour-match';
import { loadFreeDatesInWindow, type FreeDate } from '@/lib/tours/nearest-free-date';
import { toursOnStorefront } from '@/lib/tours/on-storefront';
import { orderOffersByCompanyTurns, OFFER_ORDER_NOTE_AGENT_TURNS, type OfferKeyInput } from '@/lib/tours/offer-order';
import { isPublicTourOutput } from '@/lib/mcp/public-tour-output';
import { seatsForAgent, VEDAR_SEATS_AGENT_NOTE } from '@/lib/tours/seats-origin';

/** Сколько туров печатает блок; остальные — числом и отсылкой к get_tours. */
export const TURN_TOURS_CAP = 6;
/** Сколько дат тура называется в строке. */
const DATES_CAP = 4;

/** То, что блоку нужно от записи каталога (CatalogTourEntry в lib/kuzmich/core). */
export interface TurnTourEntry extends TourMatchEntry {
  line: string;
  /** Та же строка без числа мест — для чата, сайта и агентов. */
  publicLine?: string;
  activityType?: string | null;
  hasSchedule?: boolean;
  /** Сколько дней занимает тур (`tourDays`); нет поля — не известно. */
  days?: number;
  seasonStart?: string | null;
  seasonEnd?: string | null;
  order: OfferKeyInput & { partnerId: string | null };
}

interface Topic {
  /** Как тема названа в заголовке блока. */
  words: string;
  hits: (entry: TurnTourEntry) => boolean;
  /** Названо несколько видов занятий: в туре есть каждый. Назван один — null. */
  hitsAll: ((entry: TurnTourEntry) => boolean) | null;
}

/** Тема вопроса: вулкан по имени важнее вида занятия; темы нет — null. */
function topicOf(question: string): Topic | null {
  const volcanoes = namedVolcanoes(question);
  if (volcanoes.length > 0) {
    return {
      words: volcanoes.join(', '),
      hits: (e) => volcanoes.some((name) => matchTour(e, name) === 'near'),
      hitsAll: null,
    };
  }
  const asked = askedActivities(question);
  if (asked.length === 0) return null;
  const has = (e: TurnTourEntry) => ({ type, word }: { type: string; word: string }) => e.activityType === type || matchTour(e, word) === 'near';
  return {
    words: asked.map(({ word }) => `«${word}…»`).join(', '),
    hits: (e) => asked.some(has(e)),
    hitsAll: asked.length > 1 ? (e) => asked.every(has(e)) : null,
  };
}

/** Туры, где есть всё названное, — первыми (совпадение с вопросом); внутри обеих частей порядок прежний. */
function bestFirst<T>(list: readonly T[], topic: Topic | null, entryOf: (item: T) => TurnTourEntry): T[] {
  const all = topic?.hitsAll;
  if (!all) return [...list];
  return [...list.filter((x) => all(entryOf(x))), ...list.filter((x) => !all(entryOf(x)))];
}

/**
 * Вопрос без темы, но о том, чем занять дни: «что делать на выходных», «куда
 * поехать завтра», «есть свободные места на 5 января». «Как завтра доехать до
 * аэропорта» сюда не входит: даты в нём есть, а витрина туров ни при чём.
 */
const WHAT_TO_DO = /(?<![а-я])(?:что\s+(?:по)?делать|чем\s+(?:можно\s+)?заняться|куда\s+(?:можно\s+)?(?:сходить|съездить|поехать|пойти|податься)|свободн[а-я]*\s+(?:мест|дат))/;

function asksForPlans(question: string): boolean {
  return wantsTourCards(question) || WHAT_TO_DO.test(question.toLowerCase().replace(/ё/g, 'е'));
}

interface TurnWindow extends DateWindow {
  /**
   * Сколько дней в поездке, если человек назвал отрезок: «на выходные» — два,
   * «с 5 по 12 июля» — восемь. Один день («завтра») — это выезд, а месяц — когда
   * удобно; длины поездки они не говорят — null.
   */
  tripDays: number | null;
}

const DAY_MS = 86_400_000;

/** Окно вопроса: названные дни, иначе месяц или сезон; ничего — null. */
export function turnWindow(question: string, now: Date = new Date()): TurnWindow | null {
  const days = askedDates(question, now);
  if (days) {
    const length = Math.round((Date.parse(days.end) - Date.parse(days.start)) / DAY_MS) + 1;
    return { start: days.start, end: days.end, label: days.words, tripDays: length > 1 ? length : null };
  }
  const month = questionWindow(question, now);
  return month && { ...month, tripDays: null };
}

/** Тур длиннее названного отрезка: пятидневный «на выходные» — не о них. */
const tooLongFor = (entry: TurnTourEntry, window: TurnWindow): boolean =>
  window.tripDays !== null && (entry.days ?? 1) > window.tripDays;

/** Выезды, после которых тур успевает кончиться: двухдневный с воскресенья — уже понедельник. */
function fitting(entry: TurnTourEntry, window: TurnWindow, free: readonly FreeDate[]): readonly FreeDate[] {
  if (window.tripDays === null) return free;
  const lastStart = Date.parse(window.end) - ((entry.days ?? 1) - 1) * DAY_MS;
  return free.filter((d) => Date.parse(d.date) <= lastStart);
}

/** Сезон тура накрывает хотя бы день окна; сезон не записан — «не знаю» (null). */
function seasonCovers(entry: TurnTourEntry, window: DateWindow): boolean | null {
  const from = entry.seasonStart?.slice(0, 10) ?? null;
  const to = entry.seasonEnd?.slice(0, 10) ?? null;
  if (!from || !to) return null;
  return from <= window.end && window.start <= to;
}

type OnDates =
  | { state: 'free'; dates: readonly FreeDate[] }
  /** Календаря нет, сезон подходит или не записан: дату подтверждает оператор. */
  | { state: 'ask' }
  | { state: 'none' }
  | { state: 'too_long' };

function onDates(entry: TurnTourEntry, window: TurnWindow, free: readonly FreeDate[]): OnDates {
  if (tooLongFor(entry, window)) return { state: 'too_long' };
  if (free.length > 0) return { state: 'free', dates: free };
  const covers = seasonCovers(entry, window);
  if (entry.order.anyDayOpen === true) return covers === true ? { state: 'ask' } : { state: 'none' };
  if (entry.hasSchedule === false && covers !== false) return { state: 'ask' };
  return { state: 'none' };
}

function dateWords(d: FreeDate): string {
  return `${ruDate(d.date) ?? d.date} — ${isPublicTourOutput() && d.vedar !== true ? 'есть места' : seatsForAgent(d.free, d.vedar)}`;
}

function onDatesWords(on: OnDates): string {
  if (on.state === 'free') {
    const more = on.dates.length > DATES_CAP ? ' и другие даты' : '';
    return on.dates.slice(0, DATES_CAP).map(dateWords).join('; ') + more;
  }
  return 'в календаре дат нет, выезд в эти дни подтверждает оператор по заявке — мест не обещай';
}

/** Блок хода; показывать нечего — пусто. Отказ базы блок называет сам. */
export async function turnToursBlock(
  question: string,
  entries: ReadonlyMap<string, TurnTourEntry> | null,
  now: Date = new Date(),
): Promise<string> {
  if (!entries || entries.size === 0) return '';
  if (isSafetyOrSituationAsk(question) || isCarRentalAsk(question) || detectEmergency(question).detected) return '';
  const topic = topicOf(question);
  const window = turnWindow(question, now);
  if (!topic && (!window || !asksForPlans(question))) return '';

  const about = topic ? ` — ${topic.words}` : '';
  const hits = [...entries].filter(([, e]) => !topic || topic.hits(e));
  if (hits.length === 0) return '';
  // Записи каталога живут в памяти до трёх минут: снятый за это время тур
  // уходит здесь, до любой из строк ниже — и из списка, и из счёта.
  const live = await toursOnStorefront(hits.map(([id]) => id));
  if (live === null) {
    return `ТУРЫ ПО ВОПРОСУ${about}: проверить, какие из них сейчас на витрине, не удалось. Не говори ни «места есть», ни «мест нет» — скажи, что тур и даты подтвердит оператор.`;
  }
  // Отбор упорядочен кругом компаний заново: в каталоге круг шёл по всем
  // турам, и после отбора у одной компании их могло остаться три подряд.
  const matched = bestFirst(orderOffersByCompanyTurns(
    hits.filter(([id]) => live.has(id)),
    ([, e]) => e.order,
    { now },
  ), topic, ([, e]) => e);
  const orderNote = topic?.hitsAll ? `Сначала туры, где есть всё названное; дальше: ${OFFER_ORDER_NOTE_AGENT_TURNS}` : OFFER_ORDER_NOTE_AGENT_TURNS;
  if (matched.length === 0) return '';

  if (!window) {
    const shown = matched.slice(0, TURN_TOURS_CAP);
    return [
      `ТУРЫ ПО ВОПРОСУ${about} (строки каталога). ${orderNote}`,
      ...shown.map(([, e]) => lineOf(e)),
      moreLine(matched.length - shown.length),
    ].filter(Boolean).join('\n');
  }

  const read = await loadFreeDatesInWindow(matched.map(([id]) => id), window.start, window.end);
  if (read.state === 'failed') {
    return `ТУРЫ ПО ВОПРОСУ${about}: места на ${window.label} прочитать не удалось. Не говори ни «места есть», ни «мест нет» — скажи, что свободные даты проверит оператор.`;
  }
  const judged = matched.map(([id, entry]) => {
    const dates = fitting(entry, window, read.byId.get(id) ?? []);
    return { id, entry, dates, on: onDates(entry, window, dates) };
  });
  const going = bestFirst(orderOffersByCompanyTurns(
    judged.filter((x) => x.on.state === 'free' || x.on.state === 'ask'),
    (x) => ({
      id: x.id,
      nearestFreeDate: x.dates[0]?.date ?? null,
      anyDayOpen: x.entry.order.anyDayOpen,
      partnerId: x.entry.order.partnerId,
    }),
    { now },
  ), topic, (x) => x.entry);
  const tooLong = judged.filter((x) => x.on.state === 'too_long').length;
  const notGoing = judged.length - going.length - tooLong;

  if (going.length === 0) {
    // «На ваши даты нет» — ответ, а не молчание. Темой названные туры
    // показываем с их ближайшими датами; без темы перечислять нечего.
    const nearest = topic ? matched.slice(0, TURN_TOURS_CAP) : [];
    return [
      `ТУРЫ ПО ВОПРОСУ${about}: на ${window.label} ${tooLong > 0 ? `нет тура, который помещается в эти дни и имеет свободный выезд (длиннее их — ${tooLong})` : 'ни у одного тура нет свободного выезда в календаре'}. Так и скажи.`,
      ...(nearest.length > 0 ? ['Эти туры в названные дни не идут или в них не помещаются — на эти дни не предлагай:', ...nearest.map(([, e]) => lineOf(e))] : []),
      topic && matched.length > nearest.length ? `Туров по теме, которые в эти дни тоже не идут, ещё ${matched.length - nearest.length}.` : '',
    ].filter(Boolean).join('\n');
  }

  const shown = going.slice(0, TURN_TOURS_CAP);
  const vedar = shown.some((x) => x.dates.slice(0, DATES_CAP).some((d) => d.vedar));
  return [
    `ТУРЫ ПО ВОПРОСУ${about}, даты: ${window.label}. ${orderNote}`,
    ...shown.map((x) => `${lineOf(x.entry)} | НА ЭТИ ДАТЫ: ${onDatesWords(x.on)}`),
    moreLine(going.length - shown.length),
    tooLong > 0 ? `Туров длиннее этих дней: ${tooLong}.` : '',
    topic && notGoing > 0 ? `Туров по теме, у которых на эти даты выезда нет: ${notGoing}.` : '',
    vedar ? VEDAR_SEATS_AGENT_NOTE : '',
  ].filter(Boolean).join('\n');
}

function lineOf(e: TurnTourEntry): string {
  return isPublicTourOutput() ? (e.publicLine ?? e.line) : e.line;
}

function moreLine(n: number): string {
  return n > 0 ? `Подходящих туров ещё ${n} — все отдаёт get_tours.` : '';
}
