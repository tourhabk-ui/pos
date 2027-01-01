/**
 * Общий контракт и движок фасетного подбора для каталогов Ведара
 * (/catalog → /places → /routes → /fish → /search).
 *
 * Все расчёты выполняются в памяти за <1 мс на 77–300 позициях без сетевых
 * запросов, с честным перекрёстным подсчётом (disjunctive faceting: счётчик
 * опции внутри фасета учитывает все остальные активные фильтры, но не сам
 * этот фасет).
 */

export type FacetKind = 'multi' | 'single' | 'range' | 'boolean' | 'exclude';

export interface FacetOptionDef {
  value: string;
  label: string;
}

export interface FacetOption extends FacetOptionDef {
  count: number;
}

export interface FacetState {
  search: string;
  sort: string;
  priceMin: number | null;
  priceMax: number | null;
  /** Мультивыбор по id фасета (location_type, activity_type, duration, included, difficulty, operator). */
  multi: Record<string, string[]>;
  /** Одиночный выбор по id фасета (например, month). */
  single: Record<string, string>;
  /** Булевы тумблеры (например, has_availability). */
  booleans: Record<string, boolean>;
  /** Точечные исключения «Без …» (helicopter, hard_climb и будущие фазы). */
  exclude: string[];
}

export interface FacetSpec<T> {
  id: string;
  label: string;
  kind: FacetKind;
  defaultOpen?: boolean;
  /** Скрыть из списка аккордеонов FacetSections (рендерится в отдельной верхней карточке). */
  hiddenInSections?: boolean;
  /** Пояснение под заголовком или опциями (например, честная пометка о турах без сезона). */
  note?: string;
  /** Статический список опций или динамический вывод из элементов. */
  options?: readonly FacetOptionDef[];
  deriveOptions?: (items: readonly T[]) => FacetOptionDef[];
  /** Проверка, проходит ли элемент текущий фасет при данном состоянии. */
  matches: (item: T, state: FacetState) => boolean;
  /** Проверка, относится ли элемент к конкретной опции (для счётчиков). */
  optionMatches?: (item: T, optionValue: string) => boolean;
  /** Форматирование активного чипа для этой опции/значения. */
  chipLabel?: (value: string, optionLabel: string) => string;
}

export interface QuickPreset {
  id: string;
  label: string;
  isActive: (state: FacetState) => boolean;
  toggle: (state: FacetState) => FacetState;
}

export interface ActiveChip {
  id: string;
  facetId: string;
  kind: FacetKind | 'search';
  value?: string;
  label: string;
}

export interface FacetEvaluation<T> {
  filtered: T[];
  /** Счётчики опций по id фасета (перекрёстные). */
  optionCounts: Record<string, Record<string, number>>;
  /** Развёрнутые списки опций с актуальными счётчиками. */
  resolvedOptions: Record<string, FacetOption[]>;
  /** Счётчик для булевых фасетов (сколько элементов имеют true при прочих активных фильтрах). */
  booleanCounts: Record<string, number>;
  /** Счётчик для исключений «Без …» (сколько элементов останется при включении исключения). */
  excludeCounts: Record<string, number>;
  /** Количество активных фильтров (без учёта sort и search). */
  activeCount: number;
  /** Активные чипы для строки снятия фильтров. */
  chips: ActiveChip[];
}

export function createEmptyFacetState(defaultSort = 'recommended'): FacetState {
  return {
    search: '',
    sort: defaultSort,
    priceMin: null,
    priceMax: null,
    multi: {},
    single: {},
    booleans: {},
    exclude: [],
  };
}

export function toggleMultiValue(state: FacetState, facetId: string, value: string): FacetState {
  const prev = state.multi[facetId] ?? [];
  const next = prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value];
  const multi = { ...state.multi };
  if (next.length > 0) multi[facetId] = next;
  else delete multi[facetId];
  return { ...state, multi };
}

export function toggleSingleValue(state: FacetState, facetId: string, value: string): FacetState {
  const single = { ...state.single };
  if (single[facetId] === value || !value) delete single[facetId];
  else single[facetId] = value;
  return { ...state, single };
}

export function toggleBooleanValue(state: FacetState, facetId: string, value?: boolean): FacetState {
  const nextVal = value !== undefined ? value : !state.booleans[facetId];
  const booleans = { ...state.booleans };
  if (nextVal) booleans[facetId] = true;
  else delete booleans[facetId];
  return { ...state, booleans };
}

export function toggleExcludeValue(state: FacetState, value: string): FacetState {
  const exclude = state.exclude.includes(value)
    ? state.exclude.filter((v) => v !== value)
    : [...state.exclude, value];
  return { ...state, exclude };
}

export function removeActiveChip(state: FacetState, chip: ActiveChip): FacetState {
  if (chip.kind === 'search') return { ...state, search: '' };
  if (chip.kind === 'range') return { ...state, priceMin: null, priceMax: null };
  if (chip.kind === 'multi' && chip.value) return toggleMultiValue(state, chip.facetId, chip.value);
  if (chip.kind === 'single') return toggleSingleValue(state, chip.facetId, '');
  if (chip.kind === 'boolean') return toggleBooleanValue(state, chip.facetId, false);
  if (chip.kind === 'exclude' && chip.value) return toggleExcludeValue(state, chip.value);
  return state;
}

export function countActiveFacets(state: FacetState): number {
  let n = 0;
  if (state.priceMin != null || state.priceMax != null) n += 1;
  for (const vals of Object.values(state.multi)) n += vals.length;
  for (const val of Object.values(state.single)) {
    if (val) n += 1;
  }
  for (const val of Object.values(state.booleans)) {
    if (val) n += 1;
  }
  n += state.exclude.length;
  return n;
}

function formatPriceRub(n: number): string {
  return `${Math.round(n).toLocaleString('ru-RU')} ₽`;
}

export function evaluateFacets<T>(
  items: readonly T[],
  specs: readonly FacetSpec<T>[],
  state: FacetState,
  matchSearch?: (item: T, query: string) => boolean,
): FacetEvaluation<T> {
  const q = state.search.trim();
  const baseItems = q && matchSearch ? items.filter((item) => matchSearch(item, q)) : items;

  // Полная фильтрация по всем фасетам
  const filtered = baseItems.filter((item) => specs.every((spec) => spec.matches(item, state)));

  const optionCounts: Record<string, Record<string, number>> = {};
  const resolvedOptions: Record<string, FacetOption[]> = {};
  const booleanCounts: Record<string, number> = {};
  const excludeCounts: Record<string, number> = {};
  const chips: ActiveChip[] = [];

  if (state.priceMin != null || state.priceMax != null) {
    let label: string;
    if (state.priceMin != null && state.priceMax != null) {
      label = `${formatPriceRub(state.priceMin)} – ${formatPriceRub(state.priceMax)}`;
    } else if (state.priceMax != null) {
      label = `До ${formatPriceRub(state.priceMax)}`;
    } else {
      label = `От ${formatPriceRub(state.priceMin!)}`;
    }
    chips.push({ id: 'price', facetId: 'price', kind: 'range', label });
  }

  for (const spec of specs) {
    // Элементы, прошедшие ВСЕ остальные фасеты кроме текущего
    const othersFiltered = baseItems.filter((item) =>
      specs.every((other) => other.id === spec.id || other.matches(item, state)),
    );

    if (spec.kind === 'boolean') {
      const matcher = spec.optionMatches;
      booleanCounts[spec.id] = matcher
        ? othersFiltered.reduce((acc, item) => acc + (matcher(item, 'true') ? 1 : 0), 0)
        : othersFiltered.length;
      if (state.booleans[spec.id]) {
        chips.push({
          id: `bool:${spec.id}`,
          facetId: spec.id,
          kind: 'boolean',
          label: spec.chipLabel ? spec.chipLabel('true', spec.label) : spec.label,
        });
      }
      continue;
    }

    const rawOptions = spec.deriveOptions ? spec.deriveOptions(items) : [...(spec.options ?? [])];
    const counts: Record<string, number> = {};
    for (const opt of rawOptions) counts[opt.value] = 0;

    if (spec.kind === 'exclude') {
      for (const opt of rawOptions) {
        const c = spec.optionMatches
          ? othersFiltered.reduce((acc, item) => acc + (spec.optionMatches!(item, opt.value) ? 1 : 0), 0)
          : othersFiltered.length;
        counts[opt.value] = c;
        excludeCounts[opt.value] = c;
      }
      optionCounts[spec.id] = counts;
      resolvedOptions[spec.id] = rawOptions.map((o) => ({ ...o, count: counts[o.value] ?? 0 }));
      for (const val of state.exclude) {
        const opt = rawOptions.find((o) => o.value === val);
        if (opt) {
          chips.push({
            id: `exclude:${val}`,
            facetId: spec.id,
            kind: 'exclude',
            value: val,
            label: spec.chipLabel ? spec.chipLabel(val, opt.label) : opt.label,
          });
        }
      }
      continue;
    }

    if (spec.kind === 'multi' || spec.kind === 'single') {
      if (spec.optionMatches) {
        for (const item of othersFiltered) {
          for (const opt of rawOptions) {
            if (spec.optionMatches(item, opt.value)) {
              counts[opt.value] = (counts[opt.value] ?? 0) + 1;
            }
          }
        }
      }
      optionCounts[spec.id] = counts;
      resolvedOptions[spec.id] = rawOptions.map((o) => ({ ...o, count: counts[o.value] ?? 0 }));

      if (spec.kind === 'multi') {
        const activeVals = state.multi[spec.id] ?? [];
        for (const val of activeVals) {
          const opt = rawOptions.find((o) => o.value === val);
          const optLabel = opt?.label ?? val;
          chips.push({
            id: `${spec.id}:${val}`,
            facetId: spec.id,
            kind: 'multi',
            value: val,
            label: spec.chipLabel ? spec.chipLabel(val, optLabel) : optLabel,
          });
        }
      } else {
        const activeVal = state.single[spec.id];
        if (activeVal) {
          const opt = rawOptions.find((o) => o.value === activeVal);
          const optLabel = opt?.label ?? activeVal;
          chips.push({
            id: `${spec.id}:${activeVal}`,
            facetId: spec.id,
            kind: 'single',
            value: activeVal,
            label: spec.chipLabel ? spec.chipLabel(activeVal, optLabel) : optLabel,
          });
        }
      }
    }
  }

  return {
    filtered,
    optionCounts,
    resolvedOptions,
    booleanCounts,
    excludeCounts,
    activeCount: countActiveFacets(state),
    chips,
  };
}

const MULTI_QUERY_KEYS = [
  'location_type',
  'activity_type',
  'duration',
  'included',
  'difficulty',
  'operator',
] as const;

const SINGLE_QUERY_KEYS = ['month', 'party', 'trip'] as const;
const BOOLEAN_QUERY_KEYS = ['has_availability', 'kids'] as const;
const VALID_PARTY_VALUES = new Set(['1', '2', '3-4', '5+']);

/** Сериализация состояния фасетов в URLSearchParams. Пустое состояние → пустой URLSearchParams (голый /catalog). */
export function serializeFacetStateToParams(
  state: FacetState,
  defaultSort = 'recommended',
): URLSearchParams {
  const params = new URLSearchParams();
  const q = state.search.trim();
  if (q) params.set('search', q);
  if (state.sort && state.sort !== defaultSort) params.set('sort', state.sort);
  if (state.priceMin != null && Number.isFinite(state.priceMin) && state.priceMin > 0) {
    params.set('price_min', String(Math.round(state.priceMin)));
  }
  if (state.priceMax != null && Number.isFinite(state.priceMax) && state.priceMax > 0) {
    params.set('price_max', String(Math.round(state.priceMax)));
  }
  for (const key of MULTI_QUERY_KEYS) {
    const vals = (state.multi[key] ?? []).filter(Boolean);
    if (vals.length > 0) params.set(key, vals.join(','));
  }
  for (const key of SINGLE_QUERY_KEYS) {
    const val = state.single[key];
    if (val) params.set(key, val);
  }
  for (const key of BOOLEAN_QUERY_KEYS) {
    if (state.booleans[key]) params.set(key, '1');
  }
  if (state.exclude.length > 0) {
    params.set('exclude', state.exclude.join(','));
  }
  return params;
}

function readParam(
  source: URLSearchParams | Record<string, string | string[] | undefined>,
  key: string,
): string {
  if (source instanceof URLSearchParams) return source.get(key) ?? '';
  const raw = source[key];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

function parsePositiveInt(raw: string): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

/**
 * Разбор URL-параметров в FacetState.
 * Поддерживает и новые мультизначения (?location_type=volcano,mountain), и
 * прежние deep-link (?price=0-25000, ?duration_type=day|multi_day).
 * Запрещённые/пустые параметры (verified_only, half_day, max_participants) игнорируются.
 */
export function parseFacetStateFromParams(
  source: URLSearchParams | Record<string, string | string[] | undefined>,
  defaultSort = 'recommended',
): FacetState {
  const state = createEmptyFacetState(defaultSort);

  const search = readParam(source, 'search').slice(0, 200);
  if (search) state.search = search;

  const sortRaw = readParam(source, 'sort');
  if (sortRaw === 'price_asc' || sortRaw === 'price_desc' || sortRaw === 'recommended') {
    state.sort = sortRaw;
  }

  let priceMin = parsePositiveInt(readParam(source, 'price_min'));
  let priceMax = parsePositiveInt(readParam(source, 'price_max'));
  // Обратная совместимость со старым ?price=0-25000 / 25000-60000 / 150000
  if (priceMin == null && priceMax == null) {
    const legacyPrice = readParam(source, 'price');
    if (legacyPrice) {
      const [lo, hi] = legacyPrice.split('-');
      const parsedLo = parsePositiveInt(lo ?? '');
      const parsedHi = parsePositiveInt(hi ?? '');
      if (parsedLo != null && parsedLo > 0) priceMin = parsedLo;
      if (parsedHi != null && parsedHi > 0) priceMax = parsedHi;
    }
  }
  state.priceMin = priceMin;
  state.priceMax = priceMax;

  for (const key of MULTI_QUERY_KEYS) {
    const raw = readParam(source, key);
    if (!raw) continue;
    const vals = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== 'half_day');
    if (vals.length > 0) state.multi[key] = Array.from(new Set(vals));
  }

  // Обратная совместимость со старым ?duration_type=day | multi_day (half_day убран)
  if (!state.multi.duration) {
    const legacyDur = readParam(source, 'duration_type');
    if (legacyDur === 'day') state.multi.duration = ['day'];
    else if (legacyDur === 'multi_day') state.multi.duration = ['2_3', '4_7', '8_plus'];
  }

  for (const key of SINGLE_QUERY_KEYS) {
    const raw = readParam(source, key).trim();
    if (!raw) continue;
    if (key === 'party' && !VALID_PARTY_VALUES.has(raw)) continue;
    state.single[key] = raw;
  }

  for (const key of BOOLEAN_QUERY_KEYS) {
    const raw = readParam(source, key).trim().toLowerCase();
    if (raw === '1' || raw === 'true') state.booleans[key] = true;
  }

  const excludeRaw = readParam(source, 'exclude');
  if (excludeRaw) {
    state.exclude = Array.from(
      new Set(
        excludeRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
  }

  return state;
}
