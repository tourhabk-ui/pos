/**
 * POST /api/bots/reposter/bulk
 *
 * Переносит ВСЕ существующие посты из TG-канала в MAX.
 *
 * Алгоритм (обход ограничений Bot API — нет getChannelMessages):
 *   1. forwardMessage(source → dump_chat) → читаем контент из ответа
 *   2. Постим текст/фото в MAX
 *   3. deleteMessage(dump_chat, forwarded_id) — чистим личку
 *
 * Требует admin.
 *
 * Body:
 *   source_chat_id  — ID или @username исходного TG-канала
 *   dump_chat_id    — Telegram user_id куда бот будет пересылать (твой личный ID)
 *   from_id         — с какого message_id начать (обычно 1)
 *   to_id           — до какого message_id (последний видимый пост)
 *
 * Ответ: stats — processed (дошло в MAX), skipped (Telegram сообщение не
 * переслал, тип не переносится или MAX не настроен: нет канала или токена —
 * тогда в MAX не уходит ничего), errors (MAX не подтвердил или в MAX ничего не
 * ушло),
 * photosNotSent — посты с фото, картинка которых не скачалась из Telegram или
 * не загрузилась в MAX. Вместо такого поста уходит одна подпись, если она
 * есть, и пост посчитан по её исходу: processed, errors или, когда MAX не
 * настроен, skipped.
 *
 * «Telegram не переслал» — это и сообщение, которого нет (удалено, пропуск в
 * нумерации), и любой другой отказ пересылки, и сбой сети: перенос их не
 * различает и в лог не пишет. Счёт skipped поэтому не доказывает, что таких
 * постов в канале нет.
 *
 * Env: REPOSTER_TG_BOT_TOKEN, MAX_BOT_TOKEN, MAX_CHANNEL_ID
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { maxPostToChannel, maxPostPhotoToChannel } from '@/lib/notifications/max-channel';
import { captionOnlyOutcome } from '@/lib/notifications/caption-only-outcome';
import { downloadTelegramFile } from '@/lib/notifications/tg-file';
import { stripAiImageLabel } from '@/lib/notifications/ai-image-label';

export const dynamic = 'force-dynamic';

// Telegram Bot API отвечает до 30 сообщений/сек для одного бота.
// Используем 100мс паузу для надёжности.
const DELAY_MS = 100;

const BodySchema = z.object({
  source_chat_id: z.union([z.string().min(1), z.number()]),
  dump_chat_id:   z.number({ message: 'dump_chat_id — твой Telegram user ID' }),
  from_id:        z.number().int().min(1).default(1),
  to_id:          z.number().int().min(1),
  // Целевой MAX-канал для бэкфилла. Если не задан — единый MAX_CHANNEL_ID из env.
  // Нужно при нескольких парах TG→MAX, чтобы бэкфилл шёл в правильный канал.
  max_chat_id:    z.union([z.string().min(1), z.number()]).optional(),
});

// ── Telegram API helpers ──────────────────────────────────────────────────────

function token(): string { return process.env.REPOSTER_TG_BOT_TOKEN ?? ''; }
function tgUrl(method: string) { return `${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token()}/${method}`; }

interface TgPhotoSize { file_id: string; width: number; height: number }
interface TgMessage {
  message_id: number;
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  video?: { file_id: string };
  document?: { file_id: string };
}

async function forwardMessage(
  fromChatId: string | number,
  toChatId: number,
  messageId: number,
): Promise<TgMessage | null> {
  try {
    const res = await fetch(tgUrl('forwardMessage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from_chat_id: fromChatId,
        chat_id:      toChatId,
        message_id:   messageId,
      }),
    });
    const data = (await res.json()) as { ok: boolean; result?: TgMessage };
    return data.ok && data.result ? data.result : null;
  } catch {
    return null;
  }
}

async function deleteMessage(chatId: number, messageId: number): Promise<void> {
  try {
    await fetch(tgUrl('deleteMessage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
    });
  } catch { /* не блокируем */ }
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

type MaxOutcome = { ok: boolean; error?: string; skipped?: boolean; notSent?: boolean };

/**
 * Пост с картинкой в MAX. Файл скачивает наш сервер: адрес файла Telegram
 * несёт токен бота, и в MAX уходят байты, а не адрес
 * (`lib/notifications/tg-file`, проверка 11.12). Ответ — исход отправки либо
 * причина, по которой картинки в MAX нет: файл не скачался из Telegram или не
 * загрузился в MAX.
 */
async function postPhoto(
  fileId: string, caption: string, maxChatId: string | number | undefined,
): Promise<{ sent: MaxOutcome } | { photoFailure: string }> {
  const file = await downloadTelegramFile(token(), fileId);
  if (!file.ok) return { photoFailure: `фото не скачалось из Telegram: ${file.reason}` };
  const sent = await maxPostPhotoToChannel(file.bytes, caption, maxChatId);
  return sent.notUploaded ? { photoFailure: sent.error ?? 'картинка не загрузилась в MAX' } : { sent };
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  const authResult = await requireAdmin(req);
  if (authResult instanceof NextResponse) return authResult;

  if (!token()) {
    return NextResponse.json({ success: false, error: 'REPOSTER_TG_BOT_TOKEN не задан' }, { status: 500 });
  }

  let body: unknown;
  try { body = await req.json(); }
  catch { return NextResponse.json({ success: false, error: 'Неверный формат запроса' }, { status: 400 }); }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' },
      { status: 400 },
    );
  }

  const { source_chat_id, dump_chat_id, from_id, to_id, max_chat_id } = parsed.data;

  const stats = { processed: 0, skipped: 0, errors: 0, photosNotSent: 0, total: to_id - from_id + 1 };

  for (let msgId = from_id; msgId <= to_id; msgId++) {
    // 1. Пересылаем в личку чтобы прочитать контент
    const forwarded = await forwardMessage(source_chat_id, dump_chat_id, msgId);

    if (!forwarded) {
      // Telegram не переслал: сообщения нет (удалено или gap в нумерации) либо
      // пересылка отказала или не дошла — причины здесь не различаются.
      stats.skipped++;
      await sleep(DELAY_MS);
      continue;
    }

    const dumpMsgId = forwarded.message_id;

    // 2. Отправляем в MAX
    let maxResult: MaxOutcome;

    if (forwarded.text) {
      maxResult = await maxPostToChannel(forwarded.text, max_chat_id);
    } else if (forwarded.photo && forwarded.photo.length > 0) {
      const largest = forwarded.photo[forwarded.photo.length - 1];
      const caption = forwarded.caption ?? '';
      const photo = await postPhoto(largest.file_id, caption, max_chat_id);
      if ('sent' in photo) {
        maxResult = photo.sent;
      } else {
        // Картинки в канале нет — одна подпись, без пометки «Иллюстрация создана ИИ».
        // Без подписи в MAX не уходит ничего: это ошибка, а не пропуск.
        stats.photosNotSent++;
        const textOnly = stripAiImageLabel(caption);
        maxResult = textOnly ? await maxPostToChannel(textOnly, max_chat_id) : { ok: false, error: photo.photoFailure };
        console.error(
          `[reposter/bulk] пост ${msgId}: ${photo.photoFailure}. `
          + (textOnly ? captionOnlyOutcome(maxResult) : 'Подписи нет — в MAX ничего не ушло.'),
        );
      }
    } else if ((forwarded.video || forwarded.document) && forwarded.caption) {
      maxResult = await maxPostToChannel(forwarded.caption, max_chat_id);
    } else {
      maxResult = { ok: true, skipped: true };
    }

    if (maxResult.skipped) {
      stats.skipped++;
    } else if (maxResult.ok) {
      stats.processed++;
    } else {
      stats.errors++;
    }

    // 3. Удаляем из личке
    await deleteMessage(dump_chat_id, dumpMsgId);

    await sleep(DELAY_MS);
  }

  return NextResponse.json({ success: true, stats });
}
