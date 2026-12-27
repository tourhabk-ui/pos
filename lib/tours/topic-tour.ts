/**
 * Строка тура для блока «туры по теме» (components/tours/TopicTours) из строки
 * базы. Слова цены, срока и дат — те же, что на посадочных
 * (lib/seo/query-landing-view): второй редакции этих слов нет.
 */
import type { TopicTour } from '@/components/tours/TopicTours';
import type { LandingBlockTour } from '@/lib/landings/tours';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import { landingDuration, landingPrice, landingSeason } from '@/lib/seo/query-landing-view';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { tourPath } from '@/lib/tours/tour-url';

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
