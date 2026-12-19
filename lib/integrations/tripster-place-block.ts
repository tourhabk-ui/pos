/** Серверная загрузка блока «Экскурсии на Tripster» для страницы места. */
import {
  fetchKamchatkaTripsterExcursions,
  fetchTripsterScheduleWindow,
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
        photoUrl: i.photoUrl,
        url: i.url,
      }));
    // Даты — из расписания Tripster каждой отобранной экскурсии. Отказ — без дат.
    const withDates = await Promise.all(items.map(async i => {
      const w = await fetchTripsterScheduleWindow(i.id).catch(() => null);
      return { ...i, dates: w ? { firstDate: w.firstDate, lastDate: w.lastDate } : null };
    }));
    return withDates.length === 0 ? null : { items: withDates, disclosure: catalog.disclosure };
  } catch (e) {
    console.error('[places/tripster] блок Tripster не собран:', e instanceof Error ? e.message : String(e));
    return null;
  }
}
