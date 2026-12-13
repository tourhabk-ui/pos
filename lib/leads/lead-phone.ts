/**
 * Контакт в форме заявки (аудит воронки 14.12): до этого дня `POST /api/leads`
 * принимал любую строку от 7 символов — `0000000` и «позвоню сам» уходили
 * оператору как телефон.
 *
 * Правило одно на сервер и на формы (модуль без сети и базы — его читает и
 * браузер):
 *   - телефон — через `normalizePhone` и `implausiblePhone`
 *     (lib/mcp/normalize-phone): только цифры после нормализации, 10–15 цифр
 *     E.164 (турист бывает иностранным), 8XXXXXXXXXX и десять цифр без плюса —
 *     российский номер `+7…`; +70…/+71…/+72… и номер из одной повторённой
 *     цифры — мусор;
 *   - либо ник Telegram `@username` (5–29 символов — под VARCHAR(30) колонки: латиница, цифры, «_»,
 *     первая — буква) или ссылка `t.me/username`: форма на главной с 2026
 *     просит «Телефон или Telegram», и такие заявки терять нельзя.
 * Записывается нормализованный вид: `+7XXXXXXXXXX` или `@username`.
 */
import { implausiblePhone, normalizePhone } from '@/lib/mcp/normalize-phone';

export type LeadContact = string;

/** Что видит человек, если контакт не разобран. */
export const LEAD_PHONE_INVALID = 'Проверьте телефон: нужен номер вроде +7 9XX XXX-XX-XX';
/** То же для формы, где можно оставить ник Telegram (главная). */
export const LEAD_PHONE_OR_TG_INVALID = 'Проверьте контакт: телефон вроде +7 9XX XXX-XX-XX или ник Telegram вроде @ivan_kam';

// 5–29 символов, а не 32, как разрешает Telegram: «@» + ник ложится в
// leads.phone VARCHAR(30) — длиннее база не примет, и заявка упала бы 500.
const TG_USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,28}$/;

/** Ник Telegram в виде `@username` или null. */
export function telegramHandle(raw: string): string | null {
  const v = raw.trim().replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//i, '@');
  if (!v.startsWith('@')) return null;
  const name = v.slice(1);
  return TG_USERNAME.test(name) ? `@${name}` : null;
}

/** Телефон заявки в E.164 или null (мусор, слишком короткий, несуществующий). */
export function leadPhone(raw: string): string | null {
  // Буквы в номере — не номер: «позвоню 89141234567 вечером» не разбираем.
  if (/[A-Za-zА-Яа-яЁё]/.test(raw)) return null;
  const e164 = normalizePhone(raw);
  if (!e164 || implausiblePhone(e164)) return null;
  return e164;
}

/** Контакт заявки: нормализованный телефон, ник Telegram или null. */
export function leadContact(raw: string): LeadContact | null {
  return leadPhone(raw) ?? telegramHandle(raw);
}

/**
 * Проверка формы до отправки: текст ошибки или null. `telegram` — форма
 * прямо просит «телефон или Telegram» (главная); сервер ник принимает всегда.
 */
export function leadPhoneProblem(raw: string, opts: { telegram?: boolean } = {}): string | null {
  if (opts.telegram) return leadContact(raw) ? null : LEAD_PHONE_OR_TG_INVALID;
  return leadPhone(raw) ? null : LEAD_PHONE_INVALID;
}
