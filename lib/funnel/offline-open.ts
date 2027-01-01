/**
 * Отметка «страницу Ведара открывали без сети» (#4946).
 *
 * Без сети маяк не уйдёт, поэтому факт ждёт связи на устройстве: одна отметка,
 * без адреса страницы, времени и числа открытий. Со связью уходит один шаг
 * `tool_offline_open`. Счёт — нижняя оценка: телефон без интернета, который
 * считает себя подключённым, сюда не попадает, как и тот, кто не вернулся.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const KEY = 'vedar_offline_opened';

export function markOfflineOpen(): void {
  try {
    window.localStorage.setItem(KEY, '1');
  } catch (err) {
    // Хранилища нет — открытие без сети останется несосчитанным.
    logSwallowedFailure('funnel', 'отметка tool_offline_open', err);
  }
}

/** Забрать отметку: была — снять и сказать true. */
export function takeOfflineOpen(): boolean {
  try {
    if (window.localStorage.getItem(KEY) !== '1') return false;
    window.localStorage.removeItem(KEY);
    return true;
  } catch (err) {
    logSwallowedFailure('funnel', 'чтение отметки tool_offline_open', err);
    return false;
  }
}
