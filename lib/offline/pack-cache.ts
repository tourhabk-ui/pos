/**
 * Есть ли файл карты в телефоне — под каким бы адресом его ни сохранили (01.01.2027).
 *
 * До 20.12 файлы клались по адресу хранилища (s3.twcstorage.ru/…/map-packs/…),
 * с 20.12 «На маршруте» берёт их через свой домен (/map-packs/…), а карточка
 * маршрута до 01.01 ходила в хранилище напрямую. Service worker отдаёт файл по
 * имени, не глядя на хост (matchPack в public/sw.js), а страница сверяла адрес
 * буква в букву: лежащую карту звала отставшей и качала второй раз. Правило
 * здесь то же, что у воркера: имя файла и версия в запросе.
 */
import { PACK_CACHE_NAME, type PackFile } from '@/lib/offline/pack-files';

/** Имя файла с версией: `/map-packs/<файл>?e=…`; null — не файл карты. */
export function packTail(url: string): string | null {
  const u = new URL(url, 'https://vedarai.ru');
  const at = u.pathname.indexOf('/map-packs/');
  return at < 0 ? null : u.pathname.slice(at) + u.search;
}

/** Лежит ли каждый из адресов; null — спросить не вышло, и это не «нет» (§4.0). */
export async function savedInPhone(urls: readonly string[], cachesApi: CacheStorage): Promise<Array<boolean | null>> {
  // Request объектом, не строкой: `x.match(строка)` неотличимо от
  // String.prototype.match, и анализатор читает URL как регулярное выражение
  // (CodeQL js/incomplete-hostname-regexp).
  const exact = await Promise.all(urls.map(async (u) => {
    try {
      return (await cachesApi.match(new Request(u))) !== undefined;
    } catch {
      return null;
    }
  }));
  if (!exact.some((h, i) => h === false && packTail(urls[i]) !== null)) return exact;
  try {
    const cache = await cachesApi.open(PACK_CACHE_NAME);
    const tails = new Set((await cache.keys()).map((k) => packTail(k.url)));
    return exact.map((h, i) => {
      const tail = h === false ? packTail(urls[i]) : null;
      return tail !== null && tails.has(tail) ? true : h;
    });
  } catch (err) {
    // Под точным адресом файла нет, а про прежний спросить не вышло — «не знаю».
    console.error('[offline] список файлов карты не прочитан:', err instanceof Error ? err.name : 'unknown');
    return exact.map((h, i) => (h === false && packTail(urls[i]) !== null ? null : h));
  }
}

export async function missingFromCache<T extends PackFile>(
  files: readonly T[],
  cachesApi: CacheStorage | undefined = typeof caches !== 'undefined' ? caches : undefined,
): Promise<{ missing: T[]; checked: number; unchecked: number } | null> {
  if (!cachesApi) return null;
  const hits = await savedInPhone(files.map((f) => f.url), cachesApi);
  return {
    missing: files.filter((_, i) => hits[i] === false),
    checked: hits.filter((h) => h !== null).length,
    unchecked: hits.filter((h) => h === null).length,
  };
}

/** Что качать: только то, чего в телефоне нет. Кэш не ответил — всё: «не знаю» не равно «лежит». */
export async function filesToFetch<T extends PackFile>(files: readonly T[]): Promise<T[]> {
  const probe = await missingFromCache(files);
  return !probe || probe.unchecked > 0 ? [...files] : probe.missing;
}

/** Стереть файлы из кэша карты, под каким бы адресом они ни лежали. Ответ — сколько стёрто на деле. */
export async function deletePackUrls(urls: readonly string[], cachesApi: CacheStorage = caches): Promise<number> {
  const tails = new Set(urls.map(packTail).filter((t) => t !== null));
  if (tails.size === 0) return 0;
  const cache = await cachesApi.open(PACK_CACHE_NAME);
  let n = 0;
  for (const k of await cache.keys()) {
    const tail = packTail(k.url);
    if (tail !== null && tails.has(tail) && await cache.delete(k)) n++;
  }
  return n;
}
