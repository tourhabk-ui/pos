/**
 * Дни в словах о местах: «на 28 декабря есть места» подтверждают сведения о
 * 28 декабря, а не о соседнем дне (lib/kuzmich/seat-claims).
 *
 * Год не сверяется: в ответах и выводах инструментов его почти никогда нет.
 * «Завтра» и дни недели — не дни: без сегодняшней даты их не прочитать.
 */

/** Отрезок дней внутри года; `from` больше `to` — через Новый год. Число — месяц × 100 + день. */
export interface DaySpan {
  from: number;
  to: number;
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
  + `|(?<![\\d.,])((?:\\d{1,2}(?:-?го)?${JOIN}){0,9})(\\d{1,2})(?:-?го)?\\s+(${MONTHS.join('|')})[а-яё]*`, 'gi');
const RANGE_RE = /^\s*(?:по|до|[–—-])\s*$/i;

const dayNumber = (month: number, day: number): number | null =>
  (month >= 1 && month <= 12 && day >= 1 && day <= 31 ? month * 100 + day : null);

/** «27, 28 и 29 декабря» — три дня, «с 27 по 30 декабря» — отрезок. */
function listed(head: string, last: number, month: number): DaySpan[] {
  const parts = [...head.matchAll(/(\d{1,2})(?:-?го)?\s*(,|и|по|до|[–—-])/gi)];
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

const has = ({ from, to }: DaySpan, day: number): boolean => (from <= to ? day >= from && day <= to : day >= from || day <= to);
export const daysMeet = (a: DaySpan, b: DaySpan): boolean => has(a, b.from) || has(b, a.from);

/** О каких днях сказано в куске предложения: дата в нём самом, сразу за ним, перед ним, иначе — после. */
export function daysOfClaim(sentence: string, start: number, end: number): DaySpan[] {
  const inside = daysIn(sentence.slice(start, end));
  if (inside.length > 0) return inside;
  const days = findDays(sentence);
  const next = days.find((d) => d.start >= end);
  if (next && /^\s*(?:на|в|с)?\s*$/i.test(sentence.slice(end, next.start))) return next.spans;
  return (days.filter((d) => d.end <= start).pop() ?? next)?.spans ?? [];
}
