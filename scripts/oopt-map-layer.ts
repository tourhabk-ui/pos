/**
 * Границы охраняемых территорий для слоя карты (#5038): контуры из выгрузки
 * Geofabrik (place-oopt-contours.yml) → упрощённый GeoJSON. Только чтение:
 * ни базы, ни прода. Готовый файл человек кладёт в public/map-data/protected-areas.json.
 *
 * Запуск: npx tsx scripts/oopt-map-layer.ts <areas.geojsonseq> <out.json> <дата выгрузки>
 * Ноль контуров — выход 1: поломка выгрузки, а не край без заповедников (§4.0).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { isProtectedArea, osmIdOfArea, type AreaGeometry } from '@/lib/geo/point-in-area';
import { simplifyArea } from '@/lib/geo/simplify';

/** Ошибка границы на экране: на обзоре края 150 м — меньше точки. */
const TOLERANCE_M = 150;
const MIN_AREA_M2 = 300_000;

/** Контуры, которых на карте края быть не должно. */
const SKIP: Readonly<Record<string, string>> = {
  'relation 4743273': 'Магаданский заповедник — другой регион',
  'relation 1962840': 'старый контур Командорского заповедника; полный — relation 5576397',
};

const [input, out, asOf] = process.argv.slice(2);
if (!input || !out || !asOf) {
  process.stderr.write('Нужно: npx tsx scripts/oopt-map-layer.ts <areas.geojsonseq> <out.json> <дата выгрузки>\n');
  process.exit(2);
}
const features: unknown[] = [];
for (const raw of readFileSync(input, 'utf8').split('\n')) {
  const line = raw.replace(/^\x1e/, '').trim();
  if (!line) continue;
  const f = JSON.parse(line) as { id?: unknown; properties?: Record<string, unknown>; geometry?: AreaGeometry };
  const tags = f.properties ?? {};
  const g = f.geometry;
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon') || !isProtectedArea(tags)) continue;
  const osm = osmIdOfArea(String(f.id ?? '?'));
  if (SKIP[osm]) { process.stdout.write(`${osm}\tпропущен: ${SKIP[osm]}\n`); continue; }
  const name = typeof tags.name === 'string' ? tags.name : null;
  const geometry = simplifyArea(g, TOLERANCE_M, MIN_AREA_M2);
  process.stdout.write(`${osm}\t${name ?? '(без имени)'}\t${geometry ? `${JSON.stringify(geometry).length} байт` : 'меньше порога — не берётся'}\n`);
  if (geometry) features.push({ type: 'Feature', properties: { osm, name }, geometry });
}
if (features.length === 0) {
  process.stderr.write('Ноль контуров на весь край — поломка выгрузки.\n');
  process.exit(1);
}
writeFileSync(out, JSON.stringify({ type: 'FeatureCollection', asOf, features }));
