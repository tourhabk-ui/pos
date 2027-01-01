/**
 * lib/trips/before-trip.ts — «Перед выездом» на странице плана (#5033).
 *
 * За три дня до начала поездки человек открывает план с вопросом «что сейчас
 * там, куда я еду». Здесь ответ собирается по дням из готовых правил, своих нет:
 *  - закрытия парков, штормовые и паводковые предупреждения, сводки МЧС о
 *    вулканах и дорогах — `refreshDatedSafety`, как у планера и у «Сейчас на
 *    ваши даты» в личном кабинете;
 *  - прогноз — `readDayForecast`;
 *  - авиакод KVERT — те же коды (оранжевый, красный) и тот же радиус
 *    (`CORRIDOR_VOLCANO_KM`), что у оценки маршрута (lib/routes/go-verdict).
 *
 * Чего не прочитали — названо словами, и день без строк тогда не читается как
 * «предупреждений нет» (§4.0). Советов отменить поездку нет: только факты.
 * План не меняется и не сохраняется.
 */
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import type { DayPlan } from '@/lib/planner/engine';
import { dateOfTripDay } from '@/lib/planner/flow-balance';
import { isOfficialAlertNote, OFFICIAL_ALERTS_UNREAD_NOTE } from '@/lib/planner/official-alerts';
import { PARK_STATUS_UNREAD_NOTE } from '@/lib/planner/park-status';
import { DEFAULT_SAFETY_DEPS, isParkNote, parkCheckable, refreshDatedSafety, type SafetyRefreshDeps } from '@/lib/planner/plan-safety-refresh';
import { distanceKm } from '@/lib/geo/kamchatka';
import { KVERT_POLL_STALE_MS } from '@/lib/kuzmich/volcano-tool';
import { CORRIDOR_VOLCANO_KM } from '@/lib/safety/corridor';
import { isOfferingNote, MCHS_UNREAD_NOTE } from '@/lib/safety/mchs-bulletin';
import { isVolcanoObservationStale, volcanoObservationDate } from '@/lib/services/safety/kvert-vona';
import { FORECAST_HORIZON_DAYS, readDayForecast } from './day-fresh';
import { BEFORE_TRIP_DAYS, type BeforeTrip, type BeforeTripDay, type TripDayForecast } from './trip-now-types';

export const VOLCANO_CODES_UNREAD_NOTE =
  'Авиационные коды вулканов сейчас не прочитаны — есть ли рядом с вашими днями вулкан с опасным кодом, мы не знаем.';

export interface BeforeTripPlanDay {
  day?: number;
  type?: string;
  zone?: string;
  title?: string;
  description?: string | null;
  dayWarnings?: readonly string[] | null;
  coords?: readonly number[];
  pointUnknown?: boolean;
  weatherPoint?: readonly number[];
  activityType?: string;
  activityMode?: string;
  routeId?: string;
  realTour?: { tourId?: string } | null;
}

export interface VolcanoCodeRow {
  name: string;
  lat: number | string;
  lng: number | string;
  acc: string;
  observed_at: Date | string | null;
  updated_at: Date | string | null;
}

/** Все коды сразу: по числу строк видно, прочитан ли реестр, а по `updated_at` — жив ли опрос KVERT. */
export const VOLCANO_CODES_SQL = `
  SELECT p.name, p.lat::float8 AS lat, p.lng::float8 AS lng, vs.aviation_color_code AS acc,
         vs.observed_at, vs.updated_at
    FROM volcano_status vs
    JOIN places p ON p.ark_id = vs.place_ark_id`;

const CODE_WORD: Record<string, string> = { orange: 'оранжевый', red: 'красный' };

export interface BeforeTripDeps {
  safety: SafetyRefreshDeps;
  forecast: (coords: readonly [number, number], date: string, today: string) => Promise<TripDayForecast | null>;
  now: () => Date;
}

export function defaultBeforeTripDeps(): BeforeTripDeps {
  return {
    safety: DEFAULT_SAFETY_DEPS,
    forecast: (coords, date, today) => readDayForecast(coords, date, today, 'trips/before'),
    now: () => new Date(),
  };
}

const pair = (c: readonly number[] | undefined): [number, number] | null =>
  Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number' && Number.isFinite(x)) ? [c[0], c[1]] : null;

/** Точка дня: место программы, иначе точка тура. Подставленный город точкой не считается. */
function pointOf(d: BeforeTripPlanDay): [number, number] | null {
  return pair(d.weatherPoint) ?? (d.pointUnknown ? null : pair(d.coords));
}

const iso = (v: Date | string | null): string | null => (v instanceof Date ? v.toISOString() : v);

/** Вулканы с опасным кодом; null — не прочитаны, реестр пуст (`polled` = 0) или опрос KVERT стоит. */
async function dangerousVolcanoes(
  query: SafetyRefreshDeps['parkQuery'], nowMs: number,
): Promise<Array<{ lat: number; lng: number; line: string }> | null> {
  try {
    const { rows } = await query<VolcanoCodeRow>(VOLCANO_CODES_SQL, []);
    const polled = Math.max(0, ...rows.map((r) => Date.parse(iso(r.updated_at) ?? '') || 0));
    if (nowMs - polled > KVERT_POLL_STALE_MS) return null;
    return rows.filter((r) => CODE_WORD[r.acc]).map((r) => {
      const observed = iso(r.observed_at);
      const old = isVolcanoObservationStale(observed, nowMs)
        ? `, наблюдение ${volcanoObservationDate(observed) ?? 'без даты'} — оно устарело` : '';
      return {
        lat: Number(r.lat), lng: Number(r.lng),
        line: `${r.name}: ${CODE_WORD[r.acc]} авиационный код (KVERT${old})`,
      };
    });
  } catch (err) {
    console.error('[trips/before] коды вулканов не прочитались, SQLSTATE', (err as { code?: string } | null)?.code ?? 'нет SQLSTATE');
    return null;
  }
}

/** Сколько дней до начала; null — дат нет или поездка вне окна блока. */
export function daysBeforeTrip(arrival: string | null, today: string): number | null {
  const left = arrival ? Math.round((Date.parse(`${arrival}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : NaN;
  return left >= 1 && left <= BEFORE_TRIP_DAYS ? left : null;
}

/** Собрать «Перед выездом»; null — ещё рано, поездка идёт или прошла, дат нет. */
export async function loadBeforeTrip(
  plan: {
    arrival_date: string | null;
    days: readonly BeforeTripPlanDay[];
    /** Прогнозы, которые страница уже прочитала по точке дня, — второй раз их не спрашиваем. */
    weather?: Readonly<Record<string, TripDayForecast>>;
  },
  deps: BeforeTripDeps = defaultBeforeTripDeps(),
): Promise<BeforeTrip | null> {
  const now = deps.now();
  const today = kamchatkaToday(now);
  const arrival = plan.arrival_date;
  if (!arrival || daysBeforeTrip(arrival, today) === null) return null;
  const dated = plan.days.flatMap((d) => {
    const date = typeof d.day === 'number' ? dateOfTripDay(arrival, d.day) : null;
    return date && typeof d.day === 'number' && typeof d.title === 'string' && typeof d.zone === 'string'
      ? [{ d, day: d.day, title: d.title, zone: d.zone, date }] : [];
  });
  if (dated.length === 0) return null;

  // Только строки, зависящие от даты: «нужен гид» и «что взять» уже стоят на дне.
  const copies = dated.map(({ d, day, title, zone }) => ({
    day, title, zone, type: d.type ?? 'activity', description: d.description ?? '',
    // По ним правила узнают парк дня и день на воде (паводок).
    ...(d.routeId ? { routeId: d.routeId } : {}),
    ...(d.activityType ? { activityType: d.activityType } : {}),
    ...(d.realTour?.tourId ? { realTour: { tourId: String(d.realTour.tourId) } } : {}),
    dayWarnings: (d.dayWarnings ?? []).filter((t) => isParkNote(t) || isOfficialAlertNote(t) || isOfferingNote(t)),
  }));
  const [safety, volcanoes, forecasts] = await Promise.all([
    refreshDatedSafety(copies as unknown as DayPlan[], arrival, copies.map((c) => c.day), true, deps.safety),
    dangerousVolcanoes(deps.safety.parkQuery, now.getTime()),
    Promise.all(dated.map(async ({ d, day, date }): Promise<Pick<BeforeTripDay, 'weather' | 'weather_state'>> => {
      const point = pointOf(d);
      if (!point) return { weather: null, weather_state: 'no_point' };
      if (Date.parse(date) - Date.parse(today) >= FORECAST_HORIZON_DAYS * 86_400_000) return { weather: null, weather_state: 'later' };
      const weather = (d.weatherPoint ? undefined : plan.weather?.[String(day)]) ?? await deps.forecast(point, date, today);
      return { weather, weather_state: weather ? 'ok' : 'unavailable' };
    })),
  ]);

  const days = dated.map(({ d, day, title, date }, i): BeforeTripDay => {
    const point = pointOf(d);
    return {
      day, date, title, ...forecasts[i], warnings: copies[i].dayWarnings,
      park_unchecked: copies[i].type === 'activity' && d.activityMode !== 'open' && !parkCheckable(d),
      volcanoes: point === null ? [] : (volcanoes ?? [])
        .filter((v) => distanceKm({ lat: point[0], lng: point[1] }, v) <= CORRIDOR_VOLCANO_KM).map((v) => v.line),
    };
  });
  const unread = [PARK_STATUS_UNREAD_NOTE, OFFICIAL_ALERTS_UNREAD_NOTE, MCHS_UNREAD_NOTE];
  return {
    checked_at: now.toISOString(),
    starts: arrival,
    days,
    // «День 2: …» повторяет строки самих дней — сюда идёт только общее.
    notes: [
      ...safety.warnings.filter((w) => !/^(День|Дни) \d/.test(w)),
      ...(volcanoes === null ? [VOLCANO_CODES_UNREAD_NOTE] : []),
    ],
    all_read: volcanoes !== null && !safety.warnings.some((w) => unread.includes(w)),
  };
}
