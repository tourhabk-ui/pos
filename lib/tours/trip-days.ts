/**
 * Срок поездки, который выбирает сам турист: «15–18 января, 4 дня».
 *
 * Владелец 24.12: «в календаре нельзя выбрать несколько дат». У тура с ценой
 * «за человека в день» (рыбалка на базе) число дней решает гость, а форма
 * принимала одну дату и считала один день: сумма выходила вчетверо меньше, и
 * остальные дни оставались свободными для других.
 *
 * Правило: срок выбирают только там, где цена стоит за день и длины тура
 * оператор не назвал. Длительность остальных туров назначает оператор
 * (lib/bookings/duration), и турист её не меняет.
 *
 * Модуль чистый: его зовут и форма, и сервер — сумма на экране и в заявке одна.
 */
import { addDays, tourDurationDays, type TourDurationSource } from '@/lib/bookings/duration';
import { normalizePriceUnit } from '@/lib/tours/booking-total';

/** Больше — уже не заявка с формы, а разговор с оператором. */
export const MAX_TRIP_DAYS = 30;

export interface TripTour extends TourDurationSource {
  price_unit: string | null | undefined;
}

export function canPickDays(tour: TripTour): boolean {
  return normalizePriceUnit(tour.price_unit) === 'per_day_per_person' && tourDurationDays(tour) === 1;
}

/**
 * Длительность брони с учётом выбранного срока. `null` — срок для этого тура
 * не выбирают: молча записать один день вместо названных пяти нельзя.
 */
export function chosenDuration(tour: TripTour, days: number | null | undefined): TourDurationSource | null {
  const own: TourDurationSource = { multi_day_count: tour.multi_day_count, duration_hours: tour.duration_hours };
  if (days == null || days === 1 || days === tourDurationDays(tour)) return own;
  if (!Number.isInteger(days) || days < 1 || days > MAX_TRIP_DAYS || !canPickDays(tour)) return null;
  return { multi_day_count: days, duration_hours: null };
}

/** Дней от первого до последнего включительно; последний раньше первого — 0. */
export function daysInclusive(from: string, to: string): number {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function daysWord(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n}\u00a0день`;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? `${n}\u00a0дня` : `${n}\u00a0дней`;
}

/** «15–18 января 2027, 4 дня», «30 января — 2 февраля 2027, 4 дня»; один день — просто дата. */
export function tripDatesLabel(from: string, days: number | null | undefined): string {
  const part = (iso: string, o: Intl.DateTimeFormatOptions) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString('ru-RU', { ...o, timeZone: 'UTC' }).replace(/\s*г\.$/, '');
  if (Number.isNaN(Date.parse(`${from}T00:00:00Z`))) return from;
  const full: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
  if (!days || days <= 1) return part(from, full);
  const to = addDays(from, days - 1);
  const span = from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))}–${part(to, full)}`
    : `${part(from, from.slice(0, 4) === to.slice(0, 4) ? { day: 'numeric', month: 'long' } : full)} — ${part(to, full)}`;
  return `${span}, ${daysWord(days)}`;
}

/** Даты брони дольше одного дня словами; один день или срок неизвестен — `null`, вид прежний. */
export function bookingDates(b: { booking_date: string; duration_days?: number | null }): string | null {
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(String(b.booking_date))?.[0];
  return iso && b.duration_days && b.duration_days > 1 ? tripDatesLabel(iso, b.duration_days) : null;
}
