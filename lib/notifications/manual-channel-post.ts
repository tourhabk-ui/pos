/**
 * Ручной пост в публичный канал через бота (@kuzmichai_bot).
 *
 * Владелец пишет пост (или утверждает написанный), содержимое кладётся в
 * .github/triggers/channel-post.json, workflow channel-post.yml доставляет его
 * на прод-эндпоинт /api/cron/channel-post — токен бота есть только на проде.
 *
 * Обложка — тот же детерминированный механизм, что у автоматических постов
 * (lib/notifications/post-image.ts): сюжет/стиль/палитра и seed от хэша текста,
 * либо явные imagePrompt/seed из триггера.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '@/lib/database';
import { hashStr } from '@/lib/notifications/post-image';
import { resolveCoverImage } from '@/lib/notifications/cover-image';
import { AI_IMAGE_LABEL_HTML, aiImageLabelOverflow, coverMadeByAi, imageUrlMadeByAi, withAiImageLabel, withAiImageLabelMax } from '@/lib/notifications/ai-image-label';
import {
  TELEGRAM_CAPTION_LIMIT, TELEGRAM_MAX_ENTITIES, repairTelegramHtml, telegramEntityCount, telegramOverflow,
  telegramVisibleLength,
} from '@/lib/notifications/telegram-html';
import { MAX_TEXT_LIMIT } from '@/lib/max/split-text';
import { adminPostChannels, tgPostPhoto, tgPostMediaGroup, tgPostVideo, maxChannelPost } from '@/lib/notifications/telegram-channel';
import { recordOwnChannelPosts } from '@/lib/notifications/own-channel-posts';
import type { TgSentMessage } from '@/lib/notifications/tg-sent-messages';
import { adaptNewsChannelLinks } from '@/lib/seo/news-channel';
import { telegramChannelsDisabled, TELEGRAM_CHANNELS_OFF_REASON } from '@/lib/notifications/telegram-channels-guard';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://vedarai.ru';

/**
 * Потолок сырого HTML поста. Предел Telegram меряется видимым текстом, и
 * адреса ссылок в него не идут, но HTML без верхней границы — это время
 * разбора без границы (проверка 11.12). 16 тысяч — с большим запасом над
 * подписью в 1024 видимых знака даже с десятком длинных ссылок.
 */
export const MANUAL_POST_RAW_MAX = 16_384;

export const ManualChannelPostSchema = z.object({
  /** ai → TELEGRAM_AI_CHANNEL_ID, travel → TELEGRAM_CHANNEL_ID */
  channel: z.enum(['ai', 'travel']),
  /**
   * HTML для Telegram (<b> <i> <a>). Предел подписи у sendPhoto — 1024 знака
   * видимого текста: Bot API считает текст после разбора разметки, теги и
   * адреса ссылок в счёт не идут (`telegramVisibleLength`). С обложкой модели
   * к подписи добавляется пометка «Иллюстрация создана ИИ» (24 видимых знака
   * с пустой строкой перед ней); текст, который с ней не помещается, получает
   * отказ с числом лишних знаков, а не молчаливую обрезку (`labelRefusal`).
   */
  text: z.string().min(50, 'Пост короче 50 символов — это не пост')
    .max(MANUAL_POST_RAW_MAX, `Текст поста длиннее ${MANUAL_POST_RAW_MAX} знаков HTML`)
    .refine((t) => telegramVisibleLength(t) <= TELEGRAM_CAPTION_LIMIT, {
      message: `Telegram принимает подпись до ${TELEGRAM_CAPTION_LIMIT} знаков видимого текста`,
    }),
  imagePrompt: z.string().min(10).max(500).optional(),
  /**
   * Настоящие фотографии — альбом sendMediaGroup (2–10 штук), подпись на
   * первой. Пути с нашего сайта ('/images/...') или https-URL. Когда заданы,
   * AI-обложка не генерируется вовсе: пост про реальный тур обязан показывать
   * реальные кадры, а не нейрокартинку — это то же правило, что запрет
   * AI-картинок в OpenGraph (#878). Картинка модели (адрес Pollinations) в
   * photos — отказ словами (`ALBUM_AI_FRAME_REFUSAL`), ничего не уходит.
   */
  photos: z.array(z.string().min(2).max(500)).min(2).max(10).optional(),
  /**
   * Видео-пост (sendVideo): путь с нашего сайта ('/media/...') или https-URL,
   * mp4 до 20 МБ (лимит Telegram для отправки ссылкой). Взаимоисключимо с photos.
   * В MAX видео не зеркалится — toMax с video игнорируется.
   */
  video: z.string().min(2).max(500).optional(),
  seed: z.number().int().nonnegative().optional(),
  /** Кросс-пост в MAX-канал (госмессенджер). Автоматические публикаторы
   * зеркалят в MAX всегда; у ручных это опция владельца. */
  toMax: z.boolean().optional(),
});

export type ManualChannelPost = z.infer<typeof ManualChannelPostSchema>;

export function resolveChannelId(channel: ManualChannelPost['channel']): string | undefined {
  return channel === 'ai'
    ? process.env.TELEGRAM_AI_CHANNEL_ID
    : process.env.TELEGRAM_CHANNEL_ID;
}

/**
 * Хэш СОДЕРЖИМОГО поста, а не только текста. Пост с альбомом настоящих фото и
 * пост с тем же текстом, но AI-обложкой — разные публикации, и дедуп не должен
 * их склеивать. Живой случай 06.08: гонка деплоя отправила пост через старый
 * контейнер, который отбросил photos; с чисто текстовым хэшем повторная
 * публикация альбома была бы навсегда заблокирована как «дубль».
 */
export function manualPostTextHash(text: string, photos?: string[], video?: string): string {
  let content = photos?.length ? `${text}\n${photos.join('\n')}` : text;
  if (video) content = `${content}\nvideo:${video}`;
  return createHash('sha256').update(content).digest('hex').slice(0, 32);
}

/**
 * Отказ ручному посту, текст которого с пометкой «Иллюстрация создана ИИ» не
 * помещается в подпись Telegram (ревью 10.12). Схема обещает владельцу, что
 * текст до 1024 знаков уйдёт целиком; пометка забирает 31 знак, и обрезать
 * текст владельца молча, вместе с последней ссылкой, нельзя. Отказ называет,
 * на сколько знаков сократить. `null` — пометка не нужна или помещается.
 */
function labelRefusal(needsLabel: boolean, tgText: string, alternative: string): string | null {
  if (!needsLabel) return null;
  const over = aiImageLabelOverflow(tgText, TELEGRAM_CAPTION_LIMIT);
  if (over === 0) return null;
  return `Картинку нарисовала модель, и с пометкой «Иллюстрация создана ИИ» текст не помещается `
    + `в подпись Telegram (${TELEGRAM_CAPTION_LIMIT} знаков), лишних знаков: ${over}. Сократите текст или ${alternative}.`;
}

/**
 * Отказ ручному посту, текст которого для Telegram не помещается в подпись.
 * Схема меряет текст владельца, а в Telegram уходит текст с заменёнными
 * ссылками на канал (`adaptNewsChannelLinks`) — он может выйти длиннее.
 * Отправка обрезала бы его молча (у альбома — без «…»), поэтому отказ
 * словами, с числом лишних знаков. `null` — помещается.
 */
function captionRefusal(tgText: string): string | null {
  const over = telegramOverflow(tgText, TELEGRAM_CAPTION_LIMIT);
  if (over === 0) return null;
  return `Текст для Telegram не помещается в подпись (${TELEGRAM_CAPTION_LIMIT} знаков), лишних знаков: ${over}. Сократите текст.`;
}

/**
 * Отказ подписи, в которой сущностей оформления больше, чем Telegram применяет
 * в одном сообщении (`TELEGRAM_MAX_ENTITIES`). Подпись на части не делится, а
 * лишние Telegram молча не применит: ссылка дойдёт словом без адреса (ревью
 * 11.12). Пометка «Иллюстрация создана ИИ» — ещё один курсив; место под неё
 * держится у поста с обложкой: нарисует ли её модель, до отправки не известно.
 * У альбома своих снимков и у видео пометки не бывает. `null` — помещается.
 */
function entityRefusal(post: ManualChannelPost, tgText: string): string | null {
  const labelMayCome = !post.video && !(post.photos && post.photos.length >= 2);
  // Меряется то, что уйдёт: подпись проходит починку разметки, а она срезает
  // пробелы в конце и выбрасывает закрывающие без пары (ревью 11.12).
  const own = telegramEntityCount(repairTelegramHtml(tgText, Number.POSITIVE_INFINITY));
  const over = own + (labelMayCome ? telegramEntityCount(AI_IMAGE_LABEL_HTML) : 0) - TELEGRAM_MAX_ENTITIES;
  if (over <= 0) return null;
  const what = labelMayCome ? ' вместе с пометкой «Иллюстрация создана ИИ»' : '';
  return `В подписи ${own} элементов оформления (ссылок, жирного, курсива и других), а Telegram применяет `
    + `не больше ${TELEGRAM_MAX_ENTITIES} на сообщение${what}: остальные дошли бы без оформления, ссылки — словами `
    + `без адреса. Лишних: ${over}. Уберите часть разметки.`;
}

/**
 * Отказ посту с копией в MAX, которая не помещается в сообщение MAX. Копия
 * уходит одним сообщением с картинкой (`maxChannelPost`), а как MAX считает
 * предел — видимым текстом или сырым HTML, — не проверено, поэтому мера
 * сырая: так же меряет `splitMaxText`. Пометка «Иллюстрация создана ИИ»
 * считается там, где её поставит отправка (`maxCopyLabeled`). До 11.12 схема
 * держала весь текст в 1024 сырых знаках, и копия в MAX влезала сама; предел
 * по видимому тексту пускает ссылки длиннее.
 */
function maxRefusal(post: ManualChannelPost, maxText: string): string | null {
  if (!post.toMax || post.video) return null;
  const labeled = maxCopyLabeled(post);
  const over = (labeled ? withAiImageLabelMax(maxText) : maxText).length - MAX_TEXT_LIMIT;
  if (over <= 0) return null;
  const what = labeled ? 'вместе с разметкой и пометкой «Иллюстрация создана ИИ»' : 'вместе с разметкой';
  return `Копия поста для MAX не помещается в сообщение MAX (${MAX_TEXT_LIMIT} знаков ${what}), `
    + `лишних знаков: ${over}. Сократите текст или ссылки, либо отправьте пост без toMax.`;
}

/**
 * Получит ли копия в MAX пометку «Иллюстрация создана ИИ». Пост без альбома —
 * да: нарисует ли обложку модель, до отправки не известно. Альбом — своих
 * снимков, кадр модели в нём отклоняется до отправки, а повтор в MAX
 * подписывается по первому кадру — так же и здесь (вторая проверка 11.12:
 * отказ называл пометку, которой у альбома нет, и отклонял копию, которая
 * влезала).
 */
function maxCopyLabeled(post: ManualChannelPost): boolean {
  if (!post.photos || post.photos.length < 2) return true;
  const first = post.photos[0];
  return imageUrlMadeByAi(first.startsWith('/') ? `${SITE_URL}${first}` : first);
}

/**
 * Отказ альбому с картинкой модели (адрес Pollinations) в photos. Альбом —
 * своих снимков (`ownAlbumFrames`): в MAX его переносит репостер по кадру, и
 * пометка «Иллюстрация создана ИИ» легла бы там под настоящий снимок.
 */
export const ALBUM_AI_FRAME_REFUSAL = 'В photos картинка модели (адрес Pollinations), а альбом — только из своих снимков. '
  + 'Уберите её из photos; пост без photos уйдёт с обложкой модели и пометкой «Иллюстрация создана ИИ».';

/**
 * Публикует пост. Идемпотентно по тексту: повторный запуск workflow с тем же
 * триггер-файлом (revert, rebase, ручной re-run) не задваивает пост в канале.
 */
export async function publishManualChannelPost(
  post: ManualChannelPost,
): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
  const channelId = resolveChannelId(post.channel);
  if (!channelId) {
    return { ok: false, error: `Канал ${post.channel} не настроен (env отсутствует)` };
  }

  // Каналы Telegram закрыты, а в MAX этот пост не идёт (видео или ИИ-канал без
  // toMax, либо канал MAX не настроен): отправлять некуда, и «ok» был бы неправдой.
  if (telegramChannelsDisabled()) {
    const why = post.video || !(post.toMax || post.channel === 'travel') ? '' : adminPostChannels().max ? null : '; канал MAX не настроен';
    if (why !== null) return { ok: false, error: `Не отправлено никуда: ${TELEGRAM_CHANNELS_OFF_REASON}${why}` };
  }

  const textHash = manualPostTextHash(post.text, post.photos, post.video);
  // В каждом канале — ссылка на свой канал (слово владельца 28.11): корень
  // канала MAX в тексте для Telegram и корень Telegram-канала в тексте для MAX
  // заменяются. Дедуп и обложка считаются по исходному тексту.
  const tgText = adaptNewsChannelLinks(post.text, 'telegram');
  const maxText = adaptNewsChannelLinks(post.text, 'max');
  // Отказы по длине — до всего, что уходит наружу, и до повтора только в MAX.
  const tooLong = captionRefusal(tgText) ?? entityRefusal(post, tgText) ?? maxRefusal(post, maxText);
  if (tooLong) return { ok: false, error: tooLong };
  let tgDuplicate = false;
  try {
    const dup = await query(
      `SELECT 1 FROM ai_actions_log
        WHERE action_type = 'manual_channel_post'
          AND metadata->>'text_hash' = $1
          AND created_at > NOW() - INTERVAL '30 days'
        LIMIT 1`,
      [textHash],
    );
    tgDuplicate = dup.rows.length > 0;
  } catch { /* лог недоступен — публикуем без дедупа, это лучше молчания */ }

  // Дедуп — ПОканальный. Живой случай 27.07: TG-пост ушёл через старый билд
  // (без toMax), MAX пропущен, а общий дедуп заблокировал бы повтор навсегда.
  // Поэтому duplicate по TG не выходит сразу: если toMax запрошен и MAX ещё
  // не доставлялся — догоняем только MAX, TG не задваивая.
  if (tgDuplicate) {
    if (post.toMax && !post.video) {
      let maxAlready = true; // лог недоступен → не рискуем дублем в MAX
      try {
        const maxDup = await query(
          `SELECT 1 FROM ai_actions_log
            WHERE action_type = 'manual_channel_post_max'
              AND metadata->>'text_hash' = $1
              AND created_at > NOW() - INTERVAL '30 days'
            LIMIT 1`,
          [textHash],
        );
        maxAlready = maxDup.rows.length > 0;
      } catch { /* оставляем maxAlready=true */ }

      if (!maxAlready) {
        let dupCoverUrl: string;
        let dupByAi = false;
        if (post.photos && post.photos.length >= 2) {
          const first = post.photos[0];
          dupCoverUrl = first.startsWith('/') ? `${SITE_URL}${first}` : first;
          dupByAi = imageUrlMadeByAi(dupCoverUrl);
        } else {
          const dupSeed = post.seed ?? hashStr(post.text) % 9_999_999;
          const dupCover = await resolveCoverImage(post.text, post.channel, dupSeed, {
            explicitPrompt: post.imagePrompt,
          });
          dupCoverUrl = dupCover.url;
          dupByAi = coverMadeByAi(dupCover.source);
        }
        const maxResult = await maxChannelPost(dupByAi ? withAiImageLabelMax(maxText) : maxText, dupCoverUrl);
        if (maxResult.ok) {
          try {
            await query(
              `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
              ['manual_channel_post_max', JSON.stringify({ text_hash: textHash })],
            );
          } catch { /* not critical */ }
        }
      }
    }
    return { ok: true, duplicate: true };
  }

  // Настоящие фото заданы — альбом, и никакой AI-обложки: пост про реальный
  // тур показывает реальные кадры. Иначе прежний путь с генерируемой обложкой.
  let result: { ok: boolean; error?: string; messages: TgSentMessage[] };
  let coverUrl: string;
  let imageSource: string;
  // Обложку нарисовала модель — пометка «Иллюстрация создана ИИ» (в Telegram
  // только с самой обложкой, в MAX — с ней же одним сообщением).
  let coverByAi = false;

  if (post.video) {
    const videoUrl = post.video.startsWith('/') ? `${SITE_URL}${post.video}` : post.video;
    result = await tgPostVideo(channelId, videoUrl, tgText);
    coverUrl = videoUrl;
    imageSource = 'video';
  } else if (post.photos && post.photos.length >= 2) {
    const urls = post.photos.map((p) => (p.startsWith('/') ? `${SITE_URL}${p}` : p));
    // Кадр модели в альбоме (адрес Pollinations) — не по договору photos: альбом
    // своих снимков, и картинка модели в него не идёт (ownAlbumFrames, ревью
    // 10.12). Молча выкинуть кадр, который выбрал владелец, нельзя — отказ
    // словами, и ничего не ушло.
    if (urls.some((u) => imageUrlMadeByAi(u))) {
      return { ok: false, error: ALBUM_AI_FRAME_REFUSAL };
    }
    result = await tgPostMediaGroup(channelId, urls, tgText);
    coverUrl = urls[0];
    imageSource = 'real_photos';
  } else {
    // Обложка: умный путь (DashScope Qwen-Image) при включённой модели, иначе
    // детерминированный Pollinations. Явный imagePrompt из триггера имеет приоритет.
    const seed = post.seed ?? hashStr(post.text) % 9_999_999;
    const cover = await resolveCoverImage(post.text, post.channel, seed, {
      explicitPrompt: post.imagePrompt,
    });
    coverByAi = coverMadeByAi(cover.source);
    const refusal = labelRefusal(coverByAi, tgText, 'дайте свои снимки в photos');
    if (refusal) return { ok: false, error: refusal };
    result = await tgPostPhoto(channelId, cover.url, tgText, undefined, undefined, coverByAi
      ? { aiLabeledCaption: withAiImageLabel(tgText, TELEGRAM_CAPTION_LIMIT) }
      : {});
    coverUrl = cover.url;
    imageSource = cover.source;
  }

  // MAX — после успешного TG-поста, fire-and-forget (как у автоматических
  // публикаторов): сбой MAX не должен ронять доставку и логирование TG.
  // Успех фиксируется отдельной записью — дедуп по каналам раздельный.
  // Пары пишем до MAX и только при toMax: без toMax пост должен переслать
  // репостер, а записанный id он пропустит.
  // Telegram-канал выключен (с 01.01.2027): пост туристического канала без
  // toMax доходил до MAX только через репостер — теперь шлём в MAX напрямую.
  const maxViaMirror = !post.toMax && post.channel === 'travel' && telegramChannelsDisabled();
  if (result.ok && (post.toMax || maxViaMirror) && !post.video) {
    if (result.messages.length > 0) {
      await recordOwnChannelPosts(result.messages);
    } else if (!telegramChannelsDisabled()) {
      console.error('[manual-channel-post] Telegram не вернул message_id — репостер может отправить пост в MAX второй раз');
    }
    maxChannelPost(coverByAi ? withAiImageLabelMax(maxText) : maxText, coverUrl).then(async r => {
      if (!r.ok) { console.error('[manual-channel-post] MAX error:', r.error); return; }
      try {
        await query(
          `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
          ['manual_channel_post_max', JSON.stringify({ text_hash: textHash })],
        );
      } catch { /* not critical */ }
    }).catch(() => {});
  }

  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['manual_channel_post', JSON.stringify({
          channel: post.channel,
          text_hash: textHash,
          text_preview: post.text.slice(0, 200),
          image_source: imageSource,
          photos_count: post.photos?.length ?? 0,
          video: post.video ?? null,
        })],
      );
    } catch { /* not critical */ }
  }

  return result;
}
