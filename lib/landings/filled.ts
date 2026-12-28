/**
 * Посадочная, готовая к показу: обстановка — из сводки, числа и сезоны туров —
 * из каталога, ссылки на снятые туры — уведены. Один вызов на все серверные
 * страницы с текстом посадочной: 28.12 карточка места подставляла только
 * обстановку, и сезон тура вышел бы туристу сырой меткой.
 */
import { landingWithAccessNow } from '@/lib/safety/access-now-load';
import { landingWithActiveTourLinks } from '@/lib/landings/inactive-tour-links';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { loadPublicTours } from '@/lib/landings/tours';
import type { Landing } from '@/lib/landings/landings';

export async function filledLanding(base: Landing): Promise<{ landing: Landing; at: string | null }> {
  const [live, access] = await Promise.all([loadPublicTours(), landingWithAccessNow(base)]);
  return { landing: landingWithActiveTourLinks(landingWithLiveText(access.landing, live), live), at: access.at };
}
