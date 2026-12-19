/**
 * «Где остановиться рядом» — жильё Суточно.ру на страницах мест /places/[slug].
 *
 * Чистая логика без базы: подбор ближайших вариантов по координатам места,
 * ворота показа (PLACE_LODGING_ENABLED + SUTOCHNO_ERID) и форматирование.
 * Загрузка из БД — lib/lodging/place-nearby-data.ts,
 * SSR-блок — components/places/PlaceSutochnoLodging.tsx.
 *
 * Правило радиуса: сначала ищем в пределах 15 км; если вариантов меньше 3,
 * расширяем до 30 км. Дальше 30 км не показываем (отдалённые точки вроде
 * Долины гейзеров остаются без блока). Максимум 4 ближайших варианта.
 *
 * Маркировка рекламы: метка «Реклама» и строка
 * «Реклама. АО "СУТОЧНО". ИНН 7300037501. erid: <SUTOCHNO_ERID>».
 * Без валидного SUTOCHNO_ERID блок не показывается.
 */

import type { CoordSource } from '@/lib/places/coord-source';
import {
  cleanSutochnoPhoto,
  cleanSutochnoUrl,
  distanceKm,
  isSeveroKurilsk,
  type LodgingPoint,
  type SutochnoLodgingRow,
} from '@/lib/lodging/planner-nearby';

export const PLACE_LODGING_RADII_KM = [15, 30] as const;
export const PLACE_LODGING_MIN_OPTIONS = 3;
export const PLACE_LODGING_MAX_OPTIONS = 4;

export const SUTOCHNO_ADVERTISER_LINE = 'Реклама. АО "СУТОЧНО". ИНН 7300037501';

export interface PlaceSutochnoRow extends SutochnoLodgingRow {
  kind?: string | null;
}

export interface PlaceLodgingItem {
  id: string;
  title: string;
  kindLabel: string | null;
  town: string;
  nightPrice: number;
  /** ДД.ММ — дата фида, из которого взята цена. */
  priceDate: string;
  photo: string | null;
  href: string;
  distanceKm: number;
}

export interface PlaceLodgingBlockData {
  items: PlaceLodgingItem[];
  radiusKm: number;
  minPrice: number;
  /** «Реклама. АО "СУТОЧНО". ИНН 7300037501. erid: <erid>». */
  disclosure: string;
}

export interface PlaceLodgingTarget {
  lat: number;
  lng: number;
  coordSource?: CoordSource | null;
}

function validPoint(p: LodgingPoint): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0)
  );
}

function isCityCenterStub(lat: number, lng: number): boolean {
  return Math.round(lat * 1e4) === 530444 && Math.round(lng * 1e4) === 1586483;
}

/**
 * Отсекаем только заглушки (coord_source='placeholder') и невалидные точки.
 * 'unknown'/null (NULL в БД у большинства мест каталога) при валидных lat/lng допускаем,
 * как в planner-nearby.ts, где жильё подбирается по validPoint.
 */
export function hasTrustworthyPlaceCoords(target: PlaceLodgingTarget | null | undefined): boolean {
  if (!target) return false;
  if (target.coordSource === 'placeholder') return false;
  // Округлённый центр Петропавловска — заглушка без GPS (см. lib/places/audit.ts).
  if (isCityCenterStub(target.lat, target.lng)) return false;
  return validPoint({ lat: target.lat, lng: target.lng });
}

const KIND_LABELS: Record<string, string> = {
  flat: 'Квартира',
  apartment: 'Квартира',
  apartments: 'Апартаменты',
  house: 'Дом',
  cottage: 'Дом',
  room: 'Комната',
  hotel: 'Отель',
  hostel: 'Хостел',
  guest_house: 'Гостевой дом',
  guesthouse: 'Гостевой дом',
  'квартира': 'Квартира',
  'апартаменты': 'Апартаменты',
  'дом': 'Дом',
  'коттедж': 'Дом',
  'комната': 'Комната',
  'отель': 'Отель',
  'гостиница': 'Гостиница',
  'мини-гостиница': 'Мини-гостиница',
  'хостел': 'Хостел',
  'гостевой дом': 'Гостевой дом',
  'база отдыха': 'База отдыха',
};

export function lodgingKindLabel(kind: string | null | undefined): string | null {
  const key = (kind ?? '').trim().toLowerCase();
  if (!key) return null;
  return KIND_LABELS[key] ?? null;
}

export interface PlaceNearbyPick {
  radiusKm: number;
  rows: Array<PlaceSutochnoRow & { distanceKm: number }>;
}

/**
 * До 4 ближайших объектов Суточно.ру вокруг места.
 * Радиус растёт по шагам (15 → 30 км), пока не наберётся 3 варианта или
 * шаги не кончатся. Если в пределах maxR ничего нет — пустой список.
 */
export function pickPlaceNearbyLodging(
  target: PlaceLodgingTarget | null | undefined,
  rows: readonly PlaceSutochnoRow[],
  radii: readonly number[] = PLACE_LODGING_RADII_KM,
): PlaceNearbyPick {
  const maxR = radii[radii.length - 1] ?? 0;
  if (!hasTrustworthyPlaceCoords(target) || !target || maxR <= 0) {
    return { radiusKm: maxR, rows: [] };
  }

  const pt: LodgingPoint = { lat: target.lat, lng: target.lng };
  const seen = new Set<string>();
  const candidates: Array<PlaceSutochnoRow & { distanceKm: number }> = [];

  for (const r of rows) {
    if (isSeveroKurilsk(r)) continue;
    if (!validPoint({ lat: r.lat, lng: r.lng })) continue;
    if (r.nightPrice == null || !(r.nightPrice > 0)) continue;
    if (!cleanSutochnoUrl(r.url)) continue;
    if (seen.has(r.id)) continue;
    seen.add(r.id);

    const d = distanceKm(pt, { lat: r.lat, lng: r.lng });
    if (d <= maxR) {
      candidates.push({ ...r, distanceKm: Math.round(d * 10) / 10 });
    }
  }

  candidates.sort((a, b) => a.distanceKm - b.distanceKm || (a.nightPrice! - b.nightPrice!));

  let radius = maxR;
  for (const r of radii) {
    if (candidates.filter((c) => c.distanceKm <= r).length >= PLACE_LODGING_MIN_OPTIONS) {
      radius = r;
      break;
    }
  }

  return {
    radiusKm: radius,
    rows: candidates.filter((c) => c.distanceKm <= radius).slice(0, PLACE_LODGING_MAX_OPTIONS),
  };
}

export interface PlaceLodgingGate {
  show: boolean;
  erid: string | null;
}

/**
 * Показ на /places/[slug] по умолчанию включён при валидном SUTOCHNO_ERID;
 * выключается только явным PLACE_LODGING_ENABLED=false (или 0).
 */
export function placeLodgingGate(env: Record<string, string | undefined> = process.env): PlaceLodgingGate {
  const flag = (env.PLACE_LODGING_ENABLED ?? '').trim().toLowerCase();
  const on = flag !== 'false' && flag !== '0';
  const erid = (env.SUTOCHNO_ERID ?? '').trim();
  const eridOk = /^[\p{L}\p{N}_-]{4,40}$/u.test(erid);
  return { show: on && eridOk, erid: eridOk ? erid : null };
}

export function placeLodgingDisclosure(erid: string): string {
  return `${SUTOCHNO_ADVERTISER_LINE}. erid: ${erid}`;
}

export function formatRub(n: number): string {
  return `${Math.round(n).toLocaleString('ru-RU')} ₽`;
}

export function optionsCountLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} вариант`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} варианта`;
  return `${count} вариантов`;
}

export function formatDistanceKm(km: number): string {
  return `${km.toFixed(1).replace('.', ',')} км`;
}

export function placeLodgingMetaLine(item: Pick<PlaceLodgingItem, 'kindLabel' | 'town' | 'distanceKm'>): string {
  return [item.kindLabel, item.town || null, formatDistanceKm(item.distanceKm)]
    .filter(Boolean)
    .join(' · ');
}

export { cleanSutochnoPhoto, cleanSutochnoUrl };
