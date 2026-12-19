import type { PlaceTripsterBlockData } from '@/lib/integrations/tripster-place-excursions';
import type { PlaceTour } from '@/components/places/types';
import { tourPath } from '@/lib/tours/tour-url';
import { offerDatesPhrase, offerOrderDay } from '@/lib/tours/offer-order';

/**
 * JSON-LD ItemList для списков на странице места.
 * Разметка повторяет то, что есть в серверном HTML: те же экскурсии в том же
 * порядке и только даты, которые Tripster отдал и которые показаны строкой.
 * Даты не выдумываются.
 */

const BASE = 'https://vedarai.ru';

export function tripsterItemListJsonLd(data: PlaceTripsterBlockData | null | undefined): Record<string, unknown> | null {
  if (!data || data.items.length === 0 || !data.disclosure) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Экскурсии на Tripster',
    numberOfItems: data.items.length,
    itemListElement: data.items.map((i, idx) => {
      const item: Record<string, unknown> = {
        '@type': 'TouristTrip',
        name: i.title.replace(/\u00a0/g, ' '),
        url: i.url,
      };
      if (typeof i.photoUrl === 'string' && i.photoUrl.startsWith('https://')) {
        item.image = i.photoUrl;
      }
      if (i.dates?.firstDate && i.dates?.lastDate) {
        item.startDate = i.dates.firstDate;
        item.endDate = i.dates.lastDate;
      }
      return { '@type': 'ListItem', position: idx + 1, item };
    }),
  };
}

/** Туры блока «Туры к этому месту»: главное место или точка пути, как в самом блоке. */
export function operatorToursItemListJsonLd(tours: PlaceTour[] | null | undefined, day: string = offerOrderDay()): Record<string, unknown> | null {
  const list = (tours ?? []).filter(t => t.linkKind === 'main_place' || t.linkKind === 'waypoint');
  if (list.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Туры к этому месту',
    numberOfItems: list.length,
    itemListElement: list.map((t, idx) => {
      const item: Record<string, unknown> = {
        '@type': 'TouristTrip',
        name: t.title,
        url: BASE + tourPath(t),
      };
      // Даты — только те, что стоят в строке тура на странице («даты по заявке, сезон …»).
      // Если строка показывает ближайшую свободную дату или «даты не записаны», сезон в разметку не идёт.
      const phrase = offerDatesPhrase({
        nearestFreeDate: t.nearestFreeDate,
        keepsSchedule: t.keepsSchedule,
        season_start: t.seasonStart,
        season_end: t.seasonEnd,
        duration_type: t.durationType,
        multi_day_count: t.multiDayCount,
        duration_hours: t.durationHours,
      }, day, 'ok');
      const start = (t.seasonStart ?? '').slice(0, 10);
      const end = (t.seasonEnd ?? '').slice(0, 10);
      if (phrase.includes('сезон ') && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
        item.startDate = start;
        item.endDate = end;
      }
      return { '@type': 'ListItem', position: idx + 1, item };
    }),
  };
}
