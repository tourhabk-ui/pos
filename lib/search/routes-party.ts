/**
 * Фильтр «Кто и как едет» на /routes (фаза 2B, #4592).
 *
 * Тот же блок, что на /places (PR #4446): «Сам, без тура», «С детьми» и
 * «Как добраться». Правила взяты у мест (lib/search/places-facets), с
 * поправкой на маршрут:
 *   - маршрут — это путь, по которому идут сами, поэтому «Сам, без тура» —
 *     маршрут, кроме закрытого, экстремального, похода 4–6 категории и тех,
 *     где описание говорит «только с гидом» / «только на вертолёте». Описания
 *     нет — не знаем, и в отбор маршрут не попадает (§4.0, 25.12);
 *   - «С детьми» — как у мест: не сложный и не экстремальный, без запретов
 *     для детей, лёгкий или с упоминанием детей/семьи;
 *   - «Как добраться» — по описанию маршрута, теми же выражениями, что у мест.
 * Закрытие — то же, что прячет плашку цены на карточке: isOpen === false или
 * проверенное закрытие по slug (lib/routes/closures).
 *
 * Сырого размера группы здесь нет и в ответе каталога он не появляется.
 */
import {
  KIDS_INCLUDE_RE,
  placeAccessModes,
  PLACE_ACCESS_OPTIONS,
  type PlaceAccessMode,
} from '@/lib/search/places-facets';
import { placeClosure, routeClosure } from '@/lib/routes/closures';

export interface RoutePartyItem {
  title?: string | null;
  description?: string | null;
  difficulty?: string | null;
  isOpen?: boolean | null;
  urlSlug?: string | null;
  slug?: string | null;
  accessInfo?: string | null;
}

export interface RoutePartyFilter {
  selfGuided: boolean;
  kids: boolean;
  access: PlaceAccessMode[];
}

export interface RoutePartyCounts {
  selfGuided: number;
  kids: number;
  access: Record<PlaceAccessMode, number>;
}

const GUIDED_OR_HELI_ONLY_RE =
  /только\s+в\s+сопровождении|только\s+с\s+(?:гидом|сотрудник|инспектор|экскурсовод)|только\s+(?:на\s+)?вертол[её]т|вертол[её]тн(?:ая|ой|ым)\s+заброск|добраться\s+можно\s+только\s+(?:на\s+)?вертол[её]т|закрыт[оа]?\s+для\s+самостоятельн/i;

const KIDS_EXCLUDE_RE =
  /без\s+детей|не\s+(?:подходит\s+)?для\s+детей|детям\s+запрещ|опасно\s+для\s+детей|\b18\+/i;

/**
 * Поход 4–6 категории сложности — спортивный, для подготовленной группы.
 * Записи одной и той же категории: «5 категории», «5-й категории», «5Б»,
 * «V категории», «пятой категории», «5 к.с.», «категория сложности 5».
 * «Категория 4х4» — про машину, не про поход.
 */
const SPORT_GRADE = '(?:[4-6]\\s*[абab]?|IV|VI?|четв[её]рт[а-яё]*|пят(?:ой|ая|ую)|шест(?:ой|ая|ую))';
const SPORT_CATEGORY_RE = new RegExp(
  `(?:^|[^0-9a-zа-яё])${SPORT_GRADE}(?:\\s*-?\\s*(?:й|ой|ая|я))?\\s*(?:категори|к\\s*[./]\\s*с(?![а-яё]))`
  + `|(?:категори[а-яё]*|к\\s*[./]\\s*с\\.?)\\s*(?:сложности)?\\s*[:—–-]?\\s*(?:(?:[1-3]\\s*[абab]?|I{1,3})\\s*[—–-]\\s*)?${SPORT_GRADE}(?![0-9a-zа-яё×])`,
  'i',
);

const ACCESS_VALUES = new Set<string>(PLACE_ACCESS_OPTIONS.map((o) => o.value));

export function isRouteClosed(item: Pick<RoutePartyItem, 'isOpen' | 'urlSlug' | 'slug'>): boolean {
  if (item.isOpen === false) return true;
  for (const slug of [item.urlSlug, item.slug]) {
    if (!slug) continue;
    if (routeClosure(slug)?.closed === true || placeClosure(slug)?.closed === true) return true;
  }
  return false;
}

export function isRouteSelfGuided(item: RoutePartyItem): boolean {
  if (isRouteClosed(item)) return false;
  const text = [item.accessInfo ?? '', item.description ?? ''].join(' ');
  if (!text.trim()) return false;
  const diff = item.difficulty?.toLowerCase() ?? '';
  if (diff === 'extreme' || diff.startsWith('экстрем')) return false;
  if (SPORT_CATEGORY_RE.test(`${item.title ?? ''} ${text}`)) return false;
  return !GUIDED_OR_HELI_ONLY_RE.test(text);
}

export function isRouteKidsFriendly(item: RoutePartyItem): boolean {
  if (isRouteClosed(item)) return false;
  const diff = item.difficulty?.toLowerCase().replace(/ё/g, 'е') ?? '';
  if (diff === 'hard' || diff === 'extreme' || diff.startsWith('сложн') || diff.startsWith('экстрем')) return false;
  const text = [item.accessInfo ?? '', item.description ?? ''].join(' ');
  if (KIDS_EXCLUDE_RE.test(text)) return false;
  if (KIDS_INCLUDE_RE.test(text)) return true;
  return diff === 'easy' || diff.startsWith('лег');
}

export function routeAccessModes(item: RoutePartyItem): PlaceAccessMode[] {
  return placeAccessModes({ accessInfo: item.accessInfo ?? null, description: item.description ?? '' });
}

export function routeMatchesParty(item: RoutePartyItem, f: RoutePartyFilter): boolean {
  if (f.selfGuided && !isRouteSelfGuided(item)) return false;
  if (f.kids && !isRouteKidsFriendly(item)) return false;
  if (f.access.length > 0) {
    const modes = routeAccessModes(item);
    if (!f.access.some((m) => modes.includes(m))) return false;
  }
  return true;
}

export function routePartyActive(f: RoutePartyFilter): boolean {
  return f.selfGuided || f.kids || f.access.length > 0;
}

export function routePartyCounts(items: readonly RoutePartyItem[]): RoutePartyCounts {
  const counts: RoutePartyCounts = { selfGuided: 0, kids: 0, access: { car: 0, '4x4': 0, walk: 0 } };
  for (const it of items) {
    if (isRouteSelfGuided(it)) counts.selfGuided++;
    if (isRouteKidsFriendly(it)) counts.kids++;
    for (const m of routeAccessModes(it)) counts.access[m]++;
  }
  return counts;
}

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function readParam(source: ParamSource, key: string): string {
  if (source instanceof URLSearchParams) return source.get(key) ?? '';
  const v = source[key];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

export function parseRoutePartyFilter(source: ParamSource): RoutePartyFilter {
  const truthy = (v: string) => v === '1' || v === 'true';
  const access = [...new Set(readParam(source, 'access').split(',').map((s) => s.trim()).filter((s) => ACCESS_VALUES.has(s)))] as PlaceAccessMode[];
  return {
    selfGuided: truthy(readParam(source, 'self_guided')),
    kids: truthy(readParam(source, 'kids')),
    access,
  };
}
