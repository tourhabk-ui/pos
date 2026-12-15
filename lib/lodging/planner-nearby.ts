/**
 * «Где переночевать рядом» — жильё Суточно.ру у мест дня планера.
 *
 * Чистая логика без базы: подбор по радиусу вокруг координат мест дня и
 * ворота показа (флаг + erid). Данные — lib/lodging/planner-nearby-data.ts,
 * экран — app/planner/DayLodgingNearby.tsx.
 *
 * Почему радиус, а не зона: миграция 1031 отвергла правило «ближайший центр
 * зоны» — центры восточной и северной зон лежат в ~40 км друг от друга, и
 * такая зона отправила бы туриста ночевать далеко от его дня. Здесь жильё
 * меряется расстоянием до мест самого дня.
 *
 * Маркировка: erid выдаёт ОРД, своего у нас пока нет. Блок показывается
 * только когда задан SUTOCHNO_ERID и включён PLANNER_LODGING_ENABLED.
 * Выдуманного erid нет и быть не должно.
 */

export interface LodgingPoint {
  lat: number;
  lng: number;
}

/** Строка sutochno_lodging, нужная подбору и карточке. Без данных арендодателя. */
export interface SutochnoLodgingRow {
  id: string;
  title: string | null;
  town: string | null;
  feedCity: string | null;
  lat: number;
  lng: number;
  pricePerNight: number | null;
  priceAsOf: string | null; // YYYY-MM-DD
  photo: string | null;
  url: string;
}

export interface NearbyLodgingOption {
  id: string;
  title: string;
  town: string;
  pricePerNight: number;
  /** ДД.ММ — дата фида, из которого цена. */
  priceDate: string;
  photo: string | null;
  href: string;
  distanceKm: number;
}

/** Шаги радиуса: сначала ближнее жильё, дальше — только если ближе мало. */
export const LODGING_RADII_KM = [15, 30, 50] as const;
export const LODGING_MIN_OPTIONS = 3;
export const LODGING_MAX_OPTIONS = 5;

export const SEVERO_KURILSK = 'Северо-Курильск';

export function distanceKm(a: LodgingPoint, b: LodgingPoint): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function validPoint(p: LodgingPoint): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    && !(p.lat === 0 && p.lng === 0);
}

export function isSeveroKurilsk(row: Pick<SutochnoLodgingRow, 'town' | 'feedCity'>): boolean {
  const t = (row.town ?? '').trim().toLowerCase();
  const c = (row.feedCity ?? '').trim().toLowerCase();
  return t === SEVERO_KURILSK.toLowerCase() || c === SEVERO_KURILSK.toLowerCase();
}

/** Только прямая ссылка на sutochno.ru без чужих параметров. */
export function cleanSutochnoUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !(u.hostname === 'sutochno.ru' || u.hostname.endsWith('.sutochno.ru'))) return null;
    return `https://${u.hostname}${u.pathname}`;
  } catch {
    return null;
  }
}

/** Фото — только с CDN Суточно (хотлинк, к себе не копируется). */
export function cleanSutochnoPhoto(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    if (!(u.hostname === 'sutochno.ru' || u.hostname.endsWith('.sutochno.ru'))) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** YYYY-MM-DD → ДД.ММ */
export function dayMonth(iso: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}` : null;
}

export interface NearbyPick {
  radiusKm: number;
  rows: Array<SutochnoLodgingRow & { distanceKm: number }>;
}

/**
 * 3–5 ближайших к местам дня. Радиус растёт по шагам, пока не наберётся 3
 * варианта или шаги не кончатся; если в пределах наибольшего радиуса нет
 * ни одного — пустой список (блок не показывается).
 */
export function pickNearbyLodging(
  places: readonly LodgingPoint[],
  rows: readonly SutochnoLodgingRow[],
  radii: readonly number[] = LODGING_RADII_KM,
): NearbyPick {
  const pts = places.filter(validPoint);
  const maxR = radii[radii.length - 1] ?? 0;
  if (pts.length === 0) return { radiusKm: maxR, rows: [] };

  const seen = new Set<string>();
  const candidates: Array<SutochnoLodgingRow & { distanceKm: number }> = [];
  for (const r of rows) {
    if (isSeveroKurilsk(r)) continue;
    if (!validPoint({ lat: r.lat, lng: r.lng })) continue;
    if (r.pricePerNight == null || !(r.pricePerNight > 0)) continue;
    if (!cleanSutochnoUrl(r.url)) continue;
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const d = Math.min(...pts.map((p) => distanceKm(p, { lat: r.lat, lng: r.lng })));
    if (d <= maxR) candidates.push({ ...r, distanceKm: Math.round(d * 10) / 10 });
  }
  candidates.sort((a, b) => a.distanceKm - b.distanceKm || (a.pricePerNight! - b.pricePerNight!));

  let radius = maxR;
  for (const r of radii) {
    if (candidates.filter((c) => c.distanceKm <= r).length >= LODGING_MIN_OPTIONS) { radius = r; break; }
  }
  return { radiusKm: radius, rows: candidates.filter((c) => c.distanceKm <= radius).slice(0, LODGING_MAX_OPTIONS) };
}

// ── Ворота показа ────────────────────────────────────────────────────────

export interface LodgingGate {
  show: boolean;
  erid: string | null;
}

/**
 * Показ только при PLANNER_LODGING_ENABLED=true (или 1) И непустом
 * SUTOCHNO_ERID. erid — токен из букв и цифр; иное значение считается
 * незаданным, чтобы в подпись не попал мусор.
 */
export function lodgingGate(env: Record<string, string | undefined> = process.env): LodgingGate {
  const flag = (env.PLANNER_LODGING_ENABLED ?? '').trim().toLowerCase();
  const on = flag === 'true' || flag === '1';
  const erid = (env.SUTOCHNO_ERID ?? '').trim();
  const eridOk = /^[\p{L}\p{N}_-]{4,40}$/u.test(erid);
  return { show: on && eridOk, erid: eridOk ? erid : null };
}

/** Партнёрская ссылка Travelpayouts + erid. Без каких-либо данных туриста. */
export function withErid(affiliateUrl: string, erid: string): string {
  try {
    const u = new URL(affiliateUrl);
    u.searchParams.set('erid', erid);
    return u.toString();
  } catch {
    return affiliateUrl;
  }
}
