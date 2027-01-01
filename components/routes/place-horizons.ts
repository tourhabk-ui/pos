/**
 * Расстояние до места для карточки каталога: «N км от Петропавловска» или
 * от геопозиции, если человек её разрешил (useAnchor).
 *
 * До 22.11 здесь жили и кромка-горизонт, пеленг, румбы и сезон римскими —
 * прибор концепта «Живые окна». Карточка стала каталожной («перемудрили»,
 * владелец 22.11), и у них не осталось потребителя (§10.09: объявленное без
 * потребителя удаляется вместе с ним).
 */

import { distanceKm as geoDistanceKm } from '@/lib/geo/kamchatka';
import { cityKmRounded } from '@/lib/places/distance-to-city';

export interface GeoPoint { lat: number; lng: number; }

/** Расстояние с тем же счётом и округлением, что на странице места: ближе километра — десятые, а не «0 км». */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  return cityKmRounded(geoDistanceKm(a, b));
}
