/**
 * Карта региона в телефон — те же файлы и та же закачка, что у карты маршрута
 * (01.01.2027).
 *
 * С 28.08 «Скачать» на экране «Офлайн-карты» кончалось отказом у всех десяти
 * регионов: кнопка слала service worker'у растровые тайлы OSM, массовая закачка
 * которых запрещена их политикой и выключена. Карту маршрута на свои файлы
 * перевели 24–25.09, регион остался. Качается только то, чего в телефоне ещё
 * нет: соседние регионы делят клетки, а прерванная закачка продолжается.
 */
import { REGIONS, type RegionId } from '@/lib/geo/regions';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { MAP_PACK_PROXY_BASE } from '@/lib/map/pack-source';
import { measurePackFiles } from '@/lib/offline/pack-download';
import { planPackFiles, type PackFile } from '@/lib/offline/pack-files';
import { topUpPacks } from '@/lib/offline/pack-topup';
import type { RouteMapProgress } from '@/lib/offline/route-map-save';

export interface RegionMapSaved {
  ok: true;
  /** Все файлы региона, обещанные карте, — и лежавшие раньше, и новые. */
  urls: string[];
  /** Вес всех файлов региона, байты. */
  bytes: number;
  /** Не легло при этой закачке. */
  failed: number;
}
export type RegionMapResult = RegionMapSaved | { ok: false; error: string };

/** Файлы карты региона по сегодняшнему реестру. */
export function regionMapFiles(regionId: RegionId): PackFile[] {
  return planPackFiles(REGIONS[regionId].bbox, builtRegionPacks(MAP_PACK_PROXY_BASE))?.files ?? [];
}

export async function saveRegionMap(
  regionId: RegionId,
  onProgress: (p: RouteMapProgress) => void,
  /** Список известен, закачка ещё не началась: записать долг до первого байта. */
  onPlan: (urls: string[], missing: number) => Promise<void>,
): Promise<RegionMapResult> {
  if (navigator.onLine === false) return { ok: false, error: 'Нет связи — карту скачать нечем' };
  const planned = regionMapFiles(regionId);
  if (planned.length === 0) return { ok: false, error: 'Карта этого региона ещё не собрана' };
  const sized = await measurePackFiles(planned);
  // Диапазона подписей, которого в хранилище нет, нет и в плане (см. planRouteMap).
  const files = sized.filter((f) => !(f.kind === 'glyphs' && (f.status === 403 || f.status === 404)));
  if (files.every((f) => f.status === null)) return { ok: false, error: 'Сервер карты не ответил — проверьте связь и повторите' };

  const urls = files.map((f) => f.url);
  const bytes = files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
  const res = await topUpPacks(files, (missing) => onPlan(urls, missing), onProgress);
  if (!res.ok) return res;
  return { ok: true, urls, bytes, failed: res.failed.length };
}
