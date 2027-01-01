/** Суммарные плитки режима «Оба» в /hub/admin/seo-geo. Оба поисковика — за одни и те же общие даты. */
import type { EnginePeriod, PeriodTotals } from './daily';

export interface CombinedTotals {
  complete: boolean;
  clicks: number | null;
  impressions: number | null;
  /** Доля, 0..1: сумма кликов, делённая на сумму показов. */
  ctr: number | null;
}

/** Нет данных хотя бы одного поисковика за весь период — суммы нет. Пропуск не считается нулём. */
function combine(g: PeriodTotals, y: PeriodTotals): CombinedTotals {
  const available = g.knownDays > 0 && y.knownDays > 0;
  const clicks = available && g.clicks !== null && y.clicks !== null ? g.clicks + y.clicks : null;
  const impressions = available && g.impressions !== null && y.impressions !== null ? g.impressions + y.impressions : null;
  return {
    complete: g.complete && y.complete,
    clicks,
    impressions,
    ctr: clicks !== null && impressions !== null && impressions > 0 ? clicks / impressions : null,
  };
}

/** Сумма Google и Яндекса и её изменение к прошлому периоду. Позиции не объединяются. */
export function combinedPeriods(google: EnginePeriod, yandex: EnginePeriod) {
  const current = combine(google.current, yandex.current);
  const previous = combine(google.previous, yandex.previous);
  const comparable = current.complete && previous.complete;
  const delta = (key: 'clicks' | 'impressions' | 'ctr') => {
    const a = current[key];
    const b = previous[key];
    return comparable && a !== null && b !== null ? a - b : null;
  };
  return { current, previous, delta: { clicks: delta('clicks'), impressions: delta('impressions'), ctr: delta('ctr') } };
}
