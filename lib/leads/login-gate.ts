/**
 * Заявки — только после входа (слово владельца 14.12: «делай мне кажеться это
 * спам 3 лида с контактом в вацап и одним и тем же текстос с разными
 * номерами»). Отменяет решение 1(b) от 11.12 (открытая форма): отправить
 * заявку, вопрос о дате, запрос жилья, аренды или чартера аноним не может —
 * сервер отвечает 401, форма ведёт на обычный экран входа (/auth/login) и
 * возвращает на ту же страницу.
 *
 * Чистый модуль: его читают формы в браузере, экран входа и двери API.
 */

/** Код отказа двери: по нему форма отличает «нужен вход» от прочих ошибок. */
export const LEAD_LOGIN_REQUIRED_CODE = 'login_required';

/** Текст отказа двери и подсказка под формой. */
export const LEAD_LOGIN_TEXT = 'Чтобы отправить заявку, войдите через MAX, Telegram или почту. Так компании получают заявки от живых людей, а не от спам-ботов.';

/** Короткая строка под кнопкой отправки. */
export const LEAD_LOGIN_HINT = 'Заявку отправляют после входа через MAX, Telegram или почту.';

/**
 * Возврат после входа к форме заявки: только путь этого же сайта (с «/», без
 * «//» и «/\\», без пробелов и управляющих знаков) — открытого
 * перенаправления нет. Экран входа и служебные пути кабинета не берём.
 */
export function safeLeadReturn(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  if (!/^\/(?![\/\\])[^\s\\]*$/.test(raw)) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/^\/(auth|api)(\/|\?|#|$)/.test(raw)) return null;
  return raw;
}

/** Адрес экрана входа с возвратом на страницу формы. */
export function leadLoginHref(returnPath: string | null | undefined): string {
  const back = safeLeadReturn(returnPath);
  return back ? `/auth/login?next=${encodeURIComponent(back)}` : '/auth/login';
}

/** Ответ двери — «нужен вход»? (status 401 или код в теле). */
export function isLeadLoginRequired(status: number, body: unknown): boolean {
  if (status === 401) return true;
  return !!body && typeof body === 'object'
    && (body as { code?: unknown }).code === LEAD_LOGIN_REQUIRED_CODE;
}

/** Ответ Кузьмича на сайте на «да» к сводке заявки от гостя без входа. */
export const KUZMICH_LEAD_LOGIN_TEXT = 'Чтобы отправить заявку, войдите на сайте: кнопка «Войти» вверху страницы, через MAX, Telegram или почту. Сводка заявки подождёт — после входа просто напишите «да» ещё раз.';
