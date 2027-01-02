/**
 * Знак «!» в календаре занятости (#5013): дни, на которые действует
 * предупреждение по месту тура. Место судит общий предикат, дни — период
 * источника (lib/trips/departure-warnings). Прогноза погоды здесь нет: месяц
 * вперёд его никто не считает, знак — только о выпущенных предупреждениях.
 */
import { logFail } from '@/lib/tours/closures/service';
import { loadDepartureAlerts, loadStaleFeeds, warningDays } from '@/lib/trips/departure-warnings';
import { shiftDate } from '@/lib/analytics/kamchatka-day';
import type { MonthData } from '@/lib/tours/closures/rules';

const AT_ONCE = 4;
/** Дальше этого числа туров не проверяем и говорим «не проверено», а не молчим. */
const MAX_TOURS = 60;

export async function loadWarningDays(tourIds: readonly string[], from: string, to: string): Promise<{ warnings: MonthData['warnings']; unchecked: boolean }> {
  const by = new Map<string, string[]>();
  let unchecked = tourIds.length > MAX_TOURS;
  try {
    unchecked = (await loadStaleFeeds()).length > 0 || unchecked;
  } catch (err) {
    logFail('время сводок не прочитано', err);
    unchecked = true;
  }
  const list = tourIds.slice(0, MAX_TOURS);
  for (let i = 0; i < list.length; i += AT_ONCE) {
    await Promise.all(list.slice(i, i + AT_ONCE).map(async (id) => {
      try {
        const days = new Set<string>();
        for (const a of await loadDepartureAlerts(Number(id))) {
          const p = warningDays({ title: a.title, text: a.description ?? '', publishedAt: a.published_at, expiresAt: a.expires_at });
          for (let d = p.from > from ? p.from : from; d <= p.to && d <= to; d = shiftDate(d, 1)) days.add(d);
        }
        for (const d of days) by.set(d, [...(by.get(d) ?? []), id]);
      } catch (err) {
        logFail('предупреждения тура не прочитаны', err);
        unchecked = true;
      }
    }));
  }
  return { warnings: [...by].sort(([a], [b]) => a.localeCompare(b)).map(([date, tours]) => ({ date, tours })), unchecked };
}
