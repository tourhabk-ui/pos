/**
 * Публикация отзыва о месте — тот же механизм, что у отзывов о турах.
 *
 * Отзыв о туре (`/api/reviews/tour/[tourId]`) принимается только при
 * завершённой брони (`operator_bookings.booking_status = 'completed'`), а
 * модерация прячет злоупотребление флагом `is_hidden` (миграция 878). Здесь
 * то же для мест:
 *
 *   • у автора есть завершённая бронь тура, который ИДЁТ к этому месту
 *     (главное место тура или точка пути его маршрута — те же связи, что
 *     у блока «Туры к этому месту», lib/places/place-tours) — отзыв
 *     публикуется сразу, `is_verified = true`;
 *   • иначе — отзыв сохраняется скрытым (`is_hidden = true`,
 *     `is_verified = false` — «ждёт модератора») и появляется только после одобрения
 *     модератором (`/api/admin/content/reviews`).
 *
 * Уже опубликованные отзывы остаются видимыми: у колонки DEFAULT FALSE.
 *
 * Чтение — через `to_jsonb(rv)`, как у тура: нет колонки — NULL — видно (прежнее
 * поведение), страница места не падает, если код раскатился раньше миграции.
 */

import { placeTourLinksSql } from '@/lib/places/place-tours';

/** Условие SQL «отзыв виден публично» для таблицы `reviews` под псевдонимом `alias`. */
export function placeReviewVisibleSql(alias = 'rv'): string {
  return `COALESCE((to_jsonb(${alias})->>'is_hidden')::boolean, FALSE) = FALSE`;
}

/**
 * Есть ли у пользователя `$1` завершённая бронь тура, идущего к месту `$2`
 * (`places.id`). Связь «идёт к месту» — main_place / waypoint; «рядом» и
 * неразмеченная не считаются.
 */
export const COMPLETED_BOOKING_TO_PLACE_SQL = `
  SELECT b.id
    FROM operator_bookings b
   WHERE b.user_id = $1
     AND b.booking_status = 'completed'
     AND b.deleted_at IS NULL
     AND b.operator_tour_id IN (
       SELECT link.tour_id
         FROM ${placeTourLinksSql('$2')} link
        WHERE link.link_kind IN ('main_place', 'waypoint')
     )
   LIMIT 1`;

export type PlaceReviewQuery = (
  sql: string,
  params: unknown[],
) => Promise<{ rows: unknown[] }>;

export type PlaceReviewPublication =
  | { status: 'published'; verified: true }
  | { status: 'pending'; verified: false };

/**
 * Решение о публикации. Анонимный автор или автор без подходящей брони —
 * `pending`. Отказ базы пробрасывается наверх: при сбое проверки отзыв НЕ
 * публикуется «на всякий случай» (честность важнее скорости).
 */
export async function decidePlaceReviewPublication(
  run: PlaceReviewQuery,
  input: { userId: string | null; placePk: string },
): Promise<PlaceReviewPublication> {
  if (!input.userId) return { status: 'pending', verified: false };
  const booking = await run(COMPLETED_BOOKING_TO_PLACE_SQL, [input.userId, input.placePk]);
  return booking.rows.length > 0
    ? { status: 'published', verified: true }
    : { status: 'pending', verified: false };
}
