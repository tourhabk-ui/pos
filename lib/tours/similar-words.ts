/**
 * Похожие туры: типы и слова — без базы, их читает экран очереди
 * (components/admin/TourEditQueue). Запрос — lib/tours/similar-tours.ts.
 */

export type SimilarReason = 'same_place' | 'same_route' | 'close_title' | 'near_price';

export const SIMILAR_REASON_WORDS: Record<SimilarReason, string> = {
  same_place: 'то же место',
  same_route: 'тот же маршрут',
  close_title: 'похожее название',
  near_price: 'цена в пределах 20%',
};

export interface SimilarTour {
  id: string;
  title: string;
  /** Цена в рублях; null — не записана. */
  basePrice: number | null;
  /** Компания или гид; null — тур без владельца. */
  partnerName: string | null;
  /** Тот же владелец, что у карточки: возможный повтор загрузки. */
  sameOwner: boolean;
  /** На витрине по шлюзу каталога, а не по одному флагу. */
  onSite: boolean;
  reasons: SimilarReason[];
}
