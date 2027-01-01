/**
 * Кандидаты фото с Wikimedia Commons для мест без снимка — только чтение (31.12).
 *
 * Прод-сбор (`/api/cron/place-photos-commons`) смотрит по десять мест и только
 * рядом с точкой. Здесь — все живые места без обложки: рядом с точкой и по
 * имени. Скрипт ничего не скачивает и не пишет: печатает список, снимок
 * выбирает человек или агент глазами, на карточку он ложится миграцией.
 *
 * Раннер GitHub: места берутся из публичного каталога, БД не нужна. Место, о
 * котором Commons не ответил, названо отдельно и «снимков нет» не читается (§4.0).
 */
import { commonsNameQueries, searchCommonsByName, searchCommonsPhotos, type WikiCandidate } from '../lib/services/ingest/wikimedia-photos';

export interface BarePlace { slug: string; title: string; type: string; lat: number; lng: number }

const SITE = 'https://vedarai.ru';
const PAUSE_MS = 700;
/** Крупный объект снимают издалека: точка съёмки вулкана — не его вершина. */
const WIDE = new Set(['volcano', 'mountain', 'lake', 'valley', 'bay', 'river', 'zakaznik', 'beach']);

export function radiusFor(type: string): number {
  return WIDE.has(type) ? 10_000 : 3_000;
}

/** Строки каталога → места без обложки; строка без адреса или координат отброшена. */
export function barePlacesOf(rows: readonly unknown[]): BarePlace[] {
  const out: BarePlace[] = [];
  for (const r of rows) {
    if (typeof r !== 'object' || r === null) continue;
    const x = r as Record<string, unknown>;
    if (x.imageUrl || typeof x.urlSlug !== 'string' || typeof x.title !== 'string') continue;
    if (typeof x.lat !== 'number' || typeof x.lng !== 'number') continue;
    out.push({ slug: x.urlSlug, title: x.title, type: String(x.locationType ?? ''), lat: x.lat, lng: x.lng });
  }
  return out;
}

/** Одна строка лога на снимок; без имени автора снимок ставить нельзя — он отброшен. */
export function linesFor(place: BarePlace, near: readonly WikiCandidate[], named: readonly WikiCandidate[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of [...near, ...named]) {
    if (!c.author || seen.has(c.title)) continue;
    seen.add(c.title);
    lines.push(`CAND ${JSON.stringify([place.slug, c.title, c.distanceM, c.width, c.height, c.author.slice(0, 120), c.license, c.licenseUrl, c.thumbUrl])}`);
  }
  return lines;
}

/** Все поиски по месту: рядом и по имени в двух написаниях; отказ одного не выбрасывает найденное другими. */
export async function findFor(p: BarePlace, pauseMs = PAUSE_MS): Promise<{ lines: string[]; errors: string[] }> {
  const errors: string[] = [];
  const attempt = async (kind: string, run: () => Promise<WikiCandidate[]>): Promise<WikiCandidate[]> => {
    try {
      return await run();
    } catch (err) {
      errors.push(`${kind}: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  };
  const near = await attempt('рядом', () => searchCommonsPhotos(p.lat, p.lng, { radiusM: radiusFor(p.type), limit: 10, thumbWidth: 640 }));
  const named: WikiCandidate[] = [];
  for (const query of commonsNameQueries(p.title)) {
    await sleep(pauseMs);
    named.push(...await attempt(`по имени «${query}»`, () => searchCommonsByName(query, { limit: 8, thumbWidth: 640 })));
  }
  return { lines: linesFor(p, near, named), errors };
}

/** Каталог пуст или без полного ответа половина мест и больше — отказ, а не «фото нет». */
export function runFailed(total: number, incomplete: number): boolean {
  return total === 0 || incomplete * 2 >= total;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function catalog(): Promise<unknown[]> {
  const rows: unknown[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(`${SITE}/api/routes?kind=place&limit=100&page=${page}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`каталог: HTTP ${res.status}`);
    const body = (await res.json()) as { data?: unknown };
    if (!Array.isArray(body.data)) throw new Error('каталог: ответ без списка');
    rows.push(...body.data);
    if (body.data.length < 100) break;
  }
  return rows;
}

async function main(): Promise<void> {
  const places = barePlacesOf(await catalog());
  const out = (s: string) => process.stdout.write(`${s}\n`);
  out(`мест без обложки: ${places.length}`);
  let withPhoto = 0;
  const failed: string[] = [];
  for (const p of places) {
    const { lines, errors } = await findFor(p);
    if (lines.length > 0) withPhoto++;
    lines.forEach(out);
    if (errors.length > 0) {
      failed.push(p.slug);
      out(`FAIL ${p.slug}: ${errors.join('; ')}`);
    }
    await sleep(PAUSE_MS);
  }
  out(`итог: полностью спрошено ${places.length - failed.length} из ${places.length}, есть кандидаты у ${withPhoto}, с отказом поиска ${failed.length}`);
  if (runFailed(places.length, failed.length)) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('commons-candidates.ts')) {
  main().catch((err: unknown) => {
    console.error('[commons-candidates]', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
