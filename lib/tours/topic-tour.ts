/**
 * Строка тура для блока «туры по теме» (components/tours/TopicTours) из строки
 * базы. Слова цены, срока и дат — те же, что на посадочных
 * (lib/seo/query-landing-view): второй редакции этих слов нет.
 */
import type { TopicTour } from '@/components/tours/TopicTours';
import type { LandingBlockTour } from '@/lib/landings/tours';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import type { NearbyPlaceTour } from '@/lib/places/nearby-tours';
import { cardDuration } from '@/lib/tours/card-facts';
import { orderOffersByCompanyTurns } from '@/lib/tours/offer-order';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { landingDuration, landingPrice, landingSeason } from '@/lib/seo/query-landing-view';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { tourPath } from '@/lib/tours/tour-url';

const NO_PRICE = 'цена по запросу';

/** Когда едут: сезон оператора, нет сезона — ближайшая свободная дата, нет и её — «даты по запросу». */
function when(t: Pick<LandingBlockTour, 'season_start' | 'season_end' | 'next_open_date'>): string {
  return landingSeason(t as LandingBlockTour, 'ru') ?? nearestDate(t.next_open_date) ?? 'даты по запросу';
}

function nearestDate(day: string | null | undefined): string | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? '');
  return d ? `ближайшая дата ${d[3]}.${d[2]}.${d[1]}` : null;
}

/** Туры блока кругом компаний (правило 1в); подпись — OFFER_ORDER_NOTE_TURNS_SHORT_RU. */
export function topicTurns(rows: readonly LandingBlockTour[]): LandingBlockTour[] {
  return orderOffersByCompanyTurns([...rows], (t) => ({
    id: t.id, nearestFreeDate: t.next_open_date ?? null, anyDayOpen: t.any_day_open ?? null, partnerId: t.operator_id,
  }));
}

export function landingTopicTour(t: LandingBlockTour): TopicTour {
  return {
    id: t.id,
    title: t.title,
    href: tourPath(t),
    cover: t.cover ?? null,
    operatorName: t.operator_name,
    operatorSlug: t.operator_slug ?? null,
    operatorPublic: t.operator_public ?? null,
    price: landingPrice(t, 'ru') ?? NO_PRICE,
    facts: [landingDuration(t, 'ru'), when(t)],
  };
}

export function fishingTopicTour(t: FishingTour): TopicTour {
  const row = { season_start: t.season_start ?? null, season_end: t.season_end ?? null, next_open_date: t.nearest_free_date ?? null, duration_hours: t.duration_hours == null ? null : String(t.duration_hours) } as LandingBlockTour;
  return {
    id: t.id,
    title: t.title,
    href: tourPath(t),
    cover: t.cover ?? null,
    operatorName: t.operator_name,
    operatorSlug: t.operator_slug,
    operatorPublic: t.operator_public,
    price: priceWithUnitWords(t.base_price, t.price_unit) ?? NO_PRICE,
    facts: [landingDuration(row, 'ru'), when(row)],
  };
}

/** Табло аэропорта: прилетевшему важен день выезда, поэтому дата раньше сезона. */
export function arrivalTopicTour(t: LandingBlockTour): TopicTour {
  return { ...landingTopicTour(t), facts: [landingDuration(t, 'ru'), nearestDate(t.next_open_date) ?? when(t)] };
}

/** Тур к соседнему месту: куда он идёт и сколько до того места по прямой. */
export function nearbyTopicTour(t: NearbyPlaceTour): TopicTour {
  const o = t.offer;
  return {
    id: o.id,
    title: o.title,
    href: tourPath(o),
    cover: o.imageUrl && isOwnImageUrl(o.imageUrl) ? o.imageUrl : null,
    operatorName: o.partnerName,
    operatorSlug: o.partnerSlug,
    operatorPublic: o.partnerPublic,
    price: priceWithUnitWords(o.basePrice, o.priceUnit) ?? NO_PRICE,
    facts: [
      cardDuration({ duration_type: o.durationType, multi_day_count: o.multiDayCount, duration_hours: o.durationHours }),
      when({ season_start: o.seasonStart, season_end: o.seasonEnd, next_open_date: o.nearestFreeDate }),
    ],
    where: `К месту «${t.placeName}», ${t.km < 1 ? 'меньше километра' : `${t.km}\u00a0км`} по прямой`,
  };
}
