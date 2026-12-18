/**
 * Самостоятельный день по месту из базы — чистая часть lib/planner/self-fill
 * без обращения к базе.
 *
 * self-fill.ts читает места через lib/db-pool (pg), поэтому его нельзя
 * тянуть в клиентский код. Экран /planner (чипы правок) строит такой же
 * день на клиенте через lib/planner/fill-free-days — тип места и сборка дня
 * живут здесь, а self-fill их реэкспортирует для серверных вызовов.
 */
import type { ZoneId } from '@/lib/planner/constants';

export interface SelfPlace {
  name: string;
  href: string;
  type: string;
  lat: number;
  lng: number;
}

/**
 * День, который собирает selfPlaceDay. Форма — DayPlan движка
 * (lib/planner/engine), но тип задан здесь: ссылка на engine.ts, даже
 * `import type`, по сторожам клиентского бандла тянет за собой серверные
 * модули. Совпадение с DayPlan проверяет tsc у вызывающих.
 */
export interface SelfPlaceDay {
  day: number;
  type: 'activity';
  activityMode: 'self';
  zone: ZoneId;
  title: string;
  description: string;
  activityType: 'self_place';
  priceFrom: 0;
  priceTo: 0;
  coords: [number, number];
  defaultTransport: 'walking';
  allowedTransports: ['walking'];
  difficulty: 'easy';
  childFriendly: true;
  minChildAge: 0;
  dayWarnings: string[];
  placeHref: string;
  placeKind: string;
}

/** Самостоятельный день по месту. Цены нет: её не у кого спросить. */
export function selfPlaceDay(day: number, place: SelfPlace, site: string): SelfPlaceDay {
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
