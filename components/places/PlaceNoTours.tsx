/**
 * Место, к которому своих туров на витрине нет (слово владельца 27.12).
 * Рядом есть — до трёх туров к соседним местам, каждый со своим местом и
 * расстоянием. Рядом нет, сбой или координата места угадана (расстояние от
 * неё было бы выдумкой) — одна строка и ссылка на каталог.
 */
import Link from 'next/link';
import { TopicTours } from '@/components/tours/TopicTours';
import { nearbyTopicTour } from '@/lib/tours/topic-tour';
import { NEARBY_TOURS_ORDER_NOTE, type NearbyPlaceTour } from '@/lib/places/nearby-tours';

const CARD = 'mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4';

export function PlaceNoTours({ nearby }: { nearby: readonly NearbyPlaceTour[] }) {
  if (nearby.length > 0) {
    return (
      <TopicTours
        id="tours-nearby"
        heading="Туры к местам рядом"
        note="К самому этому месту туров на Ведаре пока нет."
        tours={nearby.map(nearbyTopicTour)}
        orderNote={NEARBY_TOURS_ORDER_NOTE}
        allHref="/catalog"
        allLabel="Все туры в каталоге"
        className={CARD}
      />
    );
  }
  return (
    <p className={`${CARD} text-sm text-[var(--text-secondary)]`} data-place-no-tours="">
      К этому месту туров на Ведаре пока нет.{' '}
      <Link href="/catalog" className="inline-flex min-h-11 items-center text-[var(--accent)] underline-offset-2 hover:underline">Все туры по Камчатке</Link>
    </p>
  );
}
