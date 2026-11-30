/**
 * Карточки туров в ответе веб-чата Кузьмича (`POST /api/ai/chat`).
 *
 * Читатели туров (`lib/ai/booking-intent`) отдают `base_price` так, как его
 * вернул node-postgres: NUMERIC — строкой «18000.00», хотя тип называет его
 * числом. Чат на сайте и виджет печатали эту строку как есть («от 18000.00 ₽»,
 * #3955). Цена становится числом здесь — на выходе сервера, один раз, а не в
 * каждом компоненте; цены нет — `null`, и карточка говорит «цена у оператора».
 *
 * Читателей туров не трогаем: их же строки идут в контекст модели
 * (`lib/ai/rag-context`), а ответы Кузьмича эта правка не меняет.
 *
 * Модуль без базы: тип туров импортируется как тип и в браузер не попадает.
 */
import type { TourSuggestion } from '@/lib/ai/booking-intent';
import { priceNumber } from '@/lib/tours/price-label';

export type ChatTourCard = Omit<TourSuggestion, 'base_price'> & { base_price: number | null };

export function chatTourCards(tours: readonly TourSuggestion[]): ChatTourCard[] {
  return tours.map((t) => ({ ...t, base_price: priceNumber(t.base_price) }));
}
