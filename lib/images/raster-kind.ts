/**
 * Тип растрового снимка по первым байтам файла.
 *
 * Вынесено из lib/images/upload-photo.ts 02.12: тот модуль тянет sharp, а
 * спросить «это вообще снимок?» нужно и там, где sharp не нужен, — у
 * приёмников снимков с поля без входа (lib/field/evidence-photo). Имя файла и
 * заявленный тип пишет клиент; байты — единственное, чему здесь верят.
 *
 * Сторож: tests/unit/upload-photo-prepare.test.ts.
 */

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Бренды ftyp у HEIF-семейства: снимки iPhone (heic) и родственные. */
const HEIF_BRANDS = /^(heic|heix|hevc|hevx|mif1|msf1|avif|avis)$/;

/** Растровый снимок по байтам: JPEG, PNG, WebP, GIF, HEIF. Остальное — null. */
export function rasterKind(b: Buffer): 'jpeg' | 'png' | 'webp' | 'gif' | 'heif' | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_MAGIC)) return 'png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp' && HEIF_BRANDS.test(b.toString('latin1', 8, 12))) return 'heif';
  return null;
}
