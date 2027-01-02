/**
 * Единая конфигурация слоёв /map v2 (PR 3): основы карты и оверлеи поверх.
 *
 * Спутниковая подложка:
 *   Источник: EOxCloudless / Sentinel-2 cloudless 2016 (s2cloudless_3857),
 *   EOX IT Services GmbH.
 *   Лицензия: Creative Commons Attribution 4.0 International (CC BY 4.0) —
 *   разрешает коммерческое использование бесплатно с обязательной атрибуцией
 *   (см. https://cloudless.eox.at/license-non-commercial и WMTSCapabilities.xml).
 *   Слои 2018–2025 НЕ используются: они под CC BY-NC-SA 4.0 (некоммерческие).
 */
export type MapBaseLayer = 'scheme' | 'relief' | 'satellite';

export interface MapOverlaysState {
  mchsClosures: boolean;
  earthquakes: boolean;
  mchsTop16: boolean;
  /** Границы заповедников и парков (#5038). Включены сразу: кто о них не знает, слой искать не станет. */
  protectedAreas: boolean;
}

export const DEFAULT_BASE_LAYER: MapBaseLayer = 'relief';

export const DEFAULT_OVERLAYS: MapOverlaysState = {
  mchsClosures: true,
  earthquakes: false,
  mchsTop16: false,
  protectedAreas: true,
};

export interface MapOverlayPoint {
  id: string;
  title: string;
  lat: number;
  lng: number;
  slug?: string;
  reason?: string;
  /** Закрыто само место или маршруты парка, где оно стоит (#4807). */
  closure?: 'place' | 'park';
}

/** Проверенный бесплатный коммерческий источник спутника (CC BY 4.0). */
export const SATELLITE_TILE_HOST = 'https://tiles.maps.eox.at';
export const SATELLITE_TILE_URL =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';
export const SATELLITE_MAX_ZOOM = 14;

export const SCHEME_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const RELIEF_TILE_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';

export const SCHEME_ATTRIBUTION = '© OpenStreetMap contributors';
export const RELIEF_LEAFLET_ATTRIBUTION =
  '© OpenStreetMap contributors · © OpenTopoMap (CC-BY-SA)';

export const SATELLITE_ATTRIBUTION_URL = 'https://cloudless.eox.at';
export const SATELLITE_ATTRIBUTION_LINK_LABEL = 'EOxCloudless';
export const SATELLITE_ATTRIBUTION_SUFFIX =
  ' by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)';
export const SATELLITE_ATTRIBUTION_TEXT =
  `${SATELLITE_ATTRIBUTION_LINK_LABEL} ${SATELLITE_ATTRIBUTION_URL}${SATELLITE_ATTRIBUTION_SUFFIX}`;
export const SATELLITE_ATTRIBUTION_HTML =
  `<a href="${SATELLITE_ATTRIBUTION_URL}" target="_blank" rel="noopener noreferrer">${SATELLITE_ATTRIBUTION_LINK_LABEL}</a>${SATELLITE_ATTRIBUTION_SUFFIX}`;

export const SATELLITE_SOURCE_ID = 'vedar-satellite';
export const SATELLITE_LAYER_ID = 'vedar-satellite-layer';
export const MCHS_CLOSURES_SOURCE_ID = 'vedar-mchs-closures';
export const MCHS_CLOSURES_LAYER_ID = 'vedar-mchs-closures-layer';
export const MCHS_TOP16_SOURCE_ID = 'vedar-mchs-top16';
export const MCHS_TOP16_LAYER_ID = 'vedar-mchs-top16-layer';

export const PROTECTED_AREAS_SOURCE_ID = 'vedar-protected-areas';
export const PROTECTED_AREAS_FILL_ID = 'vedar-protected-areas-fill';
export const PROTECTED_AREAS_LINE_ID = 'vedar-protected-areas-line';
/** Граница территории: тёмно-зелёный, не цвет тревоги, — заповедник не опасность. */
export const PROTECTED_AREAS_COLOR = '#2F6B4F';

export const BASE_LAYER_OPTIONS: ReadonlyArray<{ id: MapBaseLayer; label: string }> = [
  { id: 'scheme', label: 'Схема' },
  { id: 'relief', label: 'Рельеф' },
  { id: 'satellite', label: 'Спутник' },
];

export const OVERLAY_OPTIONS: ReadonlyArray<{ id: keyof MapOverlaysState; label: string }> = [
  { id: 'mchsClosures', label: 'Закрытия' },
  { id: 'earthquakes', label: 'Землетрясения' },
  { id: 'mchsTop16', label: 'Топ-16 МЧС' },
  { id: 'protectedAreas', label: 'Заповедники и парки' },
];

export function baseLayerLeafletAttributionHtml(base: MapBaseLayer): string {
  if (base === 'satellite') return SATELLITE_ATTRIBUTION_HTML;
  if (base === 'scheme') return '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
  return '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors · © <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a> (CC-BY-SA)';
}

export function isNetworkOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}
