/**
 * Подложка суши обзора /map на зуме 4.
 *
 * Океан (krai-overview.ocean.geojson) — рамка тайлов z4: 135–180° по долготе,
 * примерно 41–66.5° по широте. Дыры в нём — суша, и сквозь них виден фон.
 * Фон красим водой, поэтому без подложки суша западнее старых прямоугольников
 * (146.2°) выглядела морем, а сами прямоугольники давали прямой край.
 *
 * Подложка лежит ПОД слоем vedar-ocean: океан сам вырезает берег. Восточнее
 * 180° данных океана нет, там остаётся вода — подложка туда не заходит.
 * Края многоугольника (90° / 20° / 80°) снаружи кадра 1440px на зуме 4,
 * прямой рамки в кадре нет.
 *
 * На рельефе полосатый прямоугольник — заливка тайлов z5 без высот: западный
 * край тайла 146.25°, данные мозаики только с 155°. Закрываем западнее 155°
 * тем же цветом суши, не накрывая рельеф Камчатки восточнее 155°. На схеме
 * этот слой скрыт, иначе он закрыл бы настоящий рельеф.
 */
import type { MapBaseLayer } from '@/lib/map/map-layers';
import { vedarMapPalette, type VedarMapTheme } from '@/lib/map/vedar-style';

export const OVERVIEW_SCHEME_LAND = { west: 90, south: 20, east: 180, north: 80 } as const;
/** Мозаика обзора начинается с 155°; западнее — заливка тайла без высот. */
export const OVERVIEW_RELIEF_COVER_EAST = 155;
export const OVERVIEW_RELIEF_COVER = {
  west: OVERVIEW_SCHEME_LAND.west,
  south: OVERVIEW_SCHEME_LAND.south,
  east: OVERVIEW_RELIEF_COVER_EAST,
  north: OVERVIEW_SCHEME_LAND.north,
} as const;

export const MAINLAND_SOURCE_ID = 'vedar-map-mainland-continue';
export const SCHEME_LAND_LAYER_ID = 'vedar-map-mainland-continue';
export const RELIEF_COVER_LAYER_ID = 'vedar-map-relief-cover';

type Ring = [number, number][];

function ring(west: number, south: number, east: number, north: number): Ring {
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

export interface OverviewLandFeature {
  type: 'Feature';
  properties: { role: 'scheme' | 'relief' };
  geometry: { type: 'Polygon'; coordinates: Ring[] };
}

export interface OverviewLandCover {
  type: 'FeatureCollection';
  features: OverviewLandFeature[];
}

export function overviewLandCover(): OverviewLandCover {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { role: 'scheme' },
        geometry: { type: 'Polygon', coordinates: [ring(
          OVERVIEW_SCHEME_LAND.west,
          OVERVIEW_SCHEME_LAND.south,
          OVERVIEW_SCHEME_LAND.east,
          OVERVIEW_SCHEME_LAND.north,
        )] },
      },
      {
        type: 'Feature',
        properties: { role: 'relief' },
        geometry: { type: 'Polygon', coordinates: [ring(
          OVERVIEW_RELIEF_COVER.west,
          OVERVIEW_RELIEF_COVER.south,
          OVERVIEW_RELIEF_COVER.east,
          OVERVIEW_RELIEF_COVER.north,
        )] },
      },
    ],
  };
}

/** Угол подложки восточнее 180° — вода стала бы сушей. Такого угла быть не должно. */
export function landCoverCrossesAntimeridian(cover: OverviewLandCover = overviewLandCover()): boolean {
  for (const feature of cover.features) {
    for (const point of feature.geometry.coordinates[0] ?? []) {
      if (point[0] > 180) return true;
    }
  }
  return false;
}

export interface OverviewLandCoverMap {
  getLayer(id: string): unknown;
  getSource(id: string): { setData?: (data: OverviewLandCover) => void } | undefined;
  setPaintProperty(layer: string, prop: string, value: unknown): void;
  setLayoutProperty(layer: string, prop: string, value: unknown): void;
  setFilter(layer: string, filter: unknown): void;
  addSource(id: string, spec: { type: 'geojson'; data: OverviewLandCover }): void;
  addLayer(layer: Record<string, unknown>, before?: string): void;
  moveLayer(id: string, before: string): void;
}

/**
 * Красит фон водой и кладёт подложку суши под океан.
 * false — стиль ещё не готов, вызывающий может повторить.
 */
export function applyOverviewLandCover(
  map: OverviewLandCoverMap,
  theme: VedarMapTheme,
  baseLayer: MapBaseLayer,
): boolean {
  if (!map.getLayer('bg')) return false;
  const palette = vedarMapPalette(theme);
  const cover = overviewLandCover();
  try {
    map.setPaintProperty('bg', 'background-color', palette.water);
    const existing = map.getSource(MAINLAND_SOURCE_ID);
    if (existing?.setData) existing.setData(cover);
    else {
      map.addSource(MAINLAND_SOURCE_ID, { type: 'geojson', data: cover });
    }
    const before = map.getLayer('vedar-ocean') ? 'vedar-ocean' : undefined;
    ensureLayer(map, SCHEME_LAND_LAYER_ID, 'scheme', palette.landHint, before);
    ensureLayer(map, RELIEF_COVER_LAYER_ID, 'relief', palette.landHint, before);
    map.setPaintProperty(SCHEME_LAND_LAYER_ID, 'fill-color', palette.landHint);
    // Цвет суши схемы на рельефе темнее настоящего рельефа у 155° и читается прямоугольником.
    map.setPaintProperty(RELIEF_COVER_LAYER_ID, 'fill-color', theme === 'dark' ? '#3A3D2E' : '#D1D1AF');
    map.setLayoutProperty(SCHEME_LAND_LAYER_ID, 'visibility', baseLayer === 'scheme' ? 'visible' : 'none');
    map.setLayoutProperty(RELIEF_COVER_LAYER_ID, 'visibility', baseLayer === 'relief' ? 'visible' : 'none');
    return true;
  } catch (err) {
    console.error('[map] подложка суши обзора не легла:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

function ensureLayer(
  map: OverviewLandCoverMap,
  id: string,
  role: 'scheme' | 'relief',
  color: string,
  before: string | undefined,
): void {
  const filter = ['==', ['get', 'role'], role];
  if (!map.getLayer(id)) {
    map.addLayer({
      id,
      type: 'fill',
      source: MAINLAND_SOURCE_ID,
      filter,
      paint: { 'fill-color': color, 'fill-opacity': 1 },
    }, before);
  } else if (before) {
    map.moveLayer(id, before);
  }
  map.setFilter(id, filter);
}
