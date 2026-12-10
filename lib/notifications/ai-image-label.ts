/**
 * Пометка «Иллюстрация создана ИИ» на постах каналов с картинкой от модели
 * (решение владельца 10.12, вариант 1 по умолчанию).
 *
 * Обложки новостей (`resolveCoverImage`: Qwen-Image или Pollinations) и
 * картинка поста о безопасности (Pollinations) уходили в публичные каналы
 * без слова о том, что это не снимок. Читатель канала принимал рисунок
 * модели за Камчатку.
 *
 * Правило одно: пометка стоит там и только там, где картинка модели на деле
 * ушла. Не ушла — Telegram откатился на другое фото или на текст, репостер
 * не получил файл и шлёт в MAX одну подпись — пометки нет: слова о картинке
 * без картинки были бы неправдой в другую сторону.
 *
 * Пометка — строка в конце подписи. Предел подписи Telegram (1024) режет
 * хвост, поэтому ужимается тело, а не пометка (`fitBodyWithTail`), так же как
 * подвал AI-канала (`withAiChannelFooter`).
 */
import type { CoverImage } from '@/lib/notifications/cover-image';
import { repairTelegramHtml } from '@/lib/notifications/telegram-html';

export const AI_IMAGE_LABEL = 'Иллюстрация создана ИИ';
export const AI_IMAGE_LABEL_HTML = `<i>${AI_IMAGE_LABEL}</i>`;

const SEP = '\n\n';

/**
 * Каждый источник обложки обязан ответить, рисует ли его модель. Новый
 * источник (скажем, настоящий снимок) без ответа не соберётся: тип требует
 * ключ на каждый `source`.
 */
const COVER_BY_AI: Record<CoverImage['source'], boolean> = {
  'qwen-image': true,
  pollinations: true,
};

export function coverMadeByAi(source: CoverImage['source']): boolean {
  return COVER_BY_AI[source] === true;
}

/**
 * Хосты, которые отдают только картинки модели. Нужны для адреса картинки,
 * который пришёл не из `resolveCoverImage`: администратор может вставить
 * ссылку Pollinations в пост о маршруте или компании.
 */
const AI_IMAGE_HOSTS: readonly string[] = ['image.pollinations.ai'];

export function imageUrlMadeByAi(url: string | null | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.replace(/\.+$/, '').toLowerCase();
  } catch {
    // Не адрес (относительный путь своего снимка и т.п.) — не картинка модели.
    return false;
  }
  return AI_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const NO_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * Тело и хвост под потолок `limit` так, чтобы хвост пережил отправку.
 *
 * Отправка сама чинит разметку (`repairTelegramHtml`): экранирует `&` и `<`
 * и закрывает незакрытые теги — тело от этого растёт. Поэтому длина тела
 * мерится после той же починки, а тело берётся уже починенным: незакрытый
 * `<b>` закрывается до хвоста, и хвост не становится жирным. Не влезает —
 * ужимается тело; итог проверяется той же починкой, что сделает отправка.
 */
export function fitBodyWithTail(
  body: string,
  tail: string,
  limit: number,
  fit: (text: string, limit: number) => string = repairTelegramHtml,
): string {
  const trimmed = body.trimEnd();
  let room = limit - SEP.length - tail.length;
  let full = `${fit(trimmed, Math.max(room, 0))}${SEP}${tail}`;
  for (let i = 0; i < 8 && room > 0; i++) {
    const asSent = fit(trimmed, NO_LIMIT);
    const fitted = asSent.length > room ? fit(trimmed, room) : asSent;
    full = `${fitted}${SEP}${tail}`;
    if (fit(full, NO_LIMIT).length <= limit) return full;
    // Закрывающие теги после обрезки не уложились — тело короче.
    room -= 64;
  }
  return full;
}

/** Подпись Telegram с пометкой в конце; тело ужимается под `limit`. */
export function withAiImageLabel(caption: string, limit: number): string {
  return fitBodyWithTail(caption, AI_IMAGE_LABEL_HTML, limit);
}

/** Текст MAX с пометкой: MAX подпись не режет, картинка и текст идут одним сообщением. */
export function withAiImageLabelMax(text: string): string {
  return `${text.trimEnd()}${SEP}${AI_IMAGE_LABEL_HTML}`;
}

/**
 * Подпись без пометки — для репостера, когда файл из Telegram не получен и в
 * MAX уходит одна подпись. Снимается строка, равная пометке (в подписи
 * Telegram она приходит текстом, без тегов), лишние пустые строки сжимаются.
 */
export function stripAiImageLabel(text: string): string {
  const lines = text.split('\n');
  const kept = lines.filter((line) => line.replace(/<\/?i>/g, '').trim() !== AI_IMAGE_LABEL);
  if (kept.length === lines.length) return text;
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
