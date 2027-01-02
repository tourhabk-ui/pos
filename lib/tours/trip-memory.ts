/**
 * Даты поездки, которые человек выбрал сам, — на его устройстве. Выбрал в
 * каталоге — избранное открывается уже с ними, второй раз вводить не надо.
 * Каталог отсюда не читает: его даты живут в адресе страницы.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { parseTrip, tripParam, type TripWindow } from '@/lib/tours/trip-window';

const KEY = 'vedar_trip_dates';

export function rememberTrip(trip: TripWindow | null): void {
  try {
    if (trip) window.localStorage.setItem(KEY, tripParam(trip));
    else window.localStorage.removeItem(KEY);
  } catch (err) {
    // Хранилище закрыто — даты держит сам экран, на другой они не перейдут.
    logSwallowedFailure('trip-memory', 'запись дат поездки', err);
  }
}

/** Прошедшие и испорченные даты — null. */
export function rememberedTrip(today: string): TripWindow | null {
  try {
    return parseTrip(window.localStorage.getItem(KEY), today);
  } catch (err) {
    logSwallowedFailure('trip-memory', 'чтение дат поездки', err);
    return null;
  }
}
