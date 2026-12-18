/**
 * Фиксы UX-багов планера по проходу пользователя 18.12:
 *  - Смета в /planner и /hub/tourist/trips/[id] считает одинаковое число позиций
 *    (TripDayPlanSchema сохраняет activityMode, а estimateGroup распознаёт старые
 *    самостоятельные дни без activityMode по activityType='self_place' / placeHref).
 *  - В описании самостоятельного дня нет сырого пути «Карточка места: /places/…».
 *  - Фолбэк координат тура берёт mp.lat/mp.lng связанного места при пустых ot.latitude/longitude.
 */
import { describe, it, expect } from 'vitest';
import { TripDayPlanSchema } from '@/lib/trips/trip-schema';
import { countedLine, estimateGroup, type EstimateDay } from '@/lib/planner/estimate';
import { selfPlaceDay } from '@/lib/planner/self-fill';
import { resolveTourCoords } from '@/lib/planner/data';

describe('смета /planner ↔ /hub/tourist/trips/[id] — одинаковое число позиций', () => {
  const tourDay = (day: number, title: string, price: number) => ({
    day,
    zone: 'avachinsky' as const,
    type: 'activity' as const,
    activityMode: 'operator' as const,
    title,
    activityType: 'volcano',
    priceFrom: price,
    priceTo: price,
    coords: [53.25, 158.83] as [number, number],
    defaultTransport: 'jeep' as const,
    realPrice: price,
    realTour: {
      tourId: `tour-${day}`,
      title,
      operatorName: 'Оператор',
      operatorRating: 5,
      operatorVerified: true,
      priceUnit: 'per_person',
      lodgingIncluded: false,
    },
  });

  const selfDay = (day: number, slug: string, name: string) => ({
    day,
    zone: 'avachinsky' as const,
    type: 'activity' as const,
    activityMode: 'self' as const,
    title: `Самостоятельно: ${name}`,
    activityType: 'self_place',
    priceFrom: 0,
    priceTo: 0,
    coords: [53.01, 158.65] as [number, number],
    defaultTransport: 'walking' as const,
    placeHref: `/places/${slug}`,
  });

  const profile = { adults: 2, children: [], budgetTier: 'comfort' as const, arrivalDate: '2027-07-05' };

  it('TripDayPlanSchema сохраняет activityMode и не раздувает число позиций после сохранения', () => {
    const rawDays = [
      { day: 1, zone: 'avachinsky' as const, type: 'arrival' as const, title: 'Прилёт', activityType: 'arrival', priceFrom: 0, priceTo: 0, coords: [53.17, 158.45] as [number, number], defaultTransport: 'jeep' as const },
      tourDay(2, 'Горелый', 15000),
      selfDay(3, 'buhta-treugolka', 'Бухта Треуголка'),
      tourDay(4, 'Зеленовские озерки', 8000),
      selfDay(5, 'kraevedchesky-muzey', 'Краеведческий музей'),
      { day: 6, zone: 'avachinsky' as const, type: 'departure' as const, title: 'Вылет', activityType: 'departure', priceFrom: 0, priceTo: 0, coords: [53.17, 158.45] as [number, number], defaultTransport: 'jeep' as const },
    ];

    const plannerEst = estimateGroup(rawDays as EstimateDay[], profile);
    const savedDays = rawDays.map((d) => TripDayPlanSchema.parse(d));
    expect(savedDays[2]!.activityMode).toBe('self');
    expect(savedDays[4]!.activityMode).toBe('self');

    const cabinetEst = estimateGroup(savedDays as EstimateDay[], profile);
    expect(countedLine(plannerEst.lines)).toBe('Посчитано 2 из 4 позиций');
    expect(countedLine(cabinetEst.lines)).toBe(countedLine(plannerEst.lines));
  });

  it('уже сохранённые поездки без activityMode всё равно не считают self_place как неоценённый тур', () => {
    const legacySaved: EstimateDay[] = [
      { day: 1, zone: 'avachinsky', type: 'arrival', title: 'Прилёт' },
      { day: 2, zone: 'avachinsky', type: 'activity', title: 'Горелый', realPrice: 15000, realTour: { tourId: 't1', priceUnit: 'per_person', lodgingIncluded: false } },
      { day: 3, zone: 'avachinsky', type: 'activity', title: 'Самостоятельно: Бухта Треуголка', activityType: 'self_place', placeHref: '/places/buhta-treugolka' },
      { day: 4, zone: 'avachinsky', type: 'departure', title: 'Вылет' },
    ];
    const est = estimateGroup(legacySaved, profile);
    expect(countedLine(est.lines)).toBe('Посчитано 1 из 3 позиций');
    expect(est.lines.some((l) => l.kind === 'activity')).toBe(false);
  });
});

describe('самостоятельный день — без сырого пути /places/… в тексте описания', () => {
  it('selfPlaceDay хранит ссылку в placeHref, но не печатает сырой путь в description', () => {
    const day = selfPlaceDay(
      5,
      { name: 'Бухта Треуголка', type: 'bay', lat: 52.95, lng: 158.71, href: '/places/buhta-treugolka' },
      '',
    );
    expect(day.placeHref).toBe('/places/buhta-treugolka');
    expect(day.description).not.toContain('/places/');
    expect(day.description).not.toContain('Карточка места:');
  });
});

describe('resolveTourCoords — фолбэк на координаты связанного места', () => {
  it('берёт собственные координаты тура, если они заданы', () => {
    expect(resolveTourCoords({ lat: 53.21, lng: 158.12, place_lat: 53.30, place_lng: 158.20 }))
      .toEqual({ lat: 53.21, lng: 158.12, coordsKnown: true });
  });

  it('если координаты тура пустые, берёт координаты связанного места (main_place_id)', () => {
    expect(resolveTourCoords({ lat: null, lng: null, place_lat: '53.3175', place_lng: '158.1211' }))
      .toEqual({ lat: 53.3175, lng: 158.1211, coordsKnown: true });
  });

  it('если пусты и тур, и место — честно возвращает coordsKnown: false', () => {
    expect(resolveTourCoords({ lat: null, lng: null, place_lat: null, place_lng: null }))
      .toEqual({ lat: 53.01, lng: 158.65, coordsKnown: false });
  });
});
