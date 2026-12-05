/**
 * Чтение ближайших дат для страницы тура (сервер). Источник тот же, что у
 * полного календаря и публичного GET /api/tours/[id]/slots — `loadTourOpenSlots`,
 * поэтому чипы и сетка не расходятся. Кэша нет: страница тура рендерится на
 * каждый запрос, а само чтение идёт в базу каждый раз.
 */
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { loadTourOpenSlots } from '@/lib/tours/tour-slots';
import { pickCompactDates, type CompactDates } from '@/lib/tours/compact-dates';
import { logText } from '@/lib/log/log-text';

export async function loadCompactDates(tourId: number | string, now: number = Date.now()): Promise<CompactDates> {
  try {
    const r = await loadTourOpenSlots(tourId);
    if (r.status !== 'ok') return { mode: 'failed', dates: [] };
    // Из строк берём только дату: число мест дальше этой функции не идёт.
    return pickCompactDates(r.slots.map((s) => s.date), kamchatkaToday(now));
  } catch (err) {
    console.error('[compact-dates] ближайшие даты не прочитаны:', logText(err instanceof Error ? err.message : err, 200));
    return { mode: 'failed', dates: [] };
  }
}
