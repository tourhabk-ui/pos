/**
 * Группы мест на /map — один набор на фильтр, список над картой, слой карты
 * и указатель под ней. Одно правило — одно слово.
 *
 * ── 47 мест вне фильтра (31.12, #4920) ────────────────────────────────────
 *
 * Фильтр и указатель держали свои наборы. Долин, мысов, перевалов, пещер и
 * «Других мест» в фильтре не было: 322 места из 369. Бухты в фильтре звались
 * «Океан», в указателе — «Бухта». Теперь группы названы здесь, а «Другие
 * места» — всё, что не вошло в остальные: место без группы невозможно.
 *
 * ── «Леса и парки» без парков (14.10) ─────────────────────────────────────
 *
 * Чип сверял род места равенством: `forest` — только `forest`. Миграции 1240,
 * 1243 и 1246 дали заповедникам и паркам свои роды, и чип с подписью «Леса и
 * парки» перестал их показывать. Состав группы назван словами, а не выведен
 * из подписи.
 */

import { ON_ROUTE_FILTER } from '@/lib/places/on-route';

export interface PlaceGroup {
  id: string;
  label: string;
  kinds: readonly string[];
}

/** «Другие места»: род не записан или ни в одну группу не входит. */
export const OTHER_PLACES = 'other';

export const PLACE_GROUPS: readonly PlaceGroup[] = [
  { id: 'volcano',    label: 'Вулканы',               kinds: ['volcano'] },
  { id: 'hot_spring', label: 'Термальные источники',  kinds: ['hot_spring'] },
  { id: 'lake',       label: 'Озёра',                 kinds: ['lake'] },
  { id: 'mountain',   label: 'Горы',                  kinds: ['mountain'] },
  { id: 'pass',       label: 'Перевалы',              kinds: ['pass'] },
  { id: 'valley',     label: 'Долины и каньоны',      kinds: ['valley'] },
  { id: 'river',      label: 'Реки',                  kinds: ['river'] },
  { id: 'waterfall',  label: 'Водопады',              kinds: ['waterfall'] },
  { id: 'geyser',     label: 'Гейзеры',               kinds: ['geyser'] },
  { id: 'bay',        label: 'Бухты',                 kinds: ['bay'] },
  { id: 'cape',       label: 'Мысы',                  kinds: ['cape'] },
  { id: 'beach',      label: 'Пляжи',                 kinds: ['beach'] },
  { id: 'island',     label: 'Острова',               kinds: ['island'] },
  { id: 'rock',       label: 'Скалы',                 kinds: ['rock'] },
  { id: 'cave',       label: 'Пещеры',                kinds: ['cave'] },
  { id: 'viewpoint',  label: 'Смотровые площадки',    kinds: ['viewpoint'] },
  { id: 'forest',     label: 'Леса и парки',          kinds: ['forest', 'park', 'reserve', 'national_park', 'zakaznik'] },
  { id: 'museum',     label: 'Музеи',                 kinds: ['museum'] },
  { id: 'monument',   label: 'Памятники',             kinds: ['monument'] },
  { id: 'historical', label: 'Исторические места',    kinds: ['historical'] },
  { id: 'ethnic',     label: 'Этнокультура',          kinds: ['ethnic'] },
  { id: OTHER_PLACES, label: 'Другие места',          kinds: [] },
];

const GROUP_BY_KIND: ReadonlyMap<string, PlaceGroup> = new Map(
  PLACE_GROUPS.flatMap((g) => g.kinds.map((k) => [k, g] as const)),
);
const GROUP_BY_ID: ReadonlyMap<string, PlaceGroup> = new Map(PLACE_GROUPS.map((g) => [g.id, g]));
const OTHER_GROUP = GROUP_BY_ID.get(OTHER_PLACES) as PlaceGroup;

/** Группа места по его роду (`location_type`). Есть всегда. */
export function placeGroupOf(kind: string | null | undefined): PlaceGroup {
  return (kind ? GROUP_BY_KIND.get(kind) : undefined) ?? OTHER_GROUP;
}

/** Роды мест чипа: состав группы, а у чипа вне групп — один род по его имени. */
export function placeFilterKinds(filter: string): readonly string[] {
  return GROUP_BY_ID.get(filter)?.kinds ?? [filter];
}

/** Попадает ли место в чип — по его роду (`location_type`). */
export function placeMatchesFilter(kind: string | null | undefined, filter: string): boolean {
  if (filter === OTHER_PLACES) return placeGroupOf(kind) === OTHER_GROUP;
  return kind != null && placeFilterKinds(filter).includes(kind);
}

/**
 * Отбор слоя мест целиком: вид места (или «с маршрутом») и, если дан, точный
 * список мест по `id` слоя. Чего в слое нет — число туров, «Топ-16 МЧС», —
 * карта знает только списком (#4941). null — без отбора.
 */
export function placeLayerFilterExpr(filter: string | null | undefined, only: readonly string[] | null | undefined): unknown[] | null {
  const byKind = filter === ON_ROUTE_FILTER ? ['==', ['get', 'on_route'], true] : filter ? placeKindFilterExpr(filter) : null;
  const byId = only ? ['in', ['get', 'id'], ['literal', [...only]]] : null;
  return byKind && byId ? ['all', byKind, byId] : byKind ?? byId;
}

/** Выражение фильтра MapLibre по `kind` слоя мест — тот же состав чипа. */
export function placeKindFilterExpr(filter: string): unknown[] {
  if (filter === OTHER_PLACES) {
    return ['!', ['in', ['get', 'kind'], ['literal', [...GROUP_BY_KIND.keys()]]]];
  }
  const kinds = placeFilterKinds(filter);
  return kinds.length === 1
    ? ['==', ['get', 'kind'], kinds[0]]
    : ['in', ['get', 'kind'], ['literal', [...kinds]]];
}
