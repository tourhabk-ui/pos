/**
 * «SMS близким» на экране SOS, когда интернета нет (#5042, слово владельца 02.01).
 *
 * Ссылка без номера: телефон открывает сообщение с готовым текстом, а кому
 * отправить, человек выбирает в своих контактах. Отправляет он сам. Номеров
 * близких Ведар здесь не спрашивает, не хранит и не видит.
 * Сторож — tests/unit/sos-close-sms.test.tsx.
 */

export const CLOSE_SMS_LABEL = 'SMS близким';

/** Место и момент, когда телефон его определил; момент неизвестен — null. */
export interface SosFix { lat: number; lng: number; at: number | null }

/**
 * «02.01, 07:32 по Камчатке». Всегда по Камчатке и со словами об этом: телефон
 * без сети мог остаться на московских часах. Сдвиг сложением (UTC+12 круглый
 * год), без Intl: сбой таблицы поясов не должен ронять экран SOS.
 */
function fixTime(at: number): string {
  const d = new Date(at + 12 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} по Камчатке`;
}

/** Время — того момента, когда определено место: старая точка не выдаёт себя за нынешнюю. */
export function closeSmsBody(fix: SosFix | null): string {
  if (!fix) return 'SOS! Мне нужна помощь. Координаты не определились. Где я: ';
  const when = fix.at === null ? '' : ` на ${fixTime(fix.at)}`;
  return `SOS! Мне нужна помощь. Мои координаты: ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}${when} — vedarai.ru`;
}

/** `?&body=` без номера понимают и iPhone, и Android. */
export function closeSmsHref(fix: SosFix | null): string {
  return `sms:?&body=${encodeURIComponent(closeSmsBody(fix))}`;
}

export function closeSmsHint(fix: SosFix | null): string {
  if (!fix) return 'Координаты не определились — допишите, где вы';
  // Две короткие фразы: на узком экране последним словом не остаётся одно «сами».
  return fix.at === null
    ? 'Координаты уже в сообщении. Кому отправить — выберете сами'
    : 'Координаты и время уже в сообщении. Кому отправить — выберете сами';
}
