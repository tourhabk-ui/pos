/**
 * Публикация тура оператора в туристический канал — с настоящими фотографиями.
 *
 * Решение владельца 05.08: Кузьмич публикует тур в канале про туризм, с
 * фотографиями. Отсюда два жёстких правила, оба выстраданных на этой карточке.
 *
 * 1. ФОТО — ТОЛЬКО НАСТОЯЩИЕ, из `operator_tours.photos` (снимки оператора,
 *    восстановлены миграцией 813). Никаких сгенерированных обложек: у ручных
 *    постов обложку рисует модель, и для новостного текста это честно, а для
 *    продажи конкретного тура — нет. Турист увидел бы вымышленную реку и
 *    поехал на настоящую. Нет фотографий — поста нет.
 *
 * 2. ТЕКСТ — ТОЛЬКО ИЗ ПОЛЕЙ БАЗЫ. Ни одного эпитета от себя. Я уже вписывал в
 *    программу «знаменитые пирожки» и «сбор в Паратунской зоне» — владелец
 *    поймал оба, и это стоило миграции 814. В канале цена ошибки выше: пост
 *    уходит подписчикам и не правится.
 *
 * Идемпотентность — по хэшу текста, как у ручных постов: повторный запуск
 * workflow не задваивает пост в канале.
 */

import { oneLine } from '@/lib/security/one-line';
import { channelHeadline, channelKicker, channelFacts, channelLink, channelPost } from '@/lib/notifications/channel-style';
import { createHash } from 'node:crypto';
import { query } from '@/lib/database';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { getPublicBaseUrl } from '@/lib/config';
import { tgPostMediaGroup, maxChannelPost } from '@/lib/notifications/telegram-channel';
import { telegramChannelsDisabled } from '@/lib/notifications/telegram-channels-guard';
import { adaptNewsChannelLinks } from '@/lib/seo/news-channel';
import { fitBodyWithTail, ownAlbumFrames } from '@/lib/notifications/ai-image-label';
import { TELEGRAM_CAPTION_LIMIT } from '@/lib/notifications/telegram-html';
import { activityLabel, difficultyLabel, priceUnitLabel } from '@/lib/tours/labels';
// Правило абсолютизации вынесено в photo-urls (одно на этот модуль и на
// kuzmich_tour-постер) — реэкспорт сохраняет прежний публичный контракт.
export { absolutePhotoUrls, MAX_PHOTOS } from '@/lib/notifications/photo-urls';
import { absolutePhotoUrls, MAX_PHOTOS } from '@/lib/notifications/photo-urls';
import { tourPostSeason } from '@/lib/tours/post-season';
import { tourPath } from '@/lib/tours/tour-url';
import { groupShort } from '@/lib/tours/group-size';

export interface TourPostRow {
  id: string;
  /** Адрес карточки (ЧПУ, миграция 1114); нет — ссылка по числу. */
  slug?: string | null;
  title: string;
  short_description: string | null;
  base_price: string | number | null;
  price_unit: string | null;
  duration_hours: string | number | null;
  multi_day_count: number | null;
  max_participants: number | null;
  /** Группа не ограничена (1342); нет поля — FALSE. */
  group_size_unlimited?: boolean | null;
  difficulty: string | null;
  activity_type: string | null;
  location: string | null;
  photos: string[] | null;
  operator_name: string | null;
}

/**
 * Предел подписи альбома Telegram: 1024 знака видимого текста — Bot API
 * считает текст после разбора разметки, теги и адреса ссылок в счёт не идут.
 */
export const CAPTION_LIMIT = TELEGRAM_CAPTION_LIMIT;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Длительность словами из тех полей, что реально заполнены. */
function durationLine(row: TourPostRow): string | null {
  const days = row.multi_day_count ?? 0;
  if (days > 1) return `${days} дн.`;
  const hours = row.duration_hours == null ? null : Number(row.duration_hours);
  if (hours && hours > 0) return hours >= 8 ? '1 день' : `${hours} ч.`;
  return days === 1 ? '1 день' : null;
}

/** Тело поста и ссылка на тур — порознь: подпись ужимает тело, ссылку не трогает. */
function tourPostBlocks(row: TourPostRow, baseUrl: string, legacyDedup = false): { body: string; link: string } {
  // Стандарт постов канала (lib/notifications/channel-style, 27.09): заголовок
  // сам ведёт на тур, «что и где» — курсивом, факты и цена — плашкой. Прежняя
  // строка КАПСОМ над заголовком ушла в подзаголовок.
  const url = `${baseUrl.replace(/\/$/, '')}${tourPath(row)}`;
  const kind = activityLabel(row.activity_type, true);

  const facts: string[] = [];
  const dur = durationLine(row);
  if (dur) facts.push(dur);
  // Прежний размер группы — только для ключа повторов, в публикацию не идёт.
  if (legacyDedup) {
    const group = groupShort(row);
    if (group) facts.push(group);
  }
  const diff = difficultyLabel(row.difficulty, true);
  if (row.difficulty && diff) facts.push(escapeHtml(diff));

  const price = row.base_price == null ? null : Number(row.base_price);
  const unit = priceUnitLabel(row.price_unit, true);
  const priceLine = price && price > 0
    ? `<b>${price.toLocaleString('ru-RU')} ₽</b>${unit ? ` ${escapeHtml(unit)}` : ''}`
    : null;

  const body = channelPost([
    [channelHeadline(row.title, url), channelKicker([kind, row.location])],
    row.short_description ? escapeHtml(row.short_description) : null,
    channelFacts([
      facts.length > 0 ? facts.join(' · ') : null,
      priceLine,
      row.operator_name ? `Оператор: ${escapeHtml(oneLine(row.operator_name))}` : null,
    ]),
  ]);
  return { body, link: channelLink('Подробности и заявка оператору', url) };
}

/**
 * Текст поста. Строится строго из переданных полей: если поля нет — строки нет.
 * Ни одного слова «от себя» — см. заголовок файла.
 *
 * Подпись меряется видимым текстом, как её мерит Bot API: влезает — уходит
 * целиком, не влезает — ужимается тело, а ссылка на тур остаётся целой.
 * Прежний срез сырой длины (`.slice(0, 1024)`) резал её первой и мог лечь
 * посреди тега.
 */
export function buildTourPostText(row: TourPostRow, baseUrl: string): string {
  const { body, link } = tourPostBlocks(row, baseUrl);
  return fitBodyWithTail(body, link, CAPTION_LIMIT);
}

/**
 * Ключ проверки повторов — сырой текст поста в первых 1024 знаках, как его
 * собирали до 11.12. Подпись теперь проходит починку разметки, а она убирает
 * переводы строк по краям и пустые строки подряд: отпечаток подписи сменился
 * бы и у поста, который не изменился, и журнал за 30 дней не узнал бы тур,
 * опубликованный до правки (вторая проверка 11.12).
 */
export function tourPostDedupText(row: TourPostRow, baseUrl: string): string {
  const { body, link } = tourPostBlocks(row, baseUrl, true);
  return channelPost([body, link]).slice(0, CAPTION_LIMIT);
}

export function tourPostHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

export interface TourPostResult {
  ok: boolean;
  duplicate?: boolean;
  photos?: number;
  error?: string;
}

/**
 * Публикует тур в туристический канал. Нет фотографий — не публикует: пост про
 * поездку без единого снимка продаёт хуже, чем не продаёт вовсе, а рисованная
 * обложка вместо реки — обман.
 */
export async function postTourToChannel(tourId: string): Promise<TourPostResult> {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  if (!channelId) return { ok: false, error: 'TELEGRAM_CHANNEL_ID не настроен' };

  // Пост в канал — витрина: тур только шлюзом (#2642). Копия без is_published
  // публиковала черновик, про который кабинет говорил «туристы не видят».
  const { rows } = await query<TourPostRow & { season_start: string | null; season_end: string | null; duration_type: string | null }>(
    `SELECT ot.id::text,
            ot.slug,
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
            ot.duration_type
       FROM operator_tours ot
       LEFT JOIN partners p ON p.id = ot.operator_id
      WHERE ot.id::text = $1
        AND ${publicTourSql('ot')}
      LIMIT 1`,
    [tourId],
  );

  const row = rows[0];
  if (!row) return { ok: false, error: `Тур ${tourId} не найден или снят с витрины` };

  // Ручной выбор тура сезон не отменяет (25.09): пост — оферта, и тур, который
  // сейчас не купить, не рекламируется ни кроном, ни рукой.
  const season = tourPostSeason({ ...row, duration_hours: row.duration_hours == null ? null : Number(row.duration_hours) });
  if (season.season === 'out_of_season') {
    return { ok: false, error: `Тур вне сезона — не публикую: ${season.reason}` };
  }

  const baseUrl = getPublicBaseUrl();
  // Правило 1: только настоящие снимки. Адрес генератора картинок в снимках
  // тура — картинка модели, не река тура: в пост она не идёт (ревью 10.12).
  // Отбор — по всему списку, обрезка до альбома — после: иначе картинки
  // модели среди первых десяти вытесняли свои снимки за предел.
  const own = ownAlbumFrames(absolutePhotoUrls(row.photos, baseUrl, Number.POSITIVE_INFINITY));
  const photos = own.frames.slice(0, MAX_PHOTOS);
  const dropped = own.dropped;
  if (photos.length === 0) {
    return {
      ok: false,
      error: dropped > 0
        ? 'У тура нет своих фотографий, только картинки модели — публиковать нечего'
        : 'У тура нет фотографий — публиковать нечего',
    };
  }

  const text = buildTourPostText(row, baseUrl);
  const hash = tourPostHash(tourPostDedupText(row, baseUrl));

  try {
    const dup = await query(
      `SELECT 1 FROM ai_actions_log
        WHERE action_type = 'tour_channel_post'
          AND metadata->>'text_hash' = $1
          AND created_at > NOW() - INTERVAL '30 days'
        LIMIT 1`,
      [hash],
    );
    if (dup.rows.length > 0) return { ok: true, duplicate: true, photos: photos.length };
  } catch { /* лог недоступен — публикуем без дедупа, это лучше молчания */ }

  // С 01.01.2027 Telegram-канал закрыт для публикаций, а MAX остаётся: пост
  // тура доходил до MAX только пересылкой репостером из Telegram-канала,
  // поэтому при выключенном канале шлём его в MAX напрямую.
  if (telegramChannelsDisabled()) {
    console.error('[telegram-channels-off] публикации в Telegram-каналы остановлены с 01.01.2027 (решение владельца 14.12): пост тура в Telegram-канал не отправлен, уходит только в MAX');
    const max = await maxChannelPost(adaptNewsChannelLinks(text, 'max'), photos[0]);
    if (!max.ok) return { ok: false, error: `Telegram-канал выключен, MAX: ${max.error ?? 'не ушло'}`, photos: photos.length };
    await query(
      `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
      ['tour_channel_post', JSON.stringify({ text_hash: hash, tour_id: row.id, photos: photos.length, max_only: true })],
    ).catch((err: unknown) => { console.error('[tour-channel-post] запись журнала не удалась:', err instanceof Error ? err.message : err); });
    return { ok: true, photos: photos.length };
  }

  const sent = await tgPostMediaGroup(channelId, photos, text);
  if (!sent.ok) return { ok: false, error: sent.error, photos: photos.length };

  await query(
    `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
    ['tour_channel_post', JSON.stringify({ text_hash: hash, tour_id: row.id, photos: sent.sent })],
  ).catch(() => { /* пост уже ушёл — лог не критичен */ });

  return { ok: true, photos: sent.sent };
}
