// @vitest-environment jsdom
/**
 * Светлое время (#5036): расчёт сверен с чужими числами, «начните до…» — только
 * по длительности, которая точно туда и обратно.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { clock, daylightLine, fieldDaylight, roundTripHours, routeDaylight, spanWords, sunTimes } from '@/lib/weather/daylight';
import { planDayDaylight } from '@/lib/planner/day-daylight';
import { TripDayPlanSchema } from '@/lib/trips/trip-schema';
import { RouteDaylightNote } from '@/components/routes/RouteDaylightNote';

const PKC = [53.02, 158.65] as const;
const min = (hhmm: string) => Number(hhmm.split(':')[0]) * 60 + Number(hhmm.split(':')[1]);
/** Момент по камчатским часам. */
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+12:00`);

describe('восход и закат', () => {
  // Январь — Open-Meteo через /api/weather сайта, снято 01.01.2027; остальное —
  // библиотека astral (в проект не входит).
  const REF: Array<[number, number, string, string, string]> = [
    [53.02, 158.65, '2027-01-01', '09:38', '17:17'],
    [56.32, 160.84, '2027-01-01', '09:50', '16:49'],
    [51.46, 157.1, '2027-01-07', '09:35', '17:40'],
    [60.35, 166.0, '2027-01-05', '09:59', '16:03'],
    [55.2, 166.0, '2027-01-03', '09:21', '16:38'],
    [62.45, 166.2, '2027-01-07', '10:18', '15:44'],
    [53.02, 158.65, '2027-03-20', '07:30', '19:37'],
    [53.02, 158.65, '2027-06-21', '04:59', '21:55'],
    [53.02, 158.65, '2027-10-15', '07:51', '18:31'],
    [56.32, 160.84, '2027-06-21', '04:28', '22:09'],
    [56.32, 160.84, '2027-09-15', '06:47', '19:36'],
    [60.35, 166.0, '2027-06-21', '03:28', '22:27'],
  ];
  it.each(REF)('%s, %s · %s', (lat, lng, date, rise, set) => {
    const s = sunTimes(date, lat, lng);
    expect(Math.abs(s!.sunrise - min(rise))).toBeLessThanOrEqual(2);
    expect(Math.abs(s!.sunset - min(set))).toBeLessThanOrEqual(2);
  });

  it('нет точки или даты — нет и времени', () => {
    expect(sunTimes('2027-01-01', null, 158)).toBeNull();
    expect(sunTimes('2027-01-01', 0, 0)).toBeNull();
    expect(sunTimes('завтра', ...PKC)).toBeNull();
    expect(daylightLine(null, ...PKC)).toBeNull();
  });

  it('полярный день и ночь — не выдуманное время', () => {
    expect(sunTimes('2027-06-21', 75, 160)).toBeNull();
    expect(sunTimes('2027-12-21', 75, 160)).toBeNull();
  });
});

describe('длительность туда и обратно', () => {
  const r = (o: object) => roundTripHours({ durationHours: null, distanceKm: null, distanceNote: null, elevationGainM: null, activityType: 'trekking', ...o });
  it('Авачинский: длина в одну сторону, часов хватает на весь путь', () => {
    expect(r({ durationHours: 12.5, distanceKm: 7.5, distanceNote: 'в одну сторону', elevationGainM: 1859 })).toBe(12.5);
  });
  it('часы записаны только в одну сторону — не годятся', () => {
    expect(r({ durationHours: 1, distanceKm: 8, distanceNote: 'в одну сторону', activityType: 'winter_hiking' })).toBeNull();
    expect(r({ durationHours: 4, distanceKm: 13.5, distanceNote: 'в одну сторону' })).toBeNull();
  });
  it('мерим самым медленным шагом, что бы ни стояло в сложности', () => {
    expect(r({ durationHours: 4, distanceKm: 12, distanceNote: 'в обе стороны' })).toBe(4);
    expect(r({ durationHours: 3.8, distanceKm: 12, distanceNote: 'в обе стороны', difficulty: 'easy' })).toBeNull();
  });
  it('сторона не названа, машина, снегоход, многодневный, пусто — не годятся', () => {
    expect(r({ durationHours: 6, distanceKm: 12 })).toBeNull();
    expect(r({ durationHours: 9, distanceKm: 20, distanceNote: 'в обе стороны, на машине' })).toBeNull();
    expect(r({ durationHours: 20, distanceKm: 32, distanceNote: 'в обе стороны', activityType: 'snowmobile' })).toBeNull();
    expect(r({ durationHours: 6, distanceKm: 7, distanceNote: 'в обе стороны', activityType: null })).toBeNull();
    expect(r({ durationHours: 48, distanceKm: 7, distanceNote: 'в обе стороны' })).toBeNull();
    expect(r({ distanceKm: 7, distanceNote: 'в обе стороны' })).toBeNull();
  });
});

describe('карточка маршрута', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const show = (date: string, hhmm: string, hours: number | null) => {
    vi.setSystemTime(at(date, hhmm));
    render(<RouteDaylightNote lat={PKC[0]} lng={PKC[1]} hours={hours} />);
    return screen.getByTestId('route-daylight').textContent ?? '';
  };

  it('закат 21:55, путь 12,5 ч, час запаса — начать до 8:25', () => {
    const t = show('2027-06-21', '06:00', 12.5);
    expect(t).toContain('Сегодня светло с 4:58 до 21:55.');
    expect(t).toMatch(/начните до 8:2[45]\./);
    expect(t).toContain('Туда и обратно — 12 ч 30 мин, и час запаса.');
  });
  it('начинать сегодня поздно — говорим о завтра', () => {
    expect(show('2027-06-21', '10:00', 12.5)).toContain('Завтра светло');
  });
  it('зимой света на путь не хватает — времени старта нет', () => {
    const t = show('2027-01-01', '06:00', 12.5);
    expect(t).toContain('Светлого времени на весь маршрут с запасом не хватит');
    expect(t).not.toContain('начните до');
  });
  it('длительности туда и обратно нет — только светлое время', () => {
    const t = show('2027-01-01', '12:00', null);
    expect(t).toMatch(/^Сегодня светло с 9:38 до 17:18\.$/);
  });
  it('после заката — завтра, считая с камчатской полуночи', () => {
    expect(routeDaylight(at('2027-01-01', '18:00'), ...PKC, null)?.day).toBe('tomorrow');
    expect(routeDaylight(at('2027-01-02', '00:10'), ...PKC, null)?.day).toBe('today');
  });
  it('сервер «сегодня» не рисует: сохранённая копия устарела бы', () => {
    expect(renderToString(<RouteDaylightNote lat={PKC[0]} lng={PKC[1]} hours={null} />)).toBe('');
  });
});

describe('на маршруте', () => {
  const f = (hhmm: string, eta: number | null) => fieldDaylight(at('2027-01-01', hhmm), ...PKC, eta);
  it('до заката — сколько осталось', () => {
    expect(f('15:07', null)?.text).toMatch(/^До заката 2 ч (9|10|11) мин \(17:1[78]\)$/);
  });
  it('оценка до точки дольше светлого времени — сказано, без приказов', () => {
    expect(f('15:07', 3)?.late).toBe('По этой оценке до точки дойдёте уже после заката.');
    expect(f('15:07', 1)?.late).toBeNull();
    expect(f('15:07', null)?.late).toBeNull();
  });
  it('до рассвета и после заката', () => {
    expect(f('08:00', 1)).toEqual({ text: expect.stringMatching(/^Рассвет в 9:3/), late: null });
    expect(f('08:00', 10)?.late).not.toBeNull();
    expect(f('19:00', 1)).toEqual({ text: expect.stringMatching(/^Солнце село в 17:1/), late: null });
  });
});

describe('день плана', () => {
  it('дата — день от прилёта, точка — точка дня', () => {
    const d = { day: 3, activityType: 'trekking', coords: [56.32, 160.84] };
    expect(planDayDaylight(d, '2026-12-30')).toBe(daylightLine('2027-01-01', 56.32, 160.84));
    expect(planDayDaylight(d, '2026-12-30T00:00:00.000Z')).toMatch(/^Светло с 9:(49|50) до 16:(49|50)$/);
  });
  it('сохранённая поездка помнит, что точка подставлена', () => {
    const saved = TripDayPlanSchema.parse({ day: 1, zone: 'avachinsky', title: 'Тур', activityType: 'trekking', priceFrom: 0, priceTo: 0, coords: [...PKC], defaultTransport: 'jeep', pointUnknown: true });
    expect(planDayDaylight(saved, '2027-01-01')).toBeNull();
  });
  it('без даты, без точки, с подставленной точкой и в свободный день — строки нет', () => {
    expect(planDayDaylight({ day: 1, activityType: 'trekking', coords: [...PKC], pointUnknown: true }, '2027-01-01')).toBeNull();
    expect(planDayDaylight({ day: 1, activityType: 'trekking', coords: [...PKC] }, null)).toBeNull();
    expect(planDayDaylight({ day: 1, activityType: 'trekking' }, '2027-01-01')).toBeNull();
    expect(planDayDaylight({ day: 1, activityType: 'rest', coords: [...PKC] }, '2027-01-01')).toBeNull();
  });
});

it('слова времени', () => {
  expect([clock(578.6), clock(1037.9), spanWords(130), spanWords(45), spanWords(120)]).toEqual(['9:38', '17:17', '2 ч 10 мин', '45 мин', '2 ч']);
});
