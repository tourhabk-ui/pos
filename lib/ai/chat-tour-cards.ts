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

/**
 * Форма брони в ответе чата — одна сборка: цена числом или `null`, а не
 * `Number(null)` = 0 («Итого: 0 р.», #3955). Её судит тест вызовом, а не
 * регуляркой по исходнику роута.
 */
export interface ChatBookingForm {
  tourId: TourSuggestion['id'];
  tourTitle: string;
  tourPrice: number | null;
  priceUnit: TourSuggestion['price_unit'];
  duration: { multi_day_count: TourSuggestion['multi_day_count']; duration_hours: TourSuggestion['duration_hours'] };
  tourImage: TourSuggestion['tour_image'];
  operatorName: TourSuggestion['operator_name'];
  prefillDate: string | null;
  prefillGuests: number | null;
}

export function chatBookingForm(
  tour: TourSuggestion,
  prefill: { date?: string | null; guests?: number | null },
): ChatBookingForm {
  return {
    tourId: tour.id,
    tourTitle: tour.title,
    tourPrice: priceNumber(tour.base_price),
    priceUnit: tour.price_unit,
    duration: { multi_day_count: tour.multi_day_count, duration_hours: tour.duration_hours },
    tourImage: tour.tour_image,
    operatorName: tour.operator_name,
    prefillDate: prefill.date ?? null,
    prefillGuests: prefill.guests ?? null,
  };
}

export function chatTourCards(tours: readonly TourSuggestion[]): ChatTourCard[] {
  return tours.map((t) => ({ ...t, base_price: priceNumber(t.base_price) }));
}
