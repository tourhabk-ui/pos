/**
 * Кадр галереи места для карточки ленты: `/api/images/place-gallery/…?size=card`.
 *
 * Зачем. У героя места есть уменьшенная копия (`thumb_url`, миграция 1138), у
 * кадров галереи — нет: `?size=card` молча отдавал оригинал (~226 КБ), и
 * фотолента автора из 51 кадра весила бы около 10 МБ. Копию делаем на лету и
 * отдаём с годовым кэшем: адрес несёт `?v=<время записи>`, новый кадр — новый
 * адрес.
 *
 * Сбой уменьшения («не смог») не прячется под «снимка нет» и не роняет кадр:
 * вызывающий отдаёт оригинал с коротким кэшем и строкой в логе (§4.0).
 */
import sharp from 'sharp';

/** Ширина копии: сетка 3 в ряд на 390 px при DPR 3 — ~390 px на ячейку; запас на планшет. */
export const CARD_WIDTH_PX = 480;
/** Оригинал тяжелее — не разбираем (память сервера), отдаём как есть. */
export const CARD_SOURCE_MAX_BYTES = 15 * 1024 * 1024;

export async function toCardWebp(buf: Uint8Array): Promise<Buffer> {
  return sharp(buf, { failOn: 'none', limitInputPixels: 80_000_000 })
    .rotate()
    .resize({ width: CARD_WIDTH_PX, withoutEnlargement: true })
    .webp({ quality: 76 })
    .toBuffer();
}
