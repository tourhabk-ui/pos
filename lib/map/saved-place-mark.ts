/**
 * Небольшая отметка «это место отложено» на точке карты (#5066).
 * Не слой мест: имя не начинается с `vedar-places`, иначе тап по сердечку
 * открыл бы карточку. Цвет — тот же акцент, что у кластеров, не новый hex.
 */
import { PLACE_CLUSTER_COLOR } from '@/lib/map/place-clusters';

export const SAVED_PLACE_SOURCE = 'vedar-saved-marks';
export const SAVED_PLACE_LAYER = 'vedar-saved-marks';
export const SAVED_PLACE_IMAGE = 'vedar-saved-heart';

export interface SavedPlacePoint {
  id: string;
  title: string;
  lat: number;
  lng: number;
}

export function savedMarkSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path fill="${PLACE_CLUSTER_COLOR}" stroke="#fff" stroke-width="1.2" d="M8 13.2C8 13.2 2.6 9.6 2.6 6.3A2.9 2.9 0 0 1 8 4.6 2.9 2.9 0 0 1 13.4 6.3C13.4 9.6 8 13.2 8 13.2z"/></svg>`;
}

/** HTML для запасной карты: ненажимаемая плашка, клик остаётся у пина места. */
export function savedMarkHtml(): string {
  return `<span aria-hidden="true" style="display:block;width:14px;height:14px;line-height:0">${savedMarkSvg()}</span>`;
}

export interface SavedPlaceFeature {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: { id: string; title: string };
}

export function savedPlaceFeatures(points: readonly SavedPlacePoint[]): SavedPlaceFeature[] {
  return points.map((p) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
    properties: { id: p.id, title: p.title },
  }));
}
