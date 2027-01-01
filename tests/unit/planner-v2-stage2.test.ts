/**
 * Планер Ведара 2.0, этап 2 (слово владельца «го», 18.12):
 *  1) «Пересобрать 1 день» (lib/planner/regenerate-day);
 *  2) Экспорт в календарь .ics RFC 5545 + офлайн-копия (lib/planner/export-ics, offline-plan);
 *  3) Голосование компании по ссылке (lib/planner/vote-share);
 *  4) Автопроверка реалистичности плана (lib/planner/validate-plan).
 */
import { describe, it, expect } from 'vitest';
import {
  applyRegenerateCandidate,
  buildRegeneratePool,
  canRegenerateDay,
  pickNextCandidate,
} from '@/lib/planner/regenerate-day';
import type { CompareDay, DayOption } from '@/lib/planner/day-options';
import type { SelfPlace } from '@/lib/planner/self-place-day';
import {
  buildIcsFilename,
  buildPlanIcs,
  escapeIcsText,
  foldIcsLine,
} from '@/lib/planner/export-ics';
import {
  clearOfflinePlan,
  loadOfflinePlan,
  OFFLINE_PLAN_KEY,
  parseOfflinePlan,
  saveOfflinePlan,
  saveOfflineTripCopy,
  type OfflinePlanSnapshot,
  type StorageLike,
} from '@/lib/planner/offline-plan';
import {
  buildVoteUrl,
  formatVoteDeadline,
  formatVoteShareText,
  parseVoteLinkResponse,
} from '@/lib/planner/vote-share';
import { haversineKm, validatePlanRealism, type RealismDayInput } from '@/lib/planner/validate-plan';

function makeDay(overrides: Partial<CompareDay> = {}): CompareDay {
  return {
    day: 2,
    type: 'activity',
    title: 'Восхождение на Авачинский вулкан',
    description: 'Джип-тур к подножию и подъём.',
    activityType: 'volcano',
    zone: 'avachinsky',
    coords: [53.255, 158.83],
    priceFrom: 12000,
    priceTo: 15000,
    realPrice: 14000,
    dayWarnings: [],
    activityMode: 'operator',
    realTour: {
      tourId: 'tour-1',
      operatorName: 'Край Вулканов',
      operatorSlug: 'kray-vulkanov',
      priceUnit: 'per_person',
    },
    ...overrides,
  };
}

function makeOption(overrides: Partial<DayOption> = {}): DayOption {
  return {
    id: 'tour-2',
    title: 'Мутновский вулкан и Дачные источники',
    shortDescription: 'Поездка на вахтовке к фумаролам.',
    activityType: 'volcano',
    operatorName: 'Горы по колено',
    operatorSlug: 'gory-po-koleno',
    basePrice: 16000,
    priceUnit: 'per_person',
    minParticipants: 2,
    maxParticipants: 12,
    calendar: 'dated',
    otherZone: false,
    coords: [52.453, 158.195],
    difficulty: 'moderate',
    read: null,
    ...overrides,
  };
}

function makePlace(overrides: Partial<SelfPlace> = {}): SelfPlace {
  return {
    name: 'Халактырский пляж',
    href: '/places/khalaktyrsky-beach',
    type: 'beach',
    lat: 53.033,
    lng: 158.87,
    ...overrides,
  };
}

describe('1. Пересобрать 1 день (regenerate-day)', () => {
  it('запрещает пересобирать день прилёта/вылета и день многодневного тура', () => {
    const arr = makeDay({ day: 1, type: 'arrival', realTour: undefined });
    expect(canRegenerateDay([arr], arr).ok).toBe(false);

    const m1 = makeDay({ day: 2, realTour: { tourId: 'multi-1', operatorName: 'Op' } });
    const m2 = makeDay({ day: 3, realTour: { tourId: 'multi-1', operatorName: 'Op' } });
    expect(canRegenerateDay([m1, m2], m1).ok).toBe(false);

    const single = makeDay({ day: 4, realTour: { tourId: 'solo-1', operatorName: 'Op' } });
    expect(canRegenerateDay([m1, m2, single], single).ok).toBe(true);
  });

  it('фильтрует уже использованные туры и места и ставит туры своей зоны первыми', () => {
    const d1 = makeDay({ day: 1, realTour: { tourId: 'tour-1' } });
    const d2 = makeDay({ day: 2, placeHref: '/places/used', title: 'Уже есть', realTour: undefined });

    const pool = buildRegeneratePool(
      d1,
      [d1, d2],
      [
        makeOption({ id: 'tour-1', title: 'Текущий тур' }),
        makeOption({ id: 'tour-other', title: 'Другая зона', otherZone: true }),
        makeOption({ id: 'tour-same', title: 'Своя зона', otherZone: false }),
      ],
      [
        makePlace({ name: 'Уже есть', href: '/places/used' }),
        makePlace({ name: 'Мишенная сопка', href: '/places/mishennaya' }),
      ],
    );

    expect(pool.map((c) => c.id)).toEqual([
      'tour:tour-same',
      'tour:tour-other',
      'place:/places/mishennaya',
    ]);
  });

  it('перебирает кандидатов по кругу и применяет тур или самостоятельное место', () => {
    const d1 = makeDay({ day: 2 });
    const pool = buildRegeneratePool(d1, [d1], [makeOption({ id: 'tour-2' })], [makePlace()]);

    const p1 = pickNextCandidate(pool, []);
    expect(p1.candidate?.id).toBe('tour:tour-2');
    expect(p1.cycled).toBe(false);

    const p2 = pickNextCandidate(pool, p1.nextSeenIds);
    expect(p2.candidate?.id).toBe('place:/places/khalaktyrsky-beach');
    expect(p2.cycled).toBe(false);

    const p3 = pickNextCandidate(pool, p2.nextSeenIds);
    expect(p3.candidate?.id).toBe('tour:tour-2');
    expect(p3.cycled).toBe(true);

    const asTour = applyRegenerateCandidate(d1, p1.candidate!, { people: 2 });
    expect(asTour.day).toBe(2);
    expect(asTour.realTour?.tourId).toBe('tour-2');
    expect(asTour.activityMode).toBe('operator');

    const asPlace = applyRegenerateCandidate(d1, p2.candidate!, { people: 2 });
    expect(asPlace.day).toBe(2);
    expect(asPlace.realTour).toBeUndefined();
    expect(asPlace.activityMode).toBe('self');
    expect(asPlace.placeHref).toBe('/places/khalaktyrsky-beach');
    expect(asPlace.priceFrom).toBe(0);
    const moved = applyRegenerateCandidate({ ...d1, pointUnknown: true, weatherPoint: [55.1, 158.1] as [number, number] }, p2.candidate!, { people: 2 });
    expect(moved.pointUnknown).toBeUndefined();
    expect(moved.weatherPoint).toBeUndefined();
  });
});

describe('2. Экспорт в календарь (.ics) и офлайн-копия', () => {
  it('генерирует валидный RFC 5545 .ics с TZID=Asia/Kamchatka, CRLF и ссылками vedarai.ru', () => {
    const ics = buildPlanIcs({
      tripTitle: 'Камчатка; вулканы, океан',
      tripId: 'trip-42',
      arrivalDate: '2027-08-10',
      origin: 'https://vedarai.ru',
      now: new Date('2026-12-18T00:00:00Z'),
      days: [
        {
          day: 1,
          title: 'Халактырский пляж',
          description: 'Чёрный песок\nТихий океан',
          zone: 'avachinsky',
          coords: [53.033, 158.87],
          placeHref: '/places/khalaktyrsky-beach',
        },
        {
          day: 2,
          title: 'Мутновский вулкан',
          description: 'Выезд в 07:00',
          zone: 'avachinsky',
          realTour: { tourId: 't2', slug: 'mutnovsky-jeep', operatorName: 'Край Вулканов' },
        },
      ],
    });

    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('TZID:Asia/Kamchatka');
    expect(ics).toContain('DTSTART;TZID=Asia/Kamchatka:20270810T090000');
    expect(ics).toContain('DTSTART;TZID=Asia/Kamchatka:20270811T090000');
    expect(ics).toContain('GEO:53.03300;158.87000');
    expect(ics).toContain('URL:https://vedarai.ru/places/khalaktyrsky-beach');
    expect(ics).toContain('URL:https://vedarai.ru/tours/mutnovsky-jeep');
    expect(escapeIcsText('a;b,c\\d\ne')).toBe('a\\;b\\,c\\\\d\\ne');

    // Каждая строка свёрнута не длиннее 75 октетов UTF-8
    const enc = new TextEncoder();
    for (const line of ics.split('\r\n')) {
      expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(foldIcsLine('SHORT:ok')).toBe('SHORT:ok');
    expect(buildIcsFilename('2027-08-10')).toBe('vedar-kamchatka-2027-08-10.ics');
    expect(buildIcsFilename(null)).toBe('vedar-kamchatka.ics');
  });

  it('сохраняет, читает и очищает офлайн-копию плана в хранилище', () => {
    const store = new Map<string, string>();
    const fakeStorage: StorageLike = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v); },
      removeItem: (k) => { store.delete(k); },
    };

    const snap: OfflinePlanSnapshot = {
      version: 1,
      savedAt: '2026-12-18T10:00:00Z',
      tripId: 'abc',
      title: 'Август на Камчатке',
      arrival: '2027-08-01',
      departure: '2027-08-05',
      adults: 2,
      childAges: [],
      budgetTier: 'comfort',
      days: [{
        day: 1,
        type: 'activity',
        zone: 'avachinsky',
        title: 'Авачинская бухта',
        description: 'Морская прогулка',
        activityType: 'boat_trip',
        priceFrom: 8000,
        priceTo: 10000,
        coords: [53.0, 158.65],
        defaultTransport: 'boat',
        allowedTransports: ['boat'],
        difficulty: 'easy',
        childFriendly: true,
        minChildAge: 4,
        dayWarnings: [],
      }],
      warnings: [],
    };

    expect(saveOfflinePlan(snap, fakeStorage)).toBe(true);
    expect(store.has(OFFLINE_PLAN_KEY)).toBe(true);
    const loaded = loadOfflinePlan(fakeStorage);
    expect(loaded?.title).toBe('Август на Камчатке');
    expect(loaded?.days).toHaveLength(1);

    expect(parseOfflinePlan('{broken')).toBeNull();
    expect(saveOfflineTripCopy('trip-9', { id: 'trip-9', title: 'Тест', arrival_date: null, departure_date: null, days: [{}], savedAt: '2026-12-18T10:00:00Z' }, fakeStorage)).toBe(true);
    clearOfflinePlan(fakeStorage);
    expect(loadOfflinePlan(fakeStorage)).toBeNull();
  });
});

describe('3. Голосование компании по ссылке (vote-share)', () => {
  it('разбирает ответ /api/trips/[id]/vote-link и строит ссылку и текст', () => {
    const ok = parseVoteLinkResponse({
      success: true,
      data: { path: '/vote/abc123token', deadline_at: '2026-12-20T12:00:00Z' },
    });
    expect(ok).toEqual({
      ok: true,
      path: '/vote/abc123token',
      deadlineAt: '2026-12-20T12:00:00Z',
    });

    const bad = parseVoteLinkResponse({ success: false, error: 'В поездке нет дней' });
    expect(bad).toEqual({ ok: false, error: 'В поездке нет дней' });

    expect(buildVoteUrl('https://vedarai.ru/', '/vote/abc123token')).toBe('https://vedarai.ru/vote/abc123token');
    expect(formatVoteShareText('Лето на Камчатке', 7)).toContain('Лето на Камчатке');
    expect(formatVoteDeadline('2026-12-20T12:00:00Z')).toMatch(/декабр/);
  });
});

describe('4. Автопроверка реалистичности плана (validate-plan)', () => {
  it('возвращает ok для реалистичного плана без нарушений', () => {
    const days: RealismDayInput[] = [
      {
        day: 1, type: 'arrival', zone: 'avachinsky', title: 'Прилёт в Елизово',
        activityType: 'city', coords: [53.167, 158.453], dayWarnings: [],
      },
      {
        day: 2, type: 'activity', zone: 'avachinsky', title: 'Халактырский пляж',
        activityType: 'beach', coords: [53.033, 158.87], activityMode: 'self',
        placeHref: '/places/khalaktyrsky-beach', dayWarnings: [],
      },
      {
        day: 3, type: 'activity', zone: 'avachinsky', title: 'Морская прогулка к Трём Братьям',
        activityType: 'boat_trip', coords: [52.89, 158.69], activityMode: 'operator',
        realPrice: 9500, realTour: { tourId: 'boat-1' }, dayWarnings: [],
      },
    ];
    const report = validatePlanRealism({ days, arrivalDate: '2027-08-05' });
    expect(report.status).toBe('ok');
    expect(report.counts.total).toBe(0);
  });

  it('ловит закрытие вулкана, долгий переезд, дубль тура, несезон и позицию без цены', () => {
    const days: RealismDayInput[] = [
      {
        day: 1, type: 'activity', zone: 'avachinsky', title: 'Морская прогулка в январе',
        activityType: 'boat_trip', coords: [53.0, 158.65], activityMode: 'operator',
        realPrice: 8000, realTour: { tourId: 't-dup' }, dayWarnings: [],
      },
      {
        day: 2, type: 'activity', zone: 'western', title: 'Ключевской вулкан',
        activityType: 'volcano', coords: [56.05, 160.64], defaultTransport: 'jeep',
        activityMode: 'operator', realPrice: 0, priceFrom: 0, priceTo: 0,
        realTour: { tourId: 't-closed' },
        dayWarnings: ['Маршрут закрыт МЧС из-за пеплопада'],
      },
      {
        day: 3, type: 'activity', zone: 'western', title: 'Повтор морской прогулки',
        activityType: 'boat_trip', coords: [56.05, 160.64], activityMode: 'operator',
        realPrice: 8000, realTour: { tourId: 't-dup' }, dayWarnings: [],
      },
    ];

    const report = validatePlanRealism({ days, arrivalDate: '2027-01-15' });
    expect(report.status).toBe('critical');
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has('safety_closure')).toBe(true);
    expect(codes.has('drive_time')).toBe(true);
    expect(codes.has('season_weather')).toBe(true);
    expect(codes.has('duplicate')).toBe(true);
    expect(codes.has('unpriced')).toBe(true);
    expect(report.byDay[2]?.some((i) => i.severity === 'critical')).toBe(true);
    expect(haversineKm([53.0, 158.65], [56.05, 160.64])).toBeGreaterThan(300);
  });
});
