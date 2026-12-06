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
import { vedarSeatsFor } from '@/lib/tours/seats-origin';

export async function loadCompactDates(tourId: number | string, now: number = Date.now()): Promise<CompactDates> {
  try {
    const r = await loadTourOpenSlots(tourId);
    if (r.status !== 'ok') return { mode: 'failed', dates: [] };
    // Из строк берём только дату и метку «число мест назвал Ведар»: число мест
    // дальше этой функции не идёт, слова о метке собирает сервер.
    const dates = r.slots.map((s) => s.date);
    const picked = pickCompactDates(dates, kamchatkaToday(now));
    // Слова о метке — по всем датам чтения, а не по кнопкам: полный календарь
    // (GET /slots) показывает то же чтение, а оно начинается с дня базы, который
    // до полудня UTC отстаёт от дня Камчатки. Любая дата, которую можно выбрать в
    // календаре, должна получить свои слова, и «Даты этого тура» не должны
    // говориться, пока в календаре есть дата без метки.
    const vedar = vedarSeatsFor(dates, r.slots.filter((s) => s.vedar_seats).map((s) => s.date));
    return vedar ? { ...picked, vedar } : picked;
  } catch (err) {
    console.error('[compact-dates] ближайшие даты не прочитаны:', logText(err instanceof Error ? err.message : err, 200));
    return { mode: 'failed', dates: [] };
  }
}
