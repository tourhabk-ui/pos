/**
 * Туры под табло аэропорта (слово владельца 27.12). Читаются отдельно от
 * табло, под Suspense: табло базы не ждёт и при её отказе остаётся целым.
 * Нет туров или база не ответила (причину пишет loadPublicTours) — блока нет.
 */
import { TopicTours } from '@/components/tours/TopicTours';
import { loadPublicTours } from '@/lib/landings/tours';
import { OFFER_ORDER_NOTE_TURNS_SHORT_RU } from '@/lib/tours/offer-order';
import { arrivalTopicTour, topicTurns } from '@/lib/tours/topic-tour';

export const FLIGHT_TOURS_MAX = 3;

export async function FlightTours() {
  const rows = await loadPublicTours();
  if (!rows) return null;
  return (
    <TopicTours
      id="tury"
      heading="Туры на Камчатке"
      tours={topicTurns(rows).slice(0, FLIGHT_TOURS_MAX).map(arrivalTopicTour)}
      orderNote={OFFER_ORDER_NOTE_TURNS_SHORT_RU}
      allHref="/catalog"
      allLabel="Все туры в каталоге"
    />
  );
}
