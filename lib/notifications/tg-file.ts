/**
 * Файл из Telegram — байтами, скачанными нашим сервером, а не адресом.
 *
 * Адрес файла у Bot API несёт токен бота: `<api>/file/bot<токен>/<путь>`. До
 * 11.12 репостер (вебхук и перенос старых постов) отдавал этот адрес в MAX как
 * адрес картинки, и картинку скачивал сервер MAX — вместе с токеном
 * бота-репостера в адресе. С токеном чужой сервер мог бы читать и слать от
 * имени бота. Теперь файл скачивает наш сервер, а в MAX уходят байты
 * (`maxPostPhotoToChannel` загружает их в MAX).
 *
 * Адрес из этого модуля не выходит: функция отдаёт байты или причину отказа,
 * и в причине нет ни адреса, ни токена (проверка 11.12).
 */

/** Предел файла, который Bot API отдаёт через getFile, — 20 МБ. Больше не скачиваем. */
export const TG_FILE_MAX_BYTES = 20 * 1024 * 1024;

export type TgFileResult = { ok: true; bytes: Buffer } | { ok: false; reason: string };

function apiBase(): string {
  return process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';
}

/** Имя ошибки без её текста: текст сетевой ошибки может нести адрес запроса. */
function errorName(e: unknown): string {
  return e instanceof Error ? e.name : 'неизвестный сбой';
}

/**
 * Скачать файл Telegram по `file_id` ботом с токеном `botToken`.
 * Токен уходит только в запросы к Bot API — с нашего сервера.
 */
export async function downloadTelegramFile(botToken: string, fileId: string): Promise<TgFileResult> {
  if (!botToken) return { ok: false, reason: 'токен бота не задан' };
  let filePath: string;
  try {
    const res = await fetch(`${apiBase()}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`);
    const data = (await res.json()) as { ok?: boolean; description?: string; result?: { file_path?: string; file_size?: number } };
    if (!data.ok || !data.result?.file_path) {
      return { ok: false, reason: `Telegram не отдал файл: ${data.description ?? 'без причины'}` };
    }
    if ((data.result.file_size ?? 0) > TG_FILE_MAX_BYTES) return { ok: false, reason: 'файл больше 20 МБ' };
    filePath = data.result.file_path;
  } catch (e) {
    return { ok: false, reason: `Telegram не ответил на getFile: ${errorName(e)}` };
  }
  try {
    const res = await fetch(`${apiBase()}/file/bot${botToken}/${filePath}`);
    if (!res.ok) return { ok: false, reason: `файл не скачался: HTTP ${res.status}` };
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) return { ok: false, reason: 'файл пустой' };
    if (bytes.length > TG_FILE_MAX_BYTES) return { ok: false, reason: 'файл больше 20 МБ' };
    return { ok: true, bytes };
  } catch (e) {
    return { ok: false, reason: `файл не скачался: ${errorName(e)}` };
  }
}
