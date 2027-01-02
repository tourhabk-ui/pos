/**
 * Постинг в MAX-канал через MAX Bot API.
 *
 * Бот должен быть админом канала с правами на публикацию.
 * Env: MAX_BOT_TOKEN, MAX_CHANNEL_ID (chat_id канала в MAX).
 *
 * Если MAX_CHANNEL_ID не задан — пропускаем постинг (не блокируем TG).
 */

import type { Api } from '@maxhub/max-bot-api';
import { maxBot } from '@/lib/max/max-fetch';
import { cleanChannelText } from '@/lib/notifications/llm-preamble';
import { sendWithChannelKeyboard, type MaxInlineKeyboardAttachment } from '@/lib/max/channel-keyboard';

// ── Lazy API init ─────────────────────────────────────────────────────────────

let _api: Api | null = null;

function getApi(): Api | null {
  const token = process.env.MAX_BOT_TOKEN;
  if (!token) return null;
  if (!_api) {
    _api = maxBot(token).api;
  }
  return _api;
}

// ── HTML → MAX format conversion ──────────────────────────────────────────────

/**
 * MAX API поддерживает HTML-формат (format: 'html').
 * TG и MAX совместимы по базовым тегам: <b>, <i>, <a>, <code>.
 * Убираем только TG-специфичные теги если есть.
 */
function convertTgToMax(html: string): string {
  // MAX поддерживает <b>, <i>, <a>, <code>, <pre> — совпадает с TG
  return html;
}

// ── Posting ───────────────────────────────────────────────────────────────────

/**
 * Отправить текстовый пост в MAX-канал.
 * MAX не настроен — `skipped`: пропуск, а не сбой (не блокирует).
 * `notSent` — к MAX не обращались: id канала не число. Сообщения в канале нет,
 * и «MAX не подтвердил, пост мог дойти» тут было бы неправдой (ревью #4281).
 */
export async function maxPostToChannel(text: string, targetChatId?: number | string): Promise<{ ok: boolean; error?: string; skipped?: boolean; notSent?: boolean }> {
  // targetChatId переопределяет канал (для мульти-канальной маршрутизации репостера);
  // по умолчанию — единый MAX_CHANNEL_ID из env.
  const channelId = targetChatId != null ? String(targetChatId) : process.env.MAX_CHANNEL_ID;
  if (!channelId) return { ok: false, skipped: true, error: 'MAX_CHANNEL_ID not set' };

  const api = getApi();
  if (!api) return { ok: false, skipped: true, error: 'MAX_BOT_TOKEN not set' };

  const chatId = parseInt(channelId, 10);
  if (isNaN(chatId)) return { ok: false, notSent: true, error: 'MAX_CHANNEL_ID is not a valid number' };

  try {
    const maxText = convertTgToMax(cleanChannelText(text, 'maxPostToChannel'));
    // Кнопки под постом — только в основном канале Ведара (MAX_CHANNEL_ID):
    // чужой канал мульти-канального репостера кнопками нашего бота не украшаем.
    const post = async (keyboard: MaxInlineKeyboardAttachment | null) => {
      try {
        await api.sendMessageToChat(chatId, maxText, keyboard
          ? { format: 'html', attachments: [keyboard as never] }
          : { format: 'html' });
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : 'MAX API error',
          status: typeof (e as { status?: unknown })?.status === 'number' ? (e as { status: number }).status : undefined,
        };
      }
    };
    if (!isMainMaxChannel(chatId)) return post(null);
    return await sendWithChannelKeyboard(post, (error) =>
      console.error(`[maxPostToChannel] MAX не принял пост с кнопками, повтор без кнопок: ${error}`));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'MAX API error' };
  }
}

/** Основной канал Ведара в MAX — MAX_CHANNEL_ID из env. */
function isMainMaxChannel(chatId: number): boolean {
  const main = process.env.MAX_CHANNEL_ID;
  if (!main) return false;
  const id = parseInt(main, 10);
  return !isNaN(id) && id === chatId;
}

/**
 * Есть ли в ответе загрузки сама картинка: токен, адрес или хотя бы один размер.
 * Что лежит внутри размера, не проверяется: строгая проверка на чужом формате
 * отсекла бы и настоящие картинки.
 *
 * Пустой токен, пустой адрес и ответ не объектом нынешний класс вложения
 * библиотеки сюда не доносит: он сам подставляет вместо них `{ photos }`.
 * Проверки на них стоят на случай другой версии библиотеки, поэтому функция
 * открыта тесту и судится вызовом, а не через отправку поста.
 */
export function carriesPicture(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const { token, url, photos } = payload as { token?: unknown; url?: unknown; photos?: unknown };
  if (typeof token === 'string' && token !== '') return true;
  if (typeof url === 'string' && url !== '') return true;
  return typeof photos === 'object' && photos !== null && Object.keys(photos).length > 0;
}

/**
 * Отправить пост с фото в MAX-канал.
 * photo   — байты картинки: MAX получает их загрузкой (`uploadImage`), а не
 *           адресом. Адрес файла Telegram несёт токен бота, и отданный в MAX
 *           он уходил бы на сервер MAX вместе с токеном (проверка 11.12) —
 *           поэтому адреса функция не принимает вовсе (`lib/notifications/tg-file`).
 * caption — подпись под фото (может быть пустой).
 *
 * `notUploaded` — картинка не загрузилась (отказ загрузки или ответ без
 * картинки), и сообщения в канале нет: вызывающий
 * может отправить одну подпись, второго поста не будет. Байты библиотека MAX
 * шлёт своим транспортом (`StreamUploadClient` на `node:https`), а не через
 * `maxFetch`, и корня Минцифры в его доверии нет (проверка 11.12): если адрес
 * загрузки MAX им подписан, загрузка откажет — подпись тогда всё равно дойдёт.
 *
 * `notSent` — к MAX не обращались вовсе: id канала не число. Одна подпись
 * упрётся в то же самое, поэтому `notUploaded` тут не ставится.
 */
export async function maxPostPhotoToChannel(
  photo: Buffer,
  caption: string,
  targetChatId?: number | string,
): Promise<{ ok: boolean; error?: string; skipped?: boolean; notUploaded?: boolean; notSent?: boolean }> {
  const channelId = targetChatId != null ? String(targetChatId) : process.env.MAX_CHANNEL_ID;
  if (!channelId) return { ok: false, skipped: true, error: 'MAX_CHANNEL_ID not set' };

  const api = getApi();
  if (!api) return { ok: false, skipped: true, error: 'MAX_BOT_TOKEN not set' };

  const chatId = parseInt(channelId, 10);
  if (isNaN(chatId)) return { ok: false, notSent: true, error: 'MAX_CHANNEL_ID is not a valid number' };

  let attachment: Awaited<ReturnType<Api['uploadImage']>>;
  try {
    attachment = await api.uploadImage({ source: photo });
  } catch (e) {
    return { ok: false, notUploaded: true, error: `картинка не загрузилась в MAX: ${e instanceof Error ? e.message : 'без причины'}` };
  }
  // Ответ сервера загрузки с кодом ниже 400 библиотека принимает за успех, даже
  // когда картинки в нём нет (страница шлюза, пустое тело, `{}`): вложение тогда
  // выходит пустым. Сообщение с ним — пост без картинки под видом поста с ней.
  const image = attachment.toJson();
  if (!carriesPicture(image.payload)) {
    return { ok: false, notUploaded: true, error: 'картинка не загрузилась в MAX: сервер загрузки не вернул картинку' };
  }

  const captionText = cleanChannelText(caption, 'maxPostPhotoToChannel');
  const post = async (keyboard: MaxInlineKeyboardAttachment | null) => {
    try {
      await api.sendMessageToChat(chatId, captionText, {
        attachments: keyboard ? [image, keyboard as never] : [image],
        format: 'html',
      });
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : 'MAX API error',
        status: typeof (e as { status?: unknown })?.status === 'number' ? (e as { status: number }).status : undefined,
      };
    }
  };
  // Кнопки — только под постом основного канала Ведара (см. maxPostToChannel).
  if (!isMainMaxChannel(chatId)) return post(null);
  return sendWithChannelKeyboard(post, (error) =>
    console.error(`[maxPostPhotoToChannel] MAX не принял пост с кнопками, повтор без кнопок: ${error}`));
}

/**
 * Кнопка под сообщением: ссылка или действие (callback).
 * Callback-кнопку ставить можно только на payload, который реально
 * разбирается MAX-вебхуком (app/api/max/kuzmich/route.ts) — мёртвая кнопка
 * хуже отсутствующей: она обещает действие, которого не произойдёт.
 */
export type MaxButton = { text: string; url: string } | { text: string; payload: string };

/**
 * Отправить личное сообщение пользователю MAX по chat_id.
 * Используется для уведомлений операторам.
 */
export async function maxSendDm(
  chatId: number | string,
  text: string,
  opts?: { buttons?: MaxButton[] },
): Promise<{ ok: boolean; error?: string }> {
  const api = getApi();
  if (!api) return { ok: false, error: 'MAX_BOT_TOKEN not set' };

  const id = typeof chatId === 'string' ? parseInt(chatId, 10) : chatId;
  if (isNaN(id)) return { ok: false, error: 'invalid chat_id' };

  try {
    if (opts?.buttons?.length) {
      const { Keyboard } = await import('@maxhub/max-bot-api');
      const keyboard = Keyboard.inlineKeyboard(
        opts.buttons.map((b) => [
          'url' in b ? Keyboard.button.link(b.text, b.url) : Keyboard.button.callback(b.text, b.payload),
        ]),
      );
      await api.sendMessageToChat(id, text, { format: 'html', attachments: [keyboard] });
    } else {
      await api.sendMessageToChat(id, text, { format: 'html' });
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'MAX API error' };
  }
}

/**
 * Личное сообщение пользователю MAX по user_id (users.max_user_id), а не по
 * chat_id — так пишет напоминание о неотправленной заявке.
 */
export async function maxSendToUser(
  userId: number | string,
  text: string,
  opts?: { buttons?: MaxButton[]; format?: 'html' },
): Promise<{ ok: boolean; error?: string }> {
  const api = getApi();
  if (!api) return { ok: false, error: 'MAX_BOT_TOKEN not set' };
  const id = typeof userId === 'string' ? parseInt(userId, 10) : userId;
  if (isNaN(id)) return { ok: false, error: 'invalid user_id' };
  const format = opts?.format ? { format: opts.format } : undefined;
  try {
    if (opts?.buttons?.length) {
      const { Keyboard } = await import('@maxhub/max-bot-api');
      const keyboard = Keyboard.inlineKeyboard(opts.buttons.map((b) => [
        'url' in b ? Keyboard.button.link(b.text, b.url) : Keyboard.button.callback(b.text, b.payload),
      ]));
      await api.sendMessageToUser(id, text, { ...format, attachments: [keyboard] });
    } else if (format) {
      await api.sendMessageToUser(id, text, format);
    } else {
      await api.sendMessageToUser(id, text);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'MAX API error' };
  }
}

/**
 * Чаты, которые бот уже видел или которые записаны в окружении.
 * GET /chats снят, живой MAX здесь не вызывается. Названия нет, пока
 * не приходило chat_title_changed: тогда title — null, это не пустое имя.
 */
export async function maxListChats(): Promise<{ ok: boolean; chats?: unknown[]; error?: string }> {
  if (!process.env.MAX_BOT_TOKEN) return { ok: false, error: 'MAX_BOT_TOKEN not set' };
  try {
    // Динамический импорт: модуль чатов тянет пул, а пул читает config при
    // загрузке. Статический импорт отсюда ронял тесты, которые подменяют
    // config не целиком (уведомление гостю жилья).
    const { listRememberedMaxChats } = await import('@/lib/max/bot-chats');
    const chats = await listRememberedMaxChats();
    return { ok: true, chats };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'не прочитал чаты бота';
    console.error(`[max/bot-chats] список не прочитан: ${message}`);
    return { ok: false, error: message };
  }
}
