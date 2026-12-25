/**
 * Мультивыбор дат в календаре тура (слово владельца 25.12:
 * «в календаре до сих пор нельзя выбрать несколько дат»,
 * «Оба варианта: «за чел./день» суммирует дни, остальные — на выбор оператора»).
 *
 * Чистая логика без БД и DOM — используется в контексте дат, компактном блоке,
 * календаре, шапке/кнопке страницы тура и форме заявки.
 */
import { tourDurationDays, type TourDurationSource } from '@/lib/bookings/duration';
import { bookingTotal, normalizePriceUnit } from '@/lib/tours/booking-total';
import { chipLabel, dateCardLabel } from '@/lib/tours/compact-dates';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Верхний предел выбранных дат за одну заявку — защита от спама и простыни в UI. */
export const MAX_SELECTED_DATES = 14;

const MON_LONG = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];
const MON_SHORT = [
  'янв', 'фев', 'мар', 'апр', 'мая', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек',
];

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

/** Склонение существительных для целых неотрицательных чисел. */
export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.floor(n));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 19) return many;
  const mod10 = abs % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function isPerDayPriceUnit(priceUnit: string | null | undefined): boolean {
  return normalizePriceUnit(priceUnit) === 'per_day_per_person';
}

/** Оставляет только валидные YYYY-MM-DD без дублей, по возрастанию, не больше max. */
export function normalizeSelectedDates(
  dates: readonly string[],
  max: number = MAX_SELECTED_DATES,
): string[] {
  const clean = [...new Set(dates.filter((d) => ISO.test(d)))].sort();
  return clean.slice(0, Math.max(1, max));
}

/** Переключает дату в списке: если была — убирает, если не было — добавляет (до max). */
export function toggleDateInList(
  dates: readonly string[],
  date: string,
  max: number = MAX_SELECTED_DATES,
): string[] {
  const current = normalizeSelectedDates(dates, max);
  if (!ISO.test(date)) return current;
  if (current.includes(date)) {
    return current.filter((d) => d !== date);
  }
  if (current.length >= max) return current;
  return [...current, date].sort();
}

function isConsecutive(sorted: readonly string[]): boolean {
  for (let i = 1; i < sorted.length; i++) {
    if (dayNumber(sorted[i]) !== dayNumber(sorted[i - 1]) + 1) return false;
  }
  return true;
}

function countSuffix(n: number, perDay: boolean): string {
  return perDay
    ? `${n} ${pluralRu(n, 'день', 'дня', 'дней')}`
    : `${n} ${pluralRu(n, 'дата', 'даты', 'дат')}`;
}

/**
 * Компактная подпись выбранных дат для карточки, календаря и формы:
 *  - 0 дат → ''
 *  - 1 дата → «18 декабря, пт» (как раньше)
 *  - 2+ подряд в одном месяце → «27–29 декабря (3 дня)» / «(3 даты)»
 *  - 2+ вразброс в одном месяце → «26, 27, 29 декабря (3 даты)»
 *  - 2+ в разных месяцах → «26 дек, 27 дек, 3 янв (3 даты)»
 */
export function formatDatesSummary(
  dates: readonly string[],
  now: number = Date.now(),
  perDay: boolean = false,
): string {
  const sorted = normalizeSelectedDates(dates);
  if (sorted.length === 0) return '';
  if (sorted.length === 1) return dateCardLabel(sorted[0], now);

  const thisYear = new Date(now + 12 * 3_600_000).getUTCFullYear();
  const parsed = sorted.map((iso) => {
    const d = new Date(`${iso}T00:00:00Z`);
    return { iso, day: d.getUTCDate(), month: d.getUTCMonth(), year: d.getUTCFullYear() };
  });
  const suffix = `(${countSuffix(sorted.length, perDay)})`;
  const first = parsed[0];
  const last = parsed[parsed.length - 1];

  if (isConsecutive(sorted)) {
    if (first.year === last.year && first.month === last.month) {
      const y = first.year === thisYear ? '' : ` ${first.year}`;
      return `${first.day}–${last.day} ${MON_LONG[first.month]}${y} ${suffix}`;
    }
    const y1 = first.year === thisYear || first.year === last.year ? '' : ` ${first.year}`;
    const y2 = last.year === thisYear ? '' : ` ${last.year}`;
    return `${first.day} ${MON_LONG[first.month]}${y1} – ${last.day} ${MON_LONG[last.month]}${y2} ${suffix}`;
  }

  const sameMonthYear = parsed.every((p) => p.year === first.year && p.month === first.month);
  if (sameMonthYear && parsed.length <= 4) {
    const y = first.year === thisYear ? '' : ` ${first.year}`;
    return `${parsed.map((p) => p.day).join(', ')} ${MON_LONG[first.month]}${y} ${suffix}`;
  }

  const shown = parsed.slice(0, 3).map((p) => {
    const y = p.year === thisYear ? '' : ` ${p.year}`;
    return `${p.day} ${MON_SHORT[p.month]}${y}`;
  });
  const rest = parsed.length - shown.length;
  const head = rest > 0 ? `${shown.join(', ')} и ещё ${rest}` : shown.join(', ');
  return `${head} ${suffix}`;
}

/**
 * Подпись кнопки CTA «Оставить заявку…»:
 *  - 0 дат → «Оставить заявку»
 *  - 1 дата → «Оставить заявку на 27 декабря»
 *  - 2+ дат (за чел./день) → «Оставить заявку на 3 дня»
 *  - 2+ дат (остальные) → «Оставить заявку (3 даты)»
 */
export function requestCtaLabel(
  dates: readonly string[],
  priceUnit?: string | null,
): string {
  const sorted = normalizeSelectedDates(dates);
  if (sorted.length === 0) return 'Оставить заявку';
  if (sorted.length === 1) {
    return `Оставить заявку на ${chipLabel(sorted[0]).long.replace(/ \d{4}$/, '')}`;
  }
  if (isPerDayPriceUnit(priceUnit)) {
    return `Оставить заявку на ${sorted.length} ${pluralRu(sorted.length, 'день', 'дня', 'дней')}`;
  }
  return `Оставить заявку (${sorted.length} ${pluralRu(sorted.length, 'дата', 'даты', 'дат')})`;
}

/**
 * Сколько дней участвует в расчёте цены:
 *  - для НЕ per_day_per_person — всегда 1 (несколько дат = альтернативы на выбор оператора);
 *  - для per_day_per_person и 2+ выбранных дат — число выбранных дат;
 *  - для per_day_per_person и 0–1 даты — базовая длительность тура (обратная совместимость).
 */
export function multiDateEffectiveDays(
  datesCount: number,
  priceUnit: string | null | undefined,
  duration?: TourDurationSource,
): number {
  if (!isPerDayPriceUnit(priceUnit)) return 1;
  if (datesCount >= 2) return datesCount;
  return duration ? tourDurationDays(duration) : 1;
}

export interface MultiDatePriceState {
  status: 'base' | 'checked' | 'unchecked';
  total: number;
  baseTotal: number;
}

export interface MultiDateTotalInput {
  basePrice: number;
  priceUnit: string | null | undefined;
  participants: number;
  duration?: TourDurationSource;
  selectedDatesCount: number;
  priced?: MultiDatePriceState;
}

export interface MultiDateTotalResult {
  total: number;
  struckTotal: number | null;
  effectiveDays: number;
}

/**
 * Итоговая оценка стоимости в форме заявки с учётом мультивыбора дат.
 * Для 0–1 даты и для обычных туров полностью совпадает с bookingTotal / server price.
 * Для per_day_per_person и 2+ выбранных дат умножает цену дня на количество выбранных дней.
 */
export function computeMultiDateTotal({
  basePrice,
  priceUnit,
  participants,
  duration,
  selectedDatesCount,
  priced,
}: MultiDateTotalInput): MultiDateTotalResult {
  const perDay = isPerDayPriceUnit(priceUnit);
  const baseDays = perDay && duration ? tourDurationDays(duration) : 1;
  const effectiveDays = multiDateEffectiveDays(selectedDatesCount, priceUnit, duration);

  const singleBaseTotal = bookingTotal({ basePrice, priceUnit, participants, duration });
  const scale = perDay && selectedDatesCount >= 2 ? selectedDatesCount / Math.max(1, baseDays) : 1;

  if (priced && priced.status === 'checked') {
    const total = scale === 1 ? priced.total : Math.round(priced.total * scale);
    const scaledBase = scale === 1 ? priced.baseTotal : Math.round(priced.baseTotal * scale);
    const struckTotal = scaledBase > total ? scaledBase : null;
    return { total, struckTotal, effectiveDays };
  }

  const total = scale === 1
    ? singleBaseTotal
    : bookingTotal({
        basePrice,
        priceUnit,
        participants,
        duration: { multi_day_count: selectedDatesCount, duration_hours: null },
      });
  return { total, struckTotal: null, effectiveDays };
}

const AUTO_DATES_LINE_RE = /^(?:Выбранные дни \(\d+ дн\.\)|Подходящие даты на выбор \(\d+ [^)]+\)):.*$/gm;
const MAX_SPECIAL_REQUESTS_LEN = 2000;

/**
 * Аккуратно добавляет список выбранных дат в текст пожеланий заявки (только при 2+ датах).
 * Повторный вызов идемпотентен: прежняя служебная строка заменяется, а не дублируется.
 */
export function appendDatesToSpecialRequests(
  specialRequests: string,
  dates: readonly string[],
  priceUnit?: string | null,
): string {
  const cleanedUser = specialRequests
    .replace(AUTO_DATES_LINE_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const sorted = normalizeSelectedDates(dates);
  if (sorted.length <= 1) return cleanedUser;

  const humanList = sorted.map((iso) => chipLabel(iso).long).join(', ');
  const prefix = isPerDayPriceUnit(priceUnit)
    ? `Выбранные дни (${sorted.length} дн.): ${humanList}`
    : `Подходящие даты на выбор (${countSuffix(sorted.length, false)}): ${humanList}`;

  if (!cleanedUser) return prefix.slice(0, MAX_SPECIAL_REQUESTS_LEN);
  const combined = `${prefix}\n${cleanedUser}`;
  return combined.length <= MAX_SPECIAL_REQUESTS_LEN
    ? combined
    : combined.slice(0, MAX_SPECIAL_REQUESTS_LEN);
}
