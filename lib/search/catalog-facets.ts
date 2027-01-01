/**
 * Фасеты каталога туров (/catalog, Фаза 1).
 *
 * Все стоп-правила соблюдены:
 * - «Проверенный оператор» / verified_only отсутствует;
 * - сырые поля вместимости (max_participants / min_participants / maxGroupSize) не отдаются в клиент — используется только обезличенный серверный массив party_buckets;
 * - пустой half_day убран;
 * - исключения «Без …» безопасны к NULL (как IS DISTINCT FROM в SQL);
 * - при выключенном фильтре сложности туры с difficulty = null не скрываются;
 * - в сезонности показана честная пометка о турах без указанного сезона.
 */

import { activityLabel, locationLabel } from '@/lib/tours/labels';
import type { FacetOptionDef, FacetSpec, FacetState, QuickPreset } from '@/lib/search/facets';
import { QUERY_STOP_WORDS, sopkaTerms, stemRu, translateEn } from '@/lib/search/query-words';
import { tourFitsPlan, tourQueryPlan } from '@/lib/search/tour-query-plan';
export type { QuickPreset };

export type PartySizeBucket = '1' | '2' | '3-4' | '5+';

export const PARTY_SIZE_OPTIONS: readonly { value: PartySizeBucket; label: string; chipLabel: string }[] = [
  { value: '1', label: '1', chipLabel: '1 человек' },
  { value: '2', label: '2', chipLabel: '2 человека' },
  { value: '3-4', label: '3–4', chipLabel: '3–4 человека' },
  { value: '5+', label: '5+', chipLabel: '5+ человек' },
];

export const VALID_PARTY_BUCKETS: ReadonlySet<string> = new Set(PARTY_SIZE_OPTIONS.map((o) => o.value));

export interface TourPartyBucketInput {
  minParticipants?: number | null;
  maxParticipants?: number | null;
  maxFreeSpots?: number | null;
  keepsSchedule?: boolean | null;
  hasAvailability?: boolean | null;
  anyDayOpen?: boolean | null;
}

/**
 * Вычисляет обезличенные серверные бакеты числа участников из вместимости и
 * свободных мест. Сырые числа вместимости в браузер, DOM и JSON не передаются.
 */
export function computeTourPartyBuckets(input: TourPartyBucketInput): PartySizeBucket[] {
  const minRaw = input.minParticipants != null ? Number(input.minParticipants) : 1;
  const minP = Number.isFinite(minRaw) && minRaw >= 1 ? Math.floor(minRaw) : 1;

  const maxRaw = input.maxParticipants != null ? Number(input.maxParticipants) : null;
  const maxP = maxRaw != null && Number.isFinite(maxRaw) && maxRaw >= 1 ? Math.floor(maxRaw) : null;

  const freeRaw = input.maxFreeSpots != null ? Number(input.maxFreeSpots) : null;
  const freeSpots = freeRaw != null && Number.isFinite(freeRaw) && freeRaw >= 1 ? Math.floor(freeRaw) : null;

  let effectiveMax: number | null = maxP;
  if (input.keepsSchedule && input.hasAvailability && !input.anyDayOpen && freeSpots != null) {
    effectiveMax = maxP != null ? Math.min(maxP, freeSpots) : freeSpots;
  }

  const buckets: PartySizeBucket[] = [];
  if (minP <= 1 && (effectiveMax == null || effectiveMax >= 1)) buckets.push('1');
  if (minP <= 2 && (effectiveMax == null || effectiveMax >= 2)) buckets.push('2');
  if (minP <= 4 && (effectiveMax == null || effectiveMax >= 3)) buckets.push('3-4');
  if (effectiveMax == null || effectiveMax >= 5) buckets.push('5+');
  return buckets;
}

const TOUR_KIDS_EXCLUDE_RE =
  /без\s+детей|не\s+(?:подходит\s+)?для\s+детей|детям\s+запрещ|только\s+18\+|(?:от|с)\s+1[4-9]\s+лет|\b18\+/i;
const TOUR_KIDS_INCLUDE_RE =
  /дет[ьиейя]|реб[её]н|семейн|с\s+детьми|для\s+всей\s+семьи/i;

/**
 * Честная проверка «С детьми» по реальным полям тура (без выдуманного min_age):
 * лёгкий маршрут или явное семейное/детское упоминание, без сложной категории и возрастных ограничений.
 */
export function isTourKidsFriendly(
  tour: Pick<CatalogFacetTour, 'difficulty' | 'title' | 'short_description' | 'description' | 'kids_friendly'>,
): boolean {
  if (typeof tour.kids_friendly === 'boolean') return tour.kids_friendly;
  const diff = normalizeTourDifficulty(tour.difficulty);
  if (diff === 'hard') return false;
  const text = [tour.title, tour.short_description ?? '', tour.description ?? ''].join(' ');
  if (TOUR_KIDS_EXCLUDE_RE.test(text)) return false;
  if (diff === 'easy') return true;
  return TOUR_KIDS_INCLUDE_RE.test(text);
}

export interface CatalogFacetTour {
  id: number;
  title: string;
  /** Тексты нужны только поиску. Каталог дочитывает их, когда человек ищет; не пришли — undefined. */
  description?: string | null;
  short_description?: string | null;
  base_price: number;
  activity_type: string | null;
  location_type: string | null;
  location_name: string | null;
  duration_hours: number | null;
  duration_type: string | null;
  multi_day_count: number | null;
  difficulty: string | null;
  included?: string[] | null;
  /** Ответы фильтров «С детьми» и «Что включено», посчитанные сервером (`toCatalogTour`). */
  kids_friendly?: boolean;
  included_groups?: readonly string[];
  season_start: string | null;
  season_end: string | null;
  operator_id: string;
  operator_name: string;
  has_availability?: boolean | null;
  /** Обезличенные серверные бакеты числа участников (сырые числа вместимости в клиент не передаются). */
  party_buckets?: readonly PartySizeBucket[] | null;
}

export const CATALOG_PRICE_CHIPS: readonly { label: string; max: number }[] = [
  { label: 'до 15 000', max: 15000 },
  { label: 'до 25 000', max: 25000 },
  { label: 'до 60 000', max: 60000 },
];

export const DURATION_BUCKETS: readonly FacetOptionDef[] = [
  { value: 'day', label: '1 день' },
  { value: '2_3', label: '2–3 дня' },
  { value: '4_7', label: '4–7 дней' },
  { value: '8_plus', label: '8+ дней' },
];

export const CATALOG_DIFFICULTY_OPTIONS: readonly FacetOptionDef[] = [
  { value: 'easy', label: 'Лёгкий' },
  { value: 'medium', label: 'Средний' },
  { value: 'hard', label: 'Сложный' },
];

export const SEASON_MONTH_OPTIONS: readonly FacetOptionDef[] = [
  { value: '1', label: 'Январь' },
  { value: '2', label: 'Февраль' },
  { value: '3', label: 'Март' },
  { value: '4', label: 'Апрель' },
  { value: '5', label: 'Май' },
  { value: '6', label: 'Июнь' },
  { value: '7', label: 'Июль' },
  { value: '8', label: 'Август' },
  { value: '9', label: 'Сентябрь' },
  { value: '10', label: 'Октябрь' },
  { value: '11', label: 'Ноябрь' },
  { value: '12', label: 'Декабрь' },
];

export const INCLUDED_GROUPS: readonly { value: string; label: string; pattern: RegExp }[] = [
  {
    value: 'transfer',
    label: 'Трансфер',
    pattern: /трансфер|транспорт|переезд|доставк|вахтовк|внедорожн|вездеход|снегоход|аэропорт|перел[её]т|вертол[её]т|катер|яхт|лодк/i,
  },
  {
    value: 'food',
    label: 'Питание',
    pattern: /питан|завтрак|обед|ужин|перекус|чай|кофе|ланч|повар|кухн|бутерброд|уха|шведский стол/i,
  },
  {
    value: 'guide',
    label: 'Гид',
    pattern: /гид|экскурсовод|инструктор|сопровожд|проводник|экскурсионн/i,
  },
  {
    value: 'accommodation',
    label: 'Проживание',
    pattern: /проживан|отел|гостиниц|баз[аыеу]|ноч[ьией]|размещен|кемпинг|домик|коттедж|хостел/i,
  },
  {
    value: 'gear',
    label: 'Снаряжение',
    pattern: /снаряжен|экипировк|спальник|кошки|палки|каск|жилет|костюм|удочк|снаст|сапог|шлем|очки|инвентар|оборудован|палатк/i,
  },
  {
    value: 'permits',
    label: 'Пропуска и билеты',
    pattern: /пропуск|разрешен|билет|входн|сбор|парк|заповедник|музей|аквацентр|источник|бассейн|посещени/i,
  },
];

export const CATALOG_EXCLUDE_OPTIONS: readonly FacetOptionDef[] = [
  { value: 'helicopter', label: 'Без вертолёта' },
  { value: 'hard_climb', label: 'Без сложного подъёма' },
];

export const CATALOG_QUICK_PRESETS: readonly QuickPreset[] = [
  {
    id: 'one-day',
    label: 'На 1 день',
    isActive: (s) => (s.multi.duration ?? []).includes('day') && (s.multi.duration ?? []).length === 1,
    toggle: (s) => {
      const active = (s.multi.duration ?? []).includes('day') && (s.multi.duration ?? []).length === 1;
      const multi = { ...s.multi };
      if (active) delete multi.duration;
      else multi.duration = ['day'];
      return { ...s, multi };
    },
  },
  {
    id: 'multi-day',
    label: 'Многодневные',
    isActive: (s) => {
      const d = s.multi.duration ?? [];
      return d.includes('2_3') && d.includes('4_7') && d.includes('8_plus') && !d.includes('day');
    },
    toggle: (s) => {
      const d = s.multi.duration ?? [];
      const active = d.includes('2_3') && d.includes('4_7') && d.includes('8_plus') && !d.includes('day');
      const multi = { ...s.multi };
      if (active) delete multi.duration;
      else multi.duration = ['2_3', '4_7', '8_plus'];
      return { ...s, multi };
    },
  },
  {
    id: 'beginner',
    label: 'Новичку',
    isActive: (s) => (s.multi.difficulty ?? []).includes('easy'),
    toggle: (s) => {
      const prev = s.multi.difficulty ?? [];
      const next = prev.includes('easy') ? prev.filter((v) => v !== 'easy') : [...prev, 'easy'];
      const multi = { ...s.multi };
      if (next.length > 0) multi.difficulty = next;
      else delete multi.difficulty;
      return { ...s, multi };
    },
  },
  {
    id: 'available',
    label: 'Есть свободные даты',
    isActive: (s) => Boolean(s.booleans.has_availability),
    toggle: (s) => {
      const booleans = { ...s.booleans };
      if (booleans.has_availability) delete booleans.has_availability;
      else booleans.has_availability = true;
      return { ...s, booleans };
    },
  },
  {
    id: 'under-25k',
    label: 'До 25 000 ₽',
    isActive: (s) => s.priceMax === 25000 && s.priceMin == null,
    toggle: (s) =>
      s.priceMax === 25000 && s.priceMin == null
        ? { ...s, priceMax: null }
        : { ...s, priceMin: null, priceMax: 25000 },
  },
  {
    id: 'kids',
    label: 'С детьми',
    isActive: (s) => Boolean(s.booleans.kids),
    toggle: (s) => {
      const booleans = { ...s.booleans };
      if (booleans.kids) delete booleans.kids;
      else booleans.kids = true;
      return { ...s, booleans };
    },
  },
  {
    id: 'no-helicopter',
    label: 'Без вертолёта',
    isActive: (s) => s.exclude.includes('helicopter'),
    toggle: (s) => ({
      ...s,
      exclude: s.exclude.includes('helicopter')
        ? s.exclude.filter((v) => v !== 'helicopter')
        : [...s.exclude, 'helicopter'],
    }),
  },
];

export function tourDurationBucket(tour: Pick<CatalogFacetTour, 'duration_type' | 'multi_day_count'>): string | null {
  if (tour.duration_type === 'day' || tour.duration_type === 'single_day') return 'day';
  if (tour.duration_type === 'multi_day') {
    const days = tour.multi_day_count != null ? Number(tour.multi_day_count) : null;
    if (days == null || !Number.isFinite(days)) return '2_3';
    if (days <= 3) return '2_3';
    if (days <= 7) return '4_7';
    return '8_plus';
  }
  return null;
}

export function normalizeTourDifficulty(raw: string | null | undefined): 'easy' | 'medium' | 'hard' | null {
  if (!raw) return null;
  const v = raw.toLowerCase();
  if (v === 'easy') return 'easy';
  if (v === 'medium' || v === 'moderate') return 'medium';
  if (v === 'hard' || v === 'difficult' || v === 'extreme' || v === 'expert') return 'hard';
  return null;
}

export function tourIncludedGroups(included: string[] | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!included || included.length === 0) return out;
  const joined = included.join(' | ');
  for (const g of INCLUDED_GROUPS) {
    if (g.pattern.test(joined)) out.add(g.value);
  }
  return out;
}

function includedGroupsOf(tour: CatalogFacetTour): ReadonlySet<string> {
  return tour.included_groups ? new Set(tour.included_groups) : tourIncludedGroups(tour.included);
}

type HeavyFields = 'description' | 'short_description' | 'included';

/**
 * Тур для первого HTML каталога: без текстов, которых карточка не показывает.
 * Полные описания 77 туров были третью веса страницы (31.12). Фильтры при этом
 * отвечают так же: их ответы посчитаны здесь теми же правилами по полному туру.
 */
export function toCatalogTour<T extends CatalogFacetTour>(
  tour: T,
): Omit<T, HeavyFields> & { kids_friendly: boolean; included_groups: string[] } {
  const { description: _d, short_description: _s, included: _i, ...card } = tour;
  return { ...card, kids_friendly: isTourKidsFriendly(tour), included_groups: [...tourIncludedGroups(tour.included)] };
}

function parseMonth(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = /^\d{4}-(\d{2})/.exec(iso);
  if (!m) return null;
  const num = Number(m[1]);
  return num >= 1 && num <= 12 ? num : null;
}

/** Проверяет, попадает ли месяц (1–12) в окно season_start..season_end, включая зимний переход через Новый год. */
export function tourMatchesMonth(
  tour: Pick<CatalogFacetTour, 'season_start' | 'season_end'>,
  month: number,
): boolean {
  const start = parseMonth(tour.season_start);
  const end = parseMonth(tour.season_end);
  if (start == null || end == null) return false;
  if (start <= end) return month >= start && month <= end;
  // Переход через год (например, ноябрь — апрель: 11..4)
  return month >= start || month <= end;
}

export function countToursWithoutSeason(tours: readonly Pick<CatalogFacetTour, 'season_start' | 'season_end'>[]): number {
  let n = 0;
  for (const t of tours) {
    if (parseMonth(t.season_start) == null || parseMonth(t.season_end) == null) n += 1;
  }
  return n;
}

/** NULL-безопасная проверка исключений «Без …». */
export function tourPassesExclude(tour: CatalogFacetTour, excludeKey: string): boolean {
  if (excludeKey === 'helicopter') {
    if (tour.activity_type === 'helicopter') return false;
    if (/вертол[её]т/i.test(tour.title)) return false;
    return true;
  }
  if (excludeKey === 'hard_climb') {
    // NULL-safe (как IS DISTINCT FROM 'hard'): туры без указанной сложности не скрываются
    return normalizeTourDifficulty(tour.difficulty) !== 'hard';
  }
  return true;
}

/**
 * Клиентский поиск по названию, описанию, месту и оператору (регистронезависимо,
 * е/ё). Слово находится как набрано или основой с начала слова («вулканы» —
 * «вулкан»); время и длина поездки сверяются с полями тура, а не с текстом
 * (lib/search/tour-query-plan).
 */
export function matchCatalogTourSearch(tour: CatalogFacetTour, query: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
  const hay = norm(
    [
      tour.title,
      tour.short_description ?? '',
      tour.description ?? '',
      tour.location_name ?? '',
      tour.operator_name,
      tour.activity_type ? activityLabel(tour.activity_type) : '',
      tour.location_type ? locationLabel(tour.location_type) : '',
    ].join(' '),
  );
  const asTyped = norm(query).split(/\s+/).filter(Boolean);
  if (asTyped.every((w) => hay.includes(w))) return true;
  const plan = tourQueryPlan(query);
  if (!tourFitsPlan(tour, plan)) return false;
  const words = norm(plan.rest).split(/[^a-zа-я0-9-]+/).filter((w) => w && !QUERY_STOP_WORDS.has(w));
  if (words.length === 0) return plan.narrowed;
  const tokens = ` ${hay.split(/[^a-zа-я0-9]+/).join(' ')}`;
  const stems = words.map((w) => translateEn(w) ?? [stemRu(w)]);
  const sopka = sopkaTerms(words.map(stemRu));
  return words.every((w, i) => hay.includes(w)
    || stems[i].some((s) => tokens.includes(` ${s}`))
    || (sopka[i] && tokens.includes(' вулкан')));
}

function locationOptionLabel(raw: string): string {
  if (raw === 'city') return 'Город';
  if (raw === 'hot_spring') return 'Источники';
  return locationLabel(raw);
}

/** Полный набор фасетов каталога туров (Фаза 1). */
export function buildCatalogFacetSpecs<T extends CatalogFacetTour>(
  tours: readonly T[],
): FacetSpec<T>[] {
  const noSeasonCount = countToursWithoutSeason(tours);
  const seasonNote =
    noSeasonCount > 0
      ? `У ${noSeasonCount} туров сезон не указан — при выборе месяца показаны только туры с датами сезона.`
      : undefined;

  return [
    {
      id: 'party',
      label: 'Сколько человек',
      kind: 'single',
      hiddenInSections: true,
      options: PARTY_SIZE_OPTIONS.map(({ value, label }) => ({ value, label })),
      optionMatches: (tour, val) =>
        Array.isArray(tour.party_buckets) && tour.party_buckets.includes(val as PartySizeBucket),
      matches: (tour, state) => {
        const val = state.single.party;
        if (!val || !VALID_PARTY_BUCKETS.has(val)) return true;
        return Array.isArray(tour.party_buckets) && tour.party_buckets.includes(val as PartySizeBucket);
      },
      chipLabel: (val, fallback) =>
        PARTY_SIZE_OPTIONS.find((o) => o.value === val)?.chipLabel ?? fallback,
    },
    {
      id: 'kids',
      label: 'С детьми',
      kind: 'boolean',
      hiddenInSections: true,
      optionMatches: (tour) => isTourKidsFriendly(tour),
      matches: (tour, state) => !state.booleans.kids || isTourKidsFriendly(tour),
      chipLabel: () => 'С детьми',
    },
    {
      id: 'price',
      label: 'Цена за человека, ₽',
      kind: 'range',
      defaultOpen: true,
      matches: (tour, state) => {
        const price = Number(tour.base_price);
        if (!Number.isFinite(price)) return state.priceMin == null && state.priceMax == null;
        if (state.priceMin != null && price < state.priceMin) return false;
        if (state.priceMax != null && price > state.priceMax) return false;
        return true;
      },
    },
    {
      id: 'location_type',
      label: 'Тип локации',
      kind: 'multi',
      defaultOpen: true,
      deriveOptions: (items) => {
        const counts = new Map<string, number>();
        for (const item of items) {
          if (item.location_type) counts.set(item.location_type, (counts.get(item.location_type) ?? 0) + 1);
        }
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([value]) => ({ value, label: locationOptionLabel(value) }));
      },
      optionMatches: (tour, val) => tour.location_type === val,
      matches: (tour, state) => {
        const vals = state.multi.location_type;
        if (!vals || vals.length === 0) return true;
        return tour.location_type != null && vals.includes(tour.location_type);
      },
    },
    {
      id: 'activity_type',
      label: 'Вид отдыха',
      kind: 'multi',
      defaultOpen: true,
      deriveOptions: (items) => {
        const counts = new Map<string, number>();
        for (const item of items) {
          if (item.activity_type) counts.set(item.activity_type, (counts.get(item.activity_type) ?? 0) + 1);
        }
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([value]) => ({ value, label: activityLabel(value) }));
      },
      optionMatches: (tour, val) => tour.activity_type === val,
      matches: (tour, state) => {
        const vals = state.multi.activity_type;
        if (!vals || vals.length === 0) return true;
        return tour.activity_type != null && vals.includes(tour.activity_type);
      },
    },
    {
      id: 'duration',
      label: 'Длительность',
      kind: 'multi',
      defaultOpen: true,
      options: DURATION_BUCKETS,
      optionMatches: (tour, val) => tourDurationBucket(tour) === val,
      matches: (tour, state) => {
        const vals = state.multi.duration;
        if (!vals || vals.length === 0) return true;
        const b = tourDurationBucket(tour);
        return b != null && vals.includes(b);
      },
    },
    {
      id: 'month',
      label: 'Сезон и даты',
      kind: 'single',
      defaultOpen: true,
      note: seasonNote,
      options: SEASON_MONTH_OPTIONS,
      optionMatches: (tour, val) => {
        const m = Number(val);
        return Number.isInteger(m) && tourMatchesMonth(tour, m);
      },
      matches: (tour, state) => {
        const val = state.single.month;
        if (!val) return true;
        const m = Number(val);
        return Number.isInteger(m) && tourMatchesMonth(tour, m);
      },
    },
    {
      id: 'has_availability',
      label: 'Только со свободными датами',
      kind: 'boolean',
      defaultOpen: true,
      optionMatches: (tour) => Boolean(tour.has_availability),
      matches: (tour, state) => !state.booleans.has_availability || Boolean(tour.has_availability),
      chipLabel: () => 'Есть свободные даты',
    },
    {
      id: 'included',
      label: 'Что включено',
      kind: 'multi',
      defaultOpen: true,
      options: INCLUDED_GROUPS.map(({ value, label }) => ({ value, label })),
      optionMatches: (tour, val) => includedGroupsOf(tour).has(val),
      matches: (tour, state) => {
        const vals = state.multi.included;
        if (!vals || vals.length === 0) return true;
        const groups = includedGroupsOf(tour);
        // Выбраны пункты «что включено» — требуем все выбранные (AND)
        return vals.every((v) => groups.has(v));
      },
    },
    {
      id: 'difficulty',
      label: 'Сложность',
      kind: 'multi',
      defaultOpen: false,
      options: CATALOG_DIFFICULTY_OPTIONS,
      optionMatches: (tour, val) => normalizeTourDifficulty(tour.difficulty) === val,
      matches: (tour, state) => {
        const vals = state.multi.difficulty;
        // При выключенном фильтре туры с difficulty = null не скрываются
        if (!vals || vals.length === 0) return true;
        const d = normalizeTourDifficulty(tour.difficulty);
        return d != null && vals.includes(d);
      },
    },
    {
      id: 'exclude',
      label: 'Исключить',
      kind: 'exclude',
      defaultOpen: false,
      options: CATALOG_EXCLUDE_OPTIONS,
      optionMatches: (tour, val) => tourPassesExclude(tour, val),
      matches: (tour, state) => {
        if (state.exclude.length === 0) return true;
        return state.exclude.every((key) => tourPassesExclude(tour, key));
      },
    },
    {
      id: 'operator',
      label: 'Оператор',
      kind: 'multi',
      defaultOpen: false,
      deriveOptions: (items) => {
        const map = new Map<string, { name: string; count: number }>();
        for (const item of items) {
          const prev = map.get(item.operator_id);
          if (prev) prev.count += 1;
          else map.set(item.operator_id, { name: item.operator_name, count: 1 });
        }
        return [...map.entries()]
          .sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name, 'ru'))
          .map(([value, info]) => ({ value, label: info.name }));
      },
      optionMatches: (tour, val) => tour.operator_id === val,
      matches: (tour, state) => {
        const vals = state.multi.operator;
        if (!vals || vals.length === 0) return true;
        return vals.includes(tour.operator_id);
      },
    },
  ];
}
