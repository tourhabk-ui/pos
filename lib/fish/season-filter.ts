/**
 * Отбор рыболовных туров под сезон конкретного вида рыб (/fish/[id]).
 * Не даёт зимним турам вываливаться на страницах летних видов (например, /fish/chavycha).
 */
import { seasonMonths } from '@/lib/tours/season-month';
import type { FishingTour } from '@/lib/fish/fishing-tours';

const WINTER_MONTHS = new Set([12, 1, 2, 3]);
const WINTER_TITLE_RE = /зимн|подл[её]д/i;

export function filterFishingToursBySeason(
  tours: readonly FishingTour[],
  speciesSeasonMonths: readonly number[],
  limit = 6,
): FishingTour[] {
  const speciesHasWinter = speciesSeasonMonths.some((m) => WINTER_MONTHS.has(m));
  const speciesSet = new Set(speciesSeasonMonths);

  return tours
    .filter((tour) => {
      const tourMonths = seasonMonths(tour.season_start, tour.season_end);
      if (tourMonths !== null) {
        return tourMonths.some((m) => speciesSet.has(m));
      }
      if (!speciesHasWinter && WINTER_TITLE_RE.test(tour.title)) {
        return false;
      }
      return true;
    })
    .slice(0, limit);
}
