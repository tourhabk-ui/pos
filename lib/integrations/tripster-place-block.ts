/** Серверная загрузка блока «Экскурсии на Tripster» для страницы места. */
import {
  fetchKamchatkaTripsterExcursions,
  tripsterAffiliatePublicGate,
} from '@/lib/integrations/tripster-partner-catalog';

import {
  selectTripsterForPlace,
  type PlaceTripsterBlockData,
} from '@/lib/integrations/tripster-place-excursions';

/**
 * Данные блока «Экскурсии на Tripster» для страницы места.
 * Показ только при TRIPSTER_AFFILIATE_PUBLIC_ENABLED=true и заданном ключе.
 * Без маркировки (ad_info.about / ad_info.erir_token) блока нет.
 * Сбой Tripster не ломает страницу места: блока просто нет, причина в логе.
 */
export async function loadPlaceTripsterBlock(placeName: string | null | undefined): Promise<PlaceTripsterBlockData | null> {
  if (!placeName || !tripsterAffiliatePublicGate()) return null;
  try {
    const catalog = await fetchKamchatkaTripsterExcursions({ term: 'place' });
    if (!catalog.ok || !catalog.marking || !catalog.disclosure) {
      if (catalog.reason && catalog.reason !== 'not_configured') {
        console.error('[places/tripster] каталог Tripster не получен:', catalog.reason);
      }
      return null;
    }
    const items = selectTripsterForPlace(catalog.items, placeName)
      .filter(i => /[?&]erid=/.test(i.url))
      .map(i => ({
        id: i.id,
        title: i.title,
        durationHours: i.durationHours,
        priceText: i.priceText,
        rating: i.rating,
        reviewCount: i.reviewCount,
        url: i.url,
      }));
    if (items.length === 0) return null;
    return { items, disclosure: catalog.disclosure };
  } catch (e) {
    console.error('[places/tripster] блок Tripster не собран:', e instanceof Error ? e.message : String(e));
    return null;
  }
}
