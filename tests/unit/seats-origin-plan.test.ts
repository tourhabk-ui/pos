/**
 * Дата, которую открыл Ведар, в плане поездки (план броней, пункт 0.8, вторая
 * половина; решение владельца 06.12, вопрос 3, вариант 1).
 *
 * Метка `slots_origin = 'platform_capacity'` (1543) значит: дату открыл
 * Ведар, а число мест на ней — вместимость тура, которой оператор не
 * подтверждал. До этой правки план поездки говорил о такой дате, как о
 * проверенной: «свободно мест: 15» Кузьмичу и MCP, «Тур · места есть» на
 * карточке дня, «На эту дату есть места (свободно 15)» в сравнении туров,
 * «на 12.07 — 15 мест» на странице поездки и «высокий спрос», когда Ведар
 * назвал три места. Число уходило и в браузер — в ответе планировщика.
 *
 * Сторож держит поведением, вызовом настоящих функций на подменённых
 * источниках: сборка дня движком и перечитка дня (одно правило, числа нет),
 * экран перечитки, перестановка дней, правка плана, метка пункта и её
 * рендер, факты сравнения, ответ Кузьмича и MCP, страница поездки и
 * перепроверка в кабинете, заявка из плана. Гейт заявки считает места тем же
 * числом, что и раньше (вопрос 3), — меняются только слова, и «мест не
 * хватит» по этому числу сказано без числа.
 */
import { hidePlanCapacity } from '@/lib/planner/hide-plan-capacity';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let SLOT_REMAINING = 15;
let SLOT_VEDAR = true;
/** Даты со слотами; null — каждый день окна. */
let SLOT_DATES: string[] | null = null;
/** Даты с меткой; null — все даты со слотами (при SLOT_VEDAR). */
let VEDAR_DATES: string[] | null = null;
/** Остаток по дате; нет даты — SLOT_REMAINING. */
let REMAINING_BY_DATE: Record<string, number> = {};
/** Второй тур в зоне — чтобы каждый день поездки «с оператором» получил тур. */
let SECOND_TOUR = false;
/** Тур 49 — на столько дней (null — однодневный). */
let MULTI_DAY: number | null = null;
/** Метки в базе для сверки записанного плана: `tourId|YYYY-MM-DD`. */
let MARKS: string[] = [];
/** Сверка меток падает. */
let MARKS_FAIL = false;
/** Строка черновика плана в базе. */
let DRAFT_ROW: Record<string, unknown> | null = null;
/** Строка сохранённой поездки в базе. */
let TRIP_ROW: Record<string, unknown> | null = null;
/** Запросы сверки меток — что ушло в базу. */
const MARK_QUERIES: unknown[][] = [];
/** Записи правки черновика — что ушло в базу. */
const UPDATES: unknown[][] = [];

vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('AS on_sale')) {
        return { rows: [{ base_price: '520000', price_unit: 'per_person', multi_day_count: null, duration_hours: '8', on_sale: true }] };
      }
      if (sql.includes('FROM tour_availability ta') && sql.includes('unnest(')) {
        MARK_QUERIES.push(params);
        if (MARKS_FAIL) throw Object.assign(new Error('down'), { code: '57P01' });
        return { rows: MARKS.map((m) => ({ tour_id: m.split('|')[0], date: m.split('|')[1] })) };
      }
      if (sql.includes('UPDATE trip_plan_drafts')) { UPDATES.push(params); return { rows: [{ revision: 2 }] }; }
      if (sql.includes('FROM trip_plan_drafts')) return { rows: DRAFT_ROW ? [DRAFT_ROW] : [] };
      if (sql.includes('FROM user_trips')) return { rows: TRIP_ROW ? [TRIP_ROW] : [] };
      return { rows: [] };
    }),
  },
}));
vi.mock('@/lib/auth/middleware', () => ({
  requireAuth: vi.fn(async () => ({ userId: 'u-1', role: 'tourist' })),
}));

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

vi.mock('@/lib/planner/data', () => ({
  createPlannerCache: () => new Map(),
  fetchRealToursForZone: vi.fn(async (zone: string, act: string) => {
    if (zone !== 'avachinsky' || act !== 'volcano') return [];
    const tour = (tourId: string, title: string) => ({
      tourId, title, shortDescription: null,
      operatorName: 'Край Вулканов', operatorSlug: 'volcanoesland', operatorRating: 0, operatorReviewCount: 0,
      operatorVerified: true, tourRating: null, tourReviewCount: 0, basePrice: 520000, priceUnit: 'per_person',
      maxParticipants: 15, minParticipants: 1, durationHours: tourId === '49' && MULTI_DAY ? null : 8,
      multiDayCount: tourId === '49' ? MULTI_DAY : null, difficulty: null,
      weatherDependent: false, seasonStart: null, seasonEnd: null, included: null,
      lat: 53, lng: 158, zone: 'avachinsky', activityType: 'volcano',
    });
    return SECOND_TOUR
      ? [tour('49', 'Самые высокие вулканы Камчатки'), tour('51', 'Мутновский и Горелый')]
      : [tour('49', 'Самые высокие вулканы Камчатки')];
  }),
  fetchAvailabilityForTour: vi.fn(async (_id: string, from: string, to: string) =>
    datesBetween(from, to)
      .filter((date) => SLOT_DATES === null || SLOT_DATES.includes(date))
      .map((date) => {
        const remaining = REMAINING_BY_DATE[date] ?? SLOT_REMAINING;
        const vedarSeats = SLOT_VEDAR && (VEDAR_DATES === null || VEDAR_DATES.includes(date));
        return { date, availableSlots: 15, bookedSlots: 15 - remaining, remaining, priceOverride: null, vedarSeats };
      })
      .filter((s) => s.remaining > 0)),
  fetchZoneCapacity: vi.fn(async () => ({ tourCount: 0, totalSlots: 0, totalBooked: 0, utilizationPercent: 0 })),
  fetchContingencyAlternatives: vi.fn(async () => []),
  fetchReviewSignals: vi.fn(async () => null),
  fetchActivitiesBookableInMonth: vi.fn(async () => new Set<string>()),
  fetchActivitiesOnRequest: vi.fn(async () => new Set<string>()),
  fetchTourKeepsSchedule: vi.fn(async () => true),
  fetchSelfSafety: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/planner/place-load', () => ({
  fetchCandidateLoads: vi.fn(async () => new Map()),
  fetchTourLoads: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/planner/intelligence', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/planner/intelligence')>();
  return { ...real, fetchForecastDays: vi.fn(async () => ({ ok: false, reason: 'test' })) };
});
vi.mock('@/lib/seat-requests/service', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/seat-requests/service')>();
  return { ...real, tourKeepsSchedule: vi.fn(async () => true) };
});
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: vi.fn(async () => '') }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => null }));

import { recommendTrip, type DayPlan, type TripProfile } from '@/lib/planner/engine';
import { dateOfTripDay } from '@/lib/planner/flow-balance';
import { rereadTourDay, capacityWarningFor } from '@/lib/planner/tour-day-reread';
import { applyTourDayRead, parseTourDayRead } from '@/lib/planner/tour-day-apply';
import { renumberByPosition, TOUR_PRICE_PENDING_TEXT } from '@/lib/planner/calendar-days';
import { shelterBadOutings, WEATHER_RESERVE_TITLE } from '@/lib/planner/weather-plan-b';
import { applyPlanEdit, type EditablePlan, type EditDeps } from '@/lib/planner/plan-edit';
import type { TourDayInput, TourDayRead } from '@/lib/planner/tour-day-reread';
import { planItemStatus, isUncheckedItem, uncheckedItemsLine, PLAN_ITEM_STATUS } from '@/lib/planner/item-status';
import { PlanItemBadge } from '@/components/planner/PlanItemBadge';
import { currentFacts, optionFacts, dayWithOption, type DayOption } from '@/lib/planner/day-options';
import { editTripPlanForKuzmich, formatTripPlanForChat, tourAvailabilityLine } from '@/lib/kuzmich/trip-plan-tool';
import { dayAvailabilityLine } from '@/lib/trips/day-availability';
import { readDayAvailability } from '@/lib/trips/day-fresh';
import { planForLead, planLeadLines } from '@/lib/planner/plan-for-lead';
import { dayLines, buildWizardPlan, type WizardState } from '@/lib/chat/trip-wizard';
import { TripDayPlanSchema } from '@/lib/trips/trip-schema';
import { markVedarSeatsOnRead } from '@/lib/planner/seats-origin-on-read';
import { loadDraft } from '@/lib/planner/plan-drafts';
import { GET as getTrip } from '@/app/api/trips/[id]/route';
import {
  VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_DATE_TEXT, VEDAR_SEATS_DAY_WORDS, VEDAR_SEATS_SHORT_NOTE,
  VEDAR_SEATS_SHORT_TEXT, VEDAR_SEATS_TAG, VEDAR_SEATS_TOURIST_NOTE, VEDAR_SEATS_TOURIST_SHORT_NOTE,
  VEDAR_SEATS_TOURIST_SHORT_WORDS,
} from '@/lib/tours/seats-origin';

const PROFILE: TripProfile = {
  interests: ['volcano'], arrivalDate: '2027-07-10', departureDate: '2027-07-14',
  adults: 2, children: [], fitnessLevel: 'moderate', budgetTier: 'comfort', tripOrigin: 'local',
};
const CHECKED = '2026-12-06T02:05:00.000Z';

async function engineDay(adults: number): Promise<{ day: DayPlan; days: DayPlan[]; date: string }> {
  const rec = await recommendTrip({ ...PROFILE, adults }, { itinerary: 'plain' });
  const day = rec.days.find((d) => d.realTour?.tourId === '49');
  if (!day) throw new Error('тур 49 не попал в план — сверять нечего');
  return { day, days: rec.days, date: dateOfTripDay(PROFILE.arrivalDate!, day.day)! };
}

/** Поля дня о местах — как их видят экран, Кузьмич и смета. */
function seats(d: { availability?: string; availableDate?: string; slotsRemaining?: number; vedarSeats?: boolean; capacityWarning?: string }) {
  return { availability: d.availability, availableDate: d.availableDate, slotsRemaining: d.slotsRemaining, vedarSeats: d.vedarSeats, capacityWarning: d.capacityWarning };
}

beforeEach(() => {
  SLOT_REMAINING = 15;
  SLOT_VEDAR = true;
  SLOT_DATES = null;
  VEDAR_DATES = null;
  REMAINING_BY_DATE = {};
  SECOND_TOUR = false;
  MULTI_DAY = null;
  MARKS = [];
  MARKS_FAIL = false;
  DRAFT_ROW = null;
  TRIP_ROW = null;
  MARK_QUERIES.length = 0;
});

describe('сборка дня и перечитка: числа нет, метка есть — одним правилом', () => {
  it('дата с меткой: у дня нет slotsRemaining, есть vedarSeats; перечитка даёт то же', async () => {
    const { day, date } = await engineDay(2);
    expect(day.availability).toBe('open');
    expect(day.vedarSeats).toBe(true);
    expect(day.slotsRemaining).toBeUndefined();
    expect(day.capacityWarning).toBeUndefined();
    const r = await rereadTourDay({ tourId: '49', maxParticipants: 15, date, participants: 2 });
    expect(seats(r)).toEqual(seats(day));
    // Ответ перечитки уходит в браузер (экран планировщика): числа в нём нет.
    expect(JSON.stringify(r)).not.toMatch(/slotsRemaining|remaining/);
  });

  it('Ведар назвал три места — не «высокий спрос»: места никто не занимал', async () => {
    SLOT_REMAINING = 3;
    const { day, date } = await engineDay(2);
    expect(day.capacityWarning).toBeUndefined();
    const r = await rereadTourDay({ tourId: '49', maxParticipants: 15, date, participants: 2 });
    expect(r.capacityWarning).toBeUndefined();
    // Та же дата без метки — прежние слова: правило не сломано для оператора.
    SLOT_VEDAR = false;
    const plain = await rereadTourDay({ tourId: '49', maxParticipants: 15, date, participants: 2 });
    expect(plain.slotsRemaining).toBe(3);
    expect(plain.capacityWarning).toBe('Осталось 3 места — высокий спрос');
  });

  it('по числу Ведара на группу не хватает — сказано, но без числа', async () => {
    SLOT_REMAINING = 2;
    const { day, date } = await engineDay(3);
    expect(day.capacityWarning).toBe(VEDAR_SEATS_SHORT_TEXT);
    expect(day.capacityWarning).not.toMatch(/\d/);
    const r = await rereadTourDay({ tourId: '49', maxParticipants: 15, date, participants: 3 });
    expect(seats(r)).toEqual(seats(day));
  });

  it('сводка плана «с оператором» не говорит «со свободными местами» о датах Ведара', async () => {
    SECOND_TOUR = true;
    const short = { ...PROFILE, departureDate: '2027-07-12', travelStyle: 'operator' as const };
    const rec = await recommendTrip(short, { itinerary: 'plain' });
    const style = (rec.preferences?.notes ?? []).filter((n) => n.topic === 'travel_style').map((n) => n.message).join(' ');
    expect(rec.days.filter((d) => d.type === 'activity').every((d) => d.vedarSeats === true)).toBe(true);
    expect(style).toContain('Даты всех туров плана открыл Ведар, а не оператор');
    expect(style).not.toContain('со свободными местами');
    SLOT_VEDAR = false;
    const plain = await recommendTrip(short, { itinerary: 'plain' });
    expect((plain.preferences?.notes ?? []).map((n) => n.message).join(' ')).toContain('со свободными местами на ваши даты');
  });

  it('сводка с многодневным туром: «всех» считается по турам, а не по дням продолжения', async () => {
    MULTI_DAY = 3;
    const rec = await recommendTrip({ ...PROFILE, departureDate: '2027-07-12', travelStyle: 'operator' as const }, { itinerary: 'plain' });
    const active = rec.days.filter((d) => d.type === 'activity');
    // Сцена — многодневный тур и все активные дни «с оператором».
    expect(active.some((d) => d.realTour?.tourId === '49' && d.title.includes('день 2 из 3'))).toBe(true);
    expect(active.every((d) => d.activityMode === 'operator')).toBe(true);
    const style = (rec.preferences?.notes ?? []).filter((n) => n.topic === 'travel_style').map((n) => n.message).join(' ');
    expect(style).toContain('Даты всех туров плана открыл Ведар, а не оператор');
    expect(style).not.toContain('Даты части туров');
  });

  it('сводка, где группа войдёт не везде, о датах Ведара не молчит', async () => {
    SECOND_TOUR = true;
    SLOT_REMAINING = 2;
    const rec = await recommendTrip({ ...PROFILE, adults: 3, departureDate: '2027-07-12', travelStyle: 'operator' as const }, { itinerary: 'plain' });
    const style = (rec.preferences?.notes ?? []).filter((n) => n.topic === 'travel_style').map((n) => n.message).join(' ');
    expect(style).toContain('вся группа войдёт не везде');
    expect(style).toContain('открыл Ведар, а не оператор: места на них оператор не подтверждал');
    SLOT_VEDAR = false;
    const plain = await recommendTrip({ ...PROFILE, adults: 3, departureDate: '2027-07-12', travelStyle: 'operator' as const }, { itinerary: 'plain' });
    expect((plain.preferences?.notes ?? []).map((n) => n.message).join(' ')).not.toContain('открыл Ведар');
  });

  it('группа больше потолка тура — прежняя строка о потолке: это запись тура, а не места Ведара', () => {
    expect(capacityWarningFor(15, 4, 6, true)).toBe(capacityWarningFor(15, 4, 6, false));
    expect(capacityWarningFor(15, 4, 6, true)).toContain('до 4 чел.');
  });
});

describe('экран: ответ перечитки, перестановка дней', () => {
  it('ответ роута с меткой и числом сразу — число не берётся', () => {
    const read = parseTourDayRead({ success: true, read: { availability: 'open', availableDate: '2027-07-11', vedarSeats: true, slotsRemaining: 15, priceFrom: 1, priceTo: 2, realPrice: 1 } });
    expect(read?.vedarSeats).toBe(true);
    expect(read?.slotsRemaining).toBeUndefined();
  });

  it('новый ответ ставит или снимает метку: от прежней даты она не остаётся', () => {
    const waiting = {
      day: 2, priceFrom: 0, priceTo: 0, priceMissing: TOUR_PRICE_PENDING_TEXT,
      realTour: { tourId: '49' }, availability: 'open' as const, vedarSeats: true,
    };
    const plain = applyTourDayRead(waiting, '49', { availability: 'open', availableDate: '2027-07-12', slotsRemaining: 4, priceFrom: 1, priceTo: 2, realPrice: 1 });
    expect(plain.vedarSeats).toBeUndefined();
    expect(plain.slotsRemaining).toBe(4);
    const marked = applyTourDayRead({ ...waiting, vedarSeats: undefined, slotsRemaining: 4 }, '49', { availability: 'open', availableDate: '2027-07-12', vedarSeats: true, priceFrom: 1, priceTo: 2, realPrice: 1 });
    expect(marked.vedarSeats).toBe(true);
    expect(marked.slotsRemaining).toBeUndefined();
  });

  it('выезд, переставленный на резервный день из-за погоды, теряет метку прежней даты', () => {
    const fc = (precip: number, description: string) => ({ tempMin: -8, tempMax: -2, precipMm: precip, windKmh: 20, code: precip >= 10 ? 75 : 3, description });
    const out = shelterBadOutings([
      { day: 1, type: 'arrival', zone: 'avachinsky' as const, title: 'Прилёт', activityType: 'arrival' },
      {
        day: 2, type: 'activity', zone: 'avachinsky' as const, title: 'Малки', activityType: 'thermal',
        realTour: { tourId: 't-82' }, weatherForecast: fc(12, 'Сильный снег'), availability: 'open' as const, vedarSeats: true, realPrice: 20000,
      },
      { day: 3, type: 'rest', zone: 'avachinsky' as const, title: WEATHER_RESERVE_TITLE, activityType: 'rest', weatherForecast: fc(1, 'Облачно') },
      { day: 4, type: 'departure', zone: 'avachinsky' as const, title: 'Вылет', activityType: 'departure' },
    ]);
    const moved = out.find((d) => d.realTour?.tourId === 't-82');
    expect(moved?.day).toBe(3);
    expect(moved && 'vedarSeats' in moved).toBe(false);
  });

  it('день, сменивший дату перестановкой, теряет метку прежней даты', async () => {
    const { days } = await engineDay(2);
    const i = days.findIndex((d) => d.realTour?.tourId === '49');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(days.length).toBeGreaterThan(1);
    const j = i === 0 ? 1 : i - 1;
    const swapped = [...days];
    [swapped[j], swapped[i]] = [swapped[i], swapped[j]];
    expect(days[i].vedarSeats).toBe(true);
    const moved = renumberByPosition(swapped).days.find((d) => d.realTour?.tourId === '49')!;
    expect(moved.vedarSeats).toBeUndefined();
    expect(moved.availability).toBeUndefined();
  });
});

describe('правка плана через Кузьмича и MCP', () => {
  const tourDay = (over: Partial<DayPlan>): DayPlan => ({
    day: 2, type: 'activity', zone: 'avachinsky', title: 'Мутновский вулкан', description: '',
    activityType: 'volcano', priceFrom: 9000, priceTo: 10800, coords: [53, 158], defaultTransport: 'jeep',
    allowedTransports: ['jeep'], difficulty: 'moderate', childFriendly: true, minChildAge: 0, dayWarnings: [],
    realTour: {
      tourId: 't-volc', operatorName: 'Оператор', operatorSlug: 'op', operatorRating: 0, tourRating: null,
      reviewCount: 0, verified: true, maxParticipants: 8, weatherDependent: false, durationHours: 8,
      priceUnit: 'per_person', lodgingIncluded: null,
    } as DayPlan['realTour'],
    availability: 'open', availableDate: '2027-07-11', slotsRemaining: 6, realPrice: 9000, ...over,
  });
  const plan = (): EditablePlan => ({
    params: { interests: ['volcano'], arrivalDate: '2027-07-10', departureDate: '2027-07-13', adults: 2, children: [], budgetTier: 'comfort' },
    days: [
      { ...tourDay({}), day: 1, type: 'arrival', title: 'Прилёт', realTour: undefined, availability: undefined, availableDate: undefined, slotsRemaining: undefined, realPrice: undefined },
      tourDay({}),
      { ...tourDay({}), day: 3, type: 'rest', title: 'Отдых', realTour: undefined, availability: undefined, availableDate: undefined, slotsRemaining: undefined, realPrice: undefined },
      { ...tourDay({}), day: 4, type: 'departure', title: 'Отъезд', realTour: undefined, availability: undefined, availableDate: undefined, slotsRemaining: undefined, realPrice: undefined },
    ],
  });
  const fakeRead = vi.fn(async (input: TourDayInput): Promise<TourDayRead> => ({
    availability: 'open', availableDate: input.date, vedarSeats: true, checkedAt: CHECKED,
    realPrice: 9000, priceFrom: 9000, priceTo: 10800,
  }));
  const deps = (): EditDeps => ({
    recommend: vi.fn(async () => ({ days: [], warnings: [] }) as never),
    reread: fakeRead,
    safety: { loadWarnings: async () => ({ ok: true, warnings: [] }), parkQuery: async <T,>() => ({ rows: [] as T[] }) },
    today: () => '2026-12-06',
  });

  it('новое чтение без метки снимает метку прежнего чтения', async () => {
    fakeRead.mockImplementationOnce(async (input: TourDayInput) => ({
      availability: 'open', availableDate: input.date, slotsRemaining: 4, checkedAt: CHECKED,
      realPrice: 9000, priceFrom: 9000, priceTo: 10800,
    }));
    const marked = plan();
    marked.days[1] = { ...marked.days[1], vedarSeats: true, slotsRemaining: undefined };
    const r = await applyPlanEdit(marked, { kind: 'set_party', adults: 3 }, deps());
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.days[1].vedarSeats).toBeUndefined();
    expect(r.plan.days[1].slotsRemaining).toBe(4);
  });

  it('перечитка на новую группу снимает прежнее число и ставит метку', async () => {
    const r = await applyPlanEdit(plan(), { kind: 'set_party', adults: 3 }, deps());
    if (!r.ok) throw new Error(r.reason);
    const d = r.plan.days[1];
    expect(d.vedarSeats).toBe(true);
    expect(d.slotsRemaining).toBeUndefined();
    expect(r.reread?.[0]).toMatchObject({ tourId: 't-volc', vedarSeats: true });
    expect(r.reread?.[0].slotsRemaining).toBeUndefined();
  });
});

describe('метка пункта: «места есть» — не о дате Ведара', () => {
  const day = { type: 'activity', activityMode: 'operator' as const, realTour: { tourId: '49' }, realPrice: 9000, availability: 'open' as const, availabilityCheckedAt: CHECKED };

  it('метка своя, пункт не проверен, план — черновик', () => {
    expect(planItemStatus({ ...day, vedarSeats: true })).toBe('vedar');
    expect(planItemStatus(day)).toBe('seats');
    expect(isUncheckedItem('vedar')).toBe(true);
    expect(uncheckedItemsLine([{ day: 2, status: 'vedar' }])).toContain('день 2 — места тура не подтверждены');
    expect(PLAN_ITEM_STATUS.vedar.label).toBe('Тур · места не подтверждены оператором');
  });

  it('по числу Ведара группа не входит — своя метка: кто открыл дату, не спрятано; без времени проверки — «не подтверждены»', () => {
    expect(planItemStatus({ ...day, vedarSeats: true, capacityWarning: VEDAR_SEATS_SHORT_TEXT })).toBe('vedar_short');
    // Группа больше потолка тура на дате Ведара — та же метка: подсказка верна для обеих причин.
    expect(planItemStatus({ ...day, vedarSeats: true, capacityWarning: capacityWarningFor(15, 4, 6, true) })).toBe('vedar_short');
    expect(planItemStatus({ ...day, capacityWarning: 'Свободно 2 из 15 мест, вас 3. Возможно, придётся выбрать другую дату.' })).toBe('short');
    expect(isUncheckedItem('vedar_short')).toBe(true);
    expect(PLAN_ITEM_STATUS.vedar_short.hint).toContain('Дату тура открыл Ведар, а не оператор');
    expect(PLAN_ITEM_STATUS.vedar_short.hint).not.toMatch(/места есть|Места на дату дня есть/);
    expect(planItemStatus({ ...day, vedarSeats: true, availabilityCheckedAt: undefined })).toBe('unconfirmed');
  });

  it('карточка дня, где группа не входит по числу Ведара: подсказка называет Ведара и не говорит «места есть» (рендер)', () => {
    const html = renderToStaticMarkup(React.createElement(PlanItemBadge, { day: { ...day, vedarSeats: true, capacityWarning: VEDAR_SEATS_SHORT_TEXT } }));
    expect(html).toContain('data-status="vedar_short"');
    expect(html).toContain(PLAN_ITEM_STATUS.vedar_short.label);
    expect(html).toContain('Дату тура открыл Ведар');
    expect(html).not.toContain('Места на дату дня есть');
  });

  it('карточка дня на экране — та же подпись (рендер)', () => {
    const html = renderToStaticMarkup(React.createElement(PlanItemBadge, { day: { ...day, vedarSeats: true } }));
    expect(html).toContain('data-status="vedar"');
    expect(html).toContain('Тур · места не подтверждены оператором');
    expect(html).not.toContain('места есть');
  });
});

describe('сравнение туров дня на экране', () => {
  const compareDay = {
    day: 2, type: 'activity', title: 'Мутновский', description: '', activityType: 'volcano', zone: 'avachinsky',
    coords: [53, 158] as [number, number], priceFrom: 9000, priceTo: 9000, realPrice: 9000, availability: 'open' as const,
    availabilityCheckedAt: CHECKED, availableDate: '2027-07-11', dayWarnings: [],
    realTour: { tourId: '49', priceUnit: 'per_person', calendar: 'dated' as const, operatorName: 'Оператор' },
  };

  it('текущий тур и вариант на дате Ведара — «дату открыл Ведар», а не «есть места»', () => {
    const now = currentFacts({ ...compareDay, vedarSeats: true } as never, 2).map((f) => f.text);
    expect(now).toContain(VEDAR_SEATS_DATE_TEXT);
    expect(now.join(' ')).not.toMatch(/есть места/);
    const option = {
      id: '50', title: 'Горелый', shortDescription: null, activityType: 'volcano', operatorName: 'Другой', calendar: 'dated',
      basePrice: 8000, priceUnit: 'per_person', maxParticipants: 10, minParticipants: 1, coords: null, otherZone: false,
      read: { availability: 'open', availableDate: '2027-07-11', vedarSeats: true, priceFrom: 8000, priceTo: 8000, realPrice: 8000 },
    } as unknown as DayOption;
    const facts = optionFacts(option, { ...compareDay } as never, 2).map((f) => f.text);
    expect(facts).toContain(VEDAR_SEATS_DATE_TEXT);
    expect(facts.join(' ')).not.toMatch(/свободно/);
  });

  it('по числу Ведара группа не входит — слова о дате Ведара не повторяются дважды подряд', () => {
    const now = currentFacts({ ...compareDay, vedarSeats: true, capacityWarning: VEDAR_SEATS_SHORT_TEXT } as never, 3).map((f) => f.text);
    expect(now).toContain(VEDAR_SEATS_SHORT_TEXT);
    expect(now).not.toContain(VEDAR_SEATS_DATE_TEXT);
    expect(now.join(' ').split('Эту дату открыл Ведар')).toHaveLength(2);
    const option = {
      id: '50', title: 'Горелый', shortDescription: null, activityType: 'volcano', operatorName: 'Другой', calendar: 'dated',
      basePrice: 8000, priceUnit: 'per_person', maxParticipants: 10, minParticipants: 1, coords: null, otherZone: false,
      read: { availability: 'open', availableDate: '2027-07-11', vedarSeats: true, capacityWarning: VEDAR_SEATS_SHORT_TEXT, priceFrom: 8000, priceTo: 8000, realPrice: 8000 },
    } as unknown as DayOption;
    const facts = optionFacts(option, { ...compareDay } as never, 3).map((f) => f.text);
    expect(facts.join(' ').split('Эту дату открыл Ведар')).toHaveLength(2);
    expect(facts).toContain(VEDAR_SEATS_SHORT_TEXT);
    // Предупреждение о потолке тура на дате Ведара — обе строки: они о разном.
    const ceiling = capacityWarningFor(15, 4, 6, true)!;
    const both = currentFacts({ ...compareDay, vedarSeats: true, capacityWarning: ceiling } as never, 6).map((f) => f.text);
    expect(both).toEqual(expect.arrayContaining([VEDAR_SEATS_DATE_TEXT, hidePlanCapacity(ceiling)]));
  });

  it('поставленный вариант не наследует метку прежнего тура', () => {
    const option = { id: '50', title: 'Горелый', shortDescription: null, activityType: 'volcano', operatorName: 'Другой', calendar: 'dated', basePrice: 8000, priceUnit: 'per_person', maxParticipants: 10, minParticipants: 1, coords: null, otherZone: false, read: null } as unknown as DayOption;
    const next = dayWithOption({ ...compareDay, vedarSeats: true } as never, option, 2) as { vedarSeats?: boolean };
    expect(next.vedarSeats).toBeUndefined();
  });
});

describe('ответ Кузьмича и MCP (make_trip_plan, edit_trip_plan)', () => {
  it('пометка вместо «свободно мест: N», объяснение — один раз', async () => {
    const { days } = await engineDay(2);
    const text = formatTripPlanForChat(days, [], null, { refusal: '', plannedFor: '10 июля', arrivalIso: '2027-07-10' });
    expect(text).toContain(`, ${VEDAR_SEATS_TAG}`);
    expect(text).not.toMatch(/свободно мест/);
    expect(text.split(VEDAR_SEATS_AGENT_NOTE)).toHaveLength(2);
    expect(text).toContain('Статус: Тур · места не подтверждены оператором');
    expect(text).toContain('Собрал черновик плана по дням');
    expect(text).not.toContain(VEDAR_SEATS_SHORT_NOTE);
  });

  it('по числу Ведара группа не входит — строка дня и «пометка не отменяет»', async () => {
    SLOT_REMAINING = 2;
    const { days } = await engineDay(3);
    const text = formatTripPlanForChat(days, [], null, { refusal: '', plannedFor: '10 июля', arrivalIso: '2027-07-10' });
    expect(text).toContain(VEDAR_SEATS_SHORT_TEXT);
    expect(text).toContain(VEDAR_SEATS_SHORT_NOTE);
  });

  it('без метки — прежние слова и без объяснения', async () => {
    SLOT_VEDAR = false;
    const { days, day } = await engineDay(2);
    const text = formatTripPlanForChat(days, [], null, { refusal: '', plannedFor: '10 июля', arrivalIso: '2027-07-10' });
    expect(text).toContain('свободно мест: 15');
    expect(text).not.toContain(VEDAR_SEATS_AGENT_NOTE);
    expect(tourAvailabilityLine(day, null, true)).toContain('свободно мест: 15');
  });
});

describe('страница поездки по ссылке и перепроверка в кабинете', () => {
  it('чтение на дату Ведара: числа в ответе нет, метка есть', async () => {
    const a = await readDayAvailability('49', '2027-07-11', 2, new Map() as never);
    expect(a).toMatchObject({ date: '2027-07-11', state: 'open', vedar: true });
    expect(a.remaining).toBeUndefined();
    const view = dayAvailabilityLine(a);
    expect(view.text).toContain(`на 11.07 ${VEDAR_SEATS_DAY_WORDS}`);
    expect(view.text.replace(/\d{2}\.\d{2}(, \d{2}:\d{2})?/g, '')).not.toMatch(/\d/);
    expect(view.tone).not.toBe('ok');
  });

  it('на группу не хватает по числу Ведара; ближайшая дата тоже его — без «хватит на всех»', async () => {
    SLOT_REMAINING = 2;
    REMAINING_BY_DATE = { '2027-07-14': 10 };
    const a = await readDayAvailability('49', '2027-07-11', 3, new Map() as never);
    expect(a).toMatchObject({ state: 'short', vedar: true, next: '2027-07-14', nextVedar: true });
    expect(a.remaining).toBeUndefined();
    const text = dayAvailabilityLine(a).text;
    expect(text).toContain('по числу Ведара на всю группу мест не хватит');
    expect(text).toContain('ближайшая дата для заявки на всю группу — 14.07 (её открыл Ведар');
    expect(text).not.toMatch(/хватит на всех|свободно \d/);
  });

  it('обычная дата — прежние слова с числом', async () => {
    SLOT_VEDAR = false;
    const a = await readDayAvailability('49', '2027-07-11', 2, new Map() as never);
    expect(a).toMatchObject({ state: 'open', remaining: 15 });
    expect(a.vedar).toBeUndefined();
    expect(dayAvailabilityLine(a).text).toMatch(/^на 11\.07 — 15 мест/);
  });
});

describe('заявка из плана (оператору и менеджеру)', () => {
  it('«свободно с …» о дате Ведара не говорится', async () => {
    const { days } = await engineDay(2);
    const lead = planForLead(days, { ...PROFILE }, undefined);
    const tourDayLead = lead.days.find((d) => d.tour?.id === '49');
    expect(tourDayLead?.tour?.vedar_seats).toBe(true);
    expect(tourDayLead?.status).toBe('vedar');
    const lines = planLeadLines(lead).join('\n');
    expect(lines).toMatch(/дату \d{2}\.\d{2} открыл Ведар, места на ней оператор не подтверждал/);
    expect(lines).not.toMatch(/свободно с/);
  });

  it('сохранённая поездка хранит метку, и заявка из неё тоже не пишет «свободно с …»', async () => {
    const { day } = await engineDay(2);
    const saved = TripDayPlanSchema.parse({ ...day, coords: [53, 158] });
    expect(saved.vedarSeats).toBe(true);
    // Поездка не хранит ни занятости, ни числа мест.
    expect('availability' in saved).toBe(false);
    expect('slotsRemaining' in saved).toBe(false);
    const lead = planForLead([{ ...saved, type: 'activity' }], { ...PROFILE }, undefined);
    expect(lead.days[0].tour?.vedar_seats).toBe(true);
    expect(planLeadLines(lead).join('\n')).not.toMatch(/свободно с/);
    // Без метки — прежние слова.
    const plain = planForLead([{ ...saved, vedarSeats: undefined, type: 'activity' }], { ...PROFILE }, undefined);
    expect(planLeadLines(plain).join('\n')).toMatch(/свободно с \d{2}\.\d{2}/);
  });
});

describe('мастер «Спланировать поездку» в Telegram и MAX', () => {
  const ID = '11111111-2222-4333-8444-555555555555';
  const ready: WizardState = { step: 5, start: '2027-07-10', days: 5, adults: 2, kid: 0, mask: 1 };

  it('день на дате Ведара — пометка вместо «места есть», объяснение один раз', async () => {
    const { days } = await engineDay(2);
    const lines = dayLines(days, '2027-07-10').join('\n');
    expect(lines).toContain(`— ${VEDAR_SEATS_TAG}`);
    expect(lines).not.toContain('места есть');
    const out = await buildWizardPlan(ready, { makePlan: async () => `Страница плана: https://vedarai.ru/trip/${ID}`, loadDays: async () => days });
    expect(out.text.split(VEDAR_SEATS_TOURIST_NOTE)).toHaveLength(2);
    expect(out.text).not.toContain('места есть');
  });

  it('по числу Ведара группа не входит — сказано у дня и под днями, без числа', async () => {
    SLOT_REMAINING = 2;
    const { days } = await engineDay(3);
    const lines = dayLines(days, '2027-07-10').join('\n');
    expect(lines).toContain(`— ${VEDAR_SEATS_TAG}, ${VEDAR_SEATS_TOURIST_SHORT_WORDS}`);
    const out = await buildWizardPlan({ ...ready, adults: 3 }, { makePlan: async () => `Страница плана: https://vedarai.ru/trip/${ID}`, loadDays: async () => days });
    expect(out.text.split(VEDAR_SEATS_TOURIST_SHORT_NOTE)).toHaveLength(2);
    expect(out.text.indexOf(VEDAR_SEATS_TOURIST_SHORT_NOTE)).toBeGreaterThan(out.text.indexOf(VEDAR_SEATS_TOURIST_NOTE));
    expect(VEDAR_SEATS_TOURIST_SHORT_NOTE).not.toMatch(/\d/);
  });

  it('группа больше, чем тур берёт на выезд, на дате Ведара — сказано так же', async () => {
    const { days } = await engineDay(2);
    const tourDay = days.find((d) => d.realTour?.tourId === '49')!;
    const over = days.map((d) => (d === tourDay ? { ...d, capacityWarning: capacityWarningFor(15, 4, 6, true) } : d));
    expect(dayLines(over, '2027-07-10').join('\n')).toContain(`— ${VEDAR_SEATS_TAG}, ${VEDAR_SEATS_TOURIST_SHORT_WORDS}`);
    const out = await buildWizardPlan(ready, { makePlan: async () => `Страница плана: https://vedarai.ru/trip/${ID}`, loadDays: async () => over });
    expect(out.text).toContain(VEDAR_SEATS_TOURIST_SHORT_NOTE);
  });

  it('группа входит — второго объяснения нет', async () => {
    const { days } = await engineDay(2);
    const out = await buildWizardPlan(ready, { makePlan: async () => `Страница плана: https://vedarai.ru/trip/${ID}`, loadDays: async () => days });
    expect(out.text).not.toContain(VEDAR_SEATS_TOURIST_SHORT_WORDS);
    expect(out.text).not.toContain(VEDAR_SEATS_TOURIST_SHORT_NOTE);
  });

  it('без метки — «места есть» и без объяснения', async () => {
    SLOT_VEDAR = false;
    const { days } = await engineDay(2);
    const out = await buildWizardPlan(ready, { makePlan: async () => `Страница плана: https://vedarai.ru/trip/${ID}`, loadDays: async () => days });
    expect(out.text).toContain('— места есть');
    expect(out.text).not.toContain(VEDAR_SEATS_TOURIST_NOTE);
  });
});

describe('план, записанный до метки: число снимает чтение', () => {
  /** День черновика, записанный до #4207: число Ведара и строка «высокий спрос». */
  const oldDay = (over: Record<string, unknown> = {}) => ({
    day: 2, type: 'activity', title: 'Самые высокие вулканы Камчатки', zone: 'avachinsky', activityMode: 'operator',
    realTour: { tourId: '49', maxParticipants: 15, priceUnit: 'per_person' }, realPrice: 520000,
    availability: 'open', availabilityCheckedAt: CHECKED, availableDate: '2027-07-11',
    slotsRemaining: 3, capacityWarning: 'Осталось 3 места — высокий спрос', ...over,
  });

  it('дата с меткой: числа и «высокого спроса» нет, метка есть; дата без метки — как была', async () => {
    MARKS = ['49|2027-07-11'];
    const days = [oldDay(), oldDay({ day: 3, availableDate: '2027-07-12' })];
    const r = await markVedarSeatsOnRead(days, 2, 'тест');
    expect(r.read).toBe('checked');
    expect(r.days[0]).toMatchObject({ vedarSeats: true });
    expect(r.days[0].slotsRemaining).toBeUndefined();
    expect(r.days[0].capacityWarning).toBeUndefined();
    expect(r.days[1]).toEqual(days[1]);
    // Исходный массив не тронут.
    expect(days[0].slotsRemaining).toBe(3);
    expect(MARK_QUERIES[0]).toEqual([['49', '49'], ['2027-07-11', '2027-07-12'], 'platform_capacity']);
  });

  it('по числу Ведара группа не входила — строка пересчитана без числа; потолок тура оставлен', async () => {
    MARKS = ['49|2027-07-11'];
    const short = await markVedarSeatsOnRead([oldDay({ slotsRemaining: 2, capacityWarning: 'Свободно 2 из 15 мест, вас 3. Возможно, придётся выбрать другую дату.' })], 3, 'тест');
    expect(short.days[0].capacityWarning).toBe(VEDAR_SEATS_SHORT_TEXT);
    const ceiling = capacityWarningFor(15, 4, 6)!;
    const kept = await markVedarSeatsOnRead([oldDay({ slotsRemaining: 15, capacityWarning: ceiling })], 6, 'тест');
    expect(kept.days[0].capacityWarning).toBe(ceiling);
  });

  it('сверять нечего — база не спрошена; дни без даты, без мест и с чужим id не сверяются', async () => {
    const r = await markVedarSeatsOnRead([
      oldDay({ availableDate: undefined }), oldDay({ availability: 'none', slotsRemaining: undefined }),
      oldDay({ realTour: { tourId: 'abc' } }), oldDay({ availability: 'unread', slotsRemaining: undefined }),
      { day: 4, type: 'rest' },
    ], 2, 'тест');
    expect(r.read).toBe('nothing_to_check');
    expect(MARK_QUERIES).toHaveLength(0);
  });

  it('сверка не прочиталась — число не называется, строка в лог с SQLSTATE', async () => {
    MARKS_FAIL = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ceiling = capacityWarningFor(15, 4, 6)!;
    const r = await markVedarSeatsOnRead([oldDay(), oldDay({ day: 3, capacityWarning: ceiling }), { day: 4, type: 'rest' }], 2, 'тест');
    expect(r.read).toBe('failed');
    expect(r.days[0].slotsRemaining).toBeUndefined();
    // Строка с числом и «высоким спросом» снята, занятость — «не прочиталась».
    expect(r.days[0].capacityWarning).toBeUndefined();
    expect(r.days[0].availability).toBe('unread');
    expect(r.days[0].vedarSeats).toBeUndefined();
    // Потолок тура — слово о туре, а не о местах даты: остаётся.
    expect(r.days[1].capacityWarning).toBe(ceiling);
    expect(r.days[2]).toEqual({ day: 4, type: 'rest' });
    expect(log).toHaveBeenCalledWith('[planner] метка «дату открыл Ведар» у записанного плана не прочитана', expect.objectContaining({ where: 'тест', sqlstate: '57P01' }));
    log.mockRestore();
    // Ни агенту, ни в метке пункта, ни в заявке — ни числа, ни слов оператора.
    const day = r.days[0] as unknown as DayPlan;
    const line = tourAvailabilityLine(day, '2027-07-11', true) ?? '';
    expect(line).toContain('не прочиталась');
    expect(line).not.toMatch(/высокий спрос|свободно мест|свободная дата|Осталось/);
    expect(planItemStatus(day)).toBe('unconfirmed');
    const lead = planForLead([day], { ...PROFILE }, undefined);
    expect(planLeadLines(lead).join('\n')).not.toMatch(/свободно с/);
  });

  it('метка снята в базе (оператор поменял число мест) — снимается и в плане; держится — день как был', async () => {
    MARKS = ['49|2027-07-12'];
    const ceiling = capacityWarningFor(15, 4, 6, true)!;
    const vedar = (over: Record<string, unknown> = {}) => oldDay({ vedarSeats: true, slotsRemaining: undefined, capacityWarning: VEDAR_SEATS_SHORT_TEXT, ...over });
    const days = [vedar(), vedar({ day: 3, availableDate: '2027-07-12' }), vedar({ day: 4, availableDate: '2027-07-13', capacityWarning: ceiling })];
    const r = await markVedarSeatsOnRead(days, 3, 'тест');
    expect(r.read).toBe('checked');
    expect(MARK_QUERIES[0]).toEqual([['49', '49', '49'], ['2027-07-11', '2027-07-12', '2027-07-13'], 'platform_capacity']);
    // Снята: ни метки, ни «Ведар открыл» в строке, мест не знаем.
    expect(r.days[0].vedarSeats).toBeUndefined();
    expect(r.days[0].capacityWarning).toBeUndefined();
    expect(r.days[0].availability).toBe('unread');
    // Держится — день как был.
    expect(r.days[1]).toEqual(days[1]);
    // Потолок тура — слово о туре: остаётся и при снятой метке, и агент его видит.
    expect(r.days[2].vedarSeats).toBeUndefined();
    expect(r.days[2].capacityWarning).toBe(ceiling);
    const ceilingLine = tourAvailabilityLine(r.days[2] as unknown as DayPlan, '2027-07-13', true) ?? '';
    expect(ceilingLine).toContain('не прочиталась');
    expect(ceilingLine).toContain(ceiling);
    const day = r.days[0] as unknown as DayPlan;
    expect(tourAvailabilityLine(day, '2027-07-11', true) ?? '').not.toContain(VEDAR_SEATS_TAG);
    const lines = planLeadLines(planForLead([day], { ...PROFILE }, undefined)).join('\n');
    expect(lines).not.toMatch(/открыл Ведар|свободно с/);
  });

  it('сверка не прочиталась — день с меткой не трогается', async () => {
    MARKS_FAIL = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const marked = oldDay({ vedarSeats: true, slotsRemaining: undefined, capacityWarning: VEDAR_SEATS_SHORT_TEXT });
    const r = await markVedarSeatsOnRead([marked], 3, 'тест');
    log.mockRestore();
    expect(r.read).toBe('failed');
    expect(r.days[0]).toEqual(marked);
  });

  it('черновик: сверка не прочиталась — правка Кузьмича и MCP не записывается', async () => {
    MARKS_FAIL = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    DRAFT_ROW = {
      id: '11111111-2222-4333-8444-555555555555', params: { ...PROFILE, adults: 3, children: [] },
      days: [oldDay({ slotsRemaining: 2, capacityWarning: 'Свободно 2 из 15 мест, вас 3. Возможно, придётся выбрать другую дату.' })],
      revision: 1, expires_at: '2027-07-01T00:00:00.000Z', wishes: null, surface: 'mcp',
    };
    const read = await loadDraft('11111111-2222-4333-8444-555555555555');
    expect(read.kind === 'found' && read.seats).toBe('failed');
    const writes = UPDATES.length;
    const reply = await editTripPlanForKuzmich({ plan_id: '11111111-2222-4333-8444-555555555555', action: 'set_lodging', lodging: 'премиум' });
    log.mockRestore();
    expect(reply).toContain('Правку не записал');
    expect(UPDATES.length).toBe(writes);
  });

  it('черновик: сверка прочиталась — исход в ответе чтения', async () => {
    MARKS = [];
    DRAFT_ROW = {
      id: '11111111-2222-4333-8444-555555555555', params: { ...PROFILE, adults: 2, children: [] },
      days: [oldDay()], revision: 1, expires_at: '2027-07-01T00:00:00.000Z', wishes: null, surface: 'mcp',
    };
    const read = await loadDraft('11111111-2222-4333-8444-555555555555');
    expect(read.kind === 'found' && read.seats).toBe('checked');
    // Сверилось — правка записывается как прежде.
    const writes = UPDATES.length;
    const reply = await editTripPlanForKuzmich({ plan_id: '11111111-2222-4333-8444-555555555555', action: 'set_lodging', lodging: 'премиум' });
    expect(reply).not.toContain('Правку не записал');
    expect(UPDATES.length).toBe(writes + 1);
  });

  it('сохранённая поездка: сверка не прочиталась — «свободно с …» в заявке нет', async () => {
    MARKS_FAIL = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    SLOT_VEDAR = false;
    const { day } = await engineDay(2);
    const saved = TripDayPlanSchema.parse({ ...day, coords: [53, 158] });
    expect('availability' in saved).toBe(false);
    const r = await markVedarSeatsOnRead([saved], null, 'тест');
    log.mockRestore();
    expect(r.read).toBe('failed');
    const lead = planForLead([{ ...r.days[0], type: 'activity' } as unknown as DayPlan], { ...PROFILE }, undefined);
    expect(planLeadLines(lead).join('\n')).not.toMatch(/свободно с/);
    expect(lead.days[0].tour?.vedar_seats).toBeUndefined();
  });

  it('черновик плана (Кузьмич, MCP, страница по ссылке) читается уже с меткой', async () => {
    MARKS = ['49|2027-07-11', '49|2027-07-12'];
    DRAFT_ROW = {
      id: '11111111-2222-4333-8444-555555555555', params: { ...PROFILE, adults: 2, children: [1] },
      days: [oldDay(), oldDay({ day: 3, availableDate: '2027-07-12', slotsRemaining: 2, capacityWarning: 'Свободно 2 из 15 мест, вас 3. Возможно, придётся выбрать другую дату.' })],
      revision: 1, expires_at: '2027-07-01T00:00:00.000Z', wishes: null, surface: 'mcp',
    };
    const read = await loadDraft('11111111-2222-4333-8444-555555555555');
    if (read.kind !== 'found') throw new Error(read.kind);
    expect(read.draft.days[0]).toMatchObject({ vedarSeats: true });
    expect(read.draft.days[0].slotsRemaining).toBeUndefined();
    // Группа черновика — двое взрослых и ребёнок: по числу Ведара (2) не входит.
    expect(read.draft.days[1].capacityWarning).toBe(VEDAR_SEATS_SHORT_TEXT);
    const text = formatTripPlanForChat(read.draft.days, [], null, { refusal: '', plannedFor: '10 июля', arrivalIso: '2027-07-10' });
    expect(text).not.toMatch(/свободно мест|высокий спрос/);
    expect(text).toContain(VEDAR_SEATS_TAG);
  });

  it('сохранённая поездка (кабинет) отдаётся с меткой — заявка из неё не скажет «свободно с …»', async () => {
    MARKS = ['49|2027-07-11'];
    const saved = { ...oldDay(), slotsRemaining: undefined, capacityWarning: undefined, availability: undefined, coords: [53, 158] };
    TRIP_ROW = { id: '11111111-2222-4333-8444-555555555555', user_id: 'u-1', title: 'Поездка', arrival_date: '2027-07-10', departure_date: '2027-07-14', days: [saved] };
    const res = await getTrip(new Request('https://vedarai.ru/api/trips/x') as never, { params: Promise.resolve({ id: '11111111-2222-4333-8444-555555555555' }) });
    const body = await res.json() as { data: { days: Array<{ vedarSeats?: boolean }> } };
    expect(res.status).toBe(200);
    expect(body.data.days[0].vedarSeats).toBe(true);
  });
});
