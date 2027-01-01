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
import { PKC } from '@/lib/places/distance-to-city';
import {
  createEmptyFacetState,
  toggleBooleanValue,
  toggleMultiValue,
  type FacetOptionDef,
  type FacetSpec,
  type FacetState,
  type QuickPreset,
} from '@/lib/search/facets';
import {
  MCHS_TOP16_FILTER_LABEL,
  MCHS_TOP16_PARAM,
  isMchsTop16Slug,
} from '@/lib/mchs-top16';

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
  difficulty?: string | null;
  onRoute?: boolean | null;
  accessInfo?: string | null;
  /** places.slug — для фильтра «Топ-16 МЧС» (lib/mchs-top16). */
  urlSlug?: string | null;
}

export type PlaceAccessMode = 'car' | '4x4' | 'walk';

export const PLACE_ACCESS_OPTIONS: readonly { value: PlaceAccessMode; label: string }[] = [
  { value: 'car', label: 'Обычная машина' },
  { value: '4x4', label: '4×4' },
  { value: 'walk', label: 'Пешком' },
];

const VALID_ACCESS_MODES: ReadonlySet<string> = new Set(PLACE_ACCESS_OPTIONS.map((o) => o.value));

const PLACE_GUIDED_OR_HELI_ONLY_RE =
  /только\s+в\s+сопровождении|только\s+с\s+(?:гидом|сотрудник|инспектор|экскурсовод)|только\s+(?:на\s+)?вертол[её]т|вертол[её]тн(?:ая|ой|ым)\s+заброск|добраться\s+можно\s+только\s+(?:на\s+)?вертол[её]т|закрыт[оа]?\s+для\s+самостоятельн/i;

const PLACE_NO_REGULAR_CAR_RE =
  /(?:легков(?:ая|ой|ушк)|обычн(?:ая|ой|ом)\s+(?:машин[аыеу]?|авто\w*))\s+(?:машин[аыеу]?\s+)?не\s+(?:пройд|проед|проех|дойд|доед)|на\s+(?:обычн(?:ой|ом)|легков(?:ой|ом))\s+(?:машин[еыа]?|авто\w*)\s+не\s+(?:пройд|проед|проех|доех|добрат)/i;

const PLACE_4X4_RE =
  /4\s*[xх×]\s*4|внедорожн|вахтовк|высокопроходим|повышенной\s+проходимост|полный\s+привод|вездеход|технологическ(?:им|ий|ому)\s+проезд|только\s+на\s+джип|проходим(?:а|о)?\s+для\s+внедорожн/i;

const PLACE_CAR_RE =
  /асфальт|обычн(?:ой|ом|ая)\s+(?:машин|авто|легков)|легков(?:ой|ом|ая|ушк)|рейсов(?:ый|ым|ого)\s+автобус|\bавтобус|маршрутк|в\s+черте\s+(?:города|петропавловск)|от\s+набережной|автодорог[аиеу]|трасс[аыеу]|шоссе|от\s+автостоянк|есть\s+парковк|на\s+автомобиле\s+по\s+дорог/i;

const PLACE_WALK_RE =
  /пешк|пеш(?:ая|ей|ую|ий|им|ие)\s+троп|пешеходн|туристическ(?:ая|ой|ую)\s+троп|троп[аыеу]\s+(?:от|к|на|вед[её]т|идёт|проходит)|минут\s+ходьбы|час(?:а|ов)?\s+ходьбы|км\s+пешком|подъ[её]м\s+по\s+тропе/i;

const PLACE_SELF_ACCESS_EXPLICIT_RE =
  /свободн(?:ого|ый)\s+посещени|разрешение\s+(?:на\s+посещение\s+)?не\s+нужно|самостоятельн/i;

const PLACE_KIDS_EXCLUDE_RE =
  /без\s+детей|не\s+(?:подходит\s+)?для\s+детей|детям\s+запрещ|опасно\s+для\s+детей|\b18\+/i;

/**
 * Слово о детях — целым словом: «увидеть» и «сидеть» оканчиваются на «деть»,
 * и по буквам «дет» место с фразой «можно увидеть кратер» считалось детским
 * (25.12). Без lookbehind: старый Safari его не разбирает. Правило общее с
 * маршрутами (lib/search/routes-party).
 */
export const KIDS_INCLUDE_RE =
  /(?:^|[^а-яё])(?:дет(?:и|ей|ям|ях|ьми)(?![а-яё])|реб[её]н|семейн)|для\s+всей\s+семьи/i;

const PLACE_ACCESSIBLE_TYPES = new Set([
  'beach',
  'hot_spring',
  'viewpoint',
  'park',
  'city',
  'bay',
  'lake',
  'waterfall',
  'river',
  'cape',
]);

const PLACE_KIDS_GENTLE_TYPES = new Set([
  'beach',
  'hot_spring',
  'viewpoint',
  'park',
  'city',
  'bay',
  'museum',
  'waterfall',
]);

/**
 * Извлекает способы добраться («Обычная машина», «4×4», «Пешком») из accessInfo
 * (с fallback на description только если accessInfo пуст).
 */
export function placeAccessModes(item: Pick<PlaceFacetItem, 'accessInfo' | 'description'>): PlaceAccessMode[] {
  const primary = item.accessInfo?.trim() ?? '';
  const text = primary || (item.description?.trim() ?? '');
  if (!text) return [];
  if (PLACE_GUIDED_OR_HELI_ONLY_RE.test(text)) return [];

  const modes: PlaceAccessMode[] = [];
  if (PLACE_CAR_RE.test(text) && !PLACE_NO_REGULAR_CAR_RE.test(text)) {
    modes.push('car');
  }
  if (PLACE_4X4_RE.test(text)) {
    modes.push('4x4');
  }
  if (PLACE_WALK_RE.test(text)) {
    modes.push('walk');
  }
  return modes;
}

/**
 * «Сам, без тура»: место открыто (не isOpen === false), не требует строго
 * вертолёта или обязательного сопровождения, и имеет подтверждённый наземный
 * способ добраться, открытый маршрут или доступную локацию рядом с городом.
 */
export function isPlaceSelfGuided(
  item: Pick<PlaceFacetItem, 'accessInfo' | 'description' | 'isOpen' | 'onRoute' | 'zone' | 'locationType'>,
): boolean {
  if (item.isOpen === false) return false;
  const combined = [item.accessInfo ?? '', item.description ?? ''].join(' ');
  if (PLACE_GUIDED_OR_HELI_ONLY_RE.test(combined)) return false;
  if (placeAccessModes(item).length > 0) return true;
  if (item.accessInfo && PLACE_SELF_ACCESS_EXPLICIT_RE.test(item.accessInfo)) return true;
  if (item.onRoute === true) return true;
  const lt = item.locationType?.trim() ?? '';
  if (item.zone?.trim() === 'avachinsky' && PLACE_ACCESSIBLE_TYPES.has(lt)) return true;
  return false;
}

/**
 * «С детьми»: открытое место без сложной/экстремальной категории и возрастных
 * запретов; семейное упоминание, лёгкая сложность или мягкий доступный тип рядом.
 */
export function isPlaceKidsFriendly(
  item: Pick<PlaceFacetItem, 'accessInfo' | 'description' | 'isOpen' | 'difficulty' | 'zone' | 'locationType'>,
): boolean {
  if (item.isOpen === false) return false;
  const diff = item.difficulty?.toLowerCase().replace(/ё/g, 'е') ?? '';
  if (diff === 'hard' || diff === 'extreme' || diff.startsWith('сложн') || diff.startsWith('экстрем')) {
    return false;
  }
  const combined = [item.accessInfo ?? '', item.description ?? ''].join(' ');
  if (PLACE_KIDS_EXCLUDE_RE.test(combined)) return false;
  if (KIDS_INCLUDE_RE.test(combined)) return true;
  if (diff === 'easy' || diff.startsWith('лег')) return true;
  const lt = item.locationType?.trim() ?? '';
  if (PLACE_KIDS_GENTLE_TYPES.has(lt)) {
    const modes = placeAccessModes(item);
    if (modes.includes('car') || modes.includes('walk') || item.zone?.trim() === 'avachinsky') {
      return true;
    }
  }
  return false;
}

export const PETROPAVLOVSK_ANCHOR: GeoPoint = PKC;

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
      id: 'self_guided',
      label: 'Сам, без тура',
      kind: 'boolean',
      hiddenInSections: true,
      matches: (item, state) => !state.booleans.self_guided || isPlaceSelfGuided(item),
      optionMatches: (item) => isPlaceSelfGuided(item),
      chipLabel: () => 'Сам, без тура',
    },
    {
      id: 'kids',
      label: 'С детьми',
      kind: 'boolean',
      hiddenInSections: true,
      matches: (item, state) => !state.booleans.kids || isPlaceKidsFriendly(item),
      optionMatches: (item) => isPlaceKidsFriendly(item),
      chipLabel: () => 'С детьми',
    },
    {
      id: 'access',
      label: 'Как добраться',
      kind: 'multi',
      hiddenInSections: true,
      deriveOptions: (list) => {
        const present = new Set<PlaceAccessMode>();
        for (const it of list) {
          for (const m of placeAccessModes(it)) present.add(m);
        }
        return PLACE_ACCESS_OPTIONS.filter((opt) => present.has(opt.value));
      },
      matches: (item, state) => {
        const sel = state.multi.access;
        if (!sel || sel.length === 0) return true;
        const modes = placeAccessModes(item);
        return sel.some((v) => modes.includes(v as PlaceAccessMode));
      },
      optionMatches: (item, optVal) => placeAccessModes(item).includes(optVal as PlaceAccessMode),
    },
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
      id: MCHS_TOP16_PARAM,
      label: MCHS_TOP16_FILTER_LABEL,
      kind: 'boolean',
      defaultOpen: true,
      matches: (item, state) => !state.booleans[MCHS_TOP16_PARAM] || isMchsTop16Slug(item.urlSlug),
      optionMatches: (item) => isMchsTop16Slug(item.urlSlug),
      chipLabel: () => 'Топ-16 МЧС',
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
    id: MCHS_TOP16_PARAM,
    label: MCHS_TOP16_FILTER_LABEL,
    isActive: (s) => Boolean(s.booleans[MCHS_TOP16_PARAM]),
    toggle: (s) => toggleBooleanValue(s, MCHS_TOP16_PARAM),
  },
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
  {
    id: 'self_guided',
    label: 'Сам, без тура',
    isActive: (s) => Boolean(s.booleans.self_guided),
    toggle: (s) => toggleBooleanValue(s, 'self_guided'),
  },
  {
    id: 'kids',
    label: 'С детьми',
    isActive: (s) => Boolean(s.booleans.kids),
    toggle: (s) => toggleBooleanValue(s, 'kids'),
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

  for (const key of ['has_tours', 'self_guided', 'kids', MCHS_TOP16_PARAM] as const) {
    const raw = readParam(source, key).trim().toLowerCase();
    if (raw === '1' || raw === 'true') {
      state.booleans[key] = true;
    }
  }

  const accessRaw = readParam(source, 'access');
  if (accessRaw) {
    const vals = Array.from(
      new Set(
        accessRaw
          .split(',')
          .map((s) => s.trim())
          .filter((v) => VALID_ACCESS_MODES.has(v)),
      ),
    );
    if (vals.length > 0) state.multi.access = vals;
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
  if (state.booleans.self_guided) params.set('self_guided', '1');
  if (state.booleans.kids) params.set('kids', '1');
  if (state.booleans[MCHS_TOP16_PARAM]) params.set(MCHS_TOP16_PARAM, '1');
  const accessVals = (state.multi.access ?? []).filter((v) => VALID_ACCESS_MODES.has(v));
  if (accessVals.length > 0) params.set('access', accessVals.join(','));
  if (state.single.radius && VALID_RADIUS.has(state.single.radius)) {
    params.set('radius', state.single.radius);
  }

  return params;
}