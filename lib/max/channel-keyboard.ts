/**
 * Кнопки под постом MAX-канала (21.12.2026, владелец: «делаем но в команде»).
 *
 * Две кнопки, каждая в своём ряду (в ряду с `link`/`open_app` подпись длиннее
 * ~20 знаков обрезается — dev.max.ru, «Клавиатура»):
 *  - `open_app` «Открыть мини-приложение» — мини-приложение бота Кузьмича,
 *    payload `channel` уходит в `initData.start_param` / `WebAppStartParam`
 *    (схема кнопки: `web_app` — username бота или ссылка на него, `payload` —
 *    параметр запуска, docs-api POST /messages, OpenAppButton);
 *  - `link` «Спросить Кузьмича» — чат бота https://max.ru/id4101147649_bot.
 *
 * Выключатель: `MAX_CHANNEL_POST_BUTTONS=off` возвращает посты без кнопок.
 *
 * Повтор без кнопок — только если MAX ответил 400 (тело запроса не принято,
 * пост не создан). Сетевой сбой или 5xx не говорят, дошёл ли пост, и повтор
 * мог бы дать в канале два одинаковых поста.
 */

export const MAX_KUZMICH_BOT_USERNAME = 'id4101147649_bot';
export const MAX_KUZMICH_BOT_URL = 'https://max.ru/id4101147649_bot';
/** Метка источника запуска мини-приложения из поста канала. */
export const MAX_CHANNEL_BUTTON_PAYLOAD = 'channel';

export interface MaxOpenAppButton { type: 'open_app'; text: string; web_app: string; payload?: string }
export interface MaxLinkButton { type: 'link'; text: string; url: string }
export interface MaxInlineKeyboardAttachment {
  type: 'inline_keyboard';
  payload: { buttons: Array<Array<MaxOpenAppButton | MaxLinkButton>> };
}

/** Клавиатура под постом канала в формате вложения MAX Bot API. */
export function maxChannelPostKeyboard(payload: string = MAX_CHANNEL_BUTTON_PAYLOAD): MaxInlineKeyboardAttachment {
  const open: MaxOpenAppButton = { type: 'open_app', text: 'Открыть мини-приложение', web_app: MAX_KUZMICH_BOT_USERNAME };
  if (/^[A-Za-z0-9_-]{1,512}$/.test(payload)) open.payload = payload;
  return {
    type: 'inline_keyboard',
    payload: {
      buttons: [
        [open],
        [{ type: 'link', text: 'Спросить Кузьмича', url: MAX_KUZMICH_BOT_URL }],
      ],
    },
  };
}

/** Кнопки под постами канала включены, пока `MAX_CHANNEL_POST_BUTTONS` не `off`. */
export function maxChannelButtonsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MAX_CHANNEL_POST_BUTTONS ?? '').trim().toLowerCase() !== 'off';
}

/** MAX ответил 400: тело запроса не принято, пост не создан. */
export function isKeyboardRejected(result: { status?: number; error?: string }): boolean {
  if (result.status === 400) return true;
  return typeof result.error === 'string' && /^400\b/.test(result.error.trim());
}

/**
 * Отправка поста канала с кнопками. MAX ответил 400 на пост с кнопками —
 * один повтор без них. Прочие отказы (сеть, 5xx, 403) возвращаются как есть.
 */
export async function sendWithChannelKeyboard<T extends { ok: boolean; skipped?: boolean; error?: string; status?: number }>(
  send: (keyboard: MaxInlineKeyboardAttachment | null) => Promise<T>,
  logRefusal: (error: string) => void,
): Promise<T> {
  if (!maxChannelButtonsEnabled()) return send(null);
  const withButtons = await send(maxChannelPostKeyboard());
  if (withButtons.ok || withButtons.skipped || !isKeyboardRejected(withButtons)) return withButtons;
  logRefusal(withButtons.error ?? 'без причины');
  return send(null);
}
