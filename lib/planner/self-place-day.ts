/**
 * Самостоятельный день по месту из базы — чистая часть lib/planner/self-fill
 * без обращения к базе.
 *
 * self-fill.ts читает места через lib/db-pool (pg), поэтому его нельзя
 * тянуть в клиентский код. Экран /planner (чипы правок) строит такой же
 * день на клиенте через lib/planner/fill-free-days — тип места и сборка дня
 * живут здесь, а self-fill их реэкспортирует для серверных вызовов.
 */
import type { DayPlan } from '@/lib/planner/engine';

export interface SelfPlace {
  name: string;
  href: string;
  type: string;
  lat: number;
  lng: number;
}

/** Самостоятельный день по месту. Цены нет: её не у кого спросить. */
export function selfPlaceDay(day: number, place: SelfPlace, site: string): DayPlan {
  return {
    day,
    type: 'activity',
    activityMode: 'self',
    zone: 'avachinsky',
    title: `Самостоятельно: ${place.name}`,
    description: 'День без тура: место из нашей базы рядом с Петропавловском, без гида.',
    activityType: 'self_place',
    priceFrom: 0,
    priceTo: 0,
    coords: [place.lat, place.lng],
    defaultTransport: 'walking',
    allowedTransports: ['walking'],
    difficulty: 'easy',
    childFriendly: true,
    minChildAge: 0,
    dayWarnings: [],
    placeHref: `${site}${place.href}`,
    placeKind: place.type,
  };
}
