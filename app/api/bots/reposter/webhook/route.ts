/**
 * POST /api/bots/reposter/webhook
 *
 * Telegram webhook — репостит посты из TG-канала в MAX-канал.
 *
 * Бот (REPOSTER_TG_BOT_TOKEN) должен быть admin-ом в исходном TG-канале.
 * Webhook регистрируется через /api/bots/reposter/setup.
 *
 * Поддерживаемые типы:
 *   text          — текстовый пост → MAX текст
 *   photo         — фото + подпись → MAX фото + подпись
 *   video/document — только подпись (текст)
 *
 * Пост, который платформа сама уже отправила в MAX, не пересылается:
 * пара (chat.id, message_id) лежит в tg_channel_own_posts.
 *
 * Env: REPOSTER_TG_BOT_TOKEN, REPOSTER_WEBHOOK_SECRET,
 *      MAX_BOT_TOKEN, MAX_CHANNEL_ID
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { maxPostToChannel, maxPostPhotoToChannel } from '@/lib/notifications/max-channel';
import { captionOnlyOutcome } from '@/lib/notifications/caption-only-outcome';
import { downloadTelegramFile } from '@/lib/notifications/tg-file';
import { ownChannelPostRecorded } from '@/lib/notifications/own-channel-posts';
import { adaptNewsChannelLinks } from '@/lib/seo/news-channel';
import { stripAiImageLabel } from '@/lib/notifications/ai-image-label';
import { splitMaxText } from '@/lib/max/split-text';

export const dynamic = 'force-dynamic';

// ── Telegram types (минимальный набор) ────────────────────────────────────────

interface TgPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

interface TgChannelPost {
  message_id: number;
  chat: { id: number; type: string; title?: string };
  date: number;
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  video?: { file_id: string };
  document?: { file_id: string; mime_type?: string };
  entities?: unknown[];
}

interface TgUpdate {
  update_id: number;
  channel_post?: TgChannelPost;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getBotToken(): string {
  return process.env.REPOSTER_TG_BOT_TOKEN ?? '';
}

function getWebhookSecret(): string {
  return process.env.REPOSTER_WEBHOOK_SECRET ?? '';
}

/**
 * Маршрутизация «TG-канал → MAX-канал» для нескольких пар.
 * REPOSTER_ROUTES — JSON-мапа { "<tg_chat_id>": "<max_chat_id>", ... }.
 * Если источник есть в мапе — постим в его MAX-канал; иначе undefined →
 * функции постинга падают на единый MAX_CHANNEL_ID (обратная совместимость 1→1).
 */
function resolveMaxTarget(sourceChatId: number | undefined): string | undefined {
  if (sourceChatId == null) return undefined;
  const raw = process.env.REPOSTER_ROUTES;
  if (!raw) return undefined;
  try {
    const map = JSON.parse(raw) as Record<string, string | number>;
    const t = map[String(sourceChatId)];
    return t != null ? String(t) : undefined;
  } catch {
    return undefined; // кривой JSON — не роняем репост, идём в дефолтный канал
  }
}

/**
 * Текст поста Telegram для канала MAX. TG и MAX поддерживают одинаковые
 * базовые теги (<b>, <i>, <a>, <code>), разметка не меняется. Меняется корень
 * новостного канала: в MAX ссылка ведёт на канал MAX, а не на t.me (слово
 * владельца 28.11). Ссылки на посты не трогаются. Скрытые ссылки Telegram
 * (`entities` типа `text_link`) в `text` не видны и остаются как были.
 */
function tgTextToMaxHtml(text: string): string {
  return adaptNewsChannelLinks(text, 'max');
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  // 1. Проверка секрета вызывающего.
  //
  // ── Что здесь было не так (разбор периметра 07.09) ──────────────────────
  //
  // Проверка стояла ВНУТРИ `if (secret)`: не задана переменная — и весь
  // разбор пропускался, то есть адрес принимал что угодно от кого угодно.
  // Это отказ в открытую сторону: защита исчезала ровно тогда, когда её
  // настроить забыли, и заметить это было нечем — сервис отвечал 200.
  //
  // А принимает он обновление Telegram, из которого дальше собирается пост
  // в канал. Подделанное обновление — чужой текст в нашем канале.
  //
  // Второе: сравнение `!==` подбирается по времени ответа. Теперь общее
  // сравнение по постоянному времени.
  //
  // Секрета нет — отказ 503 «не настроено», и это ПРО НАС, а не про
  // вызывающего (§4.0: «не смог проверить» не равно «проверил и отверг»).
  const secret = getWebhookSecret();
  if (!secret) {
    console.error('[reposter] REPOSTER_WEBHOOK_SECRET не задан — приём обновлений закрыт');
    return NextResponse.json(
      { ok: false, error: 'Приём не настроен: нет REPOSTER_WEBHOOK_SECRET' },
      { status: 503 },
    );
  }
  if (!timingSafeCompare(req.headers.get('X-Telegram-Bot-Api-Secret-Token'), secret)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  const update = body as TgUpdate;

  // 2. Обрабатываем только channel_post (посты в каналах)
  const post = update.channel_post;
  if (!post) {
    // Другие типы апдейтов (inline, callback и т.д.) — игнорируем
    return NextResponse.json({ ok: true });
  }

  // Свой пост платформа уже отправила в MAX (postToAllChannels, ручной с toMax).
  // Пара записана до той отправки. Не проверялось — не подтверждаем приём:
  // Telegram повторит вебхук, и тогда либо пропустим, либо перешлём.
  const own = await ownChannelPostRecorded(post.chat?.id, post.message_id);
  if (own === null) {
    return NextResponse.json(
      { ok: false, error: 'не смог проверить, свой ли это пост' },
      { status: 503 },
    );
  }
  if (own) {
    return NextResponse.json({ ok: true, skipped: true });
  }

  // 3. Определяем целевой MAX-канал по источнику и тип поста

  const maxTarget = resolveMaxTarget(post.chat?.id);

  // Текстовый пост
  if (post.text) {
    // Telegram держит в посте до 4096 видимых знаков, MAX — 4000
    // (`splitMaxText`): длинный пост уходит в MAX частями по порядку, а не
    // одним сообщением, которое MAX отклонит (проверка 11.12). Часть не ушла —
    // дальше не шлём: вторая половина без первой читается как сбой. Повтора
    // у Telegram не просим: он прислал бы пост заново, и ушедшие части вышли
    // бы второй раз. Поэтому сбой — в лог, с номером части и числом
    // подтверждённых (ревью 11.12): иначе пост, оборванный в MAX, не видел бы
    // никто. Отказ без ответа MAX (обрыв, срок) не значит «не дошла»: лог
    // говорит «не подтвердил», а не «не ушло» (пятая проверка 11.12).
    const parts = splitMaxText(tgTextToMaxHtml(post.text)).parts;
    let result: { ok: boolean; skipped?: boolean; error?: string; notSent?: boolean } = { ok: true };
    for (const [i, part] of parts.entries()) {
      result = await maxPostToChannel(part, maxTarget);
      if (result.ok) continue;
      if (result.notSent) {
        // К MAX не обращались (id канала не число): часть точно не ушла.
        console.error(
          `[reposter] часть ${i + 1} из ${parts.length} не отправлена в MAX: ${result.error ?? 'без причины'}. `
          + `Подтверждено частей до неё: ${i}, дальше части не слались.`,
        );
      } else if (!result.skipped) {
        console.error(
          `[reposter] MAX не подтвердил часть ${i + 1} из ${parts.length}: ${result.error ?? 'без причины'}. `
          + `Подтверждено частей до неё: ${i}, дальше части не слались. `
          + 'Если MAX не ответил, часть могла дойти: перед повтором проверьте канал MAX.',
        );
      }
      break;
    }
    return NextResponse.json({ ok: result.ok, skipped: result.skipped, error: result.error });
  }

  // Пост с фото
  if (post.photo && post.photo.length > 0) {
    // Берём фото с наибольшим разрешением (последний элемент массива)
    const largest = post.photo[post.photo.length - 1];
    // Файл скачивает наш сервер: адрес файла Telegram несёт токен бота, и в
    // MAX уходят байты, а не адрес (`lib/notifications/tg-file`, проверка 11.12).
    const file = await downloadTelegramFile(getBotToken(), largest.file_id);

    const caption = post.caption ? tgTextToMaxHtml(post.caption) : '';

    let photoFailure = file.ok ? '' : `фото поста не скачалось из Telegram: ${file.reason}`;
    if (file.ok) {
      const result = await maxPostPhotoToChannel(file.bytes, caption, maxTarget);
      if (!result.notUploaded) {
        if (result.notSent) {
          // К MAX не обращались (id канала не число): в канале ничего нет.
          console.error(`[reposter] пост с фото не отправлен в MAX: ${result.error ?? 'без причины'}.`);
        } else if (!result.ok && !result.skipped) {
          console.error(
            `[reposter] MAX не подтвердил пост с фото: ${result.error ?? 'без причины'}. `
            + 'Если MAX не ответил, пост мог дойти: перед повтором проверьте канал MAX.',
          );
        }
        return NextResponse.json({ ok: result.ok, skipped: result.skipped, error: result.error });
      }
      photoFailure = result.error ?? 'картинка не загрузилась в MAX';
    }
    // Картинка не скачалась из Telegram или не загрузилась в MAX — сообщения в
    // канале нет, отправляем только подпись. Без пометки «Иллюстрация создана
    // ИИ»: картинки в посте MAX не будет.
    const textOnly = post.caption ? tgTextToMaxHtml(stripAiImageLabel(post.caption)) : '';
    if (textOnly) {
      const result = await maxPostToChannel(textOnly, maxTarget);
      console.error(`[reposter] ${photoFailure}. ${captionOnlyOutcome(result)}`);
      return NextResponse.json({ ok: result.ok, error: result.error });
    }

    console.error(`[reposter] ${photoFailure}. Подписи нет — в MAX ничего не ушло.`);
    return NextResponse.json({ ok: false, error: `${photoFailure}; подписи нет — в MAX ничего не ушло` });
  }

  // Видео / документ — репостим только подпись
  if ((post.video || post.document) && post.caption) {
    const result = await maxPostToChannel(tgTextToMaxHtml(post.caption), maxTarget);
    return NextResponse.json({ ok: result.ok, error: result.error });
  }

  // Прочие типы (стикеры, голосовые, опросы) — пропускаем
  return NextResponse.json({ ok: true, skipped: true, reason: 'unsupported post type' });
}
