/**
 * От чего список мест на карте меряет расстояние (#5067, 01.01.2027).
 *
 * Карту смотрят до поездки, из дома. Расстояние стояло в строке только при
 * своей точке на карте — то есть почти никогда, а у того, кто включил её в
 * Москве, у каждого места было «6 800 км». Вопрос планирования — далеко ли это
 * от города, где человек будет жить. Поэтому: человек на Камчатке — меряем от
 * него, иначе — от Петропавловска, тем же числом и словами, что страница места.
 */
import { distanceKm, isInKamchatka } from '@/lib/geo/kamchatka';
import { distanceToCity, PKC } from '@/lib/places/distance-to-city';
import { formatDistanceLabel } from '@/lib/map/v2-helpers';

interface Point { lat: number; lng: number }

export interface PlaceReach {
  /** Меряем от самого человека. */
  fromMe: boolean;
  metres: (p: Point) => number;
  /** Расстояние словами; от города — со словами «по прямой от Петропавловска». */
  label: (p: Point) => string | null;
}

export function placeReach(me: Point | null): PlaceReach {
  const fromMe = me !== null && isInKamchatka(me.lat, me.lng);
  const from = fromMe ? me : PKC;
  const metres = (p: Point) => distanceKm(from, p) * 1000;
  return {
    fromMe,
    metres,
    label: (p) => {
      if (fromMe) return formatDistanceLabel(metres(p));
      const city = distanceToCity(p.lat, p.lng);
      return city && `${city.label} от Петропавловска`;
    },
  };
}
