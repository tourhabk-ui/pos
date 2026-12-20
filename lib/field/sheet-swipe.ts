/**
 * Жест по ручке нижнего листа «На маршруте» (владелец 20.12: «не
 * сворачиваеться информационная панель»). Тап по ручке переключал лист и
 * раньше, но привычный жест навигаторов — смахнуть лист вниз — ничего не
 * делал: ни у ручки, ни у тела листа не было обработчиков касания.
 *
 * Чистая функция, чтобы решение «свернуть/развернуть/ничего» проверялось
 * тестом без браузера.
 */
export const SHEET_SWIPE_MIN_PX = 40;

export type SheetSwipeResult = 'collapse' | 'expand' | null;

/** dy — сдвиг пальца по вертикали (вниз положительный). */
export function sheetSwipeDecision(dy: number, open: boolean, minPx: number = SHEET_SWIPE_MIN_PX): SheetSwipeResult {
  if (!Number.isFinite(dy) || Math.abs(dy) < minPx) return null;
  if (dy > 0) return open ? 'collapse' : null;
  return open ? null : 'expand';
}
