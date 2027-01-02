/**
 * Погода у вершины — отдельным запросом, рядом с прогнозом точки (#5114).
 *
 * Open-Meteo считает температуру для высоты из своей 90-метровой модели
 * рельефа ПО КООРДИНАТЕ. Точка горы в каталоге не всегда стоит на вершине, а
 * острый конус модель сглаживает: прогноз «для вулкана» оказывается прогнозом
 * его склона. Параметр `elevation` пересчитывает температуру на названную
 * высоту — ту, что записана у места.
 *
 * Запрос отдельный намеренно: не ответил он — прогноз точки цел, а о вершине
 * сказано «не получен» (§4.0), а не ничего.
 *
 * Чего пересчёт не делает, и это говорится человеку: ветер и порывы остаются
 * модельными для местности, на гребне и у вершины он обычно сильнее.
 *
 * Оценку «Идти / Осторожно / Не сегодня» эти строки не меняют: собственный
 * прогноз запретом не служит (lib/routes/collect-signals), опасная погода
 * доходит до неё предупреждением Росгидромета и МЧС.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { kamchatkaDate, ruShort } from '@/lib/analytics/kamchatka-day';

/** Ниже этой высоты вершина живёт той же погодой, что подножие: второго запроса нет. */
export const SUMMIT_MIN_M = 1000;
/** Прогноз точки уже дан почти для этой высоты — второй сказал бы то же. */
export const SUMMIT_SAME_M = 150;
const MOUNTAIN_TYPES: ReadonlySet<string> = new Set(['volcano', 'mountain']);

/** Часы, когда на горе люди: ночной порыв планы дня не меняет. */
const DAY_FROM = 6;
const DAY_TO = 21;

export interface SummitDay {
  date: string;
  tempMin: number | null;
  tempMax: number | null;
  /** Самый сильный дневной порыв, км/ч. */
  gustKmh: number | null;
  /** Худшая дневная видимость, м. */
  visibilityM: number | null;
  /** Высота нулевой изотермы днём над уровнем моря, м: самая низкая и самая высокая. */
  freezingMinM: number | null;
  freezingMaxM: number | null;
}

export type SummitForecast = { ok: true; days: SummitDay[]; fetchedAt: string } | { ok: false };

const TTL_MS = 3 * 60 * 60 * 1000;
const FAIL_TTL_MS = 5 * 60 * 1000;
/** Ключ — гора каталога, их сотни; потолок держит память, если каталог вырастет. */
const CACHE_MAX = 500;
const cache = new Map<string, { result: SummitForecast; until: number }>();

/**
 * Высота вершины, для которой нужен отдельный прогноз; null — не нужен:
 * место не гора, высота не записана или прогноз точки уже почти на ней.
 */
export function summitHeight(
  place: { altitudeM?: number | null; locationType?: string | null },
  pointElevationM: number | null | undefined,
): number | null {
  const h = place.altitudeM ?? null;
  if (h === null || h < SUMMIT_MIN_M || !MOUNTAIN_TYPES.has(place.locationType ?? '')) return null;
  if (pointElevationM != null && Math.abs(h - pointElevationM) < SUMMIT_SAME_M) return null;
  return h;
}

const nums = (v: unknown[]): number[] => v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
const low = (v: unknown[]): number | null => { const n = nums(v); return n.length ? Math.min(...n) : null; };
const high = (v: unknown[]): number | null => { const n = nums(v); return n.length ? Math.max(...n) : null; };

/** Почасовой ответ — к дневным крайним значениям. Пропуск остаётся null. */
export function parseSummitDays(hourly: Record<string, unknown> | undefined): SummitDay[] {
  if (!hourly || !Array.isArray(hourly.time)) return [];
  const byDay = new Map<string, number[]>();
  hourly.time.forEach((t, i) => {
    if (typeof t !== 'string') return;
    const hour = Number(t.slice(11, 13));
    if (!(hour >= DAY_FROM && hour <= DAY_TO)) return;
    byDay.set(t.slice(0, 10), [...(byDay.get(t.slice(0, 10)) ?? []), i]);
  });
  const at = (field: string, idx: number[]): unknown[] => {
    const row = hourly[field];
    return Array.isArray(row) ? idx.map((i) => row[i]) : [];
  };
  return [...byDay].map(([date, idx]) => ({
    date,
    tempMin: low(at('temperature_2m', idx)),
    tempMax: high(at('temperature_2m', idx)),
    gustKmh: high(at('wind_gusts_10m', idx)),
    visibilityM: low(at('visibility', idx)),
    freezingMinM: low(at('freezing_level_height', idx)),
    freezingMaxM: high(at('freezing_level_height', idx)),
  }));
}

export async function fetchSummitForecast(lat: number, lng: number, heightM: number, days: number): Promise<SummitForecast> {
  // День в ключе: вчерашний ответ после полуночи короче на день, а на один день — пуст.
  const key = `${kamchatkaDate(new Date())},${lat.toFixed(2)},${lng.toFixed(2)},${heightM},${days}`;
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.result;
  let result: SummitForecast;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&elevation=${heightM}`
      + '&hourly=temperature_2m,wind_gusts_10m,visibility,freezing_level_height'
      + `&forecast_days=${days}&timezone=Asia/Kamchatka`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const parsed = parseSummitDays((await res.json() as { hourly?: Record<string, unknown> }).hourly);
    if (parsed.length === 0) throw new Error('Open-Meteo: ответ без почасового ряда');
    result = { ok: true, days: parsed, fetchedAt: new Date().toISOString() };
  } catch (err) {
    logSwallowedFailure('weather', 'прогноз у вершины', err);
    result = { ok: false };
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { result, until: Date.now() + (result.ok ? TTL_MS : FAIL_TTL_MS) });
  return result;
}

/**
 * Сила ветра по шкале Бофорта словами, начиная с 7 баллов (13,9 м/с): с них
 * ветер мешает идти. Границы — стандартные, свои пороги не заводим.
 */
export function beaufortWords(kmh: number | null): string | null {
  if (kmh === null) return null;
  const ms = kmh / 3.6;
  if (ms < 13.9) return null;
  if (ms < 17.2) return 'ветер такой силы — 7 баллов по шкале Бофорта, идти против него трудно';
  if (ms < 20.8) return 'ветер такой силы — 8 баллов по шкале Бофорта, идти против него очень трудно';
  return 'ветер такой силы — 9 баллов по шкале Бофорта и больше, это шторм';
}

const signed = (v: number) => (Math.round(v) > 0 ? `+${Math.round(v)}` : String(Math.round(v)));
const tens = (v: number) => Math.max(0, Math.round(v / 50) * 50);

function freezingWords(d: SummitDay, heightM: number): string | null {
  if (d.freezingMinM === null || d.freezingMaxM === null) return null;
  const [a, b] = [tens(d.freezingMinM), tens(d.freezingMaxM)];
  const level = b === 0 ? 'мороз от уровня моря' : a === b ? `0°C на высоте ~${a} м` : `0°C на высоте ~${a}–${b} м`;
  return d.freezingMaxM < heightM && b !== 0 ? `${level}, выше мороз` : level;
}

function dayLine(d: SummitDay, heightM: number): string {
  const temp = d.tempMin === null || d.tempMax === null ? 'температура — нет данных' : `днём ${signed(d.tempMin)}…${signed(d.tempMax)}°C`;
  const force = beaufortWords(d.gustKmh);
  const gust = d.gustKmh === null
    ? 'порывы — нет данных'
    : `порывы до ${Math.round(d.gustKmh / 3.6)} м/с${force ? ` (${force})` : ''}`;
  // Туман — это видимость меньше километра; выше о ней говорить нечего.
  const fog = d.visibilityM !== null && d.visibilityM < 1000 ? `видимость падает до ${Math.round(d.visibilityM / 10) * 10} м — туман` : null;
  return `- ${ruShort(d.date)}: ${[temp, gust, freezingWords(d, heightM), fog].filter(Boolean).join(', ')}`;
}

/** Блок ответа о вершине. Прошедшие дни (прогноз из кэша после полуночи) не печатаются. */
export function summitLines(name: string, heightM: number, f: SummitForecast, now: Date = new Date()): string[] {
  const head = `У ВЕРШИНЫ («${name}», ${heightM} м)`;
  const days = f.ok ? f.days.filter((d) => d.date >= kamchatkaDate(now)) : [];
  if (days.length === 0) {
    return [`${head}: прогноз для этой высоты не получен — не выводи его из прогноза точки, скажи, что проверить не смог.`];
  }
  return [
    `${head}, по той же модели Open-Meteo:`,
    ...days.map((d) => dayLine(d, heightM)),
    'Температура пересчитана на высоту вершины, ветер — нет: на гребне и у вершины он обычно сильнее. '
      + 'Это прогноз, а не разрешение и не запрет: назови его вместе с предупреждениями.',
  ];
}
