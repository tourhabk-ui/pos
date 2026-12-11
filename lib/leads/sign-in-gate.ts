/**
 * Заявка — только после входа.
 *
 * Слово владельца 11.12: «человек без регистрации не может запрашивать лид
 * потому что возможен спам» и, на вопрос «только /contact или все формы?», —
 * «на всех страницах». Значит, двери заявок (POST /api/leads и вопрос
 * оператору о дате, POST /api/leads/tour-date-question) отвечают анониму 401,
 * а каждая форма заявки вместо полей показывает просьбу войти с возвратом
 * на ту же страницу.
 *
 * Чистый модуль: его читают двери (сервер), формы (браузер) и экран входа.
 * Без базы и без node-модулей.
 */

/** Слова отказа двери анониму — их же показывает форма, если сессия кончилась. */
export const LEAD_SIGN_IN_ERROR = 'Чтобы оставить заявку, войдите в аккаунт';

/** Машинный код того же отказа: форма по нему переключается на просьбу войти. */
export const LEAD_SIGN_IN_CODE = 'LEAD_SIGN_IN_REQUIRED';

/** Адрес Ведара для форм вне vedarai.ru (сайт партнёра на его домене). */
export const VEDAR_SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru').replace(/\/$/, '');

/**
 * Путь внутри сайта: начинается с одного «/», без хоста, схемы и обратных
 * косых; строка запроса — из безопасных знаков. Так открытого
 * перенаправления быть не может: `//evil.example`, `/\evil`, `https:` и
 * закодированные `%2F`/`%5C` отбрасываются.
 */
const SAFE_RETURN = /^\/(?![/\\])[A-Za-z0-9\-._~/%]*(?:\?[A-Za-z0-9\-._~%=&+]*)?$/;

/**
 * Куда вернуть человека после входа, если он пришёл от формы заявки.
 * Только путь внутри сайта; служебные страницы входа — нет (петля).
 */
export function safeLeadReturn(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return null;
  if (!SAFE_RETURN.test(raw)) return null;
  if (/%(?:2f|5c)/i.test(raw) || raw.includes('..')) return null;
  if (raw === '/auth' || raw.startsWith('/auth/') || raw.startsWith('/api/')) return null;
  return raw;
}

/**
 * Вход (или регистрация) с возвратом к форме заявки. `base` — адрес Ведара
 * для формы на чужом домене; на vedarai.ru — пусто (относительная ссылка).
 */
export function leadLoginHref(returnPath: string, mode: 'login' | 'register' = 'login', base = ''): string {
  const back = safeLeadReturn(returnPath) ?? '/';
  const next = `next=${encodeURIComponent(back)}`;
  return `${base}/auth/login?${mode === 'register' ? 'mode=register&' : ''}${next}`;
}

/** Ответ двери — «нужен вход»: по коду, а при старом ответе — по статусу. */
export function isLeadSignInRefusal(status: number, data: unknown): boolean {
  if (status !== 401) return false;
  const code = typeof data === 'object' && data !== null ? (data as { code?: unknown }).code : undefined;
  return code === undefined || code === LEAD_SIGN_IN_CODE;
}

/**
 * Форма заявки компании на самом Ведаре — та же, что в окне виджета. Туда
 * ведёт вход с сайта компании на её домене (вход Ведара там не живёт) и из
 * окна виджета на чужом сайте (там не видна сессия Ведара): после входа
 * человек отправляет заявку той же компании уже на vedarai.ru.
 */
export function partnerLeadFormPath(slug: string): string {
  return `/widget/lead-form/${encodeURIComponent(slug)}`;
}
