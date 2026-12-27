/**
 * Недобор кликов: показы × ожидаемый CTR − клики, где ожидаемый CTR — CTR
 * самого сайта на той же полосе позиций.
 *
 * Одно правило на двоих: выгрузку Search Console считает
 * `scripts/seo/gsc-weigh.mjs`, задачи рабочего места Сыщика —
 * `lib/seo-geo/measure.ts`. Поэтому файл — `.mjs`: скрипт исполняет node без
 * сборки, сайт берёт его через бандлер.
 *
 * @typedef {{ key: string, clicks: number | null, impressions: number | null, position: number | null }} WeighRow
 */

/** Полосы позиций: нижняя граница включительно, верхняя — нет. */
export const POSITION_BUCKETS = [[1, 3], [3, 5], [5, 8], [8, 11], [11, 16], [16, 21], [21, 31], [31, Infinity]];
/** Меньше показов в полосе — ожидаемый CTR не считается. */
export const MIN_BUCKET_IMPRESSIONS = 100;
/** Меньше показов у страницы — её недобор не ранжируется: шум. */
export const MIN_PAGE_IMPRESSIONS = 30;

/** @param {number | null} position @returns {string | null} */
export function positionBucket(position) {
  if (position === null || !(position >= 1)) return null;
  const b = POSITION_BUCKETS.find(([lo, hi]) => position >= lo && position < hi);
  if (!b) return null;
  return b[1] === Infinity ? `${b[0]}+` : `${b[0]}-${b[1] - 1}`;
}

/**
 * CTR сайта по полосе позиций. Полоса с малым числом показов CTR не даёт.
 * @param {readonly WeighRow[]} pages
 * @returns {Map<string, { clicks: number, impressions: number, pages: number, ctr: number | null }>}
 */
export function siteCtrByBucket(pages) {
  const acc = new Map();
  for (const p of pages) {
    const b = positionBucket(p.position);
    if (!b || p.impressions === null || p.clicks === null) continue;
    const a = acc.get(b) ?? { clicks: 0, impressions: 0, pages: 0, ctr: null };
    a.clicks += p.clicks; a.impressions += p.impressions; a.pages += 1;
    acc.set(b, a);
  }
  for (const a of acc.values()) {
    a.ctr = a.impressions >= MIN_BUCKET_IMPRESSIONS ? a.clicks / a.impressions : null;
  }
  return acc;
}

/**
 * Недобор кликов по каждой странице с достаточным числом показов, крупный — первым.
 * @param {readonly WeighRow[]} pages
 * @returns {Array<{ url: string, clicks: number, impressions: number, position: number | null, expectedCtr: number | null, missedClicks: number | null }>}
 */
export function weighPages(pages, baseline = siteCtrByBucket(pages)) {
  return pages
    .filter((p) => p.impressions !== null && p.impressions >= MIN_PAGE_IMPRESSIONS && p.clicks !== null)
    .map((p) => {
      const ctr = baseline.get(positionBucket(p.position))?.ctr ?? null;
      return {
        url: p.key, clicks: p.clicks, impressions: p.impressions, position: p.position,
        expectedCtr: ctr,
        missedClicks: ctr === null ? null : Math.max(0, p.impressions * ctr - p.clicks),
      };
    })
    .sort((a, b) => (b.missedClicks ?? -1) - (a.missedClicks ?? -1) || b.impressions - a.impressions);
}
