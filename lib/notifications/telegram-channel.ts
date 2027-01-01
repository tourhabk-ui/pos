/**
 * Posting to Telegram channel (TELEGRAM_CHANNEL_ID)
 *
 * Используется для двух типов постов:
 *   А — контент: новые маршруты и операторы (маркетинг)
 *   Б — уведомления: новые лиды и брони (в TELEGRAM_CHAT_ID, admin-группа)
 */

import { maxFetch } from '@/lib/max/max-fetch';
import { oneLine } from '@/lib/security/one-line';
import { sendWithChannelKeyboard, type MaxInlineKeyboardAttachment } from '@/lib/max/channel-keyboard';
import { cleanChannelText, type ChannelTextMode } from '@/lib/notifications/llm-preamble';
import { checkGeneratedChannelPost, GENERATED_CHANNEL_POST_TYPES } from '@/lib/notifications/channel-content-guard';
import { KUZMICH_WRITING_STYLE } from '@/lib/kuzmich/writing-style';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { channelHeadline, channelKicker, channelFacts, channelPost, escHtml } from '@/lib/notifications/channel-style';
import { query } from '@/lib/database';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { withAiChannelFooter } from '@/lib/notifications/ai-channel-footer';
import { AI_IMAGE_LABEL_HTML, coverMadeByAi, imageUrlMadeByAi, ownAlbumFrames, withAiImageLabel, withAiImageLabelMax } from '@/lib/notifications/ai-image-label';
import { ruThousands } from '@/lib/text/digest-polish';
import { callAIWithModelDirect, callAIQuality } from '@/lib/ai/providers';
import { getModelForAgent } from '@/lib/ai/agent-models';
import { validateRoutePost, validateTextPost, logValidationFailure, blockingTextIssue, promisesRouteOrTrack, advisesLeavingTrail, familiarVoiceIssue, MIN_DESTINATION_CHARS } from '@/lib/notifications/post-validation';
import { unsourcedPercents, unsupportedClaims } from '@/lib/agents/fact-check';
import { stripTags } from '@/lib/html/text';
import { absolutePhotoUrls } from '@/lib/notifications/photo-urls';
import { composePlacePost } from '@/lib/notifications/place-post';
import { SHOWN_MODELS } from '@/lib/images/origin';
// Подпись к фото — через тот же срез, что и текст поста. Слепой slice(0, 1024)
// рвал теги и оставлял голый `<`, а Bot API на такую подпись отвечает 400 —
// и пост, у которого фото ЕСТЬ, уходил голым текстом.
import { repairTelegramHtml, TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';
import { BEAR_PHOTOS } from '@/lib/media/wildlife-photos';
import { fetchPhotoForUpload, isFetched } from '@/lib/notifications/telegram-upload';
import { asPlanForLead, planLeadLines } from '@/lib/planner/plan-for-lead';
import { leadInterestWords } from '@/lib/leads/interest-words';
import { tripFactsOf, tripPartyWords, wishesWords, PLAN_UNREADABLE } from '@/lib/planner/trip-request-lines';
import { adaptNewsChannelLinks } from '@/lib/seo/news-channel';
import { redactPII } from '@/lib/security/pii-redact';
import { leadOrigin, ORIGIN_NOT_RECORDED } from '@/lib/leads/origin';
import { recordOwnChannelPosts } from '@/lib/notifications/own-channel-posts';
import {
  noTgIds,
  sentMessagesFromTelegramBody,
  tgDeliveryIds,
  type TgDeliveryIds,
  type TgSentMessage,
} from '@/lib/notifications/tg-sent-messages';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { blockTelegramChannelPost, telegramChannelsDisabled, TELEGRAM_CHANNELS_OFF_REASON } from '@/lib/notifications/telegram-channels-guard';

// ── helpers ───────────────────────────────────────────────────────────────────

/** Подставленное значение — одна строка: иначе имя «Иван⏎Телефон: …» вписало бы в уведомление свой номер. */
function esc(s: string): string {
  return oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Свой текст из нескольких абзацев (пост, сводка): переносы — его часть. */
function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * fetch к api.telegram.org с retry + экспоненциальным backoff.
 * Timeweb (РФ) периодически режет egress до Telegram → "fetch failed".
 * Повторяем сетевые сбои (fetch throw) до 3 раз: 1s, 2s, 4s.
 * HTTP-ответ Telegram (даже с ошибкой типа "chat not found") НЕ повторяем —
 * это не сетевая проблема, ретрай не поможет.
 */
interface TgApiBody {
  ok: boolean;
  description?: string;
  sent: TgSentMessage[];
}

/** Ответ Bot API: ok/description как раньше, плюс сообщения с chat.id и message_id. */
function readTgApiBody(body: unknown): TgApiBody {
  const obj = body !== null && typeof body === 'object'
    ? body as { ok?: unknown; description?: unknown }
    : {};
  const ok = obj.ok === true;
  const description = typeof obj.description === 'string' ? obj.description : undefined;
  return {
    ok,
    ...(description !== undefined ? { description } : {}),
    sent: ok ? sentMessagesFromTelegramBody(body) : [],
  };
}

async function tgFetchWithRetry(
  url: string,
  body: Record<string, unknown>,
  maxAttempts = 3,
): Promise<TgApiBody> {
  let lastErr = 'fetch error';
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });
      // Получили HTTP-ответ — возвращаем как есть, не ретраим логические ошибки
      return readTgApiBody(await res.json());
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'fetch error';
      if (i < maxAttempts - 1) {
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, i)));
      }
    }
  }
  return { ok: false, description: `${lastErr} (после ${maxAttempts} попыток)`, sent: [] };
}

interface TgPostDelivery extends TgDeliveryIds {
  ok: boolean;
  error?: string;
}

async function tgPost(chatId: string, text: string, botToken?: string, preamble: ChannelTextMode = 'clean'): Promise<TgPostDelivery> {
  if (blockTelegramChannelPost(chatId, 'tgPost')) return { ok: true, ...noTgIds() };
  const token = botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return { ok: false, error: 'not configured', ...noTgIds() };
  const data = await tgFetchWithRetry(
    `${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`,
    { chat_id: chatId, text: cleanChannelText(text, 'tgPost', preamble), parse_mode: 'HTML', disable_web_page_preview: false },
  );
  return { ok: data.ok, error: data.description, ...tgDeliveryIds(data.sent) };
}

const tgApiBase = () => process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';

/**
 * Отправка формой: снимок уходит БАЙТАМИ, а не ссылкой.
 *
 * Пока мы даём ссылку, публикация зависит от того, дойдёт ли сервер Telegram
 * до нашего хоста. 07.09 журнал показал, что не доходит: «failed to get HTTP
 * URL content» и «WEBPAGE_CURL_FAILED» при живых снимках (перепись с прода:
 * 200, image/jpeg, 68–214 КБ). Байты убирают это условие целиком.
 */
async function tgSendMultipart(method: string, token: string, form: FormData): Promise<TgApiBody> {
  try {
    const res = await fetch(`${tgApiBase()}/bot${token}/${method}`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    return readTgApiBody(await res.json());
  } catch (err) {
    return { ok: false, description: err instanceof Error ? err.message : String(err), sent: [] };
  }
}

/**
 * Одна попытка sendPhoto — БЕЗ фолбэка на другое фото. Причина отказа
 * возвращается наверх.
 *
 * Порядок попыток: сначала байтами (не зависит от достижимости нашего хоста
 * снаружи), при неудаче СКАЧИВАНИЯ — ссылкой, как раньше. Ссылка осталась не
 * из осторожности к правке, а потому что «мы не смогли скачать свой же файл»
 * и «Telegram не смог скачать» — разные беды, и вторая ссылкой ещё может
 * решиться.
 */
async function tgSendPhotoOnce(chatId: string, photoUrl: string, caption: string, token: string): Promise<TgPostDelivery> {
  const safeCaption = repairTelegramHtml(caption, TELEGRAM_CAPTION_LIMIT);
  const fetched = await fetchPhotoForUpload(photoUrl);

  if (isFetched(fetched)) {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', safeCaption);
    form.append('parse_mode', 'HTML');
    form.append('photo', fetched.blob, fetched.filename);
    const data = await tgSendMultipart('sendPhoto', token, form);
    if (data.ok) return { ok: true, ...tgDeliveryIds(data.sent) };
    return { ok: false, error: `загрузкой: ${data.description ?? 'unknown'}`, ...noTgIds() };
  }

  console.error('[tgSendPhotoOnce] свой снимок не скачался, пробуем ссылкой:', fetched.error, '| photo:', photoUrl);
  const data = await tgFetchWithRetry(
    `${tgApiBase()}/bot${token}/sendPhoto`,
    { chat_id: chatId, photo: photoUrl, caption: safeCaption, parse_mode: 'HTML' },
  );
  return { ok: data.ok, error: data.description, ...tgDeliveryIds(data.sent) };
}

/** Фиксирует пропажу картинки у поста — раньше фолбэк был молчаливым, и посты
 * уходили текстом без единого следа причины (кейс владельца «Гремучие ключи»
 * 27.07: фото было выбрано, но в канал ушёл голый текст). */
function logPhotoFallback(photoUrl: string, error: string | undefined, outcome: 'fallback_photo' | 'text_only'): void {
  console.error(`[tgPostPhoto] sendPhoto отказал (${outcome}):`, error ?? 'unknown', '| photo:', photoUrl);
  query(
    `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
    ['channel_photo_fallback', JSON.stringify({ photo_url: photoUrl, error: error ?? 'unknown', outcome })],
  ).catch((err: unknown) => logSwallowedFailure('channel/journal', 'запись channel_photo_fallback', err));
}

/**
 * Альбом фотографий одним постом (sendMediaGroup, до 10 штук).
 *
 * Зачем отдельно от tgPostPhoto: у тура есть настоящие снимки оператора, и
 * показывать один — значит продавать хуже, чем есть. Подпись Telegram берёт с
 * ПЕРВОГО элемента группы, остальным её давать нельзя — пост развалится.
 *
 * Деградация честная и по шагам: не ушёл альбом — пробуем одиночное фото
 * (у него свой фолбэк в текст), не ушло и оно — остаётся текст. Пустой список
 * фотографий сюда не передаём: это не «пост без картинок», а ошибка вызова.
 *
 * Картинка модели (ссылка Pollinations в снимках тура или поста) в альбом не
 * идёт (`ownAlbumFrames`, lib/notifications/ai-image-label): альбом — своих
 * снимков и без пометки. Альбом в MAX переносит репостер по кадру, с подписью
 * только у первого, и пометка альбома легла бы там под настоящий снимок
 * (ревью 10.12). Своих снимков среди адресов нет — уходит одна картинка
 * модели с пометкой «Иллюстрация создана ИИ»; откат на текст — без неё.
 */
export async function tgPostMediaGroup(
  chatId: string,
  photoUrls: string[],
  caption: string,
  botToken?: string,
  preamble: ChannelTextMode = 'clean',
): Promise<{ ok: boolean; error?: string; sent: number; fellBackToSingle?: boolean } & TgDeliveryIds> {
  caption = cleanChannelText(caption, 'tgPostMediaGroup', preamble);
  // Вводная снята (или текст человека оставлен) — ниже, в tgPostPhoto, второй раз не трогаем.
  preamble = preamble === 'keep' ? 'keep' : 'cleaned';
  if (blockTelegramChannelPost(chatId, 'tgPostMediaGroup')) return { ok: true, sent: 0, ...noTgIds() };
  const token = botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return { ok: false, error: 'not configured', sent: 0, ...noTgIds() };
  if (photoUrls.length === 0) return { ok: false, error: 'нет фотографий', sent: 0, ...noTgIds() };

  const own = ownAlbumFrames(photoUrls);
  if (own.dropped > 0 && own.frames.length > 0) {
    console.warn(`[tgPostMediaGroup] картинка модели в альбом не идёт: кадров убрано ${own.dropped}`);
  }
  const photos = own.frames.length > 0 ? own.frames.slice(0, 10) : photoUrls.slice(0, 1);
  if (photos.length > 1) {
    // Альбом байтами: каждый кадр прикладывается файлом и назначается в media
    // через attach://. Пока альбом ссылался на наши URL, Telegram отвечал
    // WEBPAGE_CURL_FAILED — «не смог скачать» — при живых снимках.
    const fetched = await Promise.all(photos.map((u) => fetchPhotoForUpload(u)));
    const files = fetched.filter(isFetched);
    if (files.length > 1) {
      const safeCaption = repairTelegramHtml(caption, TELEGRAM_CAPTION_LIMIT);
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('media', JSON.stringify(files.map((f, i) => (
        i === 0
          ? { type: 'photo', media: `attach://p${i}`, caption: safeCaption, parse_mode: 'HTML' }
          : { type: 'photo', media: `attach://p${i}` }
      ))));
      files.forEach((f, i) => form.append(`p${i}`, f.blob, f.filename));
      const uploaded = await tgSendMultipart('sendMediaGroup', token, form);
      if (uploaded.ok) return { ok: true, sent: files.length, ...tgDeliveryIds(uploaded.sent) };
      console.error('[tgPostMediaGroup] альбом загрузкой не ушёл:', uploaded.description ?? 'unknown');
    } else {
      // Скачать свои же снимки не вышло — это НАША беда, и она называется
      // отдельно от отказа Telegram.
      const why = fetched.filter((f) => !isFetched(f)).map((f) => (f as { error: string }).error).slice(0, 3);
      console.error('[tgPostMediaGroup] свои снимки не скачались:', why.join('; ') || 'unknown');
    }

    // Ссылками Telegram берёт альбом целиком или не берёт вовсе.
    const linkCaption = repairTelegramHtml(caption, TELEGRAM_CAPTION_LIMIT);
    const media = photos.map((url, i) => (
      i === 0
        ? { type: 'photo', media: url, caption: linkCaption, parse_mode: 'HTML' }
        : { type: 'photo', media: url }
    ));
    const data = await tgFetchWithRetry(
      `${tgApiBase()}/bot${token}/sendMediaGroup`,
      { chat_id: chatId, media },
    );
    if (data.ok) return { ok: true, sent: photos.length, ...tgDeliveryIds(data.sent) };
    console.error('[tgPostMediaGroup] альбом не ушёл:', data.description ?? 'unknown');
    query(
      `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
      ['channel_media_group_fallback', JSON.stringify({ count: photos.length, error: data.description ?? 'unknown' })],
    ).catch((err: unknown) => logSwallowedFailure('channel/journal', 'запись channel_media_group_fallback', err));
  }

  const single = await tgPostPhoto(chatId, photos[0], caption, token, undefined, imageUrlMadeByAi(photos[0])
    ? { aiLabeledCaption: withAiImageLabel(caption, TELEGRAM_CAPTION_LIMIT), preamble }
    : { preamble });
  return { ...single, sent: single.ok ? 1 : 0, fellBackToSingle: photos.length > 1 };
}

// sendPhoto — caption до 1024 символов. Экспорт — для ручных постов
// (lib/notifications/manual-channel-post.ts), не только для генераторов ниже.
// fallbackPhotoUrl — вторая попытка (куратор-фото), если основное фото
// Telegram скачать не смог (>5 МБ, таймаут, 5xx нашего эндпоинта). Текст —
// последний рубеж, и теперь каждый откат логируется с причиной.
//
// opts.aiLabeledCaption — подпись к основной картинке, когда её нарисовала
// модель: с пометкой «Иллюстрация создана ИИ» (lib/notifications/ai-image-label).
// Она уходит только с основной картинкой; другое фото и текст идут с
// `caption` без пометки — картинки модели в них нет.
export async function tgPostPhoto(
  chatId: string,
  photoUrl: string,
  caption: string,
  botToken?: string,
  fallbackPhotoUrl?: string | null,
  opts: { aiLabeledCaption?: string; preamble?: ChannelTextMode } = {},
): Promise<{ ok: boolean; error?: string; fellBackToText?: boolean } & TgDeliveryIds> {
  caption = cleanChannelText(caption, 'tgPostPhoto', opts.preamble);
  if (opts.aiLabeledCaption) opts = { ...opts, aiLabeledCaption: cleanChannelText(opts.aiLabeledCaption, 'tgPostPhoto', opts.preamble) };
  if (blockTelegramChannelPost(chatId, 'tgPostPhoto')) return { ok: true, ...noTgIds() };
  const token = botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return { ok: false, error: 'not configured', ...noTgIds() };

  const first = await tgSendPhotoOnce(chatId, photoUrl, opts.aiLabeledCaption ?? caption, token);
  if (first.ok) return { ok: true, ...tgDeliveryIds(first.messages) };

  if (fallbackPhotoUrl && fallbackPhotoUrl !== photoUrl) {
    logPhotoFallback(photoUrl, first.error, 'fallback_photo');
    const second = await tgSendPhotoOnce(chatId, fallbackPhotoUrl, caption, token);
    if (second.ok) return { ok: true, ...tgDeliveryIds(second.messages) };
    logPhotoFallback(fallbackPhotoUrl, second.error, 'text_only');
  } else {
    logPhotoFallback(photoUrl, first.error, 'text_only');
  }

  const textResult = await tgPost(chatId, caption, token, 'cleaned');
  return { ...textResult, fellBackToText: true };
}

/**
 * Видео-пост (sendVideo) ссылкой: Telegram сам скачивает файл по URL
 * (лимит для ссылок — 20 МБ). Без фолбэка в текст: видео-пост, ушедший
 * голым текстом, — это не видео-пост, отказ должен быть виден.
 */
export async function tgPostVideo(
  chatId: string,
  videoUrl: string,
  caption: string,
  botToken?: string,
): Promise<TgPostDelivery> {
  if (blockTelegramChannelPost(chatId, 'tgPostVideo')) return { ok: true, ...noTgIds() };
  const token = botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return { ok: false, error: 'not configured', ...noTgIds() };
  const safeCaption = repairTelegramHtml(caption, TELEGRAM_CAPTION_LIMIT);
  // Загрузкой (multipart, до 50 МБ): хостинги вроде GitHub Releases отдают
  // application/octet-stream, а sendVideo ссылкой требует video/mp4.
  try {
    const res = await fetch(videoUrl, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 0 && buf.byteLength <= 50 * 1024 * 1024) {
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', safeCaption);
        form.append('parse_mode', 'HTML');
        form.append('supports_streaming', 'true');
        const name = videoUrl.split('/').pop()?.split('?')[0] || 'video.mp4';
        form.append('video', new Blob([buf], { type: 'video/mp4' }), name);
        const up = await tgSendMultipart('sendVideo', token, form);
        if (up.ok) return { ok: true, ...tgDeliveryIds(up.sent) };
        console.error('[tgPostVideo] загрузка отклонена:', up.description);
      }
    }
  } catch (e) {
    console.error('[tgPostVideo] не скачалось, пробуем ссылкой:', e instanceof Error ? e.message : e);
  }
  const data = await tgFetchWithRetry(
    `${tgApiBase()}/bot${token}/sendVideo`,
    { chat_id: chatId, video: videoUrl, caption: safeCaption, parse_mode: 'HTML', supports_streaming: true },
  );
  return { ok: data.ok, error: data.description, ...tgDeliveryIds(data.sent) };
}

/** Отправка в MAX канал через MAX Platform API.
 * Экспорт — для ручных постов (manual-channel-post.ts), не только для
 * автоматических публикаторов через postToAllChannels. */
/**
 * Отказ MAX — это запись, а не строчка в логе контейнера.
 *
 * Владелец 06.08: «MAX канал не публикует новости». Проверить это было
 * нечем: все зеркала в MAX — fire-and-forget с console.error, который
 * уходит в лог Timeweb и не читается никем. Сколько постов не дошло и
 * почему — неизвестно в принципе. Теперь каждый отказ ложится в
 * ai_actions_log (max_post_failed) с причиной — его видно из админки и
 * может подхватить Watchdog.
 */
async function recordMaxFailure(error: string, text: string): Promise<void> {
  console.error('[maxChannelPost]', error);
  try {
    await query(
      `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
      ['max_post_failed', JSON.stringify({ error: error.slice(0, 300), text_preview: text.slice(0, 120) })],
    );
  } catch (err) { logSwallowedFailure('channel/journal', 'запись max_post_failed', err); }
}

export async function maxChannelPost(
  text: string,
  photoUrl?: string | null,
  preamble: ChannelTextMode = 'clean',
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.MAX_BOT_TOKEN;
  const channelId = process.env.MAX_CHANNEL_ID;
  if (!token || !channelId) {
    const error = `не настроен env: ${!token ? 'MAX_BOT_TOKEN ' : ''}${!channelId ? 'MAX_CHANNEL_ID' : ''}`.trim();
    await recordMaxFailure(error, text);
    return { ok: false, error };
  }

  // Служебная вводная модели («Вот текст для поста:», 19.12) в канал не идёт.
  text = cleanChannelText(text, 'maxChannelPost', preamble);

  const attachments: Array<Record<string, unknown>> = [];
  if (photoUrl) {
    attachments.push({ type: 'image', payload: { url: photoUrl } });
  }

  // Кнопки под постом канала: «Открыть мини-приложение» и «Спросить Кузьмича»
  // (lib/max/channel-keyboard). MAX не принял пост с кнопками — один повтор без них.
  return sendWithChannelKeyboard(
    (keyboard) => sendMaxChannelPost(token, channelId, text, attachments, keyboard),
    (error) => console.error(`[maxChannelPost] MAX не принял пост с кнопками, повтор без кнопок: ${error}`),
  );
}

/**
 * Отказ 400 на попытку С кнопками — не окончательный: sendWithChannelKeyboard
 * один раз повторяет пост без кнопок. Такой отказ в журнал не пишется; если
 * повтор без кнопок тоже откажет, отказ запишет он (Bugbot #4452).
 */
function keyboardRejectedForRetry(keyboard: MaxInlineKeyboardAttachment | null, status: number): boolean {
  return keyboard !== null && status === 400;
}

async function sendMaxChannelPost(
  token: string,
  channelId: string,
  text: string,
  baseAttachments: Array<Record<string, unknown>>,
  keyboard: MaxInlineKeyboardAttachment | null,
): Promise<{ ok: boolean; error?: string; status?: number }> {
  const attachments = keyboard ? [...baseAttachments, keyboard as unknown as Record<string, unknown>] : baseAttachments;
  try {
    const body: Record<string, unknown> = {
      text,
      format: 'html',
      notify: true,
    };
    if (attachments.length > 0) body.attachments = attachments;

    const res = await maxFetch(
      // MAX Bot API v2 host — старый platform-api.max.ru выведен из эксплуатации.
      `https://platform-api2.max.ru/messages?chat_id=${channelId}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': token,
        },
        body: JSON.stringify(body),
      },
    );
    // Тело читаем текстом: при отказе MAX может отдать не-JSON, и «Unexpected
    // end of JSON input» скрыл бы настоящий ответ (тот же урок, что с
    // сохранением тура 05.08).
    const raw = await res.text();
    let data: { message?: unknown; code?: string; description?: string } = {};
    try { data = JSON.parse(raw); } catch { /* оставляем пустым, ниже покажем raw */ }
    // Успех POST /messages — HTTP 200 и объект созданного сообщения в `message`.
    // При отказе `message` — СТРОКА с пояснением рядом с `code` (с ноября 2026
    // MAX добавляет `code` к ошибкам). Прежняя проверка `if (data.message)`
    // считала такую строку успехом, и отказ MAX записывался как отправленный пост.
    const created = data.message;
    if (res.ok && typeof created === 'object' && created !== null) return { ok: true };
    const status = res.status;
    const detail = data.description ?? (typeof created === 'string' ? created : undefined);
    const error = [data.code, detail].filter(Boolean).join(': ')
      || `HTTP ${res.status}: ${raw.replace(/\s+/g, ' ').slice(0, 200) || 'пустой ответ'}`;
    if (!keyboardRejectedForRetry(keyboard, status)) await recordMaxFailure(error, text);
    return { ok: false, error, status };
  } catch (e) {
    const error = e instanceof Error ? e.message : 'MAX fetch error';
    await recordMaxFailure(error, text);
    return { ok: false, error };
  }
}

/**
 * Публикация в основной TG-канал + MAX канал с кросс-ссылками.
 *
 * Здесь же — последний рубеж перед подписчиками. Валидация постов
 * (post-validation.ts) существует давно, и её шапка требует «каждый пост ОБЯЗАН
 * пройти валидацию», но звать её должен был каждый публикатор сам. 25.07.2026
 * один не позвал, и в канал ушёл пост «Сервис временно недоступен.» — заглушка,
 * которую waterfall возвращает СТРОКОЙ при отказе всех провайдеров.
 *
 * Обязанность, которую легко забыть, рано или поздно забывают. Все восемь
 * публикаторов идут через эту функцию, поэтому проверка стоит тут: дешёвая,
 * синхронная, без сети — и обойти её, не тронув эту строку, нельзя.
 */
/**
 * Единственный путь автоматической публикации в оба канала — и единственное
 * место, где текст проверяется целиком. Им же идёт пост администратора из MAX
 * (`postAdminText`, фаза 2г): текст человека проходит те же ворота.
 *
 * `postType` нужен не для красоты: без него отказ ложится в журнал безымянным,
 * и «пост не вышел» нельзя связать с публикатором.
 *
 * Про двойную проверку. Пост о маршруте проходит `validateRoutePost` до
 * вызова, и текстовая часть проверится дважды — лишние HEAD-запросы на
 * несколько постов в сутки. Это дешевле, чем восемь публикаторов, каждый со
 * своим решением, проверяться ему или нет: ровно так после инцидента 12.07
 * проверку получил один вид постов из девяти.
 */
interface ChannelPost {
  /** id основного Telegram-канала */
  channelId: string;
  /** Кто публикует: `route`, `kuzmich_tip`, `safety`… — попадает в журнал отказа */
  postType: string;
  text: string;
  photoUrl?: string | null;
  /** Куратор-фото: уходит, если Telegram не смог скачать основное */
  fallbackPhotoUrl?: string | null;
  /**
   * Альбом НАСТОЯЩИХ фотографий (2–10): sendMediaGroup, подпись на первой.
   * Для постов о турах — у тура снимки оператора, и показывать один — значит
   * продавать хуже, чем есть (та же логика, что у tgPostMediaGroup). Когда
   * задан, photoUrl игнорируется; в MAX уходит первый кадр альбома. Кадр
   * модели (адрес Pollinations) в альбом не идёт ни в Telegram, ни в MAX
   * (`ownAlbumFrames`); одни кадры модели — одна картинка с пометкой.
   */
  photoUrls?: string[] | null;
  /**
   * Картинку `photoUrl` нарисовала модель — к ней идёт пометка «Иллюстрация
   * создана ИИ». Без слова публикатора решает адрес (`imageUrlMadeByAi`:
   * ссылка Pollinations, которую мог вставить администратор); `false` адрес
   * Pollinations не перебивает. Пометка ставится по
   * картинке, которая на деле ушла в канал: в Telegram — только с ней, не
   * с куратор-фото и не с текстом; в MAX — когда туда ушла она же.
   */
  photoByAi?: boolean;
  /**
   * Ждать ответа MAX и вернуть его исход (`max`). Ставит только пост
   * администратора из MAX (`postAdminText`, фаза 2г): нажавший «Да» должен
   * знать, дошло ли в оба канала. Автоматические публикаторы MAX не ждут —
   * как раньше.
   */
  awaitMax?: boolean;
}

/**
 * Итог публикации, в котором у ФОТО свой исход.
 *
 * До 07.09 отправка возвращала `ok: true` и когда снимок ушёл, и когда он не
 * ушёл, а текст ушёл: разные события под одним словом. Из-за этого «ни одной
 * фотографии» прожило незамеченным — крон отвечал успехом, а канал молчал
 * картинками, и увидеть разницу мог только человек, открывший канал (§4.0).
 *
 * `photo`: `sent` — снимок ушёл; `text_only` — снимок отвергнут, ушёл текст;
 * `none` — снимка и не просили.
 */
export type PhotoOutcome = 'sent' | 'text_only' | 'none';
export interface ChannelPostResult {
  ok: boolean;
  error?: string;
  photo: PhotoOutcome;
  /** Почему снимок не ушёл — при `text_only`. */
  photoError?: string;
  /**
   * Проверка текста не пропустила — причина без приставки «Публикация
   * отменена». Тогда не ушло ни в один канал: ни Telegram, ни MAX.
   */
  checkRefused?: string;
  /** Исход MAX — только при `awaitMax` и только если до отправки дошло. */
  max?: { ok: boolean; error?: string };
}

/**
 * Текст для каждого канала со ссылкой на СВОЙ канал (слово владельца 28.11):
 * в Telegram — корень Telegram-канала, в MAX — корень канала MAX. Меняется
 * только корень канала, названный в тексте (`adaptNewsChannelLinks`);
 * ссылка на пост остаётся, новой строки «мы в …» нет. Одно правило для всех
 * постов и для превью поста администратора (lib/max/admin-post): превью
 * показывает telegram-версию, а в MAX уходит тот же текст после подстановки
 * канала MAX.
 */
export function crossLinkedTexts(text: string): { telegram: string; max: string } {
  return {
    telegram: adaptNewsChannelLinks(text, 'telegram'),
    max: adaptNewsChannelLinks(text, 'max'),
  };
}

export async function postToAllChannels(post: ChannelPost): Promise<ChannelPostResult> {
  const { channelId: mainChannelId, postType, photoUrl, fallbackPhotoUrl, photoUrls, awaitMax } = post;
  // Вводная модели снимается ДО проверок длины и подгонки подписи (Bugbot, PR #4449).
  // Пост администратора ('keep') — слово в слово, как в превью «Так выйдет в канале».
  const preamble: ChannelTextMode = postType === 'admin_max' ? 'keep' : 'cleaned';
  let text = preamble === 'keep' ? post.text : cleanChannelText(post.text, 'postToAllChannels');
  // До проверок длины, подписи и отправки в оба канала.
  if (GENERATED_CHANNEL_POST_TYPES.has(postType)) {
    const guarded = checkGeneratedChannelPost(text, 'postToAllChannels');
    if (guarded.issue) {
      const error = `Публикация отменена: ${guarded.issue}`;
      console.error('[postToAllChannels]', postType, error);
      return { ok: false, error, photo: 'none', checkRefused: guarded.issue };
    }
    text = guarded.text;
  }
  const album = Boolean(photoUrls && photoUrls.length > 0);
  // Одиночная картинка помечается по слову публикатора или по адресу. Адрес
  // сильнее слова: картинка Pollinations — рисунок модели, кто бы её ни
  // прислал. Кадры модели в альбом не идут (tgPostMediaGroup, ownAlbumFrames).
  const singleByAi = !album && Boolean(photoUrl) && (post.photoByAi === true || imageUrlMadeByAi(photoUrl));
  const issue = blockingTextIssue(text);
  if (issue) {
    const error = `Публикация отменена: ${issue}`;
    console.error('[postToAllChannels]', error, `| текст: ${JSON.stringify(text.slice(0, 120))}`);
    return { ok: false, error, photo: 'none', checkRefused: issue };
  }

  // Полная проверка текста: качество, запрещённое и ЖИВОСТЬ ВСЕХ ССЫЛОК.
  // 12.07.2026 канал опубликовал ссылку на мёртвую страницу — валидатор для
  // этого существовал и был подключён только к постам о маршрутах.
  const validation = await validateTextPost(text);
  for (const w of validation.warnings) {
    console.error('[postToAllChannels] предупреждение:', postType, w);
  }
  if (!validation.valid) {
    const error = `Публикация отменена: ${validation.errors.join('; ')}`;
    console.error('[postToAllChannels]', postType, error);
    await logValidationFailure(postType, validation);
    return { ok: false, error, photo: 'none', checkRefused: validation.errors.join('; ') };
  }

  // В каждом канале — ссылка на свой канал, не на соседний.
  const { telegram: tgText, max: maxText } = crossLinkedTexts(text);

  // 1. Основной TG-канал. Альбом настоящих фото (photoUrls) — приоритетный
  // путь: sendMediaGroup со своей честной деградацией (альбом → одно фото →
  // текст, каждый шаг логируется). Иначе прежнее: фото → куратор-фото → текст.
  const mainResult = album && photoUrls
    ? await tgPostMediaGroup(mainChannelId, photoUrls, tgText, undefined, preamble)
    : photoUrl
      ? await tgPostPhoto(mainChannelId, photoUrl, tgText, undefined, fallbackPhotoUrl, {
        ...(singleByAi ? { aiLabeledCaption: withAiImageLabel(tgText, TELEGRAM_CAPTION_LIMIT) } : {}),
        preamble,
      })
      : await tgPost(mainChannelId, tgText, undefined, preamble);

  // Свой пост уже уходит в MAX отсюда. Репостер получит channel_post сразу
  // после ответа Telegram: пары (chat.id, message_id) пишем до MAX, иначе
  // вебхук успеет переслать то же сообщение вторым постом. У альбома — все id.
  if (mainResult.ok) {
    if (mainResult.messages.length > 0) {
      await recordOwnChannelPosts(mainResult.messages);
    } else {
      console.error(
        '[postToAllChannels] Telegram не вернул message_id — репостер может отправить пост в MAX второй раз',
        { postType },
      );
    }
  }

  // 2. MAX канал; альбом MAX не умеет — уходит первый кадр. Автоматические
  // публикаторы ответа не ждут; пост администратора (awaitMax) ждёт, чтобы
  // назвать исход человеку.
  // В MAX картинка и текст идут одним сообщением: ушла картинка модели —
  // ушла и пометка, не ушла картинка — не ушло ничего. Из альбома — первый
  // свой снимок, как и в Telegram картинка модели в альбом не идёт; своих нет
  // — первая картинка модели, с пометкой.
  const maxPhoto = album && photoUrls ? (ownAlbumFrames(photoUrls).frames[0] ?? photoUrls[0]) : photoUrl;
  const maxByAi = album ? imageUrlMadeByAi(maxPhoto) : singleByAi;
  const maxSent = maxChannelPost(maxByAi ? withAiImageLabelMax(maxText) : maxText, maxPhoto, preamble).then((r) => {
    if (!r.ok) console.error('[postToAllChannels] MAX channel error:', r.error);
    return r;
  }, (e: unknown) => {
    const error = e instanceof Error ? e.message : 'MAX fetch error';
    console.error('[postToAllChannels] MAX channel error:', error);
    return { ok: false, error };
  });
  const max = awaitMax ? await maxSent : undefined;

  // Исход ФОТО отделён от исхода публикации: пост мог уйти, а снимок — нет,
  // и раньше эти два случая были неразличимы снаружи.
  const asked = Boolean((photoUrls && photoUrls.length > 0) || photoUrl);
  const fellBack = 'fellBackToText' in mainResult && mainResult.fellBackToText === true;
  const photo: PhotoOutcome = !asked ? 'none' : (mainResult.ok && !fellBack ? 'sent' : 'text_only');
  return {
    ok: mainResult.ok,
    ...(mainResult.error ? { error: mainResult.error } : {}),
    photo,
    ...(photo === 'text_only' && mainResult.error ? { photoError: mainResult.error } : {}),
    ...(max ? { max } : {}),
  };
}

/** Каналы поста администратора: настроены ли они на сервере — для превью до «Да». */
export function adminPostChannels(): { telegram: boolean; telegramClosed: boolean; max: boolean } {
  return {
    telegram: Boolean(process.env.TELEGRAM_CHANNEL_ID && process.env.TELEGRAM_BOT_TOKEN),
    /** Каналы Telegram закрыты (telegram-channels-guard): пост идёт только в MAX. */
    telegramClosed: telegramChannelsDisabled(),
    max: Boolean(process.env.MAX_BOT_TOKEN && process.env.MAX_CHANNEL_ID),
  };
}

/** Исход канала: ушло или нет и почему. `closed` — канал закрыт решением владельца, это не сбой. */
export type ChannelMark = { ok: true } | { ok: false; error: string; closed?: true };

export type AdminPostResult =
  /** Публиковать некуда — канал не настроен на сервере: не отправлено никуда. */
  | { kind: 'not_configured' }
  /** Проверка текста не пропустила: не отправлено никуда. */
  | { kind: 'refused'; reason: string }
  /** Дошло до отправки: исход по каждому каналу. */
  | { kind: 'sent'; telegram: ChannelMark; max: ChannelMark };

/**
 * Пост администратора из MAX (фаза 2г, lib/max/admin-post): текст человека
 * слово в слово — без модели и без подписи «написал ИИ». Идёт тем же
 * единственным путём, что автоматические посты: проверка текста и ссылок,
 * Telegram, затем MAX — и ответа MAX ждёт, чтобы назвать исход человеку.
 */
export async function postAdminText(html: string): Promise<AdminPostResult> {
  const to = adminPostChannels();
  if (to.telegramClosed ? !to.max : !to.telegram) return { kind: 'not_configured' };
  const r = await postToAllChannels({ channelId: process.env.TELEGRAM_CHANNEL_ID ?? '', postType: 'admin_max', text: html, awaitMax: true });
  if (r.checkRefused !== undefined) return { kind: 'refused', reason: r.checkRefused };
  return {
    kind: 'sent',
    // Закрытый канал отвечает публикатору «ok» (отправка погашена, а не сорвалась) — человеку это не «ушло».
    telegram: to.telegramClosed
      ? { ok: false, error: TELEGRAM_CHANNELS_OFF_REASON, closed: true }
      : r.ok ? { ok: true } : { ok: false, error: r.error ?? 'Telegram не ответил' },
    max: r.max?.ok ? { ok: true } : { ok: false, error: r.max?.error ?? 'MAX не ответил' },
  };
}

const LOCATION_LABELS: Record<string, string> = {
  volcano:    'Вулкан',
  geyser:     'Гейзеры',
  hot_spring: 'Термальные источники',
  lake:       'Озеро',
  mountain:   'Горы',
  river:      'Река',
  bay:        'Морское побережье',
  waterfall:  'Водопад',
  cape:       'Мыс',
  island:     'Остров',
  rock:       'Скалы',
  forest:     'Лес',
  beach:      'Пляж',
  viewpoint:  'Смотровая',
  settlement: 'Населённый пункт',
  other:      'Природный объект',
};

const ACTIVITY_LABELS: Record<string, string> = {
  trekking:   'Треккинг',
  fishing:    'Рыбалка',
  thermal:    'Термальный отдых',
  volcano:    'Восхождение на вулкан',
  helicopter: 'Вертолётная экскурсия',
  boat_trip:  'Морская прогулка',
  snowmobile: 'Снегоходы',
  skiing:     'Лыжи / скитур',
  diving:     'Дайвинг',
  kayak:      'Байдарки',
  horseback:  'Конный маршрут',
  birdwatching: 'Орнитология',
  photography: 'Фотоохота',
  other:      'Активный отдых',
};

// ── А. Контентные посты ───────────────────────────────────────────────────────

interface RouteRow {
  id: string;
  title: string;
  description: string | null;
  location_type: string | null;
  activity_type: string | null;
  price_from: number | null;
  duration_days: number | null;
}

/**
 * Постит маршрут в канал.
 * @param photoUrl — необязательно, если задан — пост с фото (sendPhoto)
 */
export async function postRouteToChannel(routeId: string, photoUrl?: string): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  const res = await query<RouteRow>(
    `SELECT id, title, description, location_type, activity_type,
            (payload->>'price_from')::numeric AS price_from,
            (payload->>'duration_days')::numeric AS duration_days
     FROM agent_route_knowledge
     WHERE id = $1 AND is_visible = TRUE`,
    [routeId]
  );
  const r = res.rows[0];
  if (!r) return { ok: false, error: 'Route not found or not visible' };

  const locLabel   = LOCATION_LABELS[r.location_type ?? ''] ?? r.location_type ?? '';
  const actLabel   = ACTIVITY_LABELS[r.activity_type ?? ''] ?? r.activity_type ?? '';
  const desc = r.description ? r.description.slice(0, 200).trimEnd() + (r.description.length > 200 ? '…' : '') : '';
  const appUrl = getPublicBaseUrl();

  // Стандарт постов канала (lib/notifications/channel-style, 27.09):
  // заголовок-ссылка, подзаголовок курсивом, факты плашкой, без эмодзи.
  const meta: string[] = [];
  if (r.duration_days) meta.push(`${r.duration_days} дн.`);
  if (r.price_from)    meta.push(`от ${r.price_from.toLocaleString('ru-RU')} ₽`);
  const text = channelPost([
    [channelHeadline(r.title, `${appUrl}/routes/${r.id}`), channelKicker([locLabel, actLabel])],
    desc ? escHtml(desc) : null,
    channelFacts([meta.length > 0 ? meta.join(' · ') : null]),
  ]);
  return postToAllChannels({ channelId, postType: 'route', text, photoUrl });
}

interface PartnerRow {
  id: string;
  name: string;
  description: string | null;
  slug: string;
  location: string | null;
  hero_image: string | null;
}

/**
 * Постит оператора (партнёра) в канал.
 * Автоматически берёт hero_image из БД если photoUrl не передан.
 */
export async function postOperatorToChannel(slug: string, photoUrl?: string): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  const res = await query<PartnerRow>(
    `SELECT id, name, description, slug, location->>'city' AS location, hero_image
     FROM partners
     WHERE slug = $1 AND ${publicPartnerSql('')}`,
    [slug]
  );
  const p = res.rows[0];
  if (!p) return { ok: false, error: 'Operator not found or not public' };

  const desc = p.description ? p.description.slice(0, 250).trimEnd() + (p.description.length > 250 ? '…' : '') : '';
  const appUrl = getPublicBaseUrl();

  // Стандарт постов канала (channel-style, 27.09). Прежняя подпись несла
  // старое имя бренда; платформа называется Ведар.
  const text = channelPost([
    [channelHeadline(p.name, `${appUrl}/operators/${p.slug}`), channelKicker(['Оператор-партнёр Ведара', p.location])],
    desc ? escHtml(desc) : null,
  ]);
  const photo = photoUrl ?? p.hero_image ?? undefined;
  return postToAllChannels({ channelId, postType: 'operator', text, photoUrl: photo });
}

/**
 * Голос Кузьмича — ОДИН на все канальные промпты (слово владельца 21.08:
 * «нынешние» посты съехали в SMM — «Зимний телепорт», буллеты «почему
 * круто», 17 хэштегов, «мы с Кузьмичом»). Принципы, не перечень кейсов
 * (CLAUDE.md §8); хэштег-простыни и эмодзи-обвес дополнительно режет
 * детерминированный guard в post-validation (blockingTextIssue) — промпт
 * не гвард, модель его нарушает.
 *
 * Второй перекос — 24.08, владелец показал посты «сейчас»: маятник от SMM
 * качнулся в сухую пустоту. Запреты выше свою работу сделали, но одних
 * запретов мало — без позитивного ориентира модель, которой нельзя ни
 * хэштегов, ни буллитов, ни «мы с Кузьмичом», заполняет пост общими словами
 * настроения («не для тех, кто в кроссовках», «красоту не принесут на
 * тарелке») вместо содержания. Голос ниже добавляет ЧТО писать, не только
 * что нельзя — и отдельно снимает панибратство («братва») и подколы над
 * туристами, которые были в более старых постах ДО этой правки.
 */
export const KUZMICH_CHANNEL_VOICE = `Голос (обязательно):
- Ты сам Кузьмич и сам автор текста: пиши от первого лица. Никогда не пиши о
  Кузьмиче как о другом человеке («мы с Кузьмичом», «Кузьмич одобряет»);
  назвать себя в третьем лице можно только в шутку и редко
- Тон — тёплый и с достоинством, БЕЗ панибратства: никаких «братва», «народ»,
  разговорной фамильярности. Ты местный, который уважает читателя, а не
  свой в доску кореш
- Не подшучивай и не иронизируй над туристами и их незнанием — это не повод
  для смеха, это тот, для кого ты пишешь
- Начинай сразу с полезного совета или конкретного факта из переданных данных.
  Художественный образ и юмор для поста необязательны; в постах о безопасности
  тон спокойный и серьёзный
${KUZMICH_WRITING_STYLE}
- Выдай только готовый текст поста, без вступлений вроде «Вот, держи» и без
  пояснений, как он написан
- Без хэштегов. Эмодзи — максимум один-два, только если правда к месту
- Без рекламных конструкций и буллет-списков «почему это круто»: ты местный,
  который знает, а не канал, который продаёт
- Числа (координаты, температуры, расстояния, время, цены) — только из
  переданных данных; чего в данных нет, о том числом не пиши`;

/**
 * AI генерирует сезонный пост в голосе Кузьмича и публикует в канал.
 */
export async function postSezonToChannel(): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  const month = new Date().toLocaleString('ru-RU', { month: 'long' });

  const prompt = `Ты — Кузьмич, ассистент Ведара по Камчатке. Напиши короткий пост для Telegram-канала о Камчатке.
Тема: что интересного можно сделать на Камчатке в ${month}.
Требования:
- 80-120 слов
- простой разговорный голос, не рекламный
- конкретные активности для этого месяца
- заканчивай ссылкой: vedarai.ru/routes
- HTML-теги Telegram: <b>жирный</b>, <i>курсив</i>
${KUZMICH_CHANNEL_VOICE}`;

  const text = await callAIWithModelDirect([
    { role: 'user', content: prompt },
  ], getModelForAgent('kuzmich'));

  return postToAllChannels({ channelId, postType: 'sezon', text });
}

// ── Справочник «Друзья» — внешние партнёры без страницы на сайте ─────────────

interface FriendEntry {
  name: string;
  tagline: string;
  contact: string;
  tg?: string;
  context: string;  // контекст для AI
}

const FRIENDS: Record<string, FriendEntry> = {
  soulful: {
    name: 'SoulfulKamchatka',
    tagline: 'Один день — три места. На джипе. По бездорожью.',
    contact: '+7 929 901-97-87 (WA)',
    tg: '@soulfulKamchatka',
    context: 'Джип-туры по Камчатке. Группы до 4 человек. За один день объезжают несколько труднодоступных мест. Работают круглый год. Неформальный подход, без лишних слов.',
  },
  mestechko: {
    name: 'Местечко Камчатка',
    tagline: 'Вертолёты, джипы, рыбалка. Всё серьёзно.',
    contact: '+7 914 998-19-80',
    tg: '@mestechkokam',
    context: 'Туроператор из Петропавловска-Камчатского. Вертолётные экскурсии в Долину гейзеров и на Курильское. Джип-туры по бездорожью. Морские прогулки. Снегоходы. Хели-ски. Рыбалка. Работают с 2010-х. Сайт mestechkokam.ru.',
  },
};

/**
 * Телефон подставляется ПОСЛЕ модели, а не отдаётся ей.
 *
 * Две причины, и обе весомее формальности. Первая: контакт живого человека в
 * тексте промпта — трансграничная передача персональных данных, потому что
 * промпт уходит зарубежному провайдеру (152-ФЗ, гард D1). Найдено 04.09
 * расширенным сканером: прежний шаблон видел `.phone` и `.email`, но не видел
 * `.contact`, и эта строка полтора месяца ездила в OpenRouter незамеченной.
 *
 * Вторая причина практическая и, пожалуй, важнее: модели ПЕРЕВИРАЮТ ЦИФРЫ.
 * Неверный телефон в публичном посте про друга хуже, чем отсутствие поста:
 * человек звонит не туда, а мы этого даже не узнаем. Подстановка на нашей
 * стороне делает ошибку невозможной по построению.
 *
 * Модель не поставила метку — дописываем строку сами: пост без контактов
 * бесполезен, а второй заход к модели стоил бы дороже и мог бы снова прийти
 * без метки.
 */
export const CONTACT_PLACEHOLDER = 'КОНТАКТЫ_ЗДЕСЬ';

export function withFriendContacts(text: string, friend: { contact: string; tg?: string }): string {
  const line = friend.tg ? `${friend.contact}, ${friend.tg}` : friend.contact;
  if (text.includes(CONTACT_PLACEHOLDER)) {
    return text.split(CONTACT_PLACEHOLDER).join(line);
  }
  return `${text.trimEnd()}\n\n${line}`;
}

/**
 * AI генерирует пост в голосе Кузьмича про внешнего партнёра («друга»)
 * и публикует в канал.
 */
export async function postFriendToChannel(slug: string): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  const friend = FRIENDS[slug];
  if (!friend) {
    const available = Object.keys(FRIENDS).join(', ');
    return { ok: false, error: `Друг «${slug}» не найден. Доступные: ${available}` };
  }

  const prompt = `Ты — Кузьмич, ассистент Ведара по Камчатке. Пишешь пост для Telegram-канала.
Тема: рекомендуешь своих друзей — ${friend.name}.
Контекст: ${friend.context}

Требования:
- 60-100 слов, простой разговорный голос, без рекламного пафоса
- Конкретно и по делу — что они делают, чем отличаются
- Последней строкой поставь ровно ${CONTACT_PLACEHOLDER} и больше ничего к ней не добавляй
- HTML-теги Telegram: <b>жирный</b>, <i>курсив</i>
- Начни не с имени, а с наблюдения или ситуации
${KUZMICH_CHANNEL_VOICE}`;

  const generated = await callAIWithModelDirect([
    { role: 'user', content: prompt },
  ], getModelForAgent('kuzmich'));

  const guardedFriend = checkGeneratedChannelPost(generated, 'postFriendToChannel');
  if (guardedFriend.issue) {
    console.error('[friend] пост не опубликован:', guardedFriend.issue);
    return { ok: false, error: `Публикация отменена: ${guardedFriend.issue}` };
  }
  const text = withFriendContacts(guardedFriend.text, friend);

  return postToAllChannels({ channelId, postType: 'friend', text });
}

// ── А2. Кузьмич — AI-пост о конкретном маршруте (автономный cron) ────────────

interface KuzmichRouteRow {
  id: string;
  title: string;
  description: string | null;
  location_type: string | null;
  activity_type: string | null;
  has_track: boolean;
}

function publicAppUrl(): string {
  return getPublicBaseUrl();
}

/**
 * Свой снимок места — единственное фото, с которым пост может выйти.
 *
 * До 05.09 здесь стоял каскад: свой снимок → куратор-фото Камчатки по типу
 * локации с оговоркой «на фото не это место» → карта. Владелец снял пост про
 * озеро Зелёное вместе с таким фото: оговорка честна, но читатель видит
 * снимок над текстом и делает единственный вывод. Чужого снимка у поста о
 * месте больше нет — место без своего фото не выбирается вовсе (условие в
 * SQL ниже), а откат при отказе Telegram идёт в текст, не в чужую картинку.
 * Свои снимки — только wikimedia и ручная загрузка, не AI-блобы.
 */
// Список один на всю платформу: lib/images/origin.ts. Держали его здесь
// отдельно, и он разошёлся с карточкой — снимки владельца (`real-photo`)
// канал не брал ровно по той же причине, по какой их не показывала
// карточка (18.09, сторож photo-shown-single-source).
export const OWN_PHOTO_MODELS = SHOWN_MODELS;

function ownPhotoUrl(routeId: string): string {
  return `${publicAppUrl()}/api/images/route/${routeId}`;
}

/**
 * Выбирает случайное место со СВОИМ фото, не постившееся последние 30 дней,
 * собирает пост из его данных (composePlacePost — модели нет) и публикует.
 * Логирует в ai_actions_log.
 *
 * Решение владельца 05.09 после поста про озеро Зелёное: модель сочинила
 * кратер, железо и тёплую воду, которых нет в данных, а фото было чужим.
 * Промпт запрещал выдумывать — и не помог, как не помог 12.07 и 19.08.
 * Сторож структурный: тексту неоткуда взять то, чего нет в записи.
 */
/**
 * Кандидат в «место дня» (#3305 разбор, 12.11): со своим фото, с описанием,
 * которое пройдёт validateRoutePost, и не опубликованный за 30 дней. Места с
 * треком — первыми. $1 — уже отклонённые id, $2 — роды своих снимков, $3 —
 * MIN_DESTINATION_CHARS.
 */
export const KUZMICH_ROUTE_PICK_SQL = `
      SELECT ark.id, ark.title, ark.description, ark.location_type, ark.activity_type,
             EXISTS (
               SELECT 1 FROM kamchatka_routes k
               WHERE k.geometry IS NOT NULL
                 AND (COALESCE(k.ark_id, k.id) = ark.id
                      OR k.metadata->>'place_ark_id' = ark.id::text)
             ) AS has_track
      FROM agent_route_knowledge ark
      WHERE ark.is_visible = TRUE
        AND ark.id::text <> ALL($1)
        -- Описание, с которым карточка пройдёт проверку поста
        -- (destinationTextIssue: от $3 знаков без разметки). С 22.10 тексты
        -- мест сняты (1309, 1310), и случайный кандидат без описания
        -- отбраковывался шесть раз подряд — пост падал 500 почти каждый день.
        AND char_length(btrim(regexp_replace(COALESCE(ark.description, ''), '<[^>]*>', '', 'g'))) >= $3
        AND EXISTS (
          SELECT 1 FROM ai_route_images i
          WHERE i.route_id = ark.id AND i.model = ANY($2)
        )
        AND ark.id::text NOT IN (
          SELECT metadata->>'route_id'
          FROM ai_actions_log
          WHERE action_type = 'kuzmich_post'
            AND created_at > NOW() - INTERVAL '30 days'
            AND metadata->>'route_id' IS NOT NULL
        )
      ORDER BY EXISTS (
               SELECT 1 FROM kamchatka_routes k
               WHERE k.geometry IS NOT NULL
                 AND (COALESCE(k.ark_id, k.id) = ark.id
                      OR k.metadata->>'place_ark_id' = ark.id::text)
             ) DESC, RANDOM()
      LIMIT 1
    `;

export async function postKuzmichRoute(): Promise<{ ok: boolean; routeId?: string; error?: string; photo?: PhotoOutcome; photoError?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  // Пост ОБЯЗАН пройти validateRoutePost (12.07: канал опубликовал ссылку на
  // мёртвую страницу — валидатор существовал, но не был подключён). Невалидный
  // кандидат логируется и заменяется следующим, до 3 попыток.
  const rejectedIds: string[] = [];

  for (let attempt = 0; attempt < 6; attempt++) {
    // Берём маршрут, который не постили последние 30 дней. Приоритет — местам
    // с реальным GPS-треком: пост «Гора Красная поляна» вёл на карточку без
    // маршрута («место есть, трека нет» — владелец, 12.07), обещание в тексте
    // не совпадало с содержимым страницы
    const pickResult = await query<KuzmichRouteRow>(KUZMICH_ROUTE_PICK_SQL, [rejectedIds, [...OWN_PHOTO_MODELS], MIN_DESTINATION_CHARS]);

    if (!pickResult.rows[0]) return { ok: false, error: 'Нет мест для поста: со своим фото, с описанием от ' + MIN_DESTINATION_CHARS + ' знаков и не опубликованных за 30 дней не осталось' };
    const r = pickResult.rows[0];

    const locLabel = LOCATION_LABELS[r.location_type ?? ''] ?? r.location_type ?? '';
    const actLabel = ACTIVITY_LABELS[r.activity_type ?? ''] ?? r.activity_type ?? '';
    const appUrl   = getPublicBaseUrl();

    // Текст — из записи, без модели. null — описания нет; такой кандидат
    // отбраковывается ниже тем же путём, что и любой другой.
    const text = composePlacePost(
      { id: r.id, title: r.title, description: r.description, has_track: r.has_track },
      { appUrl, locLabel, actLabel },
    ) ?? '';

    // Проверки результата остаются и без модели: описание в базе — тоже текст,
    // который кто-то написал, и совет уйти с тропы в нём так же недопустим, а
    // упоминание маршрута у места без трека так же обещает лишнее (12.07,
    // 19.08). Судим результат, а не источник.
    const leavesTrail = advisesLeavingTrail(text);
    if (leavesTrail || (!r.has_track && promisesRouteOrTrack(text))) {
      rejectedIds.push(r.id);
      try {
        await query(
          `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
          ['kuzmich_post_rejected', JSON.stringify({
            route_id: r.id, route_title: r.title,
            errors: [leavesTrail
              ? 'пост советует уходить с тропы'
              : 'пост обещает маршрут или трек, а у карточки трека нет'],
          })],
        );
      } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_post_rejected', err); }
      continue;
    }

    const validation = await validateRoutePost(r.id, text);
    if (!validation.valid) {
      rejectedIds.push(r.id);
      try {
        await query(
          `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
          ['kuzmich_post_rejected', JSON.stringify({ route_id: r.id, route_title: r.title, errors: validation.errors })]
        );
      } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_post_rejected', err); }
      continue;
    }

    // Свой снимок — он есть по условию выбора. Фолбэка на чужое фото нет:
    // если Telegram не смог скачать наш кадр, пост уходит текстом с логом
    // (tgPostPhoto), а не с картинкой другого места.
    const result = await postToAllChannels({
      channelId,
      postType: 'kuzmich_route',
      text,
      photoUrl: ownPhotoUrl(r.id),
      fallbackPhotoUrl: null,
    });

    if (result.ok) {
      try {
        await query(
          `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
          // Исход снимка — в журнал: по нему видно, ушёл пост с фото или
          // текстом, без чтения канала глазами.
          ['kuzmich_post', JSON.stringify({ route_id: r.id, route_title: r.title, photo: result.photo, photo_error: result.photoError ?? null })]
        );
      } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_post', err); }
    }

    return { ...result, routeId: r.id };
  }

  return { ok: false, error: `Все кандидаты не прошли валидацию поста: ${rejectedIds.join(', ')}` };
}

/**
 * Темы советов Кузьмича — каждая со своим РЕАЛЬНЫМ снимком Камчатки.
 *
 * Раньше советы уходили в канал текстом: postKuzmichTip звал postToAllChannels
 * без photoUrl, хотя фото-путь (tgPostPhoto, снимки в public/images) давно
 * работал у постов о местах. В ленте это заметно — соседние каналы идут с
 * картинкой, наш совет выглядит голым.
 *
 * Картинка привязана к теме жёстко, а не выбирается моделью и не генерируется:
 * решение 2026-07-17 — AI-пейзажи не показываем. Лучше честный снимок наших
 * термов под совет про термы, чем красивый нарисованный мозг под пост о
 * Камчатке.
 */
interface TipTopic {
  topic: string;
  /** Путь в public/images — проверяется тестом на существование файла. */
  photo: string;
  /**
   * Что на снимке, включая сезон, — словами для модели. Текст пишется к
   * картинке, а не вслепую: 26.09 совет «я бы выбрал сентябрь, ягода на
   * сопках спелая» ушёл под снимком снегоходов на заснеженном берегу —
   * модель не знала, что под её текстом зима.
   */
  photoShows: string;
  /**
   * Автор снимка, если он назван (09.10: кадры Сладченко В. Л., реестр
   * lib/media/wildlife-photos). Подпись ставится кодом под текст поста, а не
   * просьбой к модели: модель её могла бы не написать или переиначить.
   */
  credit?: string;
}

// Описания сняты глазами с самих файлов 26.09. Тема, в которой назван сезон,
// обязана совпадать с сезоном снимка — это держит тест kuzmich-channel-photo.
const KUZMICH_TIP_TOPICS: TipTopic[] = [
  { topic: 'как правильно выбрать время для поездки на Камчатку',
    photo: '/images/categories/morskie.jpg',
    photoShows: 'бухта с тремя скалами в море, за ней сопки без снега и вулканы с заснеженными вершинами; ясный день, сезон по снимку не определить' },
  { topic: 'что взять с собой на вулкан — и чего точно не стоит',
    photo: '/images/activities/volcanoes.jpg',
    photoShows: 'два конусных вулкана со снегом на вершинах, вид с воздуха на закате, над одним тёмный шлейф пепла' },
  { topic: 'почему рыбалка на Камчатке — это не только про рыбу',
    photo: '/images/activities/fishing.jpg',
    photoShows: 'рыбак в куртке и шапке держит крупного серебристого лосося на берегу широкой реки; пасмурно, у воды зелёная трава' },
  { topic: 'как не облажаться с погодой на Камчатке',
    photo: '/images/categories/vulkany.jpg',
    photoShows: 'заснеженный вулкан, над ним огромный столб пепла от извержения, облака слоями' },
  { topic: 'чем Камчатка отличается от любого другого путешествия',
    photo: '/images/bento/khalaktyr.jpg',
    photoShows: 'вороная лошадь идёт по чёрному вулканическому песку у океанского прибоя; ясный тёплый день без снега' },
  { topic: 'почему термальные источники лучше любого пятизвёздочного спа',
    photo: '/images/categories/termy.jpg',
    photoShows: 'женщина в горячем бассейне под открытым небом, идёт снег, над водой пар, бортик в снегу — зима' },
  { topic: 'как местные относятся к медведям — и как надо вести себя туристу',
    photo: '/images/hero/bears-kurilskoye.jpg',
    photoShows: 'медведица с четырьмя медвежатами идёт по галечному берегу озера, за ним зелёный лес и вулкан; лето' },
  // Кадры с названным автором (09.10, владелец: «посты Кузьмича и канала про
  // медведей и сезон лосося»). Тема не называет сезон словом «время/сезон»:
  // сезон снимка и так передаёт photoShows.
  { topic: 'как смотреть на медведей у реки летом — издалека и не мешая им',
    photo: BEAR_PHOTOS.river.src,
    photoShows: BEAR_PHOTOS.river.shows,
    credit: BEAR_PHOTOS.river.credit },
  { topic: 'что видно на реке, куда заходит красная рыба, если сидеть тихо и смотреть издалека',
    photo: BEAR_PHOTOS.gulls.src,
    photoShows: BEAR_PHOTOS.gulls.shows,
    credit: BEAR_PHOTOS.gulls.credit },
  { topic: 'зачем ехать на Камчатку зимой, а не в августе',
    photo: '/images/activities/snowmobile.jpg',
    photoShows: 'два снегохода с санями на заснеженном берегу океана, солнечно, над водой морозная дымка — зима' },
  { topic: 'что туристы чаще всего недооценивают в поездке на Камчатку',
    photo: '/images/activities/volcanoes.jpg',
    photoShows: 'два конусных вулкана со снегом на вершинах, вид с воздуха на закате, над одним тёмный шлейф пепла' },
];

/** Темы — для теста и для админки. */
export const KUZMICH_TIP_TOPIC_LIST: ReadonlyArray<TipTopic> = KUZMICH_TIP_TOPICS;

/**
 * Генерирует практичный совет от Кузьмича и публикует в канал.
 */
export async function postKuzmichTip(): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  const picked = KUZMICH_TIP_TOPICS[Math.floor(Math.random() * KUZMICH_TIP_TOPICS.length)];
  const topic = picked.topic;
  const appUrl = getPublicBaseUrl();

  const prompt = `Ты — Кузьмич, ассистент Ведара по Камчатке. Напиши практичный совет для Telegram-канала.

Тема: ${topic}

К посту приложен снимок: ${picked.photoShows}.
Текст стоит прямо под снимком и не должен ему противоречить: если на снимке зима — не пиши о лете, и наоборот; не описывай как видимое то, чего на снимке нет.
Факты о природе (погода, насекомые, повадки зверей) — только общеизвестные; в чём не уверен, того не утверждай.

Требования:
- 60-90 слов, разговорный стиль, как объясняешь знакомому
- Конкретный совет, никаких общих слов
- Начинай сразу с полезного совета или конкретного факта
- HTML-теги: <b>жирный</b>, <i>курсив</i>
- В конце можно добавить: ${appUrl}/routes
${KUZMICH_CHANNEL_VOICE}`;

  // Голос проверяется кодом, а не просьбой в промпте (familiarVoiceIssue):
  // одна повторная попытка с названной причиной, дальше — не публикуем.
  let text = await callAIWithModelDirect([{ role: 'user', content: prompt }], getModelForAgent('kuzmich'));
  let voice = familiarVoiceIssue(text);
  if (voice) {
    text = await callAIWithModelDirect([{ role: 'user', content: `${prompt}\n\nПредыдущий вариант отклонён: ${voice}. Перепиши без этого.` }], getModelForAgent('kuzmich'));
    voice = familiarVoiceIssue(text);
  }
  if (voice) {
    console.error('[kuzmich-tip] пост не опубликован — голос:', voice);
    return { ok: false, error: `голос: ${voice}` };
  }
  const guardedTip = checkGeneratedChannelPost(text, 'postKuzmichTip');
  if (guardedTip.issue) {
    console.error('[kuzmich-tip] пост не опубликован:', guardedTip.issue);
    return { ok: false, error: `Публикация отменена: ${guardedTip.issue}` };
  }
  text = guardedTip.text;
  // Подпись автора — последней строкой под текстом, если кадр с названным автором.
  const captioned = picked.credit ? `${text}\n\n<i>Фото: ${picked.credit}</i>` : text;
  const result = await postToAllChannels({ channelId, postType: 'kuzmich_tip', text: captioned, photoUrl: `${appUrl}${picked.photo}` });

  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['kuzmich_tip', JSON.stringify({ topic, photo: picked.photo })]
      );
    } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_tip', err); }
  }

  return result;
}

// ── А3. Кузьмич — AI-пост о конкретном туре (автономный cron, 24.08) ────────
//
// Три автопоста в сутки (route/tip/sezon) ни разу не упоминали operator_tours —
// канал двигал трафик на бесплатные точки/маршруты и ни разу на то, что реально
// бронируется. Владелец 24.08: «почему нет туров?» — дыра в дизайне, не баг
// одной строчки: пайплайн писали для точек, тур как сущность в него не завели.

/**
 * Пауза между повторами одного тура. Живых туров единицы (замер 23.08: 8),
 * слот — ежедневный: при 8 турах каждый выходит раз в ~8 дней, и пауза
 * нужна только от «тот же тур два дня подряд». Прежние 7 дней при пуле в 8
 * оставляли слот пустым, как только все прошли круг.
 */
export const TOUR_REPEAT_MIN_GAP_DAYS = 2;

/**
 * Ежедневный пост о туре: выбирает живой тур с фотографиями, который не
 * постился дольше всех (ни разу — первым), и публикует его ТЕМ ЖЕ текстом,
 * что и ручная публикация (buildTourPostText — только поля карточки, без
 * модели) и теми же снимками оператора альбомом.
 *
 * До 05.09 текст писала модель по промпту «дай почувствовать сам тур» — то
 * есть просила ощущений, которых в карточке нет. Владелец в тот же день снял
 * пост о месте за выдуманную фактуру; у тура цена ошибки выше — это оферта.
 * Решение владельца 05.09: вечерний слот — туры, не сезонные посты.
 */
export async function postKuzmichTour(): Promise<{ ok: boolean; tourId?: number; error?: string; photo?: PhotoOutcome; photoError?: string; season?: string; skipped?: Array<{ title: string; reason: string }> }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  // Динамический импорт: tour-channel-post сам импортирует отсюда tgPostMediaGroup.
  const { buildTourPostText, tourPostHash } = await import('@/lib/notifications/tour-channel-post');
  type TourPostRow = Parameters<typeof buildTourPostText>[0];

  type Candidate = TourPostRow & {
    last_posted_at: string | null;
    season_start: string | null;
    season_end: string | null;
    duration_type: string | null;
  };
  const pickResult = await query<Candidate>(`
    SELECT ot.id::text,
           ot.title,
           ot.short_description,
           ot.base_price,
           ot.price_unit,
           ot.duration_hours,
           ot.multi_day_count,
           ot.max_participants,
           ot.group_size_unlimited,
           ot.difficulty,
           ot.activity_type,
           ot.location_name AS location,
           ot.photos,
           COALESCE(p.company_name, p.name) AS operator_name,
           ot.season_start::text,
           ot.season_end::text,
           ot.duration_type,
           lp.last_posted_at
      FROM operator_tours ot
      LEFT JOIN partners p ON p.id = ot.operator_id
      LEFT JOIN LATERAL (
        SELECT MAX(created_at) AS last_posted_at
          FROM ai_actions_log
         WHERE action_type IN ('kuzmich_tour_post', 'tour_channel_post')
           AND metadata->>'tour_id' = ot.id::text
      ) lp ON TRUE
     WHERE ${publicTourSql('ot')}
       -- Тур без фотографий в канал не идёт ВООБЩЕ (правило владельца 05.08):
       -- рисованной обложки у тура быть не может, а голый текст продаёт хуже,
       -- чем не продаёт. Фильтр здесь, а не после выбора.
       AND COALESCE(array_length(ot.photos, 1), 0) > 0
       AND (lp.last_posted_at IS NULL OR lp.last_posted_at < NOW() - ($1::int * INTERVAL '1 day'))
     ORDER BY lp.last_posted_at ASC NULLS FIRST,
              COALESCE(array_length(ot.photos, 1), 0) DESC,
              RANDOM()
  `, [TOUR_REPEAT_MIN_GAP_DAYS]);

  // Сезон судится после выборки, в коде: правило дат то же, что у каталога,
  // а второе (рыба в тексте поста) в SQL не выразить. Туров единицы — вся
  // выборка дешёвая. 25.09 в канал ушла «Летняя рыбалка на чавычу и нерку»
  // через сорок дней после конца её сезона (lib/tours/post-season.ts).
  const { pickInSeason } = await import('@/lib/tours/post-season');
  const appUrl = getPublicBaseUrl();
  // Тур продаётся своими снимками (правило 05.08): тур, у которого в снимках
  // одни картинки модели, в выбор не идёт — то же правило, что у ручного
  // поста о туре (tour-channel-post). Иначе ежедневный пост продавал бы тур
  // рисунком, а ручной о том же туре отказывал (ревью 10.12).
  const withOwn = pickResult.rows.filter(
    (r) => ownAlbumFrames(absolutePhotoUrls(r.photos, appUrl, Number.POSITIVE_INFINITY)).frames.length > 0,
  );
  const aiOnly = pickResult.rows.length - withOwn.length;
  const { pick: t, verdict, skipped } = pickInSeason(
    withOwn.map((r) => ({
      ...r,
      duration_hours: r.duration_hours == null ? null : Number(r.duration_hours),
    })),
  );
  if (!t) {
    const off = skipped.length > 0 ? `; вне сезона: ${skipped.map((x) => `«${x.title}» — ${x.reason}`).join('; ')}` : '';
    const drawn = aiOnly > 0 ? `; туров только с картинками модели в снимках: ${aiOnly}` : '';
    return {
      ok: false,
      error: `Нет туров для поста: живых туров с фотографиями, не публиковавшихся последние ${TOUR_REPEAT_MIN_GAP_DAYS} дн. и идущих по сезону, не осталось${off}${drawn}`,
      skipped,
    };
  }

  // Весь список: картинки модели из альбома убирает tgPostMediaGroup и режет
  // до десяти уже свои снимки. Обрезка здесь теряла бы свои после десятого.
  const photoUrls = absolutePhotoUrls(t.photos, appUrl, Number.POSITIVE_INFINITY);
  if (photoUrls.length === 0) {
    // SQL выше такого не отдаёт; ветка — страховка от рассинхрона (§4.0):
    // тур без фото в канал не публикуется никогда, ни текстом, ни обложкой.
    return { ok: false, tourId: Number(t.id), error: `У тура ${t.id} нет пригодных фотографий — пост не публикуется` };
  }

  const text = buildTourPostText(t, appUrl);
  const result = await postToAllChannels({ channelId, postType: 'kuzmich_tour', text, photoUrls });

  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        // Исход снимка — в журнал: по нему видно, ушёл пост с фото или
        // текстом, без чтения канала глазами.
        ['kuzmich_tour_post', JSON.stringify({ tour_id: t.id, tour_title: t.title, text_hash: tourPostHash(text), photo: result.photo, photo_error: result.photoError ?? null, season: verdict?.reason ?? null })]
      );
    } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_tour_post', err); }
  }

  return { ...result, tourId: Number(t.id), season: verdict?.reason, skipped };
}

// ── AI News channel post ─────────────────────────────────────────────────────

import type { IntelligenceFinding } from '@/lib/services/intelligence-monitor.service';
import { hashStr } from '@/lib/notifications/post-image';
import { resolveCoverImage } from '@/lib/notifications/cover-image';
import { getPublicBaseUrl } from '@/lib/config';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { FORM_SCORE_LABEL } from '@/lib/leads/ai-notice';

/**
 * Фактчек перед публикацией — те же два эшелона, что у scout-digest, по одной
 * переписи на каждый. Инцидент 31.07: в AI-канал ушёл пост с перенесёнными
 * числами («YDB ускоряет в 3 раза», «llama.cpp: прирост качества до 300%») —
 * гейты жили только в scout-digest, а этот конвейер публиковал без проверки.
 * Источник истины — ТОЛЬКО сниппеты сигналов (finding.summary сам является
 * выходом LLM и числа из него подтверждением не считаются).
 * null — пост не прошёл: лучше не выпустить, чем выпустить с выдумкой.
 */
async function factGatedText(
  post: string,
  sources: string,
  originalPrompt: string,
): Promise<string | null> {
  let text = post;

  let bad = unsourcedPercents(text, sources);
  if (bad.length > 0) {
    const retry = await callAIQuality([
      { role: 'user', content: originalPrompt },
      { role: 'assistant', content: text },
      { role: 'user', content: `В тексте есть числа (проценты/кратности), которых НЕТ в источниках: ${bad.join(', ')}. Перепиши пост, убрав все неподтверждённые числа (формулируй без них). Верни только исправленный текст.` },
    ], { maxTokens: 1200 }).catch(() => null);
    if (retry) { text = retry; bad = unsourcedPercents(text, sources); }
    if (bad.length > 0) return null;
  }

  let claims = await unsupportedClaims(text, sources);
  // null — судья НЕ ответил (провайдер молчит). Раньше сбой возвращал [] и
  // пост уходил непроверенным (инцидент GPT-Realtime 01.08). Теперь сбой
  // судьи = отмена: гейт, который не работает, обязан закрываться, а не
  // открываться.
  if (claims === null) return null;
  if (claims.length > 0) {
    const retry = await callAIQuality([
      { role: 'user', content: originalPrompt },
      { role: 'assistant', content: text },
      { role: 'user', content: `Эти утверждения НЕ подтверждаются источниками (выдумка или искажение): ${claims.join(' | ')}. Перепиши пост строго по источникам, не добавляя новых непроверенных фактов. Верни только исправленный текст.` },
    ], { maxTokens: 1200 }).catch(() => null);
    if (retry) { text = retry; claims = await unsupportedClaims(text, sources); }
    // После переписи: и остаток выдумок, и повторный сбой судьи — отмена.
    if (claims === null || claims.length > 0) return null;
  }

  return text;
}

/**
 * Publishes an AI/tech intelligence finding to the public AI news channel.
 * Generates an engaging post via AI + a Pollinations.ai image.
 * Only called for ai_tech domain, notable/critical urgency.
 */
export async function postAINewsToChannel(
  finding: IntelligenceFinding,
  opts: { skipLLM?: boolean } = {},
): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_AI_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_AI_CHANNEL_ID not set' };

  // 1. Контекст сигналов. Сниппет целиком (intelligence-monitor хранит до
  // 400 символов): 200-символьные огрызки приглашали модель дописывать факты.
  const signalCtx = finding.signals
    .slice(0, 5)
    .map((s, i) => `[${i + 1}] ${s.title} (${s.source})\n${s.snippet.slice(0, 400)}`)
    .join('\n\n');

  // 2. AI generates engaging Telegram post.
  // action_items сюда НЕ подаются: это внутренние рекомендации «что сделать
  // TourHab» — из-за них платформа всплывала в публичном посте чужого канала.
  const postPrompt = `Ты — редактор AI-канала. Напиши пост для публичного Telegram-канала про AI и заработок на технологиях.

ИСХОДНЫЕ ДАННЫЕ:
Анализ: ${finding.summary}

ИСТОЧНИКИ:
${signalCtx}

ТРЕБОВАНИЯ:
- 80-150 слов, живой стиль, без канцелярита
- Заголовок жирным (<b>текст</b>)
- 2-3 ключевых факта из источников
- Только то, что есть в источниках: никаких «что это значит для бизнеса»,
  если источники сами такого вывода не делают. Нет вывода — пост заканчивается
  фактами, это нормально
- В конце хэштеги: #AI + 2-3 релевантных (#LLM #OpenAI #DeepSeek и т.д.)
- HTML-теги для Telegram: <b> <i> <a href="url">текст</a>
- Без markdown (* ** # \`\`\`), без эмодзи
- Пиши на русском`;

  // Запасной текст собирается из самой находки — без модели, поэтому годен
  // всегда. Нужен и при исключении, и при заглушке отказа (см. ниже).
  // Без action_items: внутренние рекомендации платформе не для публичного канала.
  const fromFinding = (): string => `<b>AI Intelligence</b>\n\n${escText(finding.summary)}`;

  let postText: string;
  if (opts.skipLLM) {
    // Тест канала из админки: НЕ ждём LLM. Синхронная генерация текста
    // (callAIQuality: DeepSeek→Qwen→waterfall) плюс постинг с ретраями
    // перелезала таймаут прокси Timeweb → кнопка отдавала «Failed to fetch».
    // Тест проверяет сам канал (пост + фото доходят), а не качество текста —
    // берём детерминированный текст из находки и укладываемся в таймаут.
    postText = fromFinding();
  } else {
    try {
      // Качественный путь, а не gemini-2.0-flash-001 (февраль 2025). Эти два
      // генератора были единственными в файле на захардкоженной старой модели —
      // остальное давно на флагмане. Публичные посты писала самая слабая модель
      // в стеке; отсюда и выдумки, и эмодзи вопреки прямому запрету в промпте.
      postText = await callAIQuality([{ role: 'user', content: postPrompt }], { maxTokens: 1200 });
    } catch {
      postText = fromFinding();
    }
  }

  // Отказ AI приходит СТРОКОЙ, а не исключением: callAIWithModelDirect →
  // callAIWithModel → (модель недоступна) → callAIWaterfall → при отказе всех
  // провайдеров возвращается заглушка. catch выше при этом не срабатывает.
  // Именно так 25.07.2026 в AI-канал ушёл пост «Сервис временно недоступен.».
  if (blockingTextIssue(postText)) {
    postText = fromFinding();
  }
  // Находка тоже могла оказаться пустой — тогда публиковать нечего.
  const issue = blockingTextIssue(postText);
  if (issue) {
    const error = `Публикация отменена: ${issue}`;
    console.error('[postAINewsToChannel]', error);
    return { ok: false, error };
  }

  // Фактчек перед публикацией (инцидент 31.07). В тест-режиме админки
  // (skipLLM) гейт пропускается: тест проверяет доставку в канал, а не текст,
  // и не должен ждать LLM.
  if (!opts.skipLLM) {
    const gated = await factGatedText(postText, signalCtx, postPrompt);
    if (!gated) {
      const error = 'Публикация отменена: факты поста не подтверждаются источниками';
      console.error('[postAINewsToChannel]', error);
      return { ok: false, error };
    }
    postText = gated;
  }

  // Служебная вводная модели снимается до ворот текста и до подвала: подвал
  // ужимает тело под 1024, и строка вводной съедала бы хвост поста, который
  // при отправке всё равно ушёл бы (Bugbot, PR #4449). Остаток после снятия
  // снова проходит проверку длины — вводная не должна её добирать.
  postText = cleanChannelText(postText, 'postAINewsToChannel');
  if (!opts.skipLLM) {
    const guarded = checkGeneratedChannelPost(postText, 'postAINewsToChannel');
    if (guarded.issue) {
      const error = `Публикация отменена: ${guarded.issue}`;
      console.error('[postAINewsToChannel]', error);
      return { ok: false, error };
    }
    postText = guarded.text;
  }
  const cleanedIssue = blockingTextIssue(postText);
  if (cleanedIssue) {
    const error = `Публикация отменена: ${cleanedIssue}`;
    console.error('[postAINewsToChannel]', error);
    return { ok: false, error };
  }

  // 3. Generate image — сюжет/стиль/палитра от хэша новости, а не один и тот
  // же «неоновый мозг» на каждый пост (см. lib/notifications/post-image.ts)
  // 3. Обложка: умный путь (DashScope Qwen-Image) при включённой модели, иначе
  // детерминированный Pollinations. В тест-режиме (skipLLM) — сразу Pollinations,
  // чтобы не растянуть цепочку и не словить таймаут («Failed to fetch»).
  const seed = hashStr(finding.summary) % 9_999_999;
  const cover = await resolveCoverImage(finding.summary, 'ai', seed, {
    skipSmartImage: opts.skipLLM,
  });

  // 4. Тот же текстовый гейт, что и у остальных постов. Этот публикатор не
  //    ходит через postToAllChannels — у него свой канал, — и потому легко
  //    остаётся без общей проверки: ровно так и вышло после 12.07.
  //    В тест-режиме админки пропускается вместе с фактчеком: тест проверяет
  //    доставку, а не текст, и не должен ждать сетевых проб.
  if (!opts.skipLLM) {
    const textCheck = await validateTextPost(postText);
    for (const w of textCheck.warnings) console.error('[postAINewsToChannel] предупреждение:', w);
    if (!textCheck.valid) {
      const error = `Публикация отменена: ${textCheck.errors.join('; ')}`;
      console.error('[postAINewsToChannel]', error);
      await logValidationFailure('ai_news', textCheck);
      return { ok: false, error };
    }
  }

  // 5. Publish to AI channel (photo + caption). После ворот: русская запись
  //    разрядов (судья сверял английскую из источника) и подвал с реферальными
  //    ссылками владельца. Потолок подписи — 1024: ужимается тело, не подвал.
  //    Обложка нарисована моделью — подпись к ней с пометкой между телом и
  //    подвалом; откат на текст идёт без пометки.
  const aiLabeledCaption = coverMadeByAi(cover.source)
    ? withAiChannelFooter(ruThousands(postText), TELEGRAM_CAPTION_LIMIT, repairTelegramHtml, AI_IMAGE_LABEL_HTML)
    : undefined;
  postText = withAiChannelFooter(ruThousands(postText), TELEGRAM_CAPTION_LIMIT, repairTelegramHtml);
  const result = await tgPostPhoto(channelId, cover.url, postText, undefined, undefined, aiLabeledCaption ? { aiLabeledCaption, preamble: 'cleaned' } : { preamble: 'cleaned' });

  // 5. Log action
  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['ai_news_post', JSON.stringify({
          domain: finding.domain,
          urgency: finding.urgency,
          summary: finding.summary.slice(0, 200),
          signals_count: finding.signals.length,
        })],
      );
    } catch (err) { logSwallowedFailure('channel/journal', 'запись ai_news_post', err); }
  }

  return result;
}

/**
 * Publishes a travel industry intelligence finding to TourHub channel with image.
 * Only called for travel_industry domain, notable/critical urgency.
 */
export async function postTravelNewsToChannel(finding: IntelligenceFinding): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  // 1. Контекст сигналов — сниппет целиком (см. postAINewsToChannel: огрызки
  // приглашают модель дописывать факты).
  const signalCtx = finding.signals
    .slice(0, 3)
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.snippet.slice(0, 400)}`)
    .join('\n\n');

  // 2. AI generates post for tourists/platform users.
  // action_items не подаются — внутренние рекомендации платформе, не контент канала.
  const postPrompt = `Ты — маркетолог туристической платформы Камчатки. Напиши пост для публичного Telegram-канала про новости в туристической индустрии.

ИСХОДНЫЕ ДАННЫЕ:
Анализ: ${finding.summary}

ИСТОЧНИКИ:
${signalCtx}

ТРЕБОВАНИЯ:
- 80-120 слов, увлекательный стиль, актуально для туристов
- Заголовок жирным про туризм/путешествия
- 2-3 факта из источников (регуляции, цены, новые маршруты, тренды)
- Только то, что есть в источниках: никаких «как это влияет на туры Камчатки»,
  если источники сами об этом не говорят. Нет связи с Камчаткой — пост
  заканчивается фактами, это нормально
- В конце ссылка: <a href="https://vedarai.ru/routes">Наши маршруты →</a>
- Хэштеги: #Путешествия #Туризм #Камчатка
- HTML-теги для Telegram: <b> <i> <a>
- Без markdown (* ** #), без эмодзи
- Пиши на русском`;

  let postText: string;
  try {
    // Качественный путь, а не gemini-2.0-flash-001 (февраль 2025). Эти два
    // генератора были единственными в файле на захардкоженной старой модели —
    // остальное давно на флагмане. Публичные посты писала самая слабая модель
    // в стеке; отсюда и выдумки, и эмодзи вопреки прямому запрету в промпте.
    postText = await callAIQuality([{ role: 'user', content: postPrompt }], { maxTokens: 1200 });
  } catch {
    // Fallback: сырой summary без action_items (внутренние рекомендации).
    postText = `<b>Новости туризма</b>\n\n${escText(finding.summary)}\n\n<a href="https://vedarai.ru/routes">Наши маршруты →</a>`;
  }

  // Фактчек перед публикацией — тот же гейт, что у AI-канала (инцидент 31.07).
  {
    const gated = await factGatedText(postText, signalCtx, postPrompt);
    if (!gated) {
      const error = 'Публикация отменена: факты поста не подтверждаются источниками';
      console.error('[postTravelNewsToChannel]', error);
      return { ok: false, error };
    }
    postText = gated;
  }

  // 3. Обложка: умный путь (DashScope Qwen-Image) при включённой модели, иначе
  // детерминированный камчатский сюжет от хэша новости через Pollinations.
  const seed = hashStr(finding.summary) % 9_999_999;
  const cover = await resolveCoverImage(finding.summary, 'travel', seed);

  // 4. Publish to TourHub channel (with MAX parallel post)
  const result = await postToAllChannels({
    channelId, postType: 'travel_news', text: postText, photoUrl: cover.url, photoByAi: coverMadeByAi(cover.source),
  });

  // 5. Log action
  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['travel_news_post', JSON.stringify({
          domain: finding.domain,
          urgency: finding.urgency,
          summary: finding.summary.slice(0, 200),
          signals_count: finding.signals.length,
        })],
      );
    } catch (err) { logSwallowedFailure('channel/journal', 'запись travel_news_post', err); }
  }

  return result;
}

// ── Safety/News post ─────────────────────────────────────────────────────────

/** Parse RSS headlines (lightweight) */
function parseRssItems(xml: string, limit = 8): Array<{ title: string; text: string; date: string }> {
  const items: Array<{ title: string; text: string; date: string }> = [];
  const re = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null && items.length < limit) {
    const block = m[1];
    const titleM = block.match(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/);
    const descM = block.match(/<description>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/description>/);
    const fullM = block.match(/<yandex:full-text>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/yandex:full-text>/);
    const dateM = block.match(/<pubDate>(.*?)<\/pubDate>/);
    if (titleM?.[1]) {
      const body = (fullM?.[1] ? stripTags(fullM[1]).slice(0, 600) : undefined) ?? descM?.[1] ?? '';
      items.push({ title: titleM[1].trim(), text: body.trim(), date: dateM?.[1] ?? '' });
    }
  }
  return items;
}

/**
 * Fetches latest Kamchatka news, finds safety-relevant stories,
 * generates AI post + image, publishes to channel.
 */
export async function postSafetyToChannel(topic?: string): Promise<{ ok: boolean; error?: string }> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID not set' };

  // 1. Fetch Kamchatka news
  let newsItems: Array<{ title: string; text: string; date: string }> = [];
  try {
    const res = await fetch('https://kamchatka.aif.ru/rss/all.php', { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const xml = await res.text();
      newsItems = parseRssItems(xml, 15);
    }
  } catch (err) { logSwallowedFailure('channel/safety-post', 'лента новостей aif.ru', err); }

  // Filter for safety/tourism relevant news
  const safetyKeywords = ['турист', 'безопасн', 'спасат', 'мчс', 'погиб', 'пострад', 'поиск', 'эвакуац', 'вулкан', 'извержен', 'медвед', 'шторм', 'лавин'];
  const safetyNews = newsItems.filter(n => {
    const lower = (n.title + ' ' + n.text).toLowerCase();
    return safetyKeywords.some(kw => lower.includes(kw));
  });

  const relevantNews = safetyNews.length > 0 ? safetyNews : newsItems.slice(0, 3);
  const newsContext = relevantNews.map(n => `${n.title}: ${n.text.slice(0, 300)}`).join('\n\n');

  // 2. Generate post via AI
  const userTopic = topic ? `\nТема от админа: ${topic}\n` : '';
  const postPrompt = `Ты — Кузьмич, AI-агент платформы TourHab. Напиши пост для Telegram-канала о безопасности туристов на Камчатке.
${userTopic}
АКТУАЛЬНЫЕ НОВОСТИ:
${newsContext || 'Нет свежих новостей — напиши общий пост о безопасности.'}

ТРЕБОВАНИЯ:
- 100-150 слов
- Заголовок жирным (<b>текст</b>)
- Факты из новостей, без выдумок
- Практичные советы (3-5 пунктов, через дефис)
- Экстренный номер: только 112 (работает без баланса и SIM). Региональные номера МЧС не указывай.
- В конце ссылка: <a href="https://vedarai.ru/routes">Маршруты Камчатки на Ведаре</a>
- HTML-теги для Telegram: <b> <i> <a>
- Без markdown (* ** #)
- Без эмодзи
- Спокойный серьёзный тон — Кузьмич предупреждает, не пугает
${KUZMICH_CHANNEL_VOICE}`;

  const postText = await callAIWithModelDirect([{ role: 'user', content: postPrompt }], getModelForAgent('kuzmich'));

  // 3. Generate image
  const imagePrompt = safetyNews.length > 0 && safetyNews[0].title.toLowerCase().includes('перевал')
    ? 'dramatic winter mountain pass in Kamchatka Russia, blizzard snow storm, dangerous weather, rescue helicopter, dark stormy sky, photorealistic, cinematic, 8K, no people, no text, no watermarks'
    : 'Kamchatka wilderness safety concept, volcanic mountain landscape, dramatic weather, moody atmosphere, trail markers, photorealistic, cinematic, 8K, no people, no text, no watermarks';
  // Картинка — через общий resolveCoverImage со своим промптом и, как раньше,
  // сразу Pollinations (без умного пути: кнопку админки не держим ожиданием
  // DashScope). Рисует модель — к посту идёт пометка «Иллюстрация создана ИИ».
  const seed = Math.floor(Math.random() * 9999999);
  const cover = await resolveCoverImage(imagePrompt, 'travel', seed, { explicitPrompt: imagePrompt, skipSmartImage: true });

  // 4. Publish to all channels
  const result = await postToAllChannels({
    channelId, postType: 'safety', text: postText, photoUrl: cover.url, photoByAi: coverMadeByAi(cover.source),
  });

  if (result.ok) {
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['kuzmich_safety_post', JSON.stringify({ topic: topic ?? 'auto', news_count: relevantNews.length })]
      );
    } catch (err) { logSwallowedFailure('channel/journal', 'запись kuzmich_safety_post', err); }
  }

  return result;
}

// ── Б. Оперативные уведомления (в admin-чат) ─────────────────────────────────

/**
 * Дублирует лид в централизованный admin-чат (TELEGRAM_CHAT_ID).
 * Вызывается fire-and-forget из /api/leads.
 */
interface LeadSourceData {
  source?: string;
  interests?: string[];
  date_from?: string;
  date_to?: string;
  arrival?: string;
  departure?: string;
  trip_days?: number;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  referrer?: string;
}

export async function notifyAdminNewLead(lead: {
  id: string;
  name: string;
  phone: string;
  comment?: string | null;
  routeTitle?: string | null;
  sourceUrl?: string | null;
  sourceData?: Record<string, unknown> | null;
  score?: number;
  labelRu?: string;
  /** Свой лид (проверка владельца): уведомление идёт с пометкой, не прячется. */
  isSelf?: boolean;
  /**
   * Заявку оставил ИИ-агент через MCP, и согласие на данные пока подтвердил
   * только он (`pd_consent_source = 'mcp'`), не человек (05.11).
   */
  byAgent?: boolean;
  /** Канал согласия: след входа у заявок через инструменты без записанного входа (lib/leads/origin). */
  pdConsentSource?: string | null;
}): Promise<void> {
  const sd = lead.sourceData as LeadSourceData | null | undefined;
  const interests = sd?.interests ?? [];
  const dateFrom  = sd?.date_from ?? sd?.arrival;
  const dateTo    = sd?.date_to   ?? sd?.departure;
  // Откуда заявка — та же подпись, что на экранах лидов (слово владельца 08.11):
  // кто отправил (человек или ИИ-агент) и каким путём.
  const from = leadOrigin({ source_url: lead.sourceUrl, source_data: lead.sourceData, pd_consent_source: lead.pdConsentSource });

  // Заявка ИИ-агента (05.11, владелец: «мы пока не различаем лиды людей от
  // mcp»): балл считает заполненность формы — имя с фамилией, телефон,
  // длинный комментарий с цифрами, — а агент заполняет её целиком всегда, и
  // любая его заявка выходила «Горячей». Балла и метки у неё нет; вместо них
  // сказано, кто её оставил и подтвердил ли её человек.
  // Подпись балла (разбор 11.12): это заполненность формы, а не AI-оценка —
  // та приходит позже, после разбора, и подписана «AI-оценка».
  const scoreText = lead.score != null && !lead.byAgent ? ` \u00b7 ${FORM_SCORE_LABEL.toLowerCase()} ${lead.score}/100` : '';
  const label = lead.byAgent ? ' · человек не подтвердил' : lead.labelRu ? ` (${lead.labelRu})` : '';
  const agentLine = lead.byAgent
    ? 'Заявку оставил ИИ-агент от имени человека; согласие на данные пока подтвердил только агент. Когда человек подтвердит заявку на её странице, придёт отдельное сообщение.'
    : null;
  const selfMark = lead.isSelf ? 'Свой тест · ' : '';
  // Подпись — в заголовке: её видно в превью сообщения. В заглушке Telegram
  // она идёт сквозь чистку: в ней бывает путь страницы, а адрес присылает форма.
  const fromWords = from.label === ORIGIN_NOT_RECORDED ? null : from.label;
  const titleWith = (words: string | null) => words
    ? `<b>${selfMark}Лид — ${esc(words)}${label}${scoreText}</b>`
    : `<b>${selfMark}Новый лид${label}${scoreText}</b>`;
  const title = titleWith(fromWords);

  const baseUrl = getPublicBaseUrl();

  const lines = [
    title,
    '',
    `<b>Имя:</b> ${esc(lead.name)}`,
    `<b>Тел:</b> <code>${esc(lead.phone)}</code>`,
  ];
  if (agentLine) lines.push(agentLine);

  if (interests.length > 0) {
    const labels = leadInterestWords(interests).join(', ');
    lines.push(`<b>Интересы:</b> ${esc(labels)}`);
  }
  if (dateFrom) {
    lines.push(`<b>Даты:</b> ${esc(dateFrom)} — ${dateTo ? esc(dateTo) : '?'}`);
  }
  // Число дней — только числом: `source_data` публичной формы — свободный ввод.
  if (typeof sd?.trip_days === 'number' && Number.isFinite(sd.trip_days)) lines.push(`<b>Длина:</b> ${sd.trip_days} дн.`);
  // План целиком (#2304, шаг 2): состав, смета, туры по дням — те же строки,
  // что в карточке лида в админке. Названия туров — из базы, но экранируются
  // всё равно: строка уходит в HTML-разметку. Персональных данных в плане нет,
  // поэтому он идёт и в заглушку: при недоступном MAX менеджер всё равно
  // видит, что человек выбрал.
  const planLines: string[] = [];
  const plan = asPlanForLead((lead.sourceData as { plan?: unknown } | null | undefined)?.plan);
  // Состав без плана и пожелания из анкеты (проверка сценариев 07.11): «без
  // катеров» в заявку не писалось вовсе, а группа уходила только с планом.
  // Имени и телефона в этих строках нет; поля плана — свободный ввод публичной
  // формы, поэтому в заглушку они идут сквозь чистку (ниже).
  const facts = tripFactsOf(lead.sourceData);
  // Даты словами — свободный ввод: только в MAX, в заглушку Telegram не идут.
  if (facts.dates_text) lines.push(`<b>Даты со слов туриста:</b> ${esc(facts.dates_text)}`);
  if (!plan && facts.party) planLines.push(`<b>Группа:</b> ${esc(tripPartyWords(facts.party))}`);
  else if (!plan && facts.people) planLines.push(`<b>Группа:</b> ${facts.people} чел.`);
  const wishes = wishesWords(facts.wishes);
  if (wishes) planLines.push(`<b>Пожелания из анкеты:</b> ${esc(wishes)}`);
  if (plan) {
    // Каркас плана проверен, содержимое — нет: неполный план из публичной
    // формы не должен ронять уведомление о заявке (ревью PR #3133).
    let planText: string[] | null = null;
    try {
      planText = planLeadLines(plan);
    } catch (err) {
      console.error('[notifyAdminNewLead] план заявки не прочитался:', err instanceof Error ? err.message : String(err));
      planLines.push(esc(PLAN_UNREADABLE));
    }
    if (planText) {
      const [group, estimate, ...tours] = planText;
      planLines.push(`<b>План:</b> ${esc(group!)}`, esc(estimate!));
      for (const t of tours.slice(0, 8)) planLines.push(esc(t));
      if (tours.length > 8) planLines.push(`…и ещё ${tours.length - 8} дн. — в карточке лида`);
    }
  }
  lines.push(...planLines);
  if (lead.comment) {
    const preview = lead.comment.length > 300 ? lead.comment.slice(0, 300) + '\u2026' : lead.comment;
    lines.push(`<b>Сообщение:</b> ${esc(preview)}`);
  }
  if (lead.routeTitle) lines.push(`<b>Маршрут:</b> ${esc(lead.routeTitle)}`);
  if (lead.sourceUrl) lines.push(`<b>Страница:</b> ${esc(lead.sourceUrl)}`);
  lines.push('', `<code>${esc(lead.id)}</code>`);

  // Заглушка без ПД — на случай, когда MAX недоступен: о лиде узнают, но имя
  // и телефон остаются за логином, в Telegram они не уходят.
  const stub = [
    titleWith(fromWords ? redactPII(fromWords) : null),
    '',
    `Заявка <code>${esc(lead.id)}</code>.`,
    agentLine ?? '',
    // Маршрут и план — свободный ввод публичной формы: в Telegram только
    // сквозь чистку, телефон и почта туда не уходят.
    lead.routeTitle ? `Маршрут: ${esc(redactPII(lead.routeTitle))}` : '',
    ...planLines.map((line) => redactPII(line)),
    'Имя и телефон — в кабинете: MAX недоступен, в Telegram они не передаются.',
  ].filter(Boolean).join('\n');

  const res = await sendPdAlert({
    text: lines.join('\n'),
    stub,
    buttons: [
      { text: 'Позвонил', payload: `lead_contacted:${lead.id}` },
      { text: 'Квалифицирован', payload: `lead_qualified:${lead.id}` },
      { text: 'Сделка!', payload: `lead_converted:${lead.id}` },
      { text: 'Отказ', payload: `lead_lost:${lead.id}` },
      { text: 'Открыть в CRM', url: `${baseUrl}/hub/operator/leads/${lead.id}` },
    ],
  });

  // Логируем попытку в ai_actions_log. Исход записывается по имени канала:
  // «ушла заглушка» — это не доставка, и зелёным выглядеть не должно.
  void query(
    `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
    [
      'lead_notification',
      JSON.stringify({
        lead_id: lead.id,
        channel: res.channel,
        delivered: res.delivered,
        reason: res.reason.slice(0, 200),
        score: lead.score ?? null,
        source: sd?.source ?? 'unknown',
        actor: from.actor ?? 'unknown',
      }),
    ],
  ).catch((err: unknown) => logSwallowedFailure('channel/journal', 'запись lead_notification', err));

  if (!res.delivered) {
    console.error(`[notifyAdminNewLead] ПД не доставлены: ${res.channel} — ${res.reason}`);
  }
}

/**
 * Дублирует новое бронирование в централизованный admin-чат (TELEGRAM_CHAT_ID).
 * Вызывается fire-and-forget из /api/bookings.
 */
export async function notifyAdminNewBooking(booking: {
  id: string;
  tourName: string;
  departureDate: string;
  participants: number;
  totalAmount: number;
  touristName: string;
  touristEmail: string;
}): Promise<void> {
  const date = new Date(booking.departureDate).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
  });

  const common = [
    '<b>Новое бронирование</b>',
    '',
    `<b>Тур:</b> ${esc(booking.tourName)}`,
    `<b>Дата:</b> ${date}`,
    `<b>Участников:</b> ${booking.participants}`,
    `<b>Сумма:</b> ${booking.totalAmount.toLocaleString('ru-RU')} ₽`,
    '',
  ];

  const res = await sendPdAlert({
    text: [
      ...common,
      `<b>Гость:</b> ${esc(booking.touristName)}`,
      `<b>Email:</b> ${esc(booking.touristEmail)}`,
      '',
      `<code>${esc(booking.id)}</code>`,
    ].join('\n'),
    stub: [
      ...common,
      `<code>${esc(booking.id)}</code>`,
      'Имя и почта гостя — в MAX и в кабинете.',
    ].join('\n'),
    buttons: [{ text: 'Открыть бронь', url: `${getPublicBaseUrl()}/hub/operator/bookings/${booking.id}` }],
  });
  if (!res.delivered) {
    console.error(`[notifyAdminNewBooking] ПД не доставлены (${res.channel}) — ${res.reason}`);
  }
}
