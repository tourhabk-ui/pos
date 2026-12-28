/**
 * Туры под табло аэропорта (#4713): ближайшие даты со свободными местами.
 *
 * Человек на табло смотрит рейс, поэтому туры табло не ждут: база молчит
 * дольше FLIGHT_TOURS_WAIT_MS или отказала — блока нет, табло на месте.
 * Отбор и порядок общие: loadPublicTours и правило 1в кругом компаний.
 */
import { loadPublicTours, type LandingBlockTour } from '@/lib/landings/tours';
import { orderOffersByCompanyTurns } from '@/lib/tours/offer-order';

export const FLIGHT_TOURS_MAX = 3;
export const FLIGHT_TOURS_WAIT_MS = 1500;

export async function loadFlightTours(): Promise<LandingBlockTour[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.error('[flights] туры не дождались:', `${FLIGHT_TOURS_WAIT_MS} мс`);
      resolve(null);
    }, FLIGHT_TOURS_WAIT_MS);
  });
  const rows = await Promise.race([loadPublicTours(), late]);
  clearTimeout(timer);
  return orderOffersByCompanyTurns(
    (rows ?? []).filter((t) => t.next_open_date),
    (t) => ({ id: t.id, nearestFreeDate: t.next_open_date ?? null, anyDayOpen: t.any_day_open ?? null, partnerId: t.operator_id }),
  ).slice(0, FLIGHT_TOURS_MAX);
}
