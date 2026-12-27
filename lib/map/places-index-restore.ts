/**
 * После закрытия плашки согласия на /map#map-places-index.
 *
 * На телефоне плашка стоит в потоке страницы. Кнопка «Только необходимое»
 * получает фокус, браузер прокручивает её в кадр, и заголовок списка уходит
 * вверх. Вернуть его нужно только если адрес содержит якорь и заголовок уже
 * не виден под закреплённой шапкой. Закрытие без скачка прокрутку не трогает.
 * На других страницах и без якоря — не возвращать.
 */
import { MAP_PLACES_INDEX_ANCHOR } from '@/lib/map/v2-helpers';
import { MAP_CHROME_ABOVE_PX } from '@/lib/map/sheet-overhang';

export const MAP_PLACES_INDEX_HASH = MAP_PLACES_INDEX_ANCHOR;

export function shouldRestorePlacesIndexHeading(input: {
  hash: string;
  headingTop: number | null;
  viewportHeight: number;
  chromeBottomPx?: number;
}): boolean {
  if (input.hash !== MAP_PLACES_INDEX_HASH) return false;
  if (input.headingTop == null || !Number.isFinite(input.headingTop)) return false;
  if (!Number.isFinite(input.viewportHeight) || input.viewportHeight <= 0) return false;
  const chrome = input.chromeBottomPx ?? MAP_CHROME_ABOVE_PX;
  const visible = input.headingTop >= chrome && input.headingTop < input.viewportHeight;
  return !visible;
}
