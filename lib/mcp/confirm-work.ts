/**
 * lib/mcp/confirm-work.ts — короткая счётная задача страницы /confirm (#5111).
 *
 * Браузер, пока человек читает черновик, подбирает число, с которым sha256 от
 * отпечатка черновика начинается с нулевых бит; сервер проверяет одним хэшем.
 * Бесплатно, без ключей и чужих сервисов, человеку нажимать нечего.
 *
 * Это барьер для рассылки «в лоб», а не доказательство человека: агент с
 * браузером посчитает то же самое. Доказал бы только код на телефон.
 */

/** Сколько первых бит — нули: в среднем 2^14 хэшей, около секунды на телефоне. */
export const CONFIRM_WORK_BITS = 14;

const BATCH = 256;
/** Предел перебора: удача хуже 1 к 10^13 — значит, сломан подсчёт, а не не повезло. */
const LIMIT = (1 << CONFIRM_WORK_BITS) * 30;

async function solves(draftHash: string, nonce: number): Promise<boolean> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${draftHash}:${nonce}`)));
  return (((sum[0] << 16) | (sum[1] << 8) | sum[2]) >>> (24 - CONFIRM_WORK_BITS)) === 0;
}

/** Ответ на задачу; `null` — браузер не умеет считать или подсчёт не сошёлся. */
export async function solveConfirmWork(draftHash: string): Promise<number | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  for (let from = 0; from < LIMIT; from += BATCH) {
    const hits = await Promise.all(Array.from({ length: BATCH }, (_, i) => solves(draftHash, from + i)));
    const at = hits.indexOf(true);
    if (at >= 0) return from + at;
  }
  return null;
}

export async function confirmWorkDone(draftHash: string, nonce: number): Promise<boolean> {
  return Number.isSafeInteger(nonce) && nonce >= 0 && solves(draftHash, nonce);
}
