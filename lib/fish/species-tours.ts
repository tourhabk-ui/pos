/**
 * Туры на странице вида рыб /fish/[id] (#4981, 01.01.2027).
 *
 * Тур стоит на странице, только если сам называет эту рыбу — в названии или
 * описании (`named_species`). Совпавшего сезона мало: до 01.01.2027 по нему
 * морской краб и треска получали туры на речного лосося.
 */
import type { FishingTour } from '@/lib/fish/fishing-tours';
import { SALMON_FISH_IDS } from '@/lib/fish/fish-sources';
import { seasonMonths } from '@/lib/tours/season-month';

/** «Форелью» на Камчатке называют микижу; «лосось» — любой вид тихоокеанских лососей. */
function namesFor(speciesId: string): (id: string) => boolean {
  if (speciesId === 'forel') return (id) => id === 'forel' || id === 'mikizha';
  if (speciesId === 'losos') return (id) => SALMON_FISH_IDS.has(id);
  return (id) => id === speciesId;
}

export function fishingToursForSpecies(tours: readonly FishingTour[], speciesId: string): FishingTour[] {
  const names = namesFor(speciesId);
  return tours.filter((t) => (t.named_species ?? []).some(names));
}

/** Зимний вид страницы форели — с ноября по апрель по Камчатке, летний — с мая по октябрь (макет 01.01.2027). */
export function isWinterView(month: number): boolean {
  return month >= 11 || month <= 4;
}

/** Зимний тур: весь его сезон лежит в ноябре–апреле; сезона нет — судит название. */
export function isWinterFishingTour(t: Pick<FishingTour, 'title' | 'season_start' | 'season_end'>): boolean {
  const months = seasonMonths(t.season_start, t.season_end);
  return months === null ? /зимн|подл[её]д/i.test(t.title) : months.every(isWinterView);
}

const KAMRYBALKA_SLUG = 'fishingkam';
const DAY_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'] as const;

function dayMonth(date: string): string {
  const [, m, d] = date.slice(0, 10).split('-').map(Number);
  return `${d} ${DAY_GENITIVE[m - 1]}`;
}

/** Общие сроки зимних туров: от первого начала до последнего конца. Даты не записаны хоть у одного — сроков не называем. */
function winterDates(winter: readonly FishingTour[]): string | null {
  const starts = winter.map((t) => t.season_start ?? '').sort();
  const ends = winter.map((t) => t.season_end ?? '').sort();
  if (!starts[0] || !ends[0]) return null;
  return `с ${dayMonth(starts[0])} по ${dayMonth(ends[ends.length - 1])}`;
}

export interface TroutTours {
  tours: FishingTour[];
  /** Сколько строк видно сразу: туры текущего сезона, не больше трёх. */
  visible: number | undefined;
  /** О чём туры под раскрытием: «летняя рыбалка». */
  hiddenAbout: string | null;
  note: string;
  orderNote: string;
  linkLabel: string;
  calendarNote: string | null;
}

/**
 * Страница форели: сначала туры текущего сезона, второй сезон — под раскрытием.
 * Внутри сезона порядок входа (правило 1в) не меняется.
 */
export function troutTours(tours: readonly FishingTour[], month: number, baseOrderNote: string): TroutTours {
  const winterView = isWinterView(month);
  const winter = tours.filter(isWinterFishingTour);
  const summer = tours.filter((t) => !isWinterFishingTour(t));
  const [now, later] = winterView ? [winter, summer] : [summer, winter];
  const both = now.length > 0 && later.length > 0;
  // Видны только строки «сейчас», поэтому и подпись под заголовком — о них.
  const shownWinter = (now.length > 0 ? now : later) === winter;
  const by = tours.length > 0 && tours.every((t) => t.operator_slug === KAMRYBALKA_SLUG) ? ' «Камчатской рыбалки»' : '';
  const dates = winterDates(winter);
  return {
    tours: [...now, ...later],
    visible: both ? now.length : undefined,
    // Четвёртый тур своего сезона тоже уходит под раскрытие — тогда оно не только о другом сезоне.
    hiddenAbout: both && now.length <= 3 ? (winterView ? 'летняя рыбалка' : 'зимняя рыбалка') : null,
    note: `Отдельного тура на форель нет. Это ${shownWinter ? 'зимние туры подлёдной рыбалки' : 'летние туры на лососёвых'}${by}; условия ловли микижи уточняйте у оператора.`,
    orderNote: both
      ? `Сначала туры текущего сезона: с ноября по апрель — зимние, с мая по октябрь — летние. Внутри сезона ${baseOrderNote.charAt(0).toLowerCase()}${baseOrderNote.slice(1)}`
      : baseOrderNote,
    linkLabel: `Рыболовные туры${by}`,
    calendarNote: dates
      ? `Этот календарь показывает основной сезон ловли форели по открытой воде. Зимние туры подлёдной рыбалки проходят в другие сроки, установленные оператором: ${dates}.`
      : null,
  };
}
