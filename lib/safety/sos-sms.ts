/**
 * SMS на 112 с экрана SOS — подпись кнопки и текст сообщения.
 *
 * Повод — проверка /sos на проде 21.11 (экран в машине): шаг «Что делать»
 * звал кнопку «Без интернета», а такой подписи на экране не было. Кнопка SMS
 * называлась «SMS с координатами (без интернета)» и появлялась только после
 * того, как нашлись координаты. Человек без голоса и без координат её не
 * видел вовсе, хотя SMS на 112 уходит и без них.
 *
 * Теперь кнопка есть всегда, подпись одна — та, что названа в шаге, а текст
 * без координат просит дописать ориентиры: дежурному нужно место, а не
 * адрес сайта. Сторож — tests/unit/sos-sms-button.test.tsx.
 */

/**
 * «02.01, 07:32 по Камчатке» — как в «SMS близким» (lib/safety/sos-close-sms.ts).
 * Всегда по Камчатке: телефон без сети мог остаться на московских часах.
 */
function sosFixTime(at: number): string {
  const d = new Date(at + 12 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} по Камчатке`;
}

/** Подпись кнопки — её же называет шаг «Что делать». */
export const SOS_SMS_LABEL = 'SMS на 112';

/** Шаг «Что делать» о SMS — с подписью кнопки слово в слово. */
export const SOS_SMS_STEP = `Нет голоса — отправь SMS кнопкой «${SOS_SMS_LABEL}»`;

/** Строка под подписью кнопки: что уйдёт в сообщении. */
export function sosSmsHint(hasCoords: boolean, withTime = false): string {
  if (!hasCoords) return 'Координаты не определились — допишите в сообщении, где вы';
  return withTime ? 'Координаты и время уже в сообщении' : 'Координаты уже в сообщении';
}

/** Текст SMS. Без координат — просьба дописать ориентиры, курсор в конце. */
export function sosSmsBody(coords: { lat: number; lng: number } | null, fixAt: number | null = null): string {
  if (coords) {
    // Время — того момента, когда определено место, в том же виде, что в «SMS близким».
    const when = fixAt === null ? '' : ` на ${sosFixTime(fixAt)}`;
    return `SOS! Мне нужна помощь. Мои координаты: ${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}${when} — vedarai.ru`;
  }
  return 'SOS! Мне нужна помощь. Координаты не определились. Где я: ';
}

/** Адрес ссылки SMS на 112. */
export function sosSmsHref(coords: { lat: number; lng: number } | null, fixAt: number | null = null): string {
  return `sms:112?body=${encodeURIComponent(sosSmsBody(coords, fixAt))}`;
}

/**
 * Время определения места: «02.01, 07:32 по Камчатке» (решение владельца
 * 02.01.2027: время — рядом с координатами и в SMS с офлайн-карты).
 * Всегда по Камчатке и со словами об этом: телефон без сети может остаться на
 * московских часах, и дежурный ошибся бы на девять часов. Сдвиг — сложением
 * (UTC+12 круглый год), без Intl: сбой таблицы поясов не должен ронять панель.
 */
export function fixTimeWords(fixAt: number): string {
  const d = new Date(fixAt + 12 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} по Камчатке`;
}

/**
 * SMS на 112 с офлайн-карты. Координаты — первыми: их не должно отрезать.
 * `current: false` — GPS места сейчас не даёт, координаты последние известные.
 */
export function mapSosSmsHref(fix: { lat: number; lng: number; at: number | null; current: boolean }): string {
  const when = fix.at === null ? '' : ` на ${fixTimeWords(fix.at)}`;
  const body = `SOS! Помогите. Мои координаты: ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}${when}${fix.current ? '' : ', сейчас GPS нет'} — vedarai.ru`;
  return `sms:112?body=${encodeURIComponent(body)}`;
}
