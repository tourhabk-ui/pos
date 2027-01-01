/**
 * Карты последних маршрутов сохраняются сами — по согласию (#5022, 01.01.2027).
 *
 * Дома по Wi-Fi человек смотрит маршрут, утром едет без связи: карточка
 * откроется, а карта под ней — только если он нажал «Скачать для похода».
 * AllTrails с июня 2026 качает последние просмотренные тропы сам.
 *
 * Границы:
 *   - выключено, пока человек не включил;
 *   - экономия трафика и мобильная связь — не качаем: карта весит 60–230 МБ.
 *     iPhone вид связи не называет, и рядом с переключателем это сказано;
 *   - три последних маршрута и не больше AUTO_MAPS_LIMIT_MB вместе. Вытесняется
 *     самый давний из сохранённых САМИМИ; карту, которую человек сохранил
 *     кнопкой, автомат не трогает и не переписывает;
 *   - прежняя карта стирается после того, как легла новая, а не до;
 *   - выключили или удалили карту, пока она качается, — закачка останавливается.
 */
import type { RegionPack } from '@/lib/map/field-base-map';
import { deletePackUrls, otherPackHolders, packSample, releasablePackUrls, savedRouteMaps } from '@/lib/offline/pack-ownership';
import { missingFromCache } from '@/lib/offline/map-freshness';
import { topUpPacks } from '@/lib/offline/pack-topup';
import { routeFactsKey, saveRouteFacts } from '@/lib/offline/route-facts';
import { planRouteMap } from '@/lib/offline/route-map-save';
import { parseSavedMap, savedMapKey, SAVED_PROBE_SIZE, type SavedMapRecord } from '@/lib/offline/saved-map';

export const AUTO_MAPS_KEY = 'kh_auto_maps_v1';
export const AUTO_MAPS_MAX = 3;
/**
 * Предел на все карты, сохранённые самими. Замер 01.01.2027: клетка 1°×1° —
 * 50–120 МБ, обзор края — 5; маршруту нужна одна клетка, реже две.
 */
export const AUTO_MAPS_LIMIT_MB = 400;
/** Событие: карта маршрута легла, не легла или стёрта — открытые экраны перечитывают запись. */
export const SAVED_MAP_EVENT = 'vedar:saved-map';

/** null — человека ещё не спрашивали. */
export function readAutoMaps(): 'on' | 'off' | null {
  try {
    const v = localStorage.getItem(AUTO_MAPS_KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return 'off'; // хранилище закрыто — записать карту всё равно некуда
  }
}

export function writeAutoMaps(v: 'on' | 'off'): boolean {
  try {
    localStorage.setItem(AUTO_MAPS_KEY, v);
    if (v === 'off') active?.stop.abort();
    return true;
  } catch (err) {
    console.error('[auto-maps] выбор не записан:', err instanceof Error ? err.name : 'unknown');
    return false;
  }
}

interface ConnectionLike { saveData?: boolean; type?: string }

/** Почему сейчас не качаем; null — можно. */
export function autoMapsHold(nav: { onLine: boolean; connection?: ConnectionLike }): string | null {
  if (!nav.onLine) return 'Нет связи — карта сохранится, когда она появится и вы снова откроете маршрут.';
  if (nav.connection?.saveData) return 'Включена экономия трафика — карту сами не качаем. Сохраните её кнопкой.';
  if (nav.connection?.type === 'cellular') return 'Мобильная связь — карту сами не качаем. Сохраните её кнопкой или откройте маршрут по Wi-Fi.';
  return null;
}

export type AutoMapResult =
  | { state: 'off' | 'manual' }
  | { state: 'held' | 'failed'; note: string }
  | { state: 'saved'; rec: SavedMapRecord };

export interface AutoMap { routeId: string; rec: SavedMapRecord & { auto: NonNullable<SavedMapRecord['auto']> } }

/** Карты, сохранённые самими, — открытые позже первыми. Хранилище закрыто — пусто. */
export function listAutoMaps(): AutoMap[] {
  try {
    return savedRouteMaps()
      .filter((m): m is AutoMap => m.rec.auto !== undefined)
      .sort((a, b) => b.rec.auto.seenAt - a.rec.auto.seenAt);
  } catch {
    return [];
  }
}

/** Вес без повторов: маршруты одной клетки делят её файлы. */
export function autoMapsMb(maps: readonly AutoMap[]): number {
  const files = new Map(maps.flatMap((m) => m.rec.auto.files));
  return Math.round([...files.values()].reduce<number>((s, b) => s + (b ?? 0), 0) / 1e6);
}

/** Кого вытеснить: оставляем новые, пока их не больше трёх и вместе они в пределе. */
export function autoMapsToEvict(maps: readonly AutoMap[]): AutoMap[] {
  const keep: AutoMap[] = [];
  const out: AutoMap[] = [];
  for (const m of maps) {
    if (out.length === 0 && keep.length < AUTO_MAPS_MAX && (keep.length === 0 || autoMapsMb([...keep, m]) <= AUTO_MAPS_LIMIT_MB)) keep.push(m);
    else out.push(m);
  }
  return out;
}

/** Стереть карту, сохранённую самими, вместе с её файлами, которые больше никто не держит. */
export async function removeAutoMap(routeId: string): Promise<void> {
  if (active?.routeId !== routeId) return erase(routeId);
  // Она ещё качается: сначала остановить, потом стирать, иначе файлы лягут заново.
  active.stop.abort();
  await queue;
  await erase(routeId);
}

async function erase(routeId: string): Promise<void> {
  const rec = parseSavedMap(localStorage.getItem(savedMapKey(routeId)));
  if (!rec?.auto) return; // сохранена кнопкой — не наша
  const free = releasablePackUrls(rec.auto.files.map(([u]) => u), await otherPackHolders({ routeId }));
  // Сначала файлы, потом запись: не стёрлось — «Удалить» можно нажать ещё раз.
  await deletePackUrls(free);
  localStorage.removeItem(savedMapKey(routeId));
  localStorage.removeItem(routeFactsKey(routeId));
  announce(routeId);
}

function announce(routeId: string): void {
  window.dispatchEvent(new CustomEvent(SAVED_MAP_EVENT, { detail: routeId }));
}

/** Закачки идут по одной: две разом делят связь и путают прогресс. */
let queue: Promise<unknown> = Promise.resolve();
/** Карта, которая качается сейчас. */
let active: { routeId: string; stop: AbortController } | null = null;

/** Почему карта не легла — для экрана, на который человек ушёл с карточки. */
const notes = new Map<string, string>();

/** Забрать причину: показывается один раз, дальше её место — кнопка «Сохранить». */
export function takeAutoMapNote(routeId: string): string | null {
  const note = notes.get(routeId) ?? null;
  notes.delete(routeId);
  return note;
}

/** Сохранить карту открытого маршрута, если человек это разрешил. */
export function autoSaveRouteMap(routeId: string, regionPacks: readonly RegionPack[]): Promise<AutoMapResult> {
  const run = queue.then(() => {
    active = { routeId, stop: new AbortController() };
    return save(routeId, regionPacks, active.stop.signal);
  }).catch((err: unknown): AutoMapResult => {
    console.error('[auto-maps] карта не сохранена:', err instanceof Error ? err.message : err);
    return { state: 'failed', note: 'Карту сохранить не удалось.' };
  }).then((r) => {
    active = null;
    if ('note' in r) { notes.set(routeId, r.note); announce(routeId); } else notes.delete(routeId);
    return r;
  });
  queue = run;
  return run;
}

const readRecord = (routeId: string) => parseSavedMap(localStorage.getItem(savedMapKey(routeId)));

async function save(routeId: string, regionPacks: readonly RegionPack[], stop: AbortSignal): Promise<AutoMapResult> {
  if (readAutoMaps() !== 'on') return { state: 'off' };
  const before = readRecord(routeId);
  if (before && !before.auto) return { state: 'manual' };
  // Открыли снова — карта свежая для вытеснения, даже если докачивать сейчас нельзя.
  if (before?.auto) {
    before.auto.seenAt = Date.now();
    localStorage.setItem(savedMapKey(routeId), JSON.stringify(before));
  }
  const hold = autoMapsHold(navigator as Navigator & { connection?: ConnectionLike });
  if (hold && before?.failedFiles === 0) return { state: 'saved', rec: before };
  if (hold) return { state: 'held', note: hold };

  const planned = await planRouteMap(routeId, regionPacks);
  if (!planned.ok) return { state: 'failed', note: planned.error };
  if (stop.aborted) return { state: 'off' };
  const { plan } = planned;
  if (plan.mb > AUTO_MAPS_LIMIT_MB) {
    return { state: 'held', note: `Карта этого маршрута — ${plan.mb} МБ, это больше предела. Сохраните её кнопкой.` };
  }

  const record = (failedFiles: number, persisted: boolean, at: number): SavedMapRecord => ({
    at, tiles: plan.tiles, mb: plan.mb, zooms: plan.zooms, droppedZooms: plan.dropped,
    coverage: plan.coverage, bufferKm: plan.bufferKm, persisted,
    sampleUrls: packSample(plan.urls, SAVED_PROBE_SIZE), failedFiles,
    auto: { title: plan.facts?.title ?? null, seenAt: Date.now(), files: plan.files.map((f) => [f.url, f.bytes]) },
  });
  // Пока качали, человек мог сохранить карту кнопкой: её запись главнее.
  const write = (rec: SavedMapRecord): boolean => {
    const now = readRecord(routeId);
    if (now && !now.auto) return false;
    localStorage.setItem(savedMapKey(routeId), JSON.stringify(rec));
    return true;
  };

  const res = await topUpPacks(plan.files, (missing) => {
    write(record(missing, before?.persisted ?? false, before?.at ?? Date.now()));
  }, undefined, stop);
  if (stop.aborted) {
    // Остановили: начатую карту убираем, прежняя остаётся — с честным числом недостающих файлов.
    const lost = (await missingFromCache(plan.files))?.missing.length ?? plan.files.length;
    if (before) write(record(lost, before.persisted, before.at));
    else await erase(routeId);
    return { state: 'off' };
  }
  if (res.ok && !readRecord(routeId)) {
    // Запись стёрли, пока качали: человек удалил карту — не возвращаем её.
    await deletePackUrls(releasablePackUrls(plan.urls, await otherPackHolders({ routeId })));
    return { state: 'off' };
  }
  if (!res.ok) {
    if (!before && readRecord(routeId)?.auto) localStorage.removeItem(savedMapKey(routeId));
    return { state: 'failed', note: res.error };
  }
  const rec = record(res.missing, res.persisted, res.downloaded > 0 || !before ? Date.now() : before.at);
  if (!write(rec)) return { state: 'manual' };
  if (plan.facts) saveRouteFacts(plan.facts);
  for (const old of autoMapsToEvict(listAutoMaps())) await erase(old.routeId);
  announce(routeId);
  return { state: 'saved', rec };
}
