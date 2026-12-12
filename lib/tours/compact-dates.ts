/**
 * Компактная строка ближайших дат на странице тура (слово владельца 05.12:
 * «Да, как в макете»; ТЗ Эскиза calendar-compact). Чистая часть — без базы,
 * её читают и сервер, и браузер.
 *
 * В браузер уходят только строки `YYYY-MM-DD`, режим и готовые слова сервера
 * о датах, где число мест назвал Ведар: ни числа мест, ни вместимости, ни
 * размера группы (правило 07.11, #3954).
 *
 *  - near  — первая свободная дата в пределах 60 дней;
 *  - later — свободные даты есть, но первая дальше 60 дней (сезонные туры);
 *  - none  — свободных дат нет совсем;
 *  - failed — прочитать не смогли: говорим об этом, а не «дат нет».
 */

export const NEAR_WINDOW_DAYS = 60;
export const COMPACT_DATES_LIMIT = 5;

export type CompactDatesMode = 'near' | 'later' | 'none' | 'failed';

export interface CompactDates {
  mode: CompactDatesMode;
  /** До пяти дат `YYYY-MM-DD`, по возрастанию, не раньше сегодняшнего дня по Камчатке. */
  dates: string[];
  /**
   * Открытые даты, число мест на которых назвал Ведар (метка 1543): готовые
   * строки сервера и даты без чисел (lib/tours/seats-origin). Нет таких дат —
   * поля нет.
   */
  vedar?: { tourNote: string; dateNote: string; dates: string[] };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

/**
 * Выбирает даты для строки. `today` — сегодня по Камчатке (UTC+12), а не по
 * поясу сервера: на границе суток 60-дневное окно не сдвигается.
 */
export function pickCompactDates(slotDates: readonly string[], today: string, limit: number = COMPACT_DATES_LIMIT): CompactDates {
  const dates = [...new Set(slotDates.filter((d) => ISO.test(d) && d >= today))].sort().slice(0, limit);
  if (dates.length === 0) return { mode: 'none', dates: [] };
  const gap = dayNumber(dates[0]) - dayNumber(today);
  return { mode: gap <= NEAR_WINDOW_DAYS ? 'near' : 'later', dates };
}

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MON_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MON_LONG = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WD_LONG = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

/** Подписи чипа: «сб» / «5 дек» и доступное имя «5 декабря 2026, суббота» — одинаково на сервере и в браузере. */
export function chipLabel(iso: string): { wd: string; short: string; aria: string; long: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  const m = d.getUTCMonth();
  const wd = d.getUTCDay();
  return {
    wd: WD[wd],
    short: `${day} ${MON_SHORT[m]}`,
    aria: `${day} ${MON_LONG[m]} ${d.getUTCFullYear()}, ${WD_LONG[wd]}`,
    long: `${day} ${MON_LONG[m]} ${d.getUTCFullYear()}`,
  };
}

/**
 * Дата для человека: «18 декабря, пт». Год добавляется, только когда он не
 * текущий (по Камчатке): «15 января 2027, пт» не спутать с прошедшим января.
 * Одинаково на сервере и в браузере; пустая или неверная строка — пустой ответ.
 */
export function dateCardLabel(iso: string, now: number = Date.now()): string {
  if (!ISO.test(iso)) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  const thisYear = new Date(now + 12 * 3_600_000).getUTCFullYear();
  const year = d.getUTCFullYear() === thisYear ? '' : ` ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MON_LONG[d.getUTCMonth()]}${year}, ${WD[d.getUTCDay()]}`;
}
