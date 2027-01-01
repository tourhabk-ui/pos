/**
 * Упрощение контура (Дуглас — Пекер) для границ охраняемых территорий на карте
 * (#5038). Допуск — в метрах: край вытянут на север, и градус долготы на широте
 * 60° вдвое короче, чем на экваторе; упрощать в градусах значило бы срезать
 * восток и запад сильнее.
 */
import type { AreaGeometry, Position, Ring } from './point-in-area';

const M_PER_DEG = 111_320;

function xy([lng, lat]: Position): [number, number] {
  return [lng * M_PER_DEG * Math.cos((lat * Math.PI) / 180), lat * M_PER_DEG];
}

/** Расстояние от точки до отрезка, метры. */
function segmentDistance(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Линия, от которой ни одна исходная точка не дальше `toleranceM`. Концы на месте. */
export function simplifyLine(points: Ring, toleranceM: number): Position[] {
  if (points.length <= 2) return [...points];
  const flat = points.map(xy);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [from, to] = span;
    let worst = 0;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = segmentDistance(flat[i], flat[from], flat[to]);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0 && worst > toleranceM) { keep[at] = 1; stack.push([from, at], [at, to]); }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Площадь кольца, м². */
function ringArea(ring: Ring): number {
  const p = ring.map(xy);
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return Math.abs(s) / 2;
}

/**
 * Кольцо замкнуто: первая точка равна последней, и простое упрощение видит
 * отрезок нулевой длины. Поэтому режется пополам по самой дальней вершине.
 */
function simplifyRing(ring: Ring, toleranceM: number): Position[] {
  const start = xy(ring[0]);
  let far = 0;
  let best = 0;
  ring.forEach((p, i) => {
    const q = xy(p);
    const d = Math.hypot(q[0] - start[0], q[1] - start[1]);
    if (d > best) { best = d; far = i; }
  });
  return [...simplifyLine(ring.slice(0, far + 1), toleranceM), ...simplifyLine(ring.slice(far), toleranceM).slice(1)];
}

/** Контур с упрощёнными кольцами. Куски и дыры мельче `minAreaM2` на карте края не видны и выпадают. */
export function simplifyArea(g: AreaGeometry, toleranceM: number, minAreaM2: number): AreaGeometry | null {
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const out: Position[][][] = [];
  for (const rings of polygons) {
    if (rings.length === 0 || ringArea(rings[0]) < minAreaM2) continue;
    const kept = rings
      .filter((r, i) => i === 0 || ringArea(r) >= minAreaM2)
      .map((r) => simplifyRing(r, toleranceM).map(([x, y]): Position => [Number(x.toFixed(4)), Number(y.toFixed(4))]))
      .filter((r) => r.length >= 4);
    if (kept.length > 0) out.push(kept);
  }
  if (out.length === 0) return null;
  return out.length === 1 ? { type: 'Polygon', coordinates: out[0] } : { type: 'MultiPolygon', coordinates: out };
}
