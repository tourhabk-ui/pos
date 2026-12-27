/**
 * Подложка суши обзора /map на зуме 4.
 *
 * Океан (krai-overview.ocean.geojson) — рамка 135–180° по долготе, с 40.98° с.ш.
 * (замер файла 27.12), севернее 65.1° в рамке воды нет. Дыры в нём — суша, и сквозь них виден фон.
 * Фон красим водой, поэтому без подложки суша западнее старых прямоугольников
 * (146.2°) выглядела морем, а сами прямоугольники давали прямой край.
 *
 * Берег вырезает океан, поэтому без него подложки нет вовсе: суша до 180°
 * закрасила бы Авачинскую бухту и открытое море (ревью #4710). Восточнее 180°
 * данных океана нет, там остаётся вода — подложка туда не заходит.
 *
 * За рамкой берег вырезать нечем, поэтому суша там только где воды нет
 * наверняка: западнее 135° — севернее берега Приморья (в файле он на 43.46°),
 * на север — до 68.5°, южнее побережья Ледовитого океана. Японское море, Тихий
 * океан южнее рамки и Ледовитый остаются водой (ревью #4729).
 *
 * Схема. Подложка — сразу над фоном, ПОД обеими заливками океана: обзорная
 * vedar-ocean живёт до z8, с z8 её сменяет vedar-ocean-under у самого фона.
 *
 * Рельеф. Полосатый прямоугольник — заливка тайлов z5 без высот: западный
 * край тайла 146.25°, данные мозаики только с 155°. Крышка западнее 155°
 * лежит НАД гипсометрией и под обзорным океаном — и кончается вместе с ним
 * на z8, иначе закрыла бы море.
 */
import type { MapBaseLayer } from '@/lib/map/map-layers';
import {
  OCEAN_UNDER_PREFIX, OCEAN_VOID_PREFIX, OVERVIEW_LAYER_MAXZOOM, SCHEME_LAND_LAYER_ID,
  oceanUnderAnchor, vedarMapPalette, type VedarMapTheme,
} from '@/lib/map/vedar-style';

export { SCHEME_LAND_LAYER_ID };

export const OVERVIEW_LAND = {
  west: 90,
  east: 180,
  north: 68.5,
  /** Западный и южный край рамки океана, чуть внутрь: встык по краю шла бы линия. */
  frameWest: 135.05,
  frameSouth: 41.05,
  /** Южный край суши западнее рамки. */
  mainlandSouth: 43.5,
} as const;
/** Мозаика обзора начинается с 155°; западнее — заливка тайла без высот. */
export const OVERVIEW_RELIEF_COVER_EAST = 155;

export const MAINLAND_SOURCE_ID = 'vedar-map-mainland-continue';
export const RELIEF_COVER_LAYER_ID = 'vedar-map-relief-cover';

type Ring = [number, number][];

function landRing(east: number): Ring {
  const { west, north, frameWest, frameSouth, mainlandSouth } = OVERVIEW_LAND;
  return [
    [west, mainlandSouth],
    [frameWest, mainlandSouth],
    [frameWest, frameSouth],
    [east, frameSouth],
    [east, north],
    [west, north],
    [west, mainlandSouth],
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
        geometry: { type: 'Polygon', coordinates: [landRing(OVERVIEW_LAND.east)] },
      },
      {
        type: 'Feature',
        properties: { role: 'relief' },
        geometry: { type: 'Polygon', coordinates: [landRing(OVERVIEW_RELIEF_COVER_EAST)] },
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
  getLayersOrder(): string[];
  getSource(id: string): unknown;
  setPaintProperty(layer: string, prop: string, value: unknown): void;
  setLayoutProperty(layer: string, prop: string, value: unknown): void;
  addSource(id: string, spec: { type: 'geojson'; data: OverviewLandCover }): void;
  addLayer(layer: Record<string, unknown>, before?: string): void;
  moveLayer(id: string, before?: string): void;
}

/**
 * Обзорная заливка океана: в основном стиле `vedar-ocean`, а у карты, открытой
 * на районе, обзор подкладывается соседом и слой носит его имя.
 * Имя источника — то же, что у слоя.
 */
export function overviewOceanId(layerIds: readonly string[]): string | undefined {
  return layerIds.find((id) => id.startsWith('vedar-ocean')
    && !id.startsWith(OCEAN_VOID_PREFIX) && !id.startsWith(OCEAN_UNDER_PREFIX));
}

/**
 * Кладёт подложку суши. Звать, когда данные океана уже пришли: до них берег
 * вырезать нечем. false — океана в карте нет или стиль не готов, подложки нет.
 */
export function applyOverviewLandCover(
  map: OverviewLandCoverMap,
  theme: VedarMapTheme,
  baseLayer: MapBaseLayer,
): boolean {
  const ocean = overviewOceanId(map.getLayersOrder());
  if (!map.getLayer('bg') || !ocean) return false;
  try {
    if (!map.getSource(MAINLAND_SOURCE_ID)) {
      map.addSource(MAINLAND_SOURCE_ID, { type: 'geojson', data: overviewLandCover() });
    }
    placeLayer(map, SCHEME_LAND_LAYER_ID, 'scheme', oceanUnderAnchor(map.getLayersOrder()));
    placeLayer(map, RELIEF_COVER_LAYER_ID, 'relief', ocean, OVERVIEW_LAYER_MAXZOOM);
    map.setPaintProperty(SCHEME_LAND_LAYER_ID, 'fill-color', vedarMapPalette(theme).landHint);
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

function placeLayer(
  map: OverviewLandCoverMap,
  id: string,
  role: 'scheme' | 'relief',
  before: string | undefined,
  maxzoom?: number,
): void {
  if (map.getLayer(id)) {
    map.moveLayer(id, before);
    return;
  }
  map.addLayer({
    id,
    type: 'fill',
    source: MAINLAND_SOURCE_ID,
    filter: ['==', ['get', 'role'], role],
    ...(maxzoom === undefined ? {} : { maxzoom }),
  }, before);
}
