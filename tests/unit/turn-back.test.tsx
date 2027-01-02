// @vitest-environment jsdom
/**
 * «Повернуть до …»: правило — вызовом на граничных данных, строка — рендером.
 * Откуда берётся путь (идущая запись) — в track-survives-reopen.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TurnBackLine } from '@/components/field/TurnBackLine';
import { turnBack, wayOut } from '@/lib/field/turn-back';
import { metersBetween, type TrackPoint } from '@/lib/field/track-recorder';
import { kamchatkaMinute, sunTimes } from '@/lib/weather/daylight';

afterEach(cleanup);

const LAT = 53.02;
const LNG = 158.65;
const at = (hhmm: string, day = '2027-01-02') => Date.parse(`${day}T${hhmm}:00+12:00`);
const min = (hhmm: string) => kamchatkaMinute(at(hhmm));
/** Закат в этой точке 2 января — 17:19. */
const SUNSET = sunTimes('2027-01-02', LAT, LNG)!.sunset;

/** Путь на север: [время, км от начала, высота]. */
function walk(...steps: Array<[string, number, number | null]>) {
  const points: TrackPoint[] = [];
  let lengthM = 0;
  steps.forEach(([t, km, alt], i) => {
    const prev = steps[i - 1];
    // Между отметками — точка на каждый километр из пяти частей, как пишет прибор.
    for (let j = prev ? 1 : 5; j <= 5; j++) {
      const f = j / 5;
      const a = prev ?? [t, km, alt];
      const p = {
        lat: LAT + (a[1] + (km - a[1]) * f) / 111.19, lng: LNG, accuracy: 10,
        t: at(a[0]) + (at(t) - at(a[0])) * f,
        altitude: alt === null || a[2] === null ? null : a[2] + (alt - a[2]) * f,
      };
      const last = points[points.length - 1];
      if (last) lengthM += metersBetween(last.lat, last.lng, p.lat, p.lng);
      points.push(p);
    }
  });
  return wayOut({ points, lengthM }, points[0].t);
}

/** Десять минут езды 30 км/ч с точкой каждые пять секунд, потом 1 км пешком до 12:00. */
function driveThenHike() {
  const leg = (i: number, n: number, km: [number, number], t: [string, string]): TrackPoint => ({
    lat: LAT + (km[0] + ((km[1] - km[0]) * i) / n) / 111.19, lng: LNG, altitude: 100, accuracy: 10,
    t: at(t[0]) + ((at(t[1]) - at(t[0])) * i) / n,
  });
  const points = [
    ...Array.from({ length: 121 }, (_, i) => leg(i, 120, [0, 5], ['09:00', '09:10'])),
    ...Array.from({ length: 50 }, (_, i) => leg(i + 1, 50, [5, 6], ['09:10', '12:00'])),
  ];
  return wayOut({ points, lengthM: 6000 }, points[0].t);
}

describe('повернуть до …', () => {
  const up = walk(['09:00', 0, 200], ['11:00', 4, 900]);

  it('обратно столько же, сколько сюда, и час запаса', () => {
    const t = turnBack(up, at('11:00'))!;
    expect(t).toMatchObject({ past: false });
    const by = /повернуть до (\d+:\d\d)/.exec(t.text)![1].padStart(5, '0');
    // Повернул в названное время — у начала не позже чем за час до заката.
    expect(min(by) + (min(by) - min('09:00'))).toBeLessThanOrEqual(SUNSET - 60);
    expect(min(by) + (min(by) - min('09:00'))).toBeGreaterThan(SUNSET - 60 - 12);
    expect(t.text).toContain('столько же, сколько сюда');
  });

  it('начало выше — обратно в гору: вдвое дольше, и повернуть надо раньше', () => {
    const down = turnBack(walk(['09:00', 0, 900], ['11:00', 4, 200]), at('11:00'))!;
    const by = min(/до (\d+:\d\d)/.exec(down.text)![1].padStart(5, '0'));
    expect(by + 2 * (by - min('09:00'))).toBeLessThanOrEqual(SUNSET - 60);
    expect(by + 2 * (by - min('09:00'))).toBeGreaterThan(SUNSET - 60 - 18);
    expect(down.text).toContain('в гору');
  });

  it('прибор поймал место не сразу — время до первой точки тоже считается дорогой', () => {
    const steps: TrackPoint[] = [0, 1, 2, 3, 4, 5].map((i) => ({
      lat: LAT + i / 111.19, lng: LNG, altitude: 200 + i, accuracy: 10, t: at('09:40') + i * 1_200_000,
    }));
    const from = (startedAt: number) => /до (\d+:\d\d)/.exec(turnBack(wayOut({ points: steps, lengthM: 5000 }, startedAt), at('11:20'))!.text)![1];
    expect(from(at('09:40'))).toBe('12:55');
    expect(from(at('09:00'))).toBe('12:35');
  });

  it('время прошло — сказано, когда человек будет у начала и где в этот момент закат', () => {
    const day = walk(['09:00', 0, 200], ['13:00', 8, 900]);
    expect(turnBack(day, at('13:00'))).toEqual({ past: true, text: 'Если повернуть сейчас, к началу дойдёте к 17:00, закат в 17:19' });
    expect(turnBack(day, at('15:00'))?.text).toBe('Если повернуть сейчас, к началу дойдёте к 21:00 — уже после заката (17:19)');
    const canyon = walk(['06:00', 0, 900], ['13:00', 8, 200]);
    expect(turnBack(canyon, at('13:00'))?.text).toContain('дойдёте после полуночи — уже после заката');
  });
});

describe('не знаем — строки нет', () => {
  it.each([
    ['записи нет', null, '11:00'],
    ['высота не записана', walk(['09:00', 0, null], ['11:00', 4, null]), '11:00'],
    ['идёт четверть часа', walk(['09:00', 0, 200], ['09:15', 1, 250]), '09:15'],
    ['ходит у лагеря', walk(['09:00', 0, 200], ['11:00', 0.3, 200]), '11:00'],
    ['уже идёт обратно', walk(['09:00', 0, 200], ['11:00', 4, 900], ['12:00', 2, 500]), '12:00'],
    ['часть пути ехали, прибор молчал', wayOut({ lengthM: 9000, points: [
      ...[0, 1, 2].map((i) => ({ lat: LAT, lng: LNG + i / 1e4, altitude: 100, t: at('09:00') + i * 60_000, accuracy: 10 })),
      ...[0, 1, 2].map((i) => ({ lat: LAT + 0.08, lng: LNG + i / 1e4, altitude: 100, t: at('09:20') + i * 2_400_000, accuracy: 10 })),
    ] }, at('09:00')), '11:00'],
    ['сперва ехали с частыми точками, потом шли: средняя — пешая', driveThenHike(), '12:00'],
    ['едут: путь быстрее пешего', walk(['09:00', 0, 200], ['11:00', 40, 300]), '11:00'],
    ['солнце село', walk(['09:00', 0, 200], ['13:00', 8, 900]), '17:30'],
  ])('%s', (_name, way, now) => {
    expect(turnBack(way, at(now))).toBeNull();
  });
  it('запись со вчерашнего дня', () => {
    expect(turnBack(walk(['09:00', 0, 200], ['11:00', 4, 900]), at('11:00', '2027-01-03'))).toBeNull();
  });
});

describe('строка', () => {
  const way = walk(['09:00', 0, 200], ['13:00', 8, 900]);
  const line = (now: string, onlyPast: boolean) =>
    render(<TurnBackLine way={way} now={at(now)} onlyPast={onlyPast} />).container.textContent;
  it('в свёрнутом листе — только когда крайнее время прошло', () => {
    expect(line('11:30', true)).toBe('');
    expect(line('11:30', false)).toContain('повернуть до');
    expect(line('13:00', true)).toContain('Если повернуть сейчас');
  });
});
