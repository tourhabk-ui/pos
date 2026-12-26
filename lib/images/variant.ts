/**
 * Подключение WebP-вариантов контентных фото и тяжёлых оригиналов S3.
 *
 * Владелец с телефона: «фото долго грузится». Для статических фото в бакете
 * `photos/` заранее нарезанные варианты перечислены в манифесте
 * (`scripts/optimize-images.mjs`). Для прямых оригиналов туров и видео-обложек
 * в `s3.twcstorage.ru` (`images/tours/<name>.jpg`, `videos/<dir>/<name>.poster.jpg`)
 * сервер нарезает и кэширует WebP 320/640/1280 на лету через
 * `/api/images/s3/….(320|640|1280).webp` (одобрение владельца 19.12).
 *
 * Незнакомые адреса (прочие загрузки, чужие хосты) возвращаются как есть —
 * молча отдать оригинал, без 404.
 */

import manifest from './photo-variants.json';

const VARIANTS = new Map<string, number[]>(
  (manifest as Array<{ src: string; widths: number[] }>).map((e) => [e.src, e.widths]),
);

const S3_TOUR_SOURCE = /^https:\/\/s3\.twcstorage\.ru\/[a-z0-9-]+\/(images\/tours\/[a-z0-9][a-z0-9_.-]*)\.jpg$/;
const S3_POSTER_SOURCE = /^https:\/\/s3\.twcstorage\.ru\/[a-z0-9-]+\/(videos?\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_.-]*\.poster)\.jpg$/;
const S3_WEBP_WIDTHS: readonly (320 | 640 | 1280)[] = [320, 640, 1280];

/** Исходник бывает и WebP (снимок в хранилище, 26.12): `x.webp` → `x.640.webp`. */
function variantPath(src: string, width: number): string {
  return src.replace(/\.(jpe?g|png|webp)$/i, `.${width}.webp`);
}

function s3WebpBase(src: string): string | null {
  if (src.includes('..')) return null;
  const match = S3_TOUR_SOURCE.exec(src) ?? S3_POSTER_SOURCE.exec(src);
  return match ? `/api/images/s3/${match[1]!}` : null;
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
  return src;
}

/**
 * Значение srcSet для <img>: все нарезанные ширины. Нет вариантов — undefined,
 * чтобы браузер просто использовал src.
 */
export function photoSrcSet(src: string | null | undefined): string | undefined {
  if (!src) return undefined;
  const widths = VARIANTS.get(src);
  if (widths && widths.length > 0) {
    return widths.map((w) => `${variantPath(src, w)} ${w}w`).join(', ');
  }
  const s3Base = s3WebpBase(src);
  if (s3Base) {
    return S3_WEBP_WIDTHS.map((w) => `${s3Base}.${w}.webp ${w}w`).join(', ');
  }
  return undefined;
}
