/**
 * Отбор рыболовных туров под сезон конкретного вида рыб (/fish/[id]).
 * Не даёт зимним турам вываливаться на страницах летних видов (например, /fish/forel).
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

/**
 * Туры для страницы вида: сезон тура совпал с сезоном рыбы либо тур сам
 * называет эту рыбу (зимняя рыбалка на микижу — на странице микижи).
 * У вида с оговоркой `toursNote` (форель) — только по сезону: владелец
 * 27.12 видел страницу без зимних туров и сказал влить так.
 * Порядок входа (правило 1в) не меняется.
 */
export function fishingToursForSpecies(
  tours: readonly FishingTour[],
  species: { id: string; seasonMonths: readonly number[]; toursNote?: string },
): FishingTour[] {
  const inSeason = new Set(filterFishingToursBySeason(tours, species.seasonMonths, tours.length));
  return tours.filter((t) => inSeason.has(t) || (!species.toursNote && (t.named_species ?? []).includes(species.id)));
}
