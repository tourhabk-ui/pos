/**
 * Адрес страницы /map, которым можно поделиться (#5064).
 *
 * Запрос, фильтр, выбранное место, видимая область и высота списка живут в
 * строке адреса. Меняет её `history.replaceState`, не `pushState`: «Назад»
 * закрывает список мест (hooks/use-back-to-close, #4940) и не листает каждое
 * нажатие фильтра.
 *
 * Чего в адресе нет или что битое — не подставляется. Незнакомый вид места не
 * становится «всеми» молча в данных: фильтр просто не включается. Место, которого
 * нет в базе, страница не заменяет другим: об этом говорит строка фокуса
 * (components/map/MapFocusNotice), а не карточка чужого места.
 *
 * Зум в `at` — зум своей карты (MapLibre). Запасная Leaflet на ступень крупнее,
 * как обзор (OVERVIEW_ZOOM_LEAFLET в app/map/_MapPageClient.tsx).
 */
import { PLACE_GROUPS } from '@/lib/map/place-filter';
import { isMapPlaceRef } from '@/lib/map/map-target';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';

/** Высота списка мест. Нет параметра — список закрыт. */
export type MapSheetSize = 'low' | 'half' | 'full';

export interface MapView {
  lat: number;
  lng: number;
  zoom: number;
}

export interface MapAddress {
  /** Запрос. Пустая строка — параметра нет. */
  q: string;
  /** Вид места, землетрясения или «места силы». null — не задан. */
  kind: string | null;
  /** «С турами». */
  tours: boolean;
  /** Список «Топ-16 МЧС». Вид под ним остаётся: список закроют — он снова действует. */
  top: boolean;
  /** «С маршрутом». Вместе с kind не держится: kind точнее, route тогда не включается. */
  route: boolean;
  /** slug или id места. null — карточка по ссылке не просится. */
  place: string | null;
  /** Видимая область. null — карта открывается как обычно. */
  at: MapView | null;
  /** Высота открытого списка. null — список закрыт. */
  sheet: MapSheetSize | null;
}

export const EMPTY_MAP_ADDRESS: MapAddress = {
  q: '',
  kind: null,
  tours: false,
  top: false,
  route: false,
  place: null,
  at: null,
  sheet: null,
};

/** Запасная карта считает зум на единицу крупнее своей. */
export const LEAFLET_ZOOM_OFFSET = 1;

const Q_MAX = 200;
const SHEETS = new Set<MapSheetSize>(['low', 'half', 'full']);

/**
 * Виды, которые чип карты умеет включить. «С маршрутом» — отдельный параметр
 * `route=1`, не kind: в интерфейсе это другой жест.
 * `quakes` и `activity:esoteric` — те же id, что LOCATION_FILTERS на странице.
 */
const KIND_IDS = new Set<string>([
  ...PLACE_GROUPS.map((g) => g.id),
  'quakes',
  'activity:esoteric',
]);

const OWNED = new Set(['q', 'kind', 'tours', 'top', 'route', 'place', 'at', 'sheet']);

type Search = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | null {
  const raw = Array.isArray(v) ? v[0] : v;
  return typeof raw === 'string' ? raw : null;
}

export function isMapKind(id: string): boolean {
  return KIND_IDS.has(id);
}

export function filterFromAddress(address: MapAddress): string {
  if (address.kind) return address.kind;
  if (address.route) return ON_ROUTE_FILTER;
  return 'all';
}

/** Что записать в `kind`. «Все» и «с маршрутом» параметра не дают. */
export function kindFromFilter(filter: string): string | null {
  if (filter === 'all' || filter === ON_ROUTE_FILTER) return null;
  return isMapKind(filter) ? filter : null;
}

export function leafletZoomFromAt(zoom: number): number {
  return zoom + LEAFLET_ZOOM_OFFSET;
}

export function atZoomFromLeaflet(zoom: number): number {
  return zoom - LEAFLET_ZOOM_OFFSET;
}

function compactNum(n: number, digits: number): string {
  const s = n.toFixed(digits);
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Три знака — около ста метров. Точнее нельзя: карта, стоящая на «моём месте»,
 * отдала бы вместе со ссылкой точку, где человек находится.
 */
export function roundMapView(v: MapView): MapView {
  return {
    lat: Math.round(v.lat * 1e3) / 1e3,
    lng: Math.round(v.lng * 1e3) / 1e3,
    zoom: Math.round(v.zoom * 100) / 100,
  };
}

export function sameMapView(a: MapView | null, b: MapView | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ra = roundMapView(a);
  const rb = roundMapView(b);
  return ra.lat === rb.lat && ra.lng === rb.lng && ra.zoom === rb.zoom;
}

export function formatAt(view: MapView): string {
  const v = roundMapView(view);
  return `${compactNum(v.lat, 3)},${compactNum(v.lng, 3)},${compactNum(v.zoom, 2)}`;
}

function parseAt(raw: string | null): MapView | null {
  if (!raw) return null;
  const parts = raw.split(',');
  if (parts.length !== 3) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  const zoom = Number(parts[2]);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  if (!Number.isFinite(zoom) || zoom < 0 || zoom > 22) return null;
  return roundMapView({ lat, lng, zoom });
}

function parseSheet(raw: string | null): MapSheetSize | null {
  return raw && SHEETS.has(raw as MapSheetSize) ? raw as MapSheetSize : null;
}

function parseQ(raw: string | null): string {
  if (!raw) return '';
  const q = raw.trim();
  if (!q || q.length > Q_MAX) return '';
  return q;
}

/** Адрес по параметрам страницы. Битое не становится похожим на выбор человека. */
export function mapAddressFromSearch(params: Search): MapAddress {
  const kindRaw = first(params.kind);
  const kind = kindRaw && isMapKind(kindRaw) ? kindRaw : null;
  const route = first(params.route) === '1';
  const placeRaw = first(params.place);
  return {
    q: parseQ(first(params.q)),
    kind,
    tours: first(params.tours) === '1',
    top: first(params.top) === '1',
    route: route && !kind,
    place: placeRaw && isMapPlaceRef(placeRaw) ? placeRaw : null,
    at: parseAt(first(params.at)),
    sheet: parseSheet(first(params.sheet)),
  };
}

/** Адрес из строки браузера: страница из памяти телефона пришла без параметров. */
export function mapAddressFromBar(search: string): MapAddress {
  return mapAddressFromSearch(Object.fromEntries(new URLSearchParams(search)));
}

export function isEmptyMapAddress(a: MapAddress): boolean {
  return !a.q && !a.kind && !a.tours && !a.top && !a.route && !a.place && !a.at && !a.sheet;
}

export interface MapAddressWrite {
  q: string;
  kind: string | null;
  tours: boolean;
  top: boolean;
  route: boolean;
  place: string | null;
  at: MapView | null;
  sheet: MapSheetSize | null;
}

/**
 * Строка запроса без `?`. Свои параметры пишутся заново. Чужие (`show=safety`)
 * остаются: это не фильтр карты. Параметры мессенджера в ссылку «поделиться»
 * не кладём — для них передайте пустой текущий запрос.
 */
export function buildMapAddressSearch(state: MapAddressWrite, currentSearch: string): string {
  const cur = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.slice(1) : currentSearch);
  const next = new URLSearchParams();
  const q = state.q.trim();
  if (q && q.length <= Q_MAX) next.set('q', q);
  if (state.kind && isMapKind(state.kind)) next.set('kind', state.kind);
  if (state.tours) next.set('tours', '1');
  if (state.top) next.set('top', '1');
  if (state.route && !(state.kind && isMapKind(state.kind))) next.set('route', '1');
  if (state.place && isMapPlaceRef(state.place)) next.set('place', state.place);
  if (state.at) {
    const view = parseAt(formatAt(state.at));
    if (view) next.set('at', formatAt(view));
  }
  if (state.sheet && SHEETS.has(state.sheet)) next.set('sheet', state.sheet);
  for (const [key, value] of cur) {
    if (OWNED.has(key) || next.has(key)) continue;
    next.append(key, value);
  }
  return next.toString();
}

/** Ссылка, которую можно переслать: только то, что видит турист, без payload мессенджера. */
export function mapSharePath(state: MapAddressWrite): string {
  const q = buildMapAddressSearch(state, '');
  return q ? `/map?${q}` : '/map';
}

/**
 * Поменять адрес /map без новой записи истории. Чужой путь не трогаем: узкий
 * вход мини-приложения живёт на `/map/compact`, и его payload нельзя затереть.
 * Состояние истории сохраняется: в нём метка «Назад» списка мест и пометки
 * роутера Next, без которых «Назад» перезагрузил бы страницу.
 */
export function replaceMapAddress(nextPath: string): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname !== '/map') return false;
  const current = window.location.pathname + window.location.search;
  if (current === nextPath) return false;
  window.history.replaceState(window.history.state, '', nextPath);
  return true;
}
