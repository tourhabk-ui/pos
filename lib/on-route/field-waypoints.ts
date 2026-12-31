/**
 * lib/on-route/field-waypoints.ts — точки ПУТИ из ответа /api/routes/[id].
 *
 * Правило одно на предпросмотр и на ведение. До 31.12 предпросмотр считал и
 * места «рядом» (`link_kind = 'nearby'`): у «Дачных источников» экран писал
 * «7 точек», а строкой ниже — «путевых точек меньше двух». Ведение эти места
 * отсекало само (поле, 20.08: 142 км ломаной на прогулке в пару километров).
 */
import { asCoordSource, type CoordSource } from '@/lib/places/coord-source';

export interface FieldWaypoint {
  lat: number; lng: number; name: string;
  coordSource?: CoordSource;
}

/** Снятая или импортированная линия из ответа; null — линии нет. */
export function trackFromRoute(data: Record<string, unknown>): Array<[number, number]> | null {
  const tr = data.track;
  return Array.isArray(tr) && tr.length >= 2 ? (tr as Array<[number, number]>) : null;
}

/**
 * Точки пути. «Рядом» — не точка пути (§4.1, миграция 874); неизвестный род
 * участвует: незнание не лишает точку пути. Точек пути нет, а линия есть —
 * точками становятся начало и конец линии.
 */
export function fieldWaypointsFromRoute(data: Record<string, unknown>): FieldWaypoint[] {
  const raw = Array.isArray(data.waypoints) ? (data.waypoints as Array<Record<string, unknown>>) : [];
  const points = raw
    .filter((w) => w.lat != null && w.lng != null)
    .filter((w) => w.linkKind !== 'nearby')
    .map((w) => ({
      lat: Number(w.lat),
      lng: Number(w.lng),
      name: (w.placeName as string | null) ?? `Точка ${Number(w.position) + 1}`,
      coordSource: w.coordSource ? asCoordSource(w.coordSource as string) : undefined,
    }));
  if (points.length > 0) return points;
  const track = trackFromRoute(data);
  if (!track) return [];
  const last = track[track.length - 1];
  return [
    { lat: track[0][0], lng: track[0][1], name: 'Начало трека' },
    { lat: last[0], lng: last[1], name: 'Конец трека' },
  ];
}
