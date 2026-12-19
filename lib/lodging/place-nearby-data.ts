/**
 * Серверная загрузка блока «Где остановиться рядом» (Суточно.ру)
 * для страницы места /places/[slug].
 *
 * Читает активные объекты из sutochno_lodging (кэш в памяти на 5 минут),
 * отбирает 1–4 ближайших в пределах 15–30 км и строит партнёрские ссылки
 * Travelpayouts с erid. Сбой БД или API не ломает страницу места: блока нет.
 */

import { pool } from '@/lib/db-pool';
import { toAffiliateLink } from '@/lib/services/travelpayouts';
import {
  cleanSutochnoPhoto,
  cleanSutochnoUrl,
  dayMonth,
  withErid,
} from '@/lib/lodging/planner-nearby';
import {
  lodgingKindLabel,
  pickPlaceNearbyLodging,
  placeLodgingDisclosure,
  placeLodgingGate,
  type PlaceLodgingBlockData,
  type PlaceLodgingItem,
  type PlaceLodgingTarget,
  type PlaceSutochnoRow,
} from '@/lib/lodging/place-nearby';

interface DbRow {
  id: string;
  kind: string | null;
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

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedRows: { rows: PlaceSutochnoRow[]; expiresAt: number } | null = null;

function isoDate(v: string | Date | null): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

function firstPhoto(photos: unknown): string | null {
  const arr = typeof photos === 'string' ? safeJson(photos) : photos;
  if (!Array.isArray(arr)) return null;
  const p = arr.find((x) => typeof x === 'string' && x.length > 0);
  return typeof p === 'string' ? p : null;
}

async function loadActivePlaceLodgingRows(): Promise<PlaceSutochnoRow[]> {
  if (cachedRows && Date.now() < cachedRows.expiresAt) {
    return cachedRows.rows;
  }
  const { rows } = await pool.query<DbRow>(
    `SELECT id::text AS id, kind, title, town, feed_city, lat, lng, price_per_night,
            to_char(price_as_of, 'YYYY-MM-DD') AS price_as_of, photos, url
       FROM sutochno_lodging
      WHERE is_active
        AND price_per_night IS NOT NULL AND price_per_night > 0
        AND COALESCE(town, '') <> 'Северо-Курильск'
        AND COALESCE(feed_city, '') <> 'Северо-Курильск'`,
  );
  const mapped: PlaceSutochnoRow[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    town: r.town,
    feedCity: r.feed_city,
    lat: Number(r.lat),
    lng: Number(r.lng),
    nightPrice: r.price_per_night == null ? null : Number(r.price_per_night),
    priceAsOf: isoDate(r.price_as_of),
    photo: firstPhoto(r.photos),
    url: r.url,
  }));
  cachedRows = { rows: mapped, expiresAt: Date.now() + CACHE_TTL_MS };
  return mapped;
}

export async function loadPlaceSutochnoBlock(
  target: PlaceLodgingTarget | null | undefined,
): Promise<PlaceLodgingBlockData | null> {
  const gate = placeLodgingGate();
  if (!gate.show || !gate.erid || !target) return null;
  const erid = gate.erid;

  try {
    const rows = await loadActivePlaceLodgingRows();
    const pick = pickPlaceNearbyLodging(target, rows);
    if (pick.rows.length === 0) return null;

    const items: PlaceLodgingItem[] = [];
    const resolved = await Promise.all(
      pick.rows.map(async (r) => {
        const clean = cleanSutochnoUrl(r.url);
        const priceDate = dayMonth(r.priceAsOf);
        if (!clean || !priceDate || r.nightPrice == null) return null;
        const { affiliate_url } = await toAffiliateLink(clean, 'place_lodging');
        const href = withErid(affiliate_url, erid);
        return {
          id: r.id,
          title: (r.title ?? '').trim() || 'Жильё на Суточно.ру',
          kindLabel: lodgingKindLabel(r.kind),
          town: (r.town ?? '').trim(),
          nightPrice: Math.round(r.nightPrice),
          priceDate,
          photo: cleanSutochnoPhoto(r.photo),
          href,
          distanceKm: r.distanceKm,
        } satisfies PlaceLodgingItem;
      }),
    );

    for (const item of resolved) {
      if (item) items.push(item);
    }
    if (items.length === 0) return null;

    const minPrice = Math.min(...items.map((i) => i.nightPrice));
    return {
      items,
      radiusKm: pick.radiusKm,
      minPrice,
      disclosure: placeLodgingDisclosure(erid),
    };
  } catch (e) {
    console.error('[places/sutochno] блок Суточно.ру не собран:', e instanceof Error ? e.message : String(e));
    return null;
  }
}
