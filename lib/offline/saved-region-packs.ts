/**
 * Какие части своей карты лежат в телефоне (01.01.2027).
 *
 * /map без связи всегда рисовал Leaflet с чужими тайлами: человек скачивал
 * регион, уходил из сети и видел пустой фон. Здесь спрашивается сам кэш, а не
 * запись «мы скачали»: систему никто не просит предупреждать, когда она его
 * чистит (см. saved-map.ts).
 */
import { useEffect, useState } from 'react';
import type { RegionPack } from '@/lib/map/field-base-map';
import { packTail } from '@/lib/offline/pack-cache';
import { networkUrl, PACK_CACHE_NAME } from '@/lib/offline/pack-files';

/** Пакеты, у которых в кэше есть всё, из чего складывается карта: рельеф и дороги с реками. */
export async function savedRegionPacks(
  packs: readonly RegionPack[],
  cachesApi: CacheStorage = caches,
): Promise<RegionPack[]> {
  const cache = await cachesApi.open(PACK_CACHE_NAME);
  const saved = new Set((await cache.keys()).map((k) => packTail(k.url)));
  return packs.filter(({ source: s }) =>
    [s.terrainUrl, ...(s.vectorUrl ? [s.vectorUrl] : Object.values(s.osmUrls))]
      .every((u) => { const tail = packTail(networkUrl(u)); return tail !== null && saved.has(tail); }));
}

/** `null` — ещё спрашиваем. Кэш не ответил — пусто: своей картой рисовать нечем, остаётся запасная. */
export function useSavedRegionPacks(ask: boolean, packs: readonly RegionPack[]): RegionPack[] | null {
  const [saved, setSaved] = useState<RegionPack[] | null>(null);
  useEffect(() => {
    if (!ask) { setSaved(null); return; }
    let alive = true;
    savedRegionPacks(packs).then(
      (s) => { if (alive) setSaved(s); },
      (err: unknown) => {
        console.error('[offline] сохранённая карта не прочитана:', err instanceof Error ? err.name : 'unknown');
        if (alive) setSaved([]);
      },
    );
    return () => { alive = false; };
  }, [ask, packs]);
  return saved;
}
