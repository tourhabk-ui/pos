
/**
 * Приём выборки Камчатки из фидов Суточно.ру в sutochno_lodging.
 *
 * Вызывается POST /api/cron/sutochno-lodging. Разбор самих фидов идёт на
 * раннере GitHub Actions (scripts/sutochno-lodging-extract.ts).
 *
 * Защита от битого фида: если фид неполон, если всего записей или записей
 * по Камчатке стало меньше 70% от прошлого применённого прогона, или если
 * по Камчатке подозрительно мало записей, — этот фид пропускается, прежние
 * строки не трогаются, пропуск пишется в sutochno_feed_runs.
 */

import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { dedupeObjectsAgainstHotels, scrubPersonalData, type SutochnoLodging } from '@/lib/lodging/sutochno-feed';

export const SHRINK_RATIO = 0.7;
export const MIN_KEPT: Record<'objects' | 'hotels', number> = { objects: 300, hotels: 10 };

const nullableStr = (max: number) => z.string().max(max).nullable().optional().transform((v) => v ?? null);
const nullableNum = z.number().finite().nullable().optional().transform((v) => v ?? null);

const RoomSchema = z.object({
  code: z.string().regex(/^\d+$/).max(20),
  type: nullableStr(200),
  name: nullableStr(500),
  price_per_night: nullableNum,
  max_guests: nullableNum,
  url: z.string().max(300),
});

const LodgingSchema = z.object({
  source: z.enum(['objects', 'hotels']),
  external_id: z.string().regex(/^\d+$/).max(20),
  kind: nullableStr(200),
  title: nullableStr(500),
  stars: nullableNum,
  town: z.string().max(200),
  feed_city: nullableStr(200),
  region: nullableStr(200),
  address: nullableStr(500),
  lat: z.number().min(49).max(62),
  lng: z.number().min(150).max(175),
  price_per_night: nullableNum,
  currency: z.string().max(8).default('RUB'),
  rooms_count: nullableNum,
  max_guests: nullableNum,
  area_m2: nullableNum,
  booking_now: z.boolean().nullable().optional().transform((v) => v ?? null),
  photos: z.array(z.string().url().max(1000)).max(10).default([]),
  photos_count: z.number().int().min(0).default(0),
  description: nullableStr(2000),
  url: z.string().regex(/^https:\/\/sutochno\.ru\//).max(300),
  rooms: z.array(RoomSchema).max(500).optional(),
});

const FeedMetaSchema = z.object({
  feed: z.enum(['objects', 'hotels']),
  http_status: z.number().int().nullable().optional().transform((v) => v ?? null),
  bytes: z.number().int().min(0),
  last_modified: z.string().max(64).nullable().optional().transform((v) => v ?? null),
  feed_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generation_date: z.string().max(64).nullable().optional().transform((v) => v ?? null),
  rows_total: z.number().int().min(0),
  declared_count: z.number().int().nullable().optional().transform((v) => v ?? null),
  complete: z.boolean(),
});

export const PayloadSchema = z.object({
  version: z.literal(1),
  generated_at: z.string().max(64).optional(),
  feeds: z.array(FeedMetaSchema).length(2),
  dedupe_removed: z.number().int().optional(),
  objects: z.array(LodgingSchema).max(20000),
  hotels: z.array(LodgingSchema).max(5000),
});

export type Payload = z.infer<typeof PayloadSchema>;

export interface FeedOutcome {
  feed: 'objects' | 'hotels';
  status: 'applied' | 'skipped';
  reason: string | null;
  rows_total: number;
  rows_kept: number;
  upserted: number;
  deactivated: number;
  dedupe_removed: number;
  active_total?: number;
}

/** Решение: применять ли фид. Чистая функция — проверяется тестом. */
export function judgeFeed(input: {
  feed: 'objects' | 'hotels';
  complete: boolean;
  rows_total: number;
  kept: number;
  prev: { rows_total: number | null; rows_kept: number | null } | null;
}): { apply: boolean; reason: string | null } {
  if (!input.complete) return { apply: false, reason: 'фид неполон' };
  if (input.kept < MIN_KEPT[input.feed]) {
    return { apply: false, reason: 'по Камчатке всего ' + input.kept + ' записей (порог ' + MIN_KEPT[input.feed] + ')' };
  }
  const p = input.prev;
  if (p?.rows_total && input.rows_total < p.rows_total * SHRINK_RATIO) {
    return { apply: false, reason: 'всего записей ' + input.rows_total + ' против ' + p.rows_total + ' в прошлом прогоне' };
  }
  if (p?.rows_kept && input.kept < p.rows_kept * SHRINK_RATIO) {
    return { apply: false, reason: 'по Камчатке ' + input.kept + ' записей против ' + p.rows_kept + ' в прошлом прогоне' };
  }
  return { apply: true, reason: null };
}

function intOrNull(n: number | null): number | null {
  return n == null ? null : Math.round(n);
}

async function upsertRows(client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, rows: SutochnoLodging[], feedDate: string) {
  const CHUNK = 200;
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK);
    const values: unknown[] = [];
    const tuples = part.map((r) => {
      const base = values.length;
      values.push(
        r.source, r.external_id, r.kind, scrubPersonalData(r.title), intOrNull(r.stars), r.town, r.feed_city, r.region, r.address,
        r.lat, r.lng, r.price_per_night, r.currency || 'RUB', feedDate, intOrNull(r.rooms_count), intOrNull(r.max_guests), r.area_m2,
        r.booking_now, JSON.stringify(r.photos ?? []), r.photos_count ?? 0, scrubPersonalData(r.description),
        r.rooms ? JSON.stringify(r.rooms.map((x) => ({ ...x, name: scrubPersonalData(x.name) }))) : null, r.url,
      );
      return '(' + Array.from({ length: 23 }, (_, k) => '$' + (base + k + 1)).join(',') + ')';
    });
    await client.query(
      'INSERT INTO sutochno_lodging (source, external_id, kind, title, stars, town, feed_city, region, address, lat, lng,' +
      ' price_per_night, currency, price_as_of, rooms_count, max_guests, area_m2, booking_now, photos, photos_count, description, rooms, url) VALUES ' +
      tuples.join(',') +
      ' ON CONFLICT (source, external_id) DO UPDATE SET' +
      ' kind = EXCLUDED.kind, title = EXCLUDED.title, stars = EXCLUDED.stars, town = EXCLUDED.town, feed_city = EXCLUDED.feed_city,' +
      ' region = EXCLUDED.region, address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng,' +
      ' price_per_night = EXCLUDED.price_per_night, currency = EXCLUDED.currency, price_as_of = EXCLUDED.price_as_of,' +
      ' rooms_count = EXCLUDED.rooms_count, max_guests = EXCLUDED.max_guests, area_m2 = EXCLUDED.area_m2, booking_now = EXCLUDED.booking_now,' +
      ' photos = EXCLUDED.photos, photos_count = EXCLUDED.photos_count, description = EXCLUDED.description, rooms = EXCLUDED.rooms,' +
      ' url = EXCLUDED.url, is_active = TRUE, inactive_since = NULL, last_seen_at = NOW(), updated_at = NOW()',
      values,
    );
    n += part.length;
  }
  return n;
}

export async function applySutochnoPayload(payload: Payload): Promise<FeedOutcome[]> {
  const hotels = payload.hotels.filter((h) => h.source === 'hotels') as SutochnoLodging[];
  const objectsRaw = payload.objects.filter((o) => o.source === 'objects') as SutochnoLodging[];
  const outcomes: FeedOutcome[] = [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Отели первыми: от их номеров зависит дедупликация объектов.
    for (const feed of ['hotels', 'objects'] as const) {
      const meta = payload.feeds.find((f) => f.feed === feed);
      if (!meta) throw new Error('нет метаданных фида ' + feed);
      let rows: SutochnoLodging[];
      let dedupeRemoved = 0;
      if (feed === 'hotels') {
        rows = hotels;
      } else {
        // Номера берём из свежего фида отелей, если он в этом прогоне; иначе — из базы.
        let hotelRooms = hotels;
        const hotelsApplied = outcomes.find((o) => o.feed === 'hotels')?.status === 'applied';
        if (!hotelsApplied) {
          const db = await client.query("SELECT rooms FROM sutochno_lodging WHERE source = 'hotels' AND rooms IS NOT NULL");
          hotelRooms = db.rows.map((r: { rooms: SutochnoLodging['rooms'] }) => ({ rooms: r.rooms ?? [] })) as SutochnoLodging[];
        }
        const d = dedupeObjectsAgainstHotels(objectsRaw, hotelRooms);
        rows = d.objects;
        dedupeRemoved = d.removed;
      }
      const prevQ = await client.query(
        "SELECT rows_total, rows_kept FROM sutochno_feed_runs WHERE feed = $1 AND status = 'applied' ORDER BY created_at DESC LIMIT 1",
        [feed],
      );
      const prev = prevQ.rows[0] ?? null;
      const verdict = judgeFeed({ feed, complete: meta.complete, rows_total: meta.rows_total, kept: rows.length, prev });

      let upserted = 0;
      let deactivated = 0;
      if (verdict.apply) {
        upserted = await upsertRows(client, rows, meta.feed_date);
        const ids = rows.map((r) => r.external_id);
        const off = await client.query(
          'UPDATE sutochno_lodging SET is_active = FALSE, inactive_since = NOW(), updated_at = NOW()' +
          ' WHERE source = $1 AND is_active AND NOT (external_id = ANY($2::text[]))',
          [feed, ids],
        );
        deactivated = off.rowCount ?? 0;
      }
      await client.query(
        'INSERT INTO sutochno_feed_runs (feed, status, reason, http_status, bytes, last_modified, generation_date, feed_date,' +
        ' rows_total, rows_kept, upserted, deactivated, dedupe_removed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
        [feed, verdict.apply ? 'applied' : 'skipped', verdict.reason, meta.http_status, meta.bytes,
          meta.last_modified ? new Date(meta.last_modified) : null, meta.generation_date, meta.feed_date,
          meta.rows_total, rows.length, upserted, deactivated, dedupeRemoved],
      );
      const active = await client.query('SELECT COUNT(*)::int AS n FROM sutochno_lodging WHERE source = $1 AND is_active', [feed]);
      outcomes.push({
        feed, status: verdict.apply ? 'applied' : 'skipped', reason: verdict.reason,
        rows_total: meta.rows_total, rows_kept: rows.length, upserted, deactivated, dedupe_removed: dedupeRemoved,
        active_total: active.rows[0]?.n,
      });
    }
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // Исходную ошибку бросаем ниже; отказ отката только называем в логе.
      console.error('[sutochno-lodging] ROLLBACK не прошёл:', rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr));
    }
    throw e;
  } finally {
    client.release();
  }
  return outcomes;
}
