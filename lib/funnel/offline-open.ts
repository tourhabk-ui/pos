/**
 * Отметка «страницу Ведара открывали без сети» (#4946).
 *
 * Без сети маяк не уйдёт, поэтому факт ждёт связи на устройстве: одна отметка,
 * без адреса страницы, времени и числа открытий — только «был ли среди открытого
 * SOS». Со связью уходит `tool_offline_open`, при SOS — ещё `tool_sos_open`. Счёт — нижняя оценка: телефон без интернета, который
 * считает себя подключённым, сюда не попадает, как и тот, кто не вернулся.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const KEY = 'vedar_offline_opened';

export type OfflineOpen = 'page' | 'sos';

/** SOS сильнее страницы: следующая открытая страница отметку о нём не стирает. */
export function markOfflineOpen(what: OfflineOpen): void {
  try {
    if (what === 'page' && window.localStorage.getItem(KEY) === 'sos') return;
    window.localStorage.setItem(KEY, what);
  } catch (err) {
    // Хранилища нет — открытие без сети останется несосчитанным.
    logSwallowedFailure('funnel', 'отметка tool_offline_open', err);
  }
}

/** Забрать отметку: была — снять и сказать какая. */
export function takeOfflineOpen(): OfflineOpen | null {
  try {
    const was = window.localStorage.getItem(KEY);
    if (was !== 'page' && was !== 'sos') return null;
    window.localStorage.removeItem(KEY);
    return was;
  } catch (err) {
    logSwallowedFailure('funnel', 'чтение отметки tool_offline_open', err);
    return null;
  }
}
