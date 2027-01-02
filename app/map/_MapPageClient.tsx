'use client';

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  Menu, Sun, Moon, User, X, MapPin, WifiOff, Navigation, Target, AlertTriangle, Phone, Loader2, CheckCircle,
  Flame, Droplet, Waves, Mountain, Droplets, TreePine, Home,
  Plus, Minus, Layers, Search, SlidersHorizontal, List, Share2,
} from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import dynamic from 'next/dynamic';
import { IdleMount } from '@/components/map/IdleMount';
import { MapErrorBoundary } from '@/components/map/MapErrorBoundary';
import { HEADER_NAV } from '@/components/layout/Header';
import Logo from '@/components/shared/Logo';
import BottomNav from '@/components/shared/BottomNav';
import EmergencyAction, { EmergencyMiniAppLine } from '@/components/shared/EmergencyAction';
import { AssistantButton } from '@/components/shared/AssistantButton';
import { MarkerType, type MapMarkerGeometry } from '@/components/shared/leaflet-types';
import { PLACE_KIND_COLOR } from '@/lib/map/place-marker-icons';
import { placeReach } from '@/lib/map/place-reach';
import { fixTimeWords, mapSosSmsHref } from '@/lib/safety/sos-sms';
import { photoSrc } from '@/lib/images/variant';
import { PLACE_GROUPS, placeMatchesFilter } from '@/lib/map/place-filter';
import type { VedarMapPlaceHit, VedarMapQuake } from '@/components/shared/VedarMap';
import { useMapQuakes, MAP_QUAKE_HOURS } from '@/hooks/useMapQuakes';
import { QuakeCard } from '@/components/map/QuakeCard';
import { ProtectedAreaCard } from '@/components/map/ProtectedAreaCard';
import { useProtectedAreas } from '@/hooks/use-protected-areas';
import { AREAS_GAPS_RU, protectedAreaAt, type ProtectedAreaInfo } from '@/lib/map/protected-areas';
import { trackLine } from '@/lib/map/line-standard';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { useSavedRegionPacks } from '@/lib/offline/saved-region-packs';
import { resolvePackSource, BUILT_PACK_REGIONS, OVERVIEW_MIN_ZOOM } from '@/lib/map/pack-source';
import { VEDAR_ATTRIBUTION } from '@/lib/map/attribution';
import { MapLayersPopover } from '@/components/map/MapLayersPopover';
import {
  DEFAULT_BASE_LAYER,
  DEFAULT_OVERLAYS,
  SCHEME_ATTRIBUTION,
  SATELLITE_ATTRIBUTION_URL,
  SATELLITE_ATTRIBUTION_LINK_LABEL,
  SATELLITE_ATTRIBUTION_SUFFIX,
  isNetworkOnline,
  type MapBaseLayer,
  type MapOverlaysState,
  type MapOverlayPoint,
} from '@/lib/map/map-layers';
import { OVERVIEW_ID } from '@/lib/geo/regions';
import {
  ATTRIBUTION_ABOVE_SHEET_BOTTOM,
  MAP_MIN_HEIGHT_PX,
  MAP_SAFETY_STRIP_PX,
  MAP_V2_HEADER_PX,
  SHEET_OVERHANG_CSS,
  THUMB_ABOVE_SHEET_BOTTOM,
} from '@/lib/map/sheet-overhang';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';
import { shouldRestorePlacesIndexHeading } from '@/lib/map/places-index-restore';
import { getAllOfflineRoutes } from '@/lib/offline/db';
import { EMERGENCY_NUMBERS } from '@/lib/safety/emergency-numbers';
import { useMesh } from '@/hooks/use-mesh';
import { useGeofence } from '@/hooks/useGeofence';
import { GeofenceAlert } from '@/components/safety/GeofenceAlert';
import { usePlaceProximity } from '@/hooks/usePlaceProximity';
import { SafetyReportPrompt } from '@/components/safety/SafetyReportPrompt';
import { clipAtWord } from '@/lib/text/clip-at-word';
import { withClosure } from '@/lib/safety/place-closure';
import { useInsetAbove, useInsetBelow } from '@/hooks/useInsetBelow';
import { geolocationWatch } from '@/lib/geo/current-position';
import { isMapPlaceRef, type MapFocus } from '@/lib/map/map-target';
import {
  EMPTY_MAP_ADDRESS,
  atZoomFromLeaflet,
  buildMapAddressSearch,
  filterFromAddress,
  isEmptyMapAddress,
  kindFromFilter,
  leafletZoomFromAt,
  mapAddressFromBar,
  mapSharePath,
  replaceMapAddress,
  roundMapView,
  sameMapView,
  type MapAddress,
  type MapAddressWrite,
  type MapView,
} from '@/lib/map/map-address';
import { shareLink, shareOutcomeMessage } from '@/lib/share';
import { MapFocusNotice } from '@/components/map/MapFocusNotice';
import { MapStatusNote } from '@/components/map/MapStatusNote';
import { MapFallbackNotice, type MapUnavailableReason } from '@/components/map/MapFallbackNotice';
import { MapCategoryOptions } from '@/components/map/MapCategoryOptions';
import { useBackToClose } from '@/hooks/use-back-to-close';
import { MapToursToggle } from '@/components/map/MapToursToggle';
import { MobilePlacesSheet, type SheetSize } from '@/components/map/MobilePlacesSheet';
import type { VedarMapHandle } from '@/components/shared/VedarMap';
import type { LeafletZoomHandle } from '@/components/shared/LeafletMap';
import { MapSafetyStrip } from '@/components/map/MapSafetyStrip';
import type { MapAreaState } from '@/components/map/MapAreaChips';
import { useMapArea } from '@/hooks/useMapArea';
import { MapDesktopPanel, type MapCategoryOption, type MapPanelPlace, type MapSearchState } from '@/components/map/MapDesktopPanel';
import { MapSearchResults } from '@/components/map/MapSearchResults';
import { byPlaceName, findMapPlaces } from '@/lib/map/place-search';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { addRecentPlace, readRecentPlaces, removeRecentPlace, type RecentPlace } from '@/lib/map/recent-places';
import type { MapSearchStartProps } from '@/components/map/MapSearchStart';
import { MapVoiceButton } from '@/components/map/MapVoiceButton';
import { useMapCatalogSearch } from '@/hooks/use-map-catalog-search';
import { useLocalWishlistIds } from '@/hooks/use-wishlist';
import { isImeKeyEvent } from '@/lib/ui/ime';
import { MCHS_TOP16_PLACES } from '@/lib/mchs-top16';
import {
  MCHS_TOP16_CAPTION,
  formatDistanceLabel,
  formatPresetLabels,
  mapCategoryLabel,
} from '@/lib/map/v2-helpers';
import { hasTours, offersFirst } from '@/lib/map/place-list-order';
import { clusterGroupHeading, toListIds } from '@/lib/map/cluster-sheet';

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), {
  ssr: false,
  loading: () => <div style={{ height: 'calc(100vh - 180px - var(--bottom-nav-h, 0px))' }} className="bg-[var(--bg-hover)] animate-pulse rounded-lg" />,
});
const VedarMap = dynamic(() => import('@/components/shared/VedarMap'), {
  ssr: false,
  loading: () => <div style={{ height: 'calc(100vh - 180px - var(--bottom-nav-h, 0px))' }} className="bg-[var(--bg-hover)] animate-pulse rounded-lg" />,
});
// Та же подложка, что у загрузки кода карты: пока карта ждёт простоя
// браузера (IdleMount), экран выглядит так же, как во время загрузки.
const MAP_PLACEHOLDER = <div style={{ height: 'calc(100vh - 180px - var(--bottom-nav-h, 0px))' }} className="bg-[var(--bg-hover)] animate-pulse rounded-lg" />;
const PlaceMapSheet = dynamic(() => import('@/components/map/PlaceMapSheet').then(m => ({ default: m.PlaceMapSheet })), { ssr: false });
const MapThreatChip = dynamic(() => import('@/components/map/MapThreatChip').then(m => ({ default: m.MapThreatChip })), { ssr: false });
const MapWeatherChip = dynamic(() => import('@/components/map/MapWeatherChip').then(m => ({ default: m.MapWeatherChip })), { ssr: false });

// Фильтры карты. Группы мест — общие с указателем под картой
// (lib/map/place-filter). id, начинающийся с 'activity:', — фильтр по
// activity_type, не по location_type.
/**
 * Землетрясения — отдельным фильтром, а не слоем поверх мест (владелец
 * 02.10: «или добавить отдельный фильтр, чтобы не нагородить огород»).
 * На нём карта показывает только толчки за сутки — данные того же приёма
 * сейсмики, что у радара безопасности, — а места прячет.
 */
const QUAKES_FILTER = 'quakes';

const LOCATION_FILTERS = [
  // Первый экран — места, куда есть живой маршрут (владелец 29.09: «при
  // открытии популярные места, с формой места; по фильтрам — остальные,
  // а то человек в первый раз просто потеряется»). Правило — lib/places/on-route.
  { id: ON_ROUTE_FILTER,        label: 'С маршрутом' },
  { id: 'all',                  label: 'Все' },
  { id: QUAKES_FILTER,          label: 'Землетрясения' },
  { id: 'activity:esoteric',    label: 'Места силы' },
  ...PLACE_GROUPS.map(({ id, label }) => ({ id, label })),
];

/** Виды мест в пустом поле поиска — короткими словами, фильтры те же. */
const SEARCH_KINDS = [
  { id: 'volcano', label: 'Вулканы' },
  { id: 'hot_spring', label: 'Источники' },
  { id: 'lake', label: 'Озёра' },
  { id: 'waterfall', label: 'Водопады' },
  { id: 'bay', label: 'Бухты' },
  { id: 'geyser', label: 'Гейзеры' },
];

// Фильтры для офлайн-режима (только критичные для безопасности)
const OFFLINE_FILTERS = [
  { id: 'all',        label: 'Все',          icon: Target },
  { id: 'settlement', label: 'Посёлки',      icon: Home },
  { id: 'hot_spring', label: 'Источники',    icon: Droplet },
  { id: 'volcano',    label: 'Вулканы',      icon: Flame },
  { id: 'river',      label: 'Реки',         icon: Droplets },
  { id: 'lake',       label: 'Озёра',        icon: Waves },
  { id: 'mountain',   label: 'Горы',         icon: Mountain },
  { id: 'forest',     label: 'Леса и парки', icon: TreePine },
];

// Module-level constants — stable references across renders, never trigger LeafletMap useEffect
const MAP_CENTER: [number, number] = [53.0444, 158.6483];
const MAP_ZOOM_ONLINE = 8;
/**
 * Обзор /map открывается всем полуостровом (владелец 29.09, скрин карты на
 * зуме 4.0: «хочу, чтоб карта открывалась в таком масштабе»). До этого старт
 * был Петропавловск на зуме 6 — видно окрестности города, а 379 мест края
 * от Лопатки до севера начинались за краем экрана. Центр — середина
 * полуострова с Командорами; на телефоне в кадр входит весь край.
 * Leaflet считает тайлы по 256 пикселей, MapLibre — по 512: тот же вид у
 * запасной карты на единицу зума больше.
 */
const OVERVIEW_CENTER: [number, number] = [56.0, 159.8];
// Нижний ярус тайлов — дальше отдалить нельзя, ближе — край не влезает.
const OVERVIEW_ZOOM = OVERVIEW_MIN_ZOOM;
const OVERVIEW_ZOOM_LEAFLET = OVERVIEW_ZOOM + 1;

interface RoutePoint {
  id: string;
  /** Номер места в слое карты (places.id); нет — слой собран по `id` (офлайн-кэш). */
  placeId?: string | null;
  title: string;
  locationType: string | null;
  activityType: string | null;
  lat: number;
  lng: number;
  description: string;
  volcanoStatus?: string | null;
  geometry?: MapMarkerGeometry | null;
  /** Запись маршрута, а не места: скачанный регион несёт и те и другие, онлайн — только места. */
  isRoute?: boolean;
  /** Активные ограничения места (#836): офлайн — из пакета, онлайн — из API. */
  restrictions?: string[];
  restrictionsAt?: number | null;
  /** «Маршруты парка закрыты» (#4807): только онлайн; в пакете закрытие стоит в restrictions. */
  parkClosure?: string | null;
  /** Через место идёт живой маршрут; undefined/null — не знаем (офлайн-кэш). */
  onRoute?: boolean | null;
  /** Туров к месту; null — не прочиталось, undefined — офлайн-кэш. */
  placeTours?: number | null;
  /** Другие имена места — по ним тоже ищут (#4932). */
  aliases?: string[] | null;
  /** places.slug — для списка «Топ-16 МЧС» (T-346). */
  urlSlug?: string | null;
  /** Уменьшенный снимок для строки списка; null — снимка нет, undefined — офлайн-кэш. */
  thumbUrl?: string | null;
}

const VOLCANO_STATUS_COLOR: Record<string, string> = {
  erupting:          'red',
  active:            'orange',
  potentially_active: 'yellow',
  dormant:           'gray',
  unknown:           'gray',
};

/** Расстояние в метрах между двумя точками (формула Haversine) */
function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; // радиус Земли в метрах
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Форматирование расстояния */
function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} м`;
  return `${(meters / 1000).toFixed(1)} км`;
}

/**
 * Вид линии — по стандарту §12 (lib/map/line-standard), а не из данных.
 *
 * До 27.08 геометрия из payload рисовалась как пришла: линия, скачанная
 * скрейпером, сама назначала себе вид, и на карте выглядела так же
 * уверенно, как снятый трек. Источник у payload-геометрии не записан —
 * передаём null («спросили, записи нет»): род решает плотностная эвристика,
 * и редкая ломаная честно станет пунктиром. Полигоны — не пути, их стандарт
 * линий не судит.
 */
function styleGeometry(g: MapMarkerGeometry | null | undefined): MapMarkerGeometry | undefined {
  if (!g) return undefined;
  if (g.type !== 'polyline') return g;
  const line = trackLine(g.coordinates, null);
  if (!line) return undefined;
  return { type: 'polyline', coordinates: g.coordinates, ...line.style };
}

interface MapPageClientProps {
  /** Адрес хранилища пакетов, с сервера — см. app/map/page.tsx. */
  mapPackBaseUrl?: string | null;
  /**
   * Место по ссылке (`?place=`, payload MAX `place-…`) — с сервера, из базы
   * (lib/map/map-focus.ts). null — ссылка не про место.
   */
  focus?: MapFocus | null;
  /** Ссылка «обстановка на карте» — панель угроз по районам открыта сразу. */
  openSafety?: boolean;
  /**
   * Запрос, фильтры, место, видимая область и высота списка из адреса (#5064).
   * Сервер читает их в том же запросе, что и `focus`, чтобы первое рисование
   * уже было тем, что в ссылке, а не пустой картой.
   */
  address?: MapAddress;
  /**
   * Узкий вход `/map/compact` — мини-приложение MAX (задача 27.11): та же
   * карта без обвязки сайта и без геолокации — ни кнопки «моё место», ни
   * геофенса, ни ссылок в кабинет и на экраны полевого контура.
   */
  compact?: boolean;
  /**
   * Указатель мест под картой (серверный MapPlacesIndexSection). Лежит внутри
   * того же контейнера, что шапка: иначе при прокрутке к списку липкая шапка
   * с «SOS · 112» уезжала вместе со своим контейнером (живая проверка PR 1).
   */
  children?: ReactNode;
}

/**
 * Геофенс-предупреждение и отчёт о безопасности у точки. Своим компонентом,
 * потому что геофенс при монтировании запускает слежение GPS
 * (hooks/useOfflineGPS): узкий вход для мессенджера — без геолокации
 * (решение владельца 27.11), и он этот компонент не монтирует.
 */
function MapGeofenceAlerts({ nearbyPlace, userPos, onDismiss }: {
  nearbyPlace: Parameters<typeof SafetyReportPrompt>[0]['place'] | null;
  userPos: { lat: number; lng: number } | null;
  onDismiss: () => void;
}) {
  const { breach, zonesAgeHours } = useGeofence();
  if (breach) return <GeofenceAlert breach={breach} cacheAgeHours={zonesAgeHours} />;
  return nearbyPlace ? <SafetyReportPrompt place={nearbyPlace} userPos={userPos} onDismiss={onDismiss} /> : null;
}

/**
 * Масштаб карты на месте по ссылке: виден сам объект и его окрестность.
 * Leaflet на ступень крупнее, как и обзор (OVERVIEW_ZOOM_LEAFLET).
 */
const PLACE_FOCUS_ZOOM = 10;
/** Ближе этого два одноимённых места — одно и то же. */
const SAME_PLACE_M = 300;
const PLACE_FOCUS_ZOOM_LEAFLET = PLACE_FOCUS_ZOOM + 1;

/**
 * Высота карты узкого входа: экран минус всё, что над ней, — шапка, строка 112,
 * фильтры и строка тревог (около 245 px на телефоне 390×844) — и место под
 * рамкой для подписи © OpenStreetMap (#4587). Так полуостров виден целиком без прокрутки (#4467); на низком экране карта не
 * сжимается меньше 320 px.
 */
const COMPACT_MAP_HEIGHT = 'max(320px, calc(100vh - 296px))';
/**
 * Full-bleed высота карты /map v2: 100dvh минус шапка, полоса безопасности 48 px и BottomNav.
 * Шапка /map — py-3 (12 + 12) плюс кнопка 44 px = 68 px, а --header-h считает
 * 64 px: с ним карта на 4 px уходила за нижний край экрана.
 */
/* Классы из lib/map/sheet-overhang.ts Tailwind видит только в app/ и components/.
   Держим их здесь строками, иначе кнопки при выбранном месте падают вниз контейнера.
   max-lg:!bottom-[calc(55dvh+8px+var(--sheet-overhang,0px))] [@media(max-height:740px)]:max-lg:!bottom-[calc(46dvh+8px+var(--sheet-overhang,0px))]
   max-lg:!bottom-[calc(55dvh+60px+var(--sheet-overhang,0px))] [@media(max-height:740px)]:max-lg:!bottom-[calc(46dvh+60px+var(--sheet-overhang,0px))]
*/
const FULL_BLEED_MAP_HEIGHT = `max(${MAP_MIN_HEIGHT_PX}px, calc(100dvh - ${MAP_V2_HEADER_PX}px - ${MAP_SAFETY_STRIP_PX}px - var(--bottom-nav-h, 0px)))`;

export default function MapPageClient({ mapPackBaseUrl = null, focus = null, openSafety = false, address = EMPTY_MAP_ADDRESS, compact = false, children }: MapPageClientProps = {}) {
  const { isDark, toggleTheme } = useTheme();
  const focusPlace = focus?.state === 'place' ? focus.place : null;
  // Место по ссылке видно при любом фильтре: «на маршруте» его могло бы
  // спрятать, и человек открыл бы ссылку на пустое место карты.
  // /map v2 PR 2 (живая проверка PR 1): старт со «Все», без фильтра «С маршрутом».
  const [activeFilter, setActiveFilter] = useState<string>(() => filterFromAddress(address));
  const [allRoutes, setAllRoutes] = useState<RoutePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  // Место, открытое тапом по своей карте (владелец 06.09, «замкнуть /map на
  // VedarMap»): своя карта отдаёт готовое место слоем vedar-places, а не id
  // из живого списка allRoutes — карточка строится прямо из тапа, детали
  // подтягивает сама (PlaceMapSheet, /api/places/[id]).
  // Место по ссылке открывается тем же листом, что и тап по карте.
  // Список «Топ-16 МЧС» над картой и ручка своей карты, чтобы подвинуть центр к выбранному месту.
  const [top16Open, setTop16Open] = useState(address.top);
  const [withTours, setWithTours] = useState(address.tours);
  const [searchQuery, setSearchQuery] = useState(address.q);
  const [searchOpen, setSearchOpen] = useState(false);
  // Запрос, который человек попросил искать как набран.
  // Место, найденное на карте без сети: Leaflet ведут центром, ручки у него нет.
  const [offlineFocus, setOfflineFocus] = useState<[number, number] | null>(null);
  const [asTypedQuery, setAsTypedQuery] = useState<string | null>(null);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlace[]>([]);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const [desktopPanelCollapsed, setDesktopPanelCollapsed] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(address.sheet !== null);
  const [listSize, setListSize] = useState<SheetSize>(address.sheet ?? 'half');
  /** Номера списка мест одной группы на карте; null — общий список (#5065). */
  const [clusterIds, setClusterIds] = useState<readonly string[] | null>(null);
  const [listHeight, setListHeight] = useState(0);
  const [view, setView] = useState<MapView | null>(address.at);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [baseLayer, setBaseLayer] = useState<MapBaseLayer>(DEFAULT_BASE_LAYER);
  const lastWorkingBaseRef = useRef<MapBaseLayer>(DEFAULT_BASE_LAYER);
  const [overlays, setOverlays] = useState<MapOverlaysState>(DEFAULT_OVERLAYS);
  const [satelliteNotice, setSatelliteNotice] = useState<string | null>(null);
  const layersBtnRef = useRef<HTMLButtonElement>(null);

  const handleBaseLayerChange = useCallback((next: MapBaseLayer) => {
    setSatelliteNotice(null);
    if (next === 'satellite' && !isNetworkOnline()) {
      setSatelliteNotice('Нет сети: спутниковые снимки недоступны — оставлена рабочая основа.');
      return;
    }
    if (next !== 'satellite') {
      lastWorkingBaseRef.current = next;
    }
    setBaseLayer(next);
  }, []);

  const handleSatelliteError = useCallback((message: string) => {
    setSatelliteNotice(message);
    const fallback = lastWorkingBaseRef.current === 'satellite' ? 'relief' : lastWorkingBaseRef.current;
    setBaseLayer(fallback);
  }, []);

  const activeFilterRef = useRef(activeFilter);
  activeFilterRef.current = activeFilter;

  const handleToggleOverlay = useCallback((key: keyof MapOverlaysState) => {
    if (key === 'earthquakes' && activeFilterRef.current === QUAKES_FILTER) {
      setActiveFilter('all');
      setOverlays((prev) => ({ ...prev, earthquakes: false }));
      return;
    }
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const [regionalAlertCount, setRegionalAlertCount] = useState<number | null>(null);
  const mapHandleRef = useRef<VedarMapHandle | null>(null);
  const leafletZoomRef = useRef<LeafletZoomHandle | null>(null);
  // Место из списка, выбранное до того, как карта отдала ручку (IdleMount): центр применится, когда ручка
  // появится — у своей карты или у запасной, если своя за это время отказала.
  const pendingCenterRef = useRef<{ lat: number; lng: number } | null>(null);
  const area = useMapArea(allRoutes);
  const { watch: watchArea, clear: clearArea } = area;
  const viewUnsub = useRef<(() => void) | null>(null);
  const viewRef = useRef<MapView | null>(view);
  const watchView = useCallback((handle: {
    getCenter?: () => { lat: number; lng: number };
    getZoom?: () => number;
    onMove?: (cb: (c: { lat: number; lng: number }) => void) => () => void;
    onZoom?: (cb: (z: number) => void) => () => void;
  } | null, leaflet: boolean) => {
    viewUnsub.current?.();
    viewUnsub.current = null;
    if (!handle || typeof handle.getCenter !== 'function' || typeof handle.getZoom !== 'function') return;
    // С чего карта поднялась. Пока человек её не сдвинул, в адресе области нет.
    let start: MapView | null = null;
    const read = () => {
      const c = handle.getCenter?.();
      const rawZoom = handle.getZoom?.();
      if (!c || rawZoom === undefined || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || !Number.isFinite(rawZoom)) return;
      const zoom = leaflet ? atZoomFromLeaflet(rawZoom) : rawZoom;
      const next = roundMapView({ lat: c.lat, lng: c.lng, zoom });
      if (next.zoom < 0 || next.zoom > 22) return;
      start ??= next;
      if (viewRef.current === null && sameMapView(start, next)) return;
      viewRef.current = next;
      setView((prev) => (sameMapView(prev, next) ? prev : next));
    };
    const stops = [handle.onMove?.(read), handle.onZoom?.(() => read())].filter((s): s is () => void => typeof s === 'function');
    viewUnsub.current = () => { for (const stop of stops) stop(); };
    read();
  }, []);
  useEffect(() => () => { viewUnsub.current?.(); }, []);
  const handleLeafletZoom = useCallback((h: LeafletZoomHandle | null) => {
    leafletZoomRef.current = h;
    watchArea(h);
    watchView(h, true);
    const pending = pendingCenterRef.current;
    if (h && pending) {
      pendingCenterRef.current = null;
      h.centerOn(pending.lat, pending.lng, PLACE_FOCUS_ZOOM_LEAFLET);
    }
  }, [watchArea, watchView]);
  const handleZoomIn = useCallback(() => {
    if (mapHandleRef.current) mapHandleRef.current.zoomIn();
    else leafletZoomRef.current?.zoomIn();
  }, []);
  const handleZoomOut = useCallback(() => {
    if (mapHandleRef.current) mapHandleRef.current.zoomOut();
    else leafletZoomRef.current?.zoomOut();
  }, []);
  const handleMapControls = useCallback((h: VedarMapHandle | null) => {
    mapHandleRef.current = h;
    watchArea(h);
    watchView(h, false);
    const pending = pendingCenterRef.current;
    if (h && pending) {
      pendingCenterRef.current = null;
      h.centerOn?.(pending.lat, pending.lng, PLACE_FOCUS_ZOOM);
    }
  }, [watchArea, watchView]);
  const [vedarPlaceHit, setVedarPlaceHit] = useState<VedarMapPlaceHit | null>(() => (focusPlace
    ? { id: focusPlace.id, name: focusPlace.title, kind: focusPlace.locationType, lat: focusPlace.lat, lng: focusPlace.lng }
    : null));
  const focusPoint = focusPlace ?? (focus?.state === 'route' ? focus.route : null);
  const focusCenter: [number, number] | null = focusPoint ? [focusPoint.lat, focusPoint.lng] : null;
  // Видимая область из ссылки важнее места: человек мог сдвинуть карту и
  // прислать именно этот кадр. Место при этом всё равно открывается карточкой.
  const [urlView, setUrlView] = useState<MapView | null>(address.at);
  const viewCenter: [number, number] | null = urlView ? [urlView.lat, urlView.lng] : focusCenter;
  const vedarZoom = urlView ? urlView.zoom : (focusCenter ? PLACE_FOCUS_ZOOM : OVERVIEW_ZOOM);
  const leafletZoom = urlView ? leafletZoomFromAt(urlView.zoom) : (focusCenter ? PLACE_FOCUS_ZOOM_LEAFLET : OVERVIEW_ZOOM_LEAFLET);
  const keepCamera = urlView !== null || focusCenter !== null;
  // Пакеты своей карты — те же, что на полевом экране (builtRegionPacks):
  // обзор всего края плюс районы и клетки, подкладываются по видимой
  // области. Своя карта включается по НАЛИЧИЮ обзорного пакета, Leaflet —
  // запасной путь, а не деградация (lib/map/field-base-map.ts).
  const regionPacks = useMemo(() => builtRegionPacks(mapPackBaseUrl), [mapPackBaseUrl]);
  const overviewSource = useMemo(
    () => resolvePackSource(OVERVIEW_ID, BUILT_PACK_REGIONS, mapPackBaseUrl),
    [mapPackBaseUrl],
  );
  // Своя карта не поднялась (нет WebGL2 или сбой) — на экране запасная, а не
  // пустой прямоугольник (#4916). До перезагрузки страницы: второй раз она
  // упала бы так же.
  const [vedarFailure, setVedarFailure] = useState<MapUnavailableReason | null>(null);
  const vedarReady = overviewSource.state === 'ready' && vedarFailure === null;
  // Что лежит поверх верха Leaflet-карты: офлайн — баннер и колонка
  // «Скачать», запасная карта онлайн — кнопка «моё место». Карта сдвигает
  // свои верхние углы ниже (hooks/useInsetBelow).
  const [offlineTopRef, offlineTopInset] = useInsetBelow();
  const [gpsButtonRef, gpsButtonInset] = useInsetBelow();
  // Что лежит поверх НИЗА: офлайн — полоса фильтров во всю ширину, запасная
  // карта онлайн — счётчик «Точек: N». Плашка «Своё положение не определено»
  // встаёт над ними (LeafletMap bottomInset), а не под ними.
  const [offlineBottomRef, offlineBottomInset] = useInsetAbove();
  const [counterRef, counterInset] = useInsetAbove();

  // Куки-плашка на sm+ стоит fixed снизу (на 1440×900 её карточка занимает
  // примерно y 766–828, см. #4638) и накрывала бы нижние контролы, пилюлю и
  // атрибуцию full-bleed карты. Меряем фактический верх карточки согласия и
  // поднимаем нижний ряд над ней; без плашки подъём 0. На телефоне плашка
  // стоит в потоке страницы ниже указателя мест — пересечения нет.
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const [consentLift, setConsentLift] = useState(0);
  // Десктоп: место под курсором на карточке левой панели или на маркере.
  const [hoveredPlaceId, setHoveredPlaceId] = useState<string | null>(null);
  const handlePlaceHover = useCallback((id: string | null) => setHoveredPlaceId(id), []);
  // Сколько низа экрана на sm+ занимает карточка куки-плашки вместе с её
  // отступом: на столько укорачивается каркас карты, чтобы низ карты и низ
  // левой панели не лежали под плашкой (живая проверка PR 1, 1440 px).
  const [consentReserve, setConsentReserve] = useState(0);
  useEffect(() => {
    if (compact) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const area = mapAreaRef.current;
      const banner = document.querySelector<HTMLElement>('[data-consent-banner]');
      const card = (banner?.firstElementChild as HTMLElement | null) ?? banner;
      const desktopBanner = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 640px)').matches;
      if (!area || !card) { setConsentLift(0); setConsentReserve(0); return; }
      const a = area.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      if (c.height === 0 || a.height === 0) { setConsentLift(0); setConsentReserve(0); return; }
      setConsentReserve(desktopBanner ? Math.max(0, Math.round(window.innerHeight - c.top) + 8) : 0);
      const overlapsX = c.right > a.left && c.left < a.right;
      const overlapsY = c.top < a.bottom && c.bottom > a.top;
      setConsentLift(overlapsX && overlapsY ? Math.max(0, Math.round(a.bottom - c.top) + 8) : 0);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure); };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    mo?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      mo?.disconnect();
    };
  }, [compact, isOffline]);
  // Плашка согласия на телефоне — блок в конце страницы. «Только необходимое»
  // получает фокус, браузер прокручивает её в кадр, и заголовок списка уходит
  // вверх. Вернуть его — только с якорем #map-places-index и только если он
  // уже не виден. Без якоря и на узкой карте прокрутку не трогаем.
  useEffect(() => {
    if (compact) return;
    let bannerWasThere = !!document.querySelector('[data-consent-banner]');
    let frame = 0;
    const restore = () => {
      const heading = document.getElementById('map-places-index');
      const top = heading ? heading.getBoundingClientRect().top : null;
      if (!shouldRestorePlacesIndexHeading({
        hash: window.location.hash,
        headingTop: top,
        viewportHeight: window.innerHeight,
      })) return;
      heading?.scrollIntoView({ block: 'start' });
    };
    const onChange = () => {
      const present = !!document.querySelector('[data-consent-banner]');
      const gone = bannerWasThere && !present;
      bannerWasThere = present;
      if (!gone) return;
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(restore);
      });
    };
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(onChange);
    mo?.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mo?.disconnect();
    };
  }, [compact]);
  // Код своей карты качается сразу, как и до 14.10; откладывается только её
  // запуск (IdleMount ниже), поэтому на медленной сети карта не приходит
  // позже. Отказ здесь не последний: смонтированная карта попросит код ещё
  // раз и при неудаче покажет MapErrorBoundary — но назвать его надо (§4.0).
  useEffect(() => {
    if (!vedarReady) return;
    import('@/components/shared/VedarMap').catch((e: unknown) => {
      console.error('[map] код своей карты не загрузился заранее:', e instanceof Error ? e.message : String(e));
    });
  }, [vedarReady]);
  const [userPos, setUserPos] = useState<{ lat: number; lng: number } | null>(null);
  const [showMyLocation, setShowMyLocation] = useState(false);
  // Когда место было определено в последний раз, если сейчас GPS его не даёт;
  // null — место свежее. Старые координаты под «Вы здесь» человек продиктовал
  // бы спасателям как нынешние.
  const [posLostAt, setPosLostAt] = useState<number | null>(null);
  const lastFixAtRef = useRef<number | null>(null);
  // Минута последнего определения — для экстренной панели и SMS на 112. До
  // минуты, чтобы карта не перерисовывалась на каждый сигнал GPS.
  const [posFixAt, setPosFixAt] = useState<number | null>(null);
  // Отсюда меряются расстояния «от вас»: только свежее место.
  const herePos = showMyLocation && posLostAt === null ? userPos : null;
  // Толчки за сутки — слой поверх мест (владелец 02.10).
  const { quakes, state: quakesState } = useMapQuakes();
  const [quakeHit, setQuakeHit] = useState<VedarMapQuake | null>(null);
  // Отчёт своей карты о себе (VedarMap.onDiagnostic). Собственная строка
  // карты стоит в её углу и накрыта плашкой тревог — скрин владельца 03.10:
  // «Своя карта не отрисовалась… — качаем заново» читалась обрывками.
  const [mapDiag, setMapDiag] = useState<string | null>(null);
  const [showSos, setShowSos] = useState(false);
  const [sosSending, setSosSending] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const { peers: meshPeers } = useMesh(showMyLocation && !!userPos, userPos);
  const proximityPlaces = useMemo(
    () => allRoutes.filter(r => r.locationType && r.locationType !== 'other'),
    [allRoutes],
  );
  const { nearbyPlace, dismiss: dismissProximity } = usePlaceProximity(
    showMyLocation ? userPos : null,
    proximityPlaces,
  );

  // Единый источник номеров — работает ВСЕГДА, офлайн (см. lib/safety/emergency-numbers.ts).
  // tel: ссылки работают через мобильную сеть, интернет НЕ нужен.
  const SOS_CONTACTS = EMERGENCY_NUMBERS;

  // Открыта карточка места — с карты, из списка или поиска (#4946).
  const openPlaceId = selectedPlaceId ?? vedarPlaceHit?.id ?? null;
  useEffect(() => {
    if (openPlaceId) funnelBeacon('tool_map_place', openPlaceId);
  }, [openPlaceId]);

  const selectedPlaceData = selectedPlaceId ? allRoutes.find(r => r.id === selectedPlaceId) ?? null : null;

  // Карточка в адресе — slug, если он уже есть в списке, иначе тот ref, по которому
  // страницу открыли. Закрыли карточку — параметра нет: чужое место не подставляем.
  const placeForUrl = useMemo(() => {
    if (selectedPlaceData) {
      const slug = selectedPlaceData.urlSlug;
      if (slug && isMapPlaceRef(slug)) return slug;
      return isMapPlaceRef(selectedPlaceData.id) ? selectedPlaceData.id : null;
    }
    if (!vedarPlaceHit) return null;
    const matched = allRoutes.find((r) => r.id === vedarPlaceHit.id);
    const slug = matched?.urlSlug;
    if (slug && isMapPlaceRef(slug)) return slug;
    if (address.place && vedarPlaceHit.id === focusPlace?.id) return address.place;
    return isMapPlaceRef(vedarPlaceHit.id) ? vedarPlaceHit.id : null;
  }, [selectedPlaceData, vedarPlaceHit, allRoutes, address.place, focusPlace]);

  const addressWrite = useMemo<MapAddressWrite>(() => ({
    q: searchQuery.trim(),
    kind: kindFromFilter(activeFilter),
    tours: withTours,
    top: top16Open,
    route: activeFilter === ON_ROUTE_FILTER,
    place: placeForUrl,
    at: view,
    sheet: mobileListOpen ? listSize : null,
  }), [searchQuery, activeFilter, withTours, top16Open, placeForUrl, view, mobileListOpen, listSize]);
  const addressWriteRef = useRef(addressWrite);
  addressWriteRef.current = addressWrite;

  // Без сети страница приходит из памяти телефона, собранной без параметров:
  // запрос, фильтр и место на карте читает из адреса сам телефон.
  const [barPlace, setBarPlace] = useState<string | null>(null);
  const addressPropRef = useRef(address);
  useEffect(() => {
    if (compact || !isEmptyMapAddress(addressPropRef.current)) return;
    const bar = mapAddressFromBar(window.location.search);
    if (isEmptyMapAddress(bar)) return;
    setActiveFilter(filterFromAddress(bar));
    setSearchQuery(bar.q);
    setWithTours(bar.tours);
    setTop16Open(bar.top);
    if (bar.sheet) { setListSize(bar.sheet); setMobileListOpen(true); }
    if (bar.at) { viewRef.current = bar.at; setView(bar.at); setUrlView(bar.at); }
    setBarPlace(bar.place);
  }, [compact]);

  // Параметры — replaceState, не pushState: «Назад» остаётся закрытием списка
  // (#4940), а не листанием фильтров. После «Назад» браузер возвращает адрес
  // записи под списком — пишем актуальный ещё раз, уже на неё.
  useEffect(() => {
    const search = buildMapAddressSearch(addressWriteRef.current, window.location.search);
    replaceMapAddress(search ? `/map?${search}` : '/map');
  }, [addressWrite]);
  useEffect(() => {
    const onPop = () => {
      const search = buildMapAddressSearch(addressWriteRef.current, window.location.search);
      replaceMapAddress(search ? `/map?${search}` : '/map');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const shareMap = useCallback(async () => {
    const path = mapSharePath(addressWriteRef.current);
    const outcome = await shareLink({ title: 'Карта Камчатки', url: `${window.location.origin}${path}` });
    setShareNote(shareOutcomeMessage(outcome));
  }, []);
  useEffect(() => {
    if (!shareNote) return;
    const t = setTimeout(() => setShareNote(null), 3000);
    return () => clearTimeout(t);
  }, [shareNote]);

  // Список и карточка места или толчка — один низ экрана: открылось одно, другое закрыто.
  const openMobileList = useCallback(() => {
    setSelectedPlaceId(null);
    setVedarPlaceHit(null);
    setQuakeHit(null);
    setListSize('half');
    setMobileListOpen(true);
  }, []);
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;
  const allRoutesRef = useRef(allRoutes);
  allRoutesRef.current = allRoutes;
  const openClusterList = useCallback((rawIds: string[]) => {
    const ids = toListIds(rawIds, allRoutesRef.current);
    if (ids.length === 0) {
      console.error('[map] места группы не нашлись в списке');
      return;
    }
    setSearchQuery('');
    setClusterIds(ids);
    // Широкий экран со связью: список группы — в левой панели, шторки там нет.
    if (!isOfflineRef.current && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches) {
      setSelectedPlaceId(null);
      setVedarPlaceHit(null);
      setQuakeHit(null);
      setDesktopPanelCollapsed(false);
      return;
    }
    openMobileList();
  }, [openMobileList]);
  const leaveCluster = useCallback(() => {
    setClusterIds(null);
    setSearchQuery('');
    setWithTours(false);
    setTop16Open(false);
    setActiveFilter('all');
    clearArea();
  }, [clearArea]);
  const closeMobileList = useCallback(() => setMobileListOpen(false), []);
  if (mobileListOpen && (selectedPlaceData || vedarPlaceHit || quakeHit)) setMobileListOpen(false);
  // Граница заповедника или парка (#5038): тап по земле внутри неё. Карточка
  // места или толчка важнее — территория уступает ей низ экрана.
  const areas = useProtectedAreas(overlays.protectedAreas && !compact);
  const areasShown = overlays.protectedAreas ? areas.data : null;
  const [areaHit, setAreaHit] = useState<ProtectedAreaInfo | null>(null);
  if (areaHit && (mobileListOpen || selectedPlaceData || vedarPlaceHit || quakeHit || !areasShown)) setAreaHit(null);
  const handleLandTap = useCallback((lat: number, lng: number) => {
    setAreaHit(areasShown ? protectedAreaAt(areasShown, lng, lat) : null);
  }, [areasShown]);
  const handleVedarLandTap = useCallback((p: { lat: number; lng: number }) => handleLandTap(p.lat, p.lng), [handleLandTap]);
  useBackToClose(mobileListOpen, closeMobileList, 'mapPlacesSheet');

  // Владелец 10.09: «никаких активностей маршрутов и туров на этой карте» —
  // /map зовёт /api/routes?kind=place, значит каждая точка здесь ЕСТЬ место
  // (locationType, при отсутствии типа — 'other', не «неизвестная сущность»).
  // Прежняя ветка «нет типа → это маршрут» открывала панель «Маршрут» со
  // ссылкой на /routes/[id] для id МЕСТА — тот же id, только не туда.
  const handleMarkerClick = useCallback((id: string) => {
    // Связь пропала или вернулась — карта сменилась, а карточка места одна.
    setVedarPlaceHit(null);
    setSelectedPlaceId(id);
  }, []);

  // Ref for throttling userPos updates — only update state if moved >10m
  const userPosRef = useRef<{ lat: number; lng: number } | null>(null);

  // GPS-трекинг — работает БЕЗ интернета!
  useEffect(() => {
    const geo = showMyLocation ? geolocationWatch() : null;
    if (!geo) return;
    // Включили снова — прежнее место старое, пока не пришло новое.
    setPosLostAt(lastFixAtRef.current);

    const watchId = geo.watchPosition(
      (pos) => {
        lastFixAtRef.current = Date.now();
        setPosFixAt(Math.floor(lastFixAtRef.current / 60_000) * 60_000);
        setPosLostAt(null);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const prev = userPosRef.current;
        // Only trigger re-render (and marker recalculation) if moved >10m
        if (!prev || haversineDistance(prev.lat, prev.lng, lat, lng) > 10) {
          userPosRef.current = { lat, lng };
          setUserPos({ lat, lng });
        }
      },
      () => setPosLostAt(lastFixAtRef.current),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );

    return () => geo.clearWatch(watchId);
  }, [showMyLocation]);

  // SOS-контакты захардкожены — НЕ зависят от IndexedDB, работают ВСЕГДА.
  // tel: ссылки работают через сотовую сеть, интернет НЕ нужен.

  // Фоновая массовая подгрузка зум 10 (~1600 тайлов, ~25 МБ) с
  // tile.openstreetmap.org — УБРАНА (владелец 28.08, M0-безопасность):
  // это ровно bulk prefetch, который политика OSM запрещает, и без спроса
  // человека. Тайлы зум 10 по-прежнему кэшируются — но только те, что
  // реально попали в видимую область при обычном просмотре карты
  // (см. public/sw.js, handleTileRequest).

  useEffect(() => {
    const load = async () => {
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      setIsOffline(offline);

      if (offline) {
        // Офлайн-режим: загружаем маршруты из IndexedDB
        try {
          const cached = await getAllOfflineRoutes();
          const points: RoutePoint[] = cached
            .filter((r) => r.lat != null && r.lng != null)
            .map((r): RoutePoint => ({
              id:           r.id,
              title:        r.title,
              locationType: r.locationType ?? 'other',
              activityType: r.activityType ?? null,
              lat:          r.lat,
              lng:          r.lng,
              description:  r.description ?? '',
              volcanoStatus: null,
              geometry:     r.geometry as MapMarkerGeometry | null ?? null,
              // Ограничения из скачанного пакета — ради них #836 и делался:
              // в поле без сети это единственный источник «дорога закрыта».
              // Закрытие точки — первым (#2079).
              restrictions:   withClosure(r.activeAlerts ?? [], r.isOpen),
              restrictionsAt: r.alertsAt ?? null,
              isRoute:        r.kind === 'route',
              aliases:        r.aliases ?? null,
            }));
          setAllRoutes(byPlaceName(points, (p) => p.title));
        } catch {
          // IndexedDB недоступен
        } finally {
          setLoading(false);
        }
        return;
      }

      // Онлайн-режим: обычный API
      try {
        const res = await fetch('/api/routes?hasCoords=true&limit=1500&sort=title&kind=place&brief=1');
        if (!res.ok) return;
        const data = await res.json();
        if (!data.success) return;
        const points: RoutePoint[] = (data.data ?? [])
          .filter((r: { lat: number | null; lng: number | null }) => r.lat != null && r.lng != null)
          .map((r: { id: string; title: string; locationType: string | null; activityType: string | null; lat: number; lng: number; description: string; volcanoStatus?: string | null; geometry?: MapMarkerGeometry | null; isOpen?: boolean | null; parkClosure?: string | null; onRoute?: boolean | null; urlSlug?: string | null; placeTours?: number | null; aliases?: string[] | null; imageUrl?: string | null; placeId?: string | null }) => ({
            id:           r.id,
            placeId:      r.placeId ?? null,
            title:         r.title,
            locationType:  r.locationType ?? 'other',
            activityType:  r.activityType ?? null,
            lat:           r.lat,
            lng:           r.lng,
            description:   r.description ?? '',
            volcanoStatus: r.volcanoStatus ?? null,
            geometry:      r.geometry ?? null,
            // Онлайн каталог отдаёт is_open точки (#2079): закрытая точка
            // получает «Закрыто» в попапе, как в скачанном пакете.
            restrictions:  withClosure([], r.isOpen),
            parkClosure:   r.parkClosure ?? null,
            onRoute:       r.onRoute ?? null,
            urlSlug:       r.urlSlug ?? null,
            placeTours:    r.placeTours ?? null,
            aliases:       r.aliases ?? null,
            // `size=card` — копия для плитки каталога; строке списка хватает 320 px.
            thumbUrl:      r.imageUrl ? photoSrc(r.imageUrl.replace(/\?size=card$/, ''), 320) : null,
          }));
        setAllRoutes(byPlaceName(points, (p) => p.title));
      } catch {
        // silent
      } finally {
        setLoading(false);
      }
    };

    load();

    // Слушаем смену статуса сети
    const handleOnline = () => { setIsOffline(false); load(); };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // «С маршрутом» без данных о маршрутах — не пустая карта, а «Все»: в
  // офлайн-кэше признака нет, а незнание не должно выглядеть как «мест нет»
  // (§4.0). Пока список грузится, выбор держится — слой карты сам несёт
  // признак из пакета.
  const onRouteKnown = allRoutes.some(r => r.onRoute === true);
  const filterNow = activeFilter === ON_ROUTE_FILTER && (isOffline || (!loading && !onRouteKnown))
    ? 'all'
    : activeFilter;

  const quakesMode = filterNow === QUAKES_FILTER && !top16Open;
  const byKind = useMemo(() =>
    filterNow === QUAKES_FILTER
      ? []
      : filterNow === 'all'
      ? allRoutes
      : filterNow === ON_ROUTE_FILTER
        ? allRoutes.filter(r => r.onRoute === true)
        : filterNow.startsWith('activity:')
          ? allRoutes.filter(r => r.activityType === filterNow.slice(9))
          : allRoutes.filter(r => placeMatchesFilter(r.locationType, filterNow)),
  [allRoutes, filterNow]);
  const top16Places = useMemo(() => {
    const bySlug = new Map(allRoutes.map((p) => [p.urlSlug, p] as const));
    return MCHS_TOP16_PLACES.flatMap((m) => bySlug.get(m.slug) ?? []);
  }, [allRoutes]);
  // Отбор один на список и на точки карты (#4941): «С турами» и «Топ-16 МЧС»
  // сужали только список, а на карте оставались все места. Числа туров не
  // прочитались ни у одного места — «С турами» не действует (§4.0).
  const withToursNow = withTours && allRoutes.some(hasTours);
  const beforeTours = top16Open ? top16Places : byKind;
  const filtered = useMemo(() => (withToursNow ? beforeTours.filter(hasTours) : beforeTours), [withToursNow, beforeTours]);
  const toursCount = useMemo(() => beforeTours.filter(hasTours).length, [beforeTours]);
  // Слой своей карты ни туров, ни «Топ-16» не знает — ему уходит список мест.
  // Списка ещё нет или не пришёл — без отбора: пустая карта сказала бы «мест нет».
  const layerOnly = useMemo(
    () => (allRoutes.length > 0 && (withToursNow || top16Open) ? filtered.map((p) => p.placeId ?? p.id) : null),
    [allRoutes, withToursNow, top16Open, filtered],
  );
  const layerKind = filterNow !== 'all' && filterNow !== QUAKES_FILTER && !top16Open && !filterNow.startsWith('activity:') ? filterNow : null;

  // Номер места в слое и в списке — разные (places.id и places.ark_id): без
  // перевода точка и строка не узнавали друг друга, а карточка по нажатию на
  // точку открывалась без описания и без закрытия из списка.
  const layerIdOf = useCallback((id: string) => allRoutes.find((p) => p.id === id)?.placeId ?? id, [allRoutes]);
  const listIdOf = useCallback((id: string) => allRoutes.find((p) => p.placeId === id)?.id ?? id, [allRoutes]);
  const handleLayerPlaceClick = useCallback((hit: VedarMapPlaceHit) => {
    setSelectedPlaceId(null);
    const id = listIdOf(hit.id);
    // В скачанном регионе номера места из слоя нет (он под прежним id), и без
    // этой сверки карточка осталась бы без скачанного «закрыто». То же имя в
    // той же точке — то же место.
    const same = allRoutes.some((p) => p.id === id) ? null : allRoutes.find((p) =>
      !p.isRoute && p.title === hit.name && haversineDistance(p.lat, p.lng, hit.lat, hit.lng) < SAME_PLACE_M);
    setVedarPlaceHit({ ...hit, id: same?.id ?? id });
  }, [listIdOf, allRoutes]);
  const handleLayerPlaceHover = useCallback((id: string | null) => setHoveredPlaceId(id === null ? null : listIdOf(id)), [listIdOf]);

  const countFor = useCallback((id: string) => {
    if (id === 'all') return allRoutes.length;
    if (id === ON_ROUTE_FILTER) return allRoutes.filter(r => r.onRoute === true).length;
    if (id === QUAKES_FILTER) return quakes.length;
    if (id.startsWith('activity:')) return allRoutes.filter(r => r.activityType === id.slice(9)).length;
    return allRoutes.filter(r => placeMatchesFilter(r.locationType, id)).length;
  }, [allRoutes, quakes]);

  // Список мест для левой панели и мобильной шторки. Есть запрос — ищем по всем
  // местам, а не внутри фильтра: названное место фильтр не прячет (27.12).
  const asTyped = asTypedQuery !== null && asTypedQuery === searchQuery;
  const found = useMemo(
    () => (searchQuery.trim() ? findMapPlaces(allRoutes, searchQuery, mapCategoryLabel, asTyped) : null),
    [allRoutes, searchQuery, asTyped],
  );
  // Часть карты сужает список, не точки: остальные точки за краем экрана, и
  // при сдвиге карта не должна оказаться пустой. Запрос ищет по всему краю.
  const queried = searchQuery.trim() !== '';
  const clusterOn = clusterIds !== null && !queried;
  const inArea = useCallback(
    <T extends { id: string }>(list: readonly T[]): T[] => (area.chosen ? list.filter((p) => area.chosen?.has(p.id)) : [...list]),
    [area.chosen],
  );
  const areaState: MapAreaState = {
    hereCount: !queried && !clusterOn && !quakesMode && area.here ? filtered.filter((p) => area.here?.has(p.id)).length : null,
    on: !queried && !clusterOn && area.chosen !== null,
    onTake: area.take,
    onClear: area.clear,
  };
  // Группа на карте сужает список сильнее части карты. Запрос ищет по всему краю.
  const inCluster = useCallback(
    <T extends { id: string }>(list: readonly T[]): T[] | null => {
      if (!clusterOn || !clusterIds) return null;
      const want = new Set(clusterIds);
      return list.filter((p) => want.has(p.id));
    },
    [clusterOn, clusterIds],
  );
  const clusterNote = useMemo(
    () => (clusterOn ? offersFirst(inCluster(filtered) ?? []).note : null),
    [clusterOn, inCluster, filtered],
  );
  const visibleListPlaces = useMemo<readonly RoutePoint[]>(() => {
    if (found) return found.hits.map(({ place, alias }) => (alias ? { ...place, foundAs: alias } : place));
    const grouped = inCluster(filtered);
    if (grouped) return offersFirst(grouped).list;
    return inArea(filtered);
  }, [filtered, found, inArea, inCluster]);

  const reading = found?.reading ?? null;
  const aliasesKnown = useMemo(() => allRoutes.some((r) => (r.aliases?.length ?? 0) > 0), [allRoutes]);
  const catalog = useMapCatalogSearch(reading?.text ?? searchQuery, isOffline, asTyped);
  const search = useMemo<MapSearchState>(() => ({
    reading,
    catalog,
    asTyped,
    aliasesKnown,
    onAsTyped: () => setAsTypedQuery(searchQuery),
    mark: reading === null ? searchQuery : reading.kind === 'typo' ? null : reading.text,
  }), [reading, catalog, asTyped, aliasesKnown, searchQuery]);

  const sheetPlaces = useMemo(
    () => (inCluster(beforeTours) ?? (found ? visibleListPlaces : inArea(beforeTours))).map((p) => ({ ...p, notice: p.restrictions?.[0] ?? p.parkClosure ?? null })),
    [found, visibleListPlaces, beforeTours, inArea, inCluster],
  );
  const savedIds = useLocalWishlistIds('place');
  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);
  const catalogPlaces = useMemo(
    () => allRoutes.map((p) => ({ ...p, notice: p.restrictions?.[0] ?? p.parkClosure ?? null })),
    [allRoutes],
  );
  const savedPlacePoints = useMemo(
    () => catalogPlaces.filter((p) => savedSet.has(p.id)).map((p) => ({ id: p.id, title: p.title, lat: p.lat, lng: p.lng })),
    [catalogPlaces, savedSet],
  );
  const reach = useMemo(() => placeReach(herePos), [herePos]);

  const categoryOptions = useMemo<MapCategoryOption[]>(() => {
    return LOCATION_FILTERS
      .filter((f) => f.id !== ON_ROUTE_FILTER && f.id !== 'all')
      .map((f): MapCategoryOption => (f.id === QUAKES_FILTER
        ? { id: f.id, label: 'Землетрясения за сутки', count: quakesState === 'failed' ? null : countFor(f.id), layer: true, pending: quakesState === 'loading' }
        : { id: f.id, label: f.label, count: countFor(f.id) }))
      .filter((c) => c.layer || c.count !== 0);
  }, [countFor, quakesState]);

  // Запрос — не фильтр: он ищет по всем местам и в счётчик фильтров не входит.
  const activeFilterCount = (top16Open || filterNow !== 'all' ? 1 : 0) + (withToursNow ? 1 : 0);

  const handleSelectPreset = useCallback((preset: 'on_route' | 'all' | 'top16') => {
    if (preset === 'top16') {
      setTop16Open((v) => !v);
      return;
    }
    setTop16Open(false);
    if (preset === 'all') { setWithTours(false); clearArea(); setClusterIds(null); }
    setActiveFilter(preset === 'on_route' ? ON_ROUTE_FILTER : 'all');
  }, [clearArea]);

  const handleSelectCategory = useCallback((catId: string) => {
    setTop16Open(false);
    setActiveFilter(catId);
  }, []);

  // Без связи — своя карта, если она скачана (01.01): до этого дня экран
  // всегда просил чужие тайлы, и скачанный регион на нём не показывался.
  // Участников группы своя карта не рисует — с ними остаётся запасная.
  const savedPacks = useSavedRegionPacks(isOffline, regionPacks);
  const savedOverview = savedPacks?.some((p) => p.region === OVERVIEW_ID) ?? false;
  const ownMapOn = vedarReady && (!isOffline || (savedOverview && meshPeers.size === 0));
  // Открывается там, где скачано подробно; обзор края — когда подробного нет.
  const savedView = useMemo(() => {
    const near = (savedPacks ?? []).filter((p) => p.region !== OVERVIEW_ID);
    const [lat, lng] = MAP_CENTER;
    const at = near.find(({ bbox: b }) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east);
    if (at) return { center: MAP_CENTER, zoom: MAP_ZOOM_ONLINE };
    if (near.length === 0) return { center: OVERVIEW_CENTER, zoom: OVERVIEW_ZOOM };
    const b = near[0].bbox;
    return { center: [(b.south + b.north) / 2, (b.west + b.east) / 2] as [number, number], zoom: MAP_ZOOM_ONLINE };
  }, [savedPacks]);

  const handleFocusPanelPlace = useCallback((pt: MapPanelPlace) => {
    setMobileListOpen(false);
    // Ждать карту остаётся последнему выбору, а не прежнему.
    pendingCenterRef.current = null;
    if (ownMapOn) {
      setSelectedPlaceId(null);
      setVedarPlaceHit({ id: pt.id, name: pt.title, kind: pt.locationType, lat: pt.lat, lng: pt.lng });
      const h = mapHandleRef.current;
      if (h) h.centerOn?.(pt.lat, pt.lng, PLACE_FOCUS_ZOOM);
      else pendingCenterRef.current = { lat: pt.lat, lng: pt.lng };
    } else {
      setVedarPlaceHit(null);
      setSelectedPlaceId(pt.id);
      if (isOffline) setOfflineFocus([pt.lat, pt.lng]);
      // Запасная карта в сети: без этого карточка открывалась, а карта стояла (#4935).
      else if (leafletZoomRef.current) leafletZoomRef.current.centerOn(pt.lat, pt.lng, PLACE_FOCUS_ZOOM_LEAFLET);
      else pendingCenterRef.current = { lat: pt.lat, lng: pt.lng };
    }
  }, [ownMapOn, isOffline]);

  // Находку фильтр прятать не должен: он снимается, если места в нём нет.
  const handlePickFound = useCallback((pt: MapPanelPlace) => {
    setSearchOpen(false);
    if (!filtered.some((p) => p.id === pt.id)) handleSelectPreset('all');
    setRecentPlaces(addRecentPlace(readRecentPlaces(), pt));
    handleFocusPanelPlace(pt);
  }, [filtered, handleSelectPreset, handleFocusPanelPlace]);

  // Место из адреса, прочитанного телефоном: список уже пришёл — открываем карточку.
  useEffect(() => {
    if (barPlace === null || allRoutes.length === 0) return;
    setBarPlace(null);
    const pt = allRoutes.find((p) => p.urlSlug === barPlace || p.id === barPlace);
    if (pt) handleFocusPanelPlace(pt);
    else setShareNote('Места из ссылки нет в сохранённом списке');
  }, [barPlace, allRoutes, handleFocusPanelPlace]);

  const showSearch = useCallback(() => {
    setRecentPlaces(readRecentPlaces());
    setSearchOpen(true);
    setMobileFiltersOpen(false);
    // Карточка прежнего места закрывала бы низ находок.
    setSelectedPlaceId(null);
    setVedarPlaceHit(null);
  }, []);
  // Недавнее место могли слить или скрыть — показываем только то, что на карте.
  const searchStart = useMemo<MapSearchStartProps>(() => {
    const byId = new Map(allRoutes.map((p) => [p.id, p]));
    return {
      recent: recentPlaces.flatMap((r) => { const p = byId.get(r.id); return p ? [{ id: p.id, title: p.title }] : []; }),
      kinds: SEARCH_KINDS.map((k) => ({ ...k, count: countFor(k.id) })).filter((k) => k.count > 0),
      near: reach.fromMe ? allRoutes.map((place) => ({ place, m: reach.metres(place) })).sort((a, b) => a.m - b.m).slice(0, 3)
        .map(({ place, m }) => ({ place, distance: formatDistanceLabel(m) })) : null,
      onPickRecent: (id) => { const p = byId.get(id); if (p) handlePickFound(p); },
      onRemoveRecent: (id) => setRecentPlaces(removeRecentPlace(readRecentPlaces(), id)),
      onPickKind: (id) => { handleSelectCategory(id); setSearchOpen(false); openMobileList(); },
      onPick: handlePickFound,
    };
  }, [allRoutes, recentPlaces, countFor, reach, handlePickFound, handleSelectCategory]);

  const mobilePresets = useMemo(
    () => formatPresetLabels({ onRoute: countFor(ON_ROUTE_FILTER), all: allRoutes.length, loading }),
    [countFor, allRoutes.length, loading],
  );

  // Маркеры пиров меш-сети (другие устройства в группе)
  const peerMarkers = useMemo(() =>
    Array.from(meshPeers.values())
      .filter((p) => p.position != null)
      .map((p) => {
        const minAgo = Math.floor((Date.now() - p.lastSeen) / 60000);
        const label = minAgo < 1 ? 'только что' : `${minAgo} мин назад`;
        return {
          id: `peer-${p.deviceId}`,
          coords: [p.position!.lat, p.position!.lng] as [number, number],
          title: 'Участник группы',
          description: label,
          color: 'cyan',
          type: MarkerType.POI,
          suppressBalloon: false,
        };
      }),
  [meshPeers]);

  // Маркеры с расстояниями (в офлайн-режиме)
  const mapMarkers = useMemo(() => filtered.map(r => {
    const baseColor = r.locationType === 'volcano' && r.volcanoStatus
      ? (VOLCANO_STATUS_COLOR[r.volcanoStatus] ?? PLACE_KIND_COLOR.volcano)
      : (PLACE_KIND_COLOR[r.locationType ?? 'other'] ?? PLACE_KIND_COLOR.other);
    const color = (filterNow === 'activity:esoteric' && r.activityType === 'esoteric')
      ? 'purple'
      : baseColor;

    // Расстояние от пользователя (если известно)
    const dist = herePos ? haversineDistance(herePos.lat, herePos.lng, r.lat, r.lng) : null;
    // Обрезка по слову и с многоточием: `slice` рвал слово («дно илис»), и
    // обрывок читался как полный текст — см. lib/text/clip-at-word.
    const firstLine = r.description.split('\n')[0];
    const desc = dist !== null
      ? `${formatDistance(dist)} · ${clipAtWord(firstLine, 80)}`
      : clipAtWord(firstLine, 120);

    return {
      id:          r.id,
      coords:      [r.lat, r.lng] as [number, number],
      title:       r.title,
      description: desc,
      // Ограничения (дорога закрыта, пропускной режим, пожар) — в попап
      // отдельным блоком. В офлайне приходят из скачанного пакета (#836).
      restrictions:   r.parkClosure ? [...(r.restrictions ?? []), r.parkClosure] : r.restrictions ?? undefined,
      restrictionsAt: r.restrictionsAt ?? null,
      color,
      href:        `/routes/${r.id}`,
      type:        MarkerType.TOUR,
      category:    r.locationType ?? 'other',
      geometry:    styleGeometry(r.geometry),
      // В офлайне: показываем балун (без suppressBalloon) — человек должен видеть описание точки без клика на маршрут-страницу (нет интернета)
      suppressBalloon: false,
      saved: savedSet.has(r.id),
    };
  }), [filtered, filterNow, herePos, savedSet]);

  // Stable merged marker array — memoized so LeafletMap's useEffect doesn't
  // fire (and destroy+recreate the map) when _MapPageClient re-renders for
  // reasons unrelated to marker content (e.g. GPS ticks from useGeofence).
  const allMarkers = useMemo(() => [...mapMarkers, ...peerMarkers], [mapMarkers, peerMarkers]);

  const closurePoints = useMemo<MapOverlayPoint[]>(() => {
    return allRoutes
      .filter((r) => (r.restrictions && r.restrictions.length > 0) || r.parkClosure)
      .map((r) => ({
        id: r.id,
        title: r.title,
        lat: r.lat,
        lng: r.lng,
        slug: r.urlSlug ?? undefined,
        reason: r.restrictions?.[0] ?? r.parkClosure ?? undefined,
        closure: r.restrictions && r.restrictions.length > 0 ? 'place' : 'park',
      }));
  }, [allRoutes]);

  const top16Points = useMemo<MapOverlayPoint[]>(() => {
    const slugSet = new Set(MCHS_TOP16_PLACES.map((p) => p.slug));
    return allRoutes
      .filter((r) => Boolean(r.urlSlug && slugSet.has(r.urlSlug)))
      .map((r) => ({
        id: r.id,
        title: r.title,
        lat: r.lat,
        lng: r.lng,
        slug: r.urlSlug ?? undefined,
      }));
  }, [allRoutes]);

  const showEarthquakesOverlay = overlays.earthquakes || quakesMode;

  // Открыт список — полоса безопасности лежит на карте плашками, и карта занимает её место.
  const mapHeight = mobileListOpen ? `calc(${FULL_BLEED_MAP_HEIGHT} + ${MAP_SAFETY_STRIP_PX}px)` : FULL_BLEED_MAP_HEIGHT;
  /** Над открытым списком: его высота плюс выступ контейнера карты ниже экрана. */
  const aboveList = (gap: number) => `calc(${listHeight + gap}px + var(--sheet-overhang, 0px))`;

  // Один список на оба экрана карты — с сетью и без неё (#4932).
  const placesSheet = !compact && mobileListOpen && (
    <MobilePlacesSheet
      places={sheetPlaces}
      search={search}
      start={searchStart}
      routesKnown={!isOffline}
      anyWidth={isOffline}
      onSearchFocus={() => setRecentPlaces(readRecentPlaces())}
      allCount={allRoutes.length}
      onRouteCount={countFor(ON_ROUTE_FILTER)}
      loading={loading}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      activeFilter={filterNow}
      top16Active={top16Open}
      withTours={withToursNow}
      onWithTours={setWithTours}
      area={areaState}
      group={clusterOn ? { onClear: leaveCluster } : null}
      categoryOptions={categoryOptions}
      onSelectPreset={handleSelectPreset}
      onSelectCategory={handleSelectCategory}
      reach={reach}
      catalog={catalogPlaces}
      onPick={handlePickFound}
      onClose={closeMobileList}
      size={listSize}
      onSize={setListSize}
      onHeight={setListHeight}
    />
  );

  // Карточка места с нашей карты — одна на экран со связью и без неё.
  const vedarMatchedRoute = vedarPlaceHit
    ? allRoutes.find((r) => r.id === vedarPlaceHit.id) ?? null
    : null;
  const vedarPlaceSheet = vedarPlaceHit && (
    <PlaceMapSheet
      initialData={{
        id: vedarPlaceHit.id,
        title: vedarPlaceHit.name ?? 'Место',
        locationType: vedarPlaceHit.kind,
        lat: vedarPlaceHit.lat,
        lng: vedarPlaceHit.lng,
        description: vedarMatchedRoute?.description ?? '',
        urlSlug: vedarMatchedRoute?.urlSlug ?? null,
        restrictions: vedarMatchedRoute?.restrictions,
        restrictionsAt: vedarMatchedRoute?.restrictionsAt,
        parkClosure: vedarMatchedRoute?.parkClosure,
      }}
      userPos={userPos}
      isOffline={isOffline}
      regionalAlertCount={regionalAlertCount}
      onClose={() => setVedarPlaceHit(null)}
      distLabel={herePos ? formatDistanceLabel(haversineDistance(herePos.lat, herePos.lng, vedarPlaceHit.lat, vedarPlaceHit.lng)) : null}
    />
  );

  // Отклик на «Поделиться» — один на карту со связью и без неё.
  const shareNoteLine = shareNote && (
      <p
        role="status"
        className="fixed left-1/2 top-[4.5rem] z-[720] -translate-x-1/2 max-w-[18rem] rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-center text-xs text-[var(--text-primary)] shadow-md"
      >
        {shareNote}
      </p>
    );

  // ── ОФЛАЙН-РЕЖИМ ──────────────────────────────────────────────────
  if (isOffline) {
    // Между полосой «Офлайн» и нижним меню: экран во весь телефон прятал
    // меню, а полоса ложилась на его верхнюю строку (28.12).
    return (
      <div
        className="fixed inset-x-0 z-50 bg-black"
        style={{ top: 'var(--offline-bar-h, 0px)', bottom: compact ? 0 : 'var(--bottom-nav-h, 0px)' }}
      >
        {shareNoteLine}
        {/* Офлайн-баннер сверху */}
        <div className="absolute top-0 left-0 right-0 z-[500] px-3 pt-3">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/60  border border-amber-500/40 text-amber-300 text-sm">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span className="font-medium">Офлайн</span>
            <span className="text-amber-300/60">·</span>
            {/* Ноль — это «не скачано», а не «мест в крае нет» (§4.0). */}
            <span>{loading ? '…' : allRoutes.length > 0 ? `Точек: ${allRoutes.length}` : savedOverview ? 'карта сохранена' : 'не скачано'}</span>
            {/* Кнопка GPS-позиции — не в узком входе: там геолокации нет. */}
            {!compact && <button
              onClick={() => setShowMyLocation(!showMyLocation)}
              className={`ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                showMyLocation
                  ? 'bg-[var(--ocean)] text-white'
                  : 'bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:bg-[var(--bg-card)]'
              }`}
            >
              <Navigation className="w-3.5 h-3.5" />
              {showMyLocation ? 'GPS ON' : 'GPS'}
            </button>}
            <button
              type="button"
              onClick={() => { void shareMap(); }}
              aria-label="Поделиться картой"
              className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg text-current"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Кнопка «Скачать регионы» — доступ к офлайн-управлению. Не в узком
            входе: офлайн-пакеты — полевой контур (docs/CHAT_MINIAPPS_PLAN.md §14). */}
        {/* Открыт список мест — SOS остаётся над его затемнением. */}
        <div ref={offlineTopRef} className={`absolute top-16 right-3 ${mobileListOpen ? 'z-[690]' : 'z-[500]'} flex flex-col items-end gap-2`}>
          {/* Та же кнопка, что в шапке. Шапки на этом экране нет, и до 28.12
              SOS на карте без связи не было вовсе. */}
          <EmergencyAction light onOfflineFallback={() => setShowSos(true)} />
          {!compact && !mobileListOpen && <a
            href="/offline/manage"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-black/60  border border-white/20 text-white text-xs font-medium hover:bg-black/80 transition-all"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Скачать
          </a>}
          {ownMapOn && !mobileListOpen && (
            <div className="flex flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]">
              <button type="button" onClick={handleZoomIn} aria-label="Приблизить" className="flex h-11 w-11 items-center justify-center border-b border-[var(--border)]">
                <Plus className="w-5 h-5" aria-hidden="true" />
              </button>
              <button type="button" onClick={handleZoomOut} aria-label="Отдалить" className="flex h-11 w-11 items-center justify-center">
                <Minus className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Карта на весь экран */}
        <MapErrorBoundary>
        {savedPacks === null && vedarReady ? (
          <div className="h-full w-full bg-[var(--bg-hover)]" />
        ) : ownMapOn && overviewSource.state === 'ready' ? (
          <VedarMap
            overviewEdges={!compact}
            theme={isDark ? 'dark' : 'light'}
            sources={{
              terrainUrl: overviewSource.terrainUrl,
              contoursUrl: overviewSource.contoursUrl,
              terrainMaxZoom: overviewSource.terrainMaxZoom,
              glyphsUrl: overviewSource.glyphsUrl,
              glyphsFont: overviewSource.glyphsFont,
              osmUrls: overviewSource.osmUrls,
              vectorUrl: overviewSource.vectorUrl,
              placesUrl: overviewSource.placesUrl,
              oceanUrl: overviewSource.oceanUrl,
              attribution: '© Copernicus DEM (ESA)',
            }}
            center={offlineFocus ?? viewCenter ?? savedView.center}
            zoom={offlineFocus ? PLACE_FOCUS_ZOOM : viewCenter ? vedarZoom : savedView.zoom}
            height="100%"
            showUserLocation={showMyLocation}
            bottomInset={offlineBottomInset}
            positionNoteOutside={userPos !== null}
            showZoomButtons={false}
            // Только сохранённые: за остальными без связи ходить некуда.
            packs={savedPacks ?? []}
            baseRegion={OVERVIEW_ID}
            onPlaceClick={handleLayerPlaceClick}
            onControls={handleMapControls}
            clusterPlaces
            onClusterPlaces={compact ? undefined : openClusterList}
            protectedAreas={areasShown}
            onMapClick={handleVedarLandTap}
            savedPlacePoints={savedPlacePoints}
            placesFilter={layerKind}
            placesOnly={layerOnly}
            placesVisible={!quakesMode}
            onDiagnostic={setMapDiag}
            onUnavailable={setVedarFailure}
            diagnosticOutside
            attributionOutside
          />
        ) : (
          <LeafletMap
            center={offlineFocus ?? viewCenter ?? MAP_CENTER}
            zoom={offlineFocus ? PLACE_FOCUS_ZOOM_LEAFLET : viewCenter ? leafletZoom : MAP_ZOOM_ONLINE}
            keepView={(offlineFocus ?? viewCenter) !== null}
            markers={allMarkers}
            height="100%"
            onMarkerClick={handleMarkerClick}
            onClusterPlaces={compact ? undefined : openClusterList}
            onZoomHandle={handleLeafletZoom}
            builtInZoom
            showUserLocation={showMyLocation}
            locationPriority="highAccuracy"
            className="bg-black"
            // Верх занят баннером и «Скачать», низ — полосой фильтров во всю
            // ширину: «+/−» — ниже баннера, подпись OpenStreetMap — в верхний
            // левый угол под ним (ODbL требует, чтобы её было видно).
            topInset={offlineTopInset}
            attributionPosition="topleft"
            // Границы заповедников: файл в прекэше, связь им не нужна (#5038).
            protectedAreas={areasShown}
            onMapClick={handleLandTap}
            // Плашка об отказе геолокации — над полосой фильтров.
            bottomInset={offlineBottomInset}
            positionNoteOutside={userPos !== null}
          />
        )}
        </MapErrorBoundary>

        {/* Раскрыта панель 112 — правило входа ей не мешает. */}
        {areaHit && areasShown && !showSos && (
          <ProtectedAreaCard area={areaHit} asOf={areasShown.asOf} onClose={() => setAreaHit(null)} bottomPx={offlineBottomInset + 8} />
        )}

        {/* Фильтры — снизу, поверх карты, крупные для перчаток */}
        <div ref={offlineBottomRef} className="absolute bottom-0 left-0 right-0 z-[500]">
          <div className="bg-black/60  border-t border-white/10 px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {/* Меню «Слои» без связи нет, а чего на слое не хватает, сказать надо. */}
            {areasShown && <p className="text-xs leading-snug text-white mb-2">Пунктир — заповедники и парки. {AREAS_GAPS_RU}</p>}
            {ownMapOn && mapDiag && <div role="status" className="text-xs leading-snug text-white mb-2"><MapStatusNote diag={mapDiag} isOffline /></div>}
            {ownMapOn && <p className="text-xs leading-tight text-white/70 mb-2">{VEDAR_ATTRIBUTION}</p>}
            <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-1">
              {!compact && allRoutes.length > 0 && (
                <button
                  type="button"
                  onClick={openMobileList}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold whitespace-nowrap min-h-[44px] bg-[var(--bg-card)] text-[var(--accent)] border border-[var(--border)]"
                >
                  <Search className="w-4 h-4" aria-hidden="true" />
                  Найти место
                </button>
              )}
              {OFFLINE_FILTERS.map(f => {
                const cnt = countFor(f.id);
                // Списка мест в телефоне нет, а на своей карте они есть — «Все 0» врало бы.
                if (cnt === 0 && (f.id !== 'all' || ownMapOn)) return null;
                const Icon = f.icon;
                return (
                  <button
                    key={f.id}
                    onClick={() => setActiveFilter(f.id)}
                    className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold whitespace-nowrap transition-all min-h-[44px] ${
                      filterNow === f.id
                        ? 'bg-[var(--accent)] text-[var(--on-accent)] shadow-lg shadow-[var(--accent)]/30'
                        : 'bg-[var(--bg-hover)] text-[var(--text-primary)] hover:bg-[var(--bg-card)] border border-[var(--border)]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {f.label}
                    {/* Число — цветом чипа, отличие начертанием: text-white/40
                        на светлой подложке чипа не читалось вовсе. */}
                    <span className="text-xs font-normal tabular-nums">
                      {loading ? '…' : cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* GPS-координаты пользователя */}
        {userPos && showMyLocation && (
          // Над нижней полосой: на ней координаты ложились на подпись и не читались.
          <div data-testid="offline-my-coords" style={{ bottom: offlineBottomInset + 8 }} className="absolute left-3 z-[500] bg-black/80 border border-white/20 rounded-lg px-3 py-1.5">
            <p className="text-xs text-white">{posLostAt === null ? 'Вы здесь' : `Место на ${fixTimeWords(posLostAt)}, сейчас не определено`}</p>
            <p className="text-xs text-white font-mono">{userPos.lat.toFixed(4)}, {userPos.lng.toFixed(4)}</p>
          </div>
        )}

        {/* SOS-панель — экстренные номера (tel: ссылки работают без интернета!) */}
        {showSos && (
          // Не выше экрана: на 360×640 координаты и звонок 112 уходили за верхний
          // край. На телефоне стоймя номера прокручиваются, а отправка и SMS на виду.
          // Фон сплошной: сквозь прозрачный проступали надписи карты.
          <div className="absolute bottom-2 left-3 right-3 z-[500] max-h-[calc(100%-1rem)] overflow-y-auto flex flex-col rounded-xl bg-black border border-red-500/40 shadow-2xl shadow-red-900/20">
            <div className="px-4 pt-4 flex-1 min-h-48 overflow-y-auto">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-white font-bold text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--danger)]" /> Экстренные номера
                </h3>
                <button
                  onClick={() => setShowSos(false)}
                  className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {/* Координаты */}
              {userPos && (
                <div className="mb-3 px-3 py-2 rounded-lg bg-white/5 border border-white/10">
                  <p className="text-[10px] text-white/40 uppercase tracking-wider mb-1">Ваши координаты</p>
                  <p className="text-sm text-white font-mono">{userPos.lat.toFixed(4)}, {userPos.lng.toFixed(4)}</p>
                  {posFixAt !== null && (
                    <p className="text-xs text-white mt-1">
                      Определены {fixTimeWords(posFixAt)}{herePos === null ? '. Сейчас GPS места не даёт' : ''}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2">
                {SOS_CONTACTS.map((c) => (
                  <a
                    key={c.phone}
                    href={`tel:${c.phone.replace(/\s/g, '')}`}
                    className="flex items-center gap-3 p-3 rounded-lg border border-[var(--border)] hover:bg-[var(--bg-hover)] transition-all active:bg-[var(--bg-card)]"
                  >
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--danger) 20%, transparent)' }}>
                      <Phone className="w-4 h-4 text-[var(--danger)]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-medium truncate">{c.name}</p>
                      <p className="text-white/40 text-xs">{c.type}</p>
                    </div>
                    <span className="text-white font-bold text-sm font-mono flex-shrink-0">{c.phone}</span>
                  </a>
                ))}
              </div>
            </div>

            <div className="px-4 pb-4 shrink-0">
              {/* Кнопка: отправить координаты в Telegram */}
              <button
                onClick={async () => {
                  if (sosSending !== 'idle') return;
                  setSosSending('sending');
                  try {
                    const res = await fetch('/api/safety/sos', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        lat: userPos?.lat,
                        lng: userPos?.lng,
                      }),
                    });
                    if (res.ok) setSosSending('sent');
                    else setSosSending('error');
                  } catch {
                    setSosSending('error');
                  }
                }}
                className={`w-full mt-3 flex items-center justify-center gap-2 py-3 rounded-lg font-semibold text-sm transition-all ${
                  sosSending === 'sent'
                    ? 'bg-[var(--success)] text-white'
                    : sosSending === 'error'
                    ? 'bg-[var(--warning)] text-white'
                    : 'bg-[var(--danger)] text-[var(--on-danger)] hover:opacity-90 active:opacity-80'
                }`}
              >
                {sosSending === 'sending' && <Loader2 className="w-4 h-4 animate-spin" />}
                {sosSending === 'sent' && <CheckCircle className="w-4 h-4" />}
                {sosSending === 'idle' && <><MapPin size={14} className="inline mr-1" />Отправить координаты</>}
                {sosSending === 'sending' && 'Отправляю...'}
                {sosSending === 'sent' && <><CheckCircle size={14} className="inline mr-1" />Координаты отправлены</>}
                {sosSending === 'error' && <><AlertTriangle size={14} className="inline mr-1" />Ошибка — позвоните 112</>}
              </button>

              {/* SMS с координатами (работает без интернета).
                  112 официально принимает SMS во всех сетях РФ — раньше здесь
                  стоял плейсхолдер +79000000000, сигнал уходил в никуда. */}
              {userPos && (
                <a
                  href={mapSosSmsHref({ ...userPos, at: posFixAt, current: herePos !== null })}
                  className="w-full mt-2 flex items-center justify-center gap-2 py-3 rounded-lg bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--text-primary)] dark:text-white font-semibold text-sm hover:bg-[var(--bg-card)] transition-all"
                >
                  SMS с координатами (без интернета)
                </a>
              )}
              <p className="text-[10px] text-white/30 mt-3 text-center">
                Звонки работают без интернета · GPS определяет ваши координаты
              </p>
            </div>
          </div>
        )}

        {placesSheet}

        {/* PlaceMapSheet — offline mode */}
        {selectedPlaceData && (
          <PlaceMapSheet
            initialData={{
              id: selectedPlaceData.id,
              title: selectedPlaceData.title,
              locationType: selectedPlaceData.locationType,
              lat: selectedPlaceData.lat,
              lng: selectedPlaceData.lng,
              description: selectedPlaceData.description,
              urlSlug: selectedPlaceData.urlSlug,
              // Закрытия из скачанного региона: без связи узнать о них больше неоткуда.
              restrictions: selectedPlaceData.restrictions,
              restrictionsAt: selectedPlaceData.restrictionsAt,
              parkClosure: selectedPlaceData.parkClosure,
            }}
            userPos={userPos}
            isOffline={true}
            onClose={() => setSelectedPlaceId(null)}
            distLabel={herePos ? formatDistanceLabel(haversineDistance(herePos.lat, herePos.lng, selectedPlaceData.lat, selectedPlaceData.lng)) : null}
          />
        )}

        {vedarPlaceSheet}

        {/* Геофенс и отчёт у точки — вне узкого входа: там геолокации нет. */}
        {!compact && <MapGeofenceAlerts nearbyPlace={nearbyPlace} userPos={userPos} onDismiss={dismissProximity} />}

        {!compact && <BottomNav activePath="/map" />}
      </div>
    );
  }

  // ── ОНЛАЙН-РЕЖИМ ──────────────────────────────────────────────────
  return (
    <div className="min-h-screen">
      {shareNoteLine}
      {/* Шапка с «SOS · 112» и полоса безопасности закреплены вместе — видны и
          нажимаются и при прокрутке к списку мест под картой, как на /places. */}
      <div className={compact ? 'contents' : 'sticky top-0 z-[700]'} data-testid={compact ? undefined : 'map-pinned-top'}>
      {/* Header — SOS · 112 и палитра шапки без изменений */}
      <header className={`relative z-[700] bg-[var(--header-bg)] text-[var(--on-header)] ${compact ? 'sticky top-0' : ''}`}>
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 py-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="flex min-w-0 items-center gap-3 justify-self-start">
            <Link href="/" aria-label="Ведар — на главную" className="flex min-h-[44px] items-center text-[var(--on-header)] no-underline">
              <Logo size={28} mono className="shrink-0" />
              <span
                className="ml-2 flex min-w-0 flex-col overflow-hidden leading-none md:flex-row md:items-baseline md:gap-1"
                style={{ fontFamily: 'var(--font-playfair)', fontWeight: 600 }}
              >
                <span className="truncate" style={{ fontSize: 16 }}>Ведар</span>
                <span className="truncate text-[11px] md:text-[16px] hidden min-[440px]:inline md:inline" style={{ fontWeight: 500 }}>Камчатка</span>
              </span>
            </Link>
            {/* Ровно один <h1> в SSR HTML /map (на мобилке sr-only, на sm+ видимый) */}
            <h1
              className="sr-only sm:not-sr-only sm:text-base sm:font-semibold"
              style={{ fontFamily: 'var(--font-playfair)' }}
            >
              Карта Камчатки
            </h1>
          </div>
          {compact ? <span aria-hidden /> : (
            <nav aria-label="Разделы сайта" className="hidden items-center gap-0.5 xl:flex" style={{ gridColumn: 2 }}>
              {HEADER_NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.href === '/map' ? 'page' : undefined}
                  className={`inline-flex min-h-[44px] items-center rounded-full px-2.5 text-sm font-medium text-[var(--on-header)] no-underline transition-colors hover:bg-white/10 hover:no-underline ${item.href === '/map' ? 'underline decoration-2 underline-offset-8 hover:underline' : ''}`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="flex items-center gap-1 justify-self-end sm:gap-3" style={{ gridColumn: 3 }}>
            <EmergencyAction light onOfflineFallback={() => setShowSos(true)} />
            <button onClick={toggleTheme} className="w-11 h-11 flex items-center justify-center rounded-full text-[var(--on-header)] hover:bg-white/10 transition-colors" aria-label="Переключить тему">
              {isDark ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            {!compact && <Link href="/profile" className="w-11 h-11 flex items-center justify-center rounded-full text-[var(--on-header)] hover:bg-white/10 transition-colors" aria-label="Личный кабинет">
              <User size={20} />
            </Link>}
            {!compact && <Link href="/menu" className="hidden w-11 h-11 md:flex items-center justify-center rounded-full text-[var(--on-header)] hover:bg-white/10 transition-colors" aria-label="Ещё — все разделы">
              <Menu size={20} />
            </Link>}
          </div>
        </div>
      </header>

      {/* Узкий вход (мини-приложение MAX): прежний компактный режим без изменений */}
      {compact && <EmergencyMiniAppLine />}

      {/* Полоса безопасности 48 px под шапкой для /map v2 (без перекрытий) */}
      {!compact && (
        <MapSafetyStrip
          defaultOpen={openSafety}
          onAlertCountChange={setRegionalAlertCount}
          overMap={mobileListOpen ? (listSize === 'full' ? 'hidden' : 'float') : null}
        />
      )}
      </div>

      <main>
        {compact ? (
          <>
            {/* Фильтры узкого входа /map/compact */}
            <div className="relative z-[600] px-4 sm:px-6 xl:px-8 2xl:px-10 py-2 md:py-3 overflow-x-auto scrollbar-hide bg-[var(--bg-primary)]">
              <div className="mx-auto w-full max-w-[1840px] flex flex-nowrap md:flex-wrap gap-2 pb-1 md:pb-0">
                {LOCATION_FILTERS.map((f) => {
                  const cnt = countFor(f.id);
                  if (f.id !== 'all' && cnt === 0) return null;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setActiveFilter(f.id)}
                      className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap shrink-0 ${
                        filterNow === f.id
                          ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                          : 'bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border)]'
                      }`}
                    >
                      {f.label}
                      <span className="ml-1 text-xs font-normal tabular-nums">
                        {loading ? '…' : cnt}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="relative z-[600] px-4 pb-2">
              <MapThreatChip bar defaultOpen={openSafety} />
            </div>

            <div className="mx-auto w-full max-w-[1920px] px-4 pb-4 sm:px-6 xl:px-8 2xl:px-10">
              <div className="relative rounded-lg overflow-hidden border border-[var(--border)]">
                <MapErrorBoundary>
                  {vedarReady ? (
                    <IdleMount placeholder={MAP_PLACEHOLDER}>
                      <VedarMap
                        overviewEdges={!compact}
                        theme={isDark ? 'dark' : 'light'}
                        sources={overviewSource.state === 'ready' ? {
                          terrainUrl: overviewSource.terrainUrl,
                          contoursUrl: overviewSource.contoursUrl,
                          terrainMaxZoom: overviewSource.terrainMaxZoom,
                          glyphsUrl: overviewSource.glyphsUrl,
                          glyphsFont: overviewSource.glyphsFont,
                          osmUrls: overviewSource.osmUrls,
                          vectorUrl: overviewSource.vectorUrl,
                          placesUrl: overviewSource.placesUrl,
                          oceanUrl: overviewSource.oceanUrl,
                          attribution: '© Copernicus DEM (ESA)',
                        } : null}
                        center={viewCenter ?? OVERVIEW_CENTER}
                        zoom={vedarZoom}
                        height={COMPACT_MAP_HEIGHT}
                        showUserLocation={false}
                        packs={regionPacks}
                        baseRegion={OVERVIEW_ID}
                        onPlaceClick={handleLayerPlaceClick}
                        onControls={handleMapControls}
                        quakes={quakesMode ? quakes : undefined}
                        onQuakeClick={setQuakeHit}
                        placesFilter={layerKind}
                      placesOnly={layerOnly}
                        placesVisible={!quakesMode}
                        savedPlacePoints={savedPlacePoints}
                        onDiagnostic={setMapDiag}
                        onUnavailable={setVedarFailure}
                        diagnosticOutside
                        attributionOutside
                      />
                    </IdleMount>
                  ) : (
                    <LeafletMap
                      center={viewCenter ?? OVERVIEW_CENTER}
                      zoom={leafletZoom}
                      keepView={keepCamera}
                      markers={allMarkers}
                      height={COMPACT_MAP_HEIGHT}
                      onMarkerClick={handleMarkerClick}
                      showUserLocation={false}
                      locationPriority="highAccuracy"
                      topInset={gpsButtonInset}
                      bottomInset={counterInset}
                    />
                  )}
                </MapErrorBoundary>

                <div className="absolute top-3 left-16 right-16 z-[500] flex flex-col items-start gap-2">
                  <MapFocusNotice focus={focus} />
                  <MapFallbackNotice reason={vedarFailure} />
                  {mapDiag && (
                    /vedar-satellite|tiles\.maps\.eox\.at/i.test(mapDiag) ? null : (
                    <div role="status" data-theme="dark"
                      className="fx-glass-dense max-w-full px-3 py-2 rounded-2xl text-sm leading-snug break-words"
                      style={{ borderColor: 'var(--warning)', color: 'var(--glass-fg)' }}>
                      <MapStatusNote diag={mapDiag} isOffline={isOffline} />
                    </div>
                    )
                  )}
                </div>

                {showEarthquakesOverlay && quakeHit && <QuakeCard quake={quakeHit} onClose={() => setQuakeHit(null)} />}

                <div ref={vedarReady ? undefined : counterRef} className="absolute bottom-3 left-3 z-[500] bg-[var(--bg-card)] rounded-lg px-3 py-1.5 border border-[var(--border)] shadow-sm">
                  <p className="text-sm text-[var(--text-secondary)]">
                    {quakesMode
                      ? (quakesState === 'failed'
                          ? 'Толчки: не прочитаны'
                          : quakesState === 'loading'
                            ? 'Загрузка...'
                            : <>Толчков за {MAP_QUAKE_HOURS} ч: <span className="font-bold text-[var(--danger)]">{quakes.length}</span></>)
                      : loading
                        ? 'Загрузка...'
                        : <>Точек: <span className="font-bold text-[var(--accent)]">{filtered.length}</span></>
                    }
                  </p>
                </div>
              </div>
              {vedarReady && (
                <p className="mt-1.5 text-xs leading-tight text-[var(--text-muted)]">{VEDAR_ATTRIBUTION}</p>
              )}
            </div>
          </>
        ) : (
          /* ── FULL-BLEED /map v2 (100dvh, CLS = 0, без боковых полей и внешней рамки) ── */
          <section
            aria-label="Интерактивная карта Камчатки"
            data-testid="map-v2-shell"
            className="relative flex w-full bg-[var(--bg-secondary)]"
            style={{ height: consentReserve > 0 ? `calc(${mapHeight} - ${consentReserve}px)` : mapHeight }}
          >
            {/* Десктоп 1440 px: левая панель 380 px со сворачивающим ярлыком ◀/▶ */}
            <MapDesktopPanel
              collapsed={desktopPanelCollapsed}
              onToggleCollapse={() => setDesktopPanelCollapsed((v) => !v)}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              activeFilter={filterNow}
              top16Active={top16Open}
              withTours={withToursNow}
              toursCount={toursCount}
              onWithTours={(on) => { setSearchQuery(''); setWithTours(on); }}
              onSelectPreset={handleSelectPreset}
              onSelectCategory={handleSelectCategory}
              area={areaState}
              group={clusterOn && clusterNote ? { heading: clusterGroupHeading(visibleListPlaces.length), note: clusterNote, onClear: leaveCluster } : null}
              categoryOptions={categoryOptions}
              onRouteCount={countFor(ON_ROUTE_FILTER)}
              allCount={allRoutes.length}
              loading={loading}
              places={visibleListPlaces}
              search={search}
              selectedPlaceId={selectedPlaceId ?? vedarPlaceHit?.id ?? null}
              onFocusPlace={handlePickFound}
              onHoverPlace={handlePlaceHover}
              hoveredPlaceId={hoveredPlaceId}
            />

            {/* Область карты */}
            <div
              ref={mapAreaRef}
              data-consent-lift={consentLift}
              className="relative flex-1 min-w-0 h-full overflow-hidden"
            >
              {/* Выступ контейнера карты ниже карточки места. Кнопки и подпись
                  прибавляют его к отступу от низа. На 844px значение 0. */}
              <style>{`[data-consent-lift]{--sheet-overhang:${SHEET_OVERHANG_CSS}}`}</style>
              {/* Запасная Leaflet-карта держит свою атрибуцию в нижнем углу — тоже над куки-плашкой */}
              {consentLift > 0 && !vedarReady && (
                <style>{`[data-consent-lift] .leaflet-bottom{bottom:${consentLift}px}`}</style>
              )}
              <MapErrorBoundary>
                {vedarReady ? (
                  <IdleMount
                    placeholder={
                      <div style={{ height: FULL_BLEED_MAP_HEIGHT }} className="w-full bg-[var(--bg-hover)] animate-pulse" />
                    }
                  >
                    <VedarMap
                        overviewEdges={!compact}
                      theme={isDark ? 'dark' : 'light'}
                      sources={overviewSource.state === 'ready' ? {
                        terrainUrl: overviewSource.terrainUrl,
                        contoursUrl: overviewSource.contoursUrl,
                        terrainMaxZoom: overviewSource.terrainMaxZoom,
                        glyphsUrl: overviewSource.glyphsUrl,
                        glyphsFont: overviewSource.glyphsFont,
                        osmUrls: overviewSource.osmUrls,
                        vectorUrl: overviewSource.vectorUrl,
                        placesUrl: overviewSource.placesUrl,
                        oceanUrl: overviewSource.oceanUrl,
                        attribution: '© Copernicus DEM (ESA)',
                      } : null}
                      center={viewCenter ?? OVERVIEW_CENTER}
                      zoom={vedarZoom}
                      height={mapHeight}
                      showUserLocation={showMyLocation}
                      showZoomButtons={false}
                      packs={regionPacks}
                      baseRegion={OVERVIEW_ID}
                      onPlaceClick={handleLayerPlaceClick}
                      onClusterPlaces={openClusterList}
                      onControls={handleMapControls}
                      clusterPlaces
                      highlightPlaceId={hoveredPlaceId === null ? null : layerIdOf(hoveredPlaceId)}
                      onPlaceHover={handleLayerPlaceHover}
                      baseLayer={baseLayer}
                      onSatelliteError={handleSatelliteError}
                      quakes={showEarthquakesOverlay ? quakes : undefined}
                      onQuakeClick={setQuakeHit}
                      closurePoints={overlays.mchsClosures ? closurePoints : undefined}
                      top16Points={overlays.mchsTop16 ? top16Points : undefined}
                      protectedAreas={areasShown}
                      onMapClick={handleVedarLandTap}
                      savedPlacePoints={savedPlacePoints}
                      placesFilter={layerKind}
                      placesOnly={layerOnly}
                      placesVisible={!quakesMode}
                      onDiagnostic={setMapDiag}
                      onUnavailable={setVedarFailure}
                      diagnosticOutside
                      attributionOutside
                    />
                  </IdleMount>
                ) : (
                  <LeafletMap
                    center={viewCenter ?? OVERVIEW_CENTER}
                    zoom={leafletZoom}
                    keepView={keepCamera}
                    markers={allMarkers}
                    height={mapHeight}
                    onMarkerClick={handleMarkerClick}
                    onClusterPlaces={compact ? undefined : openClusterList}
                    onZoomHandle={handleLeafletZoom}
                    clusterVariant={compact ? 'default' : 'ocean'}
                    highlightMarkerId={hoveredPlaceId}
                    onMarkerHover={handlePlaceHover}
                    baseLayer={baseLayer}
                    onSatelliteError={handleSatelliteError}
                    quakes={showEarthquakesOverlay ? quakes : undefined}
                    onQuakeClick={setQuakeHit}
                    closurePoints={overlays.mchsClosures ? closurePoints : undefined}
                    top16Points={overlays.mchsTop16 ? top16Points : undefined}
                    protectedAreas={areasShown}
                    onMapClick={handleLandTap}
                    showUserLocation={showMyLocation}
                    locationPriority="highAccuracy"
                    topInset={gpsButtonInset}
                    // Подпись источника — над списком и рядом кнопок (44px), а не под ними.
                    bottomInset={mobileListOpen ? listHeight + (listSize === 'full' ? 0 : 56) : counterInset}
                  />
                )}
              </MapErrorBoundary>

              {/* Мобилка 390 px: плавающая строка поиска + встроенная кнопка «Фильтры (N)» (без ряда чипов!) */}
              {/* Пока открыт список, поле поиска одно — в нём (#4926). */}
              <div ref={mobileSearchRef} hidden={mobileListOpen} className="lg:hidden absolute top-3 left-3 right-3 z-[530]">
                <div className="flex items-center gap-1.5 min-h-[44px] pl-3 pr-1.5 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-md">
                  <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => { setSearchQuery(e.target.value); showSearch(); }}
                    onClick={showSearch}
                    onKeyDown={(e) => {
                      if (isImeKeyEvent(e.nativeEvent)) return;
                      // Закрытый список с клавиатуры возвращает стрелка вниз.
                      if (e.key === 'ArrowDown') { e.preventDefault(); showSearch(); return; }
                      if (e.key !== 'Enter') return;
                      const first = searchQuery.trim() ? visibleListPlaces[0] : undefined;
                      if (!first) return;
                      e.currentTarget.blur();
                      handlePickFound(first);
                    }}
                    placeholder="Место или вулкан"
                    aria-label="Поиск места на карте"
                    className="[&::-webkit-search-cancel-button]:hidden flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  {!searchQuery && <MapVoiceButton onText={(t) => { setSearchQuery(t); showSearch(); }} />}
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Очистить поиск"
                      className="w-11 h-11 -mr-1 shrink-0 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="mobile-filters-toggle"
                    aria-expanded={mobileFiltersOpen}
                    onClick={() => { setSearchOpen(false); setMobileFiltersOpen((v) => !v); }}
                    className="inline-flex items-center gap-1.5 shrink-0 min-h-[44px] px-3 rounded-lg bg-[var(--accent)] text-[var(--on-accent)] text-xs font-semibold tabular-nums"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{activeFilterCount > 0 ? `Фильтры (${activeFilterCount})` : 'Фильтры'}</span>
                  </button>
                </div>

                {searchOpen && (
                  <MapSearchResults
                    query={searchQuery}
                    places={sheetPlaces}
                    reach={reach}
                    search={search}
                    start={searchStart}
                    total={allRoutes.length}
                    loading={loading}
                    onPick={handlePickFound}
                    onClose={() => setSearchOpen(false)}
                    searchRef={mobileSearchRef}
                    onShowAll={() => { setSearchOpen(false); openMobileList(); }}
                  />
                )}

                {/* Компактная панель фильтров по тапу на «Фильтры» */}
                {mobileFiltersOpen && (
                  <div
                    data-testid="mobile-filters-panel"
                    className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3 shadow-lg space-y-2.5"
                  >
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { handleSelectPreset('on_route'); setMobileFiltersOpen(false); }}
                        className={`min-h-[44px] px-1 py-1.5 rounded-lg text-[11px] font-semibold leading-tight text-center whitespace-nowrap tabular-nums border ${
                          !top16Open && filterNow === ON_ROUTE_FILTER
                            ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                            : 'bg-[var(--bg-primary)] text-[var(--text-primary)] border-[var(--border)]'
                        }`}
                      >
                        {mobilePresets.onRoute}
                      </button>
                      <button
                        type="button"
                        onClick={() => { handleSelectPreset('all'); setMobileFiltersOpen(false); }}
                        className={`min-h-[44px] px-1 py-1.5 rounded-lg text-[11px] font-semibold leading-tight text-center whitespace-nowrap tabular-nums border ${
                          !top16Open && filterNow === 'all' && !withToursNow
                            ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                            : 'bg-[var(--bg-primary)] text-[var(--text-primary)] border-[var(--border)]'
                        }`}
                      >
                        {mobilePresets.all}
                      </button>
                      <button
                        type="button"
                        onClick={() => { handleSelectPreset('top16'); setMobileFiltersOpen(false); }}
                        className={`min-h-[44px] px-1 py-1.5 rounded-lg text-[11px] font-semibold leading-tight text-center whitespace-nowrap border ${
                          top16Open
                            ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                            : 'bg-[var(--bg-primary)] text-[var(--text-primary)] border-[var(--border)]'
                        }`}
                      >
                        {mobilePresets.top16}
                      </button>
                    </div>
                    <p className="text-xs leading-snug text-[var(--text-muted)]">{MCHS_TOP16_CAPTION}</p>

                    <div>
                      <label htmlFor="map-mobile-category" className="sr-only">Категория мест</label>
                      <select
                        id="map-mobile-category"
                        value={!top16Open && filterNow !== ON_ROUTE_FILTER && filterNow !== 'all' ? filterNow : 'all'}
                        onChange={(e) => { handleSelectCategory(e.target.value); setMobileFiltersOpen(false); }}
                        className="w-full min-h-[44px] px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)]"
                      >
                        <MapCategoryOptions options={categoryOptions} loading={loading} />
                      </select>
                    </div>
                    {(toursCount > 0 || withToursNow) && (
                      <MapToursToggle on={withToursNow} count={toursCount} onChange={(on) => { setSearchQuery(''); setWithTours(on); setMobileFiltersOpen(false); }} />
                    )}
                  </div>
                )}
              </div>

              {/* Уведомление о фокусе / погода / диагностика */}
              <div className="pointer-events-none absolute top-[68px] lg:top-3 left-3 right-16 z-[510] flex flex-col items-start gap-2">
                <div className="pointer-events-auto"><MapFocusNotice focus={focus} /></div>
                <MapFallbackNotice reason={vedarFailure} />
                {userPos && <div className="pointer-events-auto"><MapWeatherChip lat={userPos.lat} lng={userPos.lng} /></div>}
                {satelliteNotice && !layersOpen && (
                  <div
                    role="status"
                    data-testid="map-satellite-notice-banner"
                    className="pointer-events-auto flex items-center gap-2 max-w-full rounded-xl border border-[var(--warning)] bg-[var(--bg-card)] px-3 py-2 text-xs text-[var(--text-primary)] shadow-md"
                  >
                    <span>{satelliteNotice}</span>
                    <button
                      type="button"
                      onClick={() => setSatelliteNotice(null)}
                      aria-label="Скрыть уведомление"
                      className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md hover:bg-[var(--bg-hover)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {mapDiag && (
                  /vedar-satellite|tiles\.maps\.eox\.at/i.test(mapDiag) ? null : (
                  <div role="status" data-theme="dark"
                    className="pointer-events-auto fx-glass-dense max-w-full px-3 py-2 rounded-2xl text-sm leading-snug break-words"
                    style={{ borderColor: 'var(--warning)', color: 'var(--glass-fg)' }}>
                    <MapStatusNote diag={mapDiag} isOffline={isOffline} />
                  </div>
                  )
                )}
              </div>

              {showEarthquakesOverlay && quakeHit && <QuakeCard quake={quakeHit} onClose={() => setQuakeHit(null)} />}
              {areaHit && areasShown && <ProtectedAreaCard area={areaHit} asOf={areasShown.asOf} onClose={() => setAreaHit(null)} />}

              {/* Поповер «Слои» закреплён сверху области карты, а не растёт вверх
                  от нижних кнопок: иначе на 390 px он уходит под строку поиска,
                  а на 1440 px с куки-плашкой его верх обрезает overflow карты
                  под полосой безопасности. С открытой карточкой места меню лежит
                  поверх неё (z 695 против 690): так видны все его пункты. */}
              {layersOpen && typeof document !== 'undefined' && createPortal(
                <div
                  data-testid="map-layers-popover-slot"
                  className="pointer-events-none fixed right-3 z-[695] flex flex-col items-end top-[190px] lg:top-[128px] lg:right-[68px]"
                >
                  <MapLayersPopover
                    open={layersOpen}
                    onClose={() => setLayersOpen(false)}
                    baseLayer={baseLayer}
                    onBaseLayerChange={handleBaseLayerChange}
                    overlays={{ ...overlays, earthquakes: showEarthquakesOverlay }}
                    onToggleOverlay={handleToggleOverlay}
                    satelliteNotice={satelliteNotice}
                    quakeCount={quakes.length}
                    closuresCount={closurePoints.length}
                    areasFailed={areas.failed}
                    triggerRef={layersBtnRef}
                  />
                </div>,
                document.body,
              )}

              {/* Контролы + / − / гео / слои (44×44 px) справа внизу под большой палец;
                  безопасный отступ над атрибуцией, BottomNav и куки-плашкой */}
              <div
                data-testid="map-thumb-controls"
                className={`absolute right-3 gap-2 ${mobileListOpen && listSize === 'full' ? 'hidden' : 'flex'} ${selectedPlaceData || vedarPlaceHit ? `z-[685] max-lg:flex-row max-lg:items-center ${THUMB_ABOVE_SHEET_BOTTOM}` : mobileListOpen ? 'z-[520] items-center' : 'z-[520] flex-col items-end'} ${!(selectedPlaceData || vedarPlaceHit) ? (baseLayer === 'satellite' ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+52px)]' : 'bottom-[calc(env(safe-area-inset-bottom,0px)+32px)]') : 'lg:bottom-20'} lg:flex-col lg:items-end lg:bottom-20`}
                style={mobileListOpen ? { bottom: aboveList(8) } : consentLift > 0 ? { bottom: consentLift + 26 } : undefined}
              >
                <button
                  type="button"
                  onClick={handleZoomIn}
                  aria-label="Приблизить карту"
                  className="w-11 h-11 flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-md hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Plus className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={handleZoomOut}
                  aria-label="Отдалить карту"
                  className="w-11 h-11 flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-md hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Minus className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowMyLocation((v) => !v)}
                  aria-label="Показать моё местоположение"
                  aria-pressed={showMyLocation}
                  className={`w-11 h-11 flex items-center justify-center rounded-full border shadow-md transition-colors ${
                    showMyLocation
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Navigation className="w-5 h-5" />
                </button>
                <button
                  ref={layersBtnRef}
                  type="button"
                  data-testid="map-layers-button"
                  onClick={() => setLayersOpen((v) => !v)}
                  aria-label="Слои карты"
                  aria-expanded={layersOpen}
                  className={`w-11 h-11 flex items-center justify-center rounded-full border shadow-md transition-colors ${
                    layersOpen || baseLayer !== DEFAULT_BASE_LAYER || overlays.earthquakes || overlays.mchsTop16 || !overlays.mchsClosures || !overlays.protectedAreas || quakesMode
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Layers className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => { void shareMap(); }}
                  aria-label="Поделиться картой"
                  className="w-11 h-11 flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-md hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Share2 className="w-5 h-5" />
                </button>
              </div>

              {/* Мобилка 390 px: плавающая пилюля «Список · N» вместо постоянной шторки */}
              <div
                ref={vedarReady ? undefined : counterRef}
                hidden={mobileListOpen}
                className={`lg:hidden absolute left-1/2 -translate-x-1/2 z-[520] ${baseLayer === 'satellite' ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+52px)]' : 'bottom-[calc(env(safe-area-inset-bottom,0px)+32px)]'}`}
                style={consentLift > 0 ? { bottom: consentLift + 26 } : undefined}
              >
                <button
                  type="button"
                  data-testid="mobile-list-pill"
                  onClick={openMobileList}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-sm font-semibold text-[var(--text-primary)] shadow-lg tabular-nums hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <List className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <span>
                    {quakesMode
                      ? (quakesState === 'failed'
                          ? 'Толчки: не прочитаны'
                          : quakesState === 'loading'
                            ? 'Загрузка…'
                            : `Толчки · ${quakes.length}`)
                      : loading
                        ? 'Список · …'
                        : `Список · ${visibleListPlaces.length}`}
                  </span>
                </button>
              </div>

              {/* Атрибуция ODbL — видима всегда, над BottomNav и куки-плашкой */}
              {vedarReady && (
                <p
                  data-testid="map-attribution"
                  className={`absolute right-3 ${selectedPlaceData || vedarPlaceHit ? `z-[685] ${ATTRIBUTION_ABOVE_SHEET_BOTTOM}` : 'z-[510]'} bottom-[calc(env(safe-area-inset-bottom,0px)+6px)] lg:bottom-4 max-w-[calc(100%-24px)] ${baseLayer === 'satellite' ? 'whitespace-normal text-right' : 'truncate'} ${(selectedPlaceData || vedarPlaceHit) && baseLayer === 'satellite' ? 'lg:max-w-[min(calc(100%-24px),calc((100vw-36rem)/2-24px))]' : ''} rounded px-2 py-0.5 text-[11px] leading-tight border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-muted)]`}
                  style={mobileListOpen ? { bottom: aboveList(listSize === 'full' ? 6 : 60) } : consentLift > 0 ? { bottom: consentLift } : undefined}
                >
                  {baseLayer === 'satellite' && (
                    <>
                      <a
                        href={SATELLITE_ATTRIBUTION_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-[var(--text-primary)]"
                      >
                        {SATELLITE_ATTRIBUTION_LINK_LABEL}
                      </a>
                      {SATELLITE_ATTRIBUTION_SUFFIX}
                    </>
                  )}
                  {baseLayer === 'scheme' && SCHEME_ATTRIBUTION}
                  {baseLayer === 'relief' && <>{VEDAR_ATTRIBUTION}</>}
                </p>
              )}
            </div>
          </section>
        )}

        {/* Мобильная шторка списка мест (открывается по тапу на пилюлю «Список · N») */}
        {placesSheet}

        {/* ── PlaceMapSheet (LeafletMap) ─────────────────────── */}
        {selectedPlaceData && (
          <PlaceMapSheet
            initialData={{
              id: selectedPlaceData.id,
              title: selectedPlaceData.title,
              locationType: selectedPlaceData.locationType,
              lat: selectedPlaceData.lat,
              lng: selectedPlaceData.lng,
              description: selectedPlaceData.description,
              urlSlug: selectedPlaceData.urlSlug,
              restrictions: selectedPlaceData.restrictions,
              restrictionsAt: selectedPlaceData.restrictionsAt,
              parkClosure: selectedPlaceData.parkClosure,
            }}
            userPos={userPos}
            isOffline={false}
            regionalAlertCount={regionalAlertCount}
            onClose={() => setSelectedPlaceId(null)}
            distLabel={herePos ? formatDistanceLabel(haversineDistance(herePos.lat, herePos.lng, selectedPlaceData.lat, selectedPlaceData.lng)) : null}
          />
        )}

        {vedarPlaceSheet}

        {/* Геофенс и отчёт у точки — вне узкого входа */}
        {!compact && <MapGeofenceAlerts nearbyPlace={nearbyPlace} userPos={userPos} onDismiss={dismissProximity} />}
      </main>

      {!compact && children}

      {!compact && <BottomNav activePath="/map" />}
      {!compact && <AssistantButton pageContext={{ type: 'map' }} />}
    </div>
  );
}
