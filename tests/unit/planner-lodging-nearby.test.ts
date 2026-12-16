import { describe, it, expect } from 'vitest';
import {
  pickNearbyLodging, lodgingGate, isSeveroKurilsk, cleanSutochnoUrl, withErid, dayMonth,
  LODGING_RADII_KM, type SutochnoLodgingRow,
} from '@/lib/lodging/planner-nearby';

// Петропавловск-Камчатский, центр
const PKC = { lat: 53.024, lng: 158.643 };
// Авачинский перевал
const AVACHA_PASS = { lat: 53.255, lng: 158.83 };

let seq = 0;
function row(lat: number, lng: number, extra: Partial<SutochnoLodgingRow> = {}): SutochnoLodgingRow {
  seq += 1;
  return {
    id: String(seq), title: 'Квартира', town: 'Петропавловск-Камчатский', feedCity: 'Петропавловск-Камчатский',
    lat, lng, nightPrice: 5000, priceAsOf: '2026-12-14', photo: null,
    url: 'https://sutochno.ru/front/searchapp/detail/' + seq, ...extra,
  };
}

/** Точка примерно в km км к северу от p. */
function north(p: { lat: number; lng: number }, km: number) {
  return { lat: p.lat + km / 111.2, lng: p.lng };
}

describe('подбор жилья по радиусу вокруг мест дня', () => {
  it('берёт ближайшие, не больше 5, в базовом радиусе 15 км', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((k) => { const p = north(PKC, k); return row(p.lat, p.lng); });
    const far = north(PKC, 20);
    rows.push(row(far.lat, far.lng));
    const pick = pickNearbyLodging([PKC], rows);
    expect(pick.radiusKm).toBe(15);
    expect(pick.rows).toHaveLength(5);
    expect(pick.rows.map((r) => r.distanceKm)).toEqual([...pick.rows.map((r) => r.distanceKm)].sort((a, b) => a - b));
    expect(pick.rows.every((r) => r.distanceKm <= 15)).toBe(true);
  });

  it('расширяет радиус, если ближе трёх вариантов', () => {
    const a = north(AVACHA_PASS, 5);
    const b = north(AVACHA_PASS, 22);
    const c = north(AVACHA_PASS, 25);
    const d = north(AVACHA_PASS, 45);
    const pick = pickNearbyLodging([AVACHA_PASS], [row(a.lat, a.lng), row(b.lat, b.lng), row(c.lat, c.lng), row(d.lat, d.lng)]);
    expect(pick.radiusKm).toBe(30);
    expect(pick.rows).toHaveLength(3);
  });

  it('если и в 30 км мало, берёт до 50 км, но не дальше', () => {
    const a = north(AVACHA_PASS, 40);
    const b = north(AVACHA_PASS, 60);
    const pick = pickNearbyLodging([AVACHA_PASS], [row(a.lat, a.lng), row(b.lat, b.lng)]);
    expect(pick.radiusKm).toBe(LODGING_RADII_KM[2]);
    expect(pick.rows).toHaveLength(1);
  });

  it('ничего в пределах наибольшего радиуса — пусто', () => {
    const far = north(PKC, 120);
    expect(pickNearbyLodging([PKC], [row(far.lat, far.lng)]).rows).toEqual([]);
    expect(pickNearbyLodging([PKC], []).rows).toEqual([]);
  });

  it('расстояние — до ближайшего из мест дня', () => {
    const nearPass = north(AVACHA_PASS, 3);
    const pick = pickNearbyLodging([PKC, AVACHA_PASS], [row(nearPass.lat, nearPass.lng)]);
    expect(pick.rows).toHaveLength(1);
    expect(pick.rows[0].distanceKm).toBeLessThan(4);
  });

  it('Северо-Курильск исключён целиком', () => {
    const p = north(PKC, 1);
    const rows = [
      row(p.lat, p.lng, { town: 'Северо-Курильск' }),
      row(p.lat, p.lng, { town: 'Петропавловск-Камчатский', feedCity: 'Северо-Курильск' }),
    ];
    expect(isSeveroKurilsk(rows[0])).toBe(true);
    expect(pickNearbyLodging([PKC], rows).rows).toEqual([]);
  });

  it('без цены, без прямой ссылки на Суточно и без координат дня — не предлагается', () => {
    const p = north(PKC, 1);
    expect(pickNearbyLodging([PKC], [row(p.lat, p.lng, { nightPrice: null })]).rows).toEqual([]);
    expect(pickNearbyLodging([PKC], [row(p.lat, p.lng, { url: 'https://example.com/x' })]).rows).toEqual([]);
    expect(pickNearbyLodging([{ lat: 0, lng: 0 }], [row(p.lat, p.lng)]).rows).toEqual([]);
  });
});

describe('ворота показа: флаг и erid', () => {
  it('выключено по умолчанию', () => {
    expect(lodgingGate({}).show).toBe(false);
  });
  it('флаг без erid — не показывать', () => {
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: 'true' }).show).toBe(false);
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: 'true', SUTOCHNO_ERID: '   ' }).show).toBe(false);
  });
  it('erid без флага — не показывать', () => {
    expect(lodgingGate({ SUTOCHNO_ERID: 'abc123XYZ' }).show).toBe(false);
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: 'false', SUTOCHNO_ERID: 'abc123XYZ' }).show).toBe(false);
  });
  it('флаг и erid — показывать', () => {
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: 'true', SUTOCHNO_ERID: 'abc123XYZ' })).toEqual({ show: true, erid: 'abc123XYZ' });
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: '1', SUTOCHNO_ERID: 'abc123XYZ' }).show).toBe(true);
  });
  it('негодный erid считается незаданным', () => {
    expect(lodgingGate({ PLANNER_LODGING_ENABLED: 'true', SUTOCHNO_ERID: '<script>' }).show).toBe(false);
  });
});

describe('ссылки и дата', () => {
  it('ссылка очищается от параметров и только на sutochno.ru', () => {
    expect(cleanSutochnoUrl('https://sutochno.ru/front/searchapp/detail/1?phone=7999&email=a@b.c')).toBe('https://sutochno.ru/front/searchapp/detail/1');
    expect(cleanSutochnoUrl('http://sutochno.ru/x')).toBeNull();
    expect(cleanSutochnoUrl('https://sutochno.ru.evil.com/x')).toBeNull();
  });
  it('erid добавляется к партнёрской ссылке, marker сохраняется', () => {
    const u = new URL(withErid('https://sutochno.ru/front/searchapp/detail/1?marker=402896', 'abc123XYZ'));
    expect(u.searchParams.get('marker')).toBe('402896');
    expect(u.searchParams.get('erid')).toBe('abc123XYZ');
  });
  it('дата фида — ДД.ММ', () => {
    expect(dayMonth('2026-12-14')).toBe('14.12');
    expect(dayMonth(null)).toBeNull();
  });
});

describe('точка дня для подбора жилья', () => {
  it('день отъезда и день тура без точки места — без блока', async () => {
    const { dayLodgingPoint } = await import('@/app/planner/DayLodgingNearby');
    expect(dayLodgingPoint({ day: 6, type: 'departure', coords: [53.01, 158.65] })).toBeNull();
    expect(dayLodgingPoint({ day: 2, type: 'activity', coords: [53.01, 158.65], pointUnknown: true })).toBeNull();
    expect(dayLodgingPoint({ day: 4, type: 'activity', coords: [53.01, 158.65], weatherPoint: [53.19, 158.43] })).toEqual({ lat: 53.19, lng: 158.43 });
    expect(dayLodgingPoint({ day: 1, type: 'arrival', coords: [53.01, 158.65] })).toEqual({ lat: 53.01, lng: 158.65 });
  });
});

describe('где блок жилья не нужен (прогон 16.12)', () => {
  it('у дня тура с проживанием и у многодневного тура точки нет', async () => {
    const { dayLodgingPoint } = await import('@/app/planner/DayLodgingNearby');
    const base = { type: 'activity', coords: [55.8, 160.3] as [number, number] };
    expect(dayLodgingPoint({ ...base, day: 5, realTour: { lodgingIncluded: true, durationDays: 4 } })).toBeNull();
    expect(dayLodgingPoint({ ...base, day: 6, realTour: { lodgingIncluded: null, durationDays: 4 } })).toBeNull();
    expect(dayLodgingPoint({ ...base, day: 2, realTour: { lodgingIncluded: true, durationDays: 1 } })).toBeNull();
    // Многодневный тур, где оператор прямо написал «без проживания», — жильё нужно.
    expect(dayLodgingPoint({ ...base, day: 7, realTour: { lodgingIncluded: false, durationDays: 3 } })).toEqual({ lat: 55.8, lng: 160.3 });
    // Однодневный тур — как раньше.
    expect(dayLodgingPoint({ ...base, day: 3, realTour: { lodgingIncluded: null, durationDays: 1 } })).toEqual({ lat: 55.8, lng: 160.3 });
  });

  it('одинаковый набор вариантов — только у первого дня', async () => {
    const { lodgingDaysToShow } = await import('@/app/planner/DayLodgingNearby');
    const city = [{ id: '1' }, { id: '2' }, { id: '3' }];
    const show = lodgingDaysToShow([
      { day: 3, options: [...city].reverse() },
      { day: 1, options: city },
      { day: 2, options: [{ id: '9' }] },
      { day: 4, options: [] },
      { day: 7, options: city },
    ]);
    expect(show).toEqual({ 1: true, 2: true });
  });
});

