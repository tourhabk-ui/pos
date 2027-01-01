/**
 * Строка тура для блока «Туры по теме» (components/tours/TopicTours) из строки
 * базы. Цена — те же слова, что на посадочных. Срок и сезон — отдельные строки
 * макета 01.01.2027 (#4991), не общая подпись посадочных.
 */
import type { LandingBlockTour } from '@/lib/landings/tours';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import type { NearbyPlaceTour } from '@/lib/places/nearby-tours';
import { cardDuration } from '@/lib/tours/card-facts';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { landingPrice } from '@/lib/seo/query-landing-view';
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

/**
 * Слова срока и сезона только для тематических блоков (макет 01.01.2027, #4991).
 * Общие `landingDuration` и `landingSeason` не трогаем: на посадочных они остаются
 * «≈ 1 дн.» и «сезон: ноя–янв». Здесь — отдельные строки макета.
 */
const TOPIC_MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function topicDate(iso: string | null | undefined): { day: number; month: number; year: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { day, month, year };
}

function topicDayMonth(d: { day: number; month: number }): string {
  return `${d.day} ${TOPIC_MONTHS[d.month - 1]}`;
}

/** «1 день», «1,5 дня», «10 ч». Неполные сутки не округляются до целого числа дней. */
export function topicDurationLine(hours: number | string | null | undefined): string | null {
  const h = typeof hours === 'number' ? hours : Number(hours);
  if (!Number.isFinite(h) || h <= 0) return null;
  if (h >= 24) {
    const days = h / 24;
    if (Number.isInteger(days)) return `${days} ${plural(days, 'день', 'дня', 'дней')}`;
    const half = Math.round(h / 12) / 2;
    if (!Number.isInteger(half)) return `${String(half).replace('.', ',')} дня`;
    const shown = Number.isInteger(h) ? String(h) : String(Math.round(h * 10) / 10).replace('.', ',');
    return `≈ ${shown} ч`;
  }
  const shown = Number.isInteger(h) ? String(h) : String(Math.round(h * 10) / 10).replace('.', ',');
  return `${shown} ч`;
}

/**
 * «Сезон: 15 ноя — 15 янв». Год не пишем, если сезон в одном году или через одну зиму:
 * так в макете, и строка помещается на 320 px. Сезон длиннее года называет оба года.
 */
export function topicSeasonLine(start: string | null | undefined, end: string | null | undefined): string | null {
  const a = topicDate(start);
  const b = topicDate(end);
  if (!a || !b) return null;
  const oneWinter = a.year === b.year || (b.year === a.year + 1 && b.month < a.month);
  const left = oneWinter ? topicDayMonth(a) : `${topicDayMonth(a)} ${a.year}`;
  const right = oneWinter ? topicDayMonth(b) : `${topicDayMonth(b)} ${b.year}`;
  return `Сезон: ${left} — ${right}`;
}

/** Сезон, нет сезона — ближайшая дата отдельной строкой, нет и её — «Даты по запросу». */
export function topicWhenLine(t: Pick<LandingBlockTour, 'season_start' | 'season_end' | 'next_open_date'>): string {
  const season = topicSeasonLine(t.season_start, t.season_end);
  if (season) return season;
  const d = topicDate(t.next_open_date);
  return d ? `Ближайшая дата: ${topicDayMonth(d)} ${d.year}` : 'Даты по запросу';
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
    facts: [topicDurationLine(t.duration_hours), topicWhenLine(t)],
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
    facts: [topicDurationLine(row.duration_hours), topicWhenLine(row)],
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
      topicWhenLine({ season_start: season?.start ?? null, season_end: season?.end ?? null, next_open_date: o.nearestFreeDate }),
    ],
    where: `К месту «${t.placeName}»${t.km === null ? '' : `, ${t.km < 1 ? 'меньше километра' : `${t.km}\u00a0км`} по прямой`}`,
  };
}
