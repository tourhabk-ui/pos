/**
 * Календарь занятости (#5013, раздел 4): правила дат, слова и разбор текста —
 * без базы. Одни на /m, бота и сервер, поэтому «закроется» на экране и
 * «закрыто» в базе считаются одинаково.
 *
 * Причину видит только партнёр: туристу и в публичные ответы она не идёт.
 * Числа людей и мест здесь нет.
 */
import { isRealDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { dayWords } from '@/lib/requests/reschedule/rules';

export type ClosureReason = 'no_seats' | 'not_working' | 'weather';
export type ClosureMode = 'day' | 'period' | 'weekly';

export const CLOSURE_REASONS: ReadonlyArray<{ id: ClosureReason; label: string; hint: string; cell: string }> = [
  { id: 'no_seats', label: 'Нет мест', hint: 'новые заявки на эти дни не проходят', cell: 'нет мест' },
  { id: 'not_working', label: 'Не работаю', hint: 'выходные, отпуск, другая работа', cell: 'не раб.' },
  { id: 'weather', label: 'Погода', hint: 'выезд невозможен по погоде или предупреждению', cell: 'погода' },
];
export const reasonLabel = (r: ClosureReason): string => CLOSURE_REASONS.find((x) => x.id === r)!.label;
/** Причина по слову из календаря; null — закрыто другой дверью своими словами. */
export const reasonOfLabel = (label: string | null): ClosureReason | null => CLOSURE_REASONS.find((x) => x.label === label)?.id ?? null;

export const MODE_LABELS: Readonly<Record<ClosureMode, string>> = { day: 'День', period: 'Период', weekly: 'Повтор по дням' };
/** 1 — понедельник … 7 — воскресенье. */
export const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;
const WEEKDAY_BY = ['понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам', 'воскресеньям'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** Закрыть можно не дальше года вперёд: дальше витрина дат не показывает. */
export const CLOSURE_MAX_DAYS = 366;
/** Сколько туров можно назвать поимённо: список должен поместиться в запрос (2000 байт). */
export const CLOSURE_MAX_TOURS = 90;

export interface ClosureDates { mode: ClosureMode; from: string; to: string; weekdays: readonly number[] }
export type Expanded = { ok: true; dates: string[] } | { ok: false; why: string };

export const weekdayOf = (iso: string): number => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const closureHorizon = (today: string): string => shiftDate(today, CLOSURE_MAX_DAYS);

/** Дни правила; обе границы включаются. */
export function expandDates(d: ClosureDates, today: string): Expanded {
  const to = d.mode === 'day' ? d.from : d.to;
  if (!isRealDate(d.from) || !isRealDate(to)) return { ok: false, why: 'Такой даты нет в календаре. Проверьте даты.' };
  if (to < d.from) return { ok: false, why: 'Последний день раньше первого. Проверьте даты.' };
  if (d.from < today) return { ok: false, why: 'Эта дата уже прошла. Выберите сегодняшний день или позже.' };
  if (to > closureHorizon(today)) return { ok: false, why: 'Закрыть можно не дальше года вперёд. Выберите дату конца ближе.' };
  if (d.mode === 'weekly' && d.weekdays.length === 0) return { ok: false, why: 'Выберите хотя бы один день недели.' };
  const dates: string[] = [];
  for (let x = d.from; x <= to; x = shiftDate(x, 1)) if (d.mode !== 'weekly' || d.weekdays.includes(weekdayOf(x))) dates.push(x);
  return dates.length > 0 ? { ok: true, dates } : { ok: false, why: 'В этом отрезке нет выбранных дней недели. Проверьте даты «С» и «По».' };
}

// ── Слова ────────────────────────────────────────────────────────────────────

export function plural(n: number, one: string, few: string, many: string): string {
  const a = n % 100;
  const b = n % 10;
  if (a > 10 && a < 20) return many;
  return b === 1 ? one : b > 1 && b < 5 ? few : many;
}
export const daysCount = (n: number): string => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
export const requestsCount = (n: number): string => `${n} ${plural(n, 'заявка', 'заявки', 'заявок')}`;
export const toursCount = (n: number): string => `${n} ${plural(n, 'тур', 'тура', 'туров')}`;

/** «12–15 января», «30 декабря – 2 января», «9 января». */
export function spanWords(from: string, to: string): string {
  if (from === to) return dayWords(from);
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))}–${dayWords(to)}` : `${dayWords(from)} – ${dayWords(to)}`;
}

const listWords = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} и ${xs[xs.length - 1]}`);

/** «12–15 января»; повтор — «по субботам и воскресеньям с 2 января по 28 февраля». */
export function closureDatesWords(d: ClosureDates): string {
  if (d.mode !== 'weekly') return spanWords(d.from, d.mode === 'day' ? d.from : d.to);
  const days = [...d.weekdays].sort((a, b) => a - b).map((w) => WEEKDAY_BY[w - 1]!);
  return `по ${listWords(days)} с ${dayWords(d.from)} по ${dayWords(d.to)}`;
}

/** «закрыт» у дня, «закрыты» у отрезка: «9 января закрыто», «12–15 января закрыты». */
export const closedVerb = (d: ClosureDates): string => (d.mode === 'day' || d.from === d.to ? 'закрыто' : 'закрыты');

/** «9, 10 и 24 янв» без повтора месяца: «10, 17, 24, 31 янв», «30 дек, 2 янв». Подряд идущие — отрезком. */
export function shortDates(dates: readonly string[]): string {
  const runs: Array<[string, string]> = [];
  for (const d of [...new Set(dates)].sort()) {
    const last = runs[runs.length - 1];
    if (last && shiftDate(last[1], 1) === d) last[1] = d;
    else runs.push([d, d]);
  }
  const m = (d: string): string => MONTHS_SHORT[Number(d.slice(5, 7)) - 1]!;
  const n = (d: string): string => String(Number(d.slice(8)));
  return runs.map(([a, b], i) => {
    const next = runs[i + 1];
    const tail = next && next[0].slice(0, 7) === b.slice(0, 7) ? '' : ` ${m(b)}`;
    if (a === b) return `${n(a)}${tail}`;
    if (shiftDate(a, 1) === b && a.slice(0, 7) === b.slice(0, 7)) return `${n(a)}, ${n(b)}${tail}`;
    return a.slice(0, 7) === b.slice(0, 7) ? `${n(a)}–${n(b)}${tail}` : `${n(a)} ${m(a)} – ${n(b)} ${m(b)}`;
  }).join(', ');
}

// ── Календарь месяца ─────────────────────────────────────────────────────────

/** Закрытые туры одной даты с одной причиной; `tours: 'all'` — все туры партнёра. */
export interface ClosedGroup {
  date: string;
  by: 'partner' | 'vedar';
  reason: ClosureReason | null;
  /** Причина словами, как она записана. */
  words: string;
  tours: string[] | 'all';
}

export interface DayView {
  state: 'open' | 'part' | 'closed';
  /** Подпись клетки: «× нет мест», «часть закрыта». */
  cell: string;
  closed: Array<ClosedGroup & { tours: string[] }>;
  requests: boolean;
  warning: boolean;
}

export interface MonthData {
  tours: ReadonlyArray<{ id: string; title: string }>;
  closed: readonly ClosedGroup[];
  requests: ReadonlyArray<{ date: string; tours: string[] }>;
  warnings: ReadonlyArray<{ date: string; tours: string[] }>;
}

/** Состояние дня для выбранных туров. */
export function dayView(m: MonthData, selected: readonly string[], date: string): DayView {
  const sel = new Set(selected);
  const closed = m.closed.filter((c) => c.date === date)
    .map((c) => ({ ...c, tours: c.tours === 'all' ? [...selected] : c.tours.filter((t) => sel.has(t)) }))
    .filter((c) => c.tours.length > 0);
  const n = new Set(closed.flatMap((c) => c.tours)).size;
  const state = n === 0 ? 'open' : n < sel.size ? 'part' : 'closed';
  const cells = new Set(closed.map((c) => (c.by === 'vedar' ? 'Ведар' : CLOSURE_REASONS.find((r) => r.id === c.reason)?.cell ?? 'закрыто')));
  const has = (xs: MonthData['requests']): boolean => xs.some((r) => r.date === date && r.tours.some((t) => sel.has(t)));
  return {
    state, closed, requests: has(m.requests), warning: has(m.warnings),
    cell: state === 'open' ? '' : state === 'part' ? 'часть закрыта' : `× ${cells.size === 1 ? [...cells][0] : 'закрыто'}`,
  };
}

/** «9 янв — нет мест · 10, 17, 24, 31 янв — не работаю»; туры названы, когда закрыты не все выбранные. */
export function closedSummary(m: MonthData, selected: readonly string[], dates: readonly string[]): string[] {
  const title = new Map(m.tours.map((t) => [t.id, t.title]));
  const groups = new Map<string, { words: string; dates: string[] }>();
  for (const date of dates) {
    for (const c of dayView(m, selected, date).closed) {
      const where = c.tours.length === selected.length ? '' : ` (${c.tours.map((t) => `«${title.get(t) ?? 'тур'}»`).join(', ')})`;
      const words = `${c.by === 'vedar' ? 'закрыто Ведаром' : c.words.charAt(0).toLowerCase() + c.words.slice(1)}${where}`;
      const g = groups.get(words) ?? { words, dates: [] };
      g.dates.push(date);
      groups.set(words, g);
    }
  }
  return [...groups.values()].sort((a, b) => a.dates[0]!.localeCompare(b.dates[0]!)).map((g) => `${shortDates(g.dates)} — ${g.words}`);
}

// ── Текст в чате ─────────────────────────────────────────────────────────────

const CMD = /^(?:я\s+)?занят[аоы]?(?=[\s,:]|$)/;
const MONTH_STEMS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const DATE_RE = new RegExp(`(\\d{1,2})\\.(\\d{1,2})(?:\\.(\\d{4}|\\d{2}))?|(\\d{1,2})(?![\\d.])(?:\\s*(?:-?го)?\\s+(${MONTH_STEMS.join('|')})[а-я]*(?:\\s+(\\d{4}))?)?`, 'g');
const WEEKDAY_RE: ReadonlyArray<[RegExp, number[]]> = [
  [/(?:^|[^а-я])выходны(?:м|е|х)(?![а-я])/, [6, 7]], [/(?:^|[^а-я])будн(?:ям|и|ие|ям)(?![а-я])/, [1, 2, 3, 4, 5]],
  [/понедельник/, [1]], [/вторник/, [2]], [/(?:^|[^а-я])сред(?:ам|у|ы)(?![а-я])/, [3]], [/четверг/, [4]], [/пятниц/, [5]], [/суббот/, [6]], [/воскресень/, [7]],
];

export interface BusyText { mode: ClosureMode; from: string; to: string | null; weekdays: number[]; allTours: boolean }
export type ParsedBusy = { ok: true; value: BusyText } | { ok: false; why: string };

export const BUSY_EXAMPLES = 'Напишите, например: «занят 9 января», «занят с 12 по 15 января» или «занят по субботам до 28 февраля».';

/** Команда ли это: «занят» и что-то похожее на дату. «Занят, отвечу позже» — не команда. */
export function isBusyCommand(text: string): boolean {
  const t = norm(text);
  return t.length <= 200 && CMD.test(t) && hasDates(t);
}
const norm = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
const hasDates = (t: string): boolean => /\d/.test(t) || /(?:^|[^а-я])(?:сегодня|завтра|послезавтра)(?![а-я])/.test(t) || WEEKDAY_RE.some(([re]) => re.test(t));

/**
 * «9 января», «с 12 по 15 января», «по субботам и воскресеньям до 31 марта» —
 * правилами, без модели. Непонятное не угадывается. У повтора без даты конца
 * `to` — null: её спросят.
 */
export function parseBusyText(text: string, today: string): ParsedBusy {
  const t = norm(text).replace(CMD, ' ')
    .replace(/послезавтра/g, shiftDate(today, 2).split('-').reverse().join('.'))
    .replace(/завтра/g, shiftDate(today, 1).split('-').reverse().join('.'))
    .replace(/сегодня/g, today.split('-').reverse().join('.'));
  const weekdays = [...new Set(WEEKDAY_RE.flatMap(([re, d]) => (re.test(t) ? d : [])))].sort((a, b) => a - b);
  const raw = [...t.matchAll(DATE_RE)].map((m) => ({
    d: Number(m[1] ?? m[4]), y: m[3] ?? m[6] ?? null, at: m.index, end: m.index + m[0].length,
    m: m[2] ? Number(m[2]) : m[5] ? MONTH_STEMS.findIndex((s) => new RegExp(`^${s}`).test(m[5]!)) + 1 : 0,
  }));
  for (let i = raw.length - 2; i >= 0; i -= 1) if (!raw[i]!.m) raw[i]!.m = raw[i + 1]!.m;
  if (raw.some((r) => !r.m)) return { ok: false, why: `Не понял месяц. ${BUSY_EXAMPLES}` };
  const found: string[] = [];
  for (const r of raw) {
    const mk = (y: number): string => `${y}-${String(r.m).padStart(2, '0')}-${String(r.d).padStart(2, '0')}`;
    const y0 = Number(today.slice(0, 4));
    const years = r.y ? [Number(r.y.length === 2 ? `20${r.y}` : r.y)] : [y0, y0 + 1, y0 + 2];
    const iso = years.map(mk).find((x) => isRealDate(x) && (r.y !== null || x >= (found[found.length - 1] ?? today)));
    if (!iso) return { ok: false, why: `Такой даты нет в календаре. ${BUSY_EXAMPLES}` };
    found.push(iso);
  }
  const allTours = /(?:^|[^а-я])все(?:м)?\s+(?:мои(?:м)?\s+)?тур/.test(t);
  const done = (mode: ClosureMode, from: string, to: string | null): ParsedBusy => ({ ok: true, value: { mode, from, to, weekdays, allTours } });
  if (weekdays.length > 0) {
    if (found.length > 2) return { ok: false, why: `Не понял даты. ${BUSY_EXAMPLES}` };
    if (found.length === 2) return done('weekly', found[0]!, found[1]!);
    // Одна дата: «с 10 января» — начало, иначе («до 31 марта») — конец.
    if (found.length === 1) return /(?:^|[^а-я])со?\s*$/.test(t.slice(0, raw[0]!.at)) ? done('weekly', found[0]!, null) : done('weekly', today, found[0]!);
    return done('weekly', today, null);
  }
  if (found.length === 0) return { ok: false, why: `Дат в сообщении не нашёл. ${BUSY_EXAMPLES}` };
  if (found.length === 1) return done('day', found[0]!, found[0]!);
  const between = t.slice(raw[0]!.end, raw[1]!.at);
  const range = /^\s*-\s*$/.test(between) || /^\s*(?:по|до)\s*$/.test(between);
  const next = /^\s*(?:и|,)\s*$/.test(between) && shiftDate(found[0]!, 1) === found[1];
  if (found.length === 2 && (range || next)) return done('period', found[0]!, found[1]!);
  return { ok: false, why: `За один раз закрою один день, период подряд или повтор по дням недели. ${BUSY_EXAMPLES}` };
}
