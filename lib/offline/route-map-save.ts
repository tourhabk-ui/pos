/**
 * Карта маршрута в телефон — ОДНО правило на все кнопки (25.09).
 *
 * До этого дня кнопок «сохранить карту» было две, и работала одна. Полевой
 * экран с 24.09 качал свои пакеты (клетки под маршрутом, обзор края, глифы
 * подписей) в Cache Storage, откуда их отдаёт service worker, — это
 * проверено делом на раннере: без связи карта нарисовалась целиком. Кнопка
 * «Скачать для похода» на карточке маршрута по-прежнему слала service
 * worker'у список растровых тайлов OSM (`CACHE_TILES`), чья массовая закачка
 * выключена с 28.08, — то есть не сохраняла ни разу. Хуже того: без service
 * worker'а она сразу рисовала «Готово к офлайн», не положив ни байта.
 *
 * Правило, реализованное на двух экранах дважды, — это два правила, и они
 * уже разошлись. Поэтому здесь обе половины целиком — план (что качать и
 * сколько это весит) и сохранение (закачка с проверками и запись о ней), —
 * а экраны только показывают результат.
 *
 * У каждого исхода — слова: план не посчитан, сохранять нечем, места не
 * хватит, легло не всё. Молчание перед выходом в поле читается как
 * «сохранилось» (§4.0).
 */
import { planPackFiles, type PackFile } from '@/lib/offline/pack-files';
import { filesToFetch, missingFromCache } from '@/lib/offline/pack-cache';
import { measurePackFiles, downloadPackFiles, totalMb, type PackDownloadResult } from '@/lib/offline/pack-download';
import { savedMapKey, requestPersistentStorage, SAVED_PROBE_SIZE, type SavedMapRecord } from '@/lib/offline/saved-map';
import { packSample } from '@/lib/offline/pack-ownership';
import type { RegionPack, ViewBounds } from '@/lib/map/field-base-map';
import { routeFactsFromBundle, saveRouteFacts, type RouteFacts } from '@/lib/offline/route-facts';

/** Что будет лежать в телефоне и сколько это весит — до нажатия. */
export interface RouteMapPlan {
  tiles: number;
  mb: number;
  zooms: number[];
  dropped: number[];
  coverage: 'corridor' | 'bbox' | 'packs';
  bufferKm: number | null;
  urls: string[];
  /** Файлы своих пакетов (24.09) — то, что кнопка кладёт в телефон. */
  files: Array<PackFile & { bytes: number | null }>;
  /** Сколько файлов хранилище не назвало по весу: МБ на кнопке — нижняя граница. */
  unknownSize: number;
  /**
   * Факты маршрута из того же ответа сервера — ложатся в телефон вместе с
   * картой, чтобы Кузьмич без сети отвечал по ним (lib/offline/route-facts).
   * Нет — сервер маршрута не назвал.
   */
  facts?: RouteFacts | null;
}

/** Ответ /offline-bundle целиком: линию и точки экраны кладут себе сами. */
export type OfflineBundle = Record<string, unknown>;

export type RouteMapPlanResult =
  | { ok: true; plan: RouteMapPlan; bundle: OfflineBundle }
  | { ok: false; error: string };

export interface RouteMapProgress { done: number; total: number; unit: 'МБ' | 'файлов' }

export type RouteMapSaveResult =
  | {
      ok: true;
      rec: SavedMapRecord;
      persisted: boolean;
      failed: PackDownloadResult['failed'];
      /** Легло не всё — сказать человеку, но запись о сохранённом сделать. */
      warning: string | null;
    }
  | { ok: false; error: string };

/**
 * План карты маршрута: рамка с сервера → клетки из реестра пакетов → вес.
 *
 * Сервер отдаёт рамку маршрута; клетки по ней выбираются здесь, из того же
 * реестра пакетов, которым карта рисует поле.
 */
/** Рамка маршрута из ответа /offline-bundle; null — рамки в ответе нет. */
export function boundsOfBundle(data: OfflineBundle): ViewBounds | null {
  const b = (data.route_bounds ?? data.bbox) as Record<string, unknown> | undefined;
  return b && [b.south, b.west, b.north, b.east].every(x => typeof x === 'number' && Number.isFinite(x))
    ? { south: b.south as number, west: b.west as number, north: b.north as number, east: b.east as number }
    : null;
}

/** У маршрута нет ни линии, ни точек с координатами: рисовать карту не вокруг чего. */
const NOTHING_TO_MAP = 'Для этого маршрута карту выбрать не из чего: нет линии или координат';

export type RouteMapFilesResult =
  | { ok: true; files: PackFile[]; bundle: OfflineBundle }
  | { ok: false; error: string };

/**
 * Файлы карты маршрута по СЕГОДНЯШНЕМУ реестру пакетов — без замера веса.
 *
 * Общая половина плана: рамка с сервера → клетки из реестра → файлы. Её же
 * читает проверка свежести сохранённой карты (lib/offline/map-freshness):
 * ей нужны адреса, которые карта запросит сейчас, а не их вес.
 */
export async function planRouteMapFiles(
  routeId: string,
  regionPacks: readonly RegionPack[],
  fetchFn: typeof fetch = fetch,
): Promise<RouteMapFilesResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    // Связи нет — план посчитать нечем, и это НЕ «сохранять нечего».
    return { ok: false, error: 'Нет связи — размер пакета не посчитать. Подключитесь, пока не ушли в поле' };
  }
  try {
    const res = await fetchFn(`/api/routes/${routeId}/offline-bundle`);
    const data = await res.json() as OfflineBundle;
    if (!res.ok) {
      const why = typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`;
      console.error('[offline-bundle] план не посчитан:', why);
      // 422 — сервер ответил: у маршрута нет ни линии, ни точек. Это не сбой.
      if (res.status === 422) return { ok: false, error: NOTHING_TO_MAP };
      return { ok: false, error: `Сервер не отдал план карты (${why})` };
    }
    const bounds = boundsOfBundle(data);
    const plan = planPackFiles(bounds, regionPacks);
    if (!plan || plan.files.length === 0) {
      // Ноль файлов при живом ответе — не «карта не нужна»: либо у
      // маршрута нет координат, либо пакетов под ним не собрано.
      console.error('[offline-bundle] план пуст:', bounds ? 'под рамкой нет пакетов' : 'рамки нет');
      return {
        ok: false,
        error: bounds
          ? 'Под этим маршрутом нет собранных пакетов карты — сохранить нечего'
          : NOTHING_TO_MAP,
      };
    }
    return { ok: true, files: plan.files, bundle: data };
  } catch (err) {
    // Молчать нельзя: без плана нет и кнопки сохранения.
    const why = err instanceof Error ? err.message : String(err);
    console.error('[offline-bundle] запрос плана не выполнен:', why);
    return { ok: false, error: 'Не смогли спросить сервер о карте — проверьте связь и повторите' };
  }
}

export async function planRouteMap(routeId: string, regionPacks: readonly RegionPack[]): Promise<RouteMapPlanResult> {
  const planned = await planRouteMapFiles(routeId, regionPacks);
  if (!planned.ok) return planned;
  const data = planned.bundle;
  try {
    const measured = await measurePackFiles(planned.files);
    // Диапазона глифов, которого в хранилище нет, нет и в плане: качать
    // нечего, а «не лёг» у него делало бы карту вечно неполной. Хранилище
    // на отсутствующий ключ отвечает 403, а не 404 (offline-pack-check,
    // прогон 1). Прочие отказы остаются — это пропавший файл пакета, и о
    // нём скажут при закачке.
    const sized = measured.filter(f => !(f.kind === 'glyphs' && (f.status === 403 || f.status === 404)));
    const { mb, unknown } = totalMb(sized);
    return {
      ok: true,
      bundle: data,
      plan: {
        tiles: sized.length,
        mb,
        // Обзор края — зумы 4-7, клетки и районы — 8-13 (pack-source).
        zooms: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
        dropped: [],
        coverage: 'packs',
        bufferKm: null,
        urls: sized.map(f => f.url),
        files: sized.map(({ url, kind, pack, bytes }) => ({ url, kind, pack, bytes })),
        unknownSize: unknown,
        facts: routeFactsFromBundle(data),
      },
    };
  } catch (err) {
    // Молчать нельзя: без плана нет и кнопки сохранения.
    const why = err instanceof Error ? err.message : String(err);
    console.error('[offline-bundle] запрос плана не выполнен:', why);
    return { ok: false, error: 'Не смогли спросить сервер о карте — проверьте связь и повторите' };
  }
}

export type PackStorageResult = { ok: true; persisted: boolean } | { ok: false; error: string };

/**
 * Есть ли куда класть карту — до закачки, а не после сотни мегабайт. Одна
 * проверка на карту маршрута и на регион (lib/offline/region-map-save).
 */
export async function preparePackStorage(mb: number): Promise<PackStorageResult> {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) {
    return { ok: false, error: 'Браузер не умеет сохранять карту офлайн (нет service worker)' };
  }
  if (typeof caches === 'undefined') {
    return { ok: false, error: 'Браузер не даёт хранилища для карты (нет Cache Storage)' };
  }
  // Закрепление просим ЖЕСТОМ: без него система вправе вычистить кэш при
  // нехватке места — без предупреждения и, по закону подлости, перед
  // выходом. Отказ браузера не скрываем, он попадёт в запись.
  const persisted = await requestPersistentStorage();
  try {
    const reg = await navigator.serviceWorker.ready;
    // Без активного service worker'а файлы лягут в кэш, но отдать их карте
    // без связи будет некому.
    if (!reg.active) {
      return { ok: false, error: 'Офлайн-хранилище ещё не проснулось — повторите через несколько секунд' };
    }
    const est = await navigator.storage?.estimate?.().catch(() => null);
    if (est && typeof est.quota === 'number' && typeof est.usage === 'number' && mb > 0) {
      const freeMb = Math.floor((est.quota - est.usage) / 1e6);
      if (freeMb < mb * 1.1) {
        return { ok: false, error: `Не хватит места: карта ~${mb} МБ, свободно ~${freeMb} МБ` };
      }
    }
    return { ok: true, persisted };
  } catch (err) {
    console.error('[field-pack] хранилище карты не готово:', err instanceof Error ? err.message : err);
    return { ok: false, error: 'Не удалось сохранить карту. Попробуйте ещё раз.' };
  }
}

/**
 * Положить карту в телефон по плану и записать, что лежит.
 *
 * Запись идёт под `savedMapKey(routeId)` — её читает полевой экран, так что
 * карта, сохранённая с карточки маршрута, видна и там, и проверяется делом.
 */
export async function saveRouteMap(
  routeId: string,
  plan: RouteMapPlan,
  onProgress: (p: RouteMapProgress) => void,
): Promise<RouteMapSaveResult> {
  // Клетка весит до 120 МБ: соседний маршрут и скачанный регион за неё уже заплатили.
  const todo = await filesToFetch(plan.files);
  const { mb } = totalMb(todo.map((f) => ({ ...f, status: null })));
  const room = await preparePackStorage(mb);
  if (!room.ok) return room;
  const { persisted } = room;
  try {
    const byMb = mb > 0;
    onProgress(byMb ? { done: 0, total: mb, unit: 'МБ' } : { done: 0, total: todo.length, unit: 'файлов' });
    const res = await downloadPackFiles(todo, (p) => {
      onProgress(byMb
        ? { done: Math.min(mb, Math.floor(p.bytesDone / 1e6)), total: mb, unit: 'МБ' }
        : { done: p.done, total: p.total, unit: 'файлов' });
    });
    // Сверка в конце, по кэшу: пока качали, общую клетку могли удалить вместе
    // с соседней картой, а этой записи, которая её держит, ещё не было.
    const gone = (await missingFromCache(plan.files))?.missing ?? [];
    const failed = [...res.failed, ...gone.filter(f => !res.failed.some(r => r.url === f.url))
      .map(f => ({ url: f.url, kind: f.kind, why: 'файл удалён из телефона во время сохранения' }))];
    if (failed.length > 0) {
      console.error('[field-pack] не легли файлы карты, маршрут', routeId,
        failed.map(f => `${f.kind}: ${f.why}`).join('; '));
    }
    if (plan.files.length > 0 && failed.length === plan.files.length) {
      return { ok: false, error: `Карта не сохранилась: ${failed[0]?.why ?? 'причина неизвестна'}` };
    }
    const warning = failed.length > 0
      ? `Сохранено ${plan.tiles - failed.length} из ${plan.tiles} файлов карты — не легли: `
        + failed.map(f => f.kind).join(', ') + '. Повторите, пока есть связь'
      : null;
    const rec: SavedMapRecord = {
      at: Date.now(), tiles: plan.tiles, mb: (todo.length === plan.files.length && Math.round(res.bytes / 1e6)) || plan.mb,
      zooms: plan.zooms, droppedZooms: plan.dropped,
      coverage: plan.coverage, bufferKm: plan.bufferKm, persisted,
      sampleUrls: packSample(plan.urls, SAVED_PROBE_SIZE),
      failedFiles: failed.length,
    };
    // Приватный режим отказывает в записи, а карта при этом уже сохранена —
    // пугать этим человека нечем.
    try { localStorage.setItem(savedMapKey(routeId), JSON.stringify(rec)); } catch { /* ignore */ }
    // Факты — вместе с картой: по ним Кузьмич отвечает без сети. Не легли —
    // карта всё равно сохранена, причина уже в логе.
    if (plan.facts) saveRouteFacts(plan.facts);
    return { ok: true, rec, persisted, failed, warning };
  } catch (err) {
    // Пустой catch превращал поломку в «ничего не случилось», что перед
    // выходом в поле дороже.
    console.error('[field-pack] сохранение карты не удалось, маршрут',
      routeId, err instanceof Error ? err.message : err);
    return { ok: false, error: 'Не удалось сохранить карту. Попробуйте ещё раз.' };
  }
}
