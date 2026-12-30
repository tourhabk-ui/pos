/**
 * Видимый H1 карточки места. Отдельно от place-search-meta (30.12): заголовок
 * собирает браузер, а тексты для поисковиков всех мест (21 КБ) ему не нужны.
 * Свой H1 места страница передаёт сама — `ownHeading`.
 */
import { placeHeading } from '@/lib/seo/h1-templates';

/** «…: открыт ли маршрут», «закрыт ли вулкан» — вопрос о статусе, а не имя места. */
export function isOpenQuestionHeading(heading: string): boolean {
  return /(?:^|[\s:,—-])(?:открыт|закрыт)[аоы]?\s+ли(?:[\s?:,.]|$)/i.test(heading);
}

/**
 * Посадочная на том же адресе, иначе явный `h1` из PLACE_SEARCH_META
 * (`ownHeading`), иначе общий шаблон (имя или хвост ООПТ).
 */
export function placeVisibleHeading(opts: {
  ownHeading?: string | null;
  name: string;
  ooptMain: boolean;
  landingHeading?: string | null;
}): string {
  if (opts.landingHeading) {
    // Вопрос «открыт ли маршрут» — запрос из выдачи: он живёт в <title> и в
    // статье посадочной. H1 карточки места — чистое имя; открыт/закрыт
    // говорит блок статуса под ним (v2.1, замечание к макету).
    return isOpenQuestionHeading(opts.landingHeading) ? opts.name : opts.landingHeading;
  }
  return opts.ownHeading || placeHeading(opts.name, opts.ooptMain);
}
