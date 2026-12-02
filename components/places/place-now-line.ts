/**
 * Текст предупреждения для одной строки «сейчас» на первом экране (PR 2).
 *
 * Зелёный и «не знаем» сюда не ставим: одна строка без оговорки «это пересчёт
 * сводок, а не проверка места» читалась бы как «всё спокойно». Подробности
 * остаются в разделе «Сейчас». На первый экран выносим только то, что нужно
 * увидеть до выхода: закрыто, опасно, есть предупреждение.
 *
 * Слова — те же, что у PlaceRealtimeStatus (19.09 / 15.10).
 */
import type { PlaceDayLevel } from '@/lib/safety/place-day-status';

export function nowLineWarning(level: PlaceDayLevel): string | null {
  switch (level) {
    case 'closed':
      return 'Закрыто для посещения';
    case 'red':
      return 'Сегодня там опасно';
    case 'yellow':
      return 'Есть предупреждение — прочитайте, прежде чем ехать';
    default:
      return null;
  }
}
