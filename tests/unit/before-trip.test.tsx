/**
 * «Перед выездом» на странице плана (#5033): за три дня до начала — погода,
 * предупреждения и коды вулканов по дням. Вызовом сборщика и рендером блока.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import { loadBeforeTrip, VOLCANO_CODES_SQL, VOLCANO_CODES_UNREAD_NOTE, type BeforeTripDeps, type VolcanoCodeRow } from '@/lib/trips/before-trip';
import { OFFICIAL_ALERTS_UNREAD_NOTE, type PlanOfficialAlert } from '@/lib/planner/official-alerts';
import { PLAN_PARK_ALERTS_SQL, SEASONAL_CLOSURE_NOTE } from '@/lib/planner/park-status';
import { TripDayPlanSchema } from '@/lib/trips/trip-schema';
import { checkTripNow, type TripNowDeps } from '@/lib/trips/trip-now';
import { MCHS_UNREAD_NOTE } from '@/lib/safety/mchs-bulletin';
import { BeforeTripBlock } from '@/components/trips/BeforeTripBlock';
import type { BeforeTrip, TripDayForecast } from '@/lib/trips/trip-now-types';

// 1 января 2027, 15:00 по Камчатке.
const NOW = new Date('2027-01-01T03:00:00Z');
const STORM: PlanOfficialAlert = {
  id: 1, alert_type: 'weather', severity: 2, title: 'Сильный ветер до 30 м/с, метель', description: null,
  affected_zones: ['avachinsky'], expires_at: '2027-01-04T11:00:00.000Z', source_url: null, external_id: 'meteoalert/2027-01-03-wind',
};
const volcano = (over: Partial<VolcanoCodeRow> = {}): VolcanoCodeRow => ({
  name: 'Вулкан Авачинский', lat: 53.255, lng: 158.83, acc: 'orange',
  observed_at: new Date('2026-12-31T20:00:00Z'), updated_at: new Date('2027-01-01T00:00:00Z'), ...over,
});
const FORECAST: TripDayForecast = { date: '', tempMin: -12, tempMax: -6, windKmh: 55, precipMm: 3, description: 'Метель', bad: true };

let official: PlanOfficialAlert[] | 'fail';
let codes: VolcanoCodeRow[] | 'fail';
let closedRefs: Array<['route' | 'tour', string]>;
let mchsOk: boolean;
let forecast: TripDayForecast | null;
const asked: Array<readonly [number, number]> = [];

const deps = (): BeforeTripDeps => ({
  safety: {
    loadWarnings: async () => (mchsOk ? { ok: true, warnings: [] } : { ok: false, warnings: [] }) as Awaited<ReturnType<BeforeTripDeps['safety']['loadWarnings']>>,
    parkQuery: async <T,>(sql: string, params: unknown[]): Promise<{ rows: T[] }> => {
      if (sql === PLAN_PARK_ALERTS_SQL) {
        const [routes, tours] = params as [string[], string[]];
        return { rows: closedRefs.filter(([k, id]) => (k === 'route' ? routes : tours).includes(id)).map(([ref_kind, ref_id]) => ({
          ref_kind, ref_id, alert_id: 'p1', alert_type: 'park_closure', title: 'Парк «Налычево» закрыт', description: null,
          affected_parks: ['Налычево'], published_iso: '2026-12-31T00:00:00.000Z', expires_iso: '2027-01-20T00:00:00.000Z',
        })) as unknown as T[] };
      }
      const pick = sql === VOLCANO_CODES_SQL ? codes : sql.includes("alert_type = 'flood'") ? official : [];
      if (pick === 'fail') throw Object.assign(new Error('down'), { code: '57P01' });
      return { rows: pick as unknown as T[] };
    },
  },
  forecast: async (coords, date) => { asked.push(coords); return forecast && { ...forecast, date }; },
  now: () => NOW,
});

const DAYS = [
  { day: 1, type: 'activity', zone: 'avachinsky', title: 'Авачинский перевал', coords: [53.26, 158.75], dayWarnings: ['Возьмите палки.'] },
  { day: 2, type: 'activity', zone: 'northern', title: 'Эссо', coords: [55.93, 158.7] },
  { day: 3, type: 'activity', zone: 'eastern', title: 'Тур без точки', coords: [53.26, 158.75], pointUnknown: true },
];
const load = (arrival: string | null = '2027-01-03', days: typeof DAYS = DAYS) => loadBeforeTrip({ arrival_date: arrival, days }, deps());

beforeEach(() => {
  closedRefs = []; official = [STORM]; codes = [volcano()]; mchsOk = true; forecast = FORECAST; asked.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('loadBeforeTrip', () => {
  it('окно — от одного до трёх дней до начала по Камчатке', async () => {
    const shown = async (d: string | null) => (await load(d)) !== null;
    expect(await shown('2027-01-02')).toBe(true);
    expect(await shown('2027-01-04')).toBe(true);
    for (const d of ['2027-01-01', '2027-01-05', '2027-01-11', '2026-12-30', null]) expect(await shown(d), String(d)).toBe(false);
  });

  it('предупреждение и код вулкана — у своего дня, прочие строки дня не повторяются', async () => {
    const r = (await load())!;
    expect(r.days[0].warnings).toHaveLength(1);
    expect(r.days[0].warnings[0]).toContain('Сильный ветер');
    expect(r.days[0].volcanoes).toEqual(['Вулкан Авачинский: оранжевый авиационный код (KVERT)']);
    expect(r.days[1]).toMatchObject({ warnings: [], volcanoes: [], weather_state: 'ok' });
    expect(r.all_read).toBe(true);
    expect(r.notes).toEqual([]);
  });

  it('зелёный и жёлтый коды строки не дают, красный — даёт', async () => {
    for (const [acc, n] of [['green', 0], ['yellow', 0], ['red', 1]] as const) {
      codes = [volcano({ acc })];
      expect((await load())!.days[0].volcanoes, acc).toHaveLength(n);
    }
  });

  it('точки нет — город вместо неё не судится ни погодой, ни вулканом', async () => {
    const r = (await load())!;
    expect(r.days[2]).toMatchObject({ weather_state: 'no_point', weather: null, volcanoes: [] });
    expect(asked).toHaveLength(2);
  });

  it('прогноз страницы второй раз не спрашивается, день за горизонтом — «ещё нет», а не сбой', async () => {
    const known = { ...FORECAST, tempMax: 7, date: '2027-01-03' };
    const r = (await loadBeforeTrip({ arrival_date: '2027-01-03', days: [DAYS[0], { ...DAYS[1], day: 20 }], weather: { 1: known } }, deps()))!;
    expect(r.days.map((d) => d.weather_state)).toEqual(['ok', 'later']);
    expect(r.days[0].weather).toEqual(known);
    expect(asked).toEqual([]);
  });

  it('закрытие парка приходит и самостоятельному дню по маршруту, и дню с туром', async () => {
    closedRefs = [['route', 'r-1'], ['tour', '45']];
    const days = [{ ...DAYS[1], day: 1, routeId: 'r-1' }, { ...DAYS[1], day: 2, realTour: { tourId: '45' } }, { ...DAYS[1], day: 3 }];
    const r = (await loadBeforeTrip({ arrival_date: '2027-01-03', days }, deps()))!;
    expect(r.days.map((d) => d.warnings.some((w) => w.includes('Налычево')))).toEqual([true, true, false]);
    expect(r.days.map((d) => d.park_unchecked)).toEqual([false, false, true]);
  });

  it('маршрут дня не записан — прежняя строка о закрытии не снимается; записан и парк открыт — снимается', async () => {
    const saved = 'Закрытие парка по сводке от 30.12: «Налычево» закрыт до 20.01.';
    const at = async (over: object) => (await loadBeforeTrip({ arrival_date: '2027-01-03', days: [{ ...DAYS[1], day: 1, dayWarnings: [saved], ...over }] }, deps()))!.days[0].warnings;
    expect(await at({})).toEqual([saved]);
    expect(await at({ routeId: 'r-1' })).toEqual([]);
    const season = `По сводке от 30.11 ${SEASONAL_CLOSURE_NOTE}. Самостоятельный выход на тропы парка уточните у дирекции.`;
    expect(await at({ dayWarnings: [season] })).toEqual([season]);
    expect(await at({ dayWarnings: [season], realTour: { tourId: '45' } })).toEqual([]);
  });

  it('паводок на день сплава не теряется — и здесь, и в «Сейчас на ваши даты»', async () => {
    official = [{ ...STORM, alert_type: 'flood', severity: 1, title: 'Подъём воды на реке Быстрая', affected_zones: ['northern'] }];
    const day = { ...DAYS[1], day: 1, activityType: 'rafting' };
    expect((await loadBeforeTrip({ arrival_date: '2027-01-03', days: [day] }, deps()))!.days[0].warnings[0]).toContain('Подъём воды');
    expect((await loadBeforeTrip({ arrival_date: '2027-01-03', days: [{ ...day, activityType: 'hiking' }] }, deps()))!.days[0].warnings).toEqual([]);
    const now = await checkTripNow({ arrival_date: '2027-01-03', days: [{ ...day, coords: [55.93, 158.7] as [number, number] }] }, deps() as unknown as TripNowDeps);
    expect(now.state === 'checked' && now.days[0].added[0]).toContain('Подъём воды');
  });

  it('сохранённая поездка хранит маршрут дня; негодный номер не мешает сохранить', () => {
    const day = { day: 1, zone: 'northern', title: 'Эссо', activityType: 'hiking', priceFrom: 0, priceTo: 0, coords: [55.9, 158.7], defaultTransport: 'walking' };
    const id = '11111111-1111-4111-8111-111111111111';
    expect(TripDayPlanSchema.parse({ ...day, routeId: id }).routeId).toBe(id);
    expect(TripDayPlanSchema.parse({ ...day, routeId: 'x' }).routeId).toBeUndefined();
  });

  it('не прочитали — сказано словами, «всё прочитано» не говорится', async () => {
    official = 'fail';
    let r = (await load())!;
    expect(r.notes).toContain(OFFICIAL_ALERTS_UNREAD_NOTE);
    expect(r.all_read).toBe(false);
    official = []; mchsOk = false;
    r = (await load())!;
    expect(r.notes).toContain(MCHS_UNREAD_NOTE);
    expect(r.all_read).toBe(false);
  });

  it('коды: отказ, пустой реестр и остановившийся опрос — «не прочитаны»', async () => {
    for (const c of ['fail', [], [volcano({ updated_at: new Date('2026-12-30T00:00:00Z') })]] as const) {
      codes = c as typeof codes;
      const r = (await load())!;
      expect(r.notes).toContain(VOLCANO_CODES_UNREAD_NOTE);
      expect(r.all_read).toBe(false);
      expect(r.days[0].volcanoes).toEqual([]);
    }
  });
});

describe('BeforeTripBlock', () => {
  const show = (r: BeforeTrip, at = NOW) => {
    vi.useFakeTimers({ now: at });
    return render(<BeforeTripBlock data={r} />).container;
  };

  it('показывает погоду, предупреждения, коды и время проверки', async () => {
    const text = show((await load())!).textContent!;
    expect(text).toContain('Проверено 01.01, 15:00');
    expect(text).toContain('ветер 55 км/ч');
    expect(text).toContain('оранжевый авиационный код');
    expect(text).toContain('Точка дня не записана');
    expect(text.match(/Предупреждений на этот день нет/g)).toHaveLength(1);
  });

  it('источники не прочитаны — «предупреждений нет» не говорится', async () => {
    codes = 'fail'; official = [];
    expect(show((await load())!).textContent).not.toContain('Предупреждений на этот день нет');
  });

  it('парк не проверен — сказано при любых других строках дня, а у дня без программы — нет', async () => {
    codes = 'fail';
    const days = [DAYS[0], DAYS[2], { ...DAYS[1], day: 4, activityMode: 'open' }, { ...DAYS[1], day: 5, type: 'rest' }, { ...DAYS[1], day: 6, routeId: 'r-1' }];
    const c = show((await loadBeforeTrip({ arrival_date: '2027-01-03', days }, deps()))!);
    const said = [...c.querySelectorAll('[data-before-day]')].filter((e) => e.textContent!.includes('природный парк, для этого дня не проверено'));
    expect(said.map((e) => e.getAttribute('data-before-day'))).toEqual(['1', '3']);
  });

  it('прогноза нет — так и сказано', async () => {
    forecast = null;
    expect(show((await load())!).textContent).toContain('Прогноз погоды получить не удалось');
  });

  it('одно предупреждение на два дня стоит один раз, с номерами дней', async () => {
    codes = [];
    const two = [DAYS[0], { ...DAYS[0], day: 2, title: 'Паратунка' }];
    const text = show((await load('2027-01-03', two))!).textContent!;
    expect(text.match(/Сильный ветер/g)).toHaveLength(1);
    expect(text).toContain('Дни 1, 2.');
  });

  it('длинный план: видны три дня и день с предупреждением, остальные свёрнуты', async () => {
    official = []; forecast = { ...FORECAST, bad: false };
    const long = [1, 2, 3, 4, 5].map((day) => ({ ...DAYS[1], day })).concat({ ...DAYS[0], day: 6 });
    const c = show((await load('2027-01-03', long))!);
    expect([...c.querySelectorAll('section > ul [data-before-day]')].map((e) => e.getAttribute('data-before-day'))).toEqual(['1', '2', '3', '6']);
    expect(screen.getByText('Остальные дни: 2')).toBeTruthy();
  });

  it('в сохранённой копии с первого дня поездки блока нет', async () => {
    expect(show((await load())!, new Date('2027-01-02T13:00:00Z')).textContent).toBe('');
  });
});
