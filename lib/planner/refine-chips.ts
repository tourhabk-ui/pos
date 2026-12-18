/**
 * Планер Ведара 2.0, этап 1 (слово владельца «го», 18.12): чипы правок в
 * один тап над готовым планом — «Убрать свободные дни», «Ужать бюджет»,
 * «Добавить океан», «План Б по погоде».
 *
 * Чистые правила выбора дня и варианта; сеть и состояние экрана — в
 * app/planner/PlanRefineChips.tsx. Ничего не выдумывается: вариант — тур
 * витрины из /api/planner/day-options или место из базы.
 */
import { isEmptyPlanDay } from '@/lib/planner/fill-free-days';
import { currentDayTotal, isMultiDayTourDay, optionTotal, type CompareDay, type DayOption } from '@/lib/planner/day-options';
import {
  forecastIsBad, swapPlan, weatherDayKind, type PlanBDay,
} from '@/lib/planner/weather-plan-b';

export type RefineChip = 'fill' | 'budget' | 'ocean' | 'weather';

export const REFINE_CHIPS: ReadonlyArray<{ id: RefineChip; label: string }> = [
  { id: 'fill', label: 'Убрать свободные дни' },
  { id: 'budget', label: 'Ужать бюджет' },
  { id: 'ocean', label: 'Добавить океан' },
  { id: 'weather', label: 'План Б по погоде' },
];

type DayLike = Pick<CompareDay, 'day' | 'type' | 'title' | 'activityType'> & {
  realTour?: { tourId: string; durationDays?: number; lodgingIncluded?: boolean | null } | null;
  placeKind?: string;
  activityMode?: string;
};

const OCEAN_WORDS = /океан|мор[еяю]|морск|бухт|пляж|халактыр|катер|boat/i;

/** В плане уже есть океан: морская прогулка, побережье, пляж или бухта. */
export function planHasOcean(days: readonly DayLike[]): boolean {
  return days.some((d) => d.activityType === 'boat_trip' || d.activityType === 'sea'
    || d.placeKind === 'beach' || d.placeKind === 'bay' || d.placeKind === 'cape'
    || (d.type === 'activity' && OCEAN_WORDS.test(d.title)));
}

/**
 * Куда поставить океан: сначала пустой день, потом самостоятельное место,
 * потом день отдыха — но не прилёт, не отъезд и не день многодневного тура.
 * Нет такого дня — null.
 */
export function oceanTargetDay<T extends DayLike>(days: readonly T[]): T | null {
  const movable = days.filter((d) => d.type !== 'arrival' && d.type !== 'departure' && d.type !== 'buffer'
    && !isMultiDayTourDay(days as unknown as readonly CompareDay[], d as unknown as CompareDay));
  return movable.find((d) => isEmptyPlanDay(d))
    ?? movable.find((d) => d.activityType === 'self_place' || d.activityMode === 'self')
    ?? movable.find((d) => d.type === 'rest')
    ?? null;
}

/**
 * «Ужать бюджет»: для дня с туром — самый дешёвый вариант того же занятия
 * на эту дату, если он на группу дешевле текущего. Цена не прочитана —
 * вариант не сравнивается и не ставится.
 */
export function cheaperOption(day: CompareDay, options: readonly DayOption[], people: number): DayOption | null {
  const cur = currentDayTotal(day, people);
  if (cur == null) return null;
  let best: DayOption | null = null;
  let bestTotal = cur;
  for (const o of options) {
    if (day.realTour && o.id === day.realTour.tourId) continue;
    const t = optionTotal(o, people);
    if (t == null || !(t < bestTotal)) continue;
    best = o;
    bestTotal = t;
  }
  return best;
}

export type WeatherPlanB<T> =
  | { kind: 'swap'; day: number; with: number; note: string }
  | { kind: 'replace'; day: number; note: string }
  | { kind: 'none'; note: string };

/**
 * «План Б по погоде»: день, который решает погода (вертолёт, море,
 * восхождение) и у которого плохой прогноз, меняется местами с днём той же
 * зоны, где прогноз лучше (правило «Плана Б» дня, swapPlan). Плохого
 * прогноза нет — берётся первый такой день и предлагается замена из
 * каталога без вертолёта и моря. Таких дней нет — сказано прямо.
 */
export function weatherPlanB<T extends PlanBDay & DayLike>(days: readonly T[]): WeatherPlanB<T> {
  const sensitive = days.filter((d) => weatherDayKind(d) !== null
    && !isMultiDayTourDay(days as unknown as readonly CompareDay[], d as unknown as CompareDay));
  if (sensitive.length === 0) {
    return { kind: 'none', note: 'В плане нет дней, которые решает погода (вертолёт, море, восхождение), — переставлять нечего.' };
  }
  const bad = sensitive.find((d) => forecastIsBad(d.weatherForecast));
  const target = bad ?? sensitive[0]!;
  const swaps = swapPlan(days, target.day, 3);
  const better = swaps.options.find((o) => o.comparison === 'better') ?? (bad ? undefined : swaps.options.find((o) => o.comparison !== 'worse'));
  if (better) {
    return {
      kind: 'swap', day: target.day, with: better.day,
      note: `День ${target.day} «${target.title}» поменялся местами с днём ${better.day} «${better.title}»: ${better.facts}, ${better.comparison === 'better' ? 'по прогнозу там лучше' : 'по прогнозу там примерно так же'}.`,
    };
  }
  return {
    kind: 'replace', day: target.day,
    note: bad
      ? `День ${target.day} «${target.title}»: прогноз плохой, а поменяться местами не с чем — ищем замену без вертолёта и моря.`
      : `День ${target.day} «${target.title}» зависит от погоды — ищем замену без вертолёта и моря.`,
  };
}
