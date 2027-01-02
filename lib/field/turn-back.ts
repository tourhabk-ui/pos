/**
 * «Повернуть до …» — крайнее время разворота, чтобы вернуться к началу записи
 * засветло. Без сети: путь берётся из идущей записи трека, закат считает
 * lib/weather/daylight. Так отвечают на вопрос «успею ли обратно» часы
 * (Halflight, Sunsafe для Garmin); время до заката само на него не отвечает.
 *
 * Обратный путь не выдумывается: он занимает столько же, сколько путь сюда со
 * всеми остановками. Начало заметно выше — обратно в гору, и время берётся
 * вдвое (так советует Служба национальных парков США). Плюс час запаса.
 *
 * Не знаем — строки нет: высота не записана, часть пути ехали, запись со
 * вчерашнего дня, человек уже идёт к началу.
 */
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { metersBetween, type RecorderState, type TrackPoint } from '@/lib/field/track-recorder';
import { clock, DUSK_RESERVE_MIN, kamchatkaMinute, sunTimes } from '@/lib/weather/daylight';

export interface WayOut {
  startT: number;
  here: { lat: number; lng: number };
  /** По прямой от начала: самая дальняя точка и где человек сейчас. */
  farM: number;
  hereM: number;
  lengthM: number;
  /** На сколько метров начало выше; null — высота не записана. */
  startAboveM: number | null;
  /** Часть пути ехали: обратно пешком столько же не выйдет. */
  rode: boolean;
}

/** Быстрее пешком не ходят — значит, часть записи ехали. */
const FOOT_MAX_KMH = 6;
/** На отрезке короче скорость не судим: дрожь приёмника. */
const RIDE_MIN_M = 1000;
/** За это время пешком километра по прямой не пройти (те же 6 км/ч). */
const RIDE_WINDOW_MS = (RIDE_MIN_M / 1000 / FOOT_MAX_KMH) * 3_600_000;
/** Меньше — человек ещё у начала, и считать обратный путь не по чему. */
const MIN_ELAPSED_MIN = 20;
const MIN_FAR_M = 500;
/** Ближе этой доли от дальней точки — уже идёт обратно. */
const OUTBOUND_SHARE = 0.8;
/** Высота телефона дрожит на десятки метров: меньше — не «в гору». */
const UPHILL_M = 100;

const kmh = (m: number, ms: number): number => (ms > 0 ? m / 1000 / (ms / 3_600_000) : Infinity);

/** Середина трёх отсчётов: одиночный выброс высоты началом горы не становится. */
function altitudeOf(points: readonly TrackPoint[]): number | null {
  const a = points.flatMap((p) => (p.altitude !== null && Number.isFinite(p.altitude) ? [p.altitude] : [])).sort((x, y) => x - y);
  return a.length < 3 ? null : a[Math.floor(a.length / 2)];
}

/**
 * Что запись знает о пути от начала; меньше двух точек — ничего. `startedAt` —
 * когда нажали «Записать»: первая годная точка бывает позже, и время до неё
 * человек тоже шёл.
 */
export function wayOut({ points, lengthM }: Pick<RecorderState, 'points' | 'lengthM'>, startedAt: number): WayOut | null {
  if (points.length < 2) return null;
  const start = points[0];
  const last = points[points.length - 1];
  let farM = 0;
  let rode = false;
  let w = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    farM = Math.max(farM, metersBetween(start.lat, start.lng, p.lat, p.lng));
    // Частые точки судит окно времени, перерыв записи длиннее окна — сам отрезок.
    while (w < i - 1 && p.t - points[w].t > RIDE_WINDOW_MS) w++;
    const gone = metersBetween(points[w].lat, points[w].lng, p.lat, p.lng);
    if (gone >= RIDE_MIN_M && kmh(gone, p.t - points[w].t) > FOOT_MAX_KMH) rode = true;
  }
  const from = altitudeOf(points.slice(0, 5));
  const to = altitudeOf(points.slice(-5));
  return {
    startT: Math.min(startedAt, start.t),
    here: { lat: last.lat, lng: last.lng },
    farM,
    hereM: metersBetween(start.lat, start.lng, last.lat, last.lng),
    lengthM,
    startAboveM: from === null || to === null ? null : from - to,
    rode: rode || kmh(lengthM, last.t - start.t) > FOOT_MAX_KMH,
  };
}

export interface TurnBack {
  text: string;
  /** Крайнее время уже прошло — строка нужна и в свёрнутом листе. */
  past: boolean;
}

export function turnBack(way: WayOut | null, nowMs: number): TurnBack | null {
  if (!way || way.rode || way.startAboveM === null) return null;
  const today = kamchatkaDate(new Date(nowMs));
  if (kamchatkaDate(new Date(way.startT)) !== today) return null;
  const now = kamchatkaMinute(nowMs);
  const start = kamchatkaMinute(way.startT);
  if (now - start < MIN_ELAPSED_MIN || way.farM < MIN_FAR_M || way.hereM < way.farM * OUTBOUND_SHARE) return null;
  const sun = sunTimes(today, way.here.lat, way.here.lng);
  if (!sun || now >= sun.sunset) return null;

  const uphill = way.startAboveM > UPHILL_M;
  const k = uphill ? 2 : 1;
  // T + k·(T − начало) = закат − запас. Вниз до пяти минут: раньше — не позже.
  const turnBy = Math.floor((sun.sunset - DUSK_RESERVE_MIN + k * start) / (1 + k) / 5) * 5;
  if (now <= turnBy) {
    const how = uphill ? 'обратно в гору, считаем вдвое дольше' : 'обратно — столько же, сколько сюда';
    return { text: `Вернуться к началу засветло — повернуть до ${clock(turnBy)} (${how}, и час запаса)`, past: false };
  }
  const arrive = Math.ceil((now + k * (now - start)) / 5) * 5;
  const when = arrive >= 1440 ? 'после полуночи' : `к ${clock(arrive)}`;
  const sunset = clock(sun.sunset);
  return {
    text: `Если повернуть сейчас, к началу дойдёте ${when}${arrive > sun.sunset ? ` — уже после заката (${sunset})` : `, закат в ${sunset}`}`,
    past: true,
  };
}
