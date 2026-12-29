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

/** Копия снимка: WebP по ширине экрана или `og` — JPEG для превью ссылки. */
export type S3PhotoCut = S3WebpWidth | 'og';

export interface S3WebpVariant {
  readonly sourceKey: string;
  readonly width: S3PhotoCut;
  readonly cacheKey: string;
}

/**
 * Разрешённые пути для нарезки WebP на лету из оригиналов S3 (19.12):
 *  - снимки туров `images/tours/<name>.jpg` (в т.ч. с фокусом `.fyNN.jpg`);
 *  - обложки видео `videos/<dir>/<name>.poster.jpg` и `video/<dir>/<name>.poster.jpg`.
 *  - снимки из форм загрузки — `UPLOAD_KEY` ниже.
 * Всё остальное (видео .mp4, пакеты карты, чужие префиксы, `..`, заглавные) — null.
 */
const S3_TOUR_WEBP = /^(images\/tours\/[a-z0-9][a-z0-9_.-]*)\.(?:(320|640|1280)\.webp|og\.jpg)$/;
const S3_POSTER_WEBP = /^(videos?\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*\.poster)\.(320|640|1280)\.webp$/;

/**
 * Снимки из форм загрузки (30.12, слово владельца «фото все должны быть
 * адаптированы»): туры кабинета, обложки и логотипы партнёров, жильё и
 * снаряжение, снимки мест, отзывов и администратора. Имя копии хранит
 * расширение исходника: `uploads/x.png` → `uploads/x.png.640.webp`. Так же —
 * снимок под `photos/`, которому копий заранее не нарезали (`photos/a/x.jpg`).
 * Готовая копия (`x.640.webp`) исходником не считается: копию с копии не режут.
 */
const UPLOAD_KEY =
  /^(?:photos(?:\/[a-z0-9_-]+)*|images\/(?:hero|activities|bento|gallery)|uploads|reviews|(?:tours|partners|places|user-photos)\/[A-Za-z0-9-]+)\/[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:jpe?g|png|webp)$/;
const UPLOAD_WEBP = /^(.+)\.(?:(320|640|1280)\.webp|og\.jpg)$/;

/** Копия из строки адреса (`?w=640`, `?w=og`); иное — null. */
export function photoCutOf(value: string | null): S3PhotoCut | null {
  if (value === 'og') return 'og';
  return value === '320' || value === '640' || value === '1280' ? (Number(value) as S3WebpWidth) : null;
}

export function isUploadPhotoKey(key: string): boolean {
  return !key.includes('..') && UPLOAD_KEY.test(key) && !UPLOAD_WEBP.test(key);
}

/**
 * Снимки людей (отзыв, снимок места) человек вправе убрать: готовая копия
 * живёт сутки, а не до следующей выкладки.
 */
export function isPersonalPhotoKey(key: string): boolean {
  return key.startsWith('reviews/') || key.startsWith('user-photos/');
}

/**
 * Снимок места отдаёт только дверь места: она спрашивает базу, показан ли кадр
 * и есть ли согласие партнёра (ревью #4846). По ключу хранилища его копия не
 * отдаётся, и адрес с таким ключом не строится.
 */
export function isGatedPhotoKey(key: string): boolean {
  return key.startsWith('places/');
}

function cutOf(width: string | undefined): S3PhotoCut {
  return width === undefined ? 'og' : (Number(width) as S3WebpWidth);
}

/** Готовая копия в хранилище (`photos/a/x.1280.webp`): её ширина; иное — null. */
export function premadeWidthOf(key: string): S3WebpWidth | null {
  const match = /^photos\/.+\.(320|640|1280)\.webp$/.exec(key);
  return match ? (Number(match[1]) as S3WebpWidth) : null;
}

export function s3WebpVariantOf(parts: readonly string[]): S3WebpVariant | null {
  const key = parts.join('/');
  if (key.includes('..')) return null;
  const match = S3_TOUR_WEBP.exec(key) ?? S3_POSTER_WEBP.exec(key);
  if (!match) {
    const upload = UPLOAD_WEBP.exec(key);
    if (!upload || !isUploadPhotoKey(upload[1]!)) return null;
    return { sourceKey: upload[1]!, width: cutOf(upload[2]), cacheKey: key };
  }
  return {
    // Дверь места зовёт с полным ключом (`x.jpg.640.webp`): второе `.jpg` уводило к
    // несуществующему объекту, и вместо копии уходил оригинал (30.12).
    sourceKey: /\.(?:jpe?g|png|webp)$/.test(match[1]!) ? match[1]! : `${match[1]!}.jpg`,
    width: cutOf(match[2]),
    cacheKey: key,
  };
}
