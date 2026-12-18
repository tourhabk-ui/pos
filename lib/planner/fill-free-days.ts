/**
 * Планер Ведара 2.0, этап 1 (слово владельца «го», 18.12): ноль пустых
 * «Свободных дней» по умолчанию.
 *
 * Экран /planner достраивает пропуски и хвост поездки свободными днями
 * (fillCalendarGaps), а дни «на своё усмотрение» движок оставляет, когда
 * места каталога не нашлись. Здесь такие дни — и только они — получают
 * место из базы, куда можно без гида (lib/planner/self-fill): не тур, без
 * цены, подписан «Самостоятельно». День отдыха по просьбе человека, резерв
 * на погоду, прилёт и отъезд не трогаются.
 *
 * Чистые функции без базы: места передаёт вызывающий.
 */
import { FREE_DAY_TITLE } from '@/lib/planner/calendar-days';
import type { ZoneId } from '@/lib/planner/constants';
import { NO_SELF_ROUTE_DAY_TITLE, NO_TOUR_DAY_TITLE } from '@/lib/planner/honest-day-titles';
import { selfPlaceDay, type SelfPlace } from '@/lib/planner/self-place-day';
import {
  emptyLedger, noteGap, noteVariety, pickVariedPlace, placedVariety, placeVarietyKey, type VarietyDay,
} from '@/lib/planner/day-variety';

/** Минимум полей дня, общий для движка и экрана. */
export interface FillableDay {
  day: number;
  type: string;
  zone: DayPlanZone;
  zoneShown?: string | null;
  title: string;
  description: string;
  activityType: string;
  priceFrom: number;
  priceTo: number;
  coords: [number, number];
  defaultTransport: string;
  allowedTransports: string[];
  difficulty: 'easy' | 'moderate' | 'hard';
  childFriendly: boolean;
  minChildAge: number;
  dayWarnings: string[];
  realTour?: unknown;
  placeHref?: string;
  weatherPoint?: [number, number];
}
type DayPlanZone = ZoneId;

const EMPTY_TITLES = new Set<string>([FREE_DAY_TITLE, NO_TOUR_DAY_TITLE, NO_SELF_ROUTE_DAY_TITLE]);

/** Пустой день плана: свободный день экрана или «на своё усмотрение» движка. */
export function isEmptyPlanDay(d: { type: string; title: string; realTour?: unknown }): boolean {
  if (d.realTour) return false;
  return EMPTY_TITLES.has(d.title) && (d.type === 'rest' || d.type === 'activity');
}

export function countEmptyPlanDays(days: ReadonlyArray<{ type: string; title: string; realTour?: unknown }>): number {
  return days.filter((d) => isEmptyPlanDay(d)).length;
}

function hrefPath(href: string, site: string): string {
  return site && href.startsWith(site) ? href.slice(site.length) : href;
}

/**
 * Пустые дни → самостоятельные места из базы, без повторов мест, которые уже
 * стоят в плане, и с правилом разнообразия движка. Мест нет (`null` или
 * пусто) — дни как были: выдуманного места нет (§4.0).
 * День отъезда (последний у приезжего) пустым не бывает и не заполняется.
 */
export function fillFreePlanDays<T extends FillableDay>(
  days: readonly T[],
  places: readonly SelfPlace[] | null,
  site = '',
): { days: T[]; filled: number[] } {
  const pool = (places ?? []).filter((p) => p.href.startsWith('/places/') || (site && p.href.startsWith(`${site}/places/`)));
  if (pool.length === 0) return { days: [...days], filled: [] };
  const taken = new Set<string>();
  for (const d of days) if (d.placeHref) taken.add(hrefPath(d.placeHref, site));
  const ledger = emptyLedger();
  const filled: number[] = [];
  const ordered = days.map((d, i) => ({ d, i })).sort((a, b) => a.d.day - b.d.day);
  const out = [...days];
  for (const { d, i } of ordered) {
    if (!isEmptyPlanDay(d) || d.type === ('departure' as string)) {
      const placed = placedVariety(d as unknown as VarietyDay);
      if (placed) noteVariety(ledger, placed.key, 1, placed.placeId); else noteGap(ledger);
      continue;
    }
    const place = pickVariedPlace(pool, ledger, taken, Math.max(...days.map((x) => x.day), 1));
    if (!place) { noteGap(ledger); continue; }
    taken.add(hrefPath(place.href, site));
    noteVariety(ledger, placeVarietyKey(place.type), 1);
    const made = selfPlaceDay(d.day, place, site);
    out[i] = ({
      ...made,
      zone: d.zone,
      ...(d.zoneShown !== undefined ? { zoneShown: d.zoneShown } : {}),
      weatherPoint: [place.lat, place.lng] as [number, number],
    }) as unknown as T;
    filled.push(d.day);
  }
  return { days: out, filled };
}

/**
 * Пропуски в номерах и хвост до `tripDays` — самостоятельными местами, а не
 * свободными днями. Без мест пропуски остаются пропусками: их, как раньше,
 * достроит свободными днями экран.
 */
export function fillMissingPlanDays<T extends FillableDay>(
  days: readonly T[],
  tripDays: number | null,
  places: readonly SelfPlace[] | null,
  site = '',
): { days: T[]; filled: number[] } {
  const pool = places ?? [];
  if (pool.length === 0 || days.length === 0) return { days: [...days], filled: [] };
  const sorted: T[] = [...days].sort((a, b) => a.day - b.day);
  const have = new Set(sorted.map((d) => d.day));
  const last = sorted[sorted.length - 1]!;
  const end = tripDays ?? (last.type === 'departure' ? last.day : last.day);
  const missing: number[] = [];
  for (let n = 1; n <= end; n++) if (!have.has(n)) missing.push(n);
  if (missing.length === 0) return { days: sorted, filled: [] };
  const blanks: T[] = missing.map((n) => {
    const near = [...sorted].reverse().find((d) => d.day < n) ?? sorted[0]!;
    return {
      day: n, type: 'rest', zone: near.zone, title: FREE_DAY_TITLE, description: '',
      activityType: 'rest', priceFrom: 0, priceTo: 0, coords: near.coords,
      defaultTransport: 'walking', allowedTransports: ['walking'], difficulty: 'easy',
      childFriendly: true, minChildAge: 0, dayWarnings: [],
    };
  }) as unknown as T[];
  const res = fillFreePlanDays([...sorted, ...blanks], pool, site);
  // Незаполненные заготовки не добавляем: пропуск остаётся пропуском.
  const kept = res.days.filter((d) => !(blanks.includes(d) && isEmptyPlanDay(d)));
  kept.sort((a, b) => a.day - b.day);
  return { days: kept, filled: res.filled };
}
