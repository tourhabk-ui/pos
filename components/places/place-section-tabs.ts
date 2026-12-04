/**
 * Вкладки-якоря разделов карточки места (PR 3).
 *
 * Вкладка есть только у раздела, который на странице есть: список строится
 * из тех же условий, что и сами разделы (_PlaceDetailClient). Вкладка над
 * пустотой — то же обещание без источника, только в навигации.
 */
import { PLACE_SAFETY_ANCHOR } from './place-now-line';

export interface PlaceSectionTab {
  id: string;
  label: string;
}

export const PLACE_ABOUT_ANCHOR = 'place-about';
export const PLACE_KNOW_ANCHOR = 'place-know';
export const PLACE_GETTING_ANCHOR = 'place-getting';
export const PLACE_NEXT_ANCHOR = 'place-next';
export const PLACE_FAQ_ANCHOR = 'place-faq';
/** Нулевой маркер после вводного абзаца: вкладки появляются, когда он ушёл под шапку. */
export const PLACE_TABS_MARKER = 'place-tabs-marker';

export function placeSectionTabs(has: {
  safety: boolean;
  about: boolean;
  next: boolean;
  faq: boolean;
}): PlaceSectionTab[] {
  const tabs: PlaceSectionTab[] = [];
  if (has.safety) tabs.push({ id: PLACE_SAFETY_ANCHOR, label: 'Безопасность' });
  if (has.about) tabs.push({ id: PLACE_ABOUT_ANCHOR, label: 'О месте' });
  // «Что знать» и «Как добраться» на карточке есть всегда.
  tabs.push({ id: PLACE_KNOW_ANCHOR, label: 'Что знать' });
  tabs.push({ id: PLACE_GETTING_ANCHOR, label: 'Как добраться' });
  if (has.next) tabs.push({ id: PLACE_NEXT_ANCHOR, label: 'Дальше' });
  if (has.faq) tabs.push({ id: PLACE_FAQ_ANCHOR, label: 'Вопросы' });
  return tabs;
}
