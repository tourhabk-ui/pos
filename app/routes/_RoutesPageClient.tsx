'use client';

import { pageContainer } from '@/lib/layout/page-width';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { replaceListUrl } from '@/lib/offline/replace-list-url';
import {
  Search, Map, LayoutGrid, SlidersHorizontal, X,
  ChevronDown,
  Flame, Droplets, Wind, Thermometer, Mountain, Waves, Anchor, TreePine, MapPin,
  Gem, Droplet, Navigation, Umbrella, Sailboat, Landmark, ScrollText, Tent,
} from 'lucide-react';
import RouteCard, { type RouteItem } from '@/components/routes/RouteCard';
import PlaceCatalogCard from '@/components/routes/PlaceCatalogCard';
import { ROUTE_FALLBACK_HEADING, ROUTE_FALLBACK_LIMIT, showRouteFallback } from '@/lib/search/place-route-fallback';
import ParksStrip from '@/components/routes/ParksStrip';
import CompactPagination from '@/components/routes/CompactPagination';
import ScrollFade from '@/components/routes/ScrollFade';
import type { ParkLite } from '@/lib/parks/list';
import { knownActivityLabel } from '@/lib/tours/labels';
import { PKC } from '@/lib/places/distance-to-city';
import CategoriesStrip from '@/components/routes/CategoriesStrip';
import type { CategoryLink } from '@/lib/routes/live-categories';
import { clampPage, rememberCatalogReturn, takeCatalogScroll } from '@/lib/routes/catalog-return';
import CatalogPagination from '@/components/routes/CatalogPagination';
import dynamic from 'next/dynamic';
import { Header } from '@/components/layout/Header';
import { MarkerType } from '@/components/shared/leaflet-types';
import { geolocationOnce } from '@/lib/geo/current-position';
import { ROUTE_PRICE_NOTE_RU } from '@/lib/routes/route-tour-price';
import { PlacesTravelerPartyCard } from '@/components/search/facets';
import { createEmptyFacetState, evaluateFacets, type FacetEvaluation, type FacetState } from '@/lib/search/facets';
import { PLACE_ACCESS_OPTIONS, type PlaceAccessMode } from '@/lib/search/places-facets';
import type { RoutePartyCounts, RoutePartyFilter } from '@/lib/search/routes-party';
import { VolcanoNow } from '@/components/routes/VolcanoNow';
import { VolcanoRouteCompare } from '@/components/routes/VolcanoRouteCompare';
import { ROUTES_VOLCANO_LEAD, ROUTES_VOLCANO_LINKS, ROUTES_VOLCANO_MORE, ROUTES_VOLCANO_SOURCES } from '@/lib/seo/routes-volcano-lead';

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), { ssr: false });

// Фильтр по типу активности (для маршрутов)
const ACTIVITIES = [
  { value: '',               label: 'Все' },
  { value: 'trekking',      label: 'Треккинг' },
  { value: 'fishing',       label: 'Рыбалка' },
  { value: 'bear_watching', label: 'Медведи' },
  { value: 'helicopter',    label: 'Вертолёт' },
  { value: 'thermal',       label: 'Термальные' },
  { value: 'boat_trip',     label: 'Море' },
  { value: 'snowmobile',    label: 'Снегоходы' },
  { value: 'jeep',          label: 'Джип' },
  { value: 'eco',           label: 'Экотуризм' },
  // Дайвинга, сёрфинга, культуры и фототура здесь нет: таких маршрутов в
  // каталоге ни одного (01.01), и кнопка открывала пустой список.
];

// Фильтр по типу локации (для мест)
const PLACE_TYPES: { value: string; label: string; Icon: React.ElementType }[] = [
  { value: '',           label: 'Все места',   Icon: MapPin },
  { value: 'volcano',    label: 'Вулканы',     Icon: Flame },
  { value: 'lake',       label: 'Озёра',       Icon: Droplets },
  { value: 'hot_spring', label: 'Термальные',  Icon: Thermometer },
  { value: 'geyser',     label: 'Гейзеры',     Icon: Wind },
  { value: 'mountain',   label: 'Горы',        Icon: Mountain },
  { value: 'river',      label: 'Реки',        Icon: Waves },
  { value: 'bay',        label: 'Бухты',       Icon: Anchor },
  { value: 'cape',       label: 'Мысы',        Icon: Navigation },
  { value: 'waterfall',  label: 'Водопады',    Icon: Droplet },
  { value: 'rock',       label: 'Скалы',       Icon: Gem },
  { value: 'forest',     label: 'Парки',       Icon: TreePine },
  { value: 'viewpoint',  label: 'Смотровые',   Icon: MapPin },
  { value: 'beach',      label: 'Пляжи',       Icon: Umbrella },
  { value: 'island',     label: 'Острова',     Icon: Sailboat },
  { value: 'museum',     label: 'Музеи',       Icon: Landmark },
  { value: 'historical', label: 'История',     Icon: ScrollText },
  { value: 'ethnic',     label: 'Этнокультура', Icon: Tent },
];

// Четыре фильтра чистого каталога /places (макет Эскиза v2, 12.12): типы из
// данных (location_type), сервер фильтрует точным совпадением. «Термальные» —
// именно hot_spring: гейзеры — отдельный тип и в этот фильтр не входят.
const PLACE_CLEAN_FILTERS: { value: string; label: string }[] = [
  { value: '',           label: 'Все места' },
  { value: 'volcano',    label: 'Вулканы' },
  { value: 'lake',       label: 'Озёра' },
  { value: 'hot_spring', label: 'Термальные' },
];

// Цвета маркеров на карте по location_type
// Модульная константа: инлайн-литерал center пересоздавал LeafletMap на каждом рендере
const MAP_CENTER: [number, number] = [53.0, 158.7];

const LOCATION_COLORS: Record<string, string> = {
  volcano:    'orange',
  geyser:     'green',
  hot_spring: 'red',
  lake:       'lightBlue',
  mountain:   'darkBlue',
  river:      'teal',
  bay:        'darkCyan',
  waterfall:  'blue',
  cape:       'gray',
  island:     'purple',
  rock:       'brown',
  forest:     'darkGreen',
  beach:      'orange',
  viewpoint:  'cyan',
  museum:     'purple',
  historical: 'brown',
  ethnic:     'orange',
  other:      'gray',
};

// «Цена тура» из сортировки убрана (13.12): у маршрутов цен нет, а выбор
// «дешевле/дороже» ничего не упорядочивал. Вместо неё — длина и сложность
// (lib/routes/catalog-query: length_*, difficulty_*); маршрут без записанного
// значения идёт в конец при любом направлении. Для мест — только общие виды.
const SORT_OPTIONS: { value: SortValue; label: string; routesOnly?: boolean }[] = [
  { value: 'recommended',     label: 'Рекомендуемые' },
  { value: 'with_tours',      label: 'Сначала с турами' },
  { value: 'title',           label: 'А — Я' },
  { value: 'length_asc',      label: 'По длине: короче',      routesOnly: true },
  { value: 'length_desc',     label: 'По длине: длиннее',     routesOnly: true },
  { value: 'difficulty_asc',  label: 'По сложности: проще',   routesOnly: true },
  { value: 'difficulty_desc', label: 'По сложности: сложнее', routesOnly: true },
  { value: 'recent',          label: 'Новые' },
];
// Цена маршрута — самая низкая цена его тура за человека (слово владельца
// 18.11 «1», lib/routes/route-tour-price). До 17.11 и сортировка, и фильтр
// брали число со статьи-источника без тура за ним. Цена — только кнопка
// туриста с подписью (правило 1в): подпись — ROUTE_PRICE_NOTE_RU.

const NEAR_PK = PKC;
const NEAR_OPTIONS = [
  { value: '',    label: 'Неважно' },
  { value: '50',  label: 'до 50 км' },
  { value: '100', label: 'до 100 км' },
  { value: '200', label: 'до 200 км' },
];

const DIFFICULTY_OPTIONS = [
  { value: '',       label: 'Любая' },
  { value: 'easy',   label: 'Лёгкая' },
  { value: 'medium', label: 'Средняя' },
  { value: 'hard',   label: 'Сложная' },
];

const PRICE_RANGES = [
  { value: '',             label: 'Любая',              min: undefined, max: undefined },
  { value: '0-5000',       label: 'до 5 000 ₽',         min: 0,         max: 5000 },
  { value: '5000-25000',   label: '5 000 — 25 000 ₽',   min: 5000,      max: 25000 },
  { value: '25000-100000', label: '25 000 — 100 000 ₽', min: 25000,     max: 100000 },
  { value: '100000',       label: 'от 100 000 ₽',       min: 100000,    max: undefined },
];

const LIMIT = 24;

interface RoutesResponse {
  success: boolean;
  data: RouteItem[];
  meta: { total: number; page: number; pages: number; withToursCount?: number; party?: RoutePartyCounts };
}

interface MapRoute {
  id: string;
  title: string;
  locationType: string | null;
  lat: number;
  lng: number;
}

/** Порядок, допустимый для этого вида: «по длине» и «по сложности» — только у маршрутов. */
function sortForKind(sort: SortValue, kind: KindValue): SortValue {
  return kind === 'place' && SORT_OPTIONS.some(o => o.value === sort && o.routesOnly) ? 'recommended' : sort;
}

type SortValue      = 'title' | 'recent' | 'recommended' | 'with_tours' | 'length_asc' | 'length_desc' | 'difficulty_asc' | 'difficulty_desc';
type DifficultyValue = '' | 'easy' | 'medium' | 'hard';
type KindValue      = 'place' | 'route';

// heading — H1 раздела. Было одно слово «Камчатка» на /places и /routes
// сразу: заголовок не говорил, что на странице, и совпадал у двух разделов
// (аудит SEO 29.09, вечер).
const KIND_TABS: { value: KindValue; label: string; desc: string; heading: string }[] = [
  { value: 'route', label: 'Маршруты', desc: 'пеших и автомобильных маршрутов', heading: 'Маршруты к вулканам, источникам и озёрам Камчатки' },
  { value: 'place', label: 'Места',    desc: 'природных мест и достопримечательностей', heading: 'Места Камчатки' },
];

interface RoutesPageClientProps {
  /** Первый рендер приходит с сервера (SEO): данные, снятые RSC-страницей. */
  initialItems: RouteItem[];
  initialMeta: { total: number; pages: number; withToursCount?: number; party?: RoutePartyCounts };
  initialError: boolean;
  /** Ключ фильтров серверного рендера — чтобы не дублировать fetch на маунте. */
  initialKey: string;
  /**
   * Заблокировать вид (места/маршруты) без переключателя — для отдельных
   * разделов /places и /routes. Если задан, kind фиксирован и таб скрыт.
   */
  lockedKind?: KindValue;
  /**
   * Блок «Туры по запросу» (аудит П7): серверный компонент, который
   * RSC-страница /routes рисует при непустом q. Клиент только ставит его
   * над вкладками — сам туры не ищет.
   */
  toursSlot?: React.ReactNode;
  /** Парки с сервера — ссылками в первом HTML; `null` — сервер не прочитал. */
  initialParks?: ParkLite[] | null;
  /** Живые категории с сервера (/routes/<slug>); `null` — не прочитал. */
  initialCategories?: CategoryLink[] | null;
  /**
   * Страница, которую сервер отрисовал на самом деле: запросили седьмую из
   * пяти — отдана пятая, и клиент обязан начать с неё, а не с номера из
   * адреса (lib/routes/catalog-return, clampPage).
   */
  initialPage?: number;
  /** Вкладка «Места», мест по запросу нет: маршруты по тому же запросу с сервера. */
  initialRouteFallback?: RouteItem[];
  /** «Кто и как едет» из адреса, как его прочитал сервер (#4592). */
  initialParty?: RoutePartyFilter;
  /** Живая обстановка у вулканов из ответа под списком: фраза по slug места. */
  volcanoNow?: Readonly<Record<string, string>>;
}

/**
 * «Кто и как едет» на /routes (#4592) рисуется той же карточкой, что на
 * /places. Карточка читает FacetState и FacetEvaluation, поэтому выбор и
 * серверные счётчики перекладываются в эту форму.
 */
function partyToFacetState(party: RoutePartyFilter): FacetState {
  const state = createEmptyFacetState();
  state.booleans.self_guided = party.selfGuided;
  state.booleans.kids = party.kids;
  state.multi.access = [...party.access];
  return state;
}

function partyEvaluation(counts: RoutePartyCounts): FacetEvaluation<unknown> {
  return {
    filtered: [],
    optionCounts: {},
    resolvedOptions: {
      access: PLACE_ACCESS_OPTIONS.map((o) => ({ value: o.value, label: o.label, count: counts.access[o.value] ?? 0 })),
    },
    booleanCounts: { self_guided: counts.selfGuided, kids: counts.kids },
    excludeCounts: {},
    activeCount: 0,
    chips: [],
  };
}

export default function RoutesPageClient({ initialItems, initialMeta, initialError, initialKey, lockedKind, toursSlot, initialParks = null, initialCategories = null, initialPage, initialRouteFallback = [], initialParty, volcanoNow = {} }: RoutesPageClientProps) {
  const router       = useRouter();
  const searchParams = useSearchParams();

  const [view, setView] = useState<'grid' | 'map'>('grid');
  const [kind, setKind] = useState<KindValue>(() => {
    if (lockedKind) return lockedKind;
    const k = searchParams.get('kind');
    // Умолчание — маршруты, как и на сервере (app/routes/page.tsx, #1780).
    return (k === 'place' || k === 'route') ? k : 'route';
  });
  const [query,        setQuery]        = useState(searchParams.get('q') ?? '');
  const [activityType, setActivityType] = useState(searchParams.get('activity_type') ?? '');
  const [locationType, setLocationType] = useState(searchParams.get('location_type') ?? '');
  const [hasTours,     setHasTours]     = useState(() => {
    const v = searchParams.get('has_tours');
    return v === '1' || v === 'true';
  });
  // Сортировка, цена и радиус — тоже из адреса (возврат из карточки 01.10):
  // пока они жили только в состоянии, кнопка «назад» их теряла, и турист
  // возвращался в другой список. Неизвестное значение — умолчание.
  const [sort,         setSort]         = useState<SortValue>(() => {
    const v = searchParams.get('sort');
    const known = SORT_OPTIONS.some(o => o.value === v) ? (v as SortValue) : 'recommended';
    // Список мест не знает «по длине» и «по сложности»: такой порядок из
    // адреса — «Рекомендуемые», как и показывает выбор (Bugbot 13.12).
    return sortForKind(known, kind);
  });
  // Сложность читается из URL, а не начинается с пустой. Клиент её туда ПИСАЛ
  // (см. params.set('difficulty', …) ниже), но при перезагрузке или переходе по
  // ссылке терял: фильтр был виден в адресе и не действовал. Чипы главной
  // («Первый раз» → difficulty=easy) без этого вели бы в общую выдачу.
  const [difficulty,   setDifficulty]   = useState<DifficultyValue>(() => {
    const d = searchParams.get('difficulty');
    return (d === 'easy' || d === 'medium' || d === 'hard') ? d : '';
  });
  const [priceRange,   setPriceRange]   = useState(() => {
    const v = searchParams.get('price') ?? '';
    return PRICE_RANGES.some(r => r.value === v) ? v : '';
  });
  // Фильтр «Рядом»: радиус от якоря. Якорь — позиция туриста (геолокация по
  // явному выбору радиуса), при отказе — честно Петропавловск.
  // «Кто и как едет» (#4592): сервер уже отобрал по этим параметрам.
  const [party, setParty] = useState<RoutePartyFilter>(() => initialParty ?? {
    selfGuided: ['1', 'true'].includes(searchParams.get('self_guided') ?? ''),
    kids: ['1', 'true'].includes(searchParams.get('kids') ?? ''),
    access: (searchParams.get('access') ?? '').split(',').filter((v): v is PlaceAccessMode => PLACE_ACCESS_OPTIONS.some(o => o.value === v)),
  });
  const partyActiveCount = kind === 'route'
    ? (party.selfGuided ? 1 : 0) + (party.kids ? 1 : 0) + (party.access.length > 0 ? 1 : 0)
    : 0;
  const [nearRadius,   setNearRadius]   = useState(() => {
    const v = searchParams.get('radius') ?? '';
    return NEAR_OPTIONS.some(o => o.value === v) ? v : '';
  });
  const [nearAnchor,   setNearAnchor]   = useState<{ lat: number; lng: number }>(NEAR_PK);
  const [nearLabel,    setNearLabel]    = useState('от Петропавловска');
  const geoRequestedRef = useRef(false);
  const [page,         setPage]         = useState(() => {
    // Сервер уже ужал номер до существующей страницы — начинаем с неё.
    if (initialPage != null && Number.isFinite(initialPage) && initialPage >= 1) return initialPage;
    // Deep-link на страницу пагинации должен работать и для SSR, и для клиента.
    const p = parseInt(searchParams.get('page') ?? '1', 10);
    return Number.isFinite(p) && p >= 1 ? p : 1;
  });
  const [showFilters,  setShowFilters]  = useState(false);

  const [routes,    setRoutes]    = useState<RouteItem[]>(initialItems);
  const [meta,      setMeta]      = useState({
    total: initialMeta.total,
    pages: initialMeta.pages,
    withToursCount: initialMeta.withToursCount ?? 0,
    party: initialMeta.party,
  });
  // Для каких фильтров посчитан итог в meta. Пока ответ не пришёл, под новым
  // набором стоит «…», а не число прежнего. Цену и радиус сервер в первом
  // рендере не считает: с ними в адресе итог ждёт запроса клиента.
  const countKey = JSON.stringify([
    kind, query.trim(), kind === 'route' ? activityType : locationType, difficulty,
    kind === 'route' ? priceRange : '', nearRadius ? [nearRadius, nearAnchor.lat, nearAnchor.lng] : null,
    hasTours, kind === 'route' ? [party.selfGuided, party.kids, party.access] : null,
  ]);
  const [countedKey, setCountedKey] = useState<string | null>(() => (initialError || (kind === 'route' && priceRange) || nearRadius ? null : countKey));
  // Сбой тоже принадлежит своему набору: прежний отказ не ответ новому запросу.
  const [failedKey, setFailedKey] = useState<string | null>(() => (initialError ? countKey : null));
  const fetchSeqRef = useRef(0);
  const [loading,   setLoading]   = useState(false);
  const [dbError,   setDbError]   = useState(initialError);
  // Вкладка «Места» без мест по запросу — маршруты по тому же запросу
  // (владелец 21.11). Первый экран — с сервера, дальше — запросом при смене q.
  const [routeFallback, setRouteFallback] = useState<RouteItem[]>(initialRouteFallback);
  const routeFallbackQ = useRef<string>(initialRouteFallback.length > 0 ? (searchParams.get('q') ?? '') : '');
  const [mapRoutes, setMapRoutes] = useState<MapRoute[]>([]);
  const [mapLoading, setMapLoading] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Пока не «потрачен» — первый эффект с совпадающим ключом не рефетчит
  // (данные уже отрендерены сервером; иначе мигание и лишний запрос на вход).
  const initialKeyRef = useRef<string | null>(initialError ? null : initialKey);

  // For routes: difficulty + price filters; for places: only difficulty
  const activeFiltersCount = kind === 'place'
    ? [difficulty, nearRadius].filter(Boolean).length
    : [difficulty, priceRange, nearRadius].filter(Boolean).length + partyActiveCount;

  const getPriceParams = useCallback(() => {
    const range = PRICE_RANGES.find(r => r.value === priceRange);
    return { price_min: range?.min, price_max: range?.max };
  }, [priceRange]);

  // Выбор радиуса «Рядом» — явное действие туриста, здесь можно спросить
  // геолокацию (один раз). Отказ/ошибка — молча остаёмся на Петропавловске.
  const selectNearRadius = useCallback((value: string) => {
    setNearRadius(value);
    setPage(1);
    if (!value || geoRequestedRef.current) return;
    const geo = geolocationOnce();
    if (!geo) return;
    geoRequestedRef.current = true;
    geo.getCurrentPosition(
      (pos) => {
        setNearAnchor({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setNearLabel('от вас');
      },
      () => { /* отказ — якорь ПК */ },
      { maximumAge: 60_000, timeout: 10_000 },
    );
  }, []);

  // ── Fetch grid ───────────────────────────────────────────────
  const fetchRoutes = useCallback(async (
    q: string, act: string, locType: string, pg: number, srt: string,
    diff: string, k: KindValue, price_min?: number, price_max?: number,
    near?: { lat: number; lng: number; radiusKm: number },
    onlyWithTours?: boolean,
    partyFilter?: RoutePartyFilter,
    key?: string,
  ) => {
    // Отвечает только последний запрос: опоздавший ответ прежнего набора не
    // ложится поверх нового — ни числом, ни списком.
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    const params = new URLSearchParams({ page: String(pg), limit: String(LIMIT), sort: srt, kind: k });
    if (q)                   params.set('q', q);
    if (k === 'route' && act) params.set('activity_type', act);
    if (k === 'place' && locType) params.set('location_type', locType);
    if (diff)                params.set('difficulty', diff);
    if (onlyWithTours)       params.set('has_tours', '1');
    // В списке маршрутов статей-посёлков нет (excludeArticleTwinsSql).
    if (k === 'route')       params.set('exclude_articles', 'true');
    if (k === 'route') {
      if (price_min != null) params.set('price_min', String(price_min));
      if (price_max != null) params.set('price_max', String(price_max));
    }
    if (near) {
      params.set('near_lat', String(near.lat));
      params.set('near_lng', String(near.lng));
      params.set('radius_km', String(near.radiusKm));
    }
    if (k === 'route' && partyFilter) {
      if (partyFilter.selfGuided) params.set('self_guided', '1');
      if (partyFilter.kids) params.set('kids', '1');
      if (partyFilter.access.length > 0) params.set('access', partyFilter.access.join(','));
    }
    try {
      const res  = await fetch(`/api/routes?${params}`);
      const json: RoutesResponse = await res.json();
      if (seq !== fetchSeqRef.current) return;
      if (json.success) {
        setMeta({
          total: json.meta.total,
          pages: json.meta.pages,
          withToursCount: json.meta.withToursCount ?? 0,
          party: json.meta.party,
        });
        setCountedKey(key ?? null);
        setDbError(false);
        // Страницы с таким номером больше нет (фильтр сузил выдачу, пока
        // карточка была открыта) — показываем последнюю существующую, а не
        // первую и не пустую. Смена номера сама запросит её.
        const last = clampPage(pg, json.meta.pages);
        if (last !== pg) {
          setPage(last);
        } else {
          setRoutes(json.data);
        }
      } else {
        setFailedKey(key ?? null);
        setDbError(true);
      }
    } catch {
      if (seq !== fetchSeqRef.current) return;
      setFailedKey(key ?? null);
      setDbError(true);
    }
    setLoading(false);
  }, []);

  // ── Маршруты, когда мест по запросу нет ─────────────────────
  const fallbackOn = showRouteFallback({ kind, query, placesCount: routes.length, loading, error: dbError });
  useEffect(() => {
    if (!fallbackOn) return;
    const q = query.trim();
    if (routeFallbackQ.current === q) return;
    routeFallbackQ.current = q;
    setRouteFallback([]);
    let cancelled = false;
    const params = new URLSearchParams({ page: '1', limit: String(ROUTE_FALLBACK_LIMIT), sort: 'recommended', kind: 'route', q, exclude_articles: 'true' });
    fetch(`/api/routes?${params}`)
      .then((r) => r.json() as Promise<RoutesResponse>)
      .then((json) => { if (!cancelled) setRouteFallback(json.success ? json.data : []); })
      .catch(() => { if (!cancelled) setRouteFallback([]); });
    return () => { cancelled = true; };
  }, [fallbackOn, query]);

  // ── Fetch map pins ───────────────────────────────────────────
  const fetchMapRoutes = useCallback(async () => {
    setMapLoading(true);
    const params = new URLSearchParams({ limit: '500', hasCoords: 'true', kind });
    if (kind === 'route' && activityType) params.set('activity_type', activityType);
    if (kind === 'place' && locationType) params.set('location_type', locationType);
    if (query)      params.set('q', query);
    if (difficulty) params.set('difficulty', difficulty);
    if (hasTours)   params.set('has_tours', '1');
    if (kind === 'route') params.set('exclude_articles', 'true');
    if (nearRadius) {
      params.set('near_lat', String(nearAnchor.lat));
      params.set('near_lng', String(nearAnchor.lng));
      params.set('radius_km', nearRadius);
    }
    if (kind === 'route') {
      if (party.selfGuided) params.set('self_guided', '1');
      if (party.kids) params.set('kids', '1');
      if (party.access.length > 0) params.set('access', party.access.join(','));
    }
    try {
      const res  = await fetch(`/api/routes?${params}`);
      const json: RoutesResponse = await res.json();
      if (json.success) {
        setMapRoutes(
          (json.data as (RouteItem & { lat: number; lng: number; locationType: string | null })[])
            .filter(r => r.lat != null && r.lng != null)
            .map(r => ({ id: r.id, title: r.title, locationType: r.locationType ?? null, lat: r.lat, lng: r.lng }))
        );
      }
    } catch { /* silent */ }
    setMapLoading(false);
  }, [activityType, locationType, query, difficulty, hasTours, kind, nearRadius, nearAnchor, party]);

  // ── Trigger grid fetch ───────────────────────────────────────
  useEffect(() => {
    // Тот же формат ключа, что собирает RSC-страница: если фильтры не менялись
    // с серверного рендера — данные уже на экране, рефетч не нужен.
    if (initialKeyRef.current !== null) {
      const currentKey = JSON.stringify({
        kind,
        q: query,
        activityType: kind === 'route' ? activityType : '',
        locationType: kind === 'place' ? locationType : '',
        page,
        sort,
        difficulty,
        priceRange,
        radius: nearRadius,
        hasTours,
        selfGuided: kind === 'route' ? party.selfGuided : false,
        kids: kind === 'route' ? party.kids : false,
        access: kind === 'route' ? party.access.join(',') : '',
      });
      const matched = initialKeyRef.current === currentKey;
      initialKeyRef.current = null;
      if (matched) return;
    }
    const { price_min, price_max } = getPriceParams();
    const near = nearRadius
      ? { lat: nearAnchor.lat, lng: nearAnchor.lng, radiusKm: Number(nearRadius) }
      : undefined;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      fetchRoutes(query, activityType, locationType, page, sort, difficulty, kind, price_min, price_max, near, hasTours, party, countKey);
    }, query ? 300 : 0);
  }, [countKey, query, activityType, locationType, page, sort, difficulty, priceRange, kind, nearRadius, nearAnchor, hasTours, fetchRoutes, getPriceParams, party]);

  useEffect(() => {
    if (view === 'map') fetchMapRoutes();
  }, [view, fetchMapRoutes]);

  // ── Sync URL ─────────────────────────────────────────────────
  // Раздел /places живёт по своему адресу: прежде клиент переписывал его
  // в /routes?kind=place, и ссылки пагинации вели туда же (аудит 01.10).
  const basePath = lockedKind === 'place' ? '/places' : '/routes';
  // Адрес списка — ОДИН сборщик для строки браузера, ссылок пагинации и
  // записи возврата из карточки: три копии уже расходились (сложность
  // читалась из адреса, но в него не писалась). Фильтры в адресе — чтобы
  // системная кнопка «назад» вернула тот же список, а не похожий.
  const listUrl = useCallback((pg: number) => {
    const p = new URLSearchParams();
    if (!lockedKind && kind !== 'route') p.set('kind', kind);
    if (query)             p.set('q', query);
    if (kind === 'route' && activityType) p.set('activity_type', activityType);
    if (kind === 'place' && locationType) p.set('location_type', locationType);
    if (difficulty)        p.set('difficulty', difficulty);
    if (kind === 'route' && priceRange) p.set('price', priceRange);
    if (nearRadius)        p.set('radius', nearRadius);
    if (hasTours)          p.set('has_tours', '1');
    if (kind === 'route' && party.selfGuided) p.set('self_guided', '1');
    if (kind === 'route' && party.kids) p.set('kids', '1');
    if (kind === 'route' && party.access.length > 0) p.set('access', party.access.join(','));
    if (sort !== 'recommended') p.set('sort', sort);
    if (pg > 1)            p.set('page', String(pg));
    return `${basePath}${p.size ? '?' + p : ''}`;
  }, [lockedKind, kind, query, activityType, locationType, difficulty, priceRange, nearRadius, hasTours, sort, basePath, party]);

  useEffect(() => {
    replaceListUrl(router, listUrl(page));
  }, [listUrl, page, router]);

  // Возврат из карточки: прокрутка списка восстанавливается после отрисовки
  // страницы — скелет `loading.tsx` короче списка, и браузерное восстановление
  // до него не дотягивалось. Запись одноразовая и только для того же адреса.
  useEffect(() => {
    const y = takeCatalogScroll(listUrl(page));
    if (y == null) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => window.scrollTo(0, y));
    });
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    // Только на монтировании: позже прокрутку меняет сам турист.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Уход в карточку из сетки: запомнить адрес списка и прокрутку. Перехват на
  // контейнере, а не в RouteCard — карточка общая и про каталог знать не должна.
  const rememberBeforeCard = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') ?? '';
    if (!/^\/(routes|places)\/./.test(href)) return;
    rememberCatalogReturn(listUrl(page), window.scrollY);
  }, [listUrl, page]);

  // Включённый тип виден сразу: лента подкручивается к его кнопке, страница
  // стоит. На время поиска ленты нет, после очистки она рисуется заново.
  const typeStripRef = useRef<HTMLDivElement>(null);
  const stripShown = query.trim().length === 0;
  useEffect(() => {
    const strip = typeStripRef.current;
    if (!strip || !(kind === 'place' ? locationType : activityType)) return;
    const on = strip.querySelector<HTMLElement>('button[aria-pressed="true"]:not([data-testid="filter-has-tours"])');
    if (on) strip.scrollLeft = Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2);
  }, [kind, locationType, activityType, stripShown]);

  const resetFilters = () => { setDifficulty(''); setPriceRange(''); setNearRadius(''); setHasTours(false); setParty({ selfGuided: false, kids: false, access: [] }); setPage(1); };

  const retryFetch = () => {
    const { price_min, price_max } = getPriceParams();
    const near = nearRadius ? { lat: nearAnchor.lat, lng: nearAnchor.lng, radiusKm: Number(nearRadius) } : undefined;
    fetchRoutes(query, activityType, locationType, page, sort, difficulty, kind, price_min, price_max, near, hasTours, party, countKey);
  };

  // Href страницы пагинации — зеркало URL-sync выше. Реальные ссылки нужны
  // ботам (Google не кликает JS-кнопки); клик человека перехватываем и
  // остаёмся в SPA-режиме без перезагрузки.
  const pageHref = listUrl;

  const handleKindChange = (k: KindValue) => {
    setKind(k);
    setSort(prev => sortForKind(prev, k));
    setPage(1);
    setActivityType('');
    setLocationType('');
    resetFilters();
  };

  // useMemo обязателен: LeafletMap пересоздаёт карту при смене identity
  // markers — без мемоизации любой ре-рендер страницы сбрасывал карту.
  const mapMarkers = useMemo(() => mapRoutes.map(r => ({
    coords:      [r.lat, r.lng] as [number, number],
    title:       r.title,
    description: r.locationType ?? '',
    color:       LOCATION_COLORS[r.locationType ?? 'other'] ?? 'blue',
    href:        kind === 'place' ? `/places/${r.id}` : `/routes/${r.id}`,
    type:        MarkerType.TOUR,
    category:    r.locationType ?? 'other',
  })), [mapRoutes, kind]);

  const searchPlaceholder = kind === 'place' ? 'Поиск мест…' : 'Поиск маршрутов…';
  /*
   * Пока человек ищет, страница — выдача, а не витрина разделов (владелец
   * 12.10, снимок с телефона: «если я хочу прочесть про место озеро
   * Толмачёва, оно не очень удобно находится» — найденная карточка стояла
   * ниже парков, категорий и чипов типов, двумя экранами под строкой
   * поиска). Строка поиска стоит первой всегда; полосы парков и категорий
   * и чипы типов — навигация по разделам — при непустом запросе не рисуются:
   * за строкой сразу туры по запросу и найденные места.
   */
  const searching = query.trim().length > 0;
  // Чистый каталог мест (макет Эскиза v2): плоская шапка, 4 фильтра, карточки
  // одной ссылкой, без панели поиска/сортировки/карты. Маршруты — прежние.
  const clean = lockedKind === 'place';
  // Чистый каталог маршрутов (13.12, по образцу /places): плоская шапка --header-bg
  // с «SOS · 112», короткий верх, элементы управления по 44 px. Абзац с
  // источниками KVERT ушёл с первого экрана вниз страницы. Вкладка «Места»
  // на /routes?kind=place остаётся прежней.
  const cleanRoutes = kind === 'route';
  const flat = clean || cleanRoutes;
  const ctlH = cleanRoutes ? 'h-11' : 'h-9';

  // Число под заголовком — итог выборки. Пока включён тип, подпись «55 природных
  // мест и достопримечательностей» читалась как весь каталог, а кнопка типа была
  // за краем ленты (владелец 01.01: «а почему мест всего 55 и туры для 9?»).
  // Названы все включённые фильтры, не только тип: «54 природных мест» при
  // «С турами» — та же неправда. «Показать все» снимает всё, что сужает список.
  const filterNames = [
    kind === 'place'
      ? (locationType ? PLACE_TYPES.find(t => t.value === locationType)?.label ?? 'тип места' : null)
      : (activityType ? ACTIVITIES.find(a => a.value === activityType)?.label ?? knownActivityLabel(activityType) ?? 'занятие' : null),
    hasTours ? 'С турами' : null,
    difficulty ? DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label ?? 'сложность' : null,
    kind === 'route' && priceRange ? PRICE_RANGES.find(r => r.value === priceRange)?.label ?? 'цена' : null,
    nearRadius ? NEAR_OPTIONS.find(o => o.value === nearRadius)?.label ?? 'рядом' : null,
    partyActiveCount > 0 ? 'кто и как едет' : null,
  ].filter((n): n is string => n !== null);
  const filterName = filterNames.length > 0 ? filterNames.map(n => `«${n}»`).join(', ') : null;
  const filterLead = filterNames.length > 1 ? 'Включены фильтры' : 'Включён фильтр';
  const counted = countedKey === countKey;
  const totalText = counted ? meta.total.toLocaleString('ru-RU') : dbError && failedKey === countKey ? '—' : '…';
  const showAllButton = filterName ? (
    <button
      type="button"
      onClick={() => { setQuery(''); setLocationType(''); setActivityType(''); resetFilters(); }}
      className="mt-1 inline-flex h-11 items-center gap-1.5 text-sm font-semibold text-[var(--accent)]"
    >
      <X className="h-4 w-4" aria-hidden="true" />
      {kind === 'place' ? 'Показать все места' : 'Показать все маршруты'}
    </button>
  ) : null;

  return (
    <>
      <Header flat={flat} />
      {/*
        Боковые поля 14.09. `ds-page` даёт фон, минимальную высоту и отступ
        под шапку — и НИ ОДНОГО бокового отступа (см. globals.css). Каталог
        на них рассчитывал: заголовок «Камчатка» и счётчик мест стояли
        вплотную к краю экрана и обрезались на телефоне — владелец прислал
        снимок, где у числа мест срезаны первые цифры.

        Отступ ставится здесь, а не в `ds-page`: утилита используется в
        полусотне мест, и половина из них добавляет свой `px-*` или
        `max-w-*` — правка в утилите удвоила бы поля там и сломала
        полноширинные экраны.
      */}
      <main className={flat ? 'ds-page pb-10 pt-[calc(env(safe-area-inset-top,0px)+52px)]' : 'ds-page pt-20 pb-10'}>
      {cleanRoutes && (
        <div className="border-b border-[var(--border)] bg-[var(--bg-card)]" data-routes-top>
          <div className={pageContainer('showcase') + ' pb-3.5 pt-4'}>
            <h1 className="text-2xl font-bold leading-[1.2] tracking-[-0.3px] text-[var(--text-primary)]">
              {KIND_TABS.find(t => t.value === 'route')?.heading}
            </h1>
            <p className="mt-1.5 text-sm leading-[1.45] text-[var(--text-secondary)] tabular-nums">
              {filterName
                ? <>{filterLead} {filterName}: {totalText}</>
                : <>{totalText} {KIND_TABS.find(t => t.value === 'route')?.desc}</>}
              {counted && meta.withToursCount > 0 && !hasTours && <> · для {meta.withToursCount.toLocaleString('ru-RU')} есть туры</>}
            </p>
            {showAllButton}
          </div>
        </div>
      )}
      {clean && (
        <div className="border-b border-[var(--border)] bg-[var(--bg-card)]" data-places-top>
          <div className={pageContainer('showcase') + ' pb-3.5 pt-4'}>
            <h1 className="text-2xl font-bold leading-[1.2] tracking-[-0.3px] text-[var(--text-primary)]">
              {KIND_TABS.find(t => t.value === 'place')?.heading}
            </h1>
            <p className="mt-1.5 text-sm leading-[1.45] text-[var(--text-secondary)] tabular-nums">
              {totalText} мест: вулканы, озёра, источники и бухты.
              {counted && meta.withToursCount > 0 && <> · для {meta.withToursCount.toLocaleString('ru-RU')} есть туры</>}
            </p>
            {!searching && (
              <ScrollFade
                wrapperClassName="-mx-4 mt-3.5 sm:mx-0"
                className="flex gap-2 overflow-x-auto px-4 pb-0.5 scrollbar-hide sm:px-0"
                role="group"
                ariaLabel="Тип места"
                fadeFrom="var(--bg-card)"
              >
                {PLACE_CLEAN_FILTERS.map(({ value, label }, idx) => (
                  <span key={value || 'all'} className="contents">
                    <button
                      type="button"
                      onClick={() => { setLocationType(value); if (value === '') setHasTours(false); setPage(1); }}
                      aria-pressed={value === '' ? (locationType === '' && !hasTours) : locationType === value}
                      className={'inline-flex h-11 flex-none items-center rounded-full border px-4 text-sm font-medium ' + (
                        (value === '' ? (locationType === '' && !hasTours) : locationType === value)
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                      )}
                    >
                      {label}
                    </button>
                    {idx === 0 && (meta.withToursCount > 0 || hasTours) && (
                      <button
                        type="button"
                        onClick={() => { setHasTours(v => !v); setPage(1); }}
                        aria-pressed={hasTours}
                        data-testid="filter-has-tours"
                        className={'inline-flex h-11 flex-none items-center gap-1.5 rounded-full border px-4 text-sm font-semibold tabular-nums transition-colors ' + (
                          hasTours
                            ? 'border-[var(--success)] bg-[var(--success)] text-[var(--on-accent)]'
                            : 'border-[var(--success-border-strong)] bg-[var(--success-soft)] text-[var(--success)]'
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={'h-2 w-2 rounded-full ' + (hasTours ? 'bg-[var(--on-accent)]' : 'bg-[var(--success)]')}
                        />
                        <span>С турами</span>
                        <span className="font-bold">{meta.withToursCount.toLocaleString('ru-RU')}</span>
                      </button>
                    )}
                  </span>
                ))}
              </ScrollFade>
            )}
            {(searching || activeFiltersCount > 0) && (
              <button
                type="button"
                onClick={() => { setQuery(''); setLocationType(''); resetFilters(); }}
                className="mt-3 inline-flex h-11 items-center gap-2 rounded-full border border-[var(--border-strong)] px-4 text-sm text-[var(--text-primary)]"
              >
                {searching ? <>Поиск: «{query.trim()}»</> : 'Фильтры включены'} · сбросить
              </button>
            )}
          </div>
        </div>
      )}
      {/* Витрина (lib/layout/page-width, 14.11): до этого каталог мест и
          маршрутов шёл во всю ширину монитора. */}
      <div className={pageContainer('showcase')}>

        {/* ── Вкладки «Места» / «Маршруты» — вверху каталога ── */}
        {!flat && (
        <nav aria-label="Раздел каталога" className="flex gap-1 mb-4 border-b border-[var(--border)]">
          {[...KIND_TABS].sort((x, y) => (x.value === 'place' ? -1 : 0) - (y.value === 'place' ? -1 : 0)).map(tab => {
            const active = kind === tab.value;
            const cls = `px-4 py-2.5 text-sm font-semibold transition-all duration-150 border-b-2 -mb-px ${
              active
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`;
            return lockedKind ? (
              <Link key={tab.value} href={tab.value === 'place' ? '/places' : '/routes'} aria-current={active ? 'page' : undefined} className={cls}>
                {tab.label}
              </Link>
            ) : (
              <button key={tab.value} type="button" onClick={() => handleKindChange(tab.value)} aria-pressed={active} className={cls}>
                {tab.label}
              </button>
            );
          })}
        </nav>
        )}

        {/* ── Hero ──────────────────────────────────────────── */}
        {!flat && (
        <div className="mb-3">
          {/* На телефоне заголовок в две строки, а не в четыре (22.11). */}
          <h1 className="ds-h1 mb-1 text-[1.75rem] leading-tight sm:text-[2.5rem]">{KIND_TABS.find(t => t.value === kind)?.heading ?? 'Маршруты и места Камчатки'}</h1>
          <p className="text-[var(--text-secondary)] text-sm md:text-base tabular-nums">
            {filterName
              ? <>{filterLead} {filterName}: {totalText}</>
              : <>{totalText} {KIND_TABS.find(t => t.value === kind)?.desc}</>}
            {counted && meta.withToursCount > 0 && !hasTours && <> · для {meta.withToursCount.toLocaleString('ru-RU')} есть туры</>}
          </p>
          {showAllButton}
        </div>
        )}
        {flat && <div className="h-3" />}

        {/* ── Search + controls ─────────────────────────────── */}
        {/* 02.11: на телефоне поиск — своей строкой во всю ширину (плейсхолдер
            виден), под ним сорт без обрезки «Рекоменд…», фильтры и вид.
            Парки и Виды остаются на виду ниже (решение владельца 02.11). */}
        {!clean && (
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 mb-3" data-testid="routes-toolbar">
          <div className="relative basis-full sm:basis-auto flex-1 min-w-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={query}
              onChange={e => { setQuery(e.target.value); setPage(1); }}
              placeholder={searchPlaceholder}
              className={`ds-input w-full ${ctlH} py-1.5 pl-9 ${cleanRoutes ? 'pr-11' : 'pr-9'} text-sm`}
            />
            {query && (
              <button
                onClick={() => { setQuery(''); setPage(1); }}
                aria-label="Очистить поиск"
                className={`absolute top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] ${cleanRoutes ? 'right-0 flex h-11 w-11 items-center justify-center' : 'right-3'}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Сортировка маршрутов"
            value={sort}
            onChange={e => { setSort(e.target.value as SortValue); setPage(1); }}
            className={`ds-input flex-1 sm:flex-none w-auto min-w-0 sm:min-w-[12rem] ${ctlH} py-1.5 pr-7 text-sm`}
          >
            {SORT_OPTIONS
              .filter(o => kind === 'place' ? !o.routesOnly : true)
              .map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>

          <button
            onClick={() => setShowFilters(v => !v)}
            aria-label="Фильтры"
            aria-expanded={showFilters}
            className={`relative ds-btn ds-btn-secondary ${ctlH} ${cleanRoutes ? 'min-w-11 ' : ''}px-2.5 sm:px-3 flex flex-shrink-0 items-center gap-1.5 text-sm ${showFilters ? 'border-[var(--accent)] text-[var(--accent)]' : ''}`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="sr-only sm:not-sr-only">Фильтры</span>{activeFiltersCount > 0 ? <span className="sm:hidden tabular-nums">{activeFiltersCount}</span> : null}
            {activeFiltersCount > 0 && (
              <span className="hidden sm:flex absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[var(--accent)] text-white text-[10px] items-center justify-center font-bold">
                {activeFiltersCount}
              </span>
            )}
            <ChevronDown className={`hidden sm:block w-3 h-3 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
          </button>

          <div className={`flex ${ctlH} flex-shrink-0 border border-[var(--border)] rounded-lg overflow-hidden`}>
            <button
              onClick={() => setView('grid')}
              aria-label="Сеткой"
              className={`${cleanRoutes ? 'min-w-11 ' : ''}px-2.5 transition-colors duration-150 ${view === 'grid' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'}`}
              title="Сеткой"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setView('map')}
              aria-label="На карте"
              className={`${cleanRoutes ? 'min-w-11 ' : ''}px-2.5 transition-colors duration-150 ${view === 'map' ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'}`}
              title="На карте"
            >
              <Map className="w-4 h-4" />
            </button>
          </div>
        </div>

        )}

        {/* ── Filter panel ──────────────────────────────────── */}
        {!clean && showFilters && (
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-4 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {kind === 'route' && meta.party && (
              <div className="sm:col-span-2" data-testid="routes-traveler-party">
                <PlacesTravelerPartyCard
                  state={partyToFacetState(party)}
                  evaluation={partyEvaluation(meta.party)}
                  onChange={(next) => {
                    setParty({
                      selfGuided: Boolean(next.booleans.self_guided),
                      kids: Boolean(next.booleans.kids),
                      access: (next.multi.access ?? []).filter((v): v is PlaceAccessMode => PLACE_ACCESS_OPTIONS.some(o => o.value === v)),
                    });
                    setPage(1);
                  }}
                />
              </div>
            )}
            {/* Цена — только для маршрутов */}
            {kind === 'route' && (
              <div>
                <p className="ds-label mb-2">Цена тура за человека</p>
                <div className="flex flex-wrap gap-2">
                  {PRICE_RANGES.map(r => (
                    <button
                      key={r.value}
                      onClick={() => { setPriceRange(r.value); setPage(1); }}
                      className={`px-3 py-1.5 rounded-full text-sm border transition-all duration-150 ${
                        priceRange === r.value
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                          : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/40 bg-[var(--bg-card)]'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <p className="ds-label mb-2">
                Рядом
                {nearRadius && (
                  <span className="ml-2 normal-case tracking-normal text-[var(--text-muted)]">{nearLabel}</span>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                {NEAR_OPTIONS.map(o => (
                  <button
                    key={o.value}
                    onClick={() => selectNearRadius(o.value)}
                    className={`px-3 py-1.5 rounded-full text-sm border transition-all duration-150 ${
                      nearRadius === o.value
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/40 bg-[var(--bg-card)]'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="ds-label mb-2">Сложность</p>
              <div className="flex flex-wrap gap-2">
                {DIFFICULTY_OPTIONS.map(d => (
                  <button
                    key={d.value}
                    onClick={() => { setDifficulty(d.value as DifficultyValue); setPage(1); }}
                    className={`px-3 py-1.5 rounded-full text-sm border transition-all duration-150 ${
                      difficulty === d.value
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/40 bg-[var(--bg-card)]'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            {activeFiltersCount > 0 && (
              <div className="sm:col-span-2 flex justify-end">
                <button onClick={resetFilters} className="ds-btn ds-btn-secondary text-sm flex items-center gap-1.5">
                  <X className="w-3.5 h-3.5" />
                  Сбросить
                </button>
              </div>
            )}
          </div>
        )}

        {toursSlot}

        {/* ── Location type pills (места) ───────────────────── */}
        {kind === 'place' && !clean && !searching && (
          <div ref={typeStripRef} className="relative flex gap-2 overflow-x-auto pb-2 mb-4 scrollbar-hide">
            {PLACE_TYPES.map(({ value, label, Icon }, idx) => (
              <span key={value || 'all'} className="contents">
                <button
                  onClick={() => { setLocationType(value); if (value === '') setHasTours(false); setPage(1); }}
                  aria-pressed={value === '' ? (locationType === '' && !hasTours) : locationType === value}
                  className={`flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border transition-all duration-150 ${
                    (value === '' ? (locationType === '' && !hasTours) : locationType === value)
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                      : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/40 hover:text-[var(--text-primary)] bg-[var(--bg-card)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
                {idx === 0 && (meta.withToursCount > 0 || hasTours) && (
                  <button
                    type="button"
                    onClick={() => { setHasTours(v => !v); setPage(1); }}
                    aria-pressed={hasTours}
                    data-testid="filter-has-tours"
                    className={`flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border tabular-nums transition-all duration-150 ${
                      hasTours
                        ? 'border-[var(--success)] bg-[var(--success)] text-[var(--on-accent)]'
                        : 'border-[var(--success-border-strong)] bg-[var(--success-soft)] text-[var(--success)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={'h-2 w-2 rounded-full ' + (hasTours ? 'bg-[var(--on-accent)]' : 'bg-[var(--success)]')}
                    />
                    <span>С турами</span>
                    <span className="font-bold">{meta.withToursCount.toLocaleString('ru-RU')}</span>
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {/* ── Activity pills (маршруты) ─────────────────────── */}
        {kind === 'route' && !searching && (
          <div className="relative mb-4">
          <div ref={typeStripRef} className="relative flex gap-2 overflow-x-auto pb-2 scrollbar-hide" role="group" aria-label="Занятие">
            {ACTIVITIES.map((act, idx) => (
              <span key={act.value || 'all'} className="contents">
                <button
                  onClick={() => { setActivityType(act.value); if (act.value === '') setHasTours(false); setPage(1); }}
                  aria-pressed={act.value === '' ? (activityType === '' && !hasTours) : activityType === act.value}
                  className={`inline-flex h-11 flex-shrink-0 items-center px-4 rounded-full text-sm font-medium border transition-all duration-150 ${
                    (act.value === '' ? (activityType === '' && !hasTours) : activityType === act.value)
                      ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                      : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)]/40 hover:text-[var(--text-primary)] bg-[var(--bg-card)]'
                  }`}
                >
                  {act.label}
                </button>
                {idx === 0 && (meta.withToursCount > 0 || hasTours) && (
                  <button
                    type="button"
                    onClick={() => { setHasTours(v => !v); setPage(1); }}
                    aria-pressed={hasTours}
                    data-testid="filter-has-tours"
                    className={`inline-flex h-11 flex-shrink-0 items-center gap-1.5 px-4 rounded-full text-sm font-semibold border tabular-nums transition-all duration-150 ${
                      hasTours
                        ? 'border-[var(--success)] bg-[var(--success)] text-[var(--on-accent)]'
                        : 'border-[var(--success-border-strong)] bg-[var(--success-soft)] text-[var(--success)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={'h-2 w-2 rounded-full ' + (hasTours ? 'bg-[var(--on-accent)]' : 'bg-[var(--success)]')}
                    />
                    <span>С турами</span>
                    <span className="font-bold">{meta.withToursCount.toLocaleString('ru-RU')}</span>
                  </button>
                )}
              </span>
            ))}
          </div>
          {/* Мягкий край справа: лента прокручивается, и без него не видно, что чипы продолжаются. */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--bg-primary)] to-transparent" />
          </div>
        )}

        {/* ── Map ───────────────────────────────────────────── */}
        {view === 'map' && (
          <div className="mb-6">
            {mapLoading ? (
              <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg h-[520px] flex items-center justify-center">
                <div className="animate-spin w-10 h-10 rounded-full border-4 border-[var(--accent)] border-t-transparent" />
              </div>
            ) : (
              <LeafletMap
                markers={mapMarkers}
                center={MAP_CENTER}
                zoom={6}
                height="520px"
                className="w-full"
              />
            )}
            <p className="text-xs text-[var(--text-muted)] mt-2 text-right">
              {mapRoutes.length.toLocaleString('ru-RU')} точек с координатами
            </p>
          </div>
        )}

        {/* ── Grid ──────────────────────────────────────────── */}
        {view === 'grid' && (
          <>
            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
                {Array.from({ length: LIMIT }).map((_, i) => (
                  <div key={i} className="ds-skeleton rounded-lg" style={{ aspectRatio: kind === 'place' ? '4/5' : '16/14' }} />
                ))}
              </div>
            ) : dbError ? (
              <div className="py-24 text-center">
                <p className="text-[var(--danger)] font-semibold mb-2">Не удалось загрузить данные</p>
                <p className="text-sm text-[var(--text-muted)] mb-4">Проблема на нашей стороне или с сетью. Попробуйте ещё раз.</p>
                <button onClick={retryFetch} className="ds-btn ds-btn-secondary text-sm">
                  Повторить
                </button>
              </div>
            ) : routes.length === 0 ? (
              /* Отступ был py-24: на телефоне под шапкой, вкладками, поиском,
                 сортировкой, фильтрами и рядом типов сообщение «Ничего не
                 найдено» уезжало ЗА нижний край, и пустой поиск выглядел как
                 сломанная страница. Сообщение об отсутствии результата обязано
                 попадать в тот же экран, что и поле поиска. */
              fallbackOn && routeFallback.length > 0 && routeFallbackQ.current === query.trim() ? (
                <section aria-labelledby="place-route-fallback" data-testid="place-route-fallback" className="py-4">
                  <h2 id="place-route-fallback" className="text-sm font-semibold text-[var(--text-secondary)] mb-3">
                    {ROUTE_FALLBACK_HEADING}
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4" onClickCapture={rememberBeforeCard}>
                    {routeFallback.map(route => (
                      <RouteCard key={route.id} route={route} />
                    ))}
                  </div>
                </section>
              ) :
              <div className="py-10 text-center">
                <SlidersHorizontal className="w-10 h-10 mx-auto mb-3 text-[var(--text-muted)]" />
                <p className="text-[var(--text-secondary)]">Ничего не найдено</p>
                <button
                  onClick={() => { setQuery(''); setActivityType(''); setLocationType(''); resetFilters(); }}
                  className="mt-4 ds-btn ds-btn-secondary text-sm"
                >
                  Сбросить всё
                </button>
              </div>
            ) : (
              <>
                {kind === 'route' && priceRange && (
                  <p className="text-xs text-[var(--text-muted)] mb-3" data-testid="route-price-note">
                    {ROUTE_PRICE_NOTE_RU}
                  </p>
                )}
                <div className={clean ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4'} onClickCapture={rememberBeforeCard}>
                  {/* Первая строка сетки — в первом экране, её снимки и есть LCP:
                      без ленивой загрузки (21.11). Остальные — лениво. */}
                  {routes.map((route, i) => (
                    clean && route.kind === 'place'
                      ? <PlaceCatalogCard key={route.id} route={route} eager={i < 2} />
                      : <RouteCard key={route.id} route={route} eager={i < 2} />
                  ))}
                </div>
              </>
            )}

            {/* ── Пагинация в одну строку «‹ 1 2 3 … 16 ›» (13.12). Номера — ссылки,
                не кнопки: обход видит их без JavaScript. Чистый каталог /places —
                своя компактная пагинация CompactPagination из #4323. ── */}
            {!loading && clean && (
              <CompactPagination page={page} pages={meta.pages} pageHref={pageHref} onPage={setPage} />
            )}
            {!loading && !clean && (
              <CatalogPagination
                page={page}
                pages={meta.pages}
                hrefFor={pageHref}
                onPage={setPage}
              />
            )}
          </>
        )}

        {clean && (
          <nav aria-label="Другие разделы" className="mt-6 text-center" data-testid="places-routes-link">
            <Link href="/routes" className="inline-flex min-h-[44px] items-center text-[15px] font-medium text-[var(--accent)] underline-offset-4 hover:underline">
              Маршруты Камчатки
            </Link>
          </nav>
        )}

        {kind === 'route' && !searching && <VolcanoRouteCompare />}

        {/* ── Природные парки и подборки — под результатами (22.11) ──
            «По стандартам индустрии» (слово владельца 22.11, пересматривает
            02.11 «Парки и Виды остаются на виду»): между поиском и первой
            карточкой — только вид места или занятия. Парки и подборки —
            ссылками ниже: обход и переходы остаются, человек сначала видит
            сами места. Пока ищут — не показываются, как и раньше. */}
        {!searching && (
          <div className="mt-10 space-y-2 border-t border-[var(--border)] pt-6" data-testid="catalog-more-links">
            <ParksStrip initialParks={initialParks} />
            <CategoriesStrip categories={initialCategories} />
          </div>
        )}

        {/* ── Ответ про первый вулкан — под списком, открытым текстом (13.12,
            Сыщик: SEO/GEO). Ссылки на источники и внутренние ссылки — в
            серверном HTML; с первого экрана абзац ушёл, чтобы не отодвигать
            карточки. Не спрятан в <details>. ── */}
        {kind === 'route' && (
          <section className="mt-8 max-w-3xl" data-lead-answer aria-label="Какой вулкан выбрать для первой поездки">
            <p className="text-sm leading-relaxed text-[var(--text-primary)]">
              {ROUTES_VOLCANO_LEAD}{' '}
              <Link href={ROUTES_VOLCANO_MORE.href} className="underline hover:text-[var(--accent)]">
                {ROUTES_VOLCANO_MORE.label}
              </Link>
              .
            </p>
            <VolcanoNow now={volcanoNow} />
            <p className="mt-4 text-sm text-[var(--text-secondary)]">
              {ROUTES_VOLCANO_LINKS.map((l, i) => (
                <span key={l.href}>
                  {i > 0 ? ' · ' : ''}
                  <Link href={l.href} className="underline hover:text-[var(--accent)]">{l.label}</Link>
                </span>
              ))}
            </p>
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              Источники:{' '}
              {ROUTES_VOLCANO_SOURCES.map((src, i) => (
                <span key={src.href ?? src.label}>
                  {i > 0 ? '; ' : ''}
                  {src.href ? (
                    <a href={src.href} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--accent)]">
                      {src.label}
                    </a>
                  ) : src.label}
                </span>
              ))}
              .
            </p>
          </section>
        )}

      </div>
      </main>
    </>
  );
}
