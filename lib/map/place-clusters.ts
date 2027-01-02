/**
 * Кластеризация мест на /map v2 (PR 2): на обзорных зумах 4–7 близкие места
 * собираются в кружок со счётчиком, с зума 8 — индивидуальные маркеры.
 *
 * Своя карта (VedarMap) рисует места из GeoJSON пакета обзора (`vedar-places`).
 * Кластеры живут в ОТДЕЛЬНОМ источнике `vedar-places-clusters` с теми же
 * данными: базовый стиль и его сторожа не меняются, а полевые экраны, которые
 * кластеризацию не просили, остаются как были.
 *
 * Цвет кластера — палитра «Океан» (--accent #0B6478), белая обводка 2 px.
 * Красный на карте остаётся только за настоящими тревогами и закрытиями.
 */
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';
import { placeMatchesFilter } from '@/lib/map/place-filter';
import { PLACE_KIND_COLOR } from '@/lib/map/place-marker-icons';

/** Последний зум, на котором точки ещё собираются в кластеры. */
export const PLACE_CLUSTER_MAX_ZOOM = 7;
/** Первый зум без кластеров. */
export const PLACE_CLUSTER_SPLIT_ZOOM = PLACE_CLUSTER_MAX_ZOOM + 1;
export const PLACE_CLUSTER_RADIUS = 56;

export const PLACE_CLUSTER_SOURCE = 'vedar-places-clusters';
export const PLACE_CLUSTER_CIRCLE_LAYER = 'vedar-cluster-circles';
export const PLACE_CLUSTER_COUNT_LAYER = 'vedar-cluster-counts';
export const PLACE_CLUSTER_DOTS_LAYER = 'vedar-cluster-dots';
export const PLACE_HOVER_SOURCE = 'vedar-place-hover';
export const PLACE_HOVER_LAYER = 'vedar-place-hover-ring';

/**
 * Слой с самими местами — ему ставится отбор. Кольцо под курсором зовётся так
 * же, но свойств у его точки нет: любой отбор прятал бы кольцо.
 */
export function isFilteredPlaceLayer(id: string): boolean {
  return id.includes('vedar-place') && id !== PLACE_HOVER_LAYER;
}

export const PLACE_CLUSTER_COLOR = '#0B6478';
export const PLACE_CLUSTER_STROKE = '#FFFFFF';

export interface PlaceFeature {
  type: 'Feature';
  geometry: { type: string; coordinates: number[] };
  properties: Record<string, unknown> | null;
  id?: string | number;
}

export interface PlaceCollection {
  type: 'FeatureCollection';
  features: PlaceFeature[];
}

/** Тот же отбор, что applyPlacesFilter делает выражением слоя. */
export function placeFeatureMatches(props: Record<string, unknown> | null, filter: string | null | undefined, only?: ReadonlySet<string> | null): boolean {
  if (only && !only.has(String(props?.id))) return false;
  if (!filter) return true;
  if (filter === ON_ROUTE_FILTER) return props?.on_route === true;
  const kind = props?.kind;
  return placeMatchesFilter(typeof kind === 'string' ? kind : null, filter);
}

export function filterPlaceCollection(data: PlaceCollection, filter: string | null | undefined, only?: readonly string[] | null): PlaceCollection {
  if (!filter && !only) return data;
  const ids = only ? new Set(only) : null;
  return { type: 'FeatureCollection', features: data.features.filter((f) => placeFeatureMatches(f.properties, filter, ids)) };
}

export function isPlaceCollection(value: unknown): value is PlaceCollection {
  if (!value || typeof value !== 'object') return false;
  const v = value as { type?: unknown; features?: unknown };
  return v.type === 'FeatureCollection' && Array.isArray(v.features);
}

/**
 * Слои кластеров и одиночных точек на зумах ниже 8. Одиночная точка ниже 8
 * красится цветом своего типа — тем же выражением, что обзорные точки стиля.
 */
/** Цвет обзорной точки по типу места — как у слоя `vedar-places-dots` стиля. */
export function placeDotColor(): unknown {
  const pairs: unknown[] = [];
  for (const [kind, hex] of Object.entries(PLACE_KIND_COLOR)) {
    if (kind === 'other') continue;
    pairs.push(kind, hex);
  }
  return ['match', ['coalesce', ['get', 'kind'], 'other'], ...pairs, PLACE_KIND_COLOR.other];
}

export function placeClusterLayers(font: string | null): Array<Record<string, unknown>> {
  const notCluster: unknown = ['!', ['has', 'point_count']];
  const isCluster: unknown = ['has', 'point_count'];
  const layers: Array<Record<string, unknown>> = [
    {
      id: PLACE_CLUSTER_DOTS_LAYER,
      type: 'circle',
      source: PLACE_CLUSTER_SOURCE,
      maxzoom: PLACE_CLUSTER_SPLIT_ZOOM,
      filter: notCluster,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.2, 8, 3.6],
        'circle-color': placeDotColor(),
        'circle-opacity': 0.9,
      },
    },
    {
      id: PLACE_CLUSTER_CIRCLE_LAYER,
      type: 'circle',
      source: PLACE_CLUSTER_SOURCE,
      maxzoom: PLACE_CLUSTER_SPLIT_ZOOM,
      filter: isCluster,
      paint: {
        'circle-color': PLACE_CLUSTER_COLOR,
        'circle-radius': ['step', ['get', 'point_count'], 15, 10, 18, 50, 22],
        'circle-stroke-color': PLACE_CLUSTER_STROKE,
        'circle-stroke-width': 2,
      },
    },
  ];
  if (font) {
    layers.push({
      id: PLACE_CLUSTER_COUNT_LAYER,
      type: 'symbol',
      source: PLACE_CLUSTER_SOURCE,
      maxzoom: PLACE_CLUSTER_SPLIT_ZOOM,
      filter: isCluster,
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': [font],
        'text-size': 12,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': '#FFFFFF' },
    });
  }
  return layers;
}

/** Кольцо подсветки места при наведении (десктоп). */
export function placeHoverLayers(): Array<Record<string, unknown>> {
  return [{
    id: PLACE_HOVER_LAYER,
    type: 'circle',
    source: PLACE_HOVER_SOURCE,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 9, 9, 14, 14, 20],
      'circle-color': 'rgba(11, 100, 120, 0.18)',
      'circle-stroke-color': PLACE_CLUSTER_COLOR,
      'circle-stroke-width': 2.5,
    },
  }];
}
