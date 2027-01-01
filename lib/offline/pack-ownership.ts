/**
 * Чьи файлы карты можно стереть, не отняв карту у соседа (01.01.2027).
 *
 * Регион, соседний регион и сохранённая карта маршрута лежат в одном кэше и
 * делят клетки: обзор края нужен всем, клетка 53°/158° — и Авачинской группе,
 * и Налычеву. Держим КЛЕТКАМИ, а не файлами: запись о карте маршрута хранит не
 * весь список адресов, а пробу (`sampleUrls`, до 24), и сверка по точным
 * адресам сочла бы непопавший в пробу файл ничьим. Хотя бы один файл каждой
 * клетки кладёт в пробу `packSample`.
 *
 * Ошибка в сторону «оставить» дешевле: лишнее место против дыры в карте в поле.
 */
import type { RegionId } from '@/lib/geo/regions';
import { listFieldPackRecords, listRegions } from '@/lib/offline/db';
import { evenSample } from '@/lib/offline/coverage';
import { PACK_CACHE_NAME } from '@/lib/offline/pack-files';
import { parseSavedMap, SAVED_MAP_PREFIX, type SavedMapRecord } from '@/lib/offline/saved-map';

/** Пакет по адресу файла: `cell-53n158e`, `krai-overview`, `glyphs`; null — не наш файл. */
export function packOfUrl(url: string): string | null {
  const m = /\/map-packs\/([^/?.]+)/.exec(url);
  return m ? m[1] : null;
}

/** Проба для записи о карте: ровная выборка и по файлу на каждую клетку — по ней видно, чьи клетки держит запись. */
export function packSample(urls: readonly string[], size: number): string[] {
  const first = new Map<string, string>();
  for (const u of urls) { const p = packOfUrl(u); if (p && !first.has(p)) first.set(p, u); }
  return [...new Set([...evenSample([...urls], size), ...first.values()])];
}

/** Адреса уходящего, чьи пакеты не держит никто из остающихся. */
export function releasablePackUrls(leaving: readonly string[], remaining: ReadonlyArray<readonly string[]>): string[] {
  const held = new Set<string>();
  for (const urls of remaining) for (const u of urls) { const p = packOfUrl(u); if (p) held.add(p); }
  return [...new Set(leaving)].filter((u) => { const p = packOfUrl(u); return p !== null && !held.has(p); });
}

/** Сохранённые карты маршрутов. Хранилище закрыто — бросает: «не прочитали» не значит «никто не держит». */
export function savedRouteMaps(storage: Storage = localStorage): Array<{ routeId: string; rec: SavedMapRecord }> {
  const out: Array<{ routeId: string; rec: SavedMapRecord }> = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith(SAVED_MAP_PREFIX)) continue;
    const rec = parseSavedMap(storage.getItem(key));
    if (rec) out.push({ routeId: key.slice(SAVED_MAP_PREFIX.length), rec });
  }
  return out;
}

/** Кто ещё держит файлы карты: регионы, полевые пакеты, карты маршрутов — кроме уходящего. */
export async function otherPackHolders(leaving: { regionId?: RegionId; routeId?: string }): Promise<string[][]> {
  const [regions, packs] = await Promise.all([listRegions(), listFieldPackRecords()]);
  return [
    ...regions.filter((m) => m.id !== leaving.regionId).map((m) => m.fileUrls ?? []),
    ...packs.map((p) => (p.manifest as { tiles?: { sampleUrls?: string[] } | null } | null)?.tiles?.sampleUrls ?? []),
    ...savedRouteMaps().filter((m) => m.routeId !== leaving.routeId).map((m) => m.rec.sampleUrls),
  ];
}

/** Стереть файлы из кэша карты. Ответ — сколько стёрто на деле. */
export async function deletePackUrls(urls: readonly string[], cachesApi: CacheStorage = caches): Promise<number> {
  if (urls.length === 0) return 0;
  const cache = await cachesApi.open(PACK_CACHE_NAME);
  let n = 0;
  for (const u of urls) if (await cache.delete(u)) n++;
  return n;
}
