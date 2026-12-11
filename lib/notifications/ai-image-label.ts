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
 * Пометка — строка в конце подписи. Предел подписи Telegram (1024 видимых
 * знака) режет хвост, поэтому ужимается тело, а не пометка (`fitBodyWithTail`), так же как
 * подвал AI-канала (`withAiChannelFooter`).
 */
import type { CoverImage } from '@/lib/notifications/cover-image';
import { cutPointBefore, repairTelegramHtml, telegramVisibleLength } from '@/lib/notifications/telegram-html';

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
 * ссылку Pollinations в пост о маршруте или компании, оператор — в снимки
 * тура (альбом поста о туре).
 *
 * Pollinations — весь домен с поддоменами: картинку отдают и
 * `image.pollinations.ai/prompt/…`, и `gen.pollinations.ai`, и ссылка вида
 * `pollinations.ai/p/…`, которая уводит на картинку модели (ревью 10.12).
 */
const AI_IMAGE_HOSTS: readonly string[] = ['pollinations.ai'];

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

/**
 * Кадры альбома — только свои снимки; картинка модели в альбом не идёт.
 *
 * Альбом в Telegram — одно сообщение с одной подписью, а в канал MAX его
 * переносит репостер по кадру: подпись едет только с первым кадром. Пометка
 * в подписи альбома легла бы в MAX под настоящий снимок, а кадр модели ушёл бы
 * без неё (ревью 10.12). Поэтому альбом — своих снимков и без пометки, а
 * картинка модели уходит только одна, с пометкой в своей подписи.
 *
 * Пустой `frames` — своих снимков среди адресов нет; что тогда слать, решает
 * вызывающий: пост о туре не уходит вовсе, общий путь шлёт одну картинку
 * модели с пометкой.
 */
export function ownAlbumFrames(urls: readonly string[]): { frames: string[]; dropped: number } {
  const frames = urls.filter((u) => !imageUrlMadeByAi(u));
  return { frames, dropped: urls.length - frames.length };
}

const NO_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * Мера подписи — видимый текст, как у Bot API (`telegramVisibleLength`): тег —
 * ноль знаков, `&amp;` — один. Сырой длиной HTML подпись с двумя ссылками
 * считалась бы на сотню знаков длиннее, чем её насчитает Telegram, и тело
 * резалось бы без нужды.
 */
const chars = telegramVisibleLength;

type Fit = (text: string, limit: number) => string;

/**
 * Срез сырого тела не дальше `end` — по той же точке, что у
 * `repairTelegramHtml` (`cutPointBefore`): не внутри тега, не внутри `&…;`,
 * не между половинами суррогатной пары, по границе слова, если она близко.
 */
function cutBefore(text: string, end: number): string {
  return text.slice(0, cutPointBefore(text, end)).trimEnd();
}

/**
 * Самый длинный срез тела, который после починки укладывается в `room`
 * видимых знаков.
 *
 * Срез починкой (`fit` с `room`) — нижняя граница. Тело режется ещё и само
 * (`cutBefore`), а починка только экранирует и закрывает теги; такой срез
 * берётся, только если итог влез и он длиннее (ревью 10.12: тело в 994 знака
 * теряло конец со ссылкой, хотя не влезали два знака). Чужая `fit` может
 * мерить сырой длиной и дописать закрывающие сверх места — тогда её срез не
 * нижняя граница (ревью 11.12).
 */
function longestFit(text: string, room: number, fit: Fit): string {
  const floor = fit(text, room);
  let best = chars(floor) <= room ? floor : '';
  // Самый дальний срез сырого текста, который после починки влезает в `room`, —
  // делением пополам. Позиция в сыром тексте и видимая длина починенного —
  // разные единицы (теги — ноль знаков, `&amp;` — один), поэтому перелёт
  // починенного из позиции не вычитается: с частыми `&` такой шаг уводил срез
  // на сотни знаков ниже места (ревью 11.12).
  // Длина починенного растёт со срезом почти всюду; где не растёт, поиск
  // найдёт срез чуть короче, но годный: берётся только влезающий.
  let lo = 0;
  let hi = text.length - 1;
  for (let i = 0; i < 32 && lo < hi; i++) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = fit(`${cutBefore(text, mid)}…`, NO_LIMIT);
    if (chars(candidate) <= room) {
      if (chars(candidate) > chars(best)) best = candidate;
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return best || floor;
}

/**
 * Тело и хвост одной строкой, как её отправит Telegram: тело починено
 * (`repairTelegramHtml` экранирует `&` и `<`, закрывает теги), склеено с
 * хвостом и починено ещё раз. Второй проход не лишний: починка не
 * идемпотентна — выброшенный закрывающий тег без пары оставляет лишний
 * перевод строки, и его сжимает только следующий проход (ревью 10.12).
 */
function wholeWithTail(body: string, tail: string, fit: Fit): string {
  return fit(`${fit(body.trimEnd(), NO_LIMIT)}${SEP}${tail}`, NO_LIMIT);
}

/**
 * Тело и хвост под потолок `limit` так, чтобы хвост пережил отправку.
 *
 * Отправка сама чинит разметку (`repairTelegramHtml`): экранирует `&` и `<`
 * и закрывает незакрытые теги. Поэтому длина мерится после той же починки
 * (`wholeWithTail`) и видимым текстом, как её мерит Bot API, а тело берётся уже
 * починенным: незакрытый `<b>` закрывается до хвоста, и хвост не становится
 * жирным. Помещается целиком — тело не режется вовсе; это та же мера, по
 * которой `aiImageLabelOverflow` говорит «0». Не помещается — ужимается
 * тело, но не больше, чем нужно (`longestFit`); итог проверяется той же
 * починкой, что сделает отправка.
 */
export function fitBodyWithTail(
  body: string,
  tail: string,
  limit: number,
  fit: Fit = repairTelegramHtml,
): string {
  const whole = wholeWithTail(body, tail, fit);
  if (chars(whole) <= limit) return whole;
  const trimmed = body.trimEnd();
  let room = limit - SEP.length - chars(tail);
  let full = `${fit(trimmed, Math.max(room, 0))}${SEP}${tail}`;
  for (let i = 0; i < 8 && room > 0; i++) {
    full = `${longestFit(trimmed, room, fit)}${SEP}${tail}`;
    if (chars(fit(full, NO_LIMIT)) <= limit) return full;
    // Закрывающие теги после обрезки не уложились — тело короче.
    room -= 64;
  }
  return full;
}

/**
 * Сколько видимых знаков подписи не помещается в `limit` вместе с пометкой;
 * 0 — помещается целиком, тело не режется (`fitBodyWithTail` меряет так же).
 * Ручной пост владельца по этому числу отказывает словами, а не обрезает его
 * текст молча (ревью 10.12).
 */
export function aiImageLabelOverflow(caption: string, limit: number): number {
  return Math.max(0, chars(wholeWithTail(caption, AI_IMAGE_LABEL_HTML, repairTelegramHtml)) - limit);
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
