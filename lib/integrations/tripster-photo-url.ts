/**
 * Безопасная нормализация и same-origin прокси-путь для превью-фото Tripster.
 *
 * Зачем same-origin (/api/images/tripster): на мобильной сети или VPN в крае
 * vedarai.ru открывается, а сторонний CDN (resize.tripster.ru / yccdn) может
 * не грузиться — аналогично s3.twcstorage.ru до #2841 (lib/images/serve-stored.ts).
 */

/** Разрешённые хосты превью-фото экскурсий из API Tripster 2.0. */
const TRIPSTER_PHOTO_HOST = /(?:^|\.)tripster\.ru$|(?:^|\.)selcdn\.net$|^experience-ireland\.s3\.amazonaws\.com$/i;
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
 * Same-origin путь проксирования превью Tripster через наш домен.
 * Невалидный или чужой URL возвращает null — картинка не рисуется.
 */
export function tripsterPhotoProxyPath(raw: unknown): string | null {
  const valid = normalizeTripsterPhotoUrl(raw);
  if (!valid) return null;
  return `/api/images/tripster?url=${encodeURIComponent(valid)}`;
}
