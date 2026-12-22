/**
 * Токен формы брони для клиента (#4477): берётся перед самой отправкой, а не
 * при открытии формы, — человек может держать форму открытой час, а отказ «мест
 * нет» гасит прежний токен, и вторая попытка требует нового.
 *
 * Вход просрочен (401) — токена нет, и это не ошибка: дверь брони ответит тем
 * же 401, и форма уведёт на вход, как всегда. Прочий отказ — слова человеку;
 * бронь без токена не отправляется: вместо неё пришла бы ссылка на
 * подтверждение, то есть лишний шаг из-за нашего сбоя.
 */
export const BOOKING_TOKEN_FAILED_TEXT = 'Не удалось отправить заявку. Проверьте связь и попробуйте ещё раз.';

export async function bookingFormToken(tourId: number): Promise<string | undefined> {
  let res: Response;
  try {
    res = await fetch('/api/hub/bookings/form-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ tour_id: tourId }),
    });
  } catch (err) {
    console.error('[booking-form-token] запрос не дошёл', err);
    throw new Error(BOOKING_TOKEN_FAILED_TEXT);
  }
  if (res.status === 401) return undefined;
  const data = await res.json().catch(() => null) as { token?: unknown; error?: unknown } | null;
  if (res.ok && typeof data?.token === 'string') return data.token;
  throw new Error(typeof data?.error === 'string' ? data.error : BOOKING_TOKEN_FAILED_TEXT);
}
