/**
 * Дни в словах о местах: «на 28 декабря есть места» подтверждают сведения о
 * 28 декабря, а не о соседнем дне (lib/kuzmich/seat-claims).
 *
 * Год не сверяется: в ответах и выводах инструментов его почти никогда нет.
 * «28-е» без месяца — 28-е любого. «Завтра», «в субботу», «на выходные» —
 * ближайшие такие дни по Камчатке. «Сегодня» не день: «сегодня есть места на
 * тур» говорит о том, что известно сейчас.
 */
import { kamchatkaTodayIso } from '@/lib/booking/date-param';

/** Отрезок дней внутри года; `from` больше `to` — через Новый год. Число — месяц × 100 + день. */
export interface DaySpan {
  from: number;
  to: number;
  /** Названо не число: подойдёт любой из этих дней. */
  either?: readonly DaySpan[];
}

interface Found {
  start: number;
  end: number;
  spans: DaySpan[];
}

const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя](?![а-яё])', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const JOIN = '\\s*(?:,|и(?![а-яё])|по(?![а-яё])|до(?![а-яё])|[–—-])\\s*';
const DAY_RE = new RegExp(
  '(?<!\\d)\\d{4}-(\\d{2})-(\\d{2})(?!\\d)'
  + '|(?<![\\d.,])(\\d{1,2})\\.(\\d{2})(?:\\.\\d{4})?(?!\\d|\\s*(?:км|м|ч)(?![а-яё]))'
  + `|(?<![\\d.,])((?:\\d{1,2}(?:-?(?:го|е))?${JOIN}){0,9})(\\d{1,2})(?:-?(?:го|е))?\\s+(${MONTHS.join('|')})[а-яё]*`, 'gi');
const RANGE_RE = /^\s*(?:по|до|[–—-])\s*$/i;

/** Дней в месяце. 29 февраля не считается: в списке дат его почти никогда нет. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const dayNumber = (month: number, day: number): number | null =>
  (month >= 1 && month <= 12 && day >= 1 && day <= 31 ? month * 100 + day : null);

/** «27, 28 и 29 декабря» — три дня, «с 27 по 30 декабря» — отрезок. */
function listed(head: string, last: number, month: number): DaySpan[] {
  const parts = [...head.matchAll(/(\d{1,2})(?:-?(?:го|е))?\s*(,|и|по|до|[–—-])/gi)];
  const days = [...parts.map((m) => Number(m[1])), last].map((d) => dayNumber(month, d));
  const spans: DaySpan[] = [];
  days.forEach((day, i) => {
    if (day === null) return;
    const joined = i > 0 && RANGE_RE.test(parts[i - 1]![2]!) ? spans[spans.length - 1] : undefined;
    if (joined) joined.to = day;
    else spans.push({ from: day, to: day });
  });
  return spans;
}

function findDays(text: string): Found[] {
  const found: Found[] = [];
  for (const m of text.matchAll(DAY_RE)) {
    const end = m.index + m[0].length;
    const month = m[7] ? MONTHS.findIndex((re) => new RegExp(`^${re}`, 'i').test(m[7]!)) + 1 : Number(m[1] ?? m[4]);
    const spans = m[7] ? listed(m[5]!, Number(m[6]), month) : listed('', Number(m[2] ?? m[3]), month);
    if (spans.length === 0) continue;
    const prev = found[found.length - 1];
    // «с 27.12 по 03.01», «30 декабря – 3 января» — отрезок между двумя датами.
    if (prev && RANGE_RE.test(text.slice(prev.end, m.index))) {
      prev.spans[prev.spans.length - 1]!.to = spans[0]!.from;
      prev.spans.push(...spans.slice(1));
      prev.end = end;
    } else {
      found.push({ start: m.index, end, spans });
    }
  }
  return found;
}

export const daysIn = (text: string): DaySpan[] => findDays(text).flatMap((f) => f.spans);

const oneOf = (days: readonly number[]): DaySpan[] => (days.length === 0 ? [] : [{ from: 0, to: 0, either: days.map((day) => ({ from: day, to: day })) }]);

/** «на 28-е», «28-го» без месяца; «1-е место», «80-е годы» — не даты. */
const ORDINAL_RE = /(?<![\d.,])(\d{1,2})-?(?:го|е)(?![а-яё])(?!\s*(?:мест|год|этаж|ряд|класс|дн[яе]))/gi;
/** Даты ответа: числом с месяцем и числом без него. */
function findSaid(text: string): Found[] {
  const dated = findDays(text);
  const bare = [...text.matchAll(ORDINAL_RE)].filter((m) => !dated.some((d) => m.index >= d.start && m.index < d.end)).map((m) => ({
    start: m.index, end: m.index + m[0].length, spans: oneOf(MONTH_DAYS.flatMap((_, month) => dayNumber(month + 1, Number(m[1])) ?? [])),
  }));
  return [...dated, ...bare.filter((b) => b.spans.length > 0)].sort((a, b) => a.start - b.start);
}

const WEEKDAYS = ['воскресень', 'понедельник', 'вторник', 'сред[аыуе](?![а-яё])', 'четверг', 'пятниц', 'суббот'];
const WORD_RE = new RegExp(`(?<![а-яё])(следующ[а-яё]+\\s+)?(?:(послезавтра)|(завтра)|(выходн)|(${WEEKDAYS.join('|')}))[а-яё]*`, 'gi');
/** «Завтра», «в субботу», «на выходные» — днями ближайшей недели, «в следующую субботу» — двух. */
function findWords(text: string): Found[] {
  const [y, m, d] = kamchatkaTodayIso().split('-').map(Number) as [number, number, number];
  const ahead = (days: number): Date => new Date(Date.UTC(y, m - 1, d + days));
  return [...text.matchAll(WORD_RE)].map((w) => {
    const weekday = w[5] ? WEEKDAYS.findIndex((re) => new RegExp(`^${re}`, 'i').test(w[5]!)) : -1;
    const fits = (day: Date, i: number): boolean => (w[2] ? i === 2 : w[3] ? i === 1 : w[4] ? day.getUTCDay() % 6 === 0 : day.getUTCDay() === weekday);
    const days = Array.from({ length: w[1] ? 15 : 8 }, (_, i) => ahead(i)).filter(fits);
    return { start: w.index, end: w.index + w[0].length, spans: oneOf(days.map((day) => (day.getUTCMonth() + 1) * 100 + day.getUTCDate())) };
  });
}

/** Все дни, о которых говорит предложение ответа. */
export function daysSaid(text: string): DaySpan[] {
  const dated = findSaid(text);
  return (dated.length > 0 ? dated : findWords(text)).flatMap((f) => f.spans);
}

const has = ({ from, to }: DaySpan, day: number): boolean => (from <= to ? day >= from && day <= to : day >= from || day <= to);
/** Сведения — о дне из ответа? */
export const daysMeet = (fact: DaySpan, said: DaySpan): boolean =>
  (said.either ?? [said]).some((day) => has(fact, day.from) || has(day, fact.from));

const YEAR = MONTH_DAYS.flatMap((days, m) => Array.from({ length: days }, (_, d) => (m + 1) * 100 + d + 1));
/** Каждый день отрезка — отдельно. */
export const eachDay = (span: DaySpan): DaySpan[] =>
  (span.from === span.to ? [span] : YEAR.filter((day) => has(span, day)).map((day) => ({ from: day, to: day })));

/** Предлог перед датой и то, что стоит до него: начало фразы, знак или слова о местах. */
const LIST_START_RE = /(?:^|[(:;,—–]|мест[ао]?|есть|свободно|(?<![а-яё])и)\s*(?:(?<![а-яё])(на|в|с)\s+)?$/i;
/** «на 27 декабря и на 28 декабря», «на 27.12, на 28.12» — речь об обоих днях; «до 20 декабря, на 27 декабря», «заезд 27 декабря, 28 декабря…» — о разном. */
function sameList(text: string, a: Found, b: Found): boolean {
  const gap = /^\s*(,?\s*(?:и|или|а\s+также)(?![а-яё])|,)?\s*(на|во?|с)?\s*$/i.exec(text.slice(a.end, b.start));
  if (!gap?.[1]) return false;
  if (gap[1] !== ',') return true;
  const lead = LIST_START_RE.exec(text.slice(0, a.start));
  return lead !== null && (!gap[2] || (lead[1] ?? '').toLowerCase() === gap[2].toLowerCase());
}

/** После даты фраза кончилась или говорит о том же: «…и на 28 декабря тоже». Иначе дата — уже о другом: «…, на 7 января мест нет». */
const ENDS_RE = /^\s*(?:$|[.,;!?()]|(?:(?:тоже|также|ещ[её]|пока|есть|будут|остались)\s*){1,3}(?:$|[.,;!?()]))/i;

/** «Есть места на 27 декабря, на 7 января мест нет»: первая дата уже занята своими словами о местах. */
const TOLD_RE = /(?<![а-яё])(?:мест[ао]?|есть|нет)\s+(?:на|в|с)?\s*$/i;

/** День назван словом, которого не прочитать: дата дальше в предложении — о другом. */
const WORD_DAY_RE = /(?<![а-яё])(?:сегодня|праздник|каникул)/i;

/** Дни словами перед местом `end` («в субботу и воскресенье есть места»), а если их нет и `after` — за ним. */
function wordsAround(sentence: string, end: number, after: boolean): DaySpan[] {
  const words = findWords(sentence);
  const before = words.filter((w) => w.end <= end);
  if (before.length === 0 && !after) return [];
  const list = before.length > 0 ? before.reverse() : words;
  const last = list.findIndex((w, i) => i === list.length - 1 || !(before.length > 0 ? sameList(sentence, list[i + 1]!, w) : sameList(sentence, w, list[i + 1]!)));
  return list.slice(0, last + 1).flatMap((w) => w.spans);
}

/**
 * О каких днях сказано в куске предложения: даты в нём самом, сразу за ним,
 * перед ним, иначе — после. `none` — сказано «мест нет»: дата после такого
 * обычно уже о другом дне («мест нет, ближайшая дата — 19 июля»).
 */
export function daysOfClaim(sentence: string, start: number, end: number, none = false): DaySpan[] {
  const days = findSaid(sentence);
  const spans = (first: number, last: number): DaySpan[] => days.slice(first, last + 1).flatMap((d) => d.spans);
  const next = days.findIndex((d) => d.start >= end);
  /** Дата после слов о местах и перечисленные за ней. */
  const following = (): { days: DaySpan[]; ended: boolean } => {
    let last = next;
    while (last < days.length - 1 && sameList(sentence, days[last]!, days[last + 1]!)) last++;
    const ended = (): boolean => ENDS_RE.test(sentence.slice(days[last]!.end));
    while (last > next && !ended()) last--;
    return { days: spans(next, last), ended: ended() };
  };
  const known = days.filter((d) => d.end <= end).length - 1;
  const inside = known >= 0 && days[known]!.start >= start;
  const gap = next < 0 ? null : /^\s*(,?\s*(?:и|или|а\s+также)(?![а-яё]))?\s*(?:на|в|с)?\s*$/i.exec(sentence.slice(end, days[next]!.start));
  if (gap && !gap[1] && !inside) return following().days;
  if (known < 0) {
    const words = wordsAround(sentence, end, next < 0);
    if (words.length > 0) return words;
  }
  if (known < 0) return next < 0 || none || WORD_DAY_RE.test(sentence.slice(0, end)) ? [] : following().days;
  let first = known;
  while (first > 0 && sameList(sentence, days[first - 1]!, days[first]!) && !TOLD_RE.test(sentence.slice(0, days[first - 1]!.start))) first--;
  // «На 27 декабря есть места и на 28 декабря» — тоже о местах; «…и 28 декабря выезд» — нет.
  const more = gap?.[1] ? following() : null;
  return [...spans(first, known), ...(more?.ended ? more.days : [])];
}
