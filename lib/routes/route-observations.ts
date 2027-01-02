/**
 * lib/routes/route-observations.ts
 *
 * Последние наблюдения туристов у маршрута (#5040, часть 1): что видели на
 * тропе за две недели — медведя, камнепад, состояние тропы.
 *
 * Источник — `trail_reports` (миграции 708, 917). Связи наблюдения с
 * маршрутом в таблице нет: наблюдение несёт только координату. Поэтому
 * «у маршрута» — значит в пределах OBSERVATION_RADIUS_KM от любой его опорной
 * точки (та же форма маршрута, что у вердикта, `loadRouteShape`). Правило
 * названо туристу словами на странице, а не спрятано здесь.
 *
 * Правила показа:
 *  - только `status = 'approved'`: неодобренное наблюдение не выходит наружу
 *    (модерация владельцем, шапка миграции 708);
 *  - только за OBSERVATION_WINDOW_DAYS дней: старое наблюдение о тропе — не
 *    обстановка на сегодня;
 *  - не больше OBSERVATION_LIMIT записей, свежие первыми.
 *
 * Три исхода (§4.0):
 *  - `ok` c пустым списком — проверили, наблюдений нет;
 *  - `ok` со списком — есть;
 *  - `unknown` — не смогли проверить: маршрута нет, у него нет координат или
 *    база отказала. «Не смогли» не равно «нет наблюдений».
 */

import type { QueryFn } from '@/lib/routes/collect-signals';
import { REPORT_TYPE_LABELS } from '@/lib/safety/report-type-labels';
import { plural } from '@/lib/home/data-freshness';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const OBSERVATION_WINDOW_DAYS = 14;
export const OBSERVATION_RADIUS_KM = 3;
export const OBSERVATION_LIMIT = 5;

export interface RouteObservation {
  id: string;
  type: string;
  typeLabel: string;
  text: string;
  /** Сколько полных суток назад — считает сервер базы, не часы телефона. */
  daysAgo: number;
  /** До ближайшей опорной точки маршрута, км, одна десятая. */
  km: number;
}

export type RouteObservations =
  | { state: 'ok'; items: RouteObservation[] }
  | { state: 'unknown'; reason: 'no_route' | 'no_points' | 'db' };

interface Row { id: string; report_type: string; text: string; days_ago: number; km: number }

/**
 * Одобренные наблюдения за окно рядом с опорными точками. Параметры с якорями
 * типов: без них `unnest($1)` и сравнение с `$4` сервер не подготовит.
 */
export const ROUTE_OBSERVATIONS_SQL = `
  WITH anchor AS (
    SELECT unnest($1::float8[]) AS lat, unnest($2::float8[]) AS lng
  )
  SELECT tr.id::text AS id, tr.report_type, tr.text,
         floor(extract(epoch FROM (NOW() - tr.created_at)) / 86400)::int AS days_ago,
         round(d.km::numeric, 1)::float8 AS km
    FROM trail_reports tr
    CROSS JOIN LATERAL (
      SELECT min(2 * 6371 * asin(sqrt(
               power(sin(radians((tr.lat - a.lat) / 2)), 2)
               + cos(radians(a.lat)) * cos(radians(tr.lat))
                 * power(sin(radians((tr.lng - a.lng) / 2)), 2)
             ))) AS km
        FROM anchor a
    ) d
   WHERE tr.status = 'approved'
     AND tr.lat IS NOT NULL AND tr.lng IS NOT NULL
     AND tr.created_at >= NOW() - ($3::int * interval '1 day')
     AND d.km <= $4::float8
   ORDER BY tr.created_at DESC
   LIMIT $5::int`;

export async function loadRouteObservations(
  points: Array<{ lat: number; lng: number }>,
  q: QueryFn,
): Promise<RouteObservations> {
  if (points.length === 0) return { state: 'unknown', reason: 'no_points' };
  try {
    const { rows } = await q<Row>(ROUTE_OBSERVATIONS_SQL, [
      points.map((p) => p.lat),
      points.map((p) => p.lng),
      OBSERVATION_WINDOW_DAYS,
      OBSERVATION_RADIUS_KM,
      OBSERVATION_LIMIT,
    ]);
    return {
      state: 'ok',
      items: rows.map((r) => ({
        id: r.id,
        type: r.report_type,
        typeLabel: REPORT_TYPE_LABELS[r.report_type] ?? 'Наблюдение',
        text: r.text,
        daysAgo: Math.max(0, Number(r.days_ago)),
        km: Number(r.km),
      })),
    };
  } catch (err) {
    logSwallowedFailure('route-observations', 'наблюдения туристов у маршрута', err);
    return { state: 'unknown', reason: 'db' };
  }
}

/** «сегодня», «вчера», «3 дня назад». */
export function daysAgoWords(days: number): string {
  if (days <= 0) return 'сегодня';
  if (days === 1) return 'вчера';
  return `${days} ${plural(days, 'день', 'дня', 'дней')} назад`;
}

/** Разбор ответа API на клиенте: чужая форма — «не прочитано», а не «пусто». */
export function observationsFrom(body: unknown): RouteObservations | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as { state?: unknown; items?: unknown; reason?: unknown };
  if (b.state === 'unknown') {
    const reason = b.reason === 'no_route' || b.reason === 'no_points' ? b.reason : 'db';
    return { state: 'unknown', reason };
  }
  if (b.state !== 'ok' || !Array.isArray(b.items)) return null;
  const items: RouteObservation[] = [];
  for (const raw of b.items) {
    if (typeof raw !== 'object' || raw === null) return null;
    const it = raw as Record<string, unknown>;
    if (typeof it.id !== 'string' || typeof it.typeLabel !== 'string' || typeof it.text !== 'string'
      || typeof it.daysAgo !== 'number' || typeof it.km !== 'number' || typeof it.type !== 'string') return null;
    items.push({ id: it.id, type: it.type, typeLabel: it.typeLabel, text: it.text, daysAgo: it.daysAgo, km: it.km });
  }
  return { state: 'ok', items };
}
