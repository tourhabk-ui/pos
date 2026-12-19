/**
 * Проверка и сборка ключа снимка под `photos/` — одна на маршрут и на
 * строителей адресов. Без импорта Next и хранилища: тянется куда угодно.
 *
 * Почему .jpg, .jpeg, .png и .webp (08.11): снимки партнёров уезжают в
 * хранилище вместе с уменьшенными копиями (`.320/.640/.1280.webp`, их режет
 * scripts/optimize-images.mjs) и логотипами PNG. Пока ключ знал один `.jpg`,
 * копиям и логотипам в хранилище не было адреса, и сессии клали снимки
 * партнёров в папку сайта — отсюда 83 МБ снимков в образе.
 */
const PHOTO_KEY = /^photos\/[a-z0-9][a-z0-9/_.-]*\.(jpe?g|png|webp)$/;

/** Тип по расширению ключа — на случай, когда хранилище своего не назвало. */
const TYPE_BY_EXT: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function photoKeyOf(parts: readonly string[]): string | null {
  const key = parts.join('/');
  if (key.includes('..') || !PHOTO_KEY.test(key)) return null;
  return key;
}

/** Тип снимка по ключу, прошедшему photoKeyOf. */
export function photoTypeOf(key: string): string {
  return TYPE_BY_EXT[key.slice(key.lastIndexOf('.') + 1)] ?? 'image/jpeg';
}

/** Адрес страницы для снимка под `photos/` — без бакета, его знает сервер. */
export function photoPath(key: string): string {
  return `/api/images/s3/${key}`;
}

export type S3WebpWidth = 320 | 640 | 1280;

export interface S3WebpVariant {
  readonly sourceKey: string;
  readonly width: S3WebpWidth;
  readonly cacheKey: string;
}

/**
 * Разрешённые пути для нарезки WebP на лету из оригиналов S3 (19.12):
 *  - снимки туров `images/tours/<name>.jpg` (в т.ч. с фокусом `.fyNN.jpg`);
 *  - обложки видео `videos/<dir>/<name>.poster.jpg` и `video/<dir>/<name>.poster.jpg`.
 * Всё остальное (видео .mp4, пакеты карты, чужие префиксы, `..`, заглавные) — null.
 */
const S3_TOUR_WEBP = /^(images\/tours\/[a-z0-9][a-z0-9_.-]*)\.(320|640|1280)\.webp$/;
const S3_POSTER_WEBP = /^(videos?\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*\.poster)\.(320|640|1280)\.webp$/;

export function s3WebpVariantOf(parts: readonly string[]): S3WebpVariant | null {
  const key = parts.join('/');
  if (key.includes('..')) return null;
  const match = S3_TOUR_WEBP.exec(key) ?? S3_POSTER_WEBP.exec(key);
  if (!match) return null;
  return {
    sourceKey: `${match[1]!}.jpg`,
    width: Number(match[2]) as S3WebpWidth,
    cacheKey: key,
  };
}
