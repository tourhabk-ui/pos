/**
 * Безопасная нормализация и same-origin прокси-путь для превью-фото Tripster.
 *
 * Зачем same-origin (/api/images/tripster): на мобильной сети или VPN в крае
 * vedarai.ru открывается, а сторонний CDN (resize.tripster.ru / yccdn) может
 * не грузиться — аналогично s3.twcstorage.ru до #2841 (lib/images/serve-stored.ts).
 */

/** Разрешённые хосты превью-фото экскурсий из API Tripster 2.0. */
const TRIPSTER_PHOTO_HOST = /(?:^|\.)tripster\.ru$|(?:^|\.)selcdn\.net$|^experience-ireland\.s3\.amazonaws\.com$/i;

/**
 * Узкий белый список хостов для серверного прокси /api/images/tripster:
 * только конкретные CDN-хосты фото Tripster, без произвольных поддоменов
 * *.selcdn.net и без веб-доменов вроде experience.tripster.ru.
 */
const TRIPSTER_PROXY_HOST = new Set([
  'resize.tripster.ru',
  'cdn.tripster.ru',
  '554a875a-71dc-4f5f-b6bf-ae8967f137d5.selcdn.net',
  'experience-ireland.s3.amazonaws.com',
]);

const IMAGE_PATH_EXT = /\.(?:jpe?g|png|webp)$/i;
const MAX_TRIPSTER_PHOTO_URL_LEN = 2048;

/**
 * Безопасный HTTPS URL фото экскурсии Tripster.
 * Принимает только https: без логина/пароля и нестандартного порта и только известные CDN-хосты Tripster.
 */
export function normalizeTripsterPhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TRIPSTER_PHOTO_URL_LEN || !URL.canParse(trimmed)) return null;
  const u = new URL(trimmed);
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!TRIPSTER_PHOTO_HOST.test(u.hostname)) return null;
  return u.toString();
}

/**
 * Строгий разбор URL для серверного прокси /api/images/tripster:
 * только узкий список CDN-хостов фото Tripster и путь с расширением картинки.
 */
export function parseTripsterProxyTarget(raw: unknown): string | null {
  const valid = normalizeTripsterPhotoUrl(raw);
  if (!valid) return null;
  const u = new URL(valid);
  if (!TRIPSTER_PROXY_HOST.has(u.hostname.toLowerCase())) return null;
  if (!IMAGE_PATH_EXT.test(u.pathname)) return null;
  return u.toString();
}

/**
 * Same-origin путь проксирования превью Tripster через наш домен.
 * Невалидный или чужой URL возвращает null — картинка не рисуется.
 */
export function tripsterPhotoProxyPath(raw: unknown): string | null {
  const target = parseTripsterProxyTarget(raw);
  if (!target) return null;
  return `/api/images/tripster?url=${encodeURIComponent(target)}`;
}
