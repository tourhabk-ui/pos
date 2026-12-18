/**
 * Планер Ведара 2.0, этап 1 (слово владельца «го», 18.12):
 *  - разбор фразы правилами: дни, месяц, состав, ребёнок, местный, интересы, бюджет, темп;
 *  - три быстрых запроса макета;
 *  - ноль пустых дней: свободные дни и пропуски — местами из базы;
 *  - чипы правок: океан и план Б выбирают день по правилам;
 *  - жильё: один вариант под уровень, город забора для однодневного тура.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTripRequest, requestDates, PLANNER_PRESETS } from '@/lib/planner/request-phrase';
import { countEmptyPlanDays, fillFreePlanDays, fillMissingPlanDays, isEmptyPlanDay } from '@/lib/planner/fill-free-days';
import { cheaperOption, oceanTargetDay, planHasOcean, weatherPlanB } from '@/lib/planner/refine-chips';
import { lodgingSearchPoint, pickOneLodging, PKC_POINT } from '@/app/planner/DayLodgingNearby';
import type { SelfPlace } from '@/lib/planner/self-fill';

const TODAY = '2026-12-18';

describe('разбор фразы о поездке', () => {
  it('«7 дней в августе вдвоём, вулканы и океан, бюджет 150к»', () => {
    const r = parseTripRequest('7 дней в августе вдвоём, вулканы и океан, без жести, бюджет 150к');
    expect(r.days).toBe(7);
    expect(r.month).toBe(8);
    expect(r.adults).toBe(2);
    expect(r.interests).toEqual(expect.arrayContaining(['volcano', 'boat_trip']));
    expect(r.budgetRub).toBe(150000);
    expect(r.wantsOcean).toBe(true);
    expect(requestDates(r, TODAY)).toEqual({ arrival: '2027-08-01', departure: '2027-08-07' });
  });

  it('«5 дней с ребёнком 7 лет, спокойно» — ребёнок с возрастом, спокойный темп', () => {
    const r = parseTripRequest('5 дней с ребёнком 7 лет, спокойно, без сложных восхождений');
    expect(r.days).toBe(5);
    expect(r.childAges).toEqual([7]);
    expect(r.relaxed).toBe(true);
  });

  it('«Живу на Камчатке … выходные» — местный, 2 дня, ближайшая суббота', () => {
    const r = parseTripRequest('Живу на Камчатке, хочу выбраться на выходные');
    expect(r.local).toBe(true);
    expect(r.days).toBe(2);
    expect(requestDates(r, TODAY)).toEqual({ arrival: '2026-12-19', departure: '2026-12-20' });
  });

  it('«2 дня отдыха» — дни отдыха, а не длина поездки; стиль «сам»', () => {
    const r = parseTripRequest('вулканы, сами, 2 дня отдыха');
    expect(r.days).toBeNull();
    expect(r.restDays).toBe(2);
    expect(r.travelStyle).toBe('self');
  });

  it('без длительности и месяца даты не выдумываются', () => {
    const r = parseTripRequest('вулканы');
    expect(requestDates(r, TODAY)).toBeNull();
  });

  it('состав словами и бюджет числом', () => {
    const r = parseTripRequest('нас трое на 10 дней в сентябре, рыбалка, бюджет 90 000 руб');
    expect(r.adults).toBe(3);
    expect(r.days).toBe(10);
    expect(r.month).toBe(9);
    expect(r.budgetRub).toBe(90000);
    expect(r.interests).toContain('fishing');
  });

  it('текущий месяц — старт не раньше сегодня', () => {
    const r = parseTripRequest('3 дня в декабре');
    const d = requestDates(r, TODAY)!;
    expect(d.arrival).toBe(TODAY);
    expect(d.departure).toBe('2026-12-20');
  });

  it('три быстрых запроса макета разбираются в разные поездки', () => {
    expect(PLANNER_PRESETS.map((p) => p.label)).toEqual([
      '7 дней · август · вдвоём · 150к', '5 дней · с ребёнком · спокойно', 'Живу на Камчатке · выходные',
    ]);
    const [a, b, c] = PLANNER_PRESETS.map((p) => parseTripRequest(p.phrase));
    expect(a!.days).toBe(7);
    expect(b!.childAges).toEqual([7]);
    expect(c!.local).toBe(true);
  });
});

const places: SelfPlace[] = [
  { name: 'Никольская сопка', href: '/places/nikolskaya-sopka', type: 'viewpoint', lat: 53.02, lng: 158.64 },
  { name: 'Халактырский пляж', href: '/places/halaktyrskiy-plyazh', type: 'beach', lat: 52.98, lng: 158.83 },
  { name: 'Музей', href: '/places/muzey', type: 'museum', lat: 53.01, lng: 158.65 },
];

function day(n: number, title: string, type = 'activity', extra: Record<string, unknown> = {}) {
  return {
    day: n, type, zone: 'avachinsky', title, description: '', activityType: type === 'rest' ? 'rest' : 'volcano',
    priceFrom: 0, priceTo: 0, coords: [53.04, 158.65] as [number, number], defaultTransport: 'walking',
    allowedTransports: ['walking'], difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [],
    ...extra,
  } as never;
}

describe('ноль пустых дней', () => {
  it('«Свободный день» и «День на своё усмотрение» — пустые; день отдыха по просьбе — нет', () => {
    expect(isEmptyPlanDay({ type: 'rest', title: 'Свободный день' })).toBe(true);
    expect(isEmptyPlanDay({ type: 'rest', title: 'День на своё усмотрение' })).toBe(true);
    expect(isEmptyPlanDay({ type: 'rest', title: 'День отдыха' })).toBe(false);
    expect(isEmptyPlanDay({ type: 'rest', title: 'Резервный день на погоду' })).toBe(false);
  });

  it('свободные дни получают места из базы без повторов, без цены', () => {
    const days = [day(1, 'Прилёт', 'arrival'), day(2, 'Свободный день', 'rest'), day(3, 'Тур', 'activity', { realTour: { tourId: 't' } }),
      day(4, 'Свободный день', 'rest'), day(5, 'Вылет', 'departure')];
    const res = fillFreePlanDays(days, places);
    expect(res.filled).toEqual([2, 4]);
    expect(countEmptyPlanDays(res.days)).toBe(0);
    const filled = res.days.filter((d) => d.day === 2 || d.day === 4);
    expect(new Set(filled.map((d) => d.placeHref)).size).toBe(2);
    for (const d of filled) {
      expect(d.title.startsWith('Самостоятельно: ')).toBe(true);
      expect(d.priceFrom).toBe(0);
    }
    expect(res.days.find((d) => d.day === 3)!.title).toBe('Тур');
  });

  it('мест нет или база не ответила — дни как были', () => {
    const days = [day(1, 'Свободный день', 'rest')];
    expect(fillFreePlanDays(days, null).days[0]!.title).toBe('Свободный день');
    expect(fillFreePlanDays(days, []).filled).toEqual([]);
  });

  it('пропуски номеров и хвост поездки — местами, а не свободными днями', () => {
    const days = [day(1, 'Прилёт', 'arrival'), day(2, 'Тур'), day(5, 'Вылет', 'departure')];
    const res = fillMissingPlanDays(days, 5, places);
    expect(res.days.map((d) => d.day)).toEqual([1, 2, 3, 4, 5]);
    expect(res.filled).toEqual([3, 4]);
    expect(countEmptyPlanDays(res.days)).toBe(0);
  });

  it('сервер /api/planner/recommend заполняет пустые дни, кроме спокойного темпа', () => {
    const src = readFileSync(join(process.cwd(), 'app/api/planner/recommend/route.ts'), 'utf-8');
    expect(src).toMatch(/if \(!parsed\.keepFreeDays/);
    expect(src).toMatch(/fillMissingPlanDays/);
  });
});

describe('чипы правок', () => {
  it('океан уже есть — пляж, бухта или морская прогулка', () => {
    expect(planHasOcean([{ day: 2, type: 'activity', title: 'Морская прогулка', activityType: 'boat_trip' }])).toBe(true);
    expect(planHasOcean([{ day: 2, type: 'activity', title: 'Самостоятельно: Халактырский пляж', activityType: 'self_place', placeKind: 'beach' }])).toBe(true);
    expect(planHasOcean([{ day: 2, type: 'activity', title: 'Авачинский вулкан', activityType: 'volcano' }])).toBe(false);
  });

  it('океан ставится в свободный день раньше самостоятельного, не в прилёт и отъезд', () => {
    const days = [
      { day: 1, type: 'arrival', title: 'Прилёт', activityType: 'arrival' },
      { day: 2, type: 'activity', title: 'Самостоятельно: Музей', activityType: 'self_place', activityMode: 'self' },
      { day: 3, type: 'rest', title: 'Свободный день', activityType: 'rest' },
      { day: 4, type: 'departure', title: 'Вылет', activityType: 'departure' },
    ];
    expect(oceanTargetDay(days)?.day).toBe(3);
    expect(oceanTargetDay(days.filter((d) => d.day !== 3))?.day).toBe(2);
    expect(oceanTargetDay([days[0]!, days[3]!])).toBeNull();
  });

  it('«Ужать бюджет»: дешевле — только с прочитанной ценой и только дешевле текущего', () => {
    const d = { day: 2, type: 'activity', title: 'Тур', activityType: 'volcano', realPrice: 15000, realTour: { tourId: 'a', priceUnit: 'per_person' } } as never;
    const opt = (id: string, price: number | null) => ({ id, title: id, priceUnit: 'per_person', read: price == null ? null : { realPrice: price } }) as never;
    expect(cheaperOption(d, [opt('b', 12000), opt('c', 9000)], 2)?.id).toBe('c');
    expect(cheaperOption(d, [opt('b', 20000), opt('c', null)], 2)).toBeNull();
  });

  it('«План Б по погоде»: нет дней, зависящих от погоды, — сказано прямо', () => {
    const r = weatherPlanB([{ day: 1, type: 'arrival', zone: 'avachinsky', title: 'Прилёт', activityType: 'arrival' }] as never);
    expect(r.kind).toBe('none');
  });

  it('«План Б по погоде»: плохой прогноз выезда — обмен с днём той же зоны, где лучше', () => {
    const fc = (precipMm: number, windKmh: number, code = 3) => ({ tempMin: 5, tempMax: 10, precipMm, windKmh, code, description: '' });
    const days = [
      { day: 1, type: 'arrival', zone: 'avachinsky', title: 'Прилёт', activityType: 'arrival', weatherForecast: fc(0, 5, 0) },
      { day: 2, type: 'activity', zone: 'avachinsky', title: 'Восхождение', activityType: 'volcano', realTour: { tourId: 'v' }, weatherForecast: fc(15, 50, 65) },
      { day: 3, type: 'activity', zone: 'avachinsky', title: 'Самостоятельно: Музей', activityType: 'self_place', weatherForecast: fc(0, 5, 0) },
      { day: 4, type: 'departure', zone: 'avachinsky', title: 'Вылет', activityType: 'departure', weatherForecast: fc(0, 5, 0) },
    ];
    const r = weatherPlanB(days as never);
    expect(r.kind).toBe('swap');
    if (r.kind === 'swap') { expect(r.day).toBe(2); expect(r.with).toBe(3); }
  });
});

describe('жильё — один вариант', () => {
  const opts = [
    { id: 'a', nightPrice: 6000, distanceKm: 0.5 },
    { id: 'b', nightPrice: 3200, distanceKm: 1.2 },
    { id: 'c', nightPrice: 12000, distanceKm: 2 },
  ];
  it('комфорт — ближайший, эконом — самый дешёвый, премиум — самый дорогой; остальные под «Ещё»', () => {
    expect(pickOneLodging(opts, 'comfort').best?.id).toBe('a');
    expect(pickOneLodging(opts, 'economy').best?.id).toBe('b');
    expect(pickOneLodging(opts, 'premium').best?.id).toBe('c');
    expect(pickOneLodging(opts, 'economy').rest.map((o) => o.id)).toEqual(['a', 'c']);
    expect(pickOneLodging([], 'comfort')).toEqual({ best: null, rest: [] });
  });

  it('однодневный тур у вулкана — жильё ищется в городе забора', () => {
    const p = lodgingSearchPoint({ day: 2, type: 'activity', coords: [53.25, 158.83], realTour: { durationDays: 1, lodgingIncluded: null } });
    expect(p).toEqual(PKC_POINT);
  });

  it('многодневный тур без проживания — на месте; местный и тур с проживанием — как раньше', () => {
    expect(lodgingSearchPoint({ day: 3, type: 'activity', coords: [55.8, 160.3], realTour: { durationDays: 3, lodgingIncluded: false } })).toEqual({ lat: 55.8, lng: 160.3 });
    expect(lodgingSearchPoint({ day: 3, type: 'activity', coords: [55.8, 160.3], realTour: { durationDays: 3, lodgingIncluded: true } })).toBeNull();
    expect(lodgingSearchPoint({ day: 6, type: 'departure', coords: [53.01, 158.65] })).toBeNull();
  });
});
