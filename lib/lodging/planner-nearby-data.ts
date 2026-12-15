/**
 * «Где переночевать рядом»: чтение жилья Суточно.ру из базы и сборка
 * карточек по дням планера. Подбор и ворота — lib/lodging/planner-nearby.ts.
 *
 * Читаются только поля карточки: название, населённый пункт, координаты,
 * цена за ночь и дата фида, первое фото (ссылка на CDN Суточно), прямая
 * ссылка. Данных арендодателя в таблице нет (миграция 1558).
 * Северо-Курильск (Сахалинская область) исключён и в запросе, и в подборе.
 */

import { pool } from '@/lib/db-pool';
import { toAffiliateLink } from '@/lib/services/travelpayouts';
import {
  cleanSutochnoPhoto, cleanSutochnoUrl, dayMonth, lodgingGate, pickNearbyLodging, withErid,
  type LodgingPoint, type NearbyLodgingOption, type SutochnoLodgingRow,
} from '@/lib/lodging/planner-nearby';

export interface PlannerDayPlaces {
  day: number;
  places: LodgingPoint[];
}

export interface PlannerDayLodging {
  day: number;
  radiusKm: number;
  options: NearbyLodgingOption[];
}

export interface PlannerLodgingResult {
  enabled: boolean;
  erid: string | null;
  days: PlannerDayLodging[];
}

interface DbRow {
  id: string;
  title: string | null;
  town: string | null;
  feed_city: string | null;
  lat: number;
  lng: number;
  price_per_night: string | number | null;
  price_as_of: string | Date | null;
  photos: unknown;
  url: string;
}

function isoDate(v: string | Date | null): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function firstPhoto(photos: unknown): string | null {
  const arr = typeof photos === 'string' ? safeJson(photos) : photos;
  if (!Array.isArray(arr)) return null;
  const p = arr.find((x) => typeof x === 'string' && x.length > 0);
  return typeof p === 'string' ? p : null;
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

export async function loadActiveSutochnoLodging(): Promise<SutochnoLodgingRow[]> {
  const { rows } = await pool.query<DbRow>(
    `SELECT id::text AS id, title, town, feed_city, lat, lng, price_per_night,
            to_char(price_as_of, 'YYYY-MM-DD') AS price_as_of, photos, url
       FROM sutochno_lodging
      WHERE is_active
        AND price_per_night IS NOT NULL AND price_per_night > 0
        AND COALESCE(town, '') <> 'Северо-Курильск'
        AND COALESCE(feed_city, '') <> 'Северо-Курильск'`,
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    town: r.town,
    feedCity: r.feed_city,
    lat: Number(r.lat),
    lng: Number(r.lng),
    pricePerNight: r.price_per_night == null ? null : Number(r.price_per_night),
    priceAsOf: isoDate(r.price_as_of),
    photo: firstPhoto(r.photos),
    url: r.url,
  }));
}

export async function plannerLodgingForDays(days: readonly PlannerDayPlaces[]): Promise<PlannerLodgingResult> {
  const gate = lodgingGate();
  if (!gate.show || !gate.erid) return { enabled: false, erid: null, days: [] };
  const erid = gate.erid;

  const rows = await loadActiveSutochnoLodging();
  const picks = days.map((d) => ({ day: d.day, pick: pickNearbyLodging(d.places, rows) }));

  // Партнёрская ссылка — один раз на объект, а не на каждый день.
  const links = new Map<string, string>();
  const unique = new Map<string, string>();
  for (const { pick } of picks) for (const r of pick.rows) {
    const clean = cleanSutochnoUrl(r.url);
    if (clean) unique.set(r.id, clean);
  }
  await Promise.all([...unique].map(async ([id, clean]) => {
    const { affiliate_url } = await toAffiliateLink(clean, 'planner_lodging');
    links.set(id, withErid(affiliate_url, erid));
  }));

  const out: PlannerDayLodging[] = [];
  for (const { day, pick } of picks) {
    const options: NearbyLodgingOption[] = [];
    for (const r of pick.rows) {
      const href = links.get(r.id);
      const priceDate = dayMonth(r.priceAsOf);
      if (!href || !priceDate || r.pricePerNight == null) continue;
      options.push({
        id: r.id,
        title: (r.title ?? '').trim() || 'Жильё на Суточно.ру',
        town: (r.town ?? '').trim(),
        pricePerNight: Math.round(r.pricePerNight),
        priceDate,
        photo: cleanSutochnoPhoto(r.photo),
        href,
        distanceKm: r.distanceKm,
      });
    }
    if (options.length > 0) out.push({ day, radiusKm: pick.radiusKm, options });
  }
  return { enabled: true, erid, days: out };
}
