/**
 * Строка тура для блока «Туры по теме» (components/tours/TopicTours) из строки
 * базы. Слова цены, срока и дат — те же, что на посадочных
 * (lib/seo/query-landing-view): второй редакции этих слов нет.
 */
import type { LandingBlockTour } from '@/lib/landings/tours';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import type { NearbyPlaceTour } from '@/lib/places/nearby-tours';
import { cardDuration } from '@/lib/tours/card-facts';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { landingDuration, landingPrice, landingSeason } from '@/lib/seo/query-landing-view';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { tourPath } from '@/lib/tours/tour-url';
import { operatorPausedOnTourBlocks } from '@/lib/operators/site-pause';
import { plural } from '@/lib/home/data-freshness';

/** Сколько туров блока видно сразу; остальные — под «Ещё N туров» (макет 01.01.2027). */
export const TOPIC_TOURS_VISIBLE = 3;

export interface TopicTour {
  id: string | number;
  title: string;
  /** Адрес карточки тура. */
  href: string;
  /** Свой снимок тура; нет — null. */
  cover: string | null;
  /** Записанный автор этого снимка (partners.gallery_credits); записи нет — null. */
  photoBy?: string | null;
  operatorName: string;
  operatorSlug: string | null;
  operatorPublic: boolean | null;
  /** Цена с единицей словами. */
  price: string;
  /** Длительность, сезон или дата — уже словами. */
  facts: ReadonlyArray<string | null>;
  /** Куда идёт тур, когда он не к самой странице, а к месту рядом. */
  where?: string;
  /** Факт о способе поездки, который надо видеть до нажатия: «Вертолёт · …». */
  badge?: string;
}

/** «Ещё 3 тура», «Ещё 5 лёгких туров», «Ещё 3 тура: летняя рыбалка». */
export function moreToursLabel(n: number, { easy = false, about }: { easy?: boolean; about?: string | null } = {}): string {
  const word = easy ? plural(n, 'лёгкий тур', 'лёгких тура', 'лёгких туров') : plural(n, 'тур', 'тура', 'туров');
  return `Ещё ${n} ${word}${about ? `: ${about}` : ''}`;
}

const NO_PRICE = 'цена по запросу';

/** Когда едут: сезон оператора, нет сезона — ближайшая свободная дата, нет и её — «даты по запросу». */
function when(t: Pick<LandingBlockTour, 'season_start' | 'season_end' | 'next_open_date'>): string {
  const season = landingSeason(t as LandingBlockTour, 'ru');
  if (season) return season;
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(t.next_open_date ?? '');
  return d ? `ближайшая дата ${d[3]}.${d[2]}.${d[1]}` : 'даты по запросу';
}

export function landingTopicTour(t: LandingBlockTour): TopicTour {
  return {
    id: t.id,
    title: t.title,
    href: tourPath(t),
    cover: operatorPausedOnTourBlocks(t.operator_slug) ? null : t.cover ?? null,
    photoBy: t.cover_credit?.trim() || null,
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
    photoBy: t.cover_credit?.trim() || null,
    operatorName: t.operator_name,
    operatorSlug: t.operator_slug,
    operatorPublic: t.operator_public,
    price: priceWithUnitWords(t.base_price, t.price_unit) ?? NO_PRICE,
    facts: [landingDuration(row, 'ru'), when(row)],
  };
}

/** Тур к соседнему месту: куда он идёт и сколько до того места по прямой. */
export function nearbyTopicTour(t: NearbyPlaceTour): TopicTour {
  const o = t.offer;
  // Список идёт по ближайшему выезду — у тура с датой названа дата, а не сезон.
  const season = o.nearestFreeDate ? null : { start: o.seasonStart, end: o.seasonEnd };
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
      when({ season_start: season?.start ?? null, season_end: season?.end ?? null, next_open_date: o.nearestFreeDate }),
    ],
    where: `К месту «${t.placeName}»${t.km === null ? '' : `, ${t.km < 1 ? 'меньше километра' : `${t.km}\u00a0км`} по прямой`}`,
  };
}
