/**
 * Сторож: стиль поездки и дни отдыха доходят до движка и исполняются честно.
 *
 * Владелец 26.09: в форме планировщика — «Сам / С оператором / Вперемешку»
 * и «Дни отдыха». Движок и раньше собирал поездку вперемешку (тур оператора,
 * при его отсутствии — самостоятельный выход, при отсутствии обоих — «на
 * выбор»), но выбрать СТИЛЬ человек не мог.
 *
 * Что держит сторож — поведением, на настоящем `recommendTrip` с подменённым
 * хранилищем:
 *
 *   — «Вперемешку» и отсутствие стиля дают РОВНО прежний план (снимок снят
 *     с движка до правки 26.09);
 *   — «Сам» не ставит ни одного тура оператора и никогда не ставит сам
 *     маршрут, который по данным требует гида или группы с регистрацией МЧС,
 *     или о безопасности которого данных нет, — и называет причину;
 *   — «С оператором» ставит туры с местами на даты, а где тура нет —
 *     говорит об этом (день-подмена помечена на самом дне);
 *   — дни отдыха исполняются и не выходят за срок поездки.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { tripCalendarDays } from '@/lib/planner/flow-balance';
import { readFileSync } from 'node:fs';

// ── Подмена хранилища ────────────────────────────────────────────────────

interface Tour {
  tourId: string; title: string; durationHours: number | null; zone: string; activityType: string;
}
const TOURS: Record<string, Tour[]> = {
  'avachinsky:volcano': [
    { tourId: 't-volc', title: 'Восхождение на Авачинский', durationHours: 10, zone: 'avachinsky', activityType: 'volcano' },
  ],
  'western:fishing': [
    { tourId: 't-fish-free', title: 'Рыбалка на Опале', durationHours: 8, zone: 'western', activityType: 'fishing' },
    { tourId: 't-fish-full', title: 'Рыбалка на Большой', durationHours: 8, zone: 'western', activityType: 'fishing' },
  ],
};
/** Свободные места по туру на даты поездки. Нет ключа — мест нет. */
let SLOTS: Record<string, number> = {};

function realTour(t: Tour) {
  return {
    tourId: t.tourId, title: t.title, shortDescription: null,
    operatorName: 'Оператор', operatorSlug: 'op', operatorRating: 4.5, operatorReviewCount: 3,
    operatorVerified: true, tourRating: null, tourReviewCount: 0, basePrice: 10000, priceUnit: 'per_person',
    maxParticipants: 10, minParticipants: 1, durationHours: t.durationHours, difficulty: null,
    weatherDependent: false, seasonStart: null, seasonEnd: null, included: null,
    lat: 53, lng: 158, zone: t.zone, activityType: t.activityType,
  };
}

/** Даты с `from` по `to` включительно (YYYY-MM-DD). */
function tripDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

vi.mock('@/lib/planner/data', () => ({
  createPlannerCache: () => new Map(),
  fetchRealToursForZone: vi.fn(async (zone: string, act: string, limit: number) =>
    (TOURS[`${zone}:${act}`] ?? []).slice(0, limit).map(realTour)),
  // Места — на КАЖДУЮ дату окна поездки: тур встаёт только на день, где у
  // него есть выезд (волна 3 аудита 07.11, 3.2). Одна дата `from` — день
  // прилёта, и тур с ней на дни занятий не встал бы.
  fetchAvailabilityForTour: vi.fn(async (tourId: string, from: string, to: string) =>
    SLOTS[tourId] ? tripDates(from, to).map((date) => ({ date, availableSlots: 10, bookedSlots: 10 - SLOTS[tourId], remaining: SLOTS[tourId], priceOverride: null })) : []),
  fetchZoneCapacity: vi.fn(async () => ({ tourCount: 0, totalSlots: 0, totalBooked: 0, utilizationPercent: 0 })),
  fetchContingencyAlternatives: vi.fn(async () => []),
  fetchReviewSignals: vi.fn(async () => null),
  fetchActivitiesBookableInMonth: vi.fn(async () => new Set<string>()),
  // Туров без календаря в этих снимках нет; у тура с пустыми датами
  // расписание есть — «мест нет» (tests/unit/planner-on-request-tours).
  fetchActivitiesOnRequest: vi.fn(async () => new Set<string>()),
  fetchTourKeepsSchedule: vi.fn(async () => true),
  fetchSelfSafety: vi.fn(async (ids: string[]) => {
    if (safetyFails) return null;
    const out = new Map<string, unknown>();
    for (const id of ids) {
      const r = SAFETY[id];
      if (!r) continue;
      out.set(id, {
        isRoute: r.is_route, routeDifficulty: r.route_difficulty,
        mchsRegistrationRequired: r.mchs_registration_required,
        routeRegistrationRequired: r.route_registration_required,
        hasProfile: r.has_profile, satCommunicatorRequired: r.sat_communicator_required,
        placeRegistrationRequired: r.place_registration_required,
      });
    }
    return out;
  }),
}));

vi.mock('@/lib/planner/place-load', () => ({
  fetchCandidateLoads: vi.fn(async () => new Map()),
  fetchTourLoads: vi.fn(async () => new Map()),
}));

vi.mock('@/lib/planner/intelligence', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/planner/intelligence')>();
  return { ...real, fetchForecastDays: vi.fn(async () => ({ ok: false, reason: 'test' })) };
});

const aiPrompts: string[] = [];
vi.mock('@/lib/ai/providers', () => ({
  callAIWithModelDirect: vi.fn(async (messages: Array<{ content: string }>) => {
    aiPrompts.push(messages.map((m) => m.content).join('\n'));
    return '';
  }),
}));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => null }));

/** Маршруты для самостоятельного выхода: id → зона/активность. */
const ROUTES: Array<{ id: string; title: string; zone: string; activity_type: string }> = [
  { id: 'r-trek-ok', title: 'Тропа к Сухой речке', zone: 'avachinsky', activity_type: 'trekking' },
  { id: 'r-trek-mchs', title: 'Перевал с регистрацией', zone: 'avachinsky', activity_type: 'trekking' },
  { id: 'r-trek-hard', title: 'Траверс хребта', zone: 'avachinsky', activity_type: 'trekking' },
  { id: 'r-trek-nodata', title: 'Место без профиля', zone: 'avachinsky', activity_type: 'trekking' },
  { id: 'r-volc-self', title: 'Подход к Козельскому', zone: 'avachinsky', activity_type: 'volcano' },
  { id: 'r-fish-ok', title: 'Берег Опалы', zone: 'western', activity_type: 'fishing' },
  { id: 'r-hot-ok', title: 'Источник у дороги', zone: 'avachinsky', activity_type: 'hot_spring' },
];
/** Данные безопасности по id — то, что читает `fetchSelfSafety`. */
const SAFETY: Record<string, Record<string, unknown>> = {
  'r-trek-ok':   { id: 'r-trek-ok', is_route: true, route_difficulty: 'easy', mchs_registration_required: false, route_registration_required: false, has_profile: false, sat_communicator_required: null, place_registration_required: null },
  'r-trek-mchs': { id: 'r-trek-mchs', is_route: true, route_difficulty: 'moderate', mchs_registration_required: true, route_registration_required: false, has_profile: false, sat_communicator_required: null, place_registration_required: null },
  'r-trek-hard': { id: 'r-trek-hard', is_route: true, route_difficulty: 'extreme', mchs_registration_required: false, route_registration_required: false, has_profile: false, sat_communicator_required: null, place_registration_required: null },
  'r-trek-nodata': { id: 'r-trek-nodata', is_route: false, route_difficulty: null, mchs_registration_required: null, route_registration_required: null, has_profile: false, sat_communicator_required: null, place_registration_required: null },
  'r-fish-ok':   { id: 'r-fish-ok', is_route: false, route_difficulty: null, mchs_registration_required: null, route_registration_required: null, has_profile: true, sat_communicator_required: false, place_registration_required: false },
  'r-hot-ok':    { id: 'r-hot-ok', is_route: false, route_difficulty: null, mchs_registration_required: null, route_registration_required: null, has_profile: true, sat_communicator_required: false, place_registration_required: false },
  'r-volc-self': { id: 'r-volc-self', is_route: true, route_difficulty: 'easy', mchs_registration_required: false, route_registration_required: false, has_profile: false, sat_communicator_required: null, place_registration_required: null },
};
let safetyFails = false;
/** Живые тревоги парков по ссылкам дней — то, что читает проверка парков плана. */
let PARK_ALERTS: unknown[] = [];

vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM safety_alerts')) return { rows: [] };
      if (sql.includes('WITH refs AS')) return { rows: PARK_ALERTS };
      if (sql.includes('FROM agent_route_knowledge')) {
        const [zone, act, limit] = params as [string, string, number];
        const rows = ROUTES.filter((r) => r.zone === zone && r.activity_type === act)
          .slice(0, limit)
          .map((r) => ({ ...r, lat: 53.1, lng: 158.6, location_type: null }));
        return { rows };
      }
      if (sql.includes('location_safety_profile')) {
        if (safetyFails) throw Object.assign(new Error('db down'), { code: '57P01' });
        const ids = params[0] as string[];
        return { rows: ids.filter((id) => SAFETY[id]).map((id) => SAFETY[id]) };
      }
      return { rows: [] };
    }),
  },
}));

import { recommendTrip, aiItineraryText, type DayPlan, type TripProfile } from '@/lib/planner/engine';
import { WARNING_PHRASE } from '@/lib/planner/itinerary-input';
import {
  activitySelfBlocker, routeSelfBlocker, fitRestDays, SELF_SAFETY_UNKNOWN,
} from '@/lib/planner/travel-style';

const BASE: TripProfile = {
  interests: ['volcano', 'trekking', 'fishing', 'hot_spring'],
  arrivalDate: '2026-08-03',
  departureDate: '2026-08-12',
  adults: 2,
  children: [],
  fitnessLevel: 'moderate',
  budgetTier: 'comfort',
};

const shape = (days: Array<{ type: string; activityMode?: string; title: string; zone: string }>) =>
  days.map((d) => `${d.type}|${d.activityMode ?? '-'}|${d.zone}|${d.title}`);

beforeEach(() => {
  SLOTS = { 't-volc': 6, 't-fish-free': 4 };
  PARK_ALERTS = [];
  safetyFails = false;
  aiPrompts.length = 0;
});

/**
 * Снимки плана «Вперемешку» / без стиля. До 26.09 здесь стоял снимок движка
 * ДО правки («Вперемешку» обязано было не меняться). Решение владельца 26.09
 * («согласен»): самостоятельный день и в «Вперемешку» — только проверенный,
 * как в «Сам». Отличия от прежнего снимка ровно такие:
 *   - «Подход к Козельскому» (выход на вулкан без гида) больше не день «сам»;
 *   - «Перевал с регистрацией» (МЧС), «Траверс хребта» (extreme) и «Место без
 *     профиля» (данных нет) — тоже; на их месте общие дни, туры не тронуты.
 *
 * 07.11 (независимая проверка, Б1): маршруты подбираются КАЖДОМУ интересу
 * блока, а не только первому. Раньше треккинг и источники в блоке, который
 * открывал вулкан, получали общие дни без места, хотя проверенные маршруты
 * для них были; теперь — «Тропа к Сухой речке» и «Источник у дороги».
 */
const GOLDEN_MIXED: string[] = [
  // Кейс владельца 21.11: дня без тура и без маршрута («open») в плане нет —
  // на его месте честный слот; в чужую зону без тура не едут.
  'arrival|-|avachinsky|Прилёт днём. Размещение, акклиматизация. Прогулка по городу',
  'activity|operator|avachinsky|Восхождение на Авачинский',
  'rest|-|avachinsky|День отдыха. Термальные источники',
  'activity|self|avachinsky|Тропа к Сухой речке',
  'rest|-|avachinsky|День на своё усмотрение',
  'activity|self|avachinsky|Источник у дороги',
  'travel|-|avachinsky|Переезд: Авачинская зона → Западная зона',
  'activity|operator|western|Рыбалка на Опале',
  'travel|-|avachinsky|Возвращение: Западная зона → Петропавловск',
  'departure|-|avachinsky|Сборы утром. Трансфер в аэропорт, вылет днём',
];

/** Второй снимок: треккинг первым — день материала «сам». */
const TREK: TripProfile = { ...BASE, interests: ['trekking', 'hot_spring'] };
const GOLDEN_TREK: string[] = [
  // Кейс владельца 21.11: дня без тура и без маршрута («open») в плане нет —
  // на его месте честный слот; в чужую зону без тура не едут.
  'arrival|-|avachinsky|Прилёт днём. Размещение, акклиматизация. Прогулка по городу',
  'activity|self|avachinsky|Тропа к Сухой речке',
  'activity|self|avachinsky|Источник у дороги',
  'rest|-|avachinsky|День на своё усмотрение',
  'rest|-|avachinsky|День на своё усмотрение',
  'activity|self|avachinsky|Свободный день. Город, сувениры, рыбный рынок',
  'rest|-|avachinsky|Резервный день на погоду',
  'departure|-|avachinsky|Сборы утром. Трансфер в аэропорт, вылет днём',
];

describe('«Вперемешку» — туры как прежде, «сам» только проверенное (26.09)', () => {
  it('без стиля план совпадает со снимком', async () => {
    const rec = await recommendTrip(BASE);
    expect(shape(rec.days)).toEqual(GOLDEN_MIXED);
  });

  it('второй снимок тоже', async () => {
    const rec = await recommendTrip(TREK);
    expect(shape(rec.days)).toEqual(GOLDEN_TREK);
  });

  it('тур оператора остаётся; маршрут, требующий гида, МЧС или без данных, днём «сам» не встаёт', async () => {
    const base = await recommendTrip(BASE);
    expect(base.days.some((d) => d.activityMode === 'operator' && d.title === 'Восхождение на Авачинский')).toBe(true);
    expect(base.days.map((d) => d.title)).not.toContain('Подход к Козельскому');
    const trek = await recommendTrip(TREK);
    const titles = trek.days.map((d) => d.title);
    expect(titles).toContain('Тропа к Сухой речке');
    for (const t of ['Перевал с регистрацией', 'Траверс хребта', 'Место без профиля']) expect(titles).not.toContain(t);
  });

  it('исключённое названо предупреждением — оно доходит до Кузьмича и MCP', async () => {
    const trek = await recommendTrip(TREK);
    const w = trek.warnings.find((x) => x.message.startsWith('Без гида не ставим'));
    expect(w?.type).toBe('safety');
    expect(w?.severity).toBe('important');
    expect(w?.message).toContain('Перевал с регистрацией');
    expect(w?.message).toContain('МЧС');
    // У «Сам» то же говорят заметки пожеланий — второй раз не повторяем.
    const self = await recommendTrip({ ...TREK, travelStyle: 'self' });
    expect(self.warnings.some((x) => x.message.startsWith('Без гида не ставим'))).toBe(false);
  });

  it('общий день по активности «только с гидом» говорит это на самом дне', async () => {
    const rec = await recommendTrip({ ...BASE, interests: ['volcano'], arrivalDate: '2027-08-01', departureDate: '2027-08-12' });
    // С 21.11 общего дня без тура нет вовсе — «только с гидом» говорить некому.
    expect(rec.days.some((d) => d.activityMode === 'open' && d.activityType === 'volcano')).toBe(false);
  });

  it('не прочиталась безопасность мест — самостоятельных маршрутов нет, и это сказано', async () => {
    safetyFails = true;
    const rec = await recommendTrip(TREK);
    const routeTitles = new Set(ROUTES.map((r) => r.title));
    expect(rec.days.some((d) => routeTitles.has(d.title))).toBe(false);
    expect(rec.warnings.some((w) => w.message.startsWith('Не удалось проверить безопасность мест'))).toBe(true);
  });
});

describe('«Вперемешку» равно отсутствию стиля', () => {
  it('план, предупреждения и смета совпадают целиком', async () => {
    // Время проверки мест у двух сборок разное по построению (принцип 2,
    // 07.11): сравнивается, у каких дней оно есть, а не его значение.
    const sansTime = (days: DayPlan[]) => days.map((d) => ({ ...d, availabilityCheckedAt: d.availabilityCheckedAt === undefined ? undefined : 'есть' }));
    for (const profile of [BASE, TREK]) {
      const none = await recommendTrip(profile);
      const mixed = await recommendTrip({ ...profile, travelStyle: 'mixed' });
      const zeroRest = await recommendTrip({ ...profile, travelStyle: 'mixed', restDays: 0 });
      expect(sansTime(mixed.days)).toEqual(sansTime(none.days));
      expect(mixed.warnings).toEqual(none.warnings);
      expect(mixed.priceBreakdown).toEqual(none.priceBreakdown);
      expect(sansTime(zeroRest.days)).toEqual(sansTime(none.days));
      // Без просьбы нового поля нет вовсе; с просьбой «вперемешку» — есть и пусто.
      expect(none.preferences).toBeUndefined();
      expect(mixed.preferences?.notes).toEqual([]);
    }
  });
});

describe('«Сам»', () => {
  it('ни одного дня с туром оператора', async () => {
    // Рыбалка без гида допустима, а тур на неё есть: в «Вперемешку» он встаёт,
    // в «Сам» — нет. Без этого профиля сторож не отличил бы «туров нет» от
    // «туры не берём».
    const FISH: TripProfile = { ...BASE, interests: ['fishing'] };
    const mixed = await recommendTrip(FISH);
    expect(mixed.days.some((d) => d.activityMode === 'operator')).toBe(true);
    for (const profile of [BASE, TREK, FISH]) {
      const rec = await recommendTrip({ ...profile, travelStyle: 'self' });
      expect(rec.days.some((d) => d.realTour || d.activityMode === 'operator')).toBe(false);
    }
  });

  it('маршрут, требующий гида, МЧС или без данных, самостоятельным днём не встаёт', async () => {
    const rec = await recommendTrip({ ...TREK, travelStyle: 'self' });
    const titles = rec.days.map((d) => d.title);
    expect(titles).toContain('Тропа к Сухой речке');
    expect(titles).not.toContain('Перевал с регистрацией'); // mchs_registration_required
    expect(titles).not.toContain('Траверс хребта');         // difficulty extreme
    expect(titles).not.toContain('Место без профиля');      // данных нет — «не знаем»
    const text = rec.preferences?.notes.map((n) => n.message).join('\n') ?? '';
    expect(text).toContain('Перевал с регистрацией');
    expect(text).toContain('МЧС');
    expect(text).toContain('Место без профиля');
  });

  it('активность, куда только с гидом, не ставится и называется с причиной', async () => {
    const rec = await recommendTrip({ ...BASE, travelStyle: 'self' });
    // В «Вперемешку» здесь стоял самостоятельный «Подход к Козельскому» —
    // выход на вулкан без гида. В «Сам» его быть не должно.
    expect(rec.days.map((d) => d.title)).not.toContain('Подход к Козельскому');
    expect(rec.days.some((d) => d.activityType === 'volcano')).toBe(false);
    const note = rec.preferences?.notes.find((n) => n.message.includes('вулканы'));
    expect(note?.status).toBe('partial');
  });

  it('не прочиталась безопасность мест — самостоятельных маршрутов нет, и это сказано', async () => {
    safetyFails = true;
    const rec = await recommendTrip({ ...TREK, travelStyle: 'self' });
    const routeTitles = new Set(ROUTES.map((r) => r.title));
    expect(rec.days.some((d) => routeTitles.has(d.title))).toBe(false);
    expect(rec.preferences?.notes.some((n) => n.message.includes('Не удалось проверить безопасность'))).toBe(true);
  });
});

describe('«С оператором»', () => {
  it('ставит туры со свободными местами, тур без мест — нет', async () => {
    const rec = await recommendTrip({ ...BASE, travelStyle: 'operator' });
    const tours = rec.days.filter((d) => d.realTour).map((d) => d.realTour?.tourId);
    expect(tours).toContain('t-volc');
    expect(tours).not.toContain('t-fish-full');
    for (const d of rec.days) {
      if (d.type === 'activity' && d.activityMode !== 'operator') {
        expect(d.dayWarnings.length, `день без тура и без пометки: ${d.title}`).toBeGreaterThan(0);
      }
    }
  });

  it('активный день без тура несёт пометку на самом дне', async () => {
    const rec = await recommendTrip({ ...TREK, travelStyle: 'operator' });
    const bare = rec.days.filter((d) => d.type === 'activity' && d.activityMode !== 'operator');
    expect(bare.length).toBeGreaterThan(0);
    for (const d of bare) expect(d.dayWarnings.join(' '), d.title).toMatch(/тур(а)? оператора/i);
    // Туров нет совсем — это «не выполнено», а не «выполнено».
    expect(rec.preferences?.notes.some((n) => n.status === 'not_honoured')).toBe(true);
  });

  it('подмена тура самостоятельным днём проходит ту же проверку безопасности', async () => {
    const rec = await recommendTrip({ ...TREK, travelStyle: 'operator' });
    const titles = rec.days.map((d) => d.title);
    expect(titles).not.toContain('Перевал с регистрацией');
    expect(titles).not.toContain('Траверс хребта');
  });

  it('нет мест ни у одного тура — не выполнено и сказано', async () => {
    SLOTS = {};
    const rec = await recommendTrip({ ...BASE, travelStyle: 'operator' });
    expect(rec.days.some((d) => d.realTour)).toBe(false);
    const msgs = rec.preferences?.notes.map((n) => n.message).join('\n') ?? '';
    expect(msgs).toContain('нет свободных мест');
    expect(rec.preferences?.notes.some((n) => n.status === 'not_honoured')).toBe(true);
  });
});

describe('дни отдыха', () => {
  it('исполняются, стоят между активными днями и не выходят за срок', async () => {
    const rec = await recommendTrip({ ...TREK, restDays: 2 });
    const rest = rec.days.filter((d) => d.type === 'rest').length;
    expect(rest).toBeGreaterThanOrEqual(2);
    // Срок поездки выражен ПРАВИЛОМ, а не числом 9: смысл проверки — «дни не
    // выходят за срок», и зашитое число делало её проверкой счёта дней. Оно и
    // устарело 27.09, когда счёт починили (3-12 августа — десять дней, а не
    // девять).
    expect(rec.days.length).toBeLessThanOrEqual(tripCalendarDays(TREK.arrivalDate!, TREK.departureDate!));
    expect(rec.preferences?.restDaysPlanned).toBe(rest);
    expect(rec.preferences?.notes.find((n) => n.topic === 'rest_days')?.status).toBe('honoured');
    const firstRest = rec.days.findIndex((d) => d.type === 'rest');
    expect(rec.days.slice(firstRest + 1).some((d) => d.type === 'activity')).toBe(true);
  });

  it('просьба больше срока — ставится что влезло и говорится словами', async () => {
    const short: TripProfile = { ...TREK, arrivalDate: '2026-08-03', departureDate: '2026-08-07', restDays: 10 };
    const rec = await recommendTrip(short);
    expect(rec.days.length).toBeLessThanOrEqual(tripCalendarDays(short.arrivalDate!, short.departureDate!));
    expect(rec.days.some((d) => d.type === 'activity')).toBe(true);
    const note = rec.preferences?.notes.find((n) => n.topic === 'rest_days');
    expect(note?.status).not.toBe('honoured');
    expect(note?.message).toContain('из 10');
  });
});

describe('здоровье не уходит в модель', () => {
  it('заметки о здоровье и подвижность не попадают в промпт', async () => {
    await recommendTrip({ ...BASE, healthNotes: 'астма, больное колено', mobilityLevel: 'wheelchair' });
    expect(aiPrompts.length).toBeGreaterThan(0);
    const all = aiPrompts.join('\n');
    expect(all).not.toContain('астма');
    expect(all).not.toContain('колено');
    expect(all).not.toMatch(/безбарьерн|подвижност|коляск/i);
  });

  it('через «Подробную программу» (JSON туда-обратно) — тоже не уходит (ревью #3743)', async () => {
    for (const mobilityLevel of ['wheelchair', 'limited'] as const) {
      const profile: TripProfile = { ...BASE, mobilityLevel };
      const rec = await recommendTrip(profile, { itinerary: 'plain' });
      const back = JSON.parse(JSON.stringify(rec)) as typeof rec;
      expect(back.warnings.some((w) => /коляск|подвижност/i.test(w.message))).toBe(true);
      aiPrompts.length = 0;
      await aiItineraryText(profile, back.zones, back.days, back.warnings);
      expect(aiPrompts.length).toBe(1);
      expect(aiPrompts.join('\n')).not.toMatch(/безбарьерн|подвижност|коляск/i);
    }
  });

  it('а человеку предупреждение о подвижности показывается', async () => {
    const rec = await recommendTrip({ ...BASE, mobilityLevel: 'limited' });
    expect(rec.warnings.some((w) => w.message.includes('не подобран под ограниченную подвижность'))).toBe(true);
  });

  it('план не обещает подбора и доступности, которых нет (25.12)', async () => {
    for (const mobilityLevel of ['wheelchair', 'limited'] as const) {
      const rec = await recommendTrip({ ...BASE, mobilityLevel });
      const said = JSON.stringify(rec.warnings) + JSON.stringify(rec.days);
      expect(said).not.toMatch(/адаптированы|облегчённые маршруты|исключены многочасов|пандус|Доступные варианты/);
      expect(said).toMatch(mobilityLevel === 'wheelchair' ? /для коляски у нас не записана/ : /не подобран под ограниченную подвижность/);
    }
  });

  it('модель не просят обещать программу, подобранную под детей (25.12)', async () => {
    const withKids: TripProfile = { ...BASE, children: [5] };
    const rec = await recommendTrip(withKids, { itinerary: 'plain' });
    aiPrompts.length = 0;
    await aiItineraryText(withKids, rec.zones, rec.days, rec.warnings);
    expect(aiPrompts.length).toBe(1);
    expect(aiPrompts[0]).toContain('не пиши, что программа подобрана или адаптирована под детей');
    expect(aiPrompts[0]).not.toMatch(/упомяни,? что программа адаптирована/);
    expect(WARNING_PHRASE.children).toBe('в группе дети — часть занятий не вошла в план по возрасту');
  });

  it('прежние слова из сохранённого плана в модель не уходят', async () => {
    const rec = await recommendTrip(BASE, { itinerary: 'plain' });
    const old = [
      'Камчатка имеет крайне ограниченную безбарьерную инфраструктуру. Доступные варианты: термальные источники Паратунки, обзорные вертолётные экскурсии.',
      'Ограниченная подвижность: маршруты адаптированы, исключены многочасовые переходы и крутые подъёмы.',
    ].map((message) => ({ type: 'safety' as const, severity: 'critical' as const, message }));
    aiPrompts.length = 0;
    await aiItineraryText(BASE, rec.zones, rec.days, old);
    expect(aiPrompts.length).toBe(1);
    expect(aiPrompts.join('\n')).not.toMatch(/безбарьерн|подвижност/i);
  });
});

describe('правила «Сам» читают наши данные, а не выдумывают', () => {
  it('куда без гида нельзя — по транспорту, разрешению, правилам и риску', () => {
    // helicopter/geyser — только вертолёт; boat_trip — только катер;
    // bears — разрешение заказника и «только с гидом»; mountain — «обязателен
    // опытный гид»; volcano и river (rafting) — высокий риск lib/safety/tour-risk.
    for (const i of ['helicopter', 'geyser', 'boat_trip', 'bears', 'mountain', 'volcano', 'river']) {
      expect(activitySelfBlocker(i), i).not.toBeNull();
    }
    for (const i of ['trekking', 'fishing', 'hot_spring', 'thermal', 'sea', 'snowmobile']) {
      expect(activitySelfBlocker(i), i).toBeNull();
    }
  });

  it('нет данных о месте — «не знаем», и это отказ', () => {
    expect(routeSelfBlocker(undefined)).toBe(SELF_SAFETY_UNKNOWN);
    const place = {
      isRoute: false, routeDifficulty: null, mchsRegistrationRequired: null, routeRegistrationRequired: null,
      hasProfile: false, satCommunicatorRequired: null, placeRegistrationRequired: null,
    };
    expect(routeSelfBlocker(place)).toBe(SELF_SAFETY_UNKNOWN);
    expect(routeSelfBlocker({ ...place, hasProfile: true, satCommunicatorRequired: false, placeRegistrationRequired: false })).toBeNull();
    expect(routeSelfBlocker({ ...place, hasProfile: true, satCommunicatorRequired: true })).toMatch(/спутников/);
  });

  it('маршрут с регистрацией МЧС или опасной сложностью — отказ', () => {
    const route = {
      isRoute: true, routeDifficulty: 'easy', mchsRegistrationRequired: false, routeRegistrationRequired: false,
      hasProfile: false, satCommunicatorRequired: null, placeRegistrationRequired: null,
    };
    expect(routeSelfBlocker(route)).toBeNull();
    expect(routeSelfBlocker({ ...route, mchsRegistrationRequired: true })).toMatch(/МЧС/);
    for (const d of ['hard', 'difficult', 'extreme', 'expert']) {
      expect(routeSelfBlocker({ ...route, routeDifficulty: d }), d).not.toBeNull();
    }
  });

  it('дни отдыха не съедают поездку целиком', () => {
    expect(fitRestDays(undefined, 6)).toBe(0);
    expect(fitRestDays(2, 6)).toBe(2);
    expect(fitRestDays(10, 6)).toBe(5);
    expect(fitRestDays(3, 1)).toBe(0);
    expect(fitRestDays(-2, 6)).toBe(0);
  });
});

// Проверка MCP 29.09: make_trip_plan поле itinerary не читает, а движок звал
// флагманскую модель на каждый анонимный вызов публичного MCP.
describe('план без AI-пересказа — модель не зовётся', () => {
  it("itinerary: 'plain' — ни одного вызова модели, дни те же", async () => {
    aiPrompts.length = 0;
    const plain = await recommendTrip(BASE, { itinerary: 'plain' });
    expect(aiPrompts).toHaveLength(0);
    expect(shape(plain.days)).toEqual(GOLDEN_MIXED);
    expect(plain.itinerary).toMatch(/^Маршрут на \d+ дней/);
  });

  it('по умолчанию (веб-планер) — как прежде, с моделью', async () => {
    aiPrompts.length = 0;
    await recommendTrip(BASE);
    expect(aiPrompts.length).toBeGreaterThan(0);
  });

  it('make_trip_plan просит движок без пересказа', () => {
    const src = readFileSync('lib/kuzmich/trip-plan-tool.ts', 'utf-8');
    expect(src).toMatch(/\}, \{ itinerary: 'plain' \}\);/);
  });
});

describe('закрытие парка доходит до дня плана и до «Важно» (разбор 06.11)', () => {
  it('самостоятельный день в закрытом парке: строка дня первой, критическое предупреждение плана; без тревог — снимки прежние', async () => {
    PARK_ALERTS = [{
      ref_kind: 'route', ref_id: 'r-trek-ok', alert_id: 'a-park', alert_type: 'park_closure',
      title: 'Маршруты природного парка закрыты на период межсезонья', description: '',
      published_iso: '2026-07-30T03:00:00.000Z', expires_iso: '2026-08-20T03:00:00.000Z',
    }];
    const rec = await recommendTrip({ ...BASE, travelStyle: 'self' });
    const parkDay = rec.days.find((d) => d.routeId === 'r-trek-ok');
    expect(parkDay, 'день по маршруту в парке есть в плане').toBeTruthy();
    expect(parkDay!.dayWarnings[0]).toMatch(/^Закрытие парка по сводке от 30\.07: «Маршруты природного парка закрыты/);
    expect(rec.warnings[0]).toMatchObject({ type: 'safety', severity: 'critical' });
    expect(rec.warnings[0]!.message).toMatch(new RegExp(`^День ${parkDay!.day}: Закрытие парка`));
  });
});


/**
 * «Режим маршрутов» убран 10.11 (аудит планировщика, находка Б12; карт-бланш
 * владельца). Отбора по режиму в движке не было никогда, а слово «Безопасный»
 * подкрепить нечем. Движок режима не знает; страница из кэша PWA ещё может
 * прислать прежнее поле — план от него не зависит, и напоминания
 * «Вы выбрали режим…» в плане больше нет. Появится настоящий отбор — он
 * приходит со своим входом и своим сторожем, а не с этим полем.
 */
describe('режима маршрутов в движке нет (Б12)', () => {
  const picks = (days: DayPlan[]) => days.map((d) => d.realTour?.tourId ?? d.routeId ?? null);

  it('прежнее поле riskMode от старого клиента не меняет ни дней, ни предупреждений', async () => {
    const none = await recommendTrip(BASE);
    expect(shape(none.days)).toEqual(GOLDEN_MIXED);
    for (const riskMode of ['safe_only', 'adventure', 'available']) {
      const rec = await recommendTrip({ ...BASE, riskMode } as typeof BASE);
      expect(shape(rec.days), riskMode).toEqual(GOLDEN_MIXED);
      expect(picks(rec.days), riskMode).toEqual(picks(none.days));
      expect(rec.zones.map((z) => z.zone), riskMode).toEqual(none.zones.map((z) => z.zone));
      expect(rec.warnings.map((w) => w.message), riskMode).toEqual(none.warnings.map((w) => w.message));
    }
  });

  it('план не говорит о режиме, которого нет', async () => {
    const rec = await recommendTrip({ ...BASE, riskMode: 'adventure' } as typeof BASE);
    expect(rec.warnings.map((w) => w.message).join('\n')).not.toMatch(/режим|Приключение/i);
  });
});
