/**
 * Подключение WebP-вариантов контентных фото и тяжёлых оригиналов S3.
 *
 * Владелец с телефона: «фото долго грузится». Для статических фото в бакете
 * `photos/` заранее нарезанные варианты перечислены в манифесте
 * (`scripts/optimize-images.mjs`). Для прямых оригиналов туров и видео-обложек
 * в `s3.twcstorage.ru` (`images/tours/<name>.jpg`, `videos/<dir>/<name>.poster.jpg`)
 * сервер нарезает и кэширует WebP 320/640/960/1280 на лету через
 * `/api/images/s3/….(320|640|960|1280).webp` (одобрение владельца 19.12).
 *
 * Так же — снимки из форм загрузки и снимки мест (30.12, слово владельца «фото
 * все должны быть адаптированы»).
 *
 * Незнакомые адреса (чужие хосты) возвращаются как есть —
 * молча отдать оригинал, без 404.
 */

import manifest from './photo-variants.json';
import { isGatedPhotoKey, isUploadPhotoKey, type S3WebpWidth } from './photo-key';

const ENTRIES = manifest as Array<{ src: string; widths: number[]; tall?: true }>;
const VARIANTS = new Map<string, number[]>(ENTRIES.map((e) => [e.src, e.widths]));
const TALL = new Set<string>(ENTRIES.filter((e) => e.tall).map((e) => e.src));

/** Кадр стоймя (ширина меньше 0,9 высоты). Снимка нет в манифесте — форма неизвестна, false. */
export function isTallPhoto(src: string): boolean {
  return TALL.has(src);
}

const S3_TOUR_SOURCE = /^https:\/\/s3\.twcstorage\.ru\/[a-z0-9-]+\/(images\/tours\/[a-z0-9][a-z0-9_.-]*)\.jpg$/;
const S3_POSTER_SOURCE = /^https:\/\/s3\.twcstorage\.ru\/[a-z0-9-]+\/(videos?\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*\.poster)\.jpg$/;
const S3_ANY_KEY = /^https:\/\/s3\.twcstorage\.ru\/[a-z0-9-]+\/(.+)$/;
/** Снимок под `photos/`, которого нет в манифесте: копию режет сервер. */
const OWN_PHOTO = /^\/api\/images\/s3\/(photos\/.+)$/;
/** Снимок места: адрес по id, ширину называет `w` (карточка `size=card` уже уменьшена). */
const PLACE_PHOTO = /^\/api\/images\/(?:route\/[0-9a-f-]{36}|place-gallery\/[0-9a-f-]{36}\/\d+)(?:\?v=[\w.-]+)?$/;
const S3_WEBP_WIDTHS: readonly S3WebpWidth[] = [320, 640, 960, 1280];

/** Исходник бывает и WebP (снимок в хранилище, 26.12): `x.webp` → `x.640.webp`. */
function variantPath(src: string, width: number): string {
  return src.replace(/\.(jpe?g|png|webp)$/i, `.${width}.webp`);
}

function s3WebpBase(src: string): string | null {
  if (src.includes('..')) return null;
  const match = S3_TOUR_SOURCE.exec(src) ?? S3_POSTER_SOURCE.exec(src);
  if (match) return `/api/images/s3/${match[1]!}`;
  // Снимок из формы загрузки: расширение исходника остаётся в имени копии.
  const key = (S3_ANY_KEY.exec(src) ?? OWN_PHOTO.exec(src))?.[1];
  return key && isUploadPhotoKey(key) && !isGatedPhotoKey(key) ? `/api/images/s3/${key}` : null;
}

function placePhotoAt(src: string, width: number): string {
  return `${src}${src.includes('?') ? '&' : '?'}w=${width}`;
}

/**
 * Путь к варианту нужной ширины. Нет варианта — оригинал.
 * Ширина 1280 при отсутствии (узкий исходник) деградирует до самой широкой
 * из нарезанных; 320 — для плиток 80–100 px (филмстрип тура).
 */
export function photoSrc(src: string | null | undefined, width: 320 | 640 | 1280): string {
  if (!src) return '';
  const widths = VARIANTS.get(src);
  if (widths) {
    const w = widths.includes(width) ? width : Math.max(...widths);
    return variantPath(src, w);
  }
  const s3Base = s3WebpBase(src);
  if (s3Base) return `${s3Base}.${width}.webp`;
  if (PLACE_PHOTO.test(src)) return placePhotoAt(src, width);
  return src;
}

/**
 * Снимок для превью ссылки (og:image): JPEG до 1200 px и 280 КБ. Оригиналы туров
 * весили до 4,6 МБ — такое превью мессенджер не показывает (30.12). Снимок не из
 * хранилища — как есть.
 */
export function ogPhotoSrc(src: string): string {
  // Полный адрес нашего сайта — тот же снимок, что и путь.
  const path = src.replace(/^https:\/\/(?:www\.)?vedarai\.ru(?=\/api\/images\/)/, '');
  const s3Base = s3WebpBase(path);
  if (s3Base) return `${s3Base}.og.jpg`;
  return PLACE_PHOTO.test(path) ? `${path}${path.includes('?') ? '&' : '?'}w=og` : src;
}

/**
 * Значение srcSet для <img>: все нарезанные ширины. Нет вариантов — undefined,
 * чтобы браузер просто использовал src.
 */
export function photoSrcSet(src: string | null | undefined): string | undefined {
  if (!src) return undefined;
  const widths = VARIANTS.get(src);
  if (widths && widths.length > 0) {
    // Готовых копий 960 нет: снимку из хранилища её режет сервер из оригинала (30.12) —
    // без неё телефон с плотным экраном качал обложку тура копией 1280, на треть тяжелее.
    const s3Base = widths.includes(1280) && !widths.includes(960) ? s3WebpBase(src) : null;
    const copies = widths.map((w) => ({ w, url: variantPath(src, w) }));
    if (s3Base) copies.push({ w: 960, url: `${s3Base}.960.webp` });
    return copies.sort((x, y) => x.w - y.w).map(({ w, url }) => `${url} ${w}w`).join(', ');
  }
  const s3Base = s3WebpBase(src);
  if (s3Base) {
    return S3_WEBP_WIDTHS.map((w) => `${s3Base}.${w}.webp ${w}w`).join(', ');
  }
  if (PLACE_PHOTO.test(src)) return S3_WEBP_WIDTHS.map((w) => `${placePhotoAt(src, w)} ${w}w`).join(', ');
  return undefined;
}
