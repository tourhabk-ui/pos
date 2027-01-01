/**
 * Перенос выезда (#5013): правила дат, разбор текста и слова — без базы.
 *
 * Слова одни на мини-приложение, бота и страницу заявки: тексты собираются
 * здесь, а экраны их только показывают. Числа людей на выезде в них нет.
 */
import { escapeLine } from '@/lib/text/escape-html';
import { isRealDate } from '@/lib/analytics/kamchatka-day';

export const ALT_DATES_MIN = 2;
export const ALT_DATES_MAX = 3;
/** Причина закрытия исходной даты — её видит только партнёр. */
export const RESCHEDULE_CLOSE_REASON = 'Погода';

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

const dow = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** «6 января». */
export const dayWords = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
/** «2 января, суббота». */
export const dayWithWeekday = (iso: string): string => `${dayWords(iso)}, ${WEEKDAYS[dow(iso)]}`;
/** «6 января (ср)» — подпись кнопки. */
export const dayButton = (iso: string): string => `${dayWords(iso)} (${WEEKDAYS_SHORT[dow(iso)]})`;

/** «6, 7 и 9 января», «30 января и 2 февраля». */
export function daysList(dates: readonly string[]): string {
  const sorted = [...dates].sort();
  const parts = sorted.map((d, i) => {
    const next = sorted[i + 1];
    return next && next.slice(0, 7) === d.slice(0, 7) ? String(Number(d.slice(8, 10))) : dayWords(d);
  });
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]}`;
}

/** Почему день нельзя предложить; null — можно. */
export type DayBlock = 'past' | 'original' | 'closed' | 'closed_by_vedar' | 'out_of_season' | 'too_far';

export const DAY_BLOCK_WORDS: Readonly<Record<DayBlock, string>> = {
  past: 'уже прошло',
  original: 'это дата, которую вы переносите',
  closed: 'закрыто вами',
  closed_by_vedar: 'закрыто Ведаром',
  out_of_season: 'вне сезона тура',
  too_far: 'дальше года вперёд',
};

export const TOO_MANY_DATES = 'Можно предложить не больше трёх дат. Чтобы выбрать другую, снимите одну из выбранных.';

/** Нажатие на день: снять или добавить. Четвёртая не добавляется. */
export function toggleDate(dates: readonly string[], date: string): { dates: string[]; full: boolean } {
  if (dates.includes(date)) return { dates: dates.filter((d) => d !== date), full: false };
  if (dates.length >= ALT_DATES_MAX) return { dates: [...dates], full: true };
  return { dates: [...dates, date].sort(), full: false };
}

export type ParsedDates =
  | { ok: true; dates: string[] }
  | { ok: false; why: string };

const WORD_MONTH = new RegExp(`(${MONTHS.map((m) => m.slice(0, 3)).join('|')}|мая|май)[а-яё]*`, 'i');
const ASK = 'Напишите 2–3 даты, например: «6, 7 и 9 января».';

/** Похоже ли сообщение на даты — или это вопрос помощнику, который ждать дат не обязан. */
export const looksLikeDates = (text: string): boolean => text.length <= 200
  && (/\d/.test(text) || /январ|феврал|март|апрел|(?:^|[^а-я])ма[йя](?:[^а-я]|$)|июн|июл|август|сентябр|октябр|ноябр|декабр/i.test(text));

/**
 * «6, 7 и 9 января», «30 января и 2 февраля», «06.01, 07.01» — правилами, без
 * модели. Дата без года — ближайшая, начиная с сегодняшнего дня. Непонятное
 * не угадывается: вопрос вместо догадки.
 */
export function parseDatesText(text: string, today: string): ParsedDates {
  const t = text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  if (/\d\s*(?:-|–|—)\s*\d|(?:^|[^а-я])со?\s+\d.*[^а-я]по\s+\d/.test(t)) return { ok: false, why: `Период целиком не предлагаю. ${ASK}` };
  const year0 = Number(today.slice(0, 4));
  const iso = (d: number, m: number, y?: number): string | null => {
    const mk = (yy: number): string => `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (y) return isRealDate(mk(y)) ? mk(y) : null;
    for (const yy of [year0, year0 + 1]) if (isRealDate(mk(yy)) && mk(yy) >= today) return mk(yy);
    return null;
  };
  const found: Array<string | null> = [];
  let rest = t.replace(/(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2}))?/g, (_m, d: string, m: string, y?: string) => {
    found.push(iso(Number(d), Number(m), y ? Number(y.length === 2 ? `20${y}` : y) : undefined));
    return ' ';
  });
  let pending: number[] = [];
  for (const token of rest.match(/\d+|[а-я]+/g) ?? []) {
    if (/^\d+$/.test(token)) {
      // «9 января 2027»: год после месяца — не день.
      if (token.length === 4) continue;
      pending.push(Number(token));
      continue;
    }
    const mm = WORD_MONTH.exec(token);
    if (!mm || mm.index !== 0) continue;
    const month = MONTHS.findIndex((m) => m.slice(0, 3) === (mm[1]!.startsWith('ма') && !mm[1]!.startsWith('мар') ? 'мая' : mm[1]!)) + 1;
    for (const d of pending) found.push(iso(d, month));
    pending = [];
  }
  rest = '';
  if (pending.length > 0) return { ok: false, why: `Не понял месяц у ${pending.length === 1 ? 'даты' : 'дат'} ${pending.join(', ')}. ${ASK}` };
  if (found.length === 0) return { ok: false, why: `Дат в сообщении не нашёл. ${ASK}` };
  if (found.some((d) => d === null)) return { ok: false, why: `Такой даты нет в календаре. ${ASK}` };
  const dates = [...new Set(found as string[])].sort();
  if (dates.length < ALT_DATES_MIN) return { ok: false, why: `Нужно хотя бы две даты. ${ASK}` };
  if (dates.length > ALT_DATES_MAX) return { ok: false, why: `Дат больше трёх. ${ASK}` };
  return { ok: true, dates };
}

// ── Сообщение туристу ────────────────────────────────────────────────────────

export const OFFER_TITLE = 'Предложение перенести выезд';
export const CANNOT_WORDS = 'Не смогу в эти даты';
export const WRITE_ORGANIZER = 'Написать организатору';

export interface OfferWords {
  tourTitle: string;
  originalDate: string;
  reason: string;
  altDates: readonly string[];
  altWarned: readonly string[];
}

/** Абзацы сообщения — без заголовка и разметки: одни на чат, предпросмотр и страницу заявки. */
export function offerParagraphs(o: OfferWords): string[] {
  const warned = o.altDates.filter((d) => o.altWarned.includes(d));
  return [
    `Выезд ${dayWords(o.originalDate)} «${o.tourTitle}» предлагают перенести. Причина: ${o.reason.replace(/[.\s]+$/, '')}.`,
    'Выберите удобную дату или ответьте «Не смогу». Ваш выбор — заявка, не бронь: дату подтвердит организатор.',
    ...(warned.length > 0
      ? [`На ${daysList(warned)} сейчас тоже есть предупреждение — учтите это при выборе.`]
      : []),
  ];
}

export const offerHtml = (o: OfferWords): string =>
  [`<b>${OFFER_TITLE}</b>`, ...offerParagraphs(o).map(escapeLine)].join('\n\n');

export const warnedMark = (o: Pick<OfferWords, 'altWarned'>, date: string): string => (o.altWarned.includes(date) ? ' — предупреждение' : '');

// ── Кнопки туриста ───────────────────────────────────────────────────────────

const PRESS_RE = /^wr:([0-9a-f]{32}):(\d{6}|n|w)$/;
const PREFIX = 'wr:';

export type TouristAnswer = { kind: 'date'; date: string } | { kind: 'cannot' } | { kind: 'write' };

export const isReschedulePress = (payload: string): boolean => payload.startsWith(PREFIX);

/** Непрозрачный номер получателя и ответ; данных заявки в кнопке нет. */
export function reschedulePayload(token: string, a: TouristAnswer): string {
  const tail = a.kind === 'date' ? a.date.slice(2).replace(/-/g, '') : a.kind === 'cannot' ? 'n' : 'w';
  return `${PREFIX}${token.replace(/-/g, '')}:${tail}`;
}

export function parseReschedulePress(payload: string): { token: string; answer: TouristAnswer } | null {
  const m = PRESS_RE.exec(payload);
  if (!m) return null;
  const h = m[1]!;
  const token = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  const tail = m[2]!;
  if (tail === 'n') return { token, answer: { kind: 'cannot' } };
  if (tail === 'w') return { token, answer: { kind: 'write' } };
  const date = `20${tail.slice(0, 2)}-${tail.slice(2, 4)}-${tail.slice(4, 6)}`;
  return isRealDate(date) ? { token, answer: { kind: 'date', date } } : null;
}

/** `canWrite` — переписка есть только у заявки: у запроса мест и брони без заявки её нет. */
export function touristButtons(token: string, o: Pick<OfferWords, 'altDates' | 'altWarned'>, canWrite: boolean): Array<{ text: string; payload: string }> {
  return [
    ...o.altDates.map((d) => ({ text: `${dayButton(d)}${warnedMark(o, d)}`, payload: reschedulePayload(token, { kind: 'date', date: d }) })),
    { text: CANNOT_WORDS, payload: reschedulePayload(token, { kind: 'cannot' }) },
    ...(canWrite ? [{ text: WRITE_ORGANIZER, payload: reschedulePayload(token, { kind: 'write' }) }] : []),
  ];
}
