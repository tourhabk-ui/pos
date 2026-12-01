/**
 * Цена тура в чате Кузьмича (#3955, разбор 30.11): «от 18000.00 ₽».
 *
 * PostgreSQL отдаёт `operator_tours.base_price` (NUMERIC) строкой "18000.00",
 * а тип карточки говорил `number`: `toLocaleString` у строки возвращает её
 * как есть. Цена приводится к числу на границе — там, где строка читается из
 * базы (lib/ai/booking-intent), — а подпись собирается здесь, одна на
 * страницу /kuzmich и виджет.
 *
 * Цены нет (NULL, миграция 690), ноль или не число — «цена по запросу», как
 * в виджете партнёра и на посадочных, а не «от 0 ₽» (§4.0).
 *
 * Модуль чистый: без базы, безопасен для клиента.
 */
import { priceUnitLabel } from '@/lib/tours/labels';

/** Цена из базы — числом; NULL, ноль, отрицательное и не число — null. */
export function priceNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Подпись цены карточки: «от 18 000 ₽ за человека»; без цены — «цена по запросу». */
export function chatTourPrice(price: number | null | undefined, unit?: string | null): string {
  const n = priceNumber(price);
  if (n === null) return 'цена по запросу';
  return `от ${Math.round(n).toLocaleString('ru-RU')} ₽ ${priceUnitLabel(unit)}`;
}
