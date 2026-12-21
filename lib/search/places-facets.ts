/**
 * Фасеты каталога мест (/places, Фаза 2A, 386 природных мест Камчатки).
 *
 * Построен на общем контракте lib/search/facets.ts без дублирования логики.
 * Стоп-правила:
 * - пустой фильтр «Сложность» (difficulty) убран;
 * - «Только открытые сейчас» не выводится (пока isOpen === false у 0 мест);
 * - «Проверенный оператор», размер группы, «ООПТ», «ПК», «235-ФЗ» отсутствуют;
 * - category не дублирует locationType.
 */

import { distanceKm, type GeoPoint } from '@/components/routes/place-horizons';
import {
  createEmptyFacetState,
  toggleBooleanValue,
  toggleMultiValue,
  type FacetOptionDef,
  type FacetSpec,
  type FacetState,
  type QuickPreset,
} from '@/lib/search/facets';

export interface PlaceFacetItem {
  id: string;
  title: string;
  description: string;
  category: string;
  locationType?: string | null;
  zone?: string | null;
  lat: number | null;
  lng: number | null;
  tourCount?: number | null;
  placeTours?: number | null;
  minTourPrice?: number | null;
  isOpen?: boolean | null;
}

export const PETROPAVLOVSK_ANCHOR: GeoPoint = { lat: 53.0195, lng: 158.6505 };

export type PlacesSortValue = 'recommended' | 'with_tours' | 'near' | 'title';

export const PLACES_SORT_OPTIONS: readonly { value: PlacesSortValue; label: string }[] = [
  { value: 'recommended', label: 'Рекомендуем' },
  { value: 'with_tours', label: 'С турами' },
  { value: 'near', label: 'Рядом' },
  { value: 'title', label: 'По названию' },
];

export const PLACE_ZONE_OPTIONS: readonly FacetOptionDef[] = [
  { value: 'avachinsky', label: 'Авачинская' },
  { value: 'northern', label: 'Северная' },
  { value: 'western', label: 'Западная' },
  { value: 'eastern', label: 'Восточная' },
  { value: 'krai_koryak', label: 'Корякский край' },
  { value: 'kuril_north', label: 'Северные Курилы' },
  { value: 'commander', label: 'Командоры' },
];

const PLACE_ZONE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  PLACE_ZONE_OPTIONS.map((o) => [o.value, o.label]),
);

export function placeZoneLabel(zone: string | null | undefined): string {
  if (!zone) return '';
  return PLACE_ZONE_LABELS[zone] ?? zone;
}

export const PLACE_LOCATION_TYPE_LABELS: Readonly<Record<string, string>> = {
  volcano: 'Вулканы',
  hot_spring: 'Горячие источники',
  lake: 'Озёра',
  viewpoint: 'Смотровые',
  rock: 'Скалы',
  mountain: 'Горы',
  waterfall: 'Водопады',
  historical: 'Исторические',
  valley: 'Долины',
  cape: 'Мысы',
  museum: 'Музеи',
  bay: 'Бухты',
  river: 'Реки',
  pass: 'Перевалы',
  forest: 'Леса',
  national_park: 'Нацпарки',
  park: 'Парки',
  other: 'Другое',
};

export const PLACE_LOCATION_MIN_GROUP = 3;

export const PLACE_RADIUS_OPTIONS: readonly FacetOptionDef[] = [
  { value: '25', label: 'До 25 км' },
  { value: '50', label: 'До 50 км' },
  { value: '100', label: 'До 100 км' },
  { value: '250', label: 'До 250 км' },
];

const VALID_RADIUS = new Set(PLACE_RADIUS_OPTIONS.map((o) => o.value));

export function placeTourCount(item: Pick<PlaceFacetItem, 'tourCount' | 'placeTours'>): number {
  const n = item.tourCount ?? item.placeTours ?? 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Множество типов локаций с количеством мест >= PLACE_LOCATION_MIN_GROUP (исключая 'other').
 * Все более редкие типы (<3 мест) группируются в «Другое» ('other').
 */
export function computeMajorLocationTypes(items: readonly PlaceFacetItem[]): Set<string> {
  const counts = new Map<string, number>();
  for (const it of items) {
    const raw = it.locationType?.trim();
    if (!raw || raw === 'other') continue;
    counts.set(raw, (counts.get(raw) ?? 0) + 1);
  }
  const major = new Set<string>();
  for (const [k, n] of counts) {
    if (n >= PLACE_LOCATION_MIN_GROUP) major.add(k);
  }
  return major;
}

export function normalizedPlaceLocationType(
  raw: string | null | undefined,
  majorTypes: ReadonlySet<string>,
): string {
  const v = raw?.trim();
  if (!v || v === 'other' || !majorTypes.has(v)) return 'other';
  return v;
}

export function placeLocationTypeLabel(value: string): string {
  return PLACE_LOCATION_TYPE_LABELS[value] ?? value;
}

export function placeDistanceKm(
  item: Pick<PlaceFacetItem, 'lat' | 'lng'>,
  anchor: GeoPoint = PETROPAVLOVSK_ANCHOR,
): number | null {
  if (item.lat == null || item.lng == null) return null;
  if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return null;
  return distanceKm(anchor, { lat: item.lat, lng: item.lng });
}

export function buildPlacesFacetSpecs(
  items: readonly PlaceFacetItem[],
  anchor: GeoPoint = PETROPAVLOVSK_ANCHOR,
  anchorLabel = 'от Петропавловска-Камчатского',
): FacetSpec<PlaceFacetItem>[] {
  const majorTypes = computeMajorLocationTypes(items);

  return [
    {
      id: 'zone',
      label: 'Район',
      kind: 'multi',
      defaultOpen: true,
      deriveOptions: (list) => {
        const present = new Set<string>();
        for (const it of list) {
          const z = it.zone?.trim();
          if (z) present.add(z);
        }
        const ordered: FacetOptionDef[] = [];
        for (const opt of PLACE_ZONE_OPTIONS) {
          if (present.has(opt.value)) ordered.push(opt);
        }
        for (const z of present) {
          if (!PLACE_ZONE_LABELS[z]) ordered.push({ value: z, label: z });
        }
        return ordered;
      },
      matches: (item, state) => {
        const sel = state.multi.zone;
        if (!sel || sel.length === 0) return true;
        const z = item.zone?.trim();
        return Boolean(z && sel.includes(z));
      },
      optionMatches: (item, optVal) => item.zone?.trim() === optVal,
    },
    {
      id: 'location_type',
      label: 'Что посмотреть',
      kind: 'multi',
      defaultOpen: true,
      deriveOptions: (list) => {
        const counts = new Map<string, number>();
        for (const it of list) {
          const bucket = normalizedPlaceLocationType(it.locationType, majorTypes);
          counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
        }
        return Array.from(counts.entries())
          .sort((a, b) => {
            if (a[0] === 'other') return 1;
            if (b[0] === 'other') return -1;
            if (b[1] !== a[1]) return b[1] - a[1];
            return placeLocationTypeLabel(a[0]).localeCompare(placeLocationTypeLabel(b[0]), 'ru');
          })
          .map(([value]) => ({ value, label: placeLocationTypeLabel(value) }));
      },
      matches: (item, state) => {
        const sel = state.multi.location_type;
        if (!sel || sel.length === 0) return true;
        const bucket = normalizedPlaceLocationType(item.locationType, majorTypes);
        // Поддержка прямого URL вида ?location_type=geyser, если редкий тип пришёл из старой ссылки
        const raw = item.locationType?.trim();
        return sel.includes(bucket) || Boolean(raw && sel.includes(raw));
      },
      optionMatches: (item, optVal) =>
        normalizedPlaceLocationType(item.locationType, majorTypes) === optVal,
    },
    {
      id: 'has_tours',
      label: 'Есть туры',
      kind: 'boolean',
      defaultOpen: true,
      matches: (item, state) => {
        if (!state.booleans.has_tours) return true;
        return placeTourCount(item) > 0;
      },
      optionMatches: (item) => placeTourCount(item) > 0,
      chipLabel: () => 'Есть туры',
    },
    {
      id: 'radius',
      label: 'Рядом со мной',
      kind: 'single',
      defaultOpen: false,
      note: `Расстояние ${anchorLabel}.`,
      options: PLACE_RADIUS_OPTIONS,
      matches: (item, state) => {
        const r = state.single.radius;
        if (!r) return true;
        const maxKm = Number(r);
        if (!Number.isFinite(maxKm) || maxKm <= 0) return true;
        const d = placeDistanceKm(item, anchor);
        return d !== null && d <= maxKm;
      },
      optionMatches: (item, optVal) => {
        const maxKm = Number(optVal);
        if (!Number.isFinite(maxKm) || maxKm <= 0) return false;
        const d = placeDistanceKm(item, anchor);
        return d !== null && d <= maxKm;
      },
      chipLabel: (_v, label) => label,
    },
  ];
}

export const PLACES_QUICK_PRESETS: readonly QuickPreset[] = [
  {
    id: 'volcano',
    label: 'Вулканы',
    isActive: (s) => (s.multi.location_type ?? []).includes('volcano'),
    toggle: (s) => toggleMultiValue(s, 'location_type', 'volcano'),
  },
  {
    id: 'hot_spring',
    label: 'Горячие источники',
    isActive: (s) => (s.multi.location_type ?? []).includes('hot_spring'),
    toggle: (s) => toggleMultiValue(s, 'location_type', 'hot_spring'),
  },
  {
    id: 'near_pk',
    label: 'Рядом с Петропавловском',
    isActive: (s) => (s.multi.zone ?? []).includes('avachinsky'),
    toggle: (s) => toggleMultiValue(s, 'zone', 'avachinsky'),
  },
  {
    id: 'has_tours',
    label: 'С турами',
    isActive: (s) => Boolean(s.booleans.has_tours),
    toggle: (s) => toggleBooleanValue(s, 'has_tours'),
  },
];

function normText(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

export function matchPlaceSearch(item: PlaceFacetItem, query: string): boolean {
  const words = normText(query).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = normText(
    [
      item.title,
      item.description,
      placeZoneLabel(item.zone),
      item.locationType ? placeLocationTypeLabel(item.locationType) : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
  return words.every((w) => hay.includes(w));
}

export function sortPlaces<T extends PlaceFacetItem>(
  items: readonly T[],
  sort: string,
  anchor: GeoPoint = PETROPAVLOVSK_ANCHOR,
): T[] {
  if (sort === 'with_tours') {
    return [...items].sort((a, b) => {
      const ca = placeTourCount(a);
      const cb = placeTourCount(b);
      if (cb !== ca) return cb - ca;
      const pa = a.minTourPrice ?? Number.POSITIVE_INFINITY;
      const pb = b.minTourPrice ?? Number.POSITIVE_INFINITY;
      if (pa !== pb) return pa - pb;
      return a.title.localeCompare(b.title, 'ru');
    });
  }
  if (sort === 'near') {
    return [...items].sort((a, b) => {
      const da = placeDistanceKm(a, anchor) ?? Number.POSITIVE_INFINITY;
      const db = placeDistanceKm(b, anchor) ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return a.title.localeCompare(b.title, 'ru');
    });
  }
  if (sort === 'title') {
    return [...items].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  }
  return [...items];
}

function readParam(
  source: URLSearchParams | Record<string, string | string[] | undefined>,
  key: string,
): string {
  if (source instanceof URLSearchParams) return source.get(key) ?? '';
  const v = source[key];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

export function parsePlacesFacetStateFromParams(
  source: URLSearchParams | Record<string, string | string[] | undefined>,
  defaultSort: PlacesSortValue = 'recommended',
): FacetState {
  const state = createEmptyFacetState(defaultSort);

  const q = (readParam(source, 'q') || readParam(source, 'search')).slice(0, 200);
  if (q) state.search = q;

  const sortRaw = readParam(source, 'sort');
  if (
    sortRaw === 'recommended' ||
    sortRaw === 'with_tours' ||
    sortRaw === 'near' ||
    sortRaw === 'title'
  ) {
    state.sort = sortRaw;
  }

  for (const key of ['zone', 'location_type'] as const) {
    const raw = readParam(source, key);
    if (!raw) continue;
    const vals = Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    if (vals.length > 0) state.multi[key] = vals;
  }

  const hasToursRaw = readParam(source, 'has_tours').trim().toLowerCase();
  if (hasToursRaw === '1' || hasToursRaw === 'true') {
    state.booleans.has_tours = true;
  }

  const radiusRaw = readParam(source, 'radius').trim();
  if (radiusRaw && VALID_RADIUS.has(radiusRaw)) {
    state.single.radius = radiusRaw;
  }

  return state;
}

export function serializePlacesFacetStateToParams(
  state: FacetState,
  defaultSort: PlacesSortValue = 'recommended',
): URLSearchParams {
  const params = new URLSearchParams();

  if (state.search.trim()) params.set('q', state.search.trim());
  if (state.sort && state.sort !== defaultSort) params.set('sort', state.sort);

  for (const key of ['zone', 'location_type'] as const) {
    const vals = state.multi[key];
    if (vals && vals.length > 0) params.set(key, vals.join(','));
  }

  if (state.booleans.has_tours) params.set('has_tours', '1');
  if (state.single.radius && VALID_RADIUS.has(state.single.radius)) {
    params.set('radius', state.single.radius);
  }

  return params;
}
