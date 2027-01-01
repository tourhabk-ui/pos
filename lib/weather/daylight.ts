/**
 * lib/weather/daylight.ts — светлое время на Камчатке (#5036). Чистая математика:
 * ни сети, ни пакета, поэтому работает в поле без связи.
 *
 * Восход и закат — формулы NOAA (верхний край солнца у горизонта с рефракцией,
 * −0,833°), минуты от полуночи по Камчатке. Горизонт ровный: за хребтом солнце
 * уходит раньше, и расчёт этого не знает.
 *
 * Сверка: Open-Meteo в шести точках края и astral для весны, лета и осени,
 * расхождение не больше 2 минут (tests/unit/daylight.test.tsx).
 */
import { DAY_MS, KAMCHATKA_UTC_OFFSET_HOURS, kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { baseSpeedKmh } from '@/lib/on-route/eta';

const RAD = Math.PI / 180;
/** Запас до темноты: усталость и непредвиденная остановка на спуске. */
export const DUSK_RESERVE_MIN = 60;

export interface SunTimes {
  /** Минуты от полуночи по Камчатке. */
  sunrise: number;
  sunset: number;
}

/** Уравнение времени (мин) и склонение солнца (рад) на момент `ms`. */
function sunAt(ms: number): { eqTime: number; decl: number } {
  const t = (ms / DAY_MS + 2440587.5 - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) * RAD;
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * RAD;
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m) * (0.019993 - 0.000101 * t) + Math.sin(3 * m) * 0.000289;
  const omega = (125.04 - 1934.136 * t) * RAD;
  const lambda = l0 + (c - 0.00569 - 0.00478 * Math.sin(omega)) * RAD;
  const eps = (23.439291 - 0.0130042 * t + 0.00256 * Math.cos(omega)) * RAD;
  const y = Math.tan(eps / 2) ** 2;
  const eq = y * Math.sin(2 * l0) - 2 * e * Math.sin(m) + 4 * e * y * Math.sin(m) * Math.cos(2 * l0)
    - 0.5 * y * y * Math.sin(4 * l0) - 1.25 * e * e * Math.sin(2 * m);
  return { eqTime: (4 * eq) / RAD, decl: Math.asin(Math.sin(eps) * Math.sin(lambda)) };
}

/** Восход и закат в день `date` (YYYY-MM-DD); не посчитать — null, а не время по умолчанию. */
export function sunTimes(date: string, lat: number | null | undefined, lng: number | null | undefined): SunTimes | null {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(midnight)) return null;
  const start = midnight - KAMCHATKA_UTC_OFFSET_HOURS * 3_600_000;
  const solve = (side: 1 | -1): number | null => {
    let minute = 720;
    // Склонение меняется за день: берём его на сам момент восхода или заката.
    for (let i = 0; i < 3; i++) {
      const { eqTime, decl } = sunAt(start + minute * 60_000);
      const cosH = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(decl)) / (Math.cos(lat * RAD) * Math.cos(decl));
      if (!(Math.abs(cosH) <= 1)) return null;
      minute = 720 - 4 * lng - eqTime + KAMCHATKA_UTC_OFFSET_HOURS * 60 + side * 4 * (Math.acos(cosH) / RAD);
    }
    return minute;
  };
  const sunrise = solve(-1);
  const sunset = solve(1);
  return sunrise === null || sunset === null ? null : { sunrise, sunset };
}

/** «9:38». Вниз до минуты: закат не называется позже, чем он есть. */
export function clock(minute: number): string {
  const m = Math.floor(minute);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** «2 ч 10 мин», «45 мин». */
export function spanWords(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return h === 0 ? `${rest} мин` : rest === 0 ? `${h} ч` : `${h} ч ${rest} мин`;
}

/** «Светло с 9:38 до 17:17» — строка дня плана; даты или точки нет — null. */
export function daylightLine(date: string | null | undefined, lat: number | null | undefined, lng: number | null | undefined): string | null {
  const sun = date ? sunTimes(date.slice(0, 10), lat, lng) : null;
  return sun ? `Светло с ${clock(sun.sunrise)} до ${clock(sun.sunset)}` : null;
}

export interface RoundTripInput {
  durationHours: number | null | undefined;
  distanceKm: number | null | undefined;
  distanceNote?: string | null;
  elevationGainM: number | null | undefined;
  activityType: string | null | undefined;
}

const ON_FOOT = new Set(['trekking', 'winter_hiking']);

/**
 * Часы пешего выхода туда и обратно — или null.
 *
 * Записанная длительность сама не говорит, туда она или туда и обратно: на
 * 01.01.2027 у «К озеру Зелёному» записан 1 час при 8 км в одну сторону.
 * «Начните до…» по такому числу приводит человека вниз в темноте. Поэтому
 * число годится, только когда паспорт назвал, в одну сторону длина или в обе,
 * и записанных часов не меньше, чем на весь путь даёт модель хода
 * (lib/on-route/eta) самым медленным шагом: сложность в записи бывает другим
 * словом или спорит с длиной. Иначе времени старта нет вовсе.
 */
export function roundTripHours(r: RoundTripInput): number | null {
  const hours = Number(r.durationHours);
  const km = Number(r.distanceKm);
  if (!(hours > 0) || hours >= 24 || !(km > 0)) return null;
  if (!r.activityType || !ON_FOOT.has(r.activityType)) return null;
  const note = (r.distanceNote ?? '').toLowerCase();
  if (note.includes('машин')) return null;
  const full = note.includes('в одну сторону') ? km * 2 : note.includes('в обе стороны') ? km : null;
  if (full === null) return null;
  const gain = Number(r.elevationGainM) > 0 ? Number(r.elevationGainM) : 0;
  const model = full / baseSpeedKmh('foot', 'hard') + gain / 600 + gain / 1500;
  return hours >= model ? hours : null;
}

export interface RouteDaylight {
  day: 'today' | 'tomorrow';
  sun: SunTimes;
  /** Крайний старт: закат − длительность − запас; null — длительности туда и обратно нет. */
  startBy: number | null;
  hours: number | null;
  /** Света не хватает на путь с запасом: старт до рассвета. */
  short: boolean;
}

/** Светлое время для карточки: сегодня, а когда начинать сегодня уже поздно — завтра. */
export function routeDaylight(nowMs: number, lat: number | null | undefined, lng: number | null | undefined, hours: number | null): RouteDaylight | null {
  const today = kamchatkaDate(new Date(nowMs));
  const minuteNow = kamchatkaMinute(nowMs);
  const build = (day: 'today' | 'tomorrow', date: string): RouteDaylight | null => {
    const sun = sunTimes(date, lat, lng);
    if (!sun) return null;
    const startBy = hours === null ? null : sun.sunset - hours * 60 - DUSK_RESERVE_MIN;
    return { day, sun, startBy, hours, short: startBy !== null && startBy < sun.sunrise };
  };
  const first = build('today', today);
  if (!first) return null;
  const last = first.startBy === null || first.short ? first.sun.sunset : first.startBy;
  return minuteNow <= last ? first : build('tomorrow', kamchatkaDate(new Date(nowMs + DAY_MS)));
}

/** Минута суток по Камчатке. */
export function kamchatkaMinute(nowMs: number): number {
  const shifted = nowMs + KAMCHATKA_UTC_OFFSET_HOURS * 3_600_000;
  return (((shifted % DAY_MS) + DAY_MS) % DAY_MS) / 60_000;
}

export interface FieldDaylight {
  text: string;
  /** Оценка хода до точки кончается после заката; null — оценки нет или успеваете. */
  late: string | null;
}

/** Строка экрана «На маршруте»: сколько до заката и успеваете ли до точки. */
export function fieldDaylight(nowMs: number, lat: number | null | undefined, lng: number | null | undefined, etaHours: number | null): FieldDaylight | null {
  const sun = sunTimes(kamchatkaDate(new Date(nowMs)), lat, lng);
  if (!sun) return null;
  const now = kamchatkaMinute(nowMs);
  if (now >= sun.sunset) return { text: `Солнце село в ${clock(sun.sunset)}`, late: null };
  const left = sun.sunset - now;
  return {
    text: now < sun.sunrise
      ? `Рассвет в ${clock(sun.sunrise)}, закат в ${clock(sun.sunset)}`
      : `До заката ${spanWords(left)} (${clock(sun.sunset)})`,
    late: etaHours !== null && etaHours * 60 > left ? 'По этой оценке до точки дойдёте уже после заката.' : null,
  };
}
