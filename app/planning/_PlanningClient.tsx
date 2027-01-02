'use client';

import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, type ReactNode, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react';
import dynamic from 'next/dynamic';
import { PlanningNextStep, planningChecklistElementId } from './PlanningNextStep';
import Link from 'next/link';
import { funnelBeacon } from '@/lib/funnel/beacon';
import Logo from '@/components/shared/Logo';
import Image from 'next/image';
import {
  Check, ChevronRight, ChevronUp, ChevronDown, ChevronLeft, Navigation, MapPin,
  Map as MapIcon, CloudSun, Phone,
  AlertCircle, Wifi, WifiOff, X, ExternalLink, Download, Bot, Users,
  Trash2, Binoculars, MapPinPlus, Square, Route, Crosshair, Search, Plus, LocateFixed,
} from 'lucide-react';
import { FieldActionBar, type FieldAction } from '@/components/field/FieldActionBar';
import { useTrackRecorder } from '@/hooks/useTrackRecorder';
import { ObservationSheet, useTrailObservationQueue } from '@/components/field/ObservationSheet';
import { useOfflineRegion } from '@/lib/offline/useOfflineRegion';
import { REGIONS } from '@/lib/geo/regions';
import { MarkerType, type MapMarker, type MapMarkerGeometry } from '@/components/shared/leaflet-types';
import { isScatteredCollection } from '@/lib/routes/geometry-compact';
import { approachPlan, notOnRoute, ON_ROUTE_ENTRY_KM } from '@/lib/on-route/approach';
import { readWpProgress, writeWpProgress, clearWpProgress } from '@/lib/on-route/wp-progress';
import { calculatedRemaining } from '@/lib/on-route/calculated-remaining';
import { advanceAlong, type AlongState } from '@/lib/on-route/projection-window';
import { offTrackThresholdM, fixUsableForNavigation } from '@/lib/on-route/fix-quality';
import {
  etaHours, formatEta, paceFromTrack, routeProgress,
  type TravelMode, type TrackSample,
} from '@/lib/on-route/eta';
import {
  fixInfo, fixLabel, formatAge, figuresAreLive, canAdvanceWaypoint,
  readHeading, compassLabel, compassNeedsPermission, fixAccuracyPlausible,
  coarseFixStatus, coarseFixOriginText,
  type CompassState,
} from '@/lib/on-route/fix-quality';
import { remainingRelief, distanceAlongTrack, placeOnTrack } from '@/lib/routes/relief';
import { RouteHeights } from '@/components/field/RouteHeights';
import { TurnBackLine } from '@/components/field/TurnBackLine';
import { connectivityState } from '@/lib/on-route/connectivity';
import {
  trackFidelityLabel, trackFidelityStyle, type TrackFidelity,
} from '@/lib/routes/track-fidelity';
import { addCrumb, parseCrumbs, serializeCrumbs, crumbsKey, isLegacyCrumbsKey, type Crumb } from '@/lib/offline/breadcrumbs';
import { connectorLine, CONNECTOR_TITLES, TRAIL_TITLE, trackLine, calculatedLine } from '@/lib/map/line-standard';
import { builtRegionPacks, chooseFieldBaseMap, fieldMapStartCenter } from '@/lib/map/field-base-map';
import { SAVED_MAP_EVENT, takeAutoMapNote } from '@/lib/offline/auto-maps';
import { packSample } from '@/lib/offline/pack-ownership';
import { planRouteMap, saveRouteMap, type RouteMapPlan } from '@/lib/offline/route-map-save';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { coverageNotice, parsePackManifest } from '@/lib/map/pack-manifest';
import { VedarZoomButtons, VEDAR_ATTRIBUTION, type VedarMapHandle, type VedarMapLine, type VedarMapPoint } from '@/components/shared/VedarMap';
import { readLastFix, writeLastFix, type LastFix } from '@/lib/offline/last-fix';
import { useDocumentTheme } from '@/hooks/useDocumentTheme';
import {
  calculatedCarToLeafletCoordinates, carRouteReach, carApproachGapM, formatApproachGap,
  type CalculatedCarRoute,
} from '@/lib/on-route/calculated-route';
import {
  parseSavedMap, savedMapKey, savedMapSummary, savedAtLabel,
  SAVED_PROBE_SIZE,
  type SavedMapRecord,
} from '@/lib/offline/saved-map';
import {
  probeCoverage, coverageLabel, coverageIsShort, type CoverageReport,
} from '@/lib/offline/coverage';
import { MCHS_ONLINE_FORM_URL } from '@/lib/safety/mchs-registration';
import { alertSeverityWord } from '@/lib/safety/severity-words';
import { useSwRegistration } from '@/lib/offline/sw-status';
import {
  passportGradeLabel, passportGradeNote, type PassportGrade,
} from '@/lib/routes/passport';
import { navigabilityCtaLabel, navigabilityVerdictOf, type NavigabilityVerdict } from '@/lib/routes/navigability';
import {
  groupRoutesByDestination, withLinkedPlace, linkedPlaceFromApi, autoDestination,
  linkedPlaceIdFrom, TRAIL_PLACE_PARAM,
  type Destination, type DestinationOption, type RouteOption, type LinkedPlace,
} from '@/lib/on-route/destination';
import { originLabel, type Origin } from '@/lib/on-route/origin';
import { httpRouteBuilder, type RouteBuildResult, type RouteBuildMode } from '@/lib/on-route/route-build';
import { wantsRoadApproach, roadApproachKey, displayableRoadApproach, trailheadGap } from '@/lib/on-route/road-approach';

/** Вердикт черты в том виде, в каком он приходит с сервера. */
interface PreviewNavigability {
  verdict: NavigabilityVerdict;
  canLead: boolean;
  reasons: string[];
}
import {
  saveFieldPack, loadFieldPack, removeFieldPack, verifyFieldPack, fieldPackReadiness, formatSnapshotAge,
  type FieldPackManifest, type PackAssetState, type PackSafetySnapshot,
} from '@/lib/offline/field-pack';
import { RouteProgressBar } from '@/components/field/RouteProgressBar';
import { FieldCorridor } from '@/components/field/FieldCorridor';
import { TrustCard } from '@/components/field/TrustCard';
import { RouteTodayMark, RouteTodayNotice, RouteTodayStrip, todayNeedsWords } from '@/components/field/RouteTodayNotice';
import { useRouteToday } from '@/hooks/use-route-today';
import { useOffRouteSignal } from '@/hooks/use-off-route-signal';
import { OffRouteSignalRow, OffRouteStrip } from '@/components/field/OffRouteSignal';
import { lineCanCallBack, signalGap } from '@/lib/on-route/off-route-signal';
import { fieldWaypointsFromRoute, trackFromRoute } from '@/lib/on-route/field-waypoints';
import { photoSrc } from '@/lib/images/variant';
import { RecoveryCard } from '@/components/field/RecoveryCard';
import { ProtectedAreaHere } from '@/components/field/ProtectedAreaHere';
import { recoveryState } from '@/lib/on-route/recovery';
import { EmergencyAction } from '@/components/shared/EmergencyAction';
import { FieldCompass } from '@/components/field/FieldCompass';
import { PointCard, type PointCardRouteState } from '@/components/field/PointCard';
import { alertGuidance, NO_GUIDANCE_TEXT } from '@/lib/safety/alert-guidance';
import { FieldStatusStrip } from '@/components/field/FieldStatusStrip';
import { plural } from '@/lib/home/data-freshness';
import { FieldDistance } from '@/components/field/FieldDistance';
import { fieldDaylight } from '@/lib/weather/daylight';
import { PlacesLayerButton } from '@/components/field/PlacesLayerButton';
import { LEAFLET_ATTRIBUTION } from '@/components/shared/leaflet-types';
import { MapErrorBoundary } from '@/components/map/MapErrorBoundary';
import type { LeafletZoomHandle } from '@/components/shared/LeafletMap';
import { mapDiagnosticWords, TILES_MISSING_RU } from '@/lib/map/offline-map-words';
import { MapStatusNote } from '@/components/map/MapStatusNote';
import { sheetSwipeDecision, SHEET_SWIPE_MIN_PX } from '@/lib/field/sheet-swipe';
import { bearingDeg } from '@/lib/on-route/bearing';
import { isUuid } from '@/lib/text/slugify';
import { coordIsTrustworthy, coordSourceLabel, asCoordSource, type CoordSource } from '@/lib/places/coord-source';
import { useGeofenceZones, useGeofenceBreach, refreshGeofenceZones } from '@/hooks/useGeofence';
import { GeofenceAlert } from '@/components/safety/GeofenceAlert';
import { geolocationOnce, geolocationWatch } from '@/lib/geo/current-position';
import { PLANNER_NAME } from '@/lib/navigation/tool-names';

/** Фикс старше — спрашиваем датчик ещё раз: стоящему человеку слежение молчит. */
const FIX_REFRESH_MS = 20_000;
/** Грубее — не ответ GPS, а сетевая догадка: свежей ею точку не делаем. */
const FIX_REFRESH_MAX_ACCURACY_M = 100;

/** Ключ памяти «лист развёрнут» (см. sheetOpen). */
const SHEET_OPEN_KEY = 'field_sheet_open_v1';
/** Минимальная высота развёрнутого листа с маршрутом: ручка + главная цифра + панель действий + атрибуция. */
const SHEET_OPEN_MIN_PX = 330;

/** Ключ кэша списка рекомендуемых маршрутов для офлайн-экрана выбора цели (аудит PWA 20.12). */
const TRAIL_ROUTES_CACHE_KEY = 'vedar_trail_recommended_routes_v1';

/** Ключ памяти «слой всех мест включён» (см. showAllPlaces и PlacesLayerButton). */
const ALL_PLACES_KEY = 'field_all_places_v1';

const Header = dynamic(
  () => import('@/components/layout/Header').then(m => ({ default: m.Header })),
  { ssr: false }
);

// Карта с треком — только на клиенте (Leaflet не SSR-безопасен)
// Карта грузится отдельным куском (leaflet + markercluster). Без подписи
// нажатие на кнопку выглядело зависанием: чёрный экран на всё время загрузки
// чанка и первых тайлов, и ни одного признака, что что-то происходит
// (владелец 09.08: «карта открывается с большой задержкой»).

// Своя карта (проба 31.08) — тоже client-only: MapLibre трогает window при
// импорте, как и Leaflet. Грузится ТОЛЬКО когда для района есть пакет, так
// что ~200 КБ её бандла не платятся там, где показывается Leaflet.
const VedarMap = dynamic(() => import('@/components/shared/VedarMap'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center"
      style={{ background: '#0d1117', color: 'var(--text-muted)', fontSize: 13 }}>
      Загружаем карту…
    </div>
  ),
});

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center"
      style={{ background: '#0d1117', color: 'var(--text-muted)', fontSize: 13 }}>
      Загружаем карту…
    </div>
  ),
});

// ─── Types ────────────────────────────────────────────────────────────────────

interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

interface RoutePreview {
  id: string;
  title: string;
  difficulty: string | null;
  durationDays: number | null;
  distanceKm: number | null;
  imageUrl: string | null;
  /** Автор снимка; нет записи — поля нет. */
  photoBy?: string | null;
  /** Через какие места проходит (для выбора по названию места) */
  via?: string | null;
  /**
   * Род навигационных данных (Трек / Набросок / Точки…) — виден ДО выбора:
   * различение снятого трека и ломаной — главная защита платформы, и она
   * не должна открываться человеку только в поле (план FCN, этап 1).
   */
  lineGrade?: PassportGrade | null;
  /** Все места пути — для группировки выбора по МЕСТУ (владелец 20.08). */
  waypointNames?: string[];
  /** Набор высоты — участвует в сравнении путей (владелец 21.08). */
  elevationGainM?: number | null;
  /**
   * Личность путевых точек параллельно waypointNames — id/координаты
   * places, не только имя (владелец 27.08: домен `Destination` требует
   * `id/lat/lon` настоящего места). См. lib/on-route/destination.ts.
   */
  waypointIds?: (string | null)[];
  waypointLats?: (number | null)[];
  waypointLngs?: (number | null)[];
  /**
   * Посчитанный автомобильный путь (владелец 28.08, PR рендеринга поверх
   * 5B-1) — заполнен только у синтетического варианта из RouteBuildResult
   * `found` с mode: 'car'. Не путать с каталожным маршрутом: у него нет
   * lineGrade и нет id, по которому можно спросить /api/routes/[id] — вся
   * геометрия и метрики уже здесь, локально.
   */
  calculated?: CalculatedCarRoute;
}


/** Бейдж рода данных маршрута в выборе. Цвет — семантика, не украшение. */
function GradeChip({ grade }: { grade: PassportGrade | null | undefined }) {
  if (!grade) return null;
  const color =
    grade === 'surveyed' ? 'var(--success)'
    : grade === 'points_only' ? 'var(--ocean)'
    : grade === 'none' ? 'var(--text-muted)'
    : 'var(--warning)';
  return (
    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
      style={{
        color,
        border: `1px solid color-mix(in srgb, ${color} 35%, transparent)`,
        background: `color-mix(in srgb, ${color} 10%, transparent)`,
      }}>
      {passportGradeLabel(grade)}
    </span>
  );
}

const DEFAULT_CHECKLIST: ChecklistItem[] = [
  // Подпись без числа: настоящий вес приходит из записи о скачанном
  // регионе и подставляется в effectiveChecklist. Константа «450 МБ» была
  // числом, которого никто не мерил, на чек-листе готовности к выходу.
  { id: 'maps',      label: 'Карты региона скачаны',       done: false },
  { id: 'mchs',      label: 'МЧС регистрация оформлена',    done: false },
  { id: 'offline',   label: 'Маршрут сохранён офлайн',      done: false },
  { id: 'emergency', label: 'Контакты экстренных служб',    done: false },
  { id: 'gear',      label: 'Проверка снаряжения',          done: false },
];

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Лёгкий', medium: 'Средний', hard: 'Сложный', extreme: 'Экстремальный',
};

interface GearItem { id: string; label: string; category: string; }

const GEAR_LIST: GearItem[] = [
  { id: 'map',       label: 'Карта маршрута / GPS',   category: 'Навигация' },
  { id: 'compass',   label: 'Компас',                 category: 'Навигация' },
  { id: 'boots',     label: 'Трекинговые ботинки',    category: 'Одежда' },
  { id: 'rain',      label: 'Дождевик / мембрана',    category: 'Одежда' },
  { id: 'thermo',    label: 'Термобельё',             category: 'Одежда' },
  { id: 'fleece',    label: 'Флиска / тёплый слой',  category: 'Одежда' },
  { id: 'firstaid',  label: 'Аптечка',                category: 'Безопасность' },
  { id: 'bear',      label: 'Средство от медведей',   category: 'Безопасность' },
  { id: 'whistle',   label: 'Свисток',                category: 'Безопасность' },
  { id: 'headlamp',  label: 'Фонарик / налобный',     category: 'Безопасность' },
  { id: 'poles',     label: 'Трекинговые палки',      category: 'Снаряжение' },
  { id: 'backpack',  label: 'Рюкзак с накидкой',      category: 'Снаряжение' },
  { id: 'tent',      label: 'Палатка / бивак',        category: 'Снаряжение' },
  { id: 'water',     label: 'Запас воды (2л+)',        category: 'Еда и вода' },
  { id: 'filter',    label: 'Фильтр для воды',         category: 'Еда и вода' },
  { id: 'food',      label: 'Еда на поход',            category: 'Еда и вода' },
  { id: 'phone',     label: 'Заряженный телефон',      category: 'Связь' },
  { id: 'powerbank', label: 'Пауэрбэнк',              category: 'Связь' },
];

/**
 * Модульная константа: инлайн-литерал `center={[53.0444, 158.6483]}` в JSX
 * пересоздавал массив на КАЖДЫЙ рендер — новая identity на каждый чих
 * состояния модалки. LeafletMap пересоздаёт весь инстанс карты при смене
 * identity center/markers (см. её же комментарии), поэтому пикер точки на
 * карте «перебирал» карту непрерывно и не давал тапнуть (живой скрин
 * владельца 30.08: «невозможно что-либо сделать»). Тот же урок уже применён
 * в HomeMapPreview.tsx (HOME_MAP_CENTER) — здесь пропущен.
 */
const MAP_PICK_DEFAULT_CENTER: [number, number] = [53.0444, 158.6483];

// ─── Progress Ring ─────────────────────────────────────────────────────────────

function ProgressRing({ done, total }: { done: number; total: number }) {
  const r = 32;
  const circ = 2 * Math.PI * r;
  const offset = circ - (done / Math.max(total, 1)) * circ;
  return (
    <div className="relative flex items-center justify-center" style={{ width: 80, height: 80 }}>
      <svg className="-rotate-90" width="80" height="80" viewBox="0 0 80 80">
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--border)" strokeWidth="6" />
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--accent)" strokeWidth="6"
          strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 0.5s ease' }} />
      </svg>
      <div className="absolute flex flex-col items-center leading-tight">
        <span className="text-base font-bold text-[var(--text-primary)]">{done}/{total}</span>
        <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>выполнено</span>
      </div>
    </div>
  );
}

// ─── Route card (horizontal scroll) ──────────────────────────────────────────

/** Автор снимка из ответа каталога; не записан — null, имя не выдумываем. */
function photoAuthorOf(credit: unknown): string | null {
  if (typeof credit !== 'object' || credit === null) return null;
  const name = (credit as { name?: unknown }).name;
  return typeof name === 'string' && name.trim() !== '' ? name : null;
}

function RouteCard({ route, onNavigate }: { route: RoutePreview; onNavigate?: (routeId: string) => void }) {
  // Снимка нет в телефоне (список поднят без сети) — значок места, не битая картинка.
  const [photoFailed, setPhotoFailed] = useState(false);
  const photo = photoFailed ? null : route.imageUrl;
  return (
    <div
      className="flex-shrink-0 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)]/40 transition-all flex flex-col"
      style={{ width: 160 }}
    >
      <Link href={`/routes/${route.id}`} className="block">
        <div className="relative h-24 bg-[var(--bg-hover)]">
          {photo ? (
            <Image src={photoSrc(photo, 320)} alt={route.title} fill sizes="160px" className="object-cover"
              onError={() => setPhotoFailed(true)} />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <MapPin className="w-6 h-6 text-[var(--text-muted)]" />
            </div>
          )}
          {route.difficulty && (
            <span className="absolute top-2 left-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
              style={{ background: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
              {DIFFICULTY_LABELS[route.difficulty] ?? route.difficulty}
            </span>
          )}
        </div>
        <div className="px-2 pt-2">
          <p className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2 leading-snug">{route.title}</p>
          {(route.durationDays || route.distanceKm) && (
            <p className="text-[10px] text-[var(--text-muted)] mt-1">
              {route.durationDays ? `${route.durationDays} дн` : ''}
              {route.durationDays && route.distanceKm ? ' · ' : ''}
              {route.distanceKm ? `${route.distanceKm} км` : ''}
            </p>
          )}
          {photo && route.photoBy && (
            <p className="text-xs text-[var(--text-muted)] mt-1 line-clamp-1">Фото: {route.photoBy}</p>
          )}
        </div>
      </Link>
      {onNavigate && (
        <div className="px-2 pb-2 pt-1.5 mt-auto">
          <button
            onClick={() => onNavigate(route.id)}
            className="w-full min-h-[44px] text-sm font-semibold rounded-lg transition-colors"
            style={{ background: 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)' }}>
            Начать →
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Строка результата поиска на плане.
 *
 * Не RouteCard: та — карточка рельса шириной 160 пикселей с картинкой, и в
 * вертикальном списке результатов она читается хуже строки. Здесь важны имя,
 * через какие точки идёт путь и длина — по ним выбирают, а не по фото.
 */
function RouteSearchRow({ route, onNavigate }: { route: RoutePreview; onNavigate?: (routeId: string) => void }) {
  return (
    <div className="flex items-center gap-2 p-3 rounded-xl"
      style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
      <Link href={`/routes/${route.id}`} className="flex-1 min-w-0">
        <p className="text-sm font-medium text-[var(--text-primary)] truncate">{route.title}</p>
        {/* Показываем только то, что пришло: пустой подзаголовок хуже
            отсутствующего, а выдуманная длина — хуже обоих. */}
        {(route.via || route.distanceKm != null || route.difficulty) && (
          <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
            {[
              route.via,
              route.distanceKm != null ? `${route.distanceKm} км` : null,
              route.difficulty ? (DIFFICULTY_LABELS[route.difficulty] ?? route.difficulty) : null,
            ].filter(Boolean).join(' · ')}
          </p>
        )}
      </Link>
      {onNavigate && (
        <button type="button" onClick={() => onNavigate(route.id)}
          className="text-xs font-bold px-3 rounded-lg shrink-0 min-h-[44px] transition-all duration-200"
          style={{
            background: 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))',
            color: 'var(--accent)',
            border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
          }}>
          Начать
        </button>
      )}
    </div>
  );
}

// ─── Compass component ────────────────────────────────────────────────────────

/**
 * Компас рисуется уверенно ТОЛЬКО когда азимут подтверждён.
 *
 * До 09.08 стрелка выглядела одинаково всегда — в том числе на iPhone, где
 * события ориентации без разрешения не приходят вовсе и heading навечно
 * оставался нулём: человек видел уверенную стрелку, показывающую «север» при
 * любом повороте телефона. Уверенный прибор при мёртвом датчике опаснее
 * пустого экрана: пустой заставляет достать карту.
 */

// ─── Haversine distance (km) ──────────────────────────────────────────────────


/** Километры для глаз: под километром — метры, иначе десятые. */
function fmtKm(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} м` : `${km.toFixed(1)} км`;
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── НА МАРШРУТЕ tab ──────────────────────────────────────────────────────────

interface SavedWaypoint {
  lat: number; lng: number; name: string;
  /**
   * Откуда взята координата места (миграция 873). `undefined` — точка не
   * из `places` (например, начало/конец трека, синтезированные из линии
   * маршрута), и вопрос о происхождении координаты к ней не относится.
   * Отсутствие поля НЕ значит «подтверждено» (§4.0) — статус-строка
   * проверяет явно через `coordIsTrustworthy`, а не через truthy-проверку.
   */
  coordSource?: CoordSource;
}

/**
 * Линия маршрута для карты — снятый трек или честный фолбэк по точкам.
 *
 * Общая точка правды для двух разных карт (Шаг 1 редизайна 29.08):
 * постоянного фона (виден всегда, требует стабильных identity markers —
 * живой скрин владельца, «карта постоянно моргает», когда фон получал ту
 * же линию, что и полноэкранный режим) и полноэкранного режима «Карта»
 * (mapMarkers ниже, где к этой же линии добавляются след и подход). Держать
 * эту логику в двух местах значило бы рано или поздно почистить дублирование
 * так, что одна копия правится, а другая — нет, ровно тот класс дефекта,
 * ради которого писался §12 CLAUDE.md для линий на карте.
 */
function computeRouteLineMarker(
  track: Array<[number, number]> | null,
  waypoints: SavedWaypoint[],
  activeRouteTitle: string | null,
  dataConflict: boolean,
  lineFidelity: TrackFidelity,
): MapMarker | null {
  const wpLine = waypoints.map(w => [w.lat, w.lng] as [number, number]);
  const fallback = wpLine.length >= 2 && !isScatteredCollection(wpLine) ? wpLine : null;
  const trackTrusted = track != null && track.length >= 2;
  const line = dataConflict ? null : (trackTrusted ? track : fallback);
  if (!line) return null;
  return {
    coords: line[0],
    title: activeRouteTitle ?? 'Маршрут',
    geometry: {
      type: 'polyline',
      coordinates: line,
      ...trackFidelityStyle(lineFidelity),
    } as MapMarkerGeometry,
    suppressBalloon: true,
  };
}

function OnTrailTab({ mapPackBaseUrl, topInset }: { mapPackBaseUrl: string | null; topInset: number }) {
  const [heading, setHeading] = useState(0);
  // Земной источник азимута, увиденный хоть раз, отменяет относительный
  // навсегда — см. подписку на события ниже.
  const sawAbsoluteRef = useRef(false);
  // Прибор обязан отличать «я знаю» от «я показываю последнее, что видел».
  const [compassState, setCompassState] = useState<CompassState>('off');
  const [coords, setCoords] = useState<{
    lat: number; lng: number; alt: number | null; accuracy: number | null; t: number;
  } | null>(null);
  // Геофенс на экране маршрута (#2095): те же зоны, что на /map (вулканы,
  // термальные поля, цунами, свежие медвежьи наблюдения), и тот же суд
  // близости — но по СВОЕМУ фиксу экрана, без второго наблюдателя GPS.
  const { zones: geoZones, zonesAgeHours: geoZonesAge } = useGeofenceZones();
  const geoBreach = useGeofenceBreach(
    coords ? { lat: coords.lat, lng: coords.lng, accuracy: coords.accuracy, timestamp: coords.t } : null,
    geoZones,
  );
  // Курс по движению: GPS отдаёт course-over-ground, когда человек идёт.
  // Магнитометр врёт рядом с железом (палки, ледоруб, пауэрбанк), курс
  // движения — нет; на ходу он честнее и подхватывает прибор там, где
  // датчик не подтверждён.
  const [gpsCourse, setGpsCourse] = useState<{ heading: number; t: number } | null>(null);
  // Возраст фикса тикает сам: без этого «сигнал потерян» никогда не появится,
  // потому что новых событий от мёртвого GPS не приходит по определению.
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  // Последняя ОТБРОШЕННАЯ точка — догадка браузера по сети (точность хуже
  // GPS_ACCURACY_IMPLAUSIBLE_M). В положение она не идёт, но экран обязан
  // сказать, что ответ пришёл, а не «ищем спутники» без конца (24.11).
  const [coarseFixAccuracy, setCoarseFixAccuracy] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [isOffline, setIsOffline] = useState(false);
  const [gpsError, setGpsError] = useState(false);
  const watchRef = useRef<number | null>(null);
  // Ref so the timer closure always reads the current value without restarting sensors
  const startTimeRef = useRef(Date.now());
  const [waypoints, setWaypoints] = useState<SavedWaypoint[]>([]);
  const [currentWpIdx, setCurrentWpIdx] = useState(0);
  // След GPS для живого темпа и сам темп. Темп пересчитывается по таймеру, а
  // не на каждом тике: экран не должен дёргаться от шума позиционирования.
  const trackRef = useRef<TrackSample[]>([]);
  const [paceKmh, setPaceKmh] = useState<number | null>(null);
  // Режим движения решает всё: 31.6 км пешком и на машине — разные продукты
  // на одном экране (владелец 09.08). Выбор туриста живёт между сессиями.
  const [travelMode, setTravelMode] = useState<TravelMode>('foot');
  const [activeRouteTitle, setActiveRouteTitle] = useState<string | null>(null);
  // Профиль высот маршрута. Считает сервер по полному треку; здесь только
  // режем от текущего положения. null или reliable=false — высот в данных нет,
  // и это говорится словами (владелец 09.08: «без профиля блок декоративен»).
  const [relief, setRelief] = useState<{
    reliable: boolean; ascentM: number; descentM: number; points: { dM: number; zM: number }[];
    // Откуда высоты: из самого трека или дозаполнены моделью рельефа. У
    // модели нет ям, троп и свежих осыпей — она знает форму земли и не
    // знает пути по ней, и подпись обязана это сказать.
    source: string | null;
  } | null>(null);
  // Сам трек: по нему положение и следующая точка переводятся в шкалу профиля.
  // Без этого срез брался по прямым между точками, а профиль размечен по
  // извилистому пути — на горном маршруте это разные числа в полтора раза.
  const [track, setTrack] = useState<Array<[number, number]> | null>(null);
  // Шкала трека: метры ПОЛНОГО трека на каждую оставленную точку.
  // Без неё положение мерилось по прореженной ломаной, а профиль —
  // по полному треку, и срез рельефа уезжал к началу.
  const [trackDm, setTrackDm] = useState<number[] | null>(null);
  /** Разрешила ли платформа вести по этой линии (lib/routes/navigability); null — не знаем. */
  const [navVerdict, setNavVerdict] = useState<NavigabilityVerdict | null>(null);
  // Происхождение линии из данных маршрута. undefined — ответ API ещё не
  // приходил (офлайн-кэш источника не знает), null — API ответил «источник
  // не записан». Разница важна: у trackLine это два разных честных состояния.
  const [geometrySource, setGeometrySource] = useState<string | null | undefined>(undefined);
  /**
   * Когда в последний раз пришли ЖИВЫЕ данные маршрута. Нужен ступени связи:
   * «снимок от такого-то часа» — это утверждение о свежести, и брать его
   * можно только из факта успешного ответа, а не из момента открытия экрана.
   */
  const [liveDataAt, setLiveDataAt] = useState<number | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  /**
   * Отказ сервера при выборе маршрута — словами, а не тишиной. Владелец
   * 08.09, «Сменить маршрут» → «Рекомендуемые» → тап «Начать»: экран
   * закрывал модалку и оставался на СТАРОМ маршруте молча — `.then()` в
   * fetchRouteWaypoints видел `success: false` и просто `return`ал,
   * activeRouteTitle прежнего маршрута никуда не девался, и человеку
   * казалось, что «Начать» ничего не делает. Третье состояние правила §4.0:
   * «не смог загрузить» — не то же самое, что «маршрут не выбран».
   */
  const [routeLoadError, setRouteLoadError] = useState<string | null>(null);
  const lastRouteIdRef = useRef<string | null>(null);
  /** Маршрут, с которым человек пришёл на экран (ключ при монтировании) — см. подвод кадра к маршруту. */
  const arrivalRouteRef = useRef<string | null>(null);
  /**
   * Последняя известная точка с диска (lib/offline/last-fix.ts). Здесь нужна
   * одному решению — какую подложку открыть ПЕРВОЙ, пока нет ни фикса, ни
   * маршрута. Её же читают экраны SOS (readLastPlace, 29.12): они открываются
   * отдельным документом и места, найденного здесь, иначе не знают.
   * `undefined` — ещё не читали (SSR/первый рендер), `null` — читали, нет.
   */
  const [lastFix, setLastFix] = useState<LastFix | null | undefined>(undefined);
  useEffect(() => { setLastFix(readLastFix(window.localStorage)); }, []);
  useEffect(() => {
    if (!coords) return;
    // Часы спутника могут спешить на секунды: точку «из будущего» SOS отверг бы.
    writeLastFix(window.localStorage, {
      lat: coords.lat, lng: coords.lng, t: Math.min(coords.t, Date.now()), acc: coords.accuracy,
    });
  }, [coords]);
  const [showRouteModal, setShowRouteModal] = useState(false);
  // «Сменить цель» при построенном автопути открывает выбор, а не сводку
  // прежней цели; построенный путь остаётся на карте, пока новый не выбран (#4927).
  const [pickingGoal, setPickingGoal] = useState(false);
  const [showMap, setShowMap] = useState(false);
  /**
   * Нижний лист приборов свёрнут по умолчанию (02.09, карт-бланш владельца:
   * «экран не юзабелен» — компас и геройская карточка закрывали карту).
   * Свёрнутый: одна строка с цифрой и чипами + панель действий. Развёрнутый:
   * всё, что было. Выбор запоминается на телефоне.
   */
  const [routeSheetOpen, setSheetOpen] = useState(false);
  /**
   * Выбор цели — свой режим листа (31.12). До него экран без цели жил в той же
   * трети экрана, что приборы: видно было заголовок и поле, а найденные места
   * лежали за нижним краем, на телефоне — ещё и под клавиатурой. Теперь лист
   * без цели занимает половину экрана, а начали искать или выбрали место —
   * поднимается до полосы вкладок. На телефоне не запоминается: это не выбор
   * человека, а то, чем он занят сейчас.
   */
  const choosing = waypoints.length === 0 && !activeRouteTitle && !isLoadingRoute;
  const [pickerTall, setPickerTall] = useState(false);
  const pickerUp = choosing && pickerTall;
  const sheetOpen = choosing ? pickerTall : routeSheetOpen;
  /**
   * Низ приборного ряда (масштаб, «Все места», компас) в пикселях окна —
   * потолок нижнего листа. Скрин владельца 24.09 («наш маршрут похож на
   * помойку»): развёрнутый лист (60vh) вставал ВЫШЕ этого ряда, и колонка
   * «+ / − / зум / Все места» ложилась поверх главной цифры «76.1 км», а
   * компас — на ручку листа. Ряд стоит в обычном потоке под плашкой статуса,
   * и его высота зависит от длины предупреждений в плашке — угадать её числом
   * нельзя (тот же урок, что fixed top-28 у компаса 29.08). Поэтому меряется:
   * лист не поднимается выше ряда, а его содержимое прокручивается внутри.
   */
  const instrumentRowRef = useRef<HTMLDivElement | null>(null);
  const [instrumentBottom, setInstrumentBottom] = useState<number | null>(null);
  useEffect(() => {
    try { setSheetOpen(window.localStorage.getItem(SHEET_OPEN_KEY) === '1'); } catch { /* нет хранилища — свёрнут */ }
  }, []);
  const toggleSheet = useCallback(() => {
    if (choosing) { setPickerTall(v => !v); return; }
    setSheetOpen(v => {
      const next = !v;
      try { window.localStorage.setItem(SHEET_OPEN_KEY, next ? '1' : '0'); } catch { /* квота — не страшно */ }
      return next;
    });
  }, [choosing]);
  // Жест по ручке и телу листа (владелец 20.12: «не сворачиваеться
  // информационная панель» — смахивание вниз ничего не делало).
  const sheetDragRef = useRef<{ y: number; moved: boolean } | null>(null);
  const applySheetSwipe = useCallback((dy: number) => {
    const d = sheetSwipeDecision(dy, sheetOpen);
    if (d) toggleSheet();
    return d !== null;
  }, [sheetOpen, toggleSheet]);
  const onSheetPointerDown = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    sheetDragRef.current = { y: e.clientY, moved: false };
  }, []);
  const onSheetPointerUp = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = sheetDragRef.current;
    if (!st) return;
    const dy = e.clientY - st.y;
    applySheetSwipe(dy);
    // Любой заметный сдвиг — жест, а не тап: клик после него не переключает.
    st.moved = Math.abs(dy) >= SHEET_SWIPE_MIN_PX;
  }, [applySheetSwipe]);
  const onSheetHandleClick = useCallback(() => {
    const st = sheetDragRef.current;
    sheetDragRef.current = null;
    if (st?.moved) return;
    toggleSheet();
  }, [toggleSheet]);
  /**
   * Слой всех мест платформы — ВЫКЛЮЧЕН по умолчанию (решение владельца
   * 13.09 по его же скрину: «получается всё в одной карте и очень сложно
   * ориентироваться... сначала план»).
   *
   * Карта поля отвечает на один вопрос — куда шагать по ВЫБРАННОМУ маршруту.
   * Вопрос «куда вообще пойти» решается раньше, на вкладке «Планирование», и
   * у него там свой поиск: выбирать цель, выщипывая иконку из трёхсот на
   * карте района, нельзя. Тумблер возвращает контекст, когда он нужен, и
   * выбор переживает перезапуск — в поле переключать его каждый раз незачем.
   */
  const [showAllPlaces, setShowAllPlaces] = useState(false);
  useEffect(() => {
    try { setShowAllPlaces(window.localStorage.getItem(ALL_PLACES_KEY) === '1'); } catch { /* нет хранилища — только маршрут */ }
  }, []);
  const toggleAllPlaces = useCallback(() => {
    setShowAllPlaces(v => {
      const next = !v;
      try { window.localStorage.setItem(ALL_PLACES_KEY, next ? '1' : '0'); } catch { /* квота — не страшно */ }
      return next;
    });
  }, []);
  /**
   * Диагностика своей карты — принята здесь, а не показана внутри неё.
   *
   * Скрин владельца 01.09: строка на карте была, её накрывала непрозрачная
   * карточка статуса, стоящая выше по z-index в СОСЕДНЕМ стекинг-контексте
   * (карта — `fixed inset-0 z-0`, приборная колонка — `z-10`). Поднять
   * z-index внутри самой карты это не лечит: дочерний контекст не может
   * перекрыть родителя соседа. См. `VedarMap.onDiagnostic`.
   */
  const [vedarDiag, setVedarDiag] = useState<string | null>(null);
  /**
   * Покрытие пакета словами (05.09). Паспорт пакета (lib/map/pack-manifest)
   * знает число объектов по слоям OSM; если троп и дорог там ноль, карта
   * обязана сказать это САМА — иначе «данных нет» и «слой не пришёл»
   * выглядят одинаково: рельеф есть, линий нет (§4.0). Нет паспорта — молчим:
   * «не знаю» — не «пусто».
   */
  const [coverageNote, setCoverageNote] = useState<string | null>(null);
  /**
   * Ручка своей карты — для кнопок масштаба в приборном ряду. Внутри карты
   * они стояли на середине высоты, и нижний лист их накрывал (скрин
   * владельца 02.09 08:18: тёмный квадрат торчал из-под карточки).
   */
  const [mapCtl, setMapCtl] = useState<VedarMapHandle | null>(null);
  // Ориентация карты по тапу на компас: север сверху или по курсу (аудит 20.12).
  const [mapOrientation, setMapOrientation] = useState<'north' | 'course'>('north');
  const toggleMapOrientation = useCallback(() => {
    setMapOrientation((prev) => {
      const next = prev === 'north' ? 'course' : 'north';
      if (next === 'north') mapCtl?.setBearing?.(0);
      return next;
    });
  }, [mapCtl]);
  // Ручка масштаба запасной Leaflet-подложки — только для кнопок «+ / −» в
  // приборном ряду (макет 24.09). fitLine и прочее своё ей не положено:
  // у Leaflet вид по маркерам строится внутри него самого.
  const [leafletZoomCtl, setLeafletZoomCtl] = useState<LeafletZoomHandle | null>(null);
  /**
   * Карточка точки — как в навигаторе (владелец 05.09, «посмотри, как у
   * референсов навигационных это работает»): тап по карте ставит булавку и
   * открывает снизу карточку с координатами, «скопировать», «проложить
   * сюда» и передачей в чужой навигатор; тап по своей синей точке — ту же
   * карточку для «я». Первая редакция была коробкой координат поверх карты
   * и владельцу не подошла — координаты в навигаторе принадлежат ТОЧКЕ, а
   * не углу экрана.
   */
  const [pointCard, setPointCard] = useState<{ kind: 'pin' | 'me'; lat: number; lng: number; name?: string | null } | null>(null);
  /** Прокладка запущена С КАРТОЧКИ — тогда найденный автопуть открывается на карте сам, без списка вариантов. */
  const cardBuildRef = useRef(false);
  /** Номер последнего запрошенного превью: ответ с прежним номером опоздал. */
  const previewSeqRef = useRef(0);
  const [cardRoute, setCardRoute] = useState<PointCardRouteState>({ phase: 'idle' });
  useEffect(() => { setCardRoute({ phase: 'idle' }); cardBuildRef.current = false; }, [pointCard]);
  /**
   * Все собранные пакеты — карта подкладывает соседние районы по видимой
   * области (скрин 08:21: «карты нет других районов»). Считается один раз
   * на адрес хранилища; реестр статичен.
   */
  const regionPacks = useMemo(() => builtRegionPacks(mapPackBaseUrl), [mapPackBaseUrl]);
  // Тема страницы — карте: она считает цвета в WebGL и каскада не видит.
  // 02.09: интерфейс светлый, карта под ним принудительно тёмная.
  const documentTheme = useDocumentTheme();
  // Центр карты фиксируется В МОМЕНТ открытия. LeafletMap пересоздаёт карту
  // при смене identity center/markers — живые coords в center убивали карту
  // на каждом GPS-тике: тайлы не успевали грузиться (вечно-серый фон),
  // маркеры «прыгали», а «вы здесь» не отрисовывался (скрины владельца
  // 2026-07-18). Живую позицию рисует сам LeafletMap (showUserLocation).
  const [mapCenter, setMapCenter] = useState<[number, number] | undefined>(undefined);
  const [modalRoutes, setModalRoutes] = useState<RoutePreview[]>([]);
  const [modalError, setModalError] = useState<string | null>(null);
  // Для какой строки поиск уже ответил (или не смог) — пока не ответил,
  // автовыбор цели ждёт: иначе место из ссылки обгоняло бы готовые треки.
  const [searchDoneFor, setSearchDoneFor] = useState<string | null>(null);
  // Место, с карточки которого пришли (?place=, 24.11): цель известна и без
  // маршрутов каталога. 'none' — ссылка его не несла (старая ссылка, ручной
  // ввод), 'loading' — читаем, 'failed' — не прочиталось.
  const [linkedPlace, setLinkedPlace] = useState<LinkedPlace | null>(null);
  const [linkedPlacePhase, setLinkedPlacePhase] = useState<'none' | 'loading' | 'ok' | 'failed'>('none');
  // Навигаторный выбор (фидбэк владельца 2026-07-19): ищем по НАЗВАНИЮ МЕСТА,
  // варианты смотрим на карте и только потом фиксируем маршрут.
  const [modalQuery, setModalQuery] = useState('');
  const [searchRoutes, setSearchRoutes] = useState<RoutePreview[]>([]);
  // Deep-link с карточки места (§9 CLAUDE.md, «Маршруты» → сюда): предзаполняет
  // то же поле поиска, что человек заполнил бы сам, — не отдельная ветка кода,
  // поэтому идёт по тем же путям/группировке/ошибкам, что и ручной ввод.
  //
  // auto=1 (владелец 30.08: «сразу на маршруте от места, где находится
  // пользователь») сверх этого доводит дело до конца САМ — цель и старт
  // отмечает первым найденным совпадением и живым GPS, а не оставляет два
  // тапа человеку. Каждый шаг — свой одноразовый ref, не state: после
  // автовыбора человек волен нажать «Изменить» и передумать, и повторный
  // рендер эффекта не обязан отменять его решение обратно.
  const cameFromPlaceRef = useRef(false);
  const autoDestConsumedRef = useRef(false);
  const autoOriginConsumedRef = useRef(false);
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('q');
      if (q && q.trim()) {
        setModalQuery(q.trim());
        if (params.get('auto') === '1') {
          cameFromPlaceRef.current = true;
          // ВЫБОР ЦЕЛИ ОТКРЫВАЕТСЯ ЯВНО (правка 15.09).
          //
          // Владелец: «при переходе по ссылке "Пройти сюда с компасом и GPS"
          // открывается не Раздолье Камчатки, а последняя сохранённая точка».
          //
          // Причина: поиск по имени работает, только пока виден выбор цели
          // (`pickerVisible = showRouteModal || нет активного маршрута`). Если
          // у человека уже был сохранён активный маршрут, выбор не показан,
          // поиск не запускается, `q` из адреса остаётся в невидимом поле — и
          // экран честно навигирует по ПРЕЖНЕМУ маршруту. Снаружи это
          // выглядит как «ссылка ведёт не туда», и в поле это опаснее
          // неработающей ссылки: компас уверенно указывает на чужую точку.
          //
          // Сохранённый маршрут при этом НЕ стирается: человек мог быть на
          // нём прямо сейчас. Открывается выбор поверх — и решение остаётся
          // за человеком, как того и требовало решение владельца 30.08
          // (автовыбор доводит до цели, но не отменяет «Изменить»).
          setShowRouteModal(true);
        }
        // Само место из ссылки (24.11): координата — из базы по id, не из
        // адреса. Не прочиталось — цель ищется по имени, как до этого дня,
        // и пустой поиск говорит, что место не прочиталось.
        const placeId = linkedPlaceIdFrom(params.get(TRAIL_PLACE_PARAM));
        if (placeId) {
          const query = q.trim();
          setLinkedPlacePhase('loading');
          fetch(`/api/places/${encodeURIComponent(placeId)}?view=0`)
            .then(r => (r.ok ? r.json() : null))
            .then((json: unknown) => {
              const place = linkedPlaceFromApi(json, query);
              setLinkedPlace(place);
              setLinkedPlacePhase(place ? 'ok' : 'failed');
              if (!place) console.error('[trail] место из ссылки не прочиталось', { code: 'linked_place_unreadable' });
            })
            .catch((err: unknown) => {
              console.error('[trail] место из ссылки не прочиталось', { code: 'linked_place_fetch', message: err instanceof Error ? err.message : String(err) });
              setLinkedPlacePhase('failed');
            });
        }
      }
    } catch { /* параметра нет — ничего не меняем */ }
  }, []);

  // Destination-first (владелец 27.08): фиксированная карточка места, пока
  // не выбран конкретный путь к ней. null — список карточек мест, не путей.
  const [selectedDestination, setSelectedDestination] = useState<DestinationOption | null>(null);
  // Откуда начинаем (владелец 27.08, PR 4 роадмапа) — НЕЗАВИСИМАЯ от цели
  // сущность: своё состояние, не поле внутри DestinationOption. Смена
  // старта не трогает и не сбрасывает зафиксированную цель (критерий PR 4).
  const [selectedOrigin, setSelectedOrigin] = useState<Origin | null>(null);

  // Автовыбор цели по деплинку: место с готовыми путями из поиска, а если
  // маршрутов каталога к нему нет — само место из ссылки (24.11, «Урочище
  // Аквариум»: карточка путь построила, экран ответил «Ничего не нашлось»).
  useEffect(() => {
    if (!cameFromPlaceRef.current || autoDestConsumedRef.current) return;
    const query = modalQuery.trim();
    const { destinations } = groupRoutesByDestination(searchRoutes, query);
    const picked = autoDestination({
      destinations, linked: linkedPlace, linkedPhase: linkedPlacePhase,
      searchDone: searchDoneFor === query, query,
    });
    if (picked) {
      autoDestConsumedRef.current = true;
      setSelectedDestination(picked);
    }
  }, [searchRoutes, modalQuery, searchDoneFor, linkedPlace, linkedPlacePhase]);

  // Автовыбор старта: текущая позиция, как только у GPS есть фикс. Второй
  // опрос геолокации не заводим — coords уже идёт с датчика самого экрана.
  useEffect(() => {
    if (!cameFromPlaceRef.current || autoOriginConsumedRef.current || !coords) return;
    autoOriginConsumedRef.current = true;
    setSelectedOrigin({ kind: 'current', lat: coords.lat, lon: coords.lng, accuracyM: coords.accuracy ?? undefined });
  }, [coords]);
  // Клик по карте создаёт coordinate-цель ИЛИ coordinate-старт (владелец
  // 27.08, PR 3+4 роадмапа) — какую из двух, решает режим. Карта появляется,
  // только когда человек сам её открыл.
  const [mapPickMode, setMapPickMode] = useState<'destination' | 'origin' | null>(null);
  /**
   * Правка 30.08 (живая жалоба владельца: «весь путь выбора конечной точки
   * ломаный... как у всех нормальных навигаторов: выбрал место, поставил
   * точку, точка прилипла к карте»).
   *
   * Раньше тап по карте СРАЗУ фиксировал координату и закрывал карту —
   * без единого кадра, где видно, куда именно попал палец. Человек не мог
   * ни проверить точку, ни поправить промах, ни увидеть подтверждение —
   * тап срабатывал как выстрел, не как разговор. Обычные навигаторы (Яндекс,
   * 2ГИС, Google) ведут иначе: тап роняет пину, пина остаётся на карте
   * («прилипает»), и только явное «Поставить точку здесь» фиксирует выбор.
   *
   * pickedCoord — куда упала пина, ДО подтверждения. mapPickCenter/Zoom —
   * стартовый вид мини-карты, вычисляется ОДИН РАЗ при открытии режима (не
   * из живых coords на каждый рендер — так уже дважды ловили ремонт карты
   * на каждый GPS-тик, см. MAP_PICK_DEFAULT_CENTER выше и комментарий у
   * panTo в LeafletMap.tsx).
   */
  const [pickedCoord, setPickedCoord] = useState<{ lat: number; lon: number } | null>(null);
  const [mapPickCenter, setMapPickCenter] = useState<[number, number]>(MAP_PICK_DEFAULT_CENTER);
  const [mapPickZoom, setMapPickZoom] = useState(8);
  // Машина состояний построения пути (владелец 27.08, PR 5A; транспорт —
  // 28.08, PR 5B-1): idle — старт ещё не выбран; building — запрос идёт;
  // done — есть ответ. build() ходит на сервер (httpRouteBuilder), но
  // провайдер за ним не выбран — сегодня ответ всегда unsupported, честно
  // сформированный сервером, не локальной заглушкой.
  const [buildPhase, setBuildPhase] = useState<
    { phase: 'idle' } | { phase: 'building' } | { phase: 'done'; result: RouteBuildResult }
  >({ phase: 'idle' });
  // Повторный запрос без смены origin/destination — например, кнопка
  // «Повторить» после failed. Смена этого числа перезапускает эффект ниже.
  const [buildRetryTick, setBuildRetryTick] = useState(0);
  const [searching, setSearching] = useState(false);
  /** Поиск не дошёл до сервера — это не «ничего не нашлось» (§4.0). */
  const [searchFailed, setSearchFailed] = useState(false);
  const [preview, setPreview] = useState<{
    id: string; title: string; wps: SavedWaypoint[]; grade: PassportGrade | null;
    /** Черта: можно ли обещать ведение. Считается на сервере — см. openPreview. */
    navigability: PreviewNavigability | null;
    /** Линия маршрута и её источник: без них предпросмотр рисовал прямые между точками. */
    track: Array<[number, number]> | null; geometrySource: string | null;
  } | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  /** Отказ по конкретному варианту: показывается у его строки, а не вместо списка. */
  const [previewError, setPreviewError] = useState<{ id: string; text: string } | null>(null);
  /**
   * Предпросмотр РАССЧИТАННОГО автопути — намеренно ОТДЕЛЬНОЕ состояние от
   * `preview` выше (владелец 28.08, план рендеринга calculated_car). `preview`
   * собирается из waypoints каталожного маршрута (`wps`) и открывается через
   * запрос к /api/routes/[id]; у calculated_car нет ни каталожной записи, ни
   * набора точек — вся геометрия уже лежит в RouteOption.calculated. Смешать
   * их в одном состоянии значило бы либо собирать линию из wps (запрещено
   * планом), либо посылать синтетический id на сервер.
   */
  const [calculatedPreview, setCalculatedPreview] = useState<{
    title: string; route: CalculatedCarRoute;
  } | null>(null);
  /** Ошибка геометрии рассчитанного пути — провайдер вернул непригодный GeoJSON. */
  const [calculatedPreviewError, setCalculatedPreviewError] = useState<string | null>(null);
  /**
   * Способ передвижения для ПОСТРОЕНИЯ ПУТИ Origin → Destination (владелец
   * 28.08) — НЕ то же самое, что `travelMode` выше (тот выбирает пеший/
   * авто темп для уже идущей навигации по активному маршруту). Сервер 5B-1
   * подключает провайдера ТОЛЬКО для mode: 'car' — режим 'foot' остаётся
   * честным unsupported до PR 5B-2. Дефолт — 'car' (владелец 05.09,
   * «маршруты не прокладываются»): с дефолтом 'foot' экран отвечал
   * «Построение пути пока недоступно» каждому, кто не тронул переключатель,
   * то есть почти всем, — при живом дорожном графе за режимом 'car'.
   */
  const [buildTravelMode, setBuildTravelMode] = useState<RouteBuildMode>('car');
  const modalSearchRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewCacheRef = useRef<Map<string, {
    wps: SavedWaypoint[]; grade: PassportGrade | null; navigability: PreviewNavigability | null;
    track: Array<[number, number]> | null; geometrySource: string | null;
  }>>(new Map());
  const [tileDl, setTileDl] = useState<{ done: number; total: number; unit: 'МБ' | 'файлов' } | null>(null);
  /** Массовая закачка карты отключена (M0, владелец 28.08) — причина словами. */
  const [saveMapError, setSaveMapError] = useState<string | null>(null);
  /** План скачивания: сколько это будет весить, пока не скачано. */
  const [mapPlan, setMapPlan] = useState<RouteMapPlan | null>(null);
  /**
   * Почему плана НЕТ — третье состояние (§4.0).
   *
   * Снимок владельца 07.09: на экране «На маршруте» строка «Карта не
   * сохранена — в поле не откроется», и ни одной кнопки, которой это можно
   * исправить. Причина была в коде: `loadMapPlan` глотал отказ дважды —
   * `if (!res.ok || ...) return;` и пустой `catch`, — а блок сохранения
   * рисуется только при `mapPlan`. То есть отказ сервера превращался в
   * отсутствие действия, без единого слова.
   *
   * Комментарий у того `catch` гласил «план — удобство, а не условие
   * выхода». В интерфейсе всё наоборот: без плана сохранить карту нечем, и
   * человек уходит в поле без карты, прочитав предупреждение, на которое
   * нельзя ответить.
   */
  const [mapPlanError, setMapPlanError] = useState<string | null>(null);
  /** Заявление о том, что уже лежит в телефоне. */
  const [savedMap, setSavedMap] = useState<SavedMapRecord | null>(null);
  /**
   * Пересказ вердикта о ведении: что ответил сервер на `?explain=1`.
   *
   * `text` пуст, когда модель не ответила или её ответ не прошёл проверку —
   * тогда на экране остаются сухие причины, и это не ошибка, а исход.
   */
  const [navExplain, setNavExplain] = useState<
    { routeId: string; loading: boolean; text: string | null } | null
  >(null);
  /**
   * ПРОВЕРКА этого заявления делом: сколько тайлов коридора Cache Storage
   * отдаёт на самом деле. Запись в localStorage и тайлы в кэше живут
   * порознь, и система вправе вычистить второе, не тронув первое, — тогда
   * «Карта сохранена · 47 МБ · вчера» становится неправдой ровно к выходу.
   * null — ещё не проверяли.
   */
  const [mapCoverage, setMapCoverage] = useState<CoverageReport | null>(null);
  const [dropping, setDropping] = useState(false);
  const [dropNote, setDropNote] = useState<string | null>(null);
  /**
   * Состояние полевого пакета по ассетам (карта/линия/точки/условия) —
   * проверкой, не памятью: verifyFieldPack пробует Cache Storage и меряет
   * возраст снимка условий. null — пакета нет.
   */
  const [packStates, setPackStates] = useState<PackAssetState[] | null>(null);
  /** Сам манифест пакета — для листа «Условия» (снимок работает без сети). */
  const [pack, setPack] = useState<FieldPackManifest | null>(null);
  /** Редакция маршрута из паспорта — пакет привязывается к ней. */
  const [routeVersion, setRouteVersion] = useState<number | null>(null);
  /** Лист «Условия»: снимок из пакета + живой статус при связи. */
  const [showConditions, setShowConditions] = useState(false);
  const [liveSafety, setLiveSafety] = useState<PackSafetySnapshot | null>(null);
  /** Лист «Группа»: состояние брифинга и экстренная связь. */
  const [showGroup, setShowGroup] = useState(false);
  /**
   * «Продолжить намеренно»: карточка восстановления сворачивается до строки.
   * Ключ — род состояния, а не флаг: новое состояние (ушли с линии после
   * того, как приглушили «карта не сохранена») обязано показаться заново.
   */
  const [mutedRecovery, setMutedRecovery] = useState<string | null>(null);
  /** Свой след: крошки, по которым возвращаются, когда отказало остальное. */
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const crumbsRef = useRef<Crumb[]>([]);
  const crumbsRouteRef = useRef<string | null>(null);
  /**
   * Идёт ли запись трека по кнопке. След пишется ТОЛЬКО при true (владелец
   * 02.09: «трек записывал в движении, а не по кнопке — нам такие маршруты не
   * нужны»). Ref, а не state: читается внутри колбэка watchPosition, который
   * живёт дольше любого рендера. Заполняется эффектом ниже, у recorder.
   */
  const recordingRef = useRef(false);
  // Судьба Service Worker: без него офлайн-контура нет, и полевой экран
  // обязан сказать это до выхода, а не оставить человека гадать в поле,
  // почему «сохранённая» карта не открылась.
  const swReg = useSwRegistration();

  /**
   * План скачивания карты — сколько это будет весить.
   *
   * Раньше тайлы качались молча в фоне при первом открытии маршрута. Замысел
   * добрый, исполнение нет: человек не знал ни что качается, ни сколько это
   * весит, ни скачалось ли вообще, — а мобильный трафик тратился без спроса.
   * Проверить готовность было нечем, и единственный момент, когда это можно
   * проверить, наступал уже без связи.
   *
   * Теперь связь тратится по нажатию, а до нажатия виден вес.
   */
  const loadMapPlan = useCallback(async (routeId: string) => {
    try {
      const raw = localStorage.getItem(savedMapKey(routeId));
      const rec = parseSavedMap(raw);
      setSavedMap(rec);
      // Запись есть — это ещё не карта. Спрашиваем хранилище, пока связь
      // и время есть: в поле выяснять будет поздно.
      // Саму проверку ведёт отдельный эффект: у него есть обе половины —
      // список нужных тайлов из плана сервера и запись о закачке.
    } catch { /* хранилище может быть закрыто — не повод падать */ }
    if (typeof navigator === 'undefined') return;
    // План и его отказы — в lib/offline/route-map-save: то же правило зовёт
    // карточка маршрута, и двух правил больше нет (25.09).
    const res = await planRouteMap(routeId, regionPacks);
    if (crumbsRouteRef.current && crumbsRouteRef.current !== routeId) return;
    if (!res.ok) { setMapPlanError(res.error); return; }
    setMapPlanError(null);
    setMapPlan(res.plan);
  }, [regionPacks]);

  /**
   * Сверить заявление о скачанной карте с тем, что в телефоне НА САМОМ ДЕЛЕ.
   *
   * Считается только когда есть обе половины: список нужных тайлов (из плана
   * сервера) и запись о том, что закачка была. Без записи считать нечего —
   * «не скачано» это отдельное состояние, и выдавать его за «0% на месте»
   * нельзя (§4.0): первое зовёт нажать кнопку, второе означает, что система
   * вычистила кэш.
   *
   * Проверка идёт по Cache Storage и сети не требует — то есть работает и
   * тогда, когда связь уже потеряна, а это ровно тот момент, когда вопрос
   * «а карта-то есть?» задают всерьёз.
   */
  useEffect(() => {
    // Без связи плана сервера нет — спрашиваем по пробе из самой записи.
    const urls = mapPlan?.urls ?? savedMap?.sampleUrls;
    if (!savedMap || !urls || urls.length === 0) {
      setMapCoverage(null);
      return;
    }
    let cancelled = false;
    void probeCoverage(urls).then((r) => {
      if (!cancelled) setMapCoverage(r);
    });
    return () => { cancelled = true; };
  }, [savedMap, mapPlan]);

  /**
   * Собрать манифест полевого пакета: линия + точки + снимок условий +
   * запись о карте — одной записью в IndexedDB. Снимок условий кладётся
   * при сборке: в поле связи не будет, а его возраст обязан быть виден.
   */
  const assemblePack = useCallback(async (routeId: string, failedTiles: number, persisted: boolean) => {
    let safety: PackSafetySnapshot | null = null;
    try {
      const res = await fetch('/api/public/safety-status');
      const j = await res.json() as { success?: boolean; data?: Record<string, unknown> };
      const d = j?.data;
      if (j?.success && d) {
        // Руководство кладём В ПАКЕТ вместе с тревогой (#1485): в поле сети
        // не будет, а «что делать» нужно именно там. Справочник
        // детерминированный — никаких запросов и никакой модели.
        const topType = typeof d.topType === 'string' ? d.topType : null;
        const g = alertGuidance(topType);
        safety = {
          hasAlert: d.hasAlert === true,
          maxSeverity: Number(d.maxSeverity) || 0,
          topTitle: typeof d.topTitle === 'string' ? d.topTitle : null,
          source: typeof d.source === 'string' ? d.source : '',
          at: Date.now(),
          unavailable: d.unavailable === true,
          topType,
          guidance: g.steps,
          guidanceKnown: g.known,
        };
      }
    } catch { safety = null; }
    // Зоны опасности (вулканы, термальные поля, цунами, медвежьи наблюдения)
    // — в кеш телефона вместе с пакетом: в поле сети не будет (#2095).
    const zonesOutcome = await refreshGeofenceZones();
    if (zonesOutcome === 'failed') {
      console.warn('[field-pack] зоны опасности не обновлены — в поле останется прежний кеш');
    }
    const now = Date.now();
    const manifest = {
      routeId,
      routeVersion: routeVersion ?? 1,
      title: activeRouteTitle,
      createdAt: now,
      updatedAt: now,
      route: { track, trackDm, geometrySource: geometrySource ?? null, relief },
      waypoints,
      tiles: mapPlan ? {
        total: mapPlan.tiles, failed: failedTiles, droppedZooms: mapPlan.dropped,
        coverage: mapPlan.coverage, bufferKm: mapPlan.bufferKm, mb: mapPlan.mb,
        sampleUrls: packSample(mapPlan.urls, SAVED_PROBE_SIZE),
      } : null,
      safety,
      storage: { persistent: persisted },
    } satisfies FieldPackManifest;
    try { await saveFieldPack(manifest); } catch { /* квота/приватный режим — покажет verify */ }
    setPack(manifest);
    try { setPackStates(await verifyFieldPack(manifest)); } catch { /* ignore */ }
  }, [mapPlan, track, trackDm, geometrySource, relief, waypoints, activeRouteTitle, routeVersion]);

  /** Поднять и перепроверить сохранённый пакет маршрута. */
  const refreshPackStates = useCallback((routeId: string) => {
    loadFieldPack(routeId)
      .then(async p => {
        setPack(p);
        setPackStates(p ? await verifyFieldPack(p) : null);
      })
      .catch(() => { setPack(null); setPackStates(null); });
  }, []);

  /** Открыть «Условия»: снимок из пакета сразу, живой статус — если есть связь. */
  const openConditions = useCallback(() => {
    setShowConditions(true);
    fetch('/api/public/safety-status')
      .then(r => r.json())
      .then((j: unknown) => {
        const d = (j as { success?: boolean; data?: Record<string, unknown> } | null)?.data;
        if (!(j as { success?: boolean } | null)?.success || !d) return;
        // Недоступность источника — не «спокойно»: живым снимком не считается.
        if (d.unavailable === true) return;
        // Живой снимок несёт руководство так же, как и пакетный: иначе
        // «что делать» появлялось бы только у тех, кто скачал пакет.
        const liveType = typeof d.topType === 'string' ? d.topType : null;
        const lg = alertGuidance(liveType);
        setLiveSafety({
          hasAlert: d.hasAlert === true,
          maxSeverity: Number(d.maxSeverity) || 0,
          topTitle: typeof d.topTitle === 'string' ? d.topTitle : null,
          source: typeof d.source === 'string' ? d.source : '',
          at: Date.now(),
          unavailable: false,
          topType: liveType,
          guidance: lg.steps,
          guidanceKnown: lg.known,
        });
      })
      .catch(() => { /* офлайн — остаёмся на снимке пакета */ });
  }, []);

  /** Скачать полевой пакет маршрута по явному нажатию (карта — самый тяжёлый ассет). */
  /**
   * Убрать полевой пакет вместе с его картой.
   *
   * `removeFieldPack` считает, какие тайлы не держит больше никто, и отдаёт
   * их service worker'у. Возврат `null` означает «тайлы снять не удалось» —
   * запись пакета при этом всё равно снимается, но выдавать это за
   * освобождённое место нельзя.
   */
  const dropPack = useCallback(async (routeId: string) => {
    setDropping(true);
    try {
      const released = await removeFieldPack(routeId);
      setSavedMap(null);
      setPackStates(null);
      // Отдельная строка, а не общий статус экрана: «пакет убран» и «место
      // не освободилось» — разные сообщения, и второе нельзя проглотить.
      setDropNote(released === null ? 'Пакет убран, но карту из хранилища снять не удалось' : null);
    } finally {
      setDropping(false);
    }
  }, []);

  const activeRouteId = useCallback((): string | null => {
    if (crumbsRouteRef.current) return crumbsRouteRef.current;
    try { return localStorage.getItem('active_trail_route_id'); } catch (err) { logSwallowedFailure('trail', 'read active_trail_route_id', err); return null; }
  }, []);

  const saveMap = useCallback(async (routeId: string) => {
    // Три немых `return` стояли здесь до 15.09, и каждый из них означал для
    // человека одно: нажал — не произошло НИЧЕГО (снимок владельца «кнопка
    // скачать не работает»). Молчание на экране подготовки к выходу читается
    // как «сохранилось» (§4.0).
    //
    // Закачка своих пакетов и все её отказы — в lib/offline/route-map-save:
    // тем же правилом сохраняет карточка маршрута (25.09).
    if (!mapPlan) {
      setSaveMapError('План карты ещё не посчитан — подождите или обновите экран');
      return;
    }
    setSaveMapError(null);
    const res = await saveRouteMap(routeId, mapPlan, setTileDl);
    // Прогресс снимается и после удачи, и после отказа: иначе кнопка
    // навсегда останется «занята».
    setTileDl(null);
    if (!res.ok) {
      setSaveMapError(res.error);
      return;
    }
    setSaveMapError(res.warning);
    setSavedMap(res.rec);
    // Пакет собирается той же кнопкой: карта, линия, точки и снимок
    // условий — один шаг, а не три разных «сохранить».
    void assemblePack(routeId, res.failed.length, res.persisted);
  }, [mapPlan, assemblePack]);

  // Карта маршрута легла сама (#5022) или её стёрли — строка «Карта не сохранена» не должна врать.
  useEffect(() => {
    const reread = (e: Event) => {
      const routeId = (e as CustomEvent<string>).detail;
      if (crumbsRouteRef.current !== routeId) return;
      const note = takeAutoMapNote(routeId);
      if (note) setSaveMapError(note);
      try {
        const rec = parseSavedMap(localStorage.getItem(savedMapKey(routeId)));
        setSavedMap(rec);
        if (!note && rec?.failedFiles === 0) setSaveMapError(null); // карта легла — прежняя причина неверна
      } catch (err) { logSwallowedFailure('trail', 'read saved map', err); }
    };
    window.addEventListener(SAVED_MAP_EVENT, reread);
    return () => window.removeEventListener(SAVED_MAP_EVENT, reread);
  }, []);

  // Shared route loader. Точки маршрута нужны в поле без связи, поэтому:
  // сперва поднимаем из localStorage-кэша (офлайн-стойко), затем обновляем из
  // API если есть сеть и перекладываем в кэш на будущее.
  const fetchRouteWaypoints = useCallback((routeId: string) => {
    // Ключ кэша ВЕРСИОНИРОВАН. Записи прежнего ключа сняты по старым
    // правилам — до того, как «рядом» перестало быть точкой пути (§4.1,
    // миграция 874). Новая сборка честно фильтрует их при записи, но при
    // открытии экрана читает кэш ПЕРВЫМ (чтобы работать офлайн) — и рисует
    // чужие точки, пока не придёт ответ сети. На телефоне владельца 21.08
    // это была ломаная через полуостров у маршрута длиной полтора километра.
    // Смена ключа — честный сброс: старое знание построено по правилам,
    // которых больше нет.
    const routeChanged = lastRouteIdRef.current !== null && lastRouteIdRef.current !== routeId;
    lastRouteIdRef.current = routeId;
    setRouteLoadError(null);
    const cacheKey = `trail_route_wps_v2_${routeId}`;
    try { localStorage.removeItem(`trail_route_wps_${routeId}`); } catch { /* приватный режим */ }

    // 1. Мгновенно из кэша — работает офлайн
    let hadCache = false;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { title: string | null; waypoints: SavedWaypoint[]; navVerdict?: unknown };
        if (Array.isArray(parsed.waypoints) && parsed.waypoints.length > 0) {
          // Точки сохранены прежней версией — отметки в них нет; для того же
          // маршрута уже известное не стираем.
          const savedVerdict = navigabilityVerdictOf(parsed.navVerdict);
          setNavVerdict(prev => savedVerdict ?? (routeChanged ? null : prev));
          // Открылся другой маршрут — прежняя линия не его. Без сети и без
          // пакета она оставалась под новым названием, и сигнал схода звал бы
          // на чужой путь.
          if (routeChanged) {
            setTrack(null);
            setTrackDm(null);
            setGeometrySource(undefined);
            setRelief(null);
          }
          setWaypoints(parsed.waypoints);
          setActiveRouteTitle(parsed.title);
          hadCache = true;
        }
      }
    } catch { /* битый кэш — игнорируем */ }

    // Запись о сохранённой карте лежит в телефоне и сети не ждёт. Прежде её
    // читал только loadMapPlan, а он зовётся после удачного ответа сервера:
    // без связи экран говорил «Карта не сохранена — офлайн не откроется» при
    // всех файлах на месте (замер 24.12, «Скалы Три Брата»).
    try { setSavedMap(parseSavedMap(localStorage.getItem(savedMapKey(routeId)))); } catch (err) { logSwallowedFailure('trail', 'read saved map', err); }

    // Пришли с карточки по «Начать навигацию», а карта сама не легла — причина здесь (#5022).
    const autoNote = takeAutoMapNote(routeId);
    if (autoNote) setSaveMapError(autoNote);

    // 2. Обновляем из сети (если есть) и кэшируем
    setIsLoadingRoute(true);
    fetch(`/api/routes/${routeId}`)
      .then(r => r.json())
      .then((j: unknown) => {
        if (typeof j !== 'object' || j === null || !(j as Record<string, unknown>).success) {
          // Кэш уже что-то показал — сеть просто не обновила его, это не
          // тупик. Для НОВОГО маршрута (кэша нет) тишина здесь — ровно тот
          // случай, что владелец увидел как «Начать» ничего не делает:
          // модалка закрылась, а activeRouteTitle остался от ПРЕЖНЕГО
          // маршрута, будто выбор не сработал вовсе.
          if (!hadCache) {
            const err = (j && typeof j === 'object' && typeof (j as Record<string, unknown>).error === 'string')
              ? (j as Record<string, unknown>).error as string
              : 'Сервер не смог отдать этот маршрут';
            setRouteLoadError(err);
          }
          return;
        }
        const data = (j as Record<string, unknown>).data as Record<string, unknown>;
        setActiveRouteTitle(data.title as string);
        // Рельеф приходит готовым; форму проверяем защитно — молчаливо
        // «нет данных» лучше, чем график из мусора.
        const rel = data.relief as {
          reliable?: unknown; ascentM?: unknown; descentM?: unknown; points?: unknown;
          elevationSource?: unknown;
        } | null | undefined;
        setRelief(rel && Array.isArray(rel.points) && rel.reliable === true
          ? {
              reliable: true,
              source: typeof rel.elevationSource === 'string' ? rel.elevationSource : null,
              ascentM: Number(rel.ascentM) || 0,
              descentM: Number(rel.descentM) || 0,
              points: (rel.points as Array<{ dM: number; zM: number }>).filter(
                p => Number.isFinite(p?.dM) && Number.isFinite(p?.zM),
              ),
            }
          : null);
        const tr = data.track;
        setTrack(Array.isArray(tr) && tr.length >= 2 ? (tr as Array<[number, number]>) : null);
        // Источник и трек ставятся из одного ответа — они описывают одну
        // и ту же линию. Строка → источник записан, иначе — честный null.
        setGeometrySource(typeof data.geometrySource === 'string' ? data.geometrySource : null);
        // Редакция маршрута из паспорта: полевой пакет привязывается к ней.
        const pp = data.passport as { version?: unknown } | null | undefined;
        setRouteVersion(typeof pp?.version === 'number' ? pp.version : null);
        const dm = (data as Record<string, unknown>).track_dm;
        setTrackDm(Array.isArray(dm) && Array.isArray(tr) && dm.length === tr.length
          ? (dm as number[])
          // Длины не совпали — шкале верить нельзя, и подставлять
          // «почти подходящую» нельзя тем более.
          : null);
        // Отметка свежести ставится по факту успешного ответа, а не по
        // открытию экрана: иначе «снимок от 14:32» означал бы «я посмотрел в
        // 14:32», а не «данные такие на 14:32».
        setLiveDataAt(Date.now());
        // «Рядом» — не точка пути: у Скал Три Брата краевой музей и батарея
        // Максутова числились этапами, и ход честно считал по ним 142 км
        // (поле, 20.08). Правило одно с предпросмотром — lib/on-route/field-waypoints.
        // Ноль путевых точек — ЗАКОННЫЙ результат, а не отказ: у Скал Три
        // Брата все 23 связи стали «рядом», путь описан одним треком. Прежний
        // код обновлял стейт и кэш только при непустом списке — телефон,
        // однажды скачавший 23 «этапа», жил на них вечно: полевой скрин 21.08
        // показывал 142.3 км через сутки после починки данных. Пустота обязана
        // перезаписывать кэш так же, как непустота.
        //
        // Ход при этом не теряется: точками становятся начало и конец снятой
        // линии — честные имена, ведение вдоль трека, дистанция по треку.
        const effective: SavedWaypoint[] = fieldWaypointsFromRoute(data);
        setWaypoints(effective);
        const verdict = navigabilityVerdictOf((data.navigability as { verdict?: unknown } | null | undefined)?.verdict);
        setNavVerdict(verdict);
        try { localStorage.setItem(cacheKey, JSON.stringify({ title: data.title as string, waypoints: effective, navVerdict: verdict })); } catch { /* квота */ }
        // Точка-сущность (гора, озеро, источник) не имеет ни route_waypoints,
        // ни трека — effective пустой, и план молча не запрашивался никогда:
        // кнопка «Сохранить полевой пакет» не появлялась для таких мест
        // (скрин из поля 04.09, «Верхне-Опальские термальные источники»).
        // /api/routes/[id]/offline-bundle умеет собрать пакет и по одним
        // lat/lng места (bbox вокруг точки, без коридора) — здесь просто не
        // спрашивали, если совпадала ещё и пустота waypoints.
        const hasOwnCoords = typeof data.lat === 'number' && typeof data.lng === 'number';
        if (effective.length > 0 || hasOwnCoords) {
          void loadMapPlan(routeId); // что уже скачано и сколько весит недостающее
        }
      })
      .catch(() => {
        // Офлайн — точки уже показаны из кэша. Линию поднимаем из полевого
        // пакета: без него поле без сети оставалось вовсе без трека, и
        // экран честно деградировал до наброска, теряя снятую линию,
        // которую человек видел при сохранении пакета.
        void loadFieldPack(routeId).then(pack => {
          if (!pack || !pack.route.track || pack.route.track.length < 2) {
            // Новый маршрут (кэша не было) и пакета для него тоже нет —
            // сети не дождались ни разу, показать нечего вовсе.
            if (!hadCache) setRouteLoadError('Нет связи, а офлайн-пакет для этого маршрута ещё не сохранён');
            return;
          }
          // Сохранённых точек этого маршрута нет — название и точки берём из
          // того же пакета. Одна линия встала бы под именем прежнего маршрута.
          if (!hadCache) {
            setActiveRouteTitle(pack.title);
            setWaypoints(pack.waypoints);
            if (routeChanged) setNavVerdict(null);
          }
          setTrack(pack.route.track);
          setTrackDm(pack.route.trackDm);
          setGeometrySource(pack.route.geometrySource);
          // В старом пакете высот нет: у того же маршрута известное не стираем.
          setRelief(prev => pack.route.relief ?? (routeChanged ? null : prev));
          setRouteVersion(pack.routeVersion);
        }).catch(() => {
          if (!hadCache) setRouteLoadError('Нет связи, а офлайн-пакет для этого маршрута ещё не сохранён');
        });
      })
      .finally(() => setIsLoadingRoute(false));
    // Состояние пакета — сразу из записи (и перепроверкой), не дожидаясь сети.
    refreshPackStates(routeId);
  }, [loadMapPlan, refreshPackStates]);

  // Network
  useEffect(() => {
    setIsOffline(!navigator.onLine);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, []);

  // Load active route on mount
  useEffect(() => {
    const routeId = localStorage.getItem('active_trail_route_id');
    arrivalRouteRef.current = routeId;
    if (!routeId) return;
    // Свой след поднимаем ДО первого фикса: он про уже пройденное, и ждать
    // спутников, чтобы показать вчерашний путь, незачем.
    crumbsRouteRef.current = routeId;
    try {
      // «Тихие» следы до v2 записаны без спроса — стираем, а не поднимаем.
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && isLegacyCrumbsKey(k)) localStorage.removeItem(k);
      }
      const raw = localStorage.getItem(crumbsKey(routeId));
      const restored = parseCrumbs(raw);
      crumbsRef.current = restored;
      setCrumbs(restored);
      // parseCrumbs теперь отсеивает недостоверные точки (правка 30.08,
      // «трек за пределы Камчатки») — если брак был в самом хранилище
      // (скрин владельца: след до Магаданской области), переписываем диск
      // очищенной версией сразу, не дожидаясь следующей крошки: иначе брак
      // переживёт этот визит и всплывёт снова при следующем открытии.
      const cleanedSerialized = serializeCrumbs(restored);
      if (raw !== null && raw !== cleanedSerialized) {
        localStorage.setItem(crumbsKey(routeId), cleanedSerialized);
      }
    } catch { /* хранилище закрыто — начнём след заново */ }
    fetchRouteWaypoints(routeId);
  }, [fetchRouteWaypoints]);

  // На iOS 13+ события ориентации не приходят, пока пользователь не разрешит
  // их ЖЕСТОМ. Без этого heading навсегда оставался нулём, а стрелка —
  // уверенно «на север» (аудит 09.08). Теперь это видно и починяемо кнопкой.
  useEffect(() => {
    if (compassNeedsPermission()) setCompassState('blocked');
  }, []);
  const enableCompass = useCallback(async () => {
    const ctor = (window as unknown as {
      DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
    }).DeviceOrientationEvent;
    try {
      const res = await ctor?.requestPermission?.();
      setCompassState(res === 'granted' ? 'unconfirmed' : 'off');
    } catch {
      setCompassState('off');
    }
  }, []);

  // Режим движения переживает перезапуск: в поле переключать его каждый раз —
  // лишний повод получить враньё во времени.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('on_route_travel_mode');
      if (saved === 'car' || saved === 'foot') setTravelMode(saved);
    } catch { /* приватный режим */ }
  }, []);
  const changeTravelMode = useCallback((m: TravelMode) => {
    setTravelMode(m);
    try { localStorage.setItem('on_route_travel_mode', m); } catch { /* приватный режим */ }
  }, []);

  // PWA днями живёт в фоне без перемонтирования: возврат на экран — рефетч
  // точек активного маршрута. Скрин владельца 2026-07-19: API уже отдавал
  // починенную координату, а приложение держало вчерашний state в памяти
  // (точка «в 285 км» при честных 13) — mount-рефетча для поля недостаточно.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const routeId = localStorage.getItem('active_trail_route_id');
      if (routeId) fetchRouteWaypoints(routeId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [fetchRouteWaypoints]);

  // Wake Lock: активен во время ведения по маршруту и перезахватывается после возврата из фона.
  const [wakeLockActive, setWakeLockActive] = useState(false);
  useEffect(() => {
    const routeActive = waypoints.length > 0 || Boolean(activeRouteTitle);
    if (!routeActive) { setWakeLockActive(false); return; }
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let cancelled = false;
    let wakeLock: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const wl = await (navigator.wakeLock as WakeLock).request('screen');
        if (cancelled) { await wl.release().catch((err) => logSwallowedFailure('trail', 'wakeLock release', err)); return; }
        wakeLock = wl;
        setWakeLockActive(true);
        wl.addEventListener('release', () => { if (!cancelled && wakeLock === wl) setWakeLockActive(false); });
      } catch (err) {
        setWakeLockActive(false);
        logSwallowedFailure('trail', 'wakeLock request', err);
      }
    };
    const onVis = () => { if (document.visibilityState === 'visible') void acquire(); };
    void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      setWakeLockActive(false);
      if (wakeLock) void wakeLock.release().catch((err) => logSwallowedFailure('trail', 'wakeLock cleanup', err));
    };
  }, [waypoints.length, activeRouteTitle]);

  // Прогрев куска карты убран сразу после ввода (09.08). Замысел был верный —
  // грузить, пока человек смотрит на компас, — но неудачная попытка отравляет
  // модуль: сборщик запоминает отвергнутое обещание, и нажатие на кнопку потом
  // не грузит ничего. На маршруте связь рвётся именно так, и цена промаха —
  // чёрный экран вместо карты. Ускорение не стоит такого риска; вместо него
  // карта теперь честно говорит о неудаче и предлагает повторить.

  // Sensors + timer — run once on mount; timer reads startTimeRef at call time
  useEffect(() => {
    // Азимут берём только там, где он привязан к земной системе координат:
    // webkitCompassHeading на iOS, событие deviceorientationabsolute или
    // alpha с флагом absolute. Без этого alpha отсчитывается от случайной
    // начальной ориентации телефона — выдавать её за север нельзя.
    //
    // Источника два, и они соперничают. На Android Chrome приходят ОБА
    // события, причём относительное — тоже постоянно. Пока оба шли в один
    // обработчик, относительное затирало честный азимут через такт, и
    // предупреждение «компас не подтверждён» висело вечно на исправном
    // магнитометре (владелец 09.08: «что за баг?»). Поэтому земной источник
    // выигрывает навсегда: увидели его хоть раз — относительное больше не
    // слушаем.
    const handleAbsolute = (e: DeviceOrientationEvent) => {
      const r = readHeading(e as DeviceOrientationEvent & { webkitCompassHeading?: number }, true);
      if (!r) return;
      sawAbsoluteRef.current = true;
      setHeading(r.heading);
      setCompassState(r.state);
    };
    const handleRelative = (e: DeviceOrientationEvent) => {
      if (sawAbsoluteRef.current) return;
      const r = readHeading(e as DeviceOrientationEvent & { webkitCompassHeading?: number });
      if (!r) return;
      setHeading(r.heading);
      setCompassState(r.state);
    };
    window.addEventListener('deviceorientationabsolute', handleAbsolute as EventListener, true);
    window.addEventListener('deviceorientation', handleRelative as EventListener);
    // Объект геолокации без функций (заглушка) — как её отсутствие (23.10);
    // разовый запрос и слежение проверяются порознь: есть одно — работает оно.
    const geoOnce = geolocationOnce();
    const geoWatch = geolocationWatch();
    let lastFixAt = 0;
    let refreshStaleFix: (() => void) | null = null;
    if (geoOnce || geoWatch) {
      /**
       * Первая точка — сразу, не дожидаясь спутников (03.10, владелец: «SOS
       * открывает координаты моментально, а на маршруте долго ищет»).
       *
       * Слежение ниже просит точный фикс не старше 5 с — его телефон отдаёт
       * только после спутников, а до того экран стоял на «GPS не получен» и
       * «Ждём сигнал GPS». SOS ту же задачу решает тремя запросами разом
       * (public/safety/geo-degradation.js), здесь — двумя первыми из них:
       *   - последняя точка, которую телефон уже знает (maximumAge: Infinity,
       *     ответ за доли секунды);
       *   - сетевая точка не старше 5 минут (вышки, Wi-Fi).
       * Старая точка не выдаётся за живую: её возраст берётся из
       * pos.timestamp, и fixInfo подписывает её «сигнал потерян N мин назад».
       * Свежая точка не затирается старой — побеждает больший timestamp;
       * живой фикс слежения всегда новее. В след и крошки такие точки не
       * идут: это не движение человека.
       *
       * Отказы этих двух запросов не показываются: про «GPS не отвечает»
       * говорит слежение, и третий голос о том же только путал бы.
       */
      const seedFix = (pos: GeolocationPosition) => {
        if (typeof pos.coords.accuracy === 'number' && !fixAccuracyPlausible(pos.coords.accuracy)) {
          setCoarseFixAccuracy(pos.coords.accuracy);
          return;
        }
        const t = pos.timestamp ?? Date.now();
        lastFixAt = Math.max(lastFixAt, t);
        setCoords(prev => (prev && prev.t >= t) ? prev : {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          alt: pos.coords.altitude,
          accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null,
          t,
        });
      };
      const seedSilent = () => { /* голос об отказе — у слежения ниже */ };
      geoOnce?.getCurrentPosition(seedFix, seedSilent,
        { enableHighAccuracy: false, maximumAge: Infinity, timeout: 1_000 });
      geoOnce?.getCurrentPosition(seedFix, seedSilent,
        { enableHighAccuracy: false, maximumAge: 300_000, timeout: 15_000 });
      watchRef.current = geoWatch ? geoWatch.watchPosition(
        pos => {
          // Свежий timestamp с точностью в десятки километров — не GPS, а
          // сетевой/IP-фолбэк геолокации браузера (живой скрин владельца
          // 29.08: ±64642 м → «7921 км до точки»). Отбрасываем ТУТ, у
          // источника: если принять его в coords, та же ложь разъедется по
          // approach/distToNext/RecoveryCard/точке на карте — точечные
          // проверки на каждом месте потребления гонялись бы за одной и той
          // же причиной по всему экрану. Не обновляя coords, ничего не
          // портим: пробел просто состарит текущий фикс честно, тем же
          // fixInfo, что уже отличает stale/dead от live.
          if (typeof pos.coords.accuracy === 'number' && !fixAccuracyPlausible(pos.coords.accuracy)) {
            setCoarseFixAccuracy(pos.coords.accuracy);
            return;
          }
          setGpsMessage(null);
          lastFixAt = Math.max(lastFixAt, pos.timestamp ?? Date.now());
          setCoords({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            alt: pos.coords.altitude,
            accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null,
            t: pos.timestamp ?? Date.now(),
          });
          // Курс по движению — только на ходу (от 1 м/с) и только конечный:
          // стоя GPS отдаёт мусорный heading, и выдавать его за курс нельзя.
          const spd = pos.coords.speed;
          const crs = pos.coords.heading;
          if (typeof spd === 'number' && spd >= 1 &&
              typeof crs === 'number' && Number.isFinite(crs)) {
            setGpsCourse({ heading: crs, t: pos.timestamp ?? Date.now() });
          }
          // След последнего получаса — из него считается живой темп. Держим
          // в ref: он не должен вызывать перерисовку на каждом GPS-тике.
          const t = Date.now();
          const track = trackRef.current;
          track.push({ lat: pos.coords.latitude, lng: pos.coords.longitude, t });
          const cutoff = t - 30 * 60 * 1000;
          while (track.length > 0 && track[0].t < cutoff) track.shift();

          // Крошки на диск: свой след — единственный способ вернуться, когда
          // отказало остальное. Прежний след жил в памяти полчаса и умирал
          // при перезагрузке, а телефон на морозе перезагружается сам.
          //
          // Пишем по пройденному расстоянию, а не по времени: час у ручья не
          // должен съесть квоту хранилища. Совпадение ссылок означает «точка
          // не добавила знания» — тогда и на диск ходить незачем.
          // Только пока идёт запись по кнопке — как у всех навигаторов. Без
          // записи след не пишется и не рисуется (владелец 02.09).
          const routeForCrumbs = crumbsRouteRef.current;
          if (routeForCrumbs && recordingRef.current) {
            const before = crumbsRef.current;
            const after = addCrumb(before, { lat: pos.coords.latitude, lng: pos.coords.longitude, t });
            if (after !== before) {
              crumbsRef.current = after;
              setCrumbs(after);
              try { localStorage.setItem(crumbsKey(routeForCrumbs), serializeCrumbs(after)); }
              catch { /* квота кончилась — след в памяти всё равно жив */ }
            }
          }
        },
        err => {
          // Раньше замечали только отказ в доступе (код 1), а «позиция
          // недоступна» и таймаут проходили молча — экран продолжал уверенно
          // показывать последние координаты.
          if (err.code === 1) setGpsError(true);
          else setGpsMessage(err.code === 3 ? 'GPS не отвечает' : 'GPS недоступен здесь');
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 }
      ) : null;
      /**
       * Человек стоит — часть телефонов слежения не шлёт: сообщать нечего. До
       * 31.12 экран через полминуты писал «последний сигнал N с назад», а
       * через две — «сигнал потерян», хотя GPS работал. Поэтому молчание
       * проверяется вопросом: ответил датчик точно — фикс свежий, не ответил
       * или ответил грубо — возраст стареет, как и должен.
       */
      let asking = false;
      refreshStaleFix = () => {
        if (!geoOnce || asking || lastFixAt === 0) return;
        if (Date.now() - lastFixAt < FIX_REFRESH_MS || document.visibilityState === 'hidden') return;
        asking = true;
        geoOnce.getCurrentPosition(
          pos => {
            asking = false;
            if (typeof pos.coords.accuracy === 'number' && pos.coords.accuracy > FIX_REFRESH_MAX_ACCURACY_M) return;
            setGpsMessage(null);
            seedFix(pos);
          },
          () => { asking = false; },
          { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
      };
    }
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1000);
    // Темп — раз в полминуты по следу: чаще незачем, а дёргать экран вредно.
    const paceTimer = setInterval(() => {
      setPaceKmh(paceFromTrack(trackRef.current, 900));
    }, 30_000);
    // Возраст последнего фикса стареет сам по себе — иначе «сигнал потерян»
    // не появится никогда: мёртвый GPS событий не шлёт.
    const ageTimer = setInterval(() => { setNowTick(Date.now()); refreshStaleFix?.(); }, 5_000);
    return () => {
      window.removeEventListener('deviceorientationabsolute', handleAbsolute as EventListener, true);
      window.removeEventListener('deviceorientation', handleRelative as EventListener);
      if (watchRef.current !== null) geoWatch?.clearWatch(watchRef.current);
      clearInterval(timer);
      clearInterval(paceTimer);
      clearInterval(ageTimer);
    };
  }, []); // startTimeRef is a ref — read at callback time, no restart needed

  /**
   * Старт с ближайшей точки — но только если человек УЖЕ на маршруте.
   *
   * Замысел был верный: тот, кто стоит посреди тропы, не должен получать «до
   * точки 1 — сорок километров назад». Условия у правила не было, и оно
   * срабатывало всегда.
   *
   * Полевой скрин 17.08, «Вулкан Козельский»: человек в городе, ближайшей из
   * трёх точек случайно оказалась последняя — экран написал «3 из 3». Прибор
   * объявил маршрут почти пройденным, когда к нему ещё не подошли: прогресс
   * полный, точек впереди нет, а идти — всё.
   *
   * Дальше ON_ROUTE_ENTRY_KM маршрут начинается с начала, а дорога от человека
   * до первой точки показывается подходом — тем, чем она и является.
   */
  const snappedRef = useRef(false);
  useEffect(() => {
    if (snappedRef.current || !coords || waypoints.length === 0) return;
    let best = 0, bestD = Infinity;
    waypoints.forEach((w, i) => {
      const d = haversine(coords.lat, coords.lng, w.lat, w.lng);
      if (d < bestD) { bestD = d; best = i; }
    });
    setCurrentWpIdx(bestD <= ON_ROUTE_ENTRY_KM ? best : 0);
    snappedRef.current = true;
    // Решение принято — с этого момента номер точки стоит сохранять.
    wpProgressReadyRef.current = true;
  }, [coords, waypoints]);

  /**
   * Прогресс по маршруту переживает закрытие экрана (владелец 09.10: «повторное
   * открытие не сохраняет точку, а ставит её в рандомном месте»).
   *
   * Раньше номер текущей точки жил только в памяти, а при открытии «прилипал»
   * к ближайшей точке по GPS: закрыл на третьей из пяти, открыл у первой —
   * цель прибора прыгала назад. Теперь при загрузке точек маршрута сперва
   * ищется сохранённый прогресс (lib/on-route/wp-progress: тот же маршрут, то
   * же число точек, не старше суток), и только если его нет — работает прежнее
   * правило по положению (field-entry-from-user).
   *
   * Восстановление идёт по ТОЧКАМ, не по фиксу: без GPS и без сети человек всё
   * равно видит, куда шёл. Ключ `${маршрут}:${число точек}` не даёт повторной
   * подстановке затереть шаги, сделанные после неё, когда сеть вернёт тот же
   * список поверх кэша.
   */
  const wpRestoredForRef = useRef<string | null>(null);
  const wpProgressReadyRef = useRef(false);
  /** Индекс, поставленный восстановлением: пока рендер его не увидел, писать нельзя. */
  const wpRestoreExpectRef = useRef<number | null>(null);
  useEffect(() => {
    if (waypoints.length === 0) return;
    let rid: string | null = lastRouteIdRef.current;
    try { rid = rid ?? localStorage.getItem('active_trail_route_id'); } catch { /* приват-режим */ }
    if (!rid) return;
    const tag = `${rid}:${waypoints.length}`;
    if (wpRestoredForRef.current === tag) return;
    wpRestoredForRef.current = tag;
    let res: ReturnType<typeof readWpProgress>;
    try { res = readWpProgress(localStorage, rid, waypoints.length, Date.now()); }
    catch { return; }
    if (res.ok) {
      wpRestoreExpectRef.current = res.idx;
      setCurrentWpIdx(res.idx);
      snappedRef.current = true;
      wpProgressReadyRef.current = true;
    } else if (res.reason === 'broken' || res.reason === 'stale' || res.reason === 'route_changed') {
      // Запись есть, но верить ей нельзя — об этом строка в консоли, а не молчание.
      console.warn(`[planning] прогресс маршрута не восстановлен: ${res.reason}`);
    }
  }, [waypoints]);

  useEffect(() => {
    if (!wpProgressReadyRef.current || waypoints.length === 0) return;
    const expect = wpRestoreExpectRef.current;
    if (expect !== null) {
      // Этот проход эффекта идёт в том же рендере, что и восстановление, и
      // currentWpIdx в нём ещё прежний: запись затёрла бы только что поднятое.
      if (currentWpIdx !== expect) return;
      wpRestoreExpectRef.current = null;
    }
    let rid: string | null = lastRouteIdRef.current;
    try { rid = rid ?? localStorage.getItem('active_trail_route_id'); } catch { /* приват-режим */ }
    if (!rid) return;
    try { writeWpProgress(localStorage, rid, currentWpIdx, waypoints.length, Date.now()); } catch { /* хранилища нет */ }
  }, [currentWpIdx, waypoints.length]);

  // Переход на следующую точку двигает весь маршрут, поэтому решается только
  // по фиксу, которому можно верить: при точности 300 м человек может стоять
  // в трёхстах метрах от точки, и «мы дошли» уведёт его от цели (аудит 09.08).
  useEffect(() => {
    if (!coords || waypoints.length === 0) return;
    const wp = waypoints[currentWpIdx];
    if (!wp) return;
    const dist = haversine(coords.lat, coords.lng, wp.lat, wp.lng);
    const info = fixInfo(coords.t, coords.accuracy, Date.now());
    if (canAdvanceWaypoint(info, dist) && currentWpIdx < waypoints.length - 1) {
      setCurrentWpIdx(i => i + 1);
    }
  }, [coords, waypoints, currentWpIdx]);

  // ─── Computed ──────────────────────────────────────────────────────────────

  // Что прибор знает прямо сейчас: свежесть и точность последнего фикса.
  const fix = useMemo(
    () => fixInfo(coords?.t ?? null, coords?.accuracy ?? null, nowTick),
    [coords, nowTick],
  );
  const figuresLive = figuresAreLive(fix);

  /**
   * Состояние экрана. Раньше он всегда показывал полную приборную панель: без
   * маршрута и без GPS сверху вставало четыре полосы (сеть, GPS, компас,
   * разрешение — две из них про одно и то же), под ними мёртвый компас и
   * карточки «— м» и «0ч 00м». Это отчёт системы о себе, а не подсказка, что
   * делать (владелец 09.08: «неверный empty state»). Теперь экран показывает
   * ровно то, что соответствует моменту.
   */
  const hasRoute = waypoints.length > 0 || Boolean(activeRouteTitle);
  // Свайп вниз по телу листа (20.12) — после hasRoute: deps читают его при рендере.
  const sheetBodyTouchRef = useRef<number | null>(null);
  const onSheetBodyTouchStart = useCallback((e: ReactTouchEvent<HTMLDivElement>) => {
    const t = e.target as Element | null;
    // Только активный лист, один палец и не по встроенной карте выбора точки.
    const onMap = !!t?.closest?.('.leaflet-container, .maplibregl-map, canvas');
    sheetBodyTouchRef.current = !hasRoute || e.touches.length !== 1 || onMap || e.currentTarget.scrollTop > 0
      ? null : e.touches[0]?.clientY ?? null;
  }, [hasRoute]);
  const onSheetBodyTouchEnd = useCallback((e: ReactTouchEvent<HTMLDivElement>) => {
    const y0 = sheetBodyTouchRef.current;
    sheetBodyTouchRef.current = null;
    const y1 = e.changedTouches[0]?.clientY;
    if (y0 === null || y1 === undefined || !sheetOpen || e.touches.length > 0) return;
    // Только сворачивание: свайп вверх по телу — это прокрутка.
    if (sheetSwipeDecision(y1 - y0, true, 60) === 'collapse') toggleSheet();
  }, [sheetOpen, toggleSheet]);
  /**
   * Верхняя плашка свёрнута в одну строку (владелец 26.09, шаг 1 «как у
   * основных навигаторов»): «карта сохранена · условия», подложка и покрытие
   * — по тапу. Сбой карты (vedarDiag) и предупреждения видны всегда.
   */
  const [statusOpen, setStatusOpen] = useState(false);
  /**
   * Меню действий свёрнутого листа (владелец 26.09, шаг 2 «как у основных
   * навигаторов»): «Место / Трек / Наблюдение» — за одной кнопкой «+», а не
   * тремя плитками под цифрой. Развёрнутый лист показывает панель как прежде.
   */
  const [actionsOpen, setActionsOpen] = useState(false);

  /**
   * Происхождение линии на карте: снятый трек или ломаная между точками.
   * Род линии спрашивается у ЗАПИСИ (`geometry->>'source'` через trackLine),
   * плотность точек — только когда источник не записан. Перепись 11.08
   * (проба 55): у 295 линий из 301 источник есть, а плотностная эвристика
   * на «Вулкане Жупановском» выдавала синтетику за снятый трек — сплошная
   * зелёная означает «здесь идут», и по ней идут.
   */
  const lineFidelity: TrackFidelity = useMemo(() => {
    const wpLine = waypoints.map(w => [w.lat, w.lng] as [number, number]);
    const fallback = wpLine.length >= 2 && !isScatteredCollection(wpLine) ? wpLine : null;
    const line = track && track.length >= 2 ? track : fallback;
    // Ломаная, собранная нами из путевых точек, — заведомо набросок:
    // считать её плотность незачем, происхождение известно точно.
    if (!track || track.length < 2) return line ? 'sketch' : 'unknown';
    return trackLine(track, geometrySource)?.fidelity ?? 'unknown';
  }, [track, waypoints, geometrySource]);

  /** Одна строка — самое важное действие сейчас. Всё хорошо — строки нет. */
  const status = useMemo((): { tone: 'warn' | 'info'; text: string; detail?: string } | null => {
    if (gpsError) return { tone: 'warn', text: 'Геолокация запрещена — включите её в настройках браузера' };
    // Порядок этих двух веток важен, и до 08.09 он был обратным.
    //
    // `gpsMessage` ставится ровно тогда, когда датчик ОТВЕТИЛ отказом:
    // таймаут (30 с) или «позиция недоступна». Если фикса не было ни разу,
    // `fix.state` при этом остаётся 'none' — и прежний порядок отдавал
    // «Ищем спутники…», то есть сообщение об отказе было недостижимо ровно
    // в том случае, для которого написано. Замер 08.09: браузер вернул
    // код 3 на 30-й секунде, а экран говорил «ищем» и на 60-й.
    //
    // «Ищем» и «не отвечает» — разные решения человека: первое значит
    // подождать, второе — что ждать нечего (§4.0).
    if (gpsMessage) return { tone: 'warn', text: gpsMessage };
    // Ответ браузера пришёл, но в масштабе города (24.11): «ищем» здесь
    // обещало бы, что стоит подождать, — на компьютере спутников не будет.
    if (fix.state === 'none' && coarseFixAccuracy != null) {
      return { tone: 'warn', text: coarseFixStatus(coarseFixAccuracy) };
    }
    if (fix.state === 'none') return { tone: 'info', text: 'Ищем спутники…' };
    if (fix.state === 'dead' || fix.state === 'stale') return { tone: 'warn', text: fixLabel(fix) };
    // Ступень связи, а не только режим. Прежняя строка сообщала «офлайн» и
    // безусловно обещала, что карты и точки доступны, — хотя карта лежит в
    // телефоне, только если её скачали, а снимок трёхдневной давности
    // выглядел так же, как живые данные.
    if (isOffline) {
      const c = connectivityState({
        online: false,
        packageAt: savedMap?.at ?? null,
        liveAt: liveDataAt,
        now: Date.now(),
      });
      return {
        tone: c.tone === 'alarm' ? 'warn' : 'info',
        text: c.detail ? `${c.title}. ${c.detail}` : c.title,
      };
    }
    // «Компас выключен» здесь не пишется (31.12): под плашкой стоит сам прибор
    // со словами «стрелка скрыта» и своей кнопкой — третья строка о
    // том же занимала место карты, а без цели вытесняла точность GPS.
    if (compassState === 'unconfirmed') return { tone: 'warn', text: 'Компас не подтверждён — сверяйтесь с картой' };
    /**
     * Координата цели не подтверждена (§4.1, миграция 873). Прибор способен
     * показать точный азимут и «~5 мин» на КООРДИНАТУ, которая при этом сама
     * может быть неверной — 10.09 так нашлись Голубые озёра и Овальное:
     * приложение вело человека к правильному числу, посчитанному от неверной
     * точки. `undefined` — точка не из `places` (анкер трека), проверять
     * нечего; здесь молчание не должно означать «подтверждено».
     */
    const targetCoordSource = waypoints[currentWpIdx]?.coordSource;
    if (targetCoordSource && !coordIsTrustworthy(targetCoordSource)) {
      // Коротко — в одну строку плашки (макет владельца 24.09): прежние три
      // строки «происхождение не записано — не полагайтесь…» занимали
      // треть шапки. Полная формулировка с родом координаты — в detail
      // (всплывающая подсказка), смысл тот же: цифрам прибора вслепую не
      // верить.
      return {
        tone: 'warn',
        // Линия и точка — разные вещи. Ниже карточка доверия пишет «линия
        // проверена», и общее «не проверена» читалось как спор экрана с собой
        // (владелец 24.12: «пишет снятый трек, но точка не проверена?»).
        text: lineFidelity === 'surveyed'
          ? 'Линия проверена, а точка цели — нет'
          : 'Точка не проверена — сверяйтесь с картой',
        detail: `Координата точки: ${coordSourceLabel(targetCoordSource)} — не полагайтесь только на азимут и время`,
      };
    }
    return null;
  }, [gpsError, fix, gpsMessage, coarseFixAccuracy, isOffline, compassState, waypoints, currentWpIdx, lineFidelity]);

  const hours = Math.floor(elapsed / 3600);
  const mins = Math.floor((elapsed % 3600) / 60);
  const altitude = coords?.alt != null ? Math.round(coords.alt) : null;
  const nextWp = waypoints[currentWpIdx] ?? null;

  /**
   * Азимут на следующую точку — то, что показывает стрелка прибора.
   * Без своего положения азимута нет: считать его от чего-то другого
   * значило бы показать направление, которого мы не знаем.
   */
  const targetBearing = useMemo(() => {
    if (!coords || !nextWp || !fixUsableForNavigation(coords.accuracy ?? null)) return null;
    return bearingDeg({ lat: coords.lat, lng: coords.lng }, { lat: nextWp.lat, lng: nextWp.lng });
  }, [coords, nextWp]);

  /**
   * Коридор: до двух точек ПОСЛЕ следующей, каждая с длиной своего отрезка
   * по прямой между точками (честная мера — подпись об этом в компоненте).
   * Финиш помечается флагом.
   */
  const corridorItems = useMemo(() => {
    if (waypoints.length < 2) return [];
    return waypoints.slice(currentWpIdx + 1, currentWpIdx + 3).map((w, i) => {
      const prev = waypoints[currentWpIdx + i];
      return {
        name: w.name,
        segmentKm: prev ? haversine(prev.lat, prev.lng, w.lat, w.lng) : null,
        isLast: currentWpIdx + 1 + i === waypoints.length - 1,
      };
    });
  }, [waypoints, currentWpIdx]);

  /**
   * Источник курса для прибора. Подтверждённый магнитометр главнее (работает
   * стоя); без него на ходу курс берётся из движения GPS — с подписью, откуда
   * он взят (родословная значения, тот же закон, что у линий §12). Свежесть
   * судится по nowTick: мёртвый GPS новых курсов не шлёт, и через несколько
   * секунд прибор честно возвращается в «не подтверждён».
   */
  const courseFresh = gpsCourse !== null && nowTick - gpsCourse.t < 8000;
  const headingSource: 'sensor' | 'motion' | null =
    compassState === 'ok' ? 'sensor' : courseFresh ? 'motion' : null;
  const effHeading = headingSource === 'motion' && gpsCourse ? gpsCourse.heading : heading;
  const effCompassState: CompassState = headingSource === 'motion' ? 'ok' : compassState;

  // Маркеры для карты: линия трека + точки маршрута (текущая — оранжевая).
  // useMemo обязателен: LeafletMap пересоздаёт карту при смене identity
  // markers — пересборка на каждом рендере (GPS-тики) убивала карту.
  // Линию рисуем по НАСТОЯЩЕМУ треку, а не по ломаной между точками.
  // Владелец 09.08 открыл карту на «Мысе Маячном» и увидел одинокий маркер:
  // у маршрута одна точка, ломаная из одной вершины — это ничто. Трек при
  // этом был, им же рисуется схема «вид сверху» этажом ниже. Карта навигации
  // без пути хуже отсутствия карты: человек решает, что маршрут не загрузился.
  /**
   * Путь от МЕСТА ЧЕЛОВЕКА вдоль тропы, а не по прямой через залив.
   *
   * Скриншот владельца 11.08: «до точки 20.3 км по прямой», человек в
   * Петропавловске, цель — в Авачинской бухте, трек уходит на юго-запад.
   * Прямая между ними пересекает залив: число честно буквально и бесполезно
   * по существу, а нарисованной линии не соответствует вовсе.
   */
  // Положение вдоль трека ведётся СОСТОЯНИЕМ, а не ищется заново на каждом
  // фиксе. Глобальный поиск перекидывает проекцию на встречную ветку
  // радиального маршрута, и «осталось 3 км» становится «17 км» у неподвижного
  // человека — прибор, чьи показания скачут втрое на месте, перестают читать.
  const alongRef = useRef<AlongState | null>(null);
  // Переживает ремонт полноэкранной карты (mapMarkers меняет identity на
  // каждом GPS-тике из-за crumbs/approachLine — см. комментарий у mapMarkers
  // ниже), иначе внутренний isFirstFix LeafletMap каждый раз врал «первый»
  // и panTo дёргал карту заново на живом треке («линя встала но карта
  // скачет», 31.08). Передаётся в LeafletMap пропом autoPanDoneRef.
  const autoPanDoneRef = useRef(false);
  const approach = useMemo(() => {
    if (!coords || !nextWp || !track || track.length < 2) return null;
    const line = track.map(([lat, lng]) => ({ lat, lng }));
    // Плохой фикс не двигает положение: иначе окно проекции прыгало бы на
    // шуме, ради устранения которого оно и заведено. Что показанное при этом
    // не свежее — говорит fixInfo/figuresAreLive, отдельной сущности не надо.
    if (fixUsableForNavigation(coords.accuracy ?? null)) {
      alongRef.current = advanceAlong({ lat: coords.lat, lng: coords.lng }, line, alongRef.current);
    }
    return approachPlan(
      { lat: coords.lat, lng: coords.lng },
      { lat: nextWp.lat, lng: nextWp.lng },
      line,
      alongRef.current?.projection ?? null,
      // Порог отхода — от точности фикса, а не константа: ложное «вы в
      // стороне» гонит человека искать тропу, которой он и так держится.
      offTrackThresholdM(coords.accuracy ?? null) / 1000,
    );
  }, [coords, nextWp, track]);

  // Смена маршрута обнуляет историю положения: она была про другой трек.
  // Трек меняется вместе с маршрутом, поэтому его и достаточно: история
  // положения была про другую ломаную.
  useEffect(() => { alongRef.current = null; autoPanDoneRef.current = false; }, [track]);

  /**
   * Линия подхода для КАРТЫ — с огрублённым положением.
   *
   * LeafletMap пересоздаёт карту при смене identity массива маркеров, и об
   * этом прямо сказано у соседнего useMemo. Первая редакция подхода положила
   * в зависимости `coords`, который меняется на КАЖДОМ фиксе GPS: карта
   * перестраивалась по нескольку раз в минуту, мигала и сбрасывала зум —
   * владелец увидел это в поле как «карта постоянно перезагружается».
   *
   * Поэтому в зависимостях лежат не координаты, а их огрубление до четвёртого
   * знака (~11 м): человек стоит — identity не меняется вовсе, идёт — линия
   * догоняет шагами по одиннадцать метров, что на масштабе карты незаметно.
   *
   * И линия рисуется только когда человек в стороне от тропы. На тропе ей
   * нечего показывать, а каждая лишняя перерисовка — это мигание в поле.
   */
  const offTrackNow = approach?.userOffTrack === true;
  const coarseLat = coords ? Math.round(coords.lat * 1e4) : null;
  const coarseLng = coords ? Math.round(coords.lng * 1e4) : null;
  const joinLat = approach ? Math.round(approach.joinAt.lat * 1e4) : null;
  const joinLng = approach ? Math.round(approach.joinAt.lng * 1e4) : null;
  /**
   * Подъезд по дорогам общего пользования (владелец 26.09: «мы же решили, что
   * трек по дороге общего пользования»). Правило и пороги — в
   * lib/on-route/road-approach. Путь просится у того же роутера, что строит
   * путь к точке (httpRouteBuilder → roadGraphCarProvider), до СТАРТА
   * маршрута, и ложится на карту тем же каналом рассчитанного автопути
   * (mapCalculated ниже) — третьего способа рисовать не заводим.
   */
  const trackStartLat = track && track.length > 1 ? track[0][0] : null;
  const trackStartLng = track && track.length > 1 ? track[0][1] : null;
  const roadKey = coarseLat !== null && coarseLng !== null && trackStartLat !== null && trackStartLng !== null
    ? roadApproachKey(`${trackStartLat},${trackStartLng}`, coarseLat / 1e4, coarseLng / 1e4)
    : null;
  const [roadApproach, setRoadApproach] = useState<{ key: string; route: CalculatedCarRoute | null } | null>(null);
  const wantRoad = wantsRoadApproach({
    offTrack: offTrackNow,
    approachKm: approach?.approachKm ?? null,
    offline: isOffline,
    hasStart: trackStartLat !== null,
  });
  useEffect(() => {
    if (!wantRoad || !roadKey || trackStartLat === null || trackStartLng === null || coarseLat === null || coarseLng === null) return;
    if (roadApproach?.key === roadKey) return;
    let cancelled = false;
    httpRouteBuilder
      .build({
        origin: { kind: 'current', lat: coarseLat / 1e4, lon: coarseLng / 1e4 },
        destination: { kind: 'coordinate', lat: trackStartLat, lon: trackStartLng, title: 'Старт маршрута' },
        mode: 'car',
      })
      .then((res) => {
        if (cancelled) return;
        const calc = res.status === 'found' ? res.options.find(o => o.calculated)?.calculated ?? null : null;
        // Отказ роутера не глушится: причина — в лог, на карте остаётся
        // прямая по азимуту с подписью «по прямой» (третье состояние).
        if (!calc) console.error('[road-approach] подъезд по дорогам не построен:', res.status, 'reason' in res ? res.reason : 'message' in res ? res.message : '');
        setRoadApproach({ key: roadKey, route: calc });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error('[road-approach] запрос подъезда упал:', err);
        setRoadApproach({ key: roadKey, route: null });
      });
    return () => { cancelled = true; };
    // roadApproach намеренно вне зависимостей: он — результат этого эффекта.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantRoad, roadKey]);
  /** Путь по дорогам для карты и подписи; сменился ключ — прежний держится до ответа. */
  const roadRoute = wantRoad ? displayableRoadApproach(roadApproach?.route) : null;

  const approachLine = useMemo(() => {
    if (!offTrackNow || coarseLat === null || coarseLng === null || joinLat === null || joinLng === null) {
      return null;
    }
    // Есть путь по дорогам — пунктир остаётся только на отрезке, где дорога
    // до старта не дотягивает; прямая через хребты не рисуется.
    if (roadRoute && trackStartLat !== null && trackStartLng !== null) {
      return trailheadGap(roadRoute, [trackStartLat, trackStartLng]);
    }
    return {
      from: [coarseLat / 1e4, coarseLng / 1e4] as [number, number],
      to: [joinLat / 1e4, joinLng / 1e4] as [number, number],
    };
  }, [offTrackNow, coarseLat, coarseLng, joinLat, joinLng, roadRoute, trackStartLat, trackStartLng]);

  const mapMarkers: MapMarker[] = useMemo(() => {
    // Линия маршрута — общая функция с backgroundMapMarkers (ниже), не
    // вторая копия той же логики. Комментарий о том, почему линия иногда
    // гасится целиком (dataConflict, регресс 24.08), теперь у самой функции
    // (computeRouteLineMarker) — читать его там, не здесь.
    const routeLine = computeRouteLineMarker(
      track, waypoints, activeRouteTitle, approach?.dataConflict === true, lineFidelity,
    );
    if (!routeLine && waypoints.length === 0) return [];
    return [
      ...(routeLine ? [routeLine] : []),
      // Подход: от человека до тропы. Пунктиром и приглушённо — это НЕ тропа,
      // а прямая по азимуту, и рисовать её тем же уверенным зелёным значило бы
      // обещать путь там, где его никто не снимал.
      ...(approachLine ? [{
        coords: approachLine.from,
        title: CONNECTOR_TITLES.approach,
        geometry: {
          type: 'polyline',
          coordinates: [approachLine.from, approachLine.to] as Array<[number, number]>,
          // Подход — ПОСТРОЕНИЕ по азимуту, не снятый путь. Вид берётся из
          // общего стандарта (lib/map/line-standard), а не собирается тут:
          // ровно так правило и разъезжалось по экранам.
          ...connectorLine(),
        } as MapMarkerGeometry,
        suppressBalloon: true,
      }] : []),
      // Свой след — отдельной линией и другим цветом. Путать его с маршрутом
      // нельзя: маршрут это куда идти, след это где человек был. Возвращаются
      // по второму.
      ...(crumbs.length >= 2 ? [{
        coords: [crumbs[0].lat, crumbs[0].lng] as [number, number],
        title: TRAIL_TITLE,
        geometry: {
          type: 'polyline',
          coordinates: crumbs.map(c => [c.lat, c.lng] as [number, number]),
          color: '#38BDF8', weight: 3,
        } as MapMarkerGeometry,
        suppressBalloon: true,
      }] : []),
      ...waypoints.map((w, i): MapMarker => ({
        coords: [w.lat, w.lng],
        title: w.name,
        color: i === currentWpIdx ? 'orange' : 'green',
        type: MarkerType.POI,
      })),
    ];
  }, [track, waypoints, currentWpIdx, activeRouteTitle, crumbs, approachLine, approach?.dataConflict]);

  /**
   * Какая подложка под экраном — своя карта или Leaflet (проба 31.08).
   *
   * Считается от точки, а не от маршрута: пакеты собраны по РАЙОНАМ реестра,
   * и вопрос «есть ли на это место своя карта» задаётся координате. Пока
   * пакетов нет ни одного, ответ всегда Leaflet, и экран работает как
   * работал — регресса от неподключённой пробы быть не может по построению.
   */
  const [noWebgl, setNoWebgl] = useState(false);
  /** Запасная подложка не пришла: плашку на самой карте закрывает лист приборов. */
  const [tilesMissing, setTilesMissing] = useState(false);
  const fieldBaseMap = useMemo(() => {
    /**
     * Откуда берётся точка для выбора пакета — по убыванию правоты:
     *
     *  1. живой фикс — экран полевой, карта обязана покрывать место, где
     *     человек стоит ногами;
     *  2. центр карты, если его задало явное действие;
     *  3. САМ МАРШРУТ — его начало или первая путевая точка.
     *
     * Третьего пункта не было, и это стоило владельцу целого дня. Выбор
     * зависел только от `coords`, а при «GPS не получен» точки нет вовсе —
     * своя карта не пробовалась НИ РАЗУ, хотя маршрут на экране нарисован и
     * район его известен. Прибор отвечал «Точка ещё не известна» и уходил на
     * OSM навсегда.
     *
     * «Не знаю, где человек» — это не «карты нет» (§4.0). Пока фикса нет,
     * законно взять место, которое экран и так показывает; появится фикс —
     * пересчитается само, и если человек в другом районе с пакетом, подложка
     * сменится.
     */
    const fromRoute: { lat: number; lng: number } | null =
      track && track.length > 0 ? { lat: track[0][0], lng: track[0][1] }
        : waypoints.length > 0 ? { lat: waypoints[0].lat, lng: waypoints[0].lng }
          : null;
    /**
     *  4. ПОСЛЕДНЯЯ ИЗВЕСТНАЯ точка с диска — как у любого навигатора:
     *     открывается там, где закрылся. Скрин владельца 02.09: первой
     *     рисовалась старая карта (Leaflet), потому что в первые секунды
     *     точки нет ни от GPS, ни от маршрута, и «не знаю, где» читалось
     *     как «своей карты нет». Пока диск не прочитан (undefined) и
     *     маршрут грузится — подложки НЕТ вовсе: пустой фон честнее карты,
     *     которую через секунду выбросят.
     */
    const p = coords
      ?? (mapCenter ? { lat: mapCenter[0], lng: mapCenter[1] } : null)
      ?? fromRoute
      ?? lastFix
      ?? null;
    if (!p) {
      if (lastFix === undefined || isLoadingRoute) {
        return { kind: 'pending' as const, reason: 'Точка ещё не известна — подложка не выбрана.' };
      }
      return { kind: 'leaflet' as const, reason: 'Ни фикса, ни маршрута — брать точку неоткуда.' };
    }
    const chosen = chooseFieldBaseMap(p.lat, p.lng, mapPackBaseUrl);
    // Своя карта без WebGL2 не поднимется никогда — подложку даёт Leaflet (#4916).
    return noWebgl && chosen.kind === 'vedar'
      ? { kind: 'leaflet' as const, reason: 'браузер не поддерживает WebGL2 — рельеф недоступен.' }
      : chosen;
  }, [coords, mapCenter, mapPackBaseUrl, track, waypoints, lastFix, isLoadingRoute, noWebgl]);

  /**
   * Тумблер слоя мест показывается, только когда слою есть что показать:
   * своя карта поднята И у её пакета собран places.geojson. Пакета нет —
   * кнопки нет: тумблер, который нечем включить, обещает слой, которого не
   * существует (правило 10.09 — объявленный исход без источника).
   */
  const canTogglePlaces = fieldBaseMap.kind === 'vedar' && fieldBaseMap.source.placesUrl !== null;

  // Паспорт пакета — один маленький JSON на пакет; читается при смене пакета.
  // Отказ сети (офлайн без кэша) — тишина, не приговор о покрытии.
  const manifestUrl = fieldBaseMap.kind === 'vedar' ? fieldBaseMap.source.manifestUrl : null;
  useEffect(() => {
    let alive = true;
    setCoverageNote(null);
    if (!manifestUrl) return;
    fetch(manifestUrl)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: unknown) => { if (alive) setCoverageNote(coverageNotice(parsePackManifest(body))); })
      .catch(() => { /* нет паспорта — нет суждения */ });
    return () => { alive = false; };
  }, [manifestUrl]);

  /**
   * Те же линии, что у Leaflet, но в порядке GeoJSON ([lng, lat]).
   * Переворот делается ЗДЕСЬ, в одном месте — как и весь остальной обмен с
   * контрактами GeoJSON на платформе. Род линии едет свойством `connector`,
   * а не отдельным цветом: вид решает стиль по §12.
   */
  /**
   * Только что рассчитанный путь ложится НА ФОНОВУЮ КАРТУ сразу.
   *
   * Жалоба владельца 08.09: «когда выбираешь точку на карте, маршрут
   * строится, а когда из списка — нет». Разбор показал две разные причины,
   * и обе настоящие:
   *
   *  1. ГЛАВНАЯ: линия ложилась на фоновую карту только из ОТКРЫТОГО превью
   *     (`calculatedPreview`). С карточки точки превью открывалось само
   *     (`cardBuildRef` ниже) — линия появлялась; из списка результат
   *     ложился строкой «Автомобильный путь от вашего старта», которую надо
   *     заметить и нажать, и до нажатия на карте не было ничего. Это верно
   *     для ОБЕИХ подложек, своей и Leaflet;
   *  2. вдобавок фоновый Leaflet не рисовал рассчитанный путь вовсе — у него
   *     этой ветки не было. Своя карта (`vedarLines`) её имела. Leaflet
   *     сегодня — запасная подложка (пакеты собраны на все десять районов и
   *     сетку клеток), но он остаётся там, где адрес хранилища не настроен
   *     или точка вне собранного, и молчать там тоже нельзя.
   *
   * Открывать превью самому нельзя: оно закрывает список готовых треков, а
   * платформа предпочитает снятый трек рассчитанному подъезду. Поэтому
   * линия идёт на фоновую карту (обе подложки), а лист остаётся списком:
   * человек видит путь и продолжает выбирать.
   */
  const autoBuiltRoute = useMemo(() => {
    if (cardBuildRef.current) return null;
    if (buildPhase.phase !== 'done' || buildPhase.result.status !== 'found') return null;
    return buildPhase.result.options.find(o => o.calculated)?.calculated ?? null;
  }, [buildPhase]);

  /** Что рисовать на фоновой карте: выбранное человеком превью важнее авто-линии. */
  const mapCalculated = calculatedPreview?.route ?? autoBuiltRoute ?? roadRoute;

  const vedarLines: VedarMapLine[] = useMemo(() => {
    if (fieldBaseMap.kind !== 'vedar') return [];
    const out: VedarMapLine[] = [];
    for (const m of mapMarkers) {
      const g = m.geometry;
      if (!g || g.type !== 'polyline' || g.coordinates.length < 2) continue;
      // Род — по имени и стандарту, не по цвету маркера: след телефона
      // (TRAIL_TITLE) не маршрут и не построение, а история — 02.09 он лёг
      // толстым зелёным треком, и владелец спросил «что это за маршрут».
      const kind: VedarMapLine['kind'] = m.title === TRAIL_TITLE ? 'trail'
        : m.title === CONNECTOR_TITLES.approach ? 'connector'
          : g.dashArray ? 'sketch' : 'track';
      out.push({
        coordinates: (g.coordinates as Array<[number, number]>).map(([la, ln]) => [ln, la]),
        kind,
        connector: kind === 'connector',
        dashArray: g.dashArray,
      });
    }
    // Рассчитанный автопуть — на большой карте, а не только на Leaflet-
    // карточке в 220 пикселей (владелец 05.09). Геометрия провайдера уже в
    // порядке GeoJSON [lng, lat]; род — 'calculated', вид решает стиль (§12).
    // mayDisplay проверен сервером (applySnapGuard), но здесь он спрашивается
    // ещё раз: линия, которую показывать нельзя, не рисуется молча.
    const calc = mapCalculated;
    if (calc && calc.mayDisplay && calc.geometry.type === 'LineString' && calc.geometry.coordinates.length >= 2) {
      // Пеший путь (03.10) — свой род: пунктир, а не сплошная (§12).
      out.push({ coordinates: calc.geometry.coordinates, kind: calc.travelMode === 'foot' ? 'calculated_foot' : 'calculated' });
    }
    return out;
  }, [fieldBaseMap.kind, mapMarkers, mapCalculated]);
  /** Концы автопути на большой карте: точки привязки к графу с расстоянием привязки. */
  const vedarPoints: VedarMapPoint[] = useMemo(() => {
    const calc = mapCalculated;
    if (fieldBaseMap.kind !== 'vedar' || !calc || !calc.mayDisplay) return [];
    const foot = calc.travelMode === 'foot';
    return [
      { coordinates: [calc.originSnapped.lon, calc.originSnapped.lat], kind: 'calculated_end',
        label: `${foot ? 'Начало тропы' : 'Старт на дороге'} · ${Math.round(calc.originSnapped.snapDistanceM)} м` },
      { coordinates: [calc.destinationSnapped.lon, calc.destinationSnapped.lat], kind: 'calculated_end',
        label: `${foot ? 'Конец тропы' : 'Цель на дороге'} · ${Math.round(calc.destinationSnapped.snapDistanceM)} м` },
    ];
  }, [fieldBaseMap.kind, mapCalculated]);
  // Новый автопуть — в кадр целиком, один раз на путь: дальше человек
  // двигает карту сам, и дёргать её обратно нельзя.
  //
  // Только путь, который человек ПОПРОСИЛ (превью, «Проложить сюда», выбор
  // цели). Подъезд по дороге до начала тропы (roadRoute) строится сам при
  // входе на экран — и забирал кадр: владелец 26.09, «при переходе карта
  // должна открываться на моём нахождении, а она открывает вулкан
  // Авачинский» — в кадре была дорога на 40 км до тропы, а не он.
  const requestedCalculated = calculatedPreview?.route ?? autoBuiltRoute;
  useEffect(() => {
    const calc = requestedCalculated;
    if (!mapCtl || !calc || !calc.mayDisplay) return;
    mapCtl.fitLine(calc.geometry.coordinates);
  }, [mapCtl, requestedCalculated]);
  /**
   * Маршрут, с которым человек ПРИШЁЛ на экран, кадр не забирает, если
   * известно, где человек (живой фикс или последняя точка с диска): экран
   * открывается на нём, как у любого навигатора (владелец 26.09). Кадр
   * подводится к маршруту, когда его СМЕНИЛИ на экране (08.09, «Авачинский
   * перевал»: выбрал — и на карте ничего). Не известно, где человек, —
   * маршрут в кадр, как прежде: это лучше центра района.
   */
  const personKnownRef = useRef(false);
  personKnownRef.current = Boolean(coords || lastFix);
  // Новый КАТАЛОЖНЫЙ маршрут — тем же приёмом, что и автопуть выше: линия
  // рисуется корректно (mapMarkers/vedarLines), но без подведения кадра
  // оставалась там, где стоял человек. Владелец 08.09, «Авачинский перевал»:
  // маршрут выбрался (заголовок, «1 из 2», расстояние — всё сменилось), а на
  // карте не видно НИЧЕГО — линия была в 15+ км от текущей позиции, за
  // кадром. Трек — приоритетнее наброска по waypoints (тот же порядок
  // источника, что у самой линии в computeRouteLineMarker).
  useEffect(() => {
    if (!mapCtl) return;
    const line: Array<[number, number]> | null =
      track && track.length >= 2 ? track
      : waypoints.length >= 2 ? waypoints.map(w => [w.lat, w.lng] as [number, number])
      : null;
    if (!line) return;
    const key = lastRouteIdRef.current;
    if (key !== null && key === arrivalRouteRef.current && personKnownRef.current) return;
    // Сменили маршрут на экране — «пришёл с ним» больше не про него: вернётся
    // к прежнему — кадр подведётся и к нему.
    if (key !== arrivalRouteRef.current) arrivalRouteRef.current = null;
    mapCtl.fitLine(line.map(([lat, lng]) => [lng, lat]));
  }, [mapCtl, track, waypoints]);
  /**
   * Старт по умолчанию — живой фикс, если он есть. Общий кусок между
   * «Проложить сюда» с карточки точки и выбором цели в «Сменить маршрут»
   * (владелец 07.09: «по кнопке маршрут не строится, а по точке на карте
   * строится» — разница была ровно в этом старте, см. confirmPick/«Места»
   * ниже). Без фикса — честный null, а не выдуманная точка.
   */
  const currentOriginOrNull = useCallback((): Origin | null => (
    coords ? { kind: 'current', lat: coords.lat, lon: coords.lng, accuracyM: coords.accuracy ?? undefined } : null
  ), [coords]);
  /**
   * «Проложить сюда» с карточки точки: старт — мой фикс, цель — булавка,
   * способ — тот, что выбран кнопкой: пешком или на машине (03.10). Дальше работает та же машина
   * состояний build(), что и в планировщике: второго пути к серверу нет.
   */
  const routeFromCard = useCallback((mode: RouteBuildMode) => {
    if (!pointCard || pointCard.kind !== 'pin' || !coords) return;
    cardBuildRef.current = true;
    setCardRoute({ phase: 'building' });
    setBuildTravelMode(mode);
    setSelectedOrigin({ kind: 'current', lat: coords.lat, lon: coords.lng, accuracyM: coords.accuracy ?? undefined });
    setSelectedDestination({ destination: { kind: 'coordinate', lat: pointCard.lat, lon: pointCard.lng, title: pointCard.name ?? 'Точка на карте' }, routeOptions: [] });
  }, [pointCard, coords]);
  // Ответ build() для карточки: найденный автопуть открывается на карте
  // сам (как в навигаторе — линия сразу, без списка), отказ — словами в
  // карточке, теми же, что даёт сервер (§4.0: не выдумывать причину).
  useEffect(() => {
    if (!cardBuildRef.current || buildPhase.phase !== 'done') return;
    const r = buildPhase.result;
    if (r.status === 'found') {
      const withLine = r.options.find(o => o.calculated);
      if (withLine) {
        openPreview(routeOptionToPreview(withLine));
        setCardRoute({ phase: 'found', mode: withLine.calculated?.travelMode ?? 'car' });
      } else {
        setCardRoute({ phase: 'failed', text: 'Готовые треки нашлись, а дороги по графу нет — откройте «Куда хотите пойти?»' });
      }
    } else {
      setCardRoute({ phase: 'failed', text: r.status === 'failed' ? r.message : r.reason });
    }
    cardBuildRef.current = false;
  // openPreview и routeOptionToPreview — функции компонента, стабильные по смыслу.
  }, [buildPhase]);
  /**
   * Постоянная карта-фон (Шаг 1) видна ВСЕГДА, в т.ч. под приборной
   * колонкой, и должна быть спокойным задником, а не живым инструментом.
   * Два самостоятельных живых скрина владельца 29.08 про одну причину:
   *
   *  1. numbered POI-пины путевых точек рассчитаны на полноэкранный режим
   *     «Карта», где им есть куда встать — на фоне они торчали в узких
   *     промежутках между карточками (кружок «3» между геройской карточкой
   *     и панелью действий);
   *  2. карта «постоянно моргает» — фон брал ТУ ЖЕ identity markers, что и
   *     живой mapMarkers (зависит от crumbs/approachLine — обновляются на
   *     каждом шаге человека), и пересоздавался вслед за ней. Раньше это
   *     не было заметно: карта открывалась только по кнопке «Карта», где
   *     живое обновление и есть цель.
   *
   * Фон получает ТОЛЬКО линию маршрута, посчитанную НЕЗАВИСИМО от mapMarkers
   * — своим useMemo с узким набором зависимостей, не включающим coords/
   * crumbs/approachLine/currentWpIdx. Полный живой набор (линия + подход +
   * след + пины) — по-прежнему в mapMarkers, для полноэкранного режима
   * «Карта» (showMap=true), где обновление на ходу — то, зачем экран открыт.
   */
  const backgroundMapMarkers: MapMarker[] = useMemo(() => {
    const routeLine = computeRouteLineMarker(
      track, waypoints, activeRouteTitle, approach?.dataConflict === true, lineFidelity,
    );
    const out = routeLine ? [routeLine] : [];
    // Рассчитанный путь — и на Leaflet тоже. У своей карты эта ветка была
    // (vedarLines), у запасной не было ни одной: там, где пакет не собран
    // или не настроен адрес хранилища, путь считался и не рисовался никогда.
    // Линия — общим стандартом (calculatedCarLine + явный конвертер порядка
    // координат), не сборкой стиля руками (§12).
    const calc = mapCalculated;
    if (calc && calc.mayDisplay) {
      const leafletLine = calculatedCarToLeafletCoordinates(calc);
      if (leafletLine) {
        const line = calculatedLine(calc.travelMode);
        out.push({
          coords: leafletLine[Math.floor(leafletLine.length / 2)],
          title: line.title,
          color: 'teal',
          type: MarkerType.POI,
          geometry: { type: 'polyline', coordinates: leafletLine, ...line.style } as MapMarkerGeometry,
        });
      }
    }
    return out;
  }, [track, waypoints, activeRouteTitle, approach?.dataConflict, lineFidelity, mapCalculated]);
  /**
   * Пина на мини-карте пикера точки (правка 30.08, «точка прилипла к
   * карте») — своим useMemo, а не инлайн-массивом в JSX: инлайн-литерал
   * пересоздавал бы identity на КАЖДЫЙ рендер (тот же класс бага, что уже
   * ловили у MAP_PICK_DEFAULT_CENTER), и мини-карта пикера моргала бы, даже
   * не дожидаясь тапа. Меняется только вместе с pickedCoord — то есть один
   * раз на тап, не на каждый чих состояния экрана.
   */
  const pickMarkers: MapMarker[] = useMemo(() => (
    pickedCoord
      ? [{
          coords: [pickedCoord.lat, pickedCoord.lon] as [number, number],
          title: 'Точка',
          color: 'orange',
          type: MarkerType.POI,
          suppressBalloon: true,
        }]
      : []
  ), [pickedCoord]);
  /**
   * Та же пина — на карточке уже ЗАФИКСИРОВАННОЙ координатной цели
   * (правка 30.08). Без неё после подтверждения человек видел только два
   * числа (широта/долгота), а «прилипла к карте» — про то, что точку
   * видно, а не про то, что она посчитана. identity держится на
   * selectedDestination целиком: он новый объект только при СМЕНЕ выбора,
   * не на каждый рендер экрана.
   */
  const destinationPinMap = useMemo(() => {
    if (!selectedDestination || selectedDestination.destination.kind !== 'coordinate') return null;
    const { lat, lon } = selectedDestination.destination;
    return {
      center: [lat, lon] as [number, number],
      markers: [{
        coords: [lat, lon] as [number, number],
        title: 'Точка',
        color: 'orange',
        type: MarkerType.POI,
        suppressBalloon: true,
      }] as MapMarker[],
    };
  }, [selectedDestination]);
  // Карта превью варианта: identity стабильна на выбранный вариант —
  // LeafletMap пересоздаётся только при смене превью, не на каждом рендере
  const previewMap = useMemo(() => {
    if (!preview || preview.wps.length === 0) return null;
    const center: [number, number] = [preview.wps[0].lat, preview.wps[0].lng];
    const line = preview.wps.map(w => [w.lat, w.lng] as [number, number]);
    // Сборник мест по всему краю (сегменты >25 км) — не трек: линию не
    // рисуем и «Начать по маршруту» не предлагаем
    const scattered = isScatteredCollection(line);
    // Одна точка — это место, а не путь: идти «из точки в неё же» нельзя,
    // и предлагать старт по такой записи — обещание маршрута, которого нет
    // (проверка 16.08: «Восхождение на Авачинский вулкан», одна точка,
    // подписано «14 км»). Причина отказа отдельная от scattered: там путь
    // есть, но он не единый; здесь пути нет вовсе.
    const singlePoint = preview.wps.length < 2;
    // Источник известен без API: линия только что построена прямыми между
    // путевыми точками. Синтетика по построению — набросок при любой
    // плотности, сколько бы точек в маршруте ни было.
    const previewLine = trackLine(line, 'waypoints_synthetic');
    // Своя линия маршрута рисуется своим родом (§12); ломаная по точкам —
    // только когда линии нет.
    const own = preview.track ? trackLine(preview.track, preview.geometrySource) : null;
    const markers: MapMarker[] = [
      ...(own && preview.track ? [{
        coords: center,
        title: preview.title,
        color: 'teal',
        type: MarkerType.POI,
        geometry: { type: 'polyline', coordinates: preview.track, ...own.style } as MapMarkerGeometry,
      }] : scattered || singlePoint ? [] : [{
        coords: center,
        title: preview.title,
        color: 'teal',
        type: MarkerType.POI,
        // Превью строится по ПУТЕВЫМ ТОЧКАМ, а не по снятому треку: это
        // ломаная между местами, и сплошная зелёная в четыре пикселя обещала
        // здесь тропу, которой никто не снимал. Вид — из общего стандарта.
        geometry: { type: 'polyline', coordinates: line, ...(previewLine?.style ?? connectorLine()) } as MapMarkerGeometry,
      }]),
      ...preview.wps.map((w, i) => ({
        coords: [w.lat, w.lng] as [number, number],
        title: w.name,
        color: i === 0 ? 'orange' : 'green',
        type: MarkerType.POI,
      })),
    ];
    return { center, markers, scattered, singlePoint };
  }, [preview]);

  /**
   * Карта предпросмотра РАССЧИТАННОГО автопути (владелец 28.08). Линия
   * строится ИСКЛЮЧИТЕЛЬНО через calculatedCarLine() + явный конвертер
   * координат — план запрещает собирать её из wps или звать trackLine():
   * это не снятый трек и не набросок по путевым точкам, а результат расчёта
   * маршрутизатора для конкретной пары «откуда → куда».
   *
   * `null` конвертера — провайдер вернул непригодную геометрию: карта не
   * строится вовсе, вызывающий код показывает честное сообщение отдельно
   * (см. openPreview) вместо того, чтобы угадывать форму линии.
   */
  const calculatedPreviewMap = useMemo(() => {
    if (!calculatedPreview) return null;
    const { route } = calculatedPreview;
    const leafletLine = calculatedCarToLeafletCoordinates(route);
    if (!leafletLine) return null;
    const line = calculatedLine(route.travelMode);
    const foot = route.travelMode === 'foot';
    const center: [number, number] = leafletLine[Math.floor(leafletLine.length / 2)];
    const markers: MapMarker[] = [
      {
        coords: center,
        title: line.title,
        color: 'teal',
        type: MarkerType.POI,
        geometry: {
          type: 'polyline',
          coordinates: leafletLine,
          ...line.style,
        } as MapMarkerGeometry,
      },
      {
        coords: [route.originSnapped.lat, route.originSnapped.lon],
        title: foot ? 'Начало тропы' : 'Старт на дороге',
        description: foot
          ? `До тропы или дороги от вас ${Math.round(route.originSnapped.snapDistanceM)} м`
          : `Старт привязан к дороге в ${Math.round(route.originSnapped.snapDistanceM)} м`,
        color: 'orange',
        type: MarkerType.POI,
      },
      {
        coords: [route.destinationSnapped.lat, route.destinationSnapped.lon],
        title: foot ? 'Конец тропы' : 'Цель на дороге',
        description: foot
          ? `От конца тропы до цели ${Math.round(route.destinationSnapped.snapDistanceM)} м`
          : `Цель привязана к дороге в ${Math.round(route.destinationSnapped.snapDistanceM)} м`,
        color: 'green',
        type: MarkerType.POI,
      },
    ];
    return { center, markers, caption: line.caption };
  }, [calculatedPreview]);

  // Без трека считать вдоль нечего — тогда прямая и остаётся, но подписана
  // прямой. С треком главным числом становится путь, которым идут.
  //
  // При расхождении данных цифры нет вовсе. Скриншот владельца 11.08: цель
  // «Мыс Маячный» на южном берегу входа в бухту, трек — по дорогам вдоль
  // северного, между ними вода, а экран показывал «20.3 км» и «придём через
  // 5 ч 45 м». Приписать к такому числу оговорку мало: под крупной цифрой
  // оговорка не читается, читается цифра.
  const distToNext = approach?.dataConflict
    ? null
    : approach
    ? approach.totalKm
    : coords && nextWp
    ? haversine(coords.lat, coords.lng, nextWp.lat, nextWp.lng)
    : null;
  const distLabel = distToNext === null ? null
    : distToNext < 1
    ? `${Math.round(distToNext * 1000)} м`
    : `${distToNext.toFixed(1)} км`;

  /**
   * Компас и главная цифра, пока на карте лежит расчётный автопуть
   * (calculatedPreview) — тот же разрыв, что уже чинился для шапки
   * (routeTitle), только этажом ниже. Владелец 07.09, «Мишенная сопка»:
   * «шикарно рисуется маршрут, но не меняется название и не пересчитываются
   * км — видно, что это разные механизмы». Прямая — точна ровно настолько
   * же, насколько её уже честно показывает карточка точки («18.1 км от
   * меня · азимут 167°»): тот же геометрический факт, а не оценка по
   * непроверенной модели скорости road-graph (её trust — mayNavigate/
   * mayPersist: false — здесь не трогается). ETA — тоже НЕ из хожалого
   * темпа (paceFromTrack — для пешей тропы, к автопути не относится), а
   * durationS самого провайдера — то же число, что в карточке предпросмотра
   * («Рассчитан…»).
   */
  const calcDest = calculatedPreview?.route.destinationSnapped ?? null;
  // Главная цифра — остаток ВДОЛЬ посчитанного пути, не прямая (скрин
  // владельца 03.10, «Дикие озерки»: на карте петля по дорогам, а лист
  // показывал «1.9 км до цели» — прямую — рядом с «~44 мин» всего пути.
  // «Человек может не рассчитать силы»). Прямая остаётся только у компаса:
  // он и есть направление на цель, а не путь к ней.
  const calcLeft = calculatedPreview && coords
    ? calculatedRemaining(calculatedPreview.route, { lat: coords.lat, lng: coords.lng })
    : null;
  const calcDistKm = calcLeft ? calcLeft.remainingKm : null;
  const calcBearing = calcDest && coords && fixUsableForNavigation(coords.accuracy ?? null)
    ? bearingDeg({ lat: coords.lat, lng: coords.lng }, { lat: calcDest.lat, lng: calcDest.lon })
    : null;
  const calcDistLabel = calcDistKm === null ? null
    : calcDistKm < 1 ? `${Math.round(calcDistKm * 1000)} м`
    : `${calcDistKm.toFixed(1)} км`;
  // Время — та же доля durationS провайдера, что и оставшаяся доля пути:
  // число провайдера остаётся единственным темпом, но не описывает пройденное.
  const calcEtaLabel = calculatedPreview
    ? `~${formatEta((calculatedPreview.route.durationS * (calcLeft ? calcLeft.fractionAhead : 1)) / 3600)}`
    : null;
  // В стороне от линии пути — подход к ней по прямой входит в цифру, и это
  // сказано словами: иначе «по пути» читалось бы как «весь путь по дороге».
  const calcCaption = calcLeft && calcLeft.offRouteKm >= 0.3
    ? `по пути · ${fmtKm(calcLeft.offRouteKm)} до линии по прямой`
    : 'до цели по пути';

  // ─── Слой хода: осталось · когда придём · сколько прошли ───────────────────
  // Одна большая цифра «осталось» не отвечает на вопрос туриста в поле: идти
  // ли ещё пять часов или это автопереезд (владелец 09.08).

  // Плечи маршрута — основа прогресса. Меряются ВДОЛЬ ТРЕКА, когда трек есть
  // и точки ложатся на него по порядку: «до точки» уже считается по треку
  // (approach), и мерить «пройдено» прямыми значило бы держать на одном
  // экране две разные метрики одного пути — на извилистом горном маршруте
  // они расходятся в полтора раза. Прямые между точками остаются только
  // фолбэком наброска, где пути в данных и нет.
  const legKms = useMemo(() => {
    const straight = waypoints.slice(1).map((w, i) => haversine(waypoints[i].lat, waypoints[i].lng, w.lat, w.lng));
    if (!track || track.length < 2 || !trackDm) return straight;
    const posM = waypoints.map(w => distanceAlongTrack(track, w.lat, w.lng, trackDm));
    if (posM.some(p => p === null)) return straight;
    const legs = posM.slice(1).map((p, i) => ((p as number) - (posM[i] as number)) / 1000);
    // Точка спроецировалась ПОЗАДИ предыдущей — порядок точек не совпадает
    // с направлением трека, и мерка вдоль него лжёт. Честнее прямые.
    if (legs.some(l => l <= 0)) return straight;
    return legs;
  }, [waypoints, track, trackDm]);
  const progress = useMemo(
    () => routeProgress(legKms, currentWpIdx, distToNext),
    [legKms, currentWpIdx, distToNext],
  );
  // Рельеф впереди — от текущего положения до следующей точки. Есть он
  // только когда в данных маршрута реальные высоты: рисовать «↑ 12 м» из шума
  // нельзя, по этому числу человек решает, идти ли сегодня.
  const ahead = useMemo(() => {
    if (!relief || relief.points.length < 2 || !track || !coords || !nextWp) return null;
    // Обе границы отреза — в ОДНОЙ шкале, по треку: и «я здесь», и следующая
    // точка. Смешивать прямые с путём нельзя, это и есть враньё о рельефе.
    // Обе границы — в шкале ПОЛНОГО трека, той же, в которой лежит профиль.
    // Пока шкалы нет (старый ответ API), срез не строится вовсе: показать его
    // в чужой мерке значит соврать о рельефе впереди.
    if (!trackDm) return null;
    const fromM = distanceAlongTrack(track, coords.lat, coords.lng, trackDm);
    const toM = distanceAlongTrack(track, nextWp.lat, nextWp.lng, trackDm);
    if (fromM === null || toM === null || toM <= fromM) return null;
    const r = remainingRelief(relief.points, fromM, toM);
    // Последняя точка у самого конца линии — то же скажет график всего пути с
    // отметкой «вы здесь».
    const toEnd = currentWpIdx >= waypoints.length - 1 && toM >= relief.points[relief.points.length - 1].dM - 200;
    return r.points.length >= 2 ? { ...r, toEnd } : null;
  }, [relief, track, trackDm, coords, nextWp, currentWpIdx, waypoints.length]);

  // Место на профиле всего пути — только на линии и по живому точному GPS:
  // при грубом фиксе approach держит прежний ответ «на линии», а координаты
  // уже другие. Построен путь к другой точке — графика всего пути на экране нет.
  const placeOnPath = useMemo(() => {
    if (calculatedPreview || !track || !trackDm || !coords || !figuresLive || !fixUsableForNavigation(coords.accuracy ?? null) || approach?.userOffTrack !== false || approach.dataConflict) return null;
    return placeOnTrack(track, trackDm, coords);
  }, [calculatedPreview, track, trackDm, coords, figuresLive, approach]);

  /**
   * Состояние восстановления. Считается движком (lib/on-route/recovery) из
   * уже имеющихся фактов: род линии, отход от неё, качество фикса, конфликт
   * данных, наличие карты в телефоне. Экран сам ничего про это не решает.
   */
  // Платформа разрешила вести по линии — карточка зовёт на неё теми же словами,
  // что на снятый трек, и не зовёт туда, куда не зовёт сигнал.
  const canCallBack = !!track && track.length >= 2 && lineCanCallBack(lineFidelity, navVerdict);
  const recovery = useMemo(() => recoveryState({
    fidelity: canCallBack ? 'surveyed' : lineFidelity === 'surveyed' ? 'unknown' : lineFidelity,
    hasTrack: !!track && track.length >= 2,
    userOffTrack: approach?.userOffTrack === true,
    offTrackKm: approach?.approachKm ?? null,
    dataConflict: approach?.dataConflict === true,
    fix,
    mapSaved: savedMap !== null,
    offline: isOffline,
  }), [canCallBack, lineFidelity, track, approach, fix, savedMap, isOffline]);

  // Сигнал схода с маршрута (слово владельца 31.12). Построен путь к другой
  // точке — человек идёт не по маршруту, и сходить ему не с чего.
  const offRouteSignal = useOffRouteSignal({
    coords, track,
    active: hasRoute && canCallBack && !approach?.dataConflict && !calculatedPreview,
    muted: mutedRecovery === 'off_track',
    onReturn: () => setMutedRecovery(m => (m === 'off_track' ? null : m)),
  });
  const showReturn = () => {
    setMapCenter(coords ? [coords.lat, coords.lng] : undefined);
    setShowMap(true);
  };
  /** Подтверждённый сход, о котором экран ещё должен сказать. Мёртвый фикс молчит: где человек, неизвестно. */
  const departedM = offRouteSignal.departed && mutedRecovery !== 'off_track' && figuresAreLive(fix) ? offRouteSignal.offM : null;

  /**
   * Человек ещё не на маршруте (#1847). Решает движок, экран только
   * показывает: пешее время к такому расстоянию не относится, и главную
   * цифру надо назвать тем, что она есть.
   */
  const offRoute = useMemo(
    () => notOnRoute({
      plan: approach ?? null,
      // Прямая идёт во вторую ветвь, только когда плана НЕТ: при живом плане
      // судит измеренный подход, а не арифметика.
      straightToNextKm: approach ? null : distToNext,
      routeTotalKm: progress.totalKm > 0 ? progress.totalKm : null,
    }),
    [approach, distToNext, progress.totalKm],
  );

  const eta = useMemo(
    () => etaHours({
      distanceKm: distToNext ?? 0,
      mode: travelMode,
      recentPaceKmh: paceKmh,
      ascentM: ahead?.ascentM ?? null,
      descentM: ahead?.descentM ?? null,
    }),
    [distToNext, travelMode, paceKmh, ahead],
  );

  /**
   * Оценка времени показывается, только пока её предпосылка выполняется.
   *
   * Модель считает ход ПО ТРОПЕ. Пока человек до тропы не дошёл, почти всё
   * расстояние — прямая через край, и «~39 ч 25 мин» (скрин 13.09) не оценка,
   * а число, полученное применением модели туда, где она не работает. Молчать
   * здесь честнее: рядом стоит строка, объясняющая, почему цифры нет.
   */
  const etaShown = offRoute === null && eta.hours !== null ? `~${formatEta(eta.hours)}` : null;

  // Светлое время по месту человека (#5036), без сети. «Не успеете» — только
  // пешком и только рядом с показанной оценкой: сравнивать больше нечего.
  const daylight = coords
    ? fieldDaylight(nowTick, coords.lat, coords.lng, etaShown !== null && travelMode === 'foot' ? eta.hours : null)
    : null;

  /** Подпись главной цифры: «до точки» верна только для того, кто на маршруте. */
  const distCaption = offRoute !== null
    ? 'до точки маршрута'
    : waypoints.length > 1 ? 'до следующей точки' : 'до точки';

  /** Почему цифра такая и почему нет времени — словами, рядом с числом. */
  const roadKm = roadRoute ? roadRoute.distanceM / 1000 : null;
  const offRouteNote = offRoute === null
    ? null
    : roadRoute && roadKm !== null
      ? `Вы ещё не на маршруте: до старта по дорогам ${fmtKm(roadKm)}, на машине ~${formatEta(roadRoute.durationS / 3600)}. Путь рассчитан по дорожной сети — это не снятый трек.`
    : offRoute.approachKm !== null
      ? `Вы ещё не на маршруте: до линии ${fmtKm(offRoute.approachKm)} по прямой. Пешее время не считаем — так этот путь не проходят.`
      : 'Вы ещё не на маршруте: до точки дальше, чем весь маршрут целиком. Пешее время не считаем — сначала нужно добраться до места старта.';
  /** То же для свёрнутого листа — в одну строку (макет владельца 24.09). */
  const offRouteShort = offRoute === null
    ? null
    : roadRoute && roadKm !== null
      ? `Вы не на маршруте · ${fmtKm(roadKm)} до старта по дорогам`
    : offRoute.approachKm !== null
      ? `Вы не на маршруте · ${fmtKm(offRoute.approachKm)} до линии по прямой`
      : 'Вы не на маршруте · до точки дальше, чем весь маршрут';
  /**
   * Пока темпа нет — говорим об этом вслух. Молчаливый прочерк турист читает
   * как поломку (ровно так читалось «0ч 00м» на скрине), а честная строка
   * объясняет, что цифра появится сама.
   */
  const etaNote = eta.hours === null
    ? null
    : eta.basis === 'pace+model'
    ? 'по вашему темпу'
    : travelMode === 'car'
    ? 'оценка по линии маршрута'
    : 'оценка, темп появится через 2–3 минуты';

  // SVG track: normalize lat to y-axis — honest representation of waypoint positions
  /**
   * Схема внизу экрана. Рисуем НАСТОЯЩИЙ трек, если он есть: у маршрута с
   * одной путевой точкой («Мыс Маячный», скрин владельца 09.08) прежняя схема
   * не рисовалась вовсе и экран говорил «выберите маршрут», хотя маршрут был
   * выбран, а трек лежал в ответе API нетронутым.
   *
   * Это вид СВЕРХУ (долгота по горизонтали, широта по вертикали), а не профиль
   * высоты: профиль живёт выше и появляется только на реальных высотах.
   */
  const sketch = useMemo(() => {
    const src: Array<{ lat: number; lng: number }> =
      track && track.length >= 2
        ? track.map(([lat, lng]) => ({ lat, lng }))
        : waypoints;
    if (src.length < 2) return null;

    const lats = src.map(p => p.lat);
    const lngs = src.map(p => p.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const midLat = (minLat + maxLat) / 2;

    /**
     * Проекция с сохранением пропорций. Растягивать широту и долготу каждую
     * по своей оси нельзя: очертания превращаются в ленту, и «схема трека»
     * начинает врать о форме маршрута (владелец 09.08 — «трек кринж»).
     * Переводим градусы в метры (долгота на 53° короче широты примерно в
     * cos φ раз) и берём ОДИН масштаб по меньшей стороне.
     */
    const M_PER_LAT = 110_574;
    const mPerLng = 111_320 * Math.cos((midLat * Math.PI) / 180);
    const spanX = Math.max((maxLng - minLng) * mPerLng, 1);
    const spanY = Math.max((maxLat - minLat) * M_PER_LAT, 1);
    const W = 320, H = 128, PAD = 12;
    const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
    // Остаток свободного места делим поровну — рисунок стоит по центру.
    const offX = (W - spanX * scale) / 2;
    const offY = (H - spanY * scale) / 2;

    const project = (p: { lat: number; lng: number }) => ({
      x: offX + (p.lng - minLng) * mPerLng * scale,
      // Севернее — выше на экране: ось y в SVG растёт вниз.
      y: H - offY - (p.lat - minLat) * M_PER_LAT * scale,
    });

    return {
      fromTrack: Boolean(track && track.length >= 2),
      points: src.map(project),
      // Кружки — это ВСЕГДА путевые точки, а не вершины трека: иначе
      // «текущая точка» подсвечивалась бы на случайной вершине линии.
      dots: waypoints.map((w, i) => ({ ...project(w), i })),
      // Своя позиция на схеме — самое полезное, что тут может быть. Рисуем
      // только по живому фиксу: устаревшая точка «вы здесь» хуже её отсутствия.
      me: coords && figuresLive ? project(coords) : null,
    };
  }, [track, waypoints, coords, figuresLive]);
  const svgPoints = sketch?.points ?? null;

  // ─── Handlers ──────────────────────────────────────────────────────────────

  function selectRoute(r: { id: string }) {
    // Явный выбор маршрута — «идём сначала»: прежний прогресс по нему не
    // восстанавливается (иначе «Начать» заново подставило бы вчерашнюю точку).
    try { clearWpProgress(localStorage, r.id); } catch { /* приват-режим */ }
    wpRestoredForRef.current = null;
    wpProgressReadyRef.current = false;
    wpRestoreExpectRef.current = null;
    crumbsRouteRef.current = r.id;
    try { localStorage.setItem('active_trail_route_id', r.id); } catch { /* ignore */ }
    funnelBeacon('tool_route_start', r.id);
    setActiveRouteTitle(null);
    setMapPlan(null);
    setSavedMap(null);
    setMapPlanError(null);
    setSaveMapError(null);
    setShowRouteModal(false);
    setPreview(null);
    // Расчётный автопуть к отдельной точке (calculatedPreview) — с ДРУГОЙ
    // карточки; без сброса шапка (см. FieldStatusStrip выше) продолжила бы
    // называть его именем поверх только что выбранного каталожного маршрута.
    setCalculatedPreview(null);
    setModalQuery('');
    setSelectedDestination(null);
    setSelectedOrigin(null);
    setMapPickMode(null);
    setPickedCoord(null);
    setWaypoints([]);
    setCurrentWpIdx(0);
    // Reset timer via ref — no effect restart, no sensor disruption
    startTimeRef.current = Date.now();
    setElapsed(0);
    fetchRouteWaypoints(r.id);
  }

  // Видим ли инструмент выбора цели — модалкой («Сменить маршрут» поверх
  // навигации) или как ОСНОВНОЙ экран (UX-коррекция владельца 27.08:
  // destination-first — «куда хотите пойти», не «маршрут не выбран»).
  // Поиск и рекомендации живут в ОДНОМ состоянии независимо от того, в
  // каком виде инструмент показан — двух копий логики заводить нельзя.
  const pickerVisible = showRouteModal || (!hasRoute && !isLoadingRoute);

  // Лист выбора поднимается, когда человек занят делом: ищет, выбрал место,
  // смотрит вариант, ставит точку. Рассчитанный путь уже лежит на карте — лист
  // уступает ей место.
  const hasQuery = modalQuery.trim().length >= 2;
  useEffect(() => {
    if (choosing && (hasQuery || selectedDestination || preview || mapPickMode)) setPickerTall(true);
  }, [choosing, hasQuery, selectedDestination, preview, mapPickMode]);
  useEffect(() => { if (calculatedPreview) setPickerTall(false); }, [calculatedPreview]);
  useEffect(() => { if (!choosing) setPickerTall(false); }, [choosing]);

  // Оценка на сегодня — у строк, которые человек видит, у открытого варианта и
  // у маршрута, по которому идут (hooks/use-route-today).
  const activeTodayId = hasRoute ? activeRouteId() : null;
  const todayIds = useMemo(() => {
    const shown = !pickerVisible ? []
      : preview ? [preview.id]
      : selectedDestination ? selectedDestination.routeOptions.filter(o => !o.calculated).map(o => o.id)
      : hasQuery ? groupRoutesByDestination(searchRoutes, modalQuery.trim()).titleOnly.map(o => o.id)
      : modalRoutes.map(r => r.id);
    const ids = shown.slice(0, 10);
    if (activeTodayId) ids.push(activeTodayId);
    return ids.filter(isUuid);
  }, [pickerVisible, preview, selectedDestination, hasQuery, searchRoutes, modalQuery, modalRoutes, activeTodayId]);
  const routesToday = useRouteToday(todayIds, Math.floor(nowTick / 1_800_000), !isOffline);
  const activeToday = activeTodayId ? routesToday[activeTodayId] : undefined;
  /** Хоть по одной строке ответ не пришёл — список говорит об этом один раз. */
  const todayUnknown = todayIds.some(id => id !== activeTodayId && routesToday[id]?.state === 'failed');

  // Поиск маршрутов по названию места: /api/routes/search знает waypoints
  // (семантика + route_waypoints), «Авачинский» находит все маршруты через него
  useEffect(() => {
    const q = modalQuery.trim();
    clearTimeout(modalSearchRef.current);
    if (!pickerVisible || q.length < 2) { setSearchRoutes([]); setSearching(false); setSearchFailed(false); return; }
    setSearching(true);
    setSearchFailed(false);
    setSearchDoneFor(null);
    modalSearchRef.current = setTimeout(() => {
      fetch(`/api/routes/search?q=${encodeURIComponent(q)}`)
        .then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((d: unknown) => {
          const rows = (typeof d === 'object' && d !== null ? (d as Record<string, unknown>).routes : null);
          if (!Array.isArray(rows)) { setSearchRoutes([]); setSearchFailed(true); return; }
          setSearchRoutes(rows.slice(0, 8).map((r) => {
            const row = r as Record<string, unknown>;
            const names = Array.isArray(row.waypoint_names) ? (row.waypoint_names as string[]) : [];
            // Параллельно именам — их личность (владелец 27.08). Массив может
            // отсутствовать (старый кэш ответа/семантическая ветка без
            // обогащения) — тогда Destination.place для этого маршрута не
            // разрешится, и путь честно уйдёт в «только названием».
            const ids = Array.isArray(row.waypoint_ids) ? (row.waypoint_ids as (string | null)[]) : undefined;
            const lats = Array.isArray(row.waypoint_lats)
              ? (row.waypoint_lats as (string | null)[]).map(v => v == null ? null : Number(v)) : undefined;
            const lngs = Array.isArray(row.waypoint_lngs)
              ? (row.waypoint_lngs as (string | null)[]).map(v => v == null ? null : Number(v)) : undefined;
            return {
              id: String(row.id),
              title: String(row.title),
              difficulty: (row.difficulty_level as string | null) ?? null,
              durationDays: null,
              distanceKm: row.distance_km != null ? Number(row.distance_km) : null,
              imageUrl: null,
              via: names.length > 0 ? names.slice(0, 3).join(' · ') : null,
              lineGrade: (row.line_grade as PassportGrade | null) ?? null,
              waypointNames: names,
              elevationGainM: row.elevation_gain_m != null ? Number(row.elevation_gain_m) : null,
              waypointIds: ids,
              waypointLats: lats,
              waypointLngs: lngs,
            } satisfies RoutePreview;
          }));
        })
        // Отказ сети — не пустой результат (§4.0): «ничего не нашлось»
        // сообщало бы туристу факт о Камчатке там, где мы просто не смогли
        // спросить сервер.
        .catch(() => { setSearchRoutes([]); setSearchFailed(true); })
        .finally(() => { setSearching(false); setSearchDoneFor(q); });
    }, 350);
    return () => clearTimeout(modalSearchRef.current);
  }, [modalQuery, pickerVisible]);

  // Адаптер домена Destination к существующей строке пути (владелец 27.08):
  // RouteOption ещё не несёт фото/длительности в днях — честно null, не
  // выдумка; их появление в паспорте маршрута — отдельный вопрос.
  function routeOptionToPreview(o: RouteOption): RoutePreview {
    return {
      id: o.id,
      title: o.title,
      difficulty: o.difficulty,
      durationDays: null,
      distanceKm: o.distanceKm,
      imageUrl: null,
      via: null,
      lineGrade: (o.lineGrade as PassportGrade | null) ?? null,
      waypointNames: o.waypointNames,
      elevationGainM: o.elevationGainM,
      // Расчётный автопуть переживает адаптацию к старой форме RoutePreview
      // (владелец 28.08) — терять его здесь означало бы, что renderPathRow и
      // openPreview не смогут отличить calculated_car от каталожного пути.
      calculated: o.calculated,
    };
  }

  function destinationTitle(d: Destination): string {
    return d.kind === 'place' ? d.title : (d.title ?? 'Точка на карте');
  }

  // Кнопка «указать на карте» — общая для цели И старта (владелец 27.08,
  // PR 3+4 роадмапа): один режим на двоих, target решает, какую сущность
  // создаёт тап. Карта не рисуется, пока человек её явно не открыл.
  //
  // Правка 30.08: тап больше не фиксирует координату мгновенно — он роняет
  // пину (pickMarkers), пина остаётся видна на карте, и только явная кнопка
  // «Поставить точку здесь» превращает её в цель/старт. «Заново» сбрасывает
  // пину, не закрывая карту — поправить промах можно, не открывая режим
  // повторно. Ровно тот путь, который в других навигаторах не нужно
  // объяснять словами.
  function renderMapPickButton(target: 'destination' | 'origin', label: string) {
    const active = mapPickMode === target;
    function openPicker() {
      // Центр — от живой позиции, но зафиксированный ОДИН РАЗ на открытие,
      // не на каждый рендер: иначе всякий GPS-тик менял бы identity center
      // и пересобирал карту (тот же класс бага, что и с panTo в LeafletMap).
      setMapPickCenter(coords ? [coords.lat, coords.lng] : MAP_PICK_DEFAULT_CENTER);
      setMapPickZoom(coords ? 13 : 8);
      setPickedCoord(null);
      setMapPickMode(target);
    }
    function closePicker() {
      setMapPickMode(null);
      setPickedCoord(null);
    }
    function confirmPick() {
      if (!pickedCoord) return;
      const { lat, lon } = pickedCoord;
      if (target === 'origin') {
        setSelectedOrigin({ kind: 'coordinate', lat, lon });
      } else {
        setSelectedDestination({ destination: { kind: 'coordinate', lat, lon }, routeOptions: [] });
        // Новая цель — старый старт мог относиться к прежней карточке, но
        // обнулять его тут ВСЕГДА значило маршрут никогда не строился сам:
        // build() ждёт origin И destination разом (эффект ниже), а второй,
        // ничем не подсказанный тап на «Текущая позиция» — не то же самое,
        // что «маршрут не строится» (владелец 07.09). Живой фикс — такой же
        // безопасный дефолт, как в routeFromCard; старая координата-старт
        // от прежней карточки по-прежнему не переносится.
        setSelectedOrigin(currentOriginOrNull());
      }
      closePicker();
    }
    return (
      <>
        <button
          type="button"
          onClick={() => (active ? closePicker() : openPicker())}
          className="w-full flex items-center gap-2 px-3 min-h-[44px] rounded-xl text-sm font-medium mb-3"
          style={{
            background: active ? 'color-mix(in srgb, var(--ocean) 12%, transparent)' : 'var(--bg-primary)',
            border: `1px solid ${active ? 'var(--ocean)' : 'var(--border)'}`,
            color: active ? 'var(--ocean)' : 'var(--text-secondary)',
          }}>
          <Crosshair className="w-4 h-4 shrink-0" />
          {active ? 'Свернуть карту' : label}
        </button>
        {active && (
          <div className="mb-3">
            <div className="rounded-xl overflow-hidden" style={{ height: 320, border: '1px solid var(--border)' }}>
              <LeafletMap center={mapPickCenter} zoom={mapPickZoom} height="320px" showUserLocation
                markers={pickMarkers}
                onMapClick={(lat, lon) => setPickedCoord({ lat, lon })} />
            </div>
            {pickedCoord ? (
              <div className="flex items-center gap-2 mt-2">
                <p className="flex-1 text-xs text-[var(--text-secondary)]">
                  Точка: {pickedCoord.lat.toFixed(5)}, {pickedCoord.lon.toFixed(5)}
                </p>
                <button type="button" onClick={() => setPickedCoord(null)}
                  className="text-xs font-semibold px-3 py-2 rounded-lg shrink-0"
                  style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                  Заново
                </button>
                <button type="button" onClick={confirmPick}
                  className="text-xs font-bold px-3 py-2 rounded-lg shrink-0"
                  style={{ background: 'var(--accent)', color: '#fff' }}>
                  Поставить точку здесь
                </button>
              </div>
            ) : (
              <p className="text-xs mt-2 text-center" style={{ color: 'var(--text-muted)' }}>
                Коснитесь карты, чтобы поставить точку
              </p>
            )}
          </div>
        )}
      </>
    );
  }

  // «Откуда начинаем?» — Origin, независимый от Destination (владелец
  // 27.08, PR 4 роадмапа): своё состояние, меняется отдельно, фиксацию
  // цели не трогает. Текущая позиция — из уже идущего GPS-датчика экрана
  // (coords/gpsError выше), второго опроса геолокации здесь не заводим.
  function renderOriginPicker() {
    if (selectedOrigin) {
      return (
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl mb-3"
          style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Откуда</p>
            <p className="text-sm font-medium text-[var(--text-primary)] truncate">{originLabel(selectedOrigin)}</p>
          </div>
          <button onClick={() => setSelectedOrigin(null)}
            className="text-sm font-semibold shrink-0 min-h-[44px] px-2 -mr-2 -my-2.5" style={{ color: 'var(--ocean)' }}>
            Изменить
          </button>
        </div>
      );
    }
    return (
      <div className="mb-3">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
          Откуда начинаем?
        </p>
        {coords ? (
          <button
            onClick={() => setSelectedOrigin({
              kind: 'current', lat: coords.lat, lon: coords.lng,
              accuracyM: coords.accuracy ?? undefined,
            })}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium mb-2"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
            <Navigation className="w-4 h-4 shrink-0" style={{ color: 'var(--ocean)' }} />
            Текущая позиция
            {coords.accuracy != null && (
              <span className="text-xs text-[var(--text-muted)]">± {Math.round(coords.accuracy)} м</span>
            )}
          </button>
        ) : (
          <p className="text-xs mb-2" style={{ color: 'var(--text-muted)' }}>
            {gpsError
              ? 'Доступ к геопозиции запрещён — разрешите его в браузере, чтобы начинать от текущего места, или укажите точку на карте.'
              // Ответ датчика — словами, а не вечное «определяем» (24.11):
              // отказ и грубая точка — разные причины, лекарство у обеих одно.
              : gpsMessage
                ? `${gpsMessage} — укажите старт на карте.`
                : coarseFixAccuracy != null
                  ? coarseFixOriginText(coarseFixAccuracy)
                  : 'Определяем вашу позицию…'}
          </p>
        )}
        {renderMapPickButton('origin', 'Указать точку на карте')}
      </div>
    );
  }

  // Карточка зафиксированной цели — общая для места (из поиска) и координаты
  // (из клика по карте, владелец 27.08, PR 3 роадмапа). Путей к координате
  // сегодня НЕ строится (см. lib/on-route/destination.ts — coordinate-цель
  // не участвует в резолве, routeOptions у неё всегда пуст) — честный отказ,
  // а не тихая пустота: третье состояние правила §4.0, не «нашли 0».
  function renderFixedDestination() {
    if (!selectedDestination) return null;
    const d = selectedDestination.destination;
    const hasOptions = selectedDestination.routeOptions.length > 0;
    return (
      <div>
        <button onClick={() => { setSelectedDestination(null); setSelectedOrigin(null); }}
          className="flex items-center gap-1 text-sm font-semibold min-h-[44px] pr-3"
          style={{ color: 'var(--ocean)' }}>
          <ChevronLeft className="w-3.5 h-3.5" /> {d.kind === 'coordinate' ? 'К поиску' : 'К местам'}
        </button>
        <p className="text-base font-semibold text-[var(--text-primary)] mb-2">
          {destinationTitle(d)}
        </p>
        {d.kind === 'coordinate' && destinationPinMap && (
          <div className="mb-3">
            <div className="rounded-xl overflow-hidden" style={{ height: 160, border: '1px solid var(--border)' }}>
              <LeafletMap center={destinationPinMap.center} zoom={13} height="160px"
                markers={destinationPinMap.markers} />
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">{d.lat.toFixed(5)}, {d.lon.toFixed(5)}</p>
          </div>
        )}

        {renderOriginPicker()}

        {/* Выбор способа передвижения (владелец 28.08). С 03.10 сервер
            считает оба: машину по дорожному графу, пешком — по тропам и
            дорогам того же графа (5B-2). */}
        {selectedOrigin && (
          <div className="flex gap-2 mb-3">
            {(['car', 'foot'] as const).map(m => (
              <button key={m} type="button" onClick={() => setBuildTravelMode(m)}
                aria-pressed={buildTravelMode === m}
                className="flex-1 text-sm font-semibold px-3 min-h-[44px] rounded-lg"
                style={buildTravelMode === m
                  ? { background: 'color-mix(in srgb, var(--ocean) 12%, transparent)', color: 'var(--ocean)', border: '1px solid var(--ocean)' }
                  : { background: 'var(--bg-primary)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
                {m === 'car' ? 'На автомобиле' : 'Пешком'}
              </button>
            ))}
          </div>
        )}

        {/* Построение пути (Origin → Destination) — машина состояний PR 5A,
            транспорт до сервера — PR 5B-1 (httpRouteBuilder, /api/routes/build):
            idle/building/found/not_found/unsupported/failed. Провайдер за
            сервером не выбран для 'foot' — сегодня этот режим всегда
            unsupported, но уже настоящим сетевым запросом, а не заглушкой. */}
        {renderBuildStatus()}

        {hasOptions ? (
          <>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
              {selectedOrigin
                ? 'Готовые треки рядом с целью'
                : `${selectedDestination.routeOptions.length} ${plural(selectedDestination.routeOptions.length, 'путь', 'пути', 'путей')}`}
            </p>
            <div className="space-y-2">
              {selectedDestination.routeOptions.map(o => renderPathRow(routeOptionToPreview(o)))}
            </div>
          </>
        ) : (
          // До 24.11 здесь стояло «ведение по ней платформа пока не
          // предлагает» — неправда с 03.10: путь до точки по дорогам и тропам
          // считает build() выше, и его можно открыть и вести.
          <div className="px-3 py-3 rounded-lg" style={{ background: 'var(--bg-hover)' }}>
            <p className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>Путь не найден в каталоге</p>
            <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
              Готовых треков к этой точке нет — ни снятого трека, ни путевых точек рядом.
              {selectedOrigin
                ? ' Путь от старта ищется по дорогам и тропам — ответ выше.'
                : ' Укажите старт — путь до точки посчитаем по дорогам и тропам.'}
            </p>
          </div>
        )}
      </div>
    );
  }

  // Строка пути в выборе: род линии, длина, сложность. Одна на обе секции —
  // группы мест и плоский список рекомендуемых.
  //
  // Расчётный автопуть (r.calculated) — отдельная ветка вывода (владелец
  // 28.08): без GradeChip и без lineGrade, приблизительные км/мин и бейдж
  // «Рассчитан сейчас» — план запрещает показывать расчёт так, будто это
  // проверенная запись каталога.
  //
  // Заголовок берётся из ОТВЕТА СЕРВЕРА. Здесь стояло «Путь на автомобиле»
  // константой, и она перекрывала всё: сервер называет цель, а когда дорога
  // до цели не доходит — говорит «Подъезд к „X“ — дальше 3.4 км пешком».
  // Константа съедала и то и другое, и человек видел одно и то же слово,
  // куда бы ни ехал (тот же род дефекта, что владелец 07.09 назвал «наверху
  // конечная точка не меняется», только строкой ниже).
  function renderPathRow(r: RoutePreview) {
    if (r.calculated) {
      const km = (r.calculated.distanceM / 1000).toFixed(1);
      const min = Math.round(r.calculated.durationS / 60);
      const gapM = carApproachGapM(r.calculated);
      return (
        <div key={r.id}>
          <button onClick={() => openPreview(r)}
            className="w-full flex items-center gap-3 p-3 rounded-xl text-left"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {r.title || 'Путь на автомобиле'}
                </p>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
                  style={{ background: 'color-mix(in srgb, var(--ocean) 15%, transparent)', color: 'var(--ocean)' }}>
                  Рассчитан сейчас
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                ≈ {km} км · ≈ {min} мин
                {gapM > 0 && ` · дальше пешком ${formatApproachGap(gapM)}`}
              </p>
            </div>
            <span className="text-xs font-semibold shrink-0" style={{ color: 'var(--ocean)' }}>На карте</span>
          </button>
          {calculatedPreviewError && (
            <p className="text-xs mt-1 px-3 py-2 rounded-lg"
              style={{ background: 'var(--bg-hover)', color: 'var(--warning)' }}>
              {calculatedPreviewError}
            </p>
          )}
        </div>
      );
    }
    return (
      <div key={r.id}>
        <button onClick={() => openPreview(r)}
          className="w-full flex items-center gap-3 p-3 rounded-xl text-left"
          style={{
            background: 'var(--bg-primary)',
            border: '1px solid var(--border)',
            opacity: previewLoadingId === r.id ? 0.6 : 1,
          }}>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="text-sm font-medium text-[var(--text-primary)] truncate">{r.title}</p>
              <GradeChip grade={r.lineGrade} />
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
              {[
                r.distanceKm ? `${r.distanceKm} км` : null,
                r.elevationGainM != null ? `↑ ${r.elevationGainM} м` : null,
                r.difficulty ? (DIFFICULTY_LABELS[r.difficulty] ?? r.difficulty) : null,
                r.via ? `через: ${r.via}` : null,
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
          <RouteTodayMark today={routesToday[r.id]} fallback={previewLoadingId === r.id ? '…' : 'На карте'} />
        </button>
        {/* Отказ живёт у своей строки: список остаётся на месте,
            и видно, ЧТО именно не открылось. */}
        {previewError?.id === r.id && (
          <p className="text-xs mt-1 px-3 py-2 rounded-lg"
            style={{ background: 'var(--bg-hover)', color: 'var(--warning)' }}>
            {previewError.text}
          </p>
        )}
      </div>
    );
  }

  // Тап по варианту — ПРЕВЬЮ на карте, не фиксация (как в навигаторе)
  function openPreview(r: RoutePreview) {
    const seq = ++previewSeqRef.current;
    setPreviewLoadingId(null); // прежний запрос свою отметку «загружается» уже не снимет
    // Расчётный автопуть открывается ЛОКАЛЬНО (владелец 28.08, план
    // рендеринга calculated_car): вся геометрия и метрики уже лежат в
    // r.calculated, запроса к /api/routes/[id] тут нет и быть не должно —
    // синтетический id варианта не идентифицирует запись в базе, и запрос
    // по нему возвращал бы нынешнее честное, но бесполезное «Маршрут не
    // открылся». Геометрия проверяется здесь же: провайдер мог вернуть
    // непригодный GeoJSON, и в этом случае карта не рисуется вовсе.
    if (r.calculated) {
      setCalculatedPreviewError(null);
      if (!calculatedCarToLeafletCoordinates(r.calculated)) {
        setCalculatedPreviewError('Провайдер вернул непригодную геометрию пути — карту показать нельзя.');
        console.error('calculated_car: непригодная геометрия', r.calculated.provider, r.calculated.geometry);
        return;
      }
      setPreview(null);
      setCalculatedPreview({ title: r.title, route: r.calculated });
      return;
    }
    // Одно превью за раз. Рассчитанный путь стоит в рендере ПЕРВЫМ
    // (`calculatedPreview && calculatedPreviewMap ? … : previewMap ? …`), и
    // пока он выставлен, каталожное превью не показалось бы вовсе.
    //
    // Сегодня оба одновременно не выставляются (превью рассчитанного
    // закрывает список, а «К вариантам» его снимает) — это проверено, и
    // строка ниже ничего не чинит прямо сейчас. Она держит взаимное
    // исключение там, где оно только подразумевалось порядком экранов:
    // приоритет в рендере есть, а снимал состояние один-единственный
    // обработчик кнопки.
    setCalculatedPreview(null);
    setCalculatedPreviewError(null);
    const cached = previewCacheRef.current.get(r.id);
    if (cached) {
      setPreview({ id: r.id, title: r.title, ...cached });
      return;
    }
    setPreviewLoadingId(r.id);
    setPreviewError(null);
    // Провал загрузки карточки маршрута — это состояние, а не пустота.
    // Раньше все ветки отказа делали молчаливый return: человек нажимал
    // «На карте», ничего не происходило, и он оставался гадать, что сломано —
    // связь, маршрут или приложение (проверка 16.08).
    fetch(`/api/routes/${r.id}`)
      .then(res => res.json())
      .then((j: unknown) => {
        if (typeof j !== 'object' || j === null || !(j as Record<string, unknown>).success) {
          setPreviewError({ id: r.id, text: 'Маршрут не открылся — сервер не отдал данные.' });
          return;
        }
        const data = (j as Record<string, unknown>).data as Record<string, unknown>;
        const wps = data.waypoints;
        if (!Array.isArray(wps)) {
          setPreviewError({ id: r.id, text: 'У маршрута нет точек — вести по нему нельзя.' });
          return;
        }
        const converted: SavedWaypoint[] = fieldWaypointsFromRoute(data);
        if (converted.length === 0) {
          setPreviewError({ id: r.id, text: 'У точек маршрута нет координат — на карте его не показать.' });
          return;
        }
        const line = {
          track: trackFromRoute(data),
          geometrySource: typeof data.geometrySource === 'string' ? data.geometrySource : null,
        };
        // Род данных — из паспорта детального ответа (точнее спискового:
        // он видит сам трек, а не только факт наличия линии); фолбэк — бейдж
        // из списка, если паспорта в ответе нет (старый кэш/билд).
        const pp = data.passport as { grade?: unknown } | null | undefined;
        const grade = (typeof pp?.grade === 'string' ? pp.grade as PassportGrade : null)
          ?? r.lineGrade ?? null;
        // Вердикт приходит С СЕРВЕРА: там есть и линия, и точки. Экран линию
        // не грузит и сам расхождения не увидел бы — «Вулкан Козельский» с
        // точкой в 14 км от трека выглядел бы пригодным до самого поля.
        const nav = (data.navigability as { verdict?: unknown; canLead?: unknown; reasons?: unknown } | null) ?? null;
        const navigability = nav && typeof nav.verdict === 'string'
          ? {
              verdict: nav.verdict as NavigabilityVerdict,
              canLead: nav.canLead === true,
              reasons: Array.isArray(nav.reasons) ? nav.reasons.filter((x): x is string => typeof x === 'string') : [],
            }
          : null;
        previewCacheRef.current.set(r.id, { wps: converted, grade, navigability, ...line });
        // Пока ответ шёл, открыли другой вариант или «Сменить цель» — превью не встаёт поверх.
        if (previewSeqRef.current !== seq) return;
        setPreview({ id: r.id, title: r.title, wps: converted, grade, navigability, ...line });
      })
      .catch(() => {
        setPreviewError({ id: r.id, text: 'Не удалось загрузить маршрут — похоже, связь. Повторите.' });
      })
      .finally(() => { if (previewSeqRef.current === seq) setPreviewLoadingId(null); });
  }

  // Общая загрузка «Рекомендуемых» — нужна и модалке («Сменить маршрут»),
  // и destination-first экрану (UX-коррекция 27.08): один запрос, не два
  // независимых пути, которые могут разойтись.
  function loadRecommendedRoutes() {
    if (modalRoutes.length > 0) return;
    setModalError(null);
    // has_waypoints: в поле рекомендуем только маршруты с реальными точками —
    // статьи-обзоры («Зима на Камчатке») в планировщике не нужны.
    //
    // sort=navigable, а не recommended (19.09). `recommended` ранжирует по
    // ПОЛНОТЕ КАРТОЧКИ — цена, сложность, сроки, фото, длина описания, — и о
    // роде линии не спрашивает вовсе. В каталоге же скрейп и записи без линии
    // составляют девять маршрутов из десяти, поэтому наверх попадали именно
    // они: владелец в поле увидел «ужасно кривые маршруты» и на вопрос, какой
    // именно, ответил «да любой».
    //
    // `navigable` ставит первым ключом род линии (снятый трек → набросок →
    // линия не проверена → линии нет), а полноту карточки оставляет вторым.
    // Ничего не прячет: маршрут без линии остаётся в списке со своим бейджем,
    // он просто перестаёт быть первым предложением стоящему на тропе.
    // Сначала пробуем поднять кэш рекомендуемых маршрутов для офлайна (аудит PWA 20.12).
    let cachedRoutes: RoutePreview[] = [];
    try {
      const raw = localStorage.getItem(TRAIL_ROUTES_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) cachedRoutes = parsed as RoutePreview[];
      }
    } catch (err) {
      logSwallowedFailure('trail', 'read recommended routes cache', err);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false && cachedRoutes.length > 0) {
      setModalRoutes(cachedRoutes);
      setModalError(null);
      return;
    }
    fetch('/api/routes?limit=10&sort=navigable&kind=route&has_waypoints=true')
      .then(r => r.json())
      .then((d: unknown) => {
        if (typeof d !== 'object' || d === null || !(d as Record<string, unknown>).success) {
          if (cachedRoutes.length > 0) { setModalRoutes(cachedRoutes); setModalError(null); return; }
          setModalError('Не удалось загрузить маршруты');
          return;
        }
        const items = ((d as Record<string, unknown>).data as unknown[]).slice(0, 10).map(r => {
          if (typeof r !== 'object' || r === null) return null;
          const row = r as Record<string, unknown>;
          return {
            id: row.id as string,
            title: row.title as string,
            difficulty: (row.difficulty as string | null) ?? null,
            durationDays: row.durationDays != null ? Number(row.durationDays) : null,
            distanceKm: row.distanceKm != null ? Number(row.distanceKm) : null,
            imageUrl: null,
            lineGrade: (row.lineGrade as PassportGrade | null) ?? null,
          } satisfies RoutePreview;
        }).filter(Boolean) as RoutePreview[];
        if (items.length === 0) {
          setModalRoutes([]);
          setModalError('Маршруты не найдены');
        } else {
          setModalRoutes(items);
          try { localStorage.setItem(TRAIL_ROUTES_CACHE_KEY, JSON.stringify(items)); } catch (err) { logSwallowedFailure('trail', 'save recommended routes cache', err); }
        }
      })
      .catch((err) => {
        logSwallowedFailure('trail', 'fetch recommended routes', err);
        if (cachedRoutes.length > 0) {
          setModalRoutes(cachedRoutes);
          setModalError(null);
        } else {
          setModalError('Нет связи — список маршрутов сохранится после первого открытия онлайн');
        }
      });
  }

  function renderDestinationPicker(): React.ReactNode {
    return (
      !pickingGoal && calculatedPreview && calculatedPreviewMap ? (
                    /* ── Превью РАССЧИТАННОГО автопути (владелец 28.08) ──
                       Отдельная ветка от превью каталожного варианта ниже:
                       своя карта (calculatedPreviewMap, не previewMap), свои
                       факты под картой, и НАМЕРЕННО нет кнопки старта — это
                       первый релиз, mayNavigate/mayPersist у первого
                       провайдера решены false: только информационный
                       автоподъезд, не инструмент полевой навигации. ── */
                    <div>
                      {fieldBaseMap.kind === 'vedar' && mapCtl ? (
                        /* Своя карта поднята — путь уже лежит на ней (vedarLines,
                           kind 'calculated'), вторую карту в 220 пикселей рядом
                           не рисуем (владелец 05.09). Кнопка закрывает лист и
                           подводит кадр под линию. */
                        <button type="button"
                          onClick={() => { setShowRouteModal(false); mapCtl.fitLine(calculatedPreview.route.geometry.coordinates); }}
                          className="w-full text-sm font-semibold px-4 py-3 rounded-lg mb-3 transition-all duration-200"
                          style={{ background: 'color-mix(in srgb, var(--ocean) 12%, transparent)', color: 'var(--ocean)', border: '1px solid var(--ocean)' }}>
                          Показать путь на карте
                        </button>
                      ) : (
                        <div className="rounded-xl overflow-hidden mb-3" style={{ height: 220, border: '1px solid var(--border)' }}>
                          <LeafletMap markers={calculatedPreviewMap.markers} center={calculatedPreviewMap.center} zoom={11} height="220px" showUserLocation />
                        </div>
                      )}
                      <p className="text-sm font-medium text-[var(--text-primary)] mb-0.5">{calculatedPreview.title}</p>
                      {/* Подпись линии — НЕИЗМЕННА по контракту calculatedCarLine():
                          экран может дополнить фактами ниже, но не укоротить её. */}
                      <p className="text-xs mb-3" style={{ color: 'var(--text-secondary)' }}>
                        {calculatedPreviewMap.caption}
                      </p>
                      {/* Дорога кончается раньше цели — это говорится ЗДЕСЬ,
                          рядом с линией, а не только в заголовке варианта:
                          линия обрывается там, где кончается дорожная сеть, и
                          человек обязан знать, сколько ему идти дальше (§4.0
                          — подъезд не выдаётся за путь до цели). */}
                      {carRouteReach(calculatedPreview.route) === 'approach' && (
                        <p className="text-xs mb-3 px-3 py-2 rounded-lg"
                          style={{ background: 'color-mix(in srgb, var(--warning) 12%, transparent)', color: 'var(--text-primary)' }}>
                          Дорога кончается за {formatApproachGap(carApproachGapM(calculatedPreview.route))} до цели —
                          дальше пешком. Линия показывает подъезд, не путь до самой точки.
                        </p>
                      )}
                      {/* Три факта под картой — план §4: дата расчёта, трафик,
                          провайдер. Длительность с трафиком читается как
                          ориентировочная на момент расчёта, не как обещание. */}
                      <div className="space-y-1 mb-3 px-3 py-2 rounded-lg" style={{ background: 'var(--bg-hover)' }}>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          Рассчитан {new Date(calculatedPreview.route.builtAt).toLocaleString('ru-RU')}
                        </p>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          Пробки {calculatedPreview.route.traffic ? 'учтены' : 'не учитывались'}
                        </p>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          Построил {calculatedPreview.route.provider}
                        </p>
                      </div>
                      {/* Разрешение mayDisplay уже проверено сервером (applySnapGuard
                          понижает дальний snap в not_found раньше, чем этот вариант
                          вообще появится в списке) — здесь достаточно честно
                          показать отказ, если он всё же пришёл false. */}
                      {!calculatedPreview.route.mayDisplay && (
                        <p className="text-xs mb-3 px-3 py-2 rounded-lg"
                          style={{ background: 'var(--bg-hover)', color: 'var(--warning)' }}>
                          Провайдер не разрешил показать геометрию этого пути.
                        </p>
                      )}
                      <button onClick={() => setCalculatedPreview(null)}
                        className="w-full text-xs font-semibold px-4 py-2.5 rounded-lg"
                        style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                        К вариантам
                      </button>
                      {/* Кнопки «Начать маршрут» здесь нет НАМЕРЕННО — не временный
                          пропуск, а mayNavigate: false первого релиза (план §3):
                          передавать эту линию в полевой навигатор или считать по
                          ней прогресс нельзя, пока лицензия и офлайн-поведение
                          провайдера не проверены отдельно. mayPersist: false —
                          по той же причине путь не сохраняется ни в офлайн-пакет,
                          ни в историю: он существует только в этом состоянии
                          экрана и исчезает вместе с ним. */}
                    </div>
      ) : preview && previewMap ? (
                    /* ── Превью варианта на карте (фиксация только кнопкой) ── */
                    <div>
                      <div className="rounded-xl overflow-hidden mb-3" style={{ height: 'clamp(140px, 26vh, 220px)', border: '1px solid var(--border)' }}>
                        {/* height обязателен: без него LeafletMap берёт дефолт 400px в
                            220px overflow-hidden контейнере — fitBounds центрирует
                            маркеры в обрезанную нижнюю половину, и превью выглядит
                            пустым (скрин владельца «Авачинский перевал»). */}
                        {/* «Где точка моего местонахождения?» — вопрос владельца на
                            превью «Куда идём?» 17.08. Решение «идти или нет»
                            принимают именно здесь, и принять его, не видя себя,
                            нельзя: три зелёных кружка на карте края ничего не
                            говорят о том, рядом это или за перевалом.
                            Синяя точка рождается только по настоящему фиксу
                            (см. LeafletMap) и в fitBounds не участвует — превью
                            маршрута от неё не разъедется. */}
                        <LeafletMap markers={previewMap.markers} center={previewMap.center} zoom={11} height="clamp(140px, 26vh, 220px)" showUserLocation />
                      </div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--text-primary)]">{preview.title}</p>
                        <GradeChip grade={preview.grade} />
                      </div>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5 mb-3">
                        {preview.wps.length} {plural(preview.wps.length, 'точка', 'точки', 'точек')}
                        {preview.wps.length > 1 && ` · ${preview.wps[0].name} → ${preview.wps[preview.wps.length - 1].name}`}
                      </p>
                      <div className="mb-3">
                        <RouteTodayNotice routeId={preview.id} today={routesToday[preview.id]} />
                      </div>
                      {/* Оговорка паспорта: что этот род данных значит для ног.
                          Бейдж прочитает не каждый — слова прочитают все. */}
                      {preview.grade && passportGradeNote(preview.grade) && (
                        <p className="text-xs mb-3 px-3 py-2 rounded-lg"
                          style={{ background: 'var(--bg-hover)', color: 'var(--warning)' }}>
                          {passportGradeNote(preview.grade)}
                        </p>
                      )}
                      {/* ── Черта: одна причина отказа, названная словами ──────────
                          Раньше экран судил сам — отдельно про разброс, отдельно
                          про одиночную точку, — и не видел третьего случая:
                          расхождения точек с линией. «Вулкан Козельский» проходил
                          оба здешних теста и оказывался непригодным только в поле.
                          Теперь вердикт приходит с сервера, где есть и линия, и
                          точки, а экран его показывает. */}
                      {preview.navigability && preview.navigability.reasons.length > 0 && (
                        <div className="mb-3 px-3 py-2 rounded-lg" style={{ background: 'var(--bg-hover)' }}>
                          <p className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>
                            {preview.navigability.verdict === 'not_on_foot'
                              // Не отказ, а другой род записи: у облёта линию не
                              // проходят по земле, и мерки тропы к ней не относятся.
                              ? 'Это не пеший маршрут'
                              : preview.navigability.verdict === 'not_a_route'
                                ? 'Вести по этой записи нельзя'
                                : 'Ведение по линии не обещаем'}
                          </p>
                          {preview.navigability.reasons.map((why, i) => (
                            <p key={i} className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{why}</p>
                          ))}
                          {/* Пересказ вердикта человеческим языком.
                              Спрашивается по нажатию, а не сам: за ним идёт
                              вызов модели, и платить им за каждое открытие
                              карточки незачем. Решение при этом принято выше
                              и от пересказа не зависит — сухие причины
                              остаются на месте в любом случае. */}
                          {navExplain?.routeId === preview.id && navExplain.text ? (
                            <p className="text-xs mt-2 pt-2" style={{
                              color: 'var(--text-secondary)',
                              borderTop: '1px solid var(--border)',
                            }}>{navExplain.text}</p>
                          ) : navExplain?.routeId === preview.id && !navExplain.loading ? (
                            <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
                              Объяснить сейчас не вышло — причины выше остаются в силе
                            </p>
                          ) : (
                            <button
                              type="button"
                              disabled={navExplain?.routeId === preview.id && navExplain.loading}
                              onClick={() => {
                                const routeId = preview.id;
                                setNavExplain({ routeId, loading: true, text: null });
                                fetch(`/api/routes/${routeId}?explain=1`)
                                  .then(r => r.json())
                                  .then((d: { data?: { navigabilityExplanation?: { text?: unknown } | null } }) => {
                                    const t = d?.data?.navigabilityExplanation?.text;
                                    setNavExplain({ routeId, loading: false, text: typeof t === 'string' ? t : null });
                                  })
                                  .catch(() => setNavExplain({ routeId, loading: false, text: null }));
                              }}
                              className="text-xs mt-2 underline underline-offset-2 disabled:opacity-60"
                              style={{ color: 'var(--ocean)' }}
                            >
                              {navExplain?.routeId === preview.id && navExplain.loading
                                ? 'Объясняю'
                                : 'Что это значит'}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button onClick={() => setPreview(null)}
                          className="shrink-0 text-sm font-semibold px-3 min-h-[44px] rounded-lg"
                          style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                          К вариантам
                        </button>
                        {/* Кнопки нет вовсе, когда записью нельзя пользоваться как
                            маршрутом: предлагать старт по подборке мест значило бы
                            обещать путь, которого нет. */}
                        {(() => {
                          const verdict = preview.navigability?.verdict
                            // Вердикт не пришёл (старый кэш ответа) — судим по тому,
                            // что видно здесь: одна точка или разброс. Отсутствие
                            // ответа не превращается в «пригодно».
                            ?? (previewMap.scattered || previewMap.singlePoint ? 'not_a_route' : 'orientation_only');
                          const label = navigabilityCtaLabel(verdict);
                          if (!label) return null;
                          return (
                            <button onClick={() => selectRoute(preview)}
                              className="ds-btn ds-btn-primary flex-1 text-sm px-2 min-h-[44px] whitespace-nowrap">
                              {label}
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  ) : (
                    <div>
                      {todayUnknown && (
                        <p role="status" className="text-xs mb-3" style={{ color: 'var(--warning)' }}>
                          Обстановку на сегодня по части маршрутов узнать не удалось. Это не значит, что ограничений нет.
                        </p>
                      )}
                      {selectedDestination ? renderFixedDestination() : (
                      <>
                      {/* Поиск по названию места */}
                      <div className="relative mb-3">
                        <input
                          type="text"
                          enterKeyHint="search"
                          aria-label="Куда идёте: название места"
                          value={modalQuery}
                          onFocus={() => { if (choosing) setPickerTall(true); }}
                          onChange={e => { setModalQuery(e.target.value); setSelectedDestination(null); setSelectedOrigin(null); setMapPickMode(null); setPickedCoord(null); }}
                          placeholder="Название места: Авачинский"
                          className="w-full pl-3 pr-12 min-h-[44px] rounded-xl text-base"
                          style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                        />
                        {modalQuery !== '' && (
                          <button type="button" onClick={() => setModalQuery('')} aria-label="Очистить поиск"
                            className="absolute right-0 top-0 w-11 h-11 flex items-center justify-center"
                            style={{ color: 'var(--text-muted)' }}>
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Клик по карте — вторая цель, не только текстом
                          (владелец 27.08, PR 3 роадмапа). Режим — по кнопке,
                          не сам по себе: карта не рисуется, пока человек её
                          явно не открыл, и гаснет сразу после тапа — без
                          автозапуска ориентирования. */}
                      {renderMapPickButton('destination', 'Указать точку на карте')}

                      {modalError && modalQuery.trim().length < 2 ? (
                        <div className="flex flex-col items-center gap-3 py-6">
                          <p className="text-[var(--danger)] text-sm text-center">{modalError}</p>
                          <button
                            onClick={() => { setModalError(null); openRouteModal(); }}
                            className="text-xs font-semibold px-4 py-2 rounded-lg"
                            style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                            Попробовать снова
                          </button>
                        </div>
                      ) : (
                        <div>
                          {modalQuery.trim().length >= 2 ? (
                            /* ── Сначала цель, потом путь (владелец 27.08):
                                совпавшее место — отдельная карточка ЦЕЛИ, а
                                непроверенная линия — вариант пути ВНУТРИ неё,
                                не сама цель. Совпавшие только названием
                                маршрута — своей секцией, честно подписанной:
                                настоящей цели за ними нет. ── */
                            searchRoutes.length === 0 && !(linkedPlace && linkedPlace.query === modalQuery.trim()) ? (
                              <div>
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                                  {searching ? 'Ищем пути…' : `Пути к «${modalQuery.trim()}»`}
                                </p>
                                <div className="text-sm text-center py-6"
                                  style={{ color: (searchFailed || linkedPlacePhase === 'failed') && !searching ? 'var(--warning)' : 'var(--text-muted)' }}>
                                  {searching || linkedPlacePhase === 'loading'
                                    ? 'Секунду…'
                                    : searchFailed
                                      ? 'Поиск не дошёл до сервера — проверьте связь. Это не значит, что путей нет.'
                                      : linkedPlacePhase === 'failed'
                                        ? 'Место с карточки не прочиталось, а маршрутов каталога по этому названию нет. Проверьте связь или укажите точку на карте.'
                                        : 'Ничего не нашлось — попробуйте другое место'}
                                </div>
                              </div>
                            ) : (() => {
                              const query = modalQuery.trim();
                              const grouped = groupRoutesByDestination(searchRoutes, query);
                              const destinations = withLinkedPlace(grouped.destinations, linkedPlace, query);
                              const { titleOnly } = grouped;

                              return (
                                <div className="space-y-4">
                                  {destinations.length > 0 && (
                                    <div>
                                      <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                                        Места
                                      </p>
                                      <div className="space-y-2">
                                        {destinations.map(d => (
                                          <button key={d.destination.kind === 'place' ? d.destination.id : `${d.destination.lat},${d.destination.lon}`}
                                            onClick={() => { setSelectedDestination(d); setSelectedOrigin(currentOriginOrNull()); }}
                                            className="w-full flex items-center gap-3 p-3 rounded-xl text-left"
                                            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
                                            <div className="flex-1 min-w-0">
                                              <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                                                {destinationTitle(d.destination)}
                                              </p>
                                              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                                                {d.routeOptions.length === 0
                                                  ? 'Готовых треков нет — путь посчитаем от старта'
                                                  : `${d.routeOptions.length} ${plural(d.routeOptions.length, 'путь', 'пути', 'путей')}`}
                                              </p>
                                            </div>
                                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                  {titleOnly.length > 0 && (
                                    <div>
                                      <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                                        Совпали названием маршрута
                                      </p>
                                      <div className="space-y-2">
                                        {titleOnly.map(o => renderPathRow(routeOptionToPreview(o)))}
                                      </div>
                                    </div>
                                  )}
                                  {destinations.length === 0 && titleOnly.length === 0 && (
                                    <div className="text-[var(--text-muted)] text-sm text-center py-6">
                                      Ничего не нашлось — попробуйте другое место
                                    </div>
                                  )}
                                </div>
                              );
                            })()
                          ) : (
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                                Готовые маршруты
                              </p>
                              {modalRoutes.length === 0 ? (
                                <div className="text-[var(--text-muted)] text-sm text-center py-6">
                                  Загрузка маршрутов…
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  {modalRoutes.map(r => renderPathRow(r))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      </>
                      )}
                    </div>
      )
    );
  }

  function openRouteModal() {
    setShowRouteModal(true);
    loadRecommendedRoutes();
    setPickingGoal(true);
    // Прежняя цель не встаёт первой: выбирают новую. Идущие ответы — превью из
    // списка и расчёт с карточки точки — больше не ждём: пришли бы поверх поиска.
    previewSeqRef.current += 1;
    setPreviewLoadingId(null);
    if (cardBuildRef.current) { cardBuildRef.current = false; setCardRoute({ phase: 'idle' }); }
    setPreview(null);
    setSelectedDestination(null);
    setSelectedOrigin(null);
  }

  // Новый путь построен — показываем его сводку, а не список целей.
  useEffect(() => { setPickingGoal(false); }, [calculatedPreview]);

  // Destination-first (UX-коррекция владельца 27.08): без активного маршрута
  // экран сам по себе — инструмент выбора цели, рекомендации грузятся сразу,
  // без клика «Выбрать маршрут». Загрузка — один раз на появление состояния.
  useEffect(() => {
    if (!hasRoute && !isLoadingRoute) loadRecommendedRoutes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRoute, isLoadingRoute]);

  // Построение пути Origin → Destination (владелец 27.08, PR 5A роадмапа).
  // Запускается, только когда ОБЕ независимые сущности выбраны — origin сам
  // по себе путь не строит (см. renderOriginPicker). cancelled — стандартная
  // отмена устаревшего запроса: смена origin/destination перезапускает
  // эффект, и cleanup гасит результат предыдущего до его прихода, так что
  // экран никогда не покажет ответ для уже оставленной пары.
  useEffect(() => {
    if (!selectedOrigin || !selectedDestination) {
      setBuildPhase({ phase: 'idle' });
      return;
    }
    let cancelled = false;
    setBuildPhase({ phase: 'building' });
    httpRouteBuilder
      .build({ origin: selectedOrigin, destination: selectedDestination.destination, mode: buildTravelMode })
      .then(result => { if (!cancelled) setBuildPhase({ phase: 'done', result }); })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBuildPhase({
          phase: 'done',
          result: { status: 'failed', retryable: true, message: err instanceof Error ? err.message : 'Не удалось построить путь' },
        });
      });
    return () => { cancelled = true; };
  }, [selectedOrigin, selectedDestination, buildRetryTick, buildTravelMode]);

  // Карточка ответа машины состояний — единственное место, где текст
  // «путь не найден»/«недоступно»/«не удалось» решается по РЕАЛЬНОМУ
  // результату build(), а не пишется заранее в JSX (§4.0: третье
  // состояние — «не смогли построить» не то же самое, что «нашли 0»).
  function renderBuildStatus() {
    if (buildPhase.phase === 'idle') return null;
    if (buildPhase.phase === 'building') {
      return (
        <div className="px-3 py-3 rounded-lg mb-3" style={{ background: 'var(--bg-hover)' }}>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Ищем путь от старта до цели…</p>
        </div>
      );
    }
    const { result } = buildPhase;
    if (result.status === 'found') {
      // Заголовок называет способ явно (владелец 28.08, план рендеринга
      // calculated_car): «Автомобильный путь…», не «Маршрут» и не «Трек
      // рядом с целью» — иначе только что рассчитанный подъезд читается как
      // запись из каталога готовых туристических путей, а это не так.
      const heading = buildTravelMode === 'car'
        ? 'Автомобильный путь от вашего старта'
        : 'Пеший путь от вашего старта';
      return (
        <div className="mb-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
            {heading}
          </p>
          <div className="space-y-2">
            {result.options.map(o => renderPathRow(routeOptionToPreview(o)))}
          </div>
        </div>
      );
    }
    const label =
      result.status === 'not_found' ? 'Путь не найден'
      : result.status === 'unsupported' ? 'Построение пути пока недоступно'
      : 'Не удалось построить путь';
    const detail = result.status === 'failed' ? result.message : result.reason;
    return (
      <div className="px-3 py-3 rounded-lg mb-3" style={{ background: 'var(--bg-hover)' }}>
        <p className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>{label}</p>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{detail}</p>
        {result.status === 'failed' && result.retryable && (
          <button onClick={() => setBuildRetryTick(t => t + 1)}
            className="text-xs font-semibold mt-2" style={{ color: 'var(--ocean)' }}>
            Повторить
          </button>
        )}
      </div>
    );
  }

  // ─── Полевые действия: место · трек · наблюдение (владелец 27.08) ─────────
  // Панель — та же, что на /field-check (FieldActionBar, образец MAPS.ME):
  // одно касание — одно действие. «Наблюдение» переехало сюда с главной:
  // здесь у него есть контекст — координаты и офлайн-статус система знает
  // сама. Запись трека уходит ТЕМ ЖЕ приёмником, что у /field-check.

  const recorder = useTrackRecorder();
  const walkedWay = travelMode === 'foot' ? recorder.way : null;
  // След следует за кнопкой: началась запись — прежний след этого маршрута
  // обнуляется (новая запись — новая линия), идёт запись — крошки пишутся,
  // остановлена — линия остаётся на экране как записанный трек, но не растёт.
  //
  // Продолжение — не новая запись (скрин владельца 12.10: «при повторном
  // открытии не сохраняется трек»). Прерванная запись после перезапуска
  // экрана идёт дальше сама, и стереть её след значило бы потерять линию
  // ровно в ту минуту, когда человек вернулся посмотреть на пройденное.
  useEffect(() => {
    const was = recordingRef.current;
    recordingRef.current = recorder.recording;
    if (recorder.recording && !was && !recorder.continued) {
      crumbsRef.current = [];
      setCrumbs([]);
      const routeId = crumbsRouteRef.current;
      if (routeId) {
        try { localStorage.removeItem(crumbsKey(routeId)); }
        catch (err) { console.error('[trail] не удалось обнулить след', err); }
      }
    }
  }, [recorder.recording, recorder.continued]);
  const [obsOpen, setObsOpen] = useState(false);
  const obsQueueLen = useTrailObservationQueue();
  const [fieldBarError, setFieldBarError] = useState<string | null>(null);

  // Deep-link с главной («Сообщить о наблюдении… →») обязан открывать САМУ
  // форму, а не приземлять на общий полевой экран (владелец 29.08: ссылка
  // ведёт на /planning?mode=trail&obs=1, а без этого флага человек видел
  // «Куда хотите пойти?» вместо формы, которую ему обещали заголовком —
  // тот же класс дефекта, что чинили 27.08 для самой кнопки «Наблюдение»,
  // только теперь про то, что показывается ПЕРВЫМ).
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('obs') === '1') setObsOpen(true);
    } catch { /* ignore */ }
  }, []);
  const [sendingTrack, setSendingTrack] = useState(false);

  /**
   * Отказ СЕРВЕРА, показанный человеку. Не то же самое, что «связи нет».
   *
   * «Отправим при связи» — правда, когда запрос не доехал, и ЛОЖЬ, когда он
   * доехал и сервер ответил «класть некуда» (например, файловое хранилище не
   * настроено — тогда трек не уедет ни завтра, ни через месяц). Обещание,
   * которое не сбудется никогда, — это то же самое молчание, из-за которого
   * трек владельца пропал 29.08, только вежливее (§4.0 CLAUDE.md).
   */
  const [trackRefusal, setTrackRefusal] = useState<string | null>(null);

  // Общий шаг отправки — вызывается и явным «Остановить», и тихим автодожимом
  // (ниже). Возвращает null при успехе, иначе — причину И ЕЁ РОД: `refused`
  // значит, что запрос дошёл до сервера и получил отказ, а не потерялся в
  // дороге. Эти два исхода лечатся по-разному, поэтому и различаются.
  const sendTrackGpx = useCallback(async (
    gpx: string,
  ): Promise<{ reason: string; refused: boolean } | null> => {
    try {
      const b64 = typeof window === 'undefined'
        ? '' : btoa(unescape(encodeURIComponent(gpx)));
      const res = await fetch('/api/field-check/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: b64,
          filename: `${activeRouteTitle || 'na-marshrute'}.gpx`,
        }),
      });
      const data = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (!res.ok || !data?.success) {
        return {
          // Код ответа — в текст: без него «сервер отказал» неотличимо от
          // «сервер промолчал», а разбирать потом придётся вслепую.
          reason: data?.error ?? `Сервер не принял трек (код ${res.status}). Запись цела на телефоне`,
          refused: true,
        };
      }
      return null;
    } catch {
      return {
        reason: 'Связи нет — трек сохранён на телефоне, отправится при связи',
        refused: false,
      };
    }
  }, [activeRouteTitle]);

  const stopAndSendTrack = useCallback(async () => {
    setFieldBarError(null);
    const done = await recorder.stop();
    if (done === null) {
      setFieldBarError(recorder.error ?? 'Записывать было нечего');
      return;
    }
    if (done.summary.quality === 'poor') {
      setFieldBarError(done.summary.reasons[0] ?? 'Запись вышла рваной');
    }
    setSendingTrack(true);
    const fail = await sendTrackGpx(done.gpx);
    setSendingTrack(false);
    if (fail) {
      setFieldBarError(fail.reason);
      setTrackRefusal(fail.refused ? fail.reason : null);
      return;
    }
    await recorder.discard();
    setTrackRefusal(null);
    setFieldBarError(null);
  }, [recorder, sendTrackGpx]);

  /**
   * Автодожим недописанного трека при возврате связи (владелец 30.08: трек
   * записан в поле, «Остановить» нажато без сети, кнопка честно обещала
   * «отправится при связи» — а фактически ждала, что человек сам ЕЩЁ РАЗ
   * зайдёт в запись и остановит её. У наблюдений (useTrailObservationQueue,
   * ObservationSheet.tsx) такой автодожим по событию `online` уже есть —
   * трек был единственным полевым действием без него.
   *
   * Не мешает активной записи (recording=true) — там отправкой распоряжается
   * stopAndSendTrack по явному нажатию. Молчит на повторном отказе: это
   * фоновая попытка, которую никто не нажимал, крутить баннер ошибки не о
   * чем — черновик остаётся на диске и получит ещё одну попытку на
   * следующее online.
   */
  /**
   * ── Правка 30.08 (второй заход): дожим ещё и при ОТКРЫТИИ экрана ────────
   *
   * Событие `online` возникает только на ПЕРЕХОДЕ офлайн→онлайн. Трек,
   * остановленный без сети, ждал именно перехода — а человек возвращался в
   * город и открывал приложение УЖЕ при связи. Перехода не было, событие не
   * приходило, черновик оставался на диске навсегда, и единственным следом
   * была тихая подпись «есть недописанная» на кнопке.
   *
   * Так пропал трек владельца от 5 стройки: в `route_track_imports` ноль
   * строк за всё время. Человек считал, что записал путь, — и путь исчез.
   *
   * Поэтому вторая точка входа — появление черновика на диске (`restored`):
   * хук вычитывает его асинхронно, и к этому моменту уже известно, есть ли
   * что слать.
   *
   * Два замка, потому что они защищают от разного:
   *   inFlight — от одновременной отправки (событие и монтирование совпали);
   *   autoTried — от повторов в цикле: `recorder` пересоздаётся на каждом
   *     рендере, значит эффект по нему готов срабатывать бесконечно.
   * Настоящее возвращение связи замок autoTried снимает: это новый повод.
   *
   * ── Правка 12.10: дожимается только ОСТАНОВЛЕННАЯ запись ────────────────
   *
   * Черновик на диске не знал, нажимал ли человек «Остановить», и дожим при
   * открытии экрана слал прерванную запись как готовый трек, а потом стирал
   * её с телефона. Скрин владельца: «при повторном открытии не сохраняется
   * трек». Теперь `packageDraft` отдаёт только запись с отметкой остановки,
   * а прерванная продолжается сама (useTrackRecorder).
   */
  const trackFlushInFlightRef = useRef(false);
  const trackAutoTriedRef = useRef(false);

  const flushTrackDraft = useCallback(() => {
    if (trackFlushInFlightRef.current || recorder.recording) return;
    // navigator.onLine врёт в плюс (говорит «есть» при мёртвом Wi-Fi), но не
    // врёт в минус: явное false — это точно не время слать.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const pkg = recorder.packageDraft();
    if (!pkg) return;
    trackFlushInFlightRef.current = true;
    void sendTrackGpx(pkg.gpx)
      .then(fail => {
        if (!fail) {
          setTrackRefusal(null);
          setFieldBarError(null);
          void recorder.discard();
          return;
        }
        // Не доехало — не новость: черновик ждёт связи, как и обещано, и
        // баннер на попытку, которую никто не нажимал, крутить не о чем.
        // А вот ОТКАЗ сервера — новость: он не рассосётся сам, и человек
        // должен знать, что ждать связи бессмысленно.
        if (fail.refused) {
          setTrackRefusal(fail.reason);
          setFieldBarError(fail.reason);
        }
      })
      .finally(() => { trackFlushInFlightRef.current = false; });
  }, [recorder, sendTrackGpx]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => {
      // Связь вернулась по-настоящему — это новый повод, прошлый отказ его
      // не отменяет.
      trackAutoTriedRef.current = false;
      flushTrackDraft();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushTrackDraft]);

  useEffect(() => {
    if (!recorder.restored || trackAutoTriedRef.current) return;
    trackAutoTriedRef.current = true;
    flushTrackDraft();
  }, [recorder.restored, flushTrackDraft]);

  /**
   * Отказ приёма — в баннер, целой фразой с причиной.
   *
   * Подпись на кнопке скажет «точки не пишутся», но не скажет ПОЧЕМУ и что
   * делать. Человек в машине должен узнать это в ту минуту, когда ещё может
   * поправить (выйти на открытое место, дождаться спутников), а не назавтра
   * по пустой таблице — как вышло 31.08.
   */
  useEffect(() => {
    if (recorder.rejecting) setFieldBarError(recorder.rejecting);
  }, [recorder.rejecting]);

  // Порядок — по плану владельца: «Добавить место · Записать трек · Наблюдение».
  // Кнопка, которую нажать нельзя, не показывается (правило FieldActionBar).
  const fieldActions = useMemo<FieldAction[]>(() => {
    const list: FieldAction[] = [];
    const canGeo = geolocationOnce() !== null;

    // Сохранить карту — первым и всегда на виду, не спрятанной под
    // разворотом листа: строка «Карта не сохранена — в поле не откроется»
    // (FieldStatusStrip) стоит наверху КАЖДОГО экрана, а нажать на неё было
    // нечего без разворота листа и прокрутки — владелец 07.09, «нет кнопки
    // сохранить маршрут». Готовый пакет (mapPlan) и не сохранённый —
    // ровно то же условие, что и у полной кнопки ниже (§ «Карта офлайн»);
    // как только savedMap появится, действие снимается — вторая копия
    // «Сохранить» в двух местах экрана спорила бы, какая из них главная.
    if (hasRoute && mapPlan && !savedMap) {
      const downloading = tileDl !== null && tileDl.total > 0;
      list.push({
        id: 'save_pack',
        label: 'Сохранить карту',
        short: 'Карта',
        icon: <Download className="w-6 h-6" />,
        busy: downloading,
        hint: downloading
          ? `${tileDl!.done}/${tileDl!.total} ${tileDl!.unit}`
          : (mapPlan.mb > 0 ? `${mapPlan.mb} МБ` : null),
        onPress: () => { const id = crumbsRouteRef.current; if (id) void saveMap(id); },
      });
    }

    if (canGeo) {
      list.push({
        id: 'place',
        // «Добавить место» конфликтовало по смыслу с destination-first
        // экраном (UX-коррекция владельца 27.08): там «место» — цель
        // маршрута, здесь — полевая находка. Разные вещи, разные слова.
        label: 'Сообщить о месте',
        short: 'Место',
        icon: <MapPinPlus className="w-6 h-6" />,
        // ЖЁСТКИЙ переход, не Link и не router.push. Это не небрежность —
        // единственное, что работает без сети, и проверено по public/sw.js:
        // service worker кладёт в прекэш ДОКУМЕНТ '/field-check' (FIELD_URLS,
        // с повторами — «один промах прекэша стоит всего выхода») и отдаёт
        // его офлайн (OFFLINE_CAPABLE_ROUTES). Клиентский переход Next вместо
        // документа просит RSC-полезную нагрузку по другому адресу
        // (/field-check?_rsc=...) — её в кэше нет, и на перевале человек
        // получил бы пустоту вместо формы находки.
        // Связку «жёсткий переход ↔ прекэш» держит tests/unit/field-nav-hard.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        onPress: () => { window.location.assign('/field-check?place=1'); },
      });
      list.push({
        id: 'track',
        label: recorder.recording ? 'Остановить' : 'Записать трек',
        short: recorder.recording ? 'Стоп' : 'Трек',
        // Глиф — из пака владельца (vedara_field_icons_v2, lucide route):
        // цвет не зашивается, красится токенами панели.
        icon: recorder.recording
          ? <Square className="w-6 h-6" fill="currentColor" />
          : <Route className="w-6 h-6" />,
        active: recorder.recording,
        busy: sendingTrack,
        onPress: () => {
          if (recorder.recording) { void stopAndSendTrack(); return; }
          recorder.start(activeRouteTitle || 'На маршруте');
        },
        // Таймер + дистанция (док владельца): идущая запись видна числами.
        hint: recorder.recording
          // Отказ приёма важнее счётчиков: цифры «0 тчк · 0.0 км» формально
          // не врут, но человек за рулём читает не их, а «идёт запись».
          ? (recorder.rejecting
              ? 'точки не пишутся'
              : recorder.silent
              ? 'сигнала нет'
              : [
                  recorder.summary.durationMin != null ? `${recorder.summary.durationMin} мин` : null,
                  `${recorder.summary.points} тчк`,
                  `${recorder.summary.lengthKm.toFixed(1)} км`,
                ].filter(Boolean).join(' · '))
          // Черновик на диске — это НЕ «ничего не происходит». Прежнее «есть
          // недописанная» не говорило главного: запись цела и ждёт отправки,
          // а не потеряна. Человек, у которого трек не дошёл, читал это как
          // «что-то недоделано» и шёл дальше.
          // Отказ сервера вытесняет обещание: «отправим при связи» при
          // мёртвом приёмнике — обещание, которое не сбудется никогда.
          : (recorder.restored
              ? (trackRefusal
                  ?? `запись сохранена${sendingTrack ? ', отправляем' : ', отправим при связи'}`)
              : null),
      });
    }

    list.push({
      id: 'observation',
      label: 'Наблюдение',
      short: 'Наблюдение',
      icon: <Binoculars className="w-6 h-6" />,
      badge: obsQueueLen > 0 ? obsQueueLen : null,
      onPress: () => setObsOpen(true),
    });

    return list;
  }, [recorder, sendingTrack, stopAndSendTrack, activeRouteTitle, obsQueueLen, trackRefusal,
    hasRoute, mapPlan, savedMap, tileDl, saveMap, activeRouteId]);
  /** Те же действия для меню «+»: выбор закрывает меню (шаг 2, 26.09). */
  const collapsedActions = useMemo<FieldAction[]>(
    () => fieldActions.map(a => ({ ...a, onPress: () => { setActionsOpen(false); a.onPress(); } })),
    [fieldActions],
  );

  // Замер низа приборного ряда — потолок нижнего листа (см. instrumentBottom).
  // Ряд меняет высоту вместе с плашкой статуса над ним (предупреждения
  // появляются и уходят) и с поворотом экрана — отсюда ResizeObserver на
  // самом ряду и на его родителе, а не разовый замер.
  useLayoutEffect(() => {
    const el = instrumentRowRef.current;
    if (!el || showMap) { setInstrumentBottom(null); return; }
    const measure = () => {
      const b = el.getBoundingClientRect().bottom;
      setInstrumentBottom(prev => (prev !== null && Math.abs(prev - b) < 1 ? prev : b));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (el.parentElement) ro?.observe(el.parentElement);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [showMap, hasRoute, isLoadingRoute, mapCtl]);

  const lastCourseBearingRef = useRef<number | null>(null);
  useEffect(() => {
    if (!mapCtl?.setBearing) return;
    if (mapOrientation === 'north') {
      lastCourseBearingRef.current = null;
      mapCtl.setBearing(0);
    }
  }, [mapCtl, mapOrientation]);

  useEffect(() => {
    if (!mapCtl?.setBearing || mapOrientation !== 'course' || effCompassState !== 'ok') return;
    const prev = lastCourseBearingRef.current;
    if (prev !== null) {
      const diff = Math.abs((((effHeading - prev) % 360) + 540) % 360 - 180);
      if (diff < 2) return;
    }
    lastCourseBearingRef.current = effHeading;
    mapCtl.setBearing(effHeading);
  }, [mapCtl, mapOrientation, effCompassState, effHeading]);

  const recenterOnMe = useCallback(() => {
    const target = coords ?? (waypoints[0] ? { lat: waypoints[0].lat, lng: waypoints[0].lng } : null);
    if (!target) return;
    if (mapCtl?.centerOn) {
      mapCtl.centerOn(target.lat, target.lng, 12);
    } else {
      setMapCenter([target.lat, target.lng]);
    }
  }, [coords, waypoints, mapCtl]);

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="relative flex-1 min-h-0 overflow-hidden overscroll-none" style={{ color: 'var(--text-primary)', overscrollBehavior: 'none' }}>
      {/* Предупреждение о зоне опасности — под прибором, а не у нижнего края:
          внизу листа SOS и полевые действия, и тревога не должна их закрывать;
          сверху — азимут и главная цифра навигации (#2095). */}
      {geoBreach && (
        <GeofenceAlert breach={geoBreach} cacheAgeHours={geoZonesAge}
          topOffset={(instrumentBottom ?? topInset) + 8} />
      )}
      {/* Карта — постоянный базовый слой экрана (редизайн 29.08, по мокапу
          владельца), а не то, что открывается по кнопке. Центр не следует за
          живыми coords (см. комментарий у mapCenter выше) — идентичность
          center/markers меняется только по явному действию (кнопка «Карта»,
          выбор маршрута), не на каждом GPS-тике.
          Маркеры — по режиму: в фоне (showMap=false) только линия
          (backgroundMapMarkers, правка 29.08 — numbered-пины путевых точек
          иначе торчат в промежутках между карточками), в фокус-режиме
          «Карта» — полный набор точек, как и был. Смена набора при
          переключении showMap — законный, разовый, пользователем
          инициированный ремонт карты, того же рода, что уже есть у смены
          mapCenter по кнопке «Карта». */}
      {/* Подложка: своя карта там, где для района СОБРАН пакет, иначе
          Leaflet — тот же, что на остальных восьми поверхностях (проба
          31.08, добавка 3 владельца: Leaflet в пробе не снимаем). Развилка
          по наличию пакета, а не по флагу «мы переехали»: человек в поле не
          должен потерять карту из-за нашего эксперимента. */}
      <div className="fixed inset-0 z-0">
        {/* Без кода карты экран остаётся: компас, азимут и SOS живут без неё (28.12). */}
        {/* key: отказ одной карты не мешает подняться другой, когда район стал известен. */}
        <MapErrorBoundary key={fieldBaseMap.kind} fallback={<div style={{ height: '100dvh', background: 'var(--bg-primary)' }} />}>
        {fieldBaseMap.kind === 'vedar' ? (
          <VedarMap
            theme={documentTheme}
            sources={{
              terrainUrl: fieldBaseMap.source.terrainUrl,
              contoursUrl: fieldBaseMap.source.contoursUrl,
              // Предел зума и глифы — из контракта пакета, не числом здесь:
              // 02.09 рельеф ушёл на z13 (GLO-30), и своя копия «12» просила
              // бы у архива на уровень меньше, чем в нём есть.
              terrainMaxZoom: fieldBaseMap.source.terrainMaxZoom,
              glyphsUrl: fieldBaseMap.source.glyphsUrl,
              glyphsFont: fieldBaseMap.source.glyphsFont,
              osmUrls: fieldBaseMap.source.osmUrls,
              // Векторный пакет (02.09): когда собран — все линии и площади
              // из него, тайлами по кадру; иначе GeoJSON выше.
              vectorUrl: fieldBaseMap.source.vectorUrl,
              // Места платформы (05.09): свой слой поверх OSM, по реестру
              // PLACES_BUILT; null — слоя нет, и карта его не просит.
              // Слой грузится всегда, а видимость решает тумблер «Места»
              // (placesVisible ниже; по умолчанию выключен — решение 13.09,
              // на экране маршрута реестр района закрывал сам маршрут). До
              // 26.09 тумблер менял здесь адрес, а карта смену адреса не
              // замечает — «кнопка места не работает».
              placesUrl: fieldBaseMap.source.placesUrl,
              // Океан обзора (05.09): у пакета поля его нет (null), он у обзора.
              oceanUrl: fieldBaseMap.source.oceanUrl,
              attribution: '© Copernicus DEM (ESA)',
            }}
            // Старт — там, где человек, а не центр района (26.09: центр
            // Авачинской группы — сам вулкан). Своя карта читает center
            // только при создании, так что живой фикс здесь не пересоздаёт её.
            center={fieldMapStartCenter({
              explicit: mapCenter,
              fix: coords,
              lastFix,
              route: track && track.length > 0 ? { lat: track[0][0], lng: track[0][1] }
                : waypoints[0] ? { lat: waypoints[0].lat, lng: waypoints[0].lng } : null,
            }, fieldBaseMap.region)}
            zoom={12}
            height="100dvh"
            showUserLocation
            lines={vedarLines}
            onDiagnostic={setVedarDiag}
            // Сбой иного рода подложку не меняет: офлайн у Leaflet тайлов нет.
            onUnavailable={(reason) => { if (reason === 'webgl') setNoWebgl(true); }}
            diagnosticOutside
            placesVisible={showAllPlaces}
            packs={regionPacks}
            baseRegion={fieldBaseMap.region}
            // Кнопки масштаба всегда рисует экран: в приборном ряду или, в
            // режиме «Карта», под полосой вкладок. Свои карта ставит у верха
            // экрана, и «+» лежал под этой полосой (замер 24.12).
            showZoomButtons={false}
            // Атрибуция — строкой внизу листа (VEDAR_ATTRIBUTION): угол
            // top-right здесь закрыт вкладками и плашкой статуса, контрол
            // торчал из-под них обрезанной белой полосой (скрин 24.09).
            attributionOutside
            // Тап по карте — булавка и карточка точки; тап по своей точке —
            // карточка «я» (по образцу навигатора, владелец 05.09).
            onMapClick={p => setPointCard({ kind: 'pin', ...p })}
            // Тап по МЕСТУ платформы — та же карточка, но с настоящим именем:
            // без onPlaceClick VedarMap падает на голый onMapClick (см. её
            // обработчик клика), и «Проложить сюда» строило путь под именем
            // «Точка на карте» даже когда тапнули по «Мишенная сопка» —
            // владелец 07.09 увидел это как «название не меняется».
            onPlaceClick={p => setPointCard({ kind: 'pin', lat: p.lat, lng: p.lng, name: p.name })}
            onUserClick={() => { if (coords) setPointCard({ kind: 'me', lat: coords.lat, lng: coords.lng }); }}
            pin={pointCard?.kind === 'pin' ? { lat: pointCard.lat, lng: pointCard.lng } : null}
            points={vedarPoints}
            onControls={setMapCtl}
          />
        ) : fieldBaseMap.kind === 'pending' ? (
          /* Точка ещё не известна — ни одну подложку не поднимаем (см.
             fieldBaseMap): тёмный фон на секунду вместо старой карты,
             которую тут же сменит своя. */
          <div style={{ height: '100dvh', background: 'var(--bg-primary)' }} />
        ) : (
          <LeafletMap
            markers={showMap ? mapMarkers : backgroundMapMarkers}
            center={mapCenter}
            zoom={12}
            height="100dvh"
            showUserLocation
            autoPanDoneRef={autoPanDoneRef}
            // Нижний лист приборов (ниже, fixed inset-x-0 bottom-0, минимум
            // 32vh) держит bottomright навсегда закрытым — тот же разрыв
            // «атрибуция есть в контроле, но её никто не видел», что нашёлся
            // у VedarMap 04.09. Zoom-контрол Leaflet уже стоит в topright —
            // topleft здесь его собственными оверлеями не занят.
            attributionPosition="topleft"
            // Вне режима «Карта» масштаб — в приборном ряду слева, а
            // атрибуция — строкой внизу листа (макет владельца 24.09):
            // встроенные контролы в верхних углах ложились на плашку
            // маршрута и компас. В «Карте» приборов нет — контролы свои.
            attribution={showMap}
            onZoomHandle={showMap ? undefined : setLeafletZoomCtl}
            // Сверху лежит липкая полоса вкладок. Без этого отступа контролы
            // карты честно существовали и были недостижимы: замер 08.09 —
            // «+» целиком под полосой, «−» наполовину, атрибуция
            // OpenStreetMap (перенесённая сюда 04.09 из мёртвого низа) в
            // (0,0,263×17), то есть тоже под ней. Высота полосы меряется, а
            // не вписывается числом: она зависит от шрифта и отступов, и
            // застывшая копия разошлась бы с ней при первой же правке.
            topInset={topInset}
            onTilesMissing={setTilesMissing}
          />
        )}
        </MapErrorBoundary>
      </div>

      {/* Весь приборный столбец — поверх карты. В режиме «Карта» (showMap)
          прячется целиком: карта та же самая (не второй экземпляр), просто
          ничто не закрывает её и не ловит тапы поверх нужного места. */}
      <div className={`relative z-10 flex flex-col ${showMap ? 'hidden' : ''}`}>
      {/* Единый слот статуса под шапкой (редизайн 29.08, Шаг 2) — приборная
          строка и строка состояния сидят в одной стеклянной плашке
          (контекстный слой §2 CLAUDE.md), а не двумя разными цветными полосами
          на всю ширину. Стекло плотное (01.01.2027): на тонком над светлой
          картой «GPS не получен» был 1,5:1, белый текст — 3,3:1. Это НЕ RecoveryCard: та карточка —
          предупреждение/действие, ей по контракту положена непрозрачность
          («критичные приборы и действия... offline/предупреждения...
          всегда непрозрачные») и своё место НИЖЕ компаса и дистанции
          (recovery.ts, правило 3) — не трогаем её позицию и фон. */}
      {(hasRoute || coords !== null || (status && status.tone !== 'warn')) && (
        <div className="fx-glass-dense mx-3 mt-3 rounded-2xl overflow-hidden">
          {(hasRoute || coords !== null) && (
            <FieldStatusStrip
              // Коротко: полная фраза о потере сигнала — строкой ниже, в
              // предупреждении. До 31.12 она стояла в обеих, и здесь — зелёным.
              fixLabel={fix.state === 'live' && fix.accuracyM != null ? `GPS ±${Math.round(fix.accuracyM)} м`
                : fix.state === 'stale' ? `GPS ${formatAge(fix.ageSeconds)} назад`
                : fix.state === 'dead' ? 'GPS потерян' : fixLabel(fix)}
              fixLive={fix.state === 'live'}
              // Пока на карте лежит расчётный автопуть до отдельно выбранной
              // точки (calculatedPreview — «Проложить сюда»/«Сменить
              // маршрут»), шапка обязана называть ЕГО, а не старый каталожный
              // маршрут: activeRouteTitle остаётся титулом ЛИНИИ track/
              // waypoints (её так подписывает computeRouteLineMarker) и
              // трогать его здесь нельзя — иначе полотно каталожного
              // маршрута осталось бы на карте под чужим именем. Владелец
              // 07.09: «наверху конечная точка не меняется» — ровно этот
              // случай, calculatedPreview закрывается («К вариантам») —
              // заголовок сам возвращается к activeRouteTitle.
              routeTitle={calculatedPreview ? calculatedPreview.title : activeRouteTitle}
              // Счёт «N из M» — про КАТАЛОЖНЫЙ маршрут (waypoints/
              // currentWpIdx); пока на карте отдельно построенный автопуть,
              // он называет чужую цель рядом с чужим именем — тот же
              // разрыв, что чинился для routeTitle, тут же (владелец 07.09,
              // «верх не меняется»).
              checkpoint={!calculatedPreview && waypoints.length > 1
                ? { current: Math.min(currentWpIdx + 1, waypoints.length), total: waypoints.length }
                : null}
              // «Не сохранена» — предупреждение, и живёт оно не здесь, а в
              // непрозрачной плашке ниже вместе с кнопкой «Сохранить» (макет
              // 24.09; §2: предупреждения не на стекле). Здесь — только
              // спокойное «сохранена».
              dataLine={savedMap
                ? `Карта сохранена${packStates?.find(s => s.kind === 'safety_snapshot')?.note
                    ? ` · ${packStates.find(s => s.kind === 'safety_snapshot')!.note.toLowerCase()}`
                    : ''}${wakeLockActive ? ' · экран активен' : ''}`
                : (hasRoute && wakeLockActive ? 'Экран не погаснет во время ведения' : null)}
              dataOk={Boolean(savedMap)}
              expanded={statusOpen}
              onToggle={() => setStatusOpen(o => !o)}
              onTitle={openRouteModal}
            />
          )}

          {/* Почему подложка такая, какая есть.
              01.09: своя карта не включалась, и три часа ушло на переписку с
              владельцем — «Паратунка? старый бандл? кэш? сборка?». Всё это
              время код ЗНАЛ ответ: chooseFieldBaseMap возвращает `reason`
              строкой, и она молча выбрасывалась. Прибор, знающий причину и
              не называющий её, заставляет гадать — тот же §4.0, только не о
              данных, а о самом себе.
              Показывается лишь когда хранилище настроено: пока своей карты
              нет ни у кого, эта строка была бы шумом на каждом экране. */}
          {statusOpen && mapPackBaseUrl && fieldBaseMap.kind === 'leaflet' && (
            <p className="px-3 pb-1 text-[11px] leading-snug"
              style={{ color: 'var(--glass-fg-muted, var(--text-muted))' }}>
              Подложка OSM: {fieldBaseMap.reason}
            </p>
          )}

          {/* Тот же приём для своей карты: сообщение приходит из VedarMap
              через onDiagnostic и рисуется ЗДЕСЬ, в приборной колонке
              (z-10) — на самой карте (z-0) его накрывала бы эта же
              карточка. См. комментарий у vedarDiag выше. Без связи
              неполученный слой — не сбой: слова у mapDiagnosticWords. */}
          {fieldBaseMap.kind === 'vedar' && vedarDiag && (
            <div className="px-3 pb-1 text-xs leading-snug"
              style={{ color: mapDiagnosticWords(vedarDiag, isOffline) !== vedarDiag ? 'var(--glass-fg-muted, var(--text-secondary))' : 'var(--warning)' }}>
              {/* Формулировку приносит VedarMap: она знает, поднялась ли карта. */}
              <MapStatusNote diag={vedarDiag} isOffline={isOffline} />
            </div>
          )}

          {/* Чего в пакете НЕТ — словами из паспорта пакета, не тишиной.
              Цвет приглушённый, не тревожный: это факт о данных, не сбой. */}
          {statusOpen && fieldBaseMap.kind === 'vedar' && coverageNote && (
            <p className="px-3 pb-1 text-[11px] leading-snug"
              style={{ color: 'var(--glass-fg-muted, var(--text-muted))' }}>
              {coverageNote}
            </p>
          )}

          {/* Одна строка состояния вместо стека отчётов о датчиках. Тишина —
              это тоже сообщение: всё в порядке, идите.
              Подавляется, только когда RecoveryCard РЕАЛЬНО отрендерится и
              скажет о том же факте подробнее и с действием (нужен hasRoute —
              карточка рисуется только при активном маршруте, иначе некому
              подхватить сообщение и оно просто исчезло бы). stale_fix ⊇
              «сигнал потерян»/«ищем спутники» из status — иначе тот же факт
              звучит дважды подряд на одном экране (friction #1 аудита
              29.08). Остальные ветки status (разрешение геолокации,
              офлайн-ступень, компас) recovery
              не знает вовсе — их подавлять нечем и незачем. */}
          {status && status.tone !== 'warn' && !(hasRoute && recovery.kind === 'stale_fix') && (
            <div
              className="flex items-center gap-2 px-4 py-2 text-xs"
              // Здесь только спокойные (info) строки: предупреждения ушли в
              // непрозрачную плашку ниже (макет 24.09).
              style={{ color: 'var(--glass-fg-muted, var(--text-secondary))' }}
            >
              {isOffline ? <WifiOff className="w-3.5 h-3.5 shrink-0" /> : <MapPin className="w-3.5 h-3.5 shrink-0" />}
              <span className="flex-1">{status.text}</span>
              {/* Кнопки «Включить» здесь больше нет: лекарство живёт на самом
                  приборе (две кнопки одного действия расходятся поведением —
                  урок SOS #887). Строка только называет состояние. */}
            </div>
          )}
        </div>
      )}

      {/* Предупреждения — отдельной НЕПРОЗРАЧНОЙ плашкой под стеклом (макет
          владельца 24.09). §2: «стекло для контекста, непрозрачность для
          действия» — предупреждение не блюрится. По одной строке на
          предупреждение: на скрине владельца два предупреждения занимали
          треть шапки (одно — в три строки). У «карта не сохранена» здесь же
          кнопка: говорить о беде и не давать лекарства рядом — полдела. */}
      {(() => {
        const unsaved = hasRoute && !savedMap;
        // Карта сохранялась, но в телефоне её нет целиком (проба Cache
        // Storage). До 26.09 это стояло тремя строками в свёрнутом листе под
        // цифрой (скрин владельца, шаг 2 «как у навигаторов»); здесь — одной
        // строкой с лекарством рядом, как у «не сохранена».
        const mapGap = hasRoute && !!savedMap && !tileDl
          && (mapCoverage?.state === 'none' || mapCoverage?.state === 'partial');
        const warn = status && status.tone === 'warn' && !(hasRoute && recovery.kind === 'stale_fix') ? status : null;
        // Развёрнутый лист показывает оценку дня целиком — второй раз не пишем.
        // Построен путь к другой точке — запрет маршрута к ней не относится.
        const today = !sheetOpen && !calculatedPreview && todayNeedsWords(activeToday) ? activeToday : undefined;
        // Сход виден и при развёрнутом листе: его карточка там ниже приборов.
        const noTiles = fieldBaseMap.kind === 'leaflet' && tilesMissing;
        if (!unsaved && !mapGap && !warn && !today && departedM === null && !noTiles) return null;
        const downloading = tileDl !== null && tileDl.total > 0;
        return (
          // Стекло (решение владельца 26.09: «сделай всё-таки стекло
          // прозрачное, я решил изменить правила»). data-theme="dark" —
          // текст и кнопка берут цвета тёмной темы: стекло тёмное в обеих.
          // Кромка цветом предупреждения — предупреждение узнаётся по ней.
          <div data-theme="dark" className="fx-glass-dense mx-3 mt-1 rounded-xl px-3 py-1.5 flex flex-col gap-1 text-[12px] leading-tight"
            style={{
              border: '1px solid color-mix(in srgb, var(--warning) 55%, transparent)',
              color: 'var(--warning)',
            }}>
            {departedM !== null && (
              <OffRouteStrip offM={departedM} onShow={showReturn} onMute={() => setMutedRecovery('off_track')} />
            )}
            {today && <RouteTodayStrip today={today} onOpen={() => setSheetOpen(true)} />}
            {noTiles && <p role="status">{TILES_MISSING_RU}.</p>}
            {unsaved && (
              <div className={`flex items-center gap-2 ${mapPlan ? 'min-h-[44px]' : 'min-h-[24px]'}`}>
                <Download className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate" title="Карта не сохранена — без связи не откроется">Карта не сохранена</span>
                {mapPlan && (
                  <button type="button" disabled={downloading}
                    onClick={() => { const id = activeRouteId(); if (id) void saveMap(id); else setSaveMapError('Маршрут не выбран — выберите маршрут и повторите'); }}
                    className="shrink-0 rounded-lg px-3 min-h-[44px] text-xs font-semibold inline-flex items-center"
                    style={{ background: 'var(--warning)', color: 'var(--bg-primary)', opacity: downloading ? 0.7 : 1 }}>
                    {downloading ? `${tileDl!.done}/${tileDl!.total} ${tileDl!.unit}` : 'Сохранить'}
                  </button>
                )}
              </div>
            )}
            {mapGap && (
              <div className="flex items-center gap-2 min-h-[28px]">
                <Download className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate">
                  {mapCoverage?.state === 'none' ? 'Сохранённой карты в телефоне нет' : 'Карта в телефоне не целиком'}
                </span>
                {mapPlan && (
                  <button type="button"
                    onClick={() => { const id = activeRouteId(); if (id) void saveMap(id); else setSaveMapError('Маршрут не выбран — выберите маршрут и повторите'); }}
                    className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                    style={{ background: 'var(--warning)', color: 'var(--bg-primary)' }}>
                    Докачать
                  </button>
                )}
              </div>
            )}
            {warn && (
              <div className="flex items-center gap-2 min-h-[20px]" title={warn.detail ?? warn.text}>
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate">{warn.text}</span>
              </div>
            )}
            {saveMapError && (
              <div className="flex items-center gap-2 min-h-[24px]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0">{saveMapError}</span>
              </div>
            )}
          </div>
        );
      })()}

      {/* Компас — над картой, справа, НЕ fixed (правка 29.08 №2, по живому
          скрину владельца: fixed top-28 угадывал отступ пиксельно и наехал
          на геройскую цифру, как только плашка статуса оказалась выше
          предположенного — тот же класс ошибки, что с text-shadow в Шаге 1,
          только в вёрстке, а не в контрасте). Обычный поток вместо
          fixed-угадайки — высота соседей сама раздвигает компас, коллизия
          физически невозможна независимо от длины текста наверху или
          цифры (7921 км/±64642 м с реального скрина — ровно тот случай
          переполнения, которого угадывание не предвидело).
          Сам компас остаётся полностью непрозрачным (FieldCompass не
          тронут) — «критичные приборы... всегда непрозрачные» (§2
          CLAUDE.md), это не глянцевая плашка. */}
      {/* Приборный ряд: слева масштаб своей карты, справа компас. Оба в
          обычном потоке под плашкой статуса — ничто их не накрывает и
          ничего не угадывается пикселями (02.09: кнопки внутри карты на
          середине высоты ушли под нижний лист). */}
      {!showMap && (hasRoute || isLoadingRoute || mapCtl || leafletZoomCtl) && (
        <div ref={instrumentRowRef} className={`relative flex justify-between items-start px-3 pt-2 ${pickerUp ? 'invisible' : ''} ${sheetOpen ? 'z-0' : 'z-20'}`}>
          {/* Развёрнутый лист поднимается до середины экрана: столбец из трёх
              кнопок заходил на него, и «Места» ловила касания поверх «Карты»
              (скрин владельца 24.12). Тогда кнопки стоят в два столбца. */}
          <div className={sheetOpen ? 'flex items-start gap-2' : 'flex flex-col gap-2'}>
            <VedarZoomButtons handle={mapCtl ?? leafletZoomCtl} keepVisible />
            <div className="flex flex-col gap-2">
            {(coords || waypoints[0]) && (
              <button
                type="button"
                onClick={recenterOnMe}
                aria-label={coords ? 'Моё местоположение' : 'К началу маршрута'}
                title={coords ? 'Моё местоположение' : 'К началу маршрута'}
                className="flex items-center justify-center rounded-xl transition-colors"
                style={{
                  width: 44,
                  height: 44,
                  background: 'var(--bg-card)',
                  color: coords ? 'var(--accent)' : 'var(--text-secondary)',
                  border: '1px solid var(--border)',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
                }}
              >
                <LocateFixed className="w-5 h-5" />
              </button>
            )}
            {/* Тумблер слоя мест — рядом с масштабом, в том же столбце
                управления картой. Второй его экземпляр стоит в режиме
                «Карта» (ниже): одновременно смонтирован ровно один — этот
                ряд рисуется только при !showMap, тот только при showMap, —
                и состояние у них общее (showAllPlaces), так что разойтись
                поведением им нечем. */}
            {canTogglePlaces && <PlacesLayerButton on={showAllPlaces} onToggle={toggleAllPlaces} compact />}
            </div>
          </div>
          {(hasRoute || isLoadingRoute) && (
          <div className="flex flex-col items-center gap-2 ml-auto">
            {/* size=300 — дефолт компонента, рассчитанный на центр колонки
                (прежнее место). Плавающий инструмент — бейдж, не герой
                экрана. 146 на живом скрине владельца 02.09 занимали 40%
                ширины и закрывали карту — «не юзабельно». 104 — как у
                мокапа: азимут и стрелка читаются, карта под ним видна. */}
            <FieldCompass heading={effHeading} state={effCompassState}
              targetBearing={calculatedPreview ? calcBearing : targetBearing} headingSource={headingSource} size={100} badgeBeside={sheetOpen}
              mapOrientation={mapOrientation} onToggleOrientation={toggleMapOrientation} />
            {/* Лекарство — на самом приборе: кнопка в строке статуса от
                мёртвого компаса жила в другом углу экрана, и их не связывали. */}
            {compassState === 'blocked' && (
              <button onClick={enableCompass}
                className="text-xs font-semibold px-3 py-2 rounded-lg whitespace-nowrap"
                style={{ background: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid var(--border-strong)' }}>
                Включить компас
              </button>
            )}
          </div>
          )}
        </div>
      )}

      {/* Main content — единый bottom sheet, а не обычный поток документа
          (правка 30.08, по живому скрину владельца: «информационная панель
          прячет карту с треком»). Геройская карточка и всё, что рендерится
          под ней — панель действий, восстановление, прогресс, коридор,
          высота, продольный график, офлайн-статус, доверие, «Проложить
          дорогу», сетка действий — раньше просто росли вниз от компаса
          обычным потоком и на насыщенном маршруте перекрывали собой почти
          весь экран, включая ту самую полосу карты, где видны трек и
          человек. Ровно то, ради чего затевался Шаг 1 (карта — постоянный
          фон), схлопывалось контентом поверх неё.
          fixed+max-h+overflow-y-auto держат верхнюю часть карты (и компас
          со статусом, которые остаются в обычном потоке ВЫШЕ и ничего не
          знают об этой обёртке) видимой ВСЕГДА, сколько бы блоков ни
          решило отрендериться внизу — они прокручиваются сами, в своей
          собственной области. */}
      {/* Правка 30.08 №3: 60vh, потом 45vh — на живом устройстве владельца
          всё ещё «окно очень много места занимает». 32vh — тот же принцип
          (лист не растёт выше своего потолка, что бы ни решило
          отрендериться внутри), цифра ощутимо меньше: карта теперь видна
          на большей части экрана, а не только в узкой полосе сверху. */}
      {/* 02.09: потолок зависит от состояния. Свёрнутый лист — одна строка
          и панель действий, ему хватает 32vh с запасом; развёрнутый человек
          открыл сам и читает — 60vh, прокрутка внутри. */}
      {/* Форма листа (владелец 02.09 08:18, «поправь форму»). Лист — одна
          непрозрачная поверхность с тремя частями: ручка сверху, тело с
          прокруткой, панель действий прибита к низу и видна ВСЕГДА. До
          этого поверхности у листа не было: ручка цвета --border терялась
          на тёмной карте (свернуть было нечем), панель действий уезжала в
          прокрутку и подписи резались краем экрана, а карточки внутри
          несли каждая свою рамку. Непрозрачность законна: здесь главная
          цифра навигации и действия поля (§2: «критичные приборы и
          действия — всегда непрозрачные»). */}
      {/* Лист — стекло (решение владельца 26.09, «как у основных
          навигаторов»: карта просвечивает под приборами). data-theme="dark"
          — всё внутри берёт цвета тёмной темы, стекло тёмное в обеих темах.
          SOS внутри остаётся непрозрачным: у EmergencyAction своя сплошная
          заливка --danger. */}
      <div data-theme="dark" className={`fx-glass-dense fixed inset-x-0 bottom-0 z-10 flex flex-col rounded-t-2xl ${sheetOpen ? 'max-h-[60vh]' : 'max-h-[32vh]'}`}
        style={{
          // Потолок по низу приборного ряда (см. instrumentBottom): класс
          // выше задаёт прежний предел, а замер не пускает лист выше ряда.
          // Пол в 200 px — героическая цифра и панель действий должны
          // оставаться видны даже на совсем низком экране.
          ...(choosing
            ? (pickerTall
              // Высота, а не потолок: ответы поиска приходят и уходят, и поле
              // под пальцем не должно ездить вслед за их числом.
              ? { height: `calc(100dvh - ${topInset + 8}px)`, maxHeight: 'none' }
              : { maxHeight: '52vh' })
            : instrumentBottom !== null && !showMap
            ? {
              maxHeight: `min(${sheetOpen ? 60 : 32}vh, max(200px, calc(100dvh - ${Math.round(instrumentBottom) + 8}px)))`,
              // Развёрнутый лист не ниже своего содержимого до главной цифры
              // и панели действий: на невысоком экране (телефон с панелью
              // браузера) при высокой плашке диагностики потолок падал до
              // 200 px, и от цифры оставались только верхушки над кнопками
              // (скрин владельца 20.12). Лучше перекрыть низ приборов, чем
              // обрезать цифру.
              ...(sheetOpen && hasRoute ? { minHeight: `min(${SHEET_OPEN_MIN_PX}px, 92dvh)` } : {}),
            }
            : {}),
          borderTop: '1px solid var(--border)',
          boxShadow: '0 -8px 24px rgba(0,0,0,0.35)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}>
      {/* Ручка — кнопка 44px в обоих режимах (активное ведение и выбор цели). */}
      <button type="button" onClick={onSheetHandleClick}
        onPointerDown={onSheetPointerDown} onPointerUp={onSheetPointerUp}
        onPointerCancel={() => { sheetDragRef.current = null; }}
        aria-label={sheetOpen ? 'Свернуть приборы' : 'Развернуть приборы'} aria-expanded={sheetOpen}
        style={{ touchAction: 'none' }}
        className="shrink-0 w-full flex flex-col items-center justify-center pt-2 pb-1 min-h-[44px]">
        <span className="w-10 h-1 rounded-full" style={{ background: 'var(--text-muted)' }} />
        {sheetOpen
          ? <ChevronDown className="w-5 h-5 mt-0.5" style={{ color: 'var(--text-secondary)' }} />
          : <ChevronUp className="w-5 h-5 mt-0.5" style={{ color: 'var(--text-secondary)' }} />}
      </button>
      {/* Смена цели — на виду в свёрнутом листе (#4927): владелец 31.12 не нашёл
          её ни в развёрнутом листе, ни в тапе по карте. Место — справа от ручки:
          в строке с цифрой кнопка на экране 360 px сжимала время в три строки. */}
      {!sheetOpen && (hasRoute || isLoadingRoute) && (
        <button type="button" onClick={openRouteModal}
          className="absolute right-3 top-1 min-h-[44px] px-2 inline-flex items-center gap-1 text-sm font-semibold"
          style={{ color: 'var(--ocean)' }}>
          Сменить цель <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
        </button>
      )}
      {/* Тело листа — единственная прокручиваемая часть. */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
        onTouchStart={onSheetBodyTouchStart} onTouchEnd={onSheetBodyTouchEnd}
        // Низ прокрутки гаснет, а не режет строку пополам (скрин 20.12:
        // жёлтая оговорка обрезалась прямо над кнопками).
        style={sheetOpen ? { maskImage: 'linear-gradient(to bottom, #000 calc(100% - 14px), transparent)', WebkitMaskImage: 'linear-gradient(to bottom, #000 calc(100% - 14px), transparent)' } : undefined}>
      <div className="px-4 pb-4 flex flex-col items-center gap-6 max-w-sm mx-auto w-full">

      {/* Ряд действий — .fx-glass-dense поверх карты (редизайн 29.08),
          кроме SOS: критичное действие остаётся непрозрачным по контракту §2
          CLAUDE.md («стекло — для контекста, непрозрачность — для действия»)
          и по своей же охране внутри EmergencyAction («критичное действие
          стеклом не делаем»). Три остальные — контекстные переходы, им
          стекло положено; fx-glass-dense уже несёт фолбэк на
          prefers-reduced-transparency и @supports (globals.css).
          Первым в листе, одним рядом (24.12): сетка стояла в конце
          листа, и до «Карты», «Условий» и SOS надо было пролистать около
          тысячи точек. Цвет у подписей один: цветной здесь только SOS.
          Только в развёрнутом листе (макет 24.09): в свёрнутом плитки
          обрезались краем листа наполовину. */}
      {/* При выборе цели ряд стоит после поиска: первым нужно поле. */}
      <div className={choosing && sheetOpen ? 'order-last w-full' : 'contents'}>
      {sheetOpen && (
      <div className="grid grid-cols-4 gap-2 w-full">
        <button onClick={() => {
            setMapCenter(coords ? [coords.lat, coords.lng] : (waypoints[0] ? [waypoints[0].lat, waypoints[0].lng] : undefined));
            setShowMap(true);
          }}
          className="fx-glass-dense flex flex-col items-center justify-center gap-1 rounded-xl font-semibold text-xs"
          style={{ color: 'var(--text-primary)', minHeight: 60 }}>
          <MapIcon className="w-5 h-5" /> КАРТА
        </button>
        {/* Условия — внутренний снимок из пакета, не внешняя ссылка:
            OpenWeatherMap в поле без сети — мёртвая кнопка, а решение
            «идти или нет» принимается по нашему safety-слою (план FCN:
            в active mode нет внешних переходов). */}
        <button onClick={openConditions}
          className="fx-glass-dense flex flex-col items-center justify-center gap-1 rounded-xl font-semibold text-xs"
          style={{ color: 'var(--text-primary)', minHeight: 60 }}>
          <CloudSun className="w-5 h-5" /> УСЛОВИЯ
        </button>
        {/* «Группа» вместо AI-чата: в активном режиме нет длинного разговора,
            есть план и контакт вне маршрута (макеты FCN, решение владельца).
            Кузьмич остаётся в шапке и на других экранах. */}
        <button onClick={() => setShowGroup(true)}
          className="fx-glass-dense flex flex-col items-center justify-center gap-1 rounded-xl font-semibold text-xs"
          style={{ color: 'var(--text-primary)', minHeight: 60 }}>
          <Users className="w-5 h-5" /> ГРУППА
        </button>
        {/* SOS — общий компонент, не своя кнопка: здесь жил сырой tel:112
            без офлайн-ветки. Копии SOS уже расходились поведением (#887),
            и полевой экран — последнее место, где это допустимо. */}
        <EmergencyAction variant="field" />
      </div>
      )}
      </div>

      {hasRoute && sheetOpen && !calculatedPreview && activeTodayId && (
        <div className="w-full"><RouteTodayNotice routeId={activeTodayId} today={activeToday} /></div>
      )}

        {/* Отказ загрузки выбранного маршрута — словами и с повтором, а не
            тишиной поверх старой цели (владелец 08.09: «Сменить маршрут» →
            «Начать» выглядело так, будто ничего не произошло). Наверху тела
            листа — видна в любом его состоянии, свёрнутом и развёрнутом. */}
        {routeLoadError && (
          <div className="w-full px-3 py-2.5 rounded-lg flex items-center justify-between gap-3"
            style={{ background: 'color-mix(in srgb, var(--warning) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--warning) 30%, transparent)' }}>
            <p className="text-xs flex-1" style={{ color: 'var(--warning)' }}>{routeLoadError}</p>
            <button type="button"
              onClick={() => { const id = lastRouteIdRef.current; if (id) fetchRouteWaypoints(id); }}
              className="text-xs font-semibold shrink-0" style={{ color: 'var(--ocean)' }}>
              Повторить
            </button>
          </div>
        )}

        {!hasRoute && !isLoadingRoute ? (
          /* Destination-first (UX-коррекция владельца 27.08): цель, не
             готовый трек, — первый объект выбора. Прежде здесь стояла
             приборная заглушка с кнопкой, открывающей тот же поиск местом
             ВНУТРИ модалки; теперь это один и тот же инструмент
             (renderDestinationPicker), показанный сразу как основной экран,
             без клика и без чёрной подложки поверх карты. */
          <div className="w-full flex flex-col gap-3 pb-6">
            {!preview && !selectedDestination && (
              <h2 className="text-lg font-semibold leading-tight text-[var(--text-primary)]">
                Куда хотите пойти?
              </h2>
            )}

            <div className="w-full">
              {renderDestinationPicker()}
            </div>

            {!preview && !selectedDestination && !hasQuery && (
              <p className="text-xs text-[var(--text-muted)]">
                Карты можно скачать заранее — в поле они работают без сети.
              </p>
            )}

            {/* Наблюдение/место/трек не требуют выбранной цели — эти
                действия route-независимы (координаты берёт GPS телефона).
                Раньше панель жила только в ветке «маршрут выбран», и ссылка
                с главной «Сообщить о наблюдении с экрана маршрута» приводила
                на пустой экран выбора маршрута вместо формы (владелец 27.08:
                «стала открывать маршрут вместо своей формы»). */}
            {/* Трек пишут и без цели: время разворота нужно и тогда. */}
            <TurnBackLine way={walkedWay} now={nowTick} />
            <div className="w-full pt-2 border-t border-[var(--border)]">
              <p className="text-xs text-[var(--text-muted)] mb-2 pt-3">Цель не нужна, чтобы сообщить о находке:</p>
              <FieldActionBar actions={fieldActions} error={fieldBarError ?? saveMapError} />
            </div>
          </div>
        ) : !sheetOpen ? (
          /* Свёрнутый лист (02.09): цифра в одну строку, чипы времени и
             набора — и ничего больше; панель действий прибита к низу
             листа (см. конец листа). Поверхность листа непрозрачная (§2:
             главная цифра навигации), своей рамки у строки нет — рамка в
             рамке была бы вложенной карточкой. Всё остальное — по ручке. */
          <div className="w-full flex flex-col gap-3">
            <div className="w-full px-1 py-1 flex items-center gap-3">
              <div className="flex-1 min-w-0 flex flex-col gap-1">
                {calculatedPreview ? (
                  // Расчётный автопуть — своя, независимая пара «расстояние/
                  // время» (см. calcDistLabel/calcEtaLabel выше), и проверяется
                  // ПЕРВОЙ: пока он на карте, это и есть текущая цель человека,
                  // даже если каталожного маршрута нет вовсе или его данные не
                  // сходятся — те состояния к автопути отношения не имеют.
                  <FieldDistance compact
                    distanceLabel={calcDistLabel}
                    live={figuresLive}
                    caption={calcCaption}
                    pointName={null}
                    etaLabel={calcEtaLabel}
                    ascentLabel={null}
                    totalLabel={null}
                  />
                ) : isLoadingRoute ? (
                  <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Загружаем маршрут…</p>
                ) : waypoints.length === 0 ? (
                  <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                    {activeRouteTitle ? `${activeRouteTitle} · GPS-трек недоступен` : 'нет активного маршрута'}
                  </p>
                ) : approach?.dataConflict ? (
                  <p className="text-sm font-semibold" style={{ color: 'var(--warning)' }}>Данные маршрута не сходятся</p>
                ) : distLabel === null ? (
                  <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Ждём сигнал GPS — расстояние появится само.</p>
                ) : (
                  <FieldDistance compact
                    distanceLabel={distLabel}
                    live={figuresLive}
                    caption={distCaption}
                    pointName={null}
                    etaLabel={etaShown}
                    ascentLabel={ahead?.ascentM ? `+${Math.round(ahead.ascentM)} м` : null}
                    totalLabel={waypoints.length > 1 && progress.totalKm > 0 ? `всего ${fmtKm(progress.totalKm)}` : null}
                  />
                )}
                {/* Свёрнутый лист — то, что владелец видел на скрине 13.09:
                    именно здесь «138 км» стояло рядом с «всего 64.3 км». Без
                    этой строки противоречие осталось бы в самом заметном
                    месте экрана и объяснялось бы только в развёрнутом. */}
                {/* Одна строка (макет 24.09): на скрине владельца она
                    обрезалась краем листа на полуслове («…17.6 км по»).
                    Полный текст — в развёрнутом листе и во всплывающей
                    подсказке. */}
                {!calculatedPreview && offRouteNote && distLabel !== null && (
                  <p className="text-xs leading-tight line-clamp-2" title={offRouteNote}
                    style={{ color: 'var(--warning)' }}>
                    {offRouteShort ?? offRouteNote}
                  </p>
                )}
                {!calculatedPreview && distLabel !== null && daylight?.late && (
                  <p className="text-xs leading-tight tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {daylight.text}. {daylight.late}
                  </p>
                )}
                {!calculatedPreview && <TurnBackLine way={walkedWay} now={nowTick} onlyPast className="leading-tight" />}
              </div>
              {/* Квадратной кнопки «развернуть» здесь больше нет (макет
                  24.09): у листа уже есть ручка, и две кнопки одного
                  действия справа и сверху читались как две разные. */}
              {/* «+» — действия поля одной кнопкой (владелец 26.09, шаг 2).
                  56 px под палец в перчатке. Идущая запись видна на самой
                  кнопке — цветом и счётчиком, а не пропадает в меню. */}
              {collapsedActions.length > 0 && (() => {
                const running = collapsedActions.find(a => a.active);
                return (
                  <button type="button" onClick={() => setActionsOpen(o => !o)}
                    aria-expanded={actionsOpen}
                    aria-label={running ? `Действия поля: идёт «${running.label}»` : 'Действия поля: место, трек, наблюдение'}
                    className="shrink-0 flex flex-col items-center justify-center rounded-full transition-all duration-200"
                    style={{
                      width: 56, height: 56,
                      background: running ? 'var(--accent)' : 'var(--bg-card)',
                      border: running ? 'none' : '1px solid var(--border)',
                      color: running ? '#FFFFFF' : 'var(--text-primary)',
                    }}>
                    {actionsOpen ? <X className="w-6 h-6" /> : <Plus className="w-6 h-6" />}
                    {running?.hint && !actionsOpen && (
                      <span className="text-[9px] leading-none tabular-nums mt-0.5">{running.hint}</span>
                    )}
                  </button>
                );
              })()}
            </div>
            {/* Отказ действия не прячется вместе с панелью: «трек не ушёл»
                обязан быть виден и в свёрнутом листе (§4.0). */}
            {(fieldBarError ?? saveMapError) && !actionsOpen && (
              <p className="text-xs leading-snug px-1" style={{ color: 'var(--warning)' }}>
                {fieldBarError ?? saveMapError}
              </p>
            )}
          </div>
        ) : (
        <>

        {/* Компас переехал в плавающий инструмент над картой (редизайн
            29.08, Шаг 3) — см. рендер сразу после плашки статуса выше.
            CSS order-хак («при мёртвом фиксе компас поднимается наверх»,
            решение владельца 21.08) снят: он был нужен, только пока компас
            и геройская цифра делили одно место в столбце. Теперь у компаса
            своё постоянное место, всегда на виду — деградация ступени III
            больше не требует его СМЕЩЕНИЯ, только собственная честность
            прибора (гаснущее кольцо, нет стрелки) осталась в FieldCompass
            без изменений. */}
        {/* Геройская цифра — на НЕПРОЗРАЧНОЙ поверхности, не текст на карте
            (правка 29.08 по живому скрину владельца: text-shadow поверх
            реального трека читался плохо, линия шла прямо сквозь цифры —
            «кринж»). Это не отступление от контракта §2, а прямое
            следование ему: «критичные приборы и действия — ...главная
            цифра навигации... — всегда непрозрачные». Поверхность — сам
            лист (02.09); своей рамки у блока нет, иначе карточка в
            карточке. */}
        <div className="flex flex-col items-center gap-4 w-full px-1 pt-1">
          <div className="text-center w-full">
            {isLoadingRoute ? (
              <div className="flex flex-col gap-2.5">
                <div className="h-3 w-32 rounded-full animate-pulse" style={{ background: 'var(--bg-card)' }} />
                <div className="h-10 w-24 rounded-lg animate-pulse" style={{ background: 'var(--bg-card)' }} />
                <div className="h-3 w-20 rounded-full animate-pulse" style={{ background: 'var(--bg-card)' }} />
              </div>
            ) : waypoints.length > 0 ? (
              <>
                {/* Название маршрута и счёт точек живут в приборной строке
                    сверху (макет FCN). Дублировать их рядом с главной цифрой
                    значит заставить их спорить с ней за внимание; счётчик
                    порядка при одной точке не печатается вовсе — «1 из 1»
                    рядом с «18.5 км» читалось как «вы пришли, идти ещё 18
                    километров» (скрин владельца 10.08). */}
                {calculatedPreview ? (
                  // Расчётный автопуть — своя пара «расстояние/время»,
                  // проверяется ПЕРВОЙ: dataConflict и распад «из чего
                  // сложилось число» ниже — про каталожный маршрут и трек,
                  // к отдельно построенному автопути отношения не имеют
                  // (владелец 07.09, «Мишенная сопка»: «шикарно рисуется
                  // маршрут, но не пересчитываются км — разные механизмы»).
                  <FieldDistance
                    distanceLabel={calcDistLabel}
                    live={figuresLive}
                    caption={calcCaption}
                    pointName={calculatedPreview.title}
                    etaLabel={calcEtaLabel}
                    ascentLabel={null}
                    totalLabel={null}
                  />
                ) : approach?.dataConflict ? (
                  /* Данные маршрута не сходятся: точка из route_waypoints и
                     линия из geometry описывают разное. Мы не знаем даже, как
                     туда добираются — по воде, по другой дороге или никак.
                     Цифра тут была бы уверенностью на пустом месте. */
                  <div className="max-w-[240px]">
                    <p className="text-sm font-semibold text-[var(--warning)] mb-1">
                      Данные маршрута не сходятся
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] leading-snug">
                      Точка стоит в {fmtKm(approach.exitKm)} от трека. Как туда идут — по этим
                      данным неизвестно, поэтому расстояние и время не показываем.
                      Карта, компас и СОС работают.
                    </p>
                  </div>
                ) : distLabel === null ? (
                  /* Расстояние считается от НАШЕГО положения, и без фикса его
                     просто нет. Прочерк в шрифте заголовка выглядел серой
                     полосой — читалось как поломка (скрин владельца 09.08).
                     Честнее сказать словами, чего ждём. */
                  <p className="text-sm text-[var(--text-secondary)] mb-1 max-w-[220px]">
                    Ждём сигнал GPS — расстояние и время появятся сами.
                  </p>
                ) : (
                  <>
                    {/* Главная цифра поля. Мёртвый фикс её не стирает — это
                        последнее, что человек знает о своём положении, — но и
                        не выдаёт за текущую: цвет уходит в приглушённый.
                        Имя точки, время и набор высоты идут чипами рядом,
                        и только те, что есть в данных. */}
                    <FieldDistance
                      distanceLabel={distLabel}
                      live={figuresLive}
                      caption={distCaption}
                      pointName={nextWp?.name && nextWp.name !== activeRouteTitle ? nextWp.name : null}
                      etaLabel={etaShown}
                      ascentLabel={ahead?.ascentM ? `+${Math.round(ahead.ascentM)} м` : null}
                      totalLabel={waypoints.length > 1 && progress.totalKm > 0 ? `всего ${fmtKm(progress.totalKm)}` : null}
                    />
                    {/* «Вы ещё не на маршруте» — рядом с числом, а не в
                        подвале: решение «идти ли сейчас» принимают глядя на
                        цифру, и оговорка обязана стоять там же (#1847). */}
                    {offRouteNote && (
                      <p className="text-[11px] leading-tight mt-1" style={{ color: 'var(--warning)' }}>
                        {offRouteNote}
                      </p>
                    )}
                    {/* Из чего сложилось число. Подход и выход — прямые, и
                        выдавать их за путь по тропе нельзя: на камчатском
                        рельефе прямая проходит через каньон и реку. */}
                    <p className="text-[11px] text-[var(--text-muted)] leading-tight">
                      {approach
                        ? [
                            approach.userOffTrack ? `${fmtKm(approach.approachKm)} до линии` : null,
                            /* Слово «тропа» заслуживает только снятый трек.
                               У полутора сотен маршрутов geometry — прямые
                               между точками (миграция 168), и «12 км по
                               тропе» там означает длину прямой. Это та же
                               прямая через залив, из-за которой писался
                               #1119, только этажом выше: не в подписи, а
                               ВНУТРИ числа, которое зовётся путём. */
                            `${fmtKm(approach.alongTrackKm)} ${
                              lineFidelity === 'surveyed' ? 'по тропе' : 'по ломаной между точками'
                            }`,
                            approach.targetOffTrack ? `${fmtKm(approach.exitKm)} от линии до точки` : null,
                          ].filter(Boolean).join(' · ')
                        : 'по прямой'}
                      {fix.accuracyM != null && figuresLive ? ` · ±${Math.round(fix.accuracyM)} м` : ''}
                    </p>
                    {approach?.targetOffTrack && (
                      /* Расхождение данных, а не рельефа: линия рисуется по
                         geometry маршрута, а точка приходит из route_waypoints.
                         Промолчать значило бы показать на карте одно, а в
                         числе другое — ровно то, что владелец увидел в поле. */
                      <p className="text-[11px] text-[var(--warning)] leading-tight mt-0.5">
                        Точка стоит в стороне от трека
                      </p>
                    )}
                  </>
                )}

                {/* Слой хода: когда придём. Одна цифра «осталось» не отвечает
                    на вопрос поля (владелец 09.08). Без расстояния считать
                    нечего — тогда и строк нет: «придём через —» это не
                    сдержанность, а вид поломки. Прогресс «пройдено/осталось»
                    вынесен в полноширинный модуль ниже (макет FCN). */}
                {/* Время в пути показано чипом у главной цифры; здесь
                    остаётся только оговорка о том, ОТКУДА оно взялось —
                    без неё «~32 мин» выглядит измерением, а не оценкой. */}
                {/* Оговорка «откуда взялось время» показывается только вместе
                    с самим временем: при снятой оценке (offRoute) она осталась
                    бы объяснять число, которого на экране нет. */}
                {distLabel !== null && etaShown !== null && etaNote && (
                  <p className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>{etaNote}</p>
                )}
                {daylight && (
                  <p className="text-xs mt-1.5 tabular-nums" style={{ color: 'var(--text-secondary)' }} data-field-daylight>
                    {daylight.text}{daylight.late ? `. ${daylight.late}` : ''}
                  </p>
                )}
                <TurnBackLine way={walkedWay} now={nowTick} className="mt-1.5" />

                {/* Режим движения: пеший ETA на 30-километровом плече-переезде
                    абсурден, поэтому спрашиваем прямо, а не угадываем. */}
                {/* Режим и смена маршрута — в одну строку: два ряда по
                    одной кнопке тянули лист вниз (форма, 02.09). */}
                <div className="mt-3 flex items-center justify-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
                  {([['foot', 'Пешком'], ['car', 'На машине']] as const).map(([m, label]) => (
                    <button key={m} onClick={() => changeTravelMode(m)}
                      aria-pressed={travelMode === m}
                      className="text-xs font-medium px-3 min-h-[44px] inline-flex items-center"
                      style={travelMode === m
                        ? { background: 'color-mix(in srgb, var(--success) 12%, transparent)', color: 'var(--success)' }
                        : { color: 'var(--text-muted)' }}>
                      {label}
                    </button>
                  ))}
                </div>
                <button onClick={openRouteModal}
                  className="inline-flex items-center gap-1 text-xs font-medium px-3 min-h-[44px] rounded-lg"
                  style={{ background: 'color-mix(in srgb, var(--success) 10%, transparent)', color: 'var(--success)', border: '1px solid color-mix(in srgb, var(--success) 20%, transparent)' }}>
                  Сменить цель <ChevronRight className="w-3.5 h-3.5" />
                </button>
                </div>
              </>
            ) : activeRouteTitle ? (
              <>
                <p className="text-[var(--success)] text-xs font-medium mb-0.5 truncate max-w-[200px]">{activeRouteTitle}</p>
                <p className="text-[var(--text-muted)] text-xs mb-2">GPS-трек недоступен</p>
                <button onClick={openRouteModal}
                  className="inline-flex items-center gap-1 text-sm font-medium px-3 py-1.5 rounded-lg"
                  style={{ background: 'color-mix(in srgb, var(--success) 10%, transparent)', color: 'var(--success)', border: '1px solid color-mix(in srgb, var(--success) 20%, transparent)' }}>
                  Сменить цель <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                <p className="text-[var(--text-muted)] text-sm mb-2">нет активного маршрута</p>
                <button onClick={openRouteModal}
                  className="inline-flex items-center gap-1 text-sm font-medium px-3 py-1.5 rounded-lg"
                  style={{ background: 'color-mix(in srgb, var(--success) 10%, transparent)', color: 'var(--success)', border: '1px solid color-mix(in srgb, var(--success) 20%, transparent)' }}>
                  Выбрать цель <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Панель полевых действий (владелец 27.08) прибита к низу листа —
            см. конец листа. Здесь её больше нет: в прокрутке она уезжала
            за край экрана (форма, 02.09). */}

        {/* Восстановление: когда реальность разошлась с планом, главной
            задачей становится она — но приборы остаются на месте, карточка
            стоит НИЖЕ компаса и дистанции и ничего не закрывает. */}
        {hasRoute && recovery.kind !== 'none' && (
          <RecoveryCard
            state={recovery}
            muted={mutedRecovery === recovery.kind}
            onMute={() => setMutedRecovery(recovery.kind)}
            onUnmute={() => setMutedRecovery(null)}
            onPrimary={kind => {
              if (kind === 'open_map') {
                setMapCenter(coords ? [coords.lat, coords.lng] : (waypoints[0] ? [waypoints[0].lat, waypoints[0].lng] : undefined));
                setShowMap(true);
              } else if (kind === 'open_pack') {
                const id = crumbsRouteRef.current;
                if (id) void saveMap(id);
              } else if (kind === 'open_conditions') {
                openConditions();
              }
            }}
          />
        )}

        {hasRoute && !calculatedPreview && track && track.length >= 2 && (
          <OffRouteSignalRow gap={signalGap(lineFidelity, navVerdict, approach?.dataConflict === true)} signal={offRouteSignal} />
        )}

        {/* Вошёл в заповедник или парк (#5038). Потерянный сигнал места не называет. */}
        <ProtectedAreaHere at={coords && fix.state !== 'dead' ? { lat: coords.lat, lng: coords.lng, accuracyM: fix.accuracyM ?? null } : null} />

        {/* Прогресс по маршруту — постоянный второй слой под главной задачей
            (макет FCN): компас отвечает «куда сейчас», этот блок — «сколько
            сделано». При конфликте данных прогресса нет вовсе: считать общий
            путь из противоречивых линии и точек нельзя. */}
        {waypoints.length > 0 && !approach?.dataConflict && (
          <RouteProgressBar
            doneKm={progress.doneKm}
            totalKm={progress.totalKm}
            percent={progress.percent}
            fidelity={lineFidelity}
            live={figuresLive}
            staleLabel={!figuresLive ? fixLabel(fix) : null}
            checkpoint={waypoints.length > 1
              ? { current: Math.min(currentWpIdx + 1, waypoints.length), total: waypoints.length }
              : null}
          />
        )}

        {/* Коридор: что за следующей точкой (финал полевого экрана, «го»
            21.08). Только из route_waypoints — выдуманных бродов здесь нет;
            точек впереди нет — блока нет. */}
        {corridorItems.length > 0 && !approach?.dataConflict && (
          <FieldCorridor items={corridorItems} />
        )}

        {/* Приборы показываем, только когда им есть что показать: «— м» и
            «0ч 00м» читаются не как «данных нет», а как «сломалось». */}
        {figuresLive && (
        <div className={`grid gap-3 w-full ${altitude !== null ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {/* Высоту даёт не всякий приёмник: на многих телефонах и почти всегда
              при позиционировании по Wi-Fi coords.altitude приходит null. Карточка
              с «— м» крупным жирным шрифтом читается как поломка прибора, а не
              как «этот телефон высоту не отдаёт» — поэтому её просто нет, а
              соседняя занимает всю ширину. Стрелки вверх тоже нет: высота здесь
              абсолютная, а стрелка обещает набор, которого мы не считаем. */}
          {altitude !== null && (
            <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
              <p className="text-[var(--text-muted)] text-xs uppercase tracking-wide mb-1">Высота</p>
              <p className="text-2xl font-bold text-[var(--text-primary)]">{altitude.toLocaleString('ru')} м</p>
            </div>
          )}
          <div className="rounded-xl p-4" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <p className="text-[var(--text-muted)] text-xs uppercase tracking-wide mb-1">Время в пути</p>
            <p className="text-2xl font-bold text-[var(--text-primary)]">
              {hours}ч {mins.toString().padStart(2, '0')}м
            </p>
          </div>
        </div>
        )}

        {/* Профиль высоты впереди — если высоты в данных есть. Иначе ниже
            идёт СХЕМА ТОЧЕК, и она подписана схемой: прежний график рисовал
            широту по вертикали и на маршруте с севера на юг выглядел ровным
            спуском — рельеф, которого нет (аудит 09.08). */}
        {ahead && !(ahead.toEnd && placeOnPath?.kind === 'at') && (
          <div className="w-full">
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[var(--text-muted)] text-xs uppercase tracking-wide">
                Профиль впереди
                {relief?.source && (
                  <span className="normal-case tracking-normal"> · по модели рельефа</span>
                )}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                <span className="text-[var(--accent)]">↑ {ahead.ascentM} м</span>
                {' · '}
                <span className="text-[var(--ocean)]">↓ {ahead.descentM} м</span>
              </p>
            </div>
            <div className="w-full h-24 rounded-xl overflow-hidden"
              style={{
                background: 'color-mix(in srgb, var(--success) 6%, var(--bg-card))',
                border: '1px solid var(--border)',
              }}>
              <svg className="w-full h-full" viewBox="0 0 320 96" preserveAspectRatio="none">
                {(() => {
                  const pts = ahead.points;
                  const maxD = pts[pts.length - 1].dM || 1;
                  const zs = pts.map(p => p.zM);
                  const minZ = Math.min(...zs);
                  const range = Math.max(1, Math.max(...zs) - minZ);
                  const xy = pts.map(p => ({
                    x: (p.dM / maxD) * 320,
                    y: 88 - ((p.zM - minZ) / range) * 76,
                  }));
                  const line = xy.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
                  return (
                    <>
                      <polyline points={`0,96 ${line} 320,96`} fill="rgba(74,222,128,0.12)" stroke="none" />
                      <polyline points={line} fill="none" stroke="var(--success)" strokeWidth="2"
                        strokeLinecap="round" strokeLinejoin="round" />
                      {/* «Вы здесь» — начало отрезка, а не абстрактный ноль. */}
                      <circle cx={xy[0].x} cy={xy[0].y} r="5" fill="var(--accent)" />
                    </>
                  );
                })()}
              </svg>
            </div>
          </div>
        )}

        {hasRoute && !calculatedPreview && relief && <RouteHeights relief={relief} place={placeOnPath} />}

        {/* Схема маршрута */}
        <div className="w-full">
          <p className="text-[var(--text-muted)] text-xs uppercase tracking-wide mb-1.5">
            {/* Подпись говорит, что это на самом деле: вид сверху, а не
                профиль высоты. Профиль живёт выше и только на реальных
                высотах. Формулировка человеческая — прежняя была голосом
                разработчика (владелец 09.08). */}
            {sketch?.fromTrack ? 'Трек маршрута, вид сверху' : 'Точки маршрута'}
          </p>
          {/* Чем является линия. Пунктир и приглушённый цвет читаются не
              всеми и не на солнце; на экране, по которому идут, происхождение
              нужно сказать словами. Для снятого трека подписи нет — молчание
              здесь и означает «это настоящий трек». */}
          {trackFidelityLabel(lineFidelity) && (
            <p className="text-[11px] leading-snug mb-1.5" style={{ color: 'var(--warning)' }}>
              {trackFidelityLabel(lineFidelity)}
            </p>
          )}
          <div className="w-full h-32 rounded-xl overflow-hidden"
            style={{
              background: 'color-mix(in srgb, var(--success) 6%, var(--bg-card))',
              border: '1px solid var(--border)',
            }}>
          {svgPoints ? (
            /* preserveAspectRatio по умолчанию (meet): очертания не тянутся.
               Сетку убрали — она превращала карту в график, хотя это план
               местности, а не диаграмма. */
            <svg className="w-full h-full" viewBox="0 0 320 128">
              <polyline
                points={svgPoints.map(p => `${p.x},${p.y}`).join(' ')}
                fill="none" stroke="var(--success)" strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round"
              />
              {sketch?.me && (
                <>
                  <circle cx={sketch.me.x} cy={sketch.me.y} r="7" fill="var(--ocean)" opacity="0.25" />
                  <circle cx={sketch.me.x} cy={sketch.me.y} r="3.5" fill="var(--ocean)" />
                </>
              )}
              {(sketch?.dots ?? []).map(({ x, y, i }) => (
                <circle key={i} cx={x} cy={y}
                  r={i === currentWpIdx ? 5 : 3}
                  fill={i < currentWpIdx ? 'var(--success)' : i === currentWpIdx ? 'var(--accent)' : 'var(--text-muted)'}
                  stroke={i === currentWpIdx ? 'var(--accent)' : 'none'}
                  strokeWidth="2"
                />
              ))}
            </svg>
          ) : (
            <div className="flex items-center justify-center h-full text-[var(--text-secondary)] text-xs">
              {isLoadingRoute
                ? 'Загрузка трека…'
                : activeRouteTitle
                  // Маршрут выбран — значит виноват не выбор, а данные.
                  ? 'У маршрута нет трека в данных'
                  : 'Выберите маршрут для отображения трека'}
            </div>
          )}
          </div>
        </div>
        </>
        )}

      </div>

      {/* Офлайн-контур не поднялся — сказать до выхода, а не оставить
          выяснять в поле. Раньше отказ регистрации SW глотался молча, и
          «Сохранить карту» выглядело работающим, ничего не сохраняя. */}
      {hasRoute && (swReg.state === 'failed' || swReg.state === 'unsupported') && (
        <div className="px-4 py-3 text-xs" style={{ color: 'var(--warning)', borderTop: '1px solid var(--border)' }}>
          {swReg.state === 'unsupported'
            ? 'Браузер не поддерживает офлайн-режим: карта не сохранится, очередь SOS без связи не сработает'
            : 'Офлайн-режим не запустился в этом сеансе: карта не сохранится. Перезагрузите страницу, пока есть связь'}
        </div>
      )}

      {/* Карта офлайн: три состояния — качается, сохранена, не сохранена.
          Раньше строка появлялась только на время фоновой докачки, а
          проверить готовность было нечем: единственный момент, когда это
          выясняется, наступал уже без связи. */}
      {/* Свёрнутый лист (макет владельца 24.09) эту строку не дублирует:
          «Сохранить» и прогресс уже стоят в карточке предупреждений под
          шапкой. Остаётся только то, чего там нет, — ПОЧЕМУ плана нет, и
          пропавшая из телефона карта. */}
      {hasRoute && (tileDl || savedMap || mapPlan || mapPlanError) && (
        sheetOpen
        || (!mapPlan && !!mapPlanError && !tileDl)
      ) && (
        <div className="px-4 py-3 text-xs" style={{ color: 'var(--text-muted)', borderTop: '1px solid #21262d' }}>
          {tileDl && tileDl.total > 0 ? (
            <div className="flex items-center gap-2">
              <Download className="w-3.5 h-3.5 animate-pulse" style={{ color: 'var(--success)' }} />
              Сохраняем карту: {tileDl.done} / {tileDl.total} {tileDl.unit}
              <span className="flex-1 h-1 rounded-full overflow-hidden" style={{ background: '#21262d' }}>
                <span className="block h-full rounded-full"
                  style={{ width: `${Math.round((tileDl.done / tileDl.total) * 100)}%`, background: 'var(--success)' }} />
              </span>
            </div>
          ) : savedMap ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {/* Зелёная галочка тут стояла безусловно, от одной записи в
                  localStorage. Система вправе вычистить тайлы, не тронув
                  запись, — и человек уходил в поле с отметкой «карта есть».
                  Теперь знак ставится по пробе Cache Storage; `unknown`
                  (спросить нечем, старая запись без пробы) ведёт себя как
                  прежде: больше записи мы не утверждаем, но и пропажу не
                  объявляем. */}
              {mapCoverage?.state === 'none' || mapCoverage?.state === 'partial' ? (
                <AlertCircle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
              ) : (
                <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
              )}
              <span style={{ color: 'var(--text-secondary)' }}>
                {mapCoverage?.state === 'none'
                  ? `Карту сохраняли ${savedAtLabel(savedMap.at)} — сейчас её в телефоне нет`
                  : `Карта сохранена · ${savedMapSummary(savedMap)}`}
              </span>
              {mapPlan && (
                <button onClick={() => { const id = activeRouteId(); if (id) void saveMap(id); else setSaveMapError('Маршрут не выбран — выберите маршрут и повторите'); }}
                  className="underline underline-offset-2" style={{ color: 'var(--ocean)' }}>
                  Обновить
                </button>
              )}
              {/* ПРОВЕРКА ЗАЯВЛЕНИЯ, а не его пересказ.
                  Строка выше («Карта сохранена · 47 МБ · вчера») — это то,
                  что закачка ОБЕЩАЛА в момент нажатия. Между обещанием и
                  выходом стоит система, которая вправе вычистить кэш тайлов,
                  не тронув запись в localStorage. Здесь сказано, сколько
                  карты отдаёт Cache Storage сейчас.
                  Порядок слов выбран так, чтобы дыра читалась первой: сперва
                  доля, потом причины, по которым карта грубее обещанной. */}
              {mapCoverage && coverageIsShort(mapCoverage) && (
                <span className="w-full" style={{ color: 'var(--warning)' }}>
                  Проверено: {coverageLabel(mapCoverage)} — докачайте, пока есть связь
                </span>
              )}
              {mapCoverage && !coverageIsShort(mapCoverage) && (
                <span className="w-full" style={{ color: 'var(--text-muted)' }}>
                  Проверено: {coverageLabel(mapCoverage)}
                </span>
              )}
              {/* Отброшенные зумы и незакреплённое хранилище — то, из-за чего
                  «сохранено» может не совпасть с тем, что человек ждёт. */}
              {savedMap.droppedZooms.length > 0 && (
                <span className="w-full" style={{ color: 'var(--warning)' }}>
                  Детальные слои не поместились — вблизи карта грубее
                </span>
              )}
              {!savedMap.persisted && (
                <span className="w-full" style={{ color: 'var(--warning)' }}>
                  Система может удалить карту при нехватке места на телефоне
                </span>
              )}
              {/* Убрать пакет было НЕЛЬЗЯ до 22.08.2026: манифест снимался
                  только вручную из кода, а тайлы коридора оставались навсегда.
                  При переполнении хранилища браузер выбрасывает всё разом —
                  то есть чужой залежавшийся пакет отнимает карту у того, кто
                  собрался в поход завтра. */}
              <button
                type="button"
                onClick={() => { const id = crumbsRouteRef.current; if (id) void dropPack(id); }}
                disabled={dropping}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg disabled:opacity-60"
                style={{
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--border)',
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {dropping ? 'Убираю' : 'Убрать пакет'}
              </button>
              {dropNote && (
                <span className="w-full" style={{ color: 'var(--warning)' }}>{dropNote}</span>
              )}
            </div>
          ) : mapPlan ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <button onClick={() => { const id = activeRouteId(); if (id) void saveMap(id); else setSaveMapError('Маршрут не выбран — выберите маршрут и повторите'); }}
                className="inline-flex items-center gap-1.5 font-semibold px-3 py-1.5 rounded-lg"
                style={{
                  background: 'color-mix(in srgb, var(--success) 10%, transparent)',
                  color: 'var(--success)',
                  border: '1px solid color-mix(in srgb, var(--success) 20%, transparent)',
                }}>
                <Download className="w-3.5 h-3.5" />
                {/* Ноль на кнопке — не размер, а его отсутствие, и читается он
                    как «бесплатно». Если веса нет, честнее не называть числа:
                    сервер режет квадрат по 2000 тайлов, за кнопкой стоят
                    десятки мегабайт мобильного трафика (скрин владельца 10.08).
                    Пакет — один шаг: карта, линия, точки и снимок условий
                    сохраняются этой же кнопкой (FCN этап 2). */}
                {mapPlan.mb > 0 ? `Сохранить полевой пакет · ${mapPlan.mb} МБ` : 'Сохранить полевой пакет'}
              </button>
              <span>
                {mapPlan.coverage === 'packs'
                  ? `клетки карты вокруг маршрута целиком, файлов ${mapPlan.tiles}`
                    + (mapPlan.unknownSize > 0 ? ` (у ${mapPlan.unknownSize} вес неизвестен)` : '')
                  : mapPlan.coverage === 'corridor' && mapPlan.bufferKm
                    ? `полоса ${mapPlan.bufferKm} км вдоль маршрута`
                    : 'квадрат вокруг места'}
              </span>
              {saveMapError && (
                <span className="w-full" style={{ color: 'var(--warning)' }}>{saveMapError}</span>
              )}
            </div>
          ) : mapPlanError ? (
            /* Плана нет — сказать ПОЧЕМУ и дать повторить. Прежде здесь
               стоял немой null: строка «Карта не сохранена — в поле не
               откроется» висела без единого действия рядом, и человек
               уходил в поле, прочитав предупреждение, на которое нельзя
               ответить (снимок владельца 07.09).
               Непрозрачность, а не стекло: это предупреждение о готовности
               к выходу — §2, «критичные приборы всегда непрозрачные». */
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="w-full" style={{ color: 'var(--warning)' }}>{mapPlanError}</span>
              <button
                type="button"
                onClick={() => { const id = crumbsRouteRef.current; if (id) void loadMapPlan(id); }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg"
                style={{ color: 'var(--ocean)', border: '1px solid var(--border)' }}
              >
                <Download className="w-3.5 h-3.5" />
                Повторить
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Карточка доверия: род линии + состояние пакета + качество фикса
          одной строкой с раскрытием. partial никогда не зелёный; отсутствие
          линии у points_only — природа маршрута, не дефект пакета.
          Только в развёрнутом листе (макет владельца 24.09): в свёрнутом
          она обрезалась пополам краем листа, а род линии там и так говорит
          сама линия — пунктир с подписью (§12). */}
      {hasRoute && sheetOpen && (
        <div className="px-4 pb-2">
          <TrustCard
            fidelity={lineFidelity}
            geometrySource={geometrySource}
            hasTrack={!!track && track.length >= 2}
            conflict={approach?.dataConflict === true}
            packStates={packStates}
            packReadiness={packStates ? fieldPackReadiness(packStates) : null}
            fixLabel={fixLabel(fix)}
          />
        </div>
      )}

      {/* Ряд марок чужих навигаторов снят 13.09 — владелец: «кнопка навигация
          до сих пор открывает сторонние сервисы».
          Отменяет решение 11.08 («смысл людям пользоваться нашей кривой, если
          есть другие»), и вместе с ним — довод, который тут стоял: тогда наш
          роутер на пробе отвечал «пути нет» на четыре километра по городу.
          ЗАМЕР ТОТ НЕ ПОВТОРЯЛСЯ, и это стоит помнить: если граф откажет,
          запасного навигатора под рукой у человека больше нет. Отказ обязан
          называться словами и отдавать координаты — см. PlaceOwnRoute. */}

      </div>
      {/* Конец тела листа. */}

      {/* Панель полевых действий (владелец 27.08): место · трек ·
          наблюдение — одно касание, одно действие. Прибита к низу листа и
          видна в обоих состояниях: действие поля не должно уезжать в
          прокрутку (форма, 02.09). SOS сюда не входит: он отдельным
          красным действием в сетке выше, красный цвет — только тревога
          (§7). Без маршрута панель стоит внутри экрана выбора цели. */}
      {/* Свёрнутый лист: действия — меню над листом по кнопке «+» (шаг 2,
          26.09). Те же плитки с подписями, что в развёрнутом, — «Наблюдение»
          целиком, без «Наблюде…». Выбор действия закрывает меню. */}
      {!sheetOpen && actionsOpen && collapsedActions.length > 0 && (
        <div className="absolute bottom-full right-3 mb-2 rounded-2xl p-3 shadow-lg"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', width: 'min(92vw, 340px)' }}
          role="menu" aria-label="Действия поля">
          <FieldActionBar actions={collapsedActions} error={fieldBarError ?? saveMapError} />
        </div>
      )}
      {(hasRoute || isLoadingRoute) && sheetOpen && (
        <div className={`shrink-0 px-4 max-w-sm mx-auto w-full ${sheetOpen ? 'pt-2 pb-2' : 'pt-1.5 pb-1.5'}`}
          style={{ borderTop: '1px solid var(--border)' }}>
          {/* Свёрнутый лист — без подписей под кнопками (владелец 07.09,
              «занимает очень много места карты»): кружки те же 56px под
              палец, только текст под ними уходит вместе со сворачиванием
              листа — human читает имя действия иконкой, а не подписью,
              когда карта важнее. */}
          <FieldActionBar actions={fieldActions} compact={!sheetOpen} error={fieldBarError ?? saveMapError} />
        </div>
      )}
      {/* Атрибуция своей карты — здесь, на непрозрачном листе, который виден
          всегда (VedarMap attributionOutside). Мелко и приглушённо: это
          обязанность по лицензии, а не прибор. */}
      {fieldBaseMap.kind !== 'pending' && !showMap && (
        <p className="shrink-0 px-4 pb-1 text-center text-[10px] leading-tight"
          style={{ color: 'var(--text-muted)' }}>
          {fieldBaseMap.kind === 'vedar' ? VEDAR_ATTRIBUTION : LEAFLET_ATTRIBUTION}
        </p>
      )}
      </div>
      {/* Конец bottom sheet — см. открывающий div с комментарием выше. */}

      {/* Условия: снимок из полевого пакета (работает без сети) + живой
          статус при связи. «Мы не знаем» никогда не выглядит как «спокойно». */}
      {showConditions && (() => {
        const snap = liveSafety ?? (pack?.safety && !pack.safety.unavailable ? pack.safety : null);
        return (
          <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(0,0,0,0.7)' }}
            onClick={() => setShowConditions(false)}>
            <div className="rounded-t-2xl p-4 pb-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}
              onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-[var(--text-primary)] text-base">Условия</h3>
                <button onClick={() => setShowConditions(false)}
                  className="p-1.5 rounded-lg" style={{ background: 'var(--bg-card)' }} aria-label="Закрыть">
                  <X className="w-4 h-4 text-[var(--text-muted)]" />
                </button>
              </div>
              {snap ? (
                <div className="space-y-2 text-sm">
                  <p style={{ color: snap.hasAlert ? 'var(--warning)' : 'var(--text-primary)' }} className="font-semibold">
                    {snap.hasAlert
                      ? (snap.topTitle ?? `Активные предупреждения (наивысший уровень — «${alertSeverityWord(snap.maxSeverity)}»)`)
                      : 'Активных предупреждений по краю нет'}
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {liveSafety ? 'Живой статус' : 'Снимок из полевого пакета'} · {formatSnapshotAge(snap.at)}
                    {snap.source ? ` · ${snap.source}` : ''}
                  </p>
                  {/* ЧТО ДЕЛАТЬ — рядом с тем, ЧТО случилось (#1485).
                      Раньше снимок нёс только заголовок тревоги, а руководство
                      оставалось онлайн — то есть недоступным именно там, где
                      тревога и застаёт человека. Шаги лежат в самом пакете,
                      берутся из детерминированного справочника. */}
                  {snap.hasAlert && (
                    snap.guidanceKnown && snap.guidance && snap.guidance.length > 0 ? (
                      <div className="rounded-lg p-3 mt-1"
                        style={{ background: 'var(--bg-hover)', border: '1px solid var(--border)' }}>
                        <p className="text-xs font-semibold mb-1.5"
                          style={{ color: 'var(--text-primary)' }}>Что делать</p>
                        <ol className="space-y-1.5 list-decimal pl-4">
                          {snap.guidance.map((step, i) => (
                            <li key={i} className="text-xs leading-snug"
                              style={{ color: 'var(--text-secondary)' }}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    ) : (
                      // Третий исход: тревога есть, руководства нет. Общими
                      // словами не заменяем — пустышка выглядит указанием,
                      // ничего не указывая (§4.0).
                      <p className="text-xs rounded-lg p-3 mt-1"
                        style={{
                          color: 'var(--text-secondary)',
                          background: 'var(--bg-hover)',
                          border: '1px solid var(--border)',
                        }}>
                        {NO_GUIDANCE_TEXT}
                      </p>
                    )
                  )}
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    Это обстановка по краю целиком, а не оценка вашего маршрута.
                    Экстренный телефон — 112.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 text-sm">
                  <p className="font-semibold" style={{ color: 'var(--warning)' }}>
                    Данных об обстановке сейчас нет
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    Это не означает, что опасности нет: снимок условий не был сохранён
                    в полевой пакет, а связи для живого статуса нет. Экстренный телефон — 112.
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Группа: состояние брифинга и экстренная связь. Работает офлайн —
          сеть здесь не нужна: мы не показываем чужих положений и не
          обещаем слежения, только то, что человек подготовил до выхода. */}
      {showGroup && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(0,0,0,0.7)' }}
          onClick={() => setShowGroup(false)}>
          <div className="rounded-t-2xl p-4 pb-6" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-[var(--text-primary)] text-base">Группа</h3>
              <button onClick={() => setShowGroup(false)}
                className="p-1.5 rounded-lg" style={{ background: 'var(--bg-card)' }} aria-label="Закрыть">
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>
              Брифинг — ссылка контакту вне маршрута: план и время возврата.
              Положение по ней не передаётся: платформа его не знает и слежения не обещает.
            </p>
            {crumbsRouteRef.current && (
              <Link href={`/routes/${crumbsRouteRef.current}/prepare`}
                className="flex items-center justify-between gap-2 px-3 py-3 rounded-xl text-sm font-semibold mb-2"
                style={{
                  background: 'color-mix(in srgb, var(--success) 10%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--success) 25%, transparent)',
                  color: 'var(--success)',
                }}>
                Открыть план и отправить брифинг
                <ChevronRight className="w-4 h-4 shrink-0" />
              </Link>
            )}
            <EmergencyAction
              className="flex items-center justify-center gap-2 px-3 py-3 rounded-xl text-sm font-bold"
              style={{ background: 'var(--danger)', color: 'var(--on-danger)' }}>
              <Phone className="w-4 h-4" /> 112 — экстренный вызов
            </EmergencyAction>
            <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
              Диспетчеру нужны: название маршрута, ваше положение и время выхода.
            </p>
          </div>
        </div>
      )}

      </div>
      {/* Конец приборного столбца (см. открывающий div с z-10 у карты выше). */}

      {/* Режим «Карта» (кнопка «Карта» / RecoveryCard.open_map) — та же
          постоянная карта выше, без второго инстанса LeafletMap: он не
          дешёвый (тайлы + кластер), два одновременно — реальная просадка на
          телефоне в поле. Здесь только фокус-режим: приборный столбец скрыт
          (класс hidden у z-10-обёртки), остаются только кнопка закрытия,
          пустая-карта подсказка и панель действий — поверх той же карты. */}
      {/* Карточка точки (05.09, по образцу навигатора) — поверх карты, над
          нижним листом: в режиме «Карта» у самого низа, иначе над потолком
          листа (32vh / 60vh — те же числа, что у самого листа). */}
      {pointCard && fieldBaseMap.kind === 'vedar' && (
        <div className="fixed inset-x-3 z-30"
          style={{ bottom: showMap ? 'calc(16px + env(safe-area-inset-bottom))' : `calc(${choosing ? '52vh' : sheetOpen ? '60vh' : '32vh'} + 12px)` }}>
          <PointCard kind={pointCard.kind} point={{ lat: pointCard.lat, lng: pointCard.lng }}
            name={pointCard.name ?? null}
            me={coords ? { lat: coords.lat, lng: coords.lng } : null}
            route={cardRoute} onRoute={routeFromCard} onClose={() => setPointCard(null)} />
        </div>
      )}
      {showMap && (
        // Верх — под полосой вкладок: она непрозрачна и выше слоем. До 24.12
        // выход из карты лежал под ней, и нажатие в крестик попадало в логотип:
        // человека уносило на главную (владелец: «кнопки не работают»).
        <div data-field-map-mode className="fixed inset-x-0 bottom-0 z-20 pointer-events-none"
          style={{ top: topInset }}>
          {fieldBaseMap.kind === 'vedar' && (
            <div className="pointer-events-auto absolute top-3 left-3">
              <VedarZoomButtons handle={mapCtl} keepVisible />
            </div>
          )}
          {/* Слова карты о себе — ниже кнопок, а не слоем под ними; целиком —
              в приборном столбце. */}
          {departedM !== null && (
            <div data-theme="dark" className="fx-glass-dense pointer-events-auto absolute left-16 right-3 rounded-lg px-3 text-sm leading-tight"
              style={{ top: 84, border: '1px solid color-mix(in srgb, var(--danger) 55%, transparent)' }}>
              <OffRouteStrip offM={departedM} onShow={showReturn} onMute={() => setMutedRecovery('off_track')} />
            </div>
          )}
          {departedM === null && fieldBaseMap.kind === 'vedar' && vedarDiag && (
            <div role="status" data-theme="dark" className="fx-glass-dense pointer-events-auto absolute left-16 right-3 rounded-lg px-3 py-2 text-xs"
              style={{ top: 64, color: 'var(--text-primary)' }}>
              <MapStatusNote diag={vedarDiag} isOffline={isOffline} />
            </div>
          )}
          <button onClick={() => setShowMap(false)}
            data-theme="dark"
            // Правее плашки масштаба: крестик в углу лежал поверх «+».
            className="fx-glass-dense pointer-events-auto absolute left-16 h-11 px-3 rounded-lg inline-flex items-center gap-2 text-sm font-semibold"
            // У запасной подложки вверху строка источника — её не закрываем.
            style={{ color: 'var(--text-primary)', top: fieldBaseMap.kind === 'vedar' ? 12 : 28 }}
            aria-label="К приборам — закрыть карту">
            <X className="w-5 h-5" /> К приборам
          </button>
          {/* Тот же тумблер слоя мест, что в приборном ряду (см. выше):
              одновременно смонтирован ровно один из двух, состояние общее. */}
          {canTogglePlaces && (
            <div className="pointer-events-auto absolute top-3 right-3">
              <PlacesLayerButton on={showAllPlaces} onToggle={toggleAllPlaces} overMap />
            </div>
          )}
          {mapMarkers.length === 0 && (
            <div className="absolute bottom-32 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg text-sm whitespace-nowrap"
              style={{ background: 'rgba(13,17,23,0.9)', color: 'var(--text-muted)', border: '1px solid #30363d' }}>
              Маршрут не выбран — карта без трека
            </div>
          )}
          {/* Карта — рабочая поверхность (мокап владельца): та же панель
              полевых действий, что на приборном экране, — не копия, тот же
              fieldActions. Наблюдение с карты открывает ту же шторку. */}
          {/* Подложка обязательна: подписи кнопок поверх карты не читались. */}
          <div data-theme="dark" className="fx-glass-dense rounded-t-2xl pointer-events-auto absolute inset-x-0 bottom-0 px-4 pt-3"
            style={{ paddingBottom: 'calc(8px + env(safe-area-inset-bottom))' }}>
            <FieldActionBar actions={fieldActions} error={fieldBarError ?? saveMapError} />
            {/* Атрибуция и в режиме «Карта»: лист с её строкой здесь скрыт. */}
            {fieldBaseMap.kind === 'vedar' && (
              <p className="mt-1 text-center text-[10px] leading-tight"
                style={{ color: 'rgba(255,255,255,0.8)', textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}>
                {VEDAR_ATTRIBUTION}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Навигаторный выбор маршрута: место → варианты → превью на карте → фиксация */}
      {showRouteModal && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(0,0,0,0.7)' }}
          onClick={() => { setShowRouteModal(false); setPreview(null); setSelectedDestination(null); setSelectedOrigin(null); setMapPickMode(null); setPickedCoord(null); }}>
          <div className="rounded-t-2xl p-4 max-h-[85vh] overflow-y-auto"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-[var(--text-primary)] text-base">Куда хотите пойти?</h3>
              <button onClick={() => { setShowRouteModal(false); setPreview(null); setSelectedDestination(null); setSelectedOrigin(null); setMapPickMode(null); setPickedCoord(null); }}
                className="p-1.5 rounded-lg" style={{ background: 'var(--bg-card)' }}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            {renderDestinationPicker()}
          </div>
        </div>
      )}

      {/* Наблюдение: форма поверх экрана, никуда не уводит. Координаты —
          текущий фикс навигатора; нет фикса — уйдёт без привязки, и это
          говорится словами. */}
      <ObservationSheet
        open={obsOpen}
        onClose={() => setObsOpen(false)}
        lat={coords?.lat ?? null}
        lng={coords?.lng ?? null}
      />
    </div>
  );
}

// ─── Планирование tab ─────────────────────────────────────────────────────────

function PlanningTab({ onStartTrail, intro }: { onStartTrail?: (routeId: string) => void; intro?: ReactNode }) {
  const [checklist, setChecklist] = useState<ChecklistItem[]>(DEFAULT_CHECKLIST);
  const [routes, setRoutes] = useState<RoutePreview[]>([]);
  /**
   * Поиск «куда» — на плане, до выхода в поле (владелец 13.09: «когда не
   * знаешь куда, сложно выбрать на этой карте... нужен предварительный
   * поиск... сначала план»).
   *
   * До этого дня на вкладке «Планирование» не было ни одного поля ввода:
   * выбрать цель можно было либо из восьми «популярных», либо выщипывая
   * иконку из всего реестра мест на полевой карте — то есть на экране,
   * который для этого не предназначен. Ищет тот же /api/routes/search, что
   * и выбор цели в поле: он знает путевые точки, и «Авачинский» находит все
   * маршруты через него, а не только совпавшие названием.
   */
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<RoutePreview[]>([]);
  /**
   * Четыре состояния, а не два (§4.0): «не искали», «ищем», «искали и нашли
   * столько-то» и «НЕ СМОГЛИ поискать». Последнее — не пустой результат:
   * оборванная сеть, выданная за «ничего не нашлось», говорит туристу, что
   * маршрута нет, там где мы просто не спросили.
   */
  const [searchState, setSearchState] = useState<'idle' | 'searching' | 'done' | 'failed'>('idle');
  const [retryTick, setRetryTick] = useState(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [kuzmichTip, setKuzmichTip] = useState<string | null>(null);
  const emergencyRef = useRef<HTMLDivElement>(null);
  const [showGearModal, setShowGearModal] = useState(false);
  const [gearChecked, setGearChecked] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('gear_checked') ?? '[]') as string[]); }
    catch { return new Set(); }
  });

  // Reactive checklist state
  const { status: mapsStatus, progress: mapsProgress, error: mapsError, regionMeta, download: downloadMaps } = useOfflineRegion('avacha-group');
  const [hasActiveRoute, setHasActiveRoute] = useState(false);
  /**
   * Свидетельство, что карта этого маршрута ДЕЙСТВИТЕЛЬНО лежит в телефоне.
   *
   * Галочка «Маршрут сохранён офлайн» ставилась от `hasActiveRoute` — то есть
   * от того, что маршрут выбран. Ни одного скачанного байта за ней не стояло,
   * а человек уходил в поле, отметив себе, что всё взято.
   *
   * Первая починка заменила `hasActiveRoute` на запись о закачке — и шапка
   * стала обещать «ДЕЙСТВИТЕЛЬНО лежит в телефоне», хотя записи об этом знать
   * неоткуда: кэш тайлов система чистит, не трогая localStorage. С 20.09
   * свидетельством служит проба Cache Storage, а запись — только поводом её
   * запросить.
   */
  const [savedRouteMap, setSavedRouteMap] = useState<SavedMapRecord | null>(null);
  const [savedRouteCoverage, setSavedRouteCoverage] = useState<CoverageReport | null>(null);

  useEffect(() => {
    let seq = 0;
    const read = () => {
      const mine = ++seq;
      const routeId = localStorage.getItem('active_trail_route_id');
      setHasActiveRoute(!!routeId);
      if (!routeId) { setSavedRouteMap(null); setSavedRouteCoverage(null); return; }
      try {
        const rec = parseSavedMap(localStorage.getItem(savedMapKey(routeId)));
        setSavedRouteMap(rec);
        setSavedRouteCoverage(null);
        if (rec) void probeCoverage(rec.sampleUrls).then((c) => { if (mine === seq) setSavedRouteCoverage(c); });
      } catch { setSavedRouteMap(null); setSavedRouteCoverage(null); }
    };
    read();
    // Карта может лечь сама, пока чек-лист открыт (#5022).
    window.addEventListener(SAVED_MAP_EVENT, read);
    return () => { seq = -1; window.removeEventListener(SAVED_MAP_EVENT, read); };
  }, []);

  // Override 'done' for auto-computed items
  const effectiveChecklist = checklist.map(item => {
    if (item.id === 'maps') {
      // Вес — из настоящей записи о скачанном регионе. В подписи стояло
      // «450 МБ» константой: число, которое никто не мерил, на чек-листе
      // готовности к выходу.
      const mb = regionMeta ? Math.round(regionMeta.sizeBytes / 1e6) : null;
      return {
        ...item,
        done: mapsStatus === 'cached',
        label: mb ? `Карты региона скачаны · ${mb} МБ` : 'Карты региона скачаны',
      };
    }
    // «Маршрут сохранён офлайн» отмечался от того, что маршрут ВЫБРАН
    // (`hasActiveRoute`). То есть галочка про готовность к отсутствию связи
    // ставилась сама, без единого скачанного байта, — и человек уходил в
    // поле, отметив себе, что всё взято.
    //
    // Запись о закачке это чинила наполовину: она говорит, что мы качали, а
    // не что скачанное на месте. Галочку на чек-листе готовности ставит
    // только проба Cache Storage; «спросить нечем» галочкой не становится —
    // цена ошибки здесь односторонняя (уйти без карты), и непроверенность
    // обязана блокировать, а не успокаивать (§4.0).
    if (item.id === 'offline') {
      if (!savedRouteMap) return { ...item, done: false };
      const st = savedRouteCoverage?.state;
      if (st === 'covered') return { ...item, done: true };
      return {
        ...item,
        done: false,
        label: st === 'none' ? 'Карта маршрута удалена системой — сохраните заново'
          : st === 'partial' ? 'Карта маршрута уцелела не вся — сохраните заново'
          : 'Карта маршрута: наличие не проверено',
      };
    }
    if (item.id === 'gear') return { ...item, done: gearChecked.size === GEAR_LIST.length };
    return item;
  });

  // Поиск маршрутов по названию места. Задержка 350 мс — та же, что у поиска
  // цели в поле: печатают в перчатке, и запрос на каждую букву не нужен.
  useEffect(() => {
    const q = query.trim();
    clearTimeout(searchTimerRef.current);
    if (q.length < 2) { setResults([]); setSearchState('idle'); return; }
    setSearchState('searching');
    let cancelled = false;
    searchTimerRef.current = setTimeout(() => {
      fetch(`/api/routes/search?q=${encodeURIComponent(q)}`)
        .then(r => {
          // Отказ сервера — это отказ, а не «ничего не нашлось»: ветка ok
          // разделена намеренно, иначе 500 читался бы как пустой результат.
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((d: unknown) => {
          if (cancelled) return;
          const rows = (typeof d === 'object' && d !== null ? (d as Record<string, unknown>).routes : null);
          if (!Array.isArray(rows)) { setResults([]); setSearchState('failed'); return; }
          setResults(rows.slice(0, 12).map((r) => {
            const row = r as Record<string, unknown>;
            const names = Array.isArray(row.waypoint_names) ? (row.waypoint_names as string[]) : [];
            return {
              id: String(row.id),
              title: String(row.title),
              difficulty: (row.difficulty_level as string | null) ?? null,
              durationDays: null,
              distanceKm: row.distance_km != null ? Number(row.distance_km) : null,
              imageUrl: null,
              via: names.length > 0 ? names.slice(0, 3).join(' · ') : null,
              lineGrade: (row.line_grade as PassportGrade | null) ?? null,
            } satisfies RoutePreview;
          }));
          setSearchState('done');
        })
        .catch(() => {
          if (cancelled) return;
          // Пустой список ЗДЕСЬ был бы враньём: мы не спросили, а не получили
          // ноль (§4.0). Список чистим, но состояние называем отказом.
          setResults([]);
          setSearchState('failed');
        });
    }, 350);
    return () => { cancelled = true; clearTimeout(searchTimerRef.current); };
  }, [query, retryTick]);

  useEffect(() => {
    // Load checklist from localStorage (only manually-toggled items)
    try {
      const raw = localStorage.getItem('trip_checklist');
      if (raw) setChecklist(JSON.parse(raw) as ChecklistItem[]);
    } catch { /* ignore */ }

    // Load Kuzmich tip
    fetch('/api/public/safety-status')
      .then(r => r.json())
      .then((d: unknown) => {
        if (
          typeof d === 'object' && d !== null &&
          'topTitle' in d && typeof (d as Record<string, unknown>).topTitle === 'string'
        ) {
          setKuzmichTip((d as Record<string, unknown>).topTitle as string);
        }
      })
      .catch(() => {});

    // Список маршрутов на вкладке планирования — та же очерёдность, что и в
    // поле (19.09). Выбранный дома маршрут завтра проходят ногами, значит и
    // здесь первым должно стоять то, чьей линии можно верить. «Популярными»
    // список не называем: популярность не считает ни эта очерёдность, ни
    // прежняя `recommended` (полнота карточки).
    fetch('/api/routes?limit=8&sort=navigable&kind=route')
      .then(r => r.json())
      .then((d: unknown) => {
        if (
          typeof d === 'object' && d !== null && 'success' in d &&
          (d as Record<string, unknown>).success === true &&
          Array.isArray((d as Record<string, unknown>).data)
        ) {
          const items = ((d as Record<string, unknown>).data as unknown[]).slice(0, 8).map(r => {
            if (typeof r !== 'object' || r === null) return null;
            const row = r as Record<string, unknown>;
            return {
              id: row.id as string,
              title: row.title as string,
              difficulty: (row.difficulty as string | null) ?? null,
              durationDays: row.durationDays != null ? Number(row.durationDays) : null,
              distanceKm: row.distanceKm != null ? Number(row.distanceKm) : null,
              imageUrl: typeof row.imageUrl === 'string' ? row.imageUrl : null,
              photoBy: photoAuthorOf(row.photoCredit),
            } satisfies RoutePreview;
          }).filter(Boolean) as RoutePreview[];
          setRoutes(items);
        }
      })
      .catch(() => {});
  }, []);

  function toggleItem(id: string) {
    // 'offline' can't be manually toggled — it's auto-computed
    if (id === 'offline') return;
    // maps — trigger download if not started yet (partial — добрать недостающее)
    if (id === 'maps') {
      if (mapsStatus === 'idle' || mapsStatus === 'error' || mapsStatus === 'partial') downloadMaps();
      return;
    }
    // mchs and emergency: explicit manual toggle; separate controls lead to the form and emergency block.
    // gear opens the checklist modal
    if (id === 'gear') {
      setShowGearModal(true);
      return;
    }
    setChecklist(prev => {
      const next = prev.map(item => item.id === id ? { ...item, done: !item.done } : item);
      try { localStorage.setItem('trip_checklist', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  function toggleGearItem(id: string) {
    setGearChecked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      try { localStorage.setItem('gear_checked', JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  }

  const doneCount = effectiveChecklist.filter(i => i.done).length;

  return (
    <main className="max-w-2xl mx-auto px-4 py-6 pb-32 space-y-6">
      {intro}
      {/* Kuzmich recommendation banner */}
      <div className="rounded-lg overflow-hidden"
        style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="relative h-40 bg-[var(--bg-hover)]">
          <Image
            src={photoSrc('/images/hero/bears-kurilskoye.jpg', 1280)}
            alt="Камчатка"
            fill
            // Единственный снимок первого экрана (аудит 27.11): без ленивой загрузки.
            priority
            sizes="(max-width: 640px) 100vw, 600px"
            className="object-cover"
          />
          <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, transparent 30%, rgba(0,0,0,0.75))' }} />
          <div className="absolute bottom-0 left-0 right-0 p-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-[var(--accent)] flex items-center justify-center"
                style={{ border: '2px solid rgba(255,255,255,0.6)' }}>
                <Bot size={18} strokeWidth={1.5} className="text-white" />
              </div>
              <div className="flex-1">
                <p className="text-xs text-white/60 mb-0.5">Кузьмич рекомендует:</p>
                <p className="text-sm font-medium text-white leading-snug">
                  {kuzmichTip ?? 'Планируйте маршрут заранее и проверьте готовность'}
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="p-4">
          {/* AI-конструктор маршрута (граф зон, живая доступность, погода,
              safety-гейты) — не /ai-assistant, это отдельный, более мощный движок */}
          <Link href="/planner"
            className="flex items-center justify-center gap-2 w-full py-3 rounded-xl font-semibold text-sm text-white transition-opacity hover:opacity-90"
            style={{ background: 'var(--accent)' }}>
            {PLANNER_NAME} <ChevronRight className="w-4 h-4" />
          </Link>
          {/* Конструктор открывается после входа (слово владельца 14.11 «6-3»):
              сказать это до нажатия, а не экраном входа после (21.11). */}
          <p className="text-xs text-center mt-2" style={{ color: 'var(--text-muted)' }}>
            Поездка по дням с турами операторов — после входа: план сохранится в личном кабинете.
          </p>
        </div>
      </div>

      {/* Поиск «куда» — до карты, а не на ней (владелец 13.09) */}
      <div className="rounded-lg p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <h2 className="font-bold text-[var(--text-primary)] mb-1">Куда хотите пойти?</h2>
        <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>
          Найдите место по названию — маршруты к нему покажутся здесь. Выбранный маршрут
          откроется на своей карте в «На маршруте».
        </p>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }} />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Авачинский, Толбачик, Налычево…"
            aria-label="Поиск маршрута по названию места"
            className="w-full pl-9 pr-3 py-3 rounded-xl text-sm min-h-[44px]"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
          />
        </div>

        {query.trim().length >= 2 && (
          <div className="mt-3">
            {searchState === 'searching' && (
              <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>Ищем…</p>
            )}
            {/* «Не смогли спросить» ≠ «нашли ноль»: отказ называется отказом и
                предлагает повтор, а не отправляет искать другое место. */}
            {searchState === 'failed' && (
              <div className="flex flex-col items-center gap-3 py-4">
                <p className="text-sm text-center" style={{ color: 'var(--warning)' }}>
                  Поиск не дошёл до сервера — проверьте связь. Это не значит, что маршрутов нет.
                </p>
                <button type="button" onClick={() => setRetryTick(t => t + 1)}
                  className="text-xs font-semibold px-4 py-2 rounded-lg min-h-[44px]"
                  style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}>
                  Повторить
                </button>
              </div>
            )}
            {searchState === 'done' && results.length === 0 && (
              <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>
                Ничего не нашлось — попробуйте другое название
              </p>
            )}
            {searchState === 'done' && results.length > 0 && (
              <div className="space-y-2">
                {results.map(r => <RouteSearchRow key={r.id} route={r} onNavigate={onStartTrail} />)}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Маршруты из каталога (не «популярные»: порядок — по роду линии, посещаемость
          не считается) — сразу под поиском, до чек-листа (21.11, разбор уходов:
          на телефоне они стояли за первым экраном, и без набора текста человек
          не видел ни одного маршрута). */}
      {routes.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-[var(--text-primary)]">Маршруты из каталога</h2>
            <Link href="/routes" className="text-sm text-[var(--ocean)] hover:underline flex items-center gap-0.5">
              Все маршруты <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: 'none' }}>
            {routes.map(route => <RouteCard key={route.id} route={route} onNavigate={onStartTrail} />)}
          </div>
        </div>
      )}

      {/* Checklist */}
      <div className="rounded-lg p-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
        <div className="flex items-center gap-4 mb-5">
          <ProgressRing done={doneCount} total={effectiveChecklist.length} />
          <div>
            <h2 className="font-bold text-[var(--text-primary)]">Готовность к походу</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {doneCount === effectiveChecklist.length ? 'Всё готово! Удачного похода.' : `Выполнено ${doneCount} из ${effectiveChecklist.length}`}
            </p>
          </div>
        </div>
        <PlanningNextStep items={effectiveChecklist} />
        {/* Полный план подготовки — вход в маршрутный экран семи доменов
            (FCN этап 4). Этот чек-лист остаётся быстрой механикой (карты,
            МЧС), доменная модель живёт в одном месте — lib/preparation. */}
        {hasActiveRoute && (() => {
          let rid: string | null = null;
          try { rid = localStorage.getItem('active_trail_route_id'); } catch { /* ssr/приват */ }
          return rid ? (
            <Link href={`/routes/${rid}/prepare`}
              className="flex items-center justify-between gap-2 px-3 py-3 rounded-xl mb-3 text-sm font-semibold"
              style={{
                background: 'color-mix(in srgb, var(--success) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--success) 22%, transparent)',
                color: 'var(--success)',
              }}>
              План подготовки к походу: 7 разделов
              <ChevronRight className="w-4 h-4 shrink-0" />
            </Link>
          ) : null;
        })()}
        <div className="space-y-1">
          {effectiveChecklist.map(item => {
            const isExternal = item.id === 'mchs' || item.id === 'emergency';
            const isDownloading = item.id === 'maps' && (mapsStatus === 'fetching-routes' || mapsStatus === 'caching-tiles');
            const showDownloadIcon = item.id === 'maps' && !item.done && mapsStatus !== 'caching-tiles' && mapsStatus !== 'fetching-routes';
            const mark = (
              <>
                <div className={item.done
                  ? 'w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors bg-[var(--success)]'
                  : 'w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors border-2 border-[var(--border)]'}>
                  {item.done && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                </div>
                <span className={item.done ? 'flex-1 text-sm line-through text-[var(--text-muted)]' : 'flex-1 text-sm text-[var(--text-primary)]'}>
                  {item.label}
                </span>
              </>
            );
            return (
              <div key={item.id}>
                {isExternal ? (
                  <div className="w-full flex items-center rounded-xl transition-colors hover:bg-[var(--bg-hover)]">
                    <button
                      type="button"
                      id={planningChecklistElementId(item.id)}
                      role="checkbox"
                      aria-checked={item.done}
                      onClick={() => toggleItem(item.id)}
                      className="flex-1 min-w-0 flex items-center gap-3 pl-3 py-3 rounded-xl text-left min-h-[44px]"
                    >
                      {mark}
                    </button>
                    {item.id === 'mchs' ? (
                      <a
                        href={MCHS_ONLINE_FORM_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Открыть форму регистрации МЧС (в новой вкладке)"
                        title="Открыть форму регистрации МЧС"
                        className="shrink-0 w-11 self-stretch min-h-[44px] flex items-center justify-end pr-3 rounded-xl"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[var(--ocean)] shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => emergencyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        aria-label="Перейти к блоку «Экстренная связь»"
                        title="Перейти к блоку «Экстренная связь»"
                        className="shrink-0 w-11 self-stretch min-h-[44px] flex items-center justify-end pr-3 rounded-xl"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[var(--ocean)] shrink-0" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    id={planningChecklistElementId(item.id)}
                    onClick={() => toggleItem(item.id)}
                    className="w-full flex items-center gap-3 px-3 py-3 rounded-xl transition-colors hover:bg-[var(--bg-hover)] text-left min-h-[44px]"
                  >
                    {mark}
                    {showDownloadIcon && (
                      <Download className="w-3.5 h-3.5 text-[var(--ocean)] shrink-0" />
                    )}
                    {isDownloading && (
                      <span className="text-[10px] text-[var(--accent)] font-medium shrink-0">{mapsProgress.percent}%</span>
                    )}
                  </button>
                )}
                {isDownloading && (
                  <div className="px-4 pb-2">
                    <div className="w-full h-1 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
                      <div className="h-1 rounded-full transition-all" style={{ background: 'var(--accent)', width: `${mapsProgress.percent}%` }} />
                    </div>
                    <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {mapsStatus === 'fetching-routes' ? 'Подготовка…' : `Скачивание ${mapsProgress.done} / ${mapsProgress.total} ${mapsProgress.unit}`}
                    </p>
                  </div>
                )}
                {item.id === 'maps' && mapsStatus === 'idle' && (
                  <p className="px-4 pb-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {REGIONS['avacha-group'].name}, ~{REGIONS['avacha-group'].mapMb} МБ. Другие районы — в{' '}
                    <Link href="/offline/manage" className="underline" style={{ color: 'var(--ocean)' }}>«Офлайн-картах»</Link>
                  </p>
                )}
                {item.id === 'maps' && mapsStatus === 'error' && mapsError && (
                  <p className="px-4 pb-2 text-[10px]" style={{ color: 'var(--danger)' }}>
                    Ошибка: {mapsError} — нажми ещё раз
                  </p>
                )}
                {/* Частичный пакет — не готовность: галочки нет, причина словами */}
                {item.id === 'maps' && mapsStatus === 'partial' && (
                  <p className="px-4 pb-2 text-[10px]" style={{ color: 'var(--warning)' }}>
                    Карта скачана не полностью — нажми ещё раз, пока есть связь
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Gear checklist modal */}
      {showGearModal && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(0,0,0,0.5)' }}
          onClick={() => setShowGearModal(false)}>
          <div className="rounded-t-2xl p-4 max-h-[80vh] overflow-y-auto"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-[var(--text-primary)] text-base">Проверка снаряжения</h3>
              <button onClick={() => setShowGearModal(false)}
                className="p-1.5 rounded-lg" style={{ background: 'var(--bg-hover)' }}>
                <X className="w-4 h-4 text-[var(--text-secondary)]" />
              </button>
            </div>
            {Object.entries(
              GEAR_LIST.reduce<Record<string, GearItem[]>>((acc, item) => {
                (acc[item.category] ??= []).push(item);
                return acc;
              }, {})
            ).map(([cat, items]) => (
              <div key={cat} className="mb-4">
                <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--text-muted)' }}>{cat}</p>
                <div className="space-y-1">
                  {items.map(gItem => (
                    <button key={gItem.id} onClick={() => toggleGearItem(gItem.id)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors hover:bg-[var(--bg-hover)] text-left">
                      <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        gearChecked.has(gItem.id) ? 'bg-[var(--success)]' : 'border-2 border-[var(--border)]'
                      }`}>
                        {gearChecked.has(gItem.id) && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                      </div>
                      <span className={`text-sm ${gearChecked.has(gItem.id) ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                        {gItem.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <button onClick={() => setShowGearModal(false)}
              className="w-full py-3 rounded-xl font-semibold text-sm mt-2 text-white transition-opacity hover:opacity-90"
              style={{ background: 'var(--accent)' }}>
              Готово ({gearChecked.size}/{GEAR_LIST.length})
            </button>
          </div>
        </div>
      )}

      {/* Safety alert shortcut */}
      <div ref={emergencyRef} className="flex items-center gap-3 p-4 rounded-xl"
        style={{ background: 'color-mix(in srgb, var(--danger) 8%, var(--bg-card))', border: '1px solid color-mix(in srgb, var(--danger) 20%, transparent)' }}>
        <AlertCircle className="w-5 h-5 shrink-0" style={{ color: 'var(--danger)' }} />
        <div className="flex-1">
          <p className="text-sm font-medium text-[var(--text-primary)]">Экстренная связь</p>
          <p className="text-xs text-[var(--text-secondary)]">Единый номер экстренных служб</p>
        </div>
        <EmergencyAction
          className="text-sm font-bold px-3 py-1.5 rounded-lg text-[var(--on-danger)]"
          style={{ background: 'var(--danger)' }}
          label="112"
        />
      </div>
    </main>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

interface PlanningClientProps {
  /** Видимый H1 и вводный текст страницы — серверной разметкой (page.tsx, 22.11). */
  intro?: ReactNode;
  /**
   * Адрес хранилища пакетов своей карты. Приходит с СЕРВЕРА (page.tsx),
   * а не из process.env здесь: `NEXT_PUBLIC_*` вшивается при сборке, а
   * сборка идёт внутри образа без переменных приложения Timeweb —
   * клиент получал пустую строку при верно заданной переменной
   * (разбор 01.09, см. шапку lib/map/pack-source.ts).
   */
  mapPackBaseUrl?: string | null;
}

export function PlanningClient({ mapPackBaseUrl = null, intro = null }: PlanningClientProps = {}) {
  const [tab, setTab] = useState<string>('planning');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      /**
       * `route` — какой именно маршрут открыть в поле (02.09).
       *
       * До этого ссылка с экрана подготовки вела просто в полевой режим, а
       * он поднимал ПОСЛЕДНИЙ активный маршрут из localStorage. Человек,
       * готовящийся к маршруту A, попадал на снаряжение и пакет маршрута B,
       * и заметить подмену можно было только по названию в приборной строке.
       * Полевой пакет при этом сохранялся бы не тот — а выясняется это уже
       * без связи.
       *
       * Пишется ДО setTab: полевая вкладка читает ключ в своём эффекте
       * монтирования, то есть строго позже этого.
       */
      const route = params.get('route');
      // Ссылка приходит откуда угодно — её могли переслать, сократить,
      // испортить. Полевой экран навигирует человека по маршруту, который
      // отсюда назначается, и подставлять в него что попало нельзя ни в
      // каком виде: id маршрута — UUID, и всё остальное не маршрут, а
      // строка (её потом ещё и подставили бы в адрес /api/routes/…).
      if (route && isUuid(route)) {
        try { localStorage.setItem('active_trail_route_id', route); } catch { /* приват-режим */ }
        funnelBeacon('tool_route_start', route);
      } else if (route) {
        // Не молчим: экран покажет ПРЕЖНИЙ маршрут, и человек должен иметь
        // возможность понять, почему открылось не то, что он ждал.
        console.error('[planning] маршрут из адреса не похож на id — оставлен прежний');
      }
      if (params.get('mode') === 'trail') setTab('trail');
    }
  }, []);

  /**
   * Смена таба обновляет URL. Раньше deep-link был односторонним:
   * ?mode=trail открывал полевой режим, но переключение руками URL не
   * трогало — «поделиться режимом» и перезагрузка возвращали не туда.
   * replaceState, не push: таб — не страница, спамить историю нечем.
   */
  function switchTab(next: 'planning' | 'trail') {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === 'trail') url.searchParams.set('mode', 'trail');
      else url.searchParams.delete('mode');
      window.history.replaceState(null, '', url.toString());
      window.dispatchEvent(new Event('vedar:planning-tab'));
    } catch { /* URL не обновился — не повод ломать переключение */ }
  }

  /**
   * Высота полосы вкладок — меряется, а не берётся числом.
   *
   * Полоса лежит ПОВЕРХ карты полевого экрана (карта — fixed inset-0 z-0), и
   * под ней оказывались контролы масштаба и атрибуция OpenStreetMap. Отступ
   * для карты равен высоте полосы, а высота зависит от шрифта и отступов
   * кнопок: вписанное число разошлось бы с ней при первой же правке вёрстки.
   */
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const [tabBarH, setTabBarH] = useState(0);
  useLayoutEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;
    // Низ полосы, а не её высота: без связи над ней встаёт строка «Офлайн» и
    // сдвигает её вниз — кнопки карты иначе снова заходили бы под полосу.
    const measure = () => {
      const r = el.getBoundingClientRect();
      setTabBarH(Math.max(r.height, r.bottom));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(document.body);
    return () => ro.disconnect();
  }, [tab]);

  useEffect(() => {
    if (tab !== 'trail') return;
    const prevHtml = document.documentElement.style.overscrollBehavior;
    const prevBody = document.body.style.overscrollBehavior;
    document.documentElement.style.overscrollBehavior = 'none';
    document.body.style.overscrollBehavior = 'none';
    return () => {
      document.documentElement.style.overscrollBehavior = prevHtml;
      document.body.style.overscrollBehavior = prevBody;
    };
  }, [tab]);

  function handleStartTrail(routeId: string) {
    // «Начать» по ДРУГОМУ маршруту — с начала; по тому же, что уже идёт, —
    // продолжение (прогресс старше суток всё равно не восстановится).
    try {
      if (localStorage.getItem('active_trail_route_id') !== routeId) clearWpProgress(localStorage, routeId);
    } catch { /* приват-режим */ }
    try { localStorage.setItem('active_trail_route_id', routeId); } catch { /* ignore */ }
    funnelBeacon('tool_route_start', routeId);
    switchTab('trail');
  }

  // На «На маршруте» в той же полосе стоят ещё знак Ведара и SOS. До 25.12
  // вкладки там не сжимались и выталкивали SOS за край: на экране 320 px от
  // кнопки в 75 px было видно 30, край срезался и на 360, и на 412. Место
  // уступают вкладки (min-w-0, обрезка подписи), SOS — никогда.
  const tabSize = tab === 'trail'
    ? 'min-w-0 flex items-center gap-2 px-1 min-[360px]:px-2 min-[384px]:px-3 sm:px-5 py-3 text-xs min-[384px]:text-sm'
    : 'min-w-0 flex items-center gap-2 px-3 min-[440px]:px-5 py-3 text-sm';
  const tabIcon = `w-4 h-4 shrink-0 hidden ${tab === 'trail' ? 'sm:block' : 'min-[400px]:block'}`;

  return (
    // Шапка сайта — position: fixed высотой var(--header-h) (64px + safe area):
    // в потоке её нет, и до 22.11 полоса вкладок липла на 56px (на 8px под
    // шапкой), а начало вкладки — видимый H1 «Подготовка к походу» — уезжало
    // под шапку и полосу. Отступ на высоту шапки и липкость ровно под ней.
    <div className={tab === 'trail'
        ? 'h-[100dvh] overflow-hidden overscroll-none flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]'
        : 'min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]'}
      style={tab === 'planning' ? { paddingTop: 'var(--header-h)' } : undefined}
      data-planning-root>
      {tab === 'planning' && <Header />}

      {/* Tab bar */}
      <div ref={tabBarRef} className="sticky z-40 shrink-0"
        style={{
          top: tab === 'planning' ? 'var(--header-bottom)' : 0,
          paddingTop: tab === 'trail' ? 'env(safe-area-inset-top)' : undefined,
          background: tab === 'trail' ? 'var(--bg-primary)' : 'var(--bg-card)',
          borderBottom: `1px solid ${tab === 'trail' ? 'var(--bg-card)' : 'var(--border)'}`,
        }}>
        <div role="tablist" aria-label="Режимы планирования и навигатора" className={`max-w-2xl mx-auto flex gap-0 ${tab === 'trail' ? 'pl-1 pr-2 min-[360px]:pr-4' : 'px-4'}`}>
          {/* Домой (владелец 26.09: «маленький косячок — нет домой»). На
              «На маршруте» нет ни общей шапки, ни нижнего меню — выйти с
              экрана было некуда, кроме кнопки браузера. Цель 44 px. */}
          {tab === 'trail' && (
            <Link href="/" aria-label="На главную" title="На главную"
              className="self-center shrink-0 flex items-center justify-center rounded-lg transition-colors duration-200"
              style={{ width: 44, height: 44, color: 'var(--text-secondary)' }}>
              {/* Знак Ведара вместо домика (02.10): тот же, что в шапке и на
                  иконке приложения, — и он же ведёт на главную. */}
              <Logo size={26} />
            </Link>
          )}
          <button
            role="tab"
            aria-selected={tab === 'planning'}
            onClick={() => switchTab('planning')}
            className={`${tabSize} font-medium whitespace-nowrap border-b-2 transition-colors ${
              tab === 'planning'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Navigation className={tabIcon} /> <span className="truncate">Планирование</span>
          </button>
          <button
            role="tab"
            aria-selected={tab === 'trail'}
            onClick={() => switchTab('trail')}
            className={`${tabSize} font-medium whitespace-nowrap border-b-2 transition-colors ${
              tab === 'trail'
                ? 'border-[var(--success)] text-[var(--success)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MapPin className={tabIcon} /> <span className="truncate">На маршруте</span>
          </button>
          {/* SOS на «На маршруте» — в полосе вкладок: общей шапки (где он
              стоит на каждом экране, #887) здесь нет, а плитка SOS в листе
              видна только в развёрнутом состоянии. Тот же общий компонент —
              копией поведения он не расходится. */}
          {tab === 'trail' && (
            <div className="ml-auto self-center shrink-0" data-field-sos>
              <EmergencyAction />
            </div>
          )}
        </div>
      </div>

      {tab === 'planning' && <PlanningTab onStartTrail={handleStartTrail} intro={intro} />}
      {tab === 'trail' && <OnTrailTab mapPackBaseUrl={mapPackBaseUrl} topInset={tabBarH} />}
    </div>
  );
}
