/**
 * Площадки на графиках: какие показаны отдельным цветом, а какие сложены в
 * «Остальные». Цвет закреплён за площадкой по всему реестру, а не по тому, что
 * сейчас отфильтровано: фильтр не перекрашивает оставшиеся.
 */
export const OTHER_SERIES = 'other-platforms';
/** Метки не сошлись ни с одной публикацией реестра. */
export const UNLINKED_SERIES = 'unlinked';
/** Одни и те же метки стоят у публикаций разных площадок. */
export const SHARED_SERIES = 'shared';

/** Столько цветов прошли проверку на различимость (--chart-1 … --chart-7). */
const SLOTS = 7;

/** Площадки со своим цветом, в порядке цветов: семь с наибольшим числом публикаций. */
export function platformSlots(publications: ReadonlyArray<{ platform: string }>): string[] {
  const count = new Map<string, number>();
  for (const p of publications) count.set(p.platform, (count.get(p.platform) ?? 0) + 1);
  return rankedSlots(count);
}

/** Семь площадок с наибольшим числом переходов: иначе ChatGPT без публикаций красился бы как «остальные». */
export function visitSlots(rows: ReadonlyArray<{ platform: string; visits: number }>): string[] {
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.platform, (count.get(r.platform) ?? 0) + r.visits);
  return rankedSlots(count);
}

function rankedSlots(count: Map<string, number>): string[] {
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, SLOTS).map(([code]) => code);
}

export interface DayPoint {
  day: string;
  series: string;
  value: number;
}

export interface StackedDay {
  day: string;
  total: number;
  /** Сколько дала каждая площадка, до складывания в «Остальные». */
  parts: Array<{ series: string; value: number }>;
}

/** Точки по всем дням окна; день без данных — ноль, а не пропуск на оси. */
export function stackDays(days: readonly string[], points: readonly DayPoint[]): StackedDay[] {
  return days.map((day) => {
    const sums = new Map<string, number>();
    for (const p of points) if (p.day === day) sums.set(p.series, (sums.get(p.series) ?? 0) + p.value);
    const parts = [...sums].filter(([, v]) => v > 0).map(([series, value]) => ({ series, value })).sort((a, b) => b.value - a.value);
    return { day, total: parts.reduce((n, p) => n + p.value, 0), parts };
  });
}
