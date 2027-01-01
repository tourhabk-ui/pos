'use client';

/**
 * Хук для управления скачиванием региона для офлайн-доступа.
 * Карта — свои файлы (lib/offline/region-map-save), маршруты — IndexedDB.
 */

import { useState, useEffect, useCallback } from 'react';
import type { RegionId } from '@/lib/geo/regions';
import { REGIONS } from '@/lib/geo/regions';
import { probeCoverage, type CoverageReport } from '@/lib/offline/coverage';
import { deletePackUrls, releasablePackUrls, savedRouteMapUrls } from '@/lib/offline/pack-ownership';
import {
  saveRegion,
  getRegion,
  deleteRegion,
  saveRoutes,
  listRegions,
  listFieldPackRecords,
  getRoutesByRegion,
  type RegionMeta,
  type OfflineRoute,
} from '@/lib/offline/db';
import {
  planTileRelease, regionTileUrls, packTileHolder, type TileHolder,
} from '@/lib/offline/tile-ownership';

/**
 * `partial` — регион скачан не целиком: часть тайлов не легла в кэш (или
 * уже вычищена системой). Это отдельное честное состояние: раньше частичная
 * закачка становилась либо `error` (неотличимо от «ничего нет»), либо
 * `cached` (ложь о готовности) — а в поле разница между «карта есть местами»
 * и «карты нет» решает, выходить ли вообще.
 */
export type DownloadStatus = 'idle' | 'fetching-routes' | 'caching-tiles' | 'cached' | 'partial' | 'error';

export interface DownloadProgress {
  done: number;
  failed: number;
  total: number;
  /** 0-100 */
  percent: number;
  /** В чём считаются done и total. */
  unit: 'МБ' | 'файлов';
}

export interface UseOfflineRegionReturn {
  status: DownloadStatus;
  progress: DownloadProgress;
  regionMeta: RegionMeta | null;
  error: string | null;
  download: () => Promise<void>;
  remove: () => Promise<void>;
}

const EMPTY_PROGRESS: DownloadProgress = { done: 0, failed: 0, total: 0, percent: 0, unit: 'МБ' };

/** Регионы, которые качаются сейчас: экраны показывают их в трёх местах, а закачка — одна. */
const running = new Set<RegionId>();

/** Кто ещё держит файлы карты: другие регионы, полевые пакеты, карты маршрутов. */
async function otherPackHolders(regionId: RegionId): Promise<string[][]> {
  const [regions, packs] = await Promise.all([listRegions(), listFieldPackRecords()]);
  return [
    ...regions.filter((m) => m.id !== regionId).map((m) => m.fileUrls ?? []),
    ...packs.map((p) => (p.manifest as { tiles?: { sampleUrls?: string[] } | null } | null)?.tiles?.sampleUrls ?? []),
    ...savedRouteMapUrls(),
  ];
}

export function useOfflineRegion(regionId: RegionId): UseOfflineRegionReturn {
  const [status, setStatus] = useState<DownloadStatus>('idle');
  const [progress, setProgress] = useState<DownloadProgress>(EMPTY_PROGRESS);
  const [regionMeta, setRegionMeta] = useState<RegionMeta | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Загружаем сохранённые метаданные при монтировании — и проверяем их
  // делом: запись «скачано» без тайлов в Cache Storage — это partial,
  // а не cached. Система чистит кэш тайлов, не трогая IndexedDB.
  useEffect(() => {
    let cancelled = false;
    getRegion(regionId).then(async (meta) => {
      if (cancelled || !meta) return;
      setRegionMeta(meta);
      // Записи до 28.08 держат растровые тайлы, которых карта больше не
      // читает: для похода такой региона нет, сколько бы тайлов ни уцелело.
      const tiles: CoverageReport | null = meta.fileUrls ? await probeCoverage(meta.fileUrls) : null;

      // Маршруты тоже проверяются ДЕЛОМ, а не записью. Прежний комментарий
      // утверждал, что при пропавших тайлах «маршруты в IndexedDB живы», —
      // и это нигде не проверялось. Браузер, вычищая хранилище источника,
      // снимает и IndexedDB: тогда «41 маршрут скачан» становится неправдой
      // ровно в тот момент, когда правда нужнее всего.
      let routesShort = false;
      try {
        const stored = await getRoutesByRegion(regionId);
        routesShort = stored.length < meta.routesCount;
      } catch {
        // Прочитать не смогли — это не «маршрутов нет». Оставляем как есть:
        // выдать непроверенное за проверенное хуже, чем не проверить.
      }

      if (cancelled) return;
      if (!meta.fileUrls || tiles?.state === 'none' || tiles?.state === 'partial' || routesShort) {
        // Что-то из обещанного не на месте: карта, маршруты или и то и другое.
        setStatus('partial');
      } else {
        // Проба подтвердила тайлы либо спросить было нечем (`cannot_check` —
        // не доказательство, но и не повод объявлять пропажу). Закачка при
        // этом могла пройти с потерями: это записано в самой записи.
        setStatus((meta.tilesFailed ?? 0) > 0 ? 'partial' : 'cached');
      }
    });
    return () => { cancelled = true; };
  }, [regionId]);

  const download = useCallback(async () => {
    if (running.has(regionId)) return;

    setError(null);
    setProgress(EMPTY_PROGRESS);

    const region = REGIONS[regionId];
    if (!region) {
      setError('Регион не найден');
      setStatus('error');
      return;
    }

    running.add(regionId);
    try {
      // ── Шаг 1: Запрашиваем маршруты из API ────────────────────────────
      setStatus('fetching-routes');

      const { bbox } = region;
      const params = new URLSearchParams({
        south: String(bbox.south),
        west: String(bbox.west),
        north: String(bbox.north),
        east: String(bbox.east),
        limit: '500',
      });

      const res = await fetch(`/api/routes/by-region?${params.toString()}`);
      if (!res.ok) throw new Error(`API вернул ${res.status}`);

      const { routes } = (await res.json()) as { routes: OfflineRoute[] };

      // ── Шаг 2: Сохраняем маршруты в IndexedDB ─────────────────────────
      const routesWithRegion: OfflineRoute[] = routes.map((r) => ({
        ...r,
        regionId,
        // Дефолты на случай ответа старого билда (#836): пустой список честнее
        // undefined — «ограничений не зафиксировано», а не «поле сломано».
        activeAlerts: r.activeAlerts ?? [],
        alertSeverity: r.alertSeverity ?? 0,
        alertsAt: r.alertsAt ?? null,
        isOpen: r.isOpen ?? null,
        cachedAt: Date.now(),
      }));
      await saveRoutes(routesWithRegion);

      // Шага «сохранить SOS-контакты» здесь больше нет. Номера спасения
      // живут в lib/safety/emergency-numbers.ts, приезжают в бандл каждого
      // экрана и лежат в офлайн-странице /emergency. Копия в IndexedDB
      // писалась и не читалась ни разу — то есть могла молча разойтись с
      // реестром, не давая взамен ничего (перепись 22.08.2026).

      // ── Шаг 3: карта. Запись кладётся ДО первого файла — с долгом: закрыли
      //    страницу на середине, и регион останется «скачан не полностью», а
      //    не сотней мегабайт без хозяина.
      const before = await getRegion(regionId);
      const base = { id: regionId, version: 2, routesCount: routesWithRegion.length };
      setStatus('caching-tiles');
      // Реестр карт — по нажатию: хук стоит и на главной, где он лишний вес.
      const { saveRegionMap } = await import('@/lib/offline/region-map-save');
      const saved = await saveRegionMap(
        regionId,
        (p) => setProgress({
          done: p.done, failed: 0, total: p.total, unit: p.unit,
          percent: p.total > 0 ? Math.min(99, Math.floor((p.done / p.total) * 100)) : 0,
        }),
        (urls, missing) => saveRegion({
          ...base, downloadedAt: Date.now(), fileUrls: urls, tilesCount: urls.length, tilesFailed: missing, sizeBytes: 0,
        }),
      );
      if (!saved.ok) {
        // Ничего не легло и раньше ничего не было — записи о регионе тоже нет.
        if (!before) await deleteRegion(regionId);
        throw new Error(saved.error);
      }
      const meta: RegionMeta = {
        ...base, downloadedAt: Date.now(), fileUrls: saved.urls, tilesCount: saved.urls.length,
        tilesFailed: saved.failed, sizeBytes: saved.bytes,
      };
      await saveRegion(meta);
      setRegionMeta(meta);
      // Частичная закачка не становится «cached»: неполный пакет, выданный
      // за готовый, обнаруживается уже в поле — без связи и без шанса дочитать.
      setStatus(saved.failed > 0 ? 'partial' : 'cached');

    } catch (err) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      setError(message);
      setStatus('error');
    } finally {
      running.delete(regionId);
    }
  }, [regionId]);

  const remove = useCallback(async () => {
    // Закачка идёт и после ухода с экрана: удалённое она положила бы обратно.
    if (running.has(regionId)) {
      setError('Регион ещё скачивается. Удалить его можно, когда закачка кончится.');
      return;
    }
    try {
      // ── 1. Тайлы. Основной объём региона — от 6 до 22 МБ (записи до 28.08), и до 22.08.2026
      //    они не удалялись НИКОГДА: команда service worker'у отвечала
      //    «готово», не удалив ничего. Считаем адреса, которые не держит
      //    никто из остающихся, и отдаём готовый список.
      //
      //    Считается ДО удаления метаданных: список скачанных регионов нужен,
      //    чтобы не проделать дыру в карте соседа.
      if ('serviceWorker' in navigator) {
        try {
          const [regions, packs] = await Promise.all([listRegions(), listFieldPackRecords()]);
          const leaving: TileHolder = { id: `region:${regionId}`, urls: regionTileUrls(regionId) };
          const remaining: TileHolder[] = [
            ...regions
              .filter((m) => m.id !== regionId)
              .map((m) => ({ id: `region:${m.id}`, urls: regionTileUrls(m.id) })),
            ...packs.map(packTileHolder),
          ];
          const plan = planTileRelease(leaving, remaining);
          const sw = await navigator.serviceWorker.ready;
          sw.active?.postMessage({ type: 'CLEAR_TILES', urls: plan.release, reason: `region:${regionId}` });
        } catch (err) {
          // Тайлы не сняты — регион всё равно удаляем: остаться с записью о
          // регионе, которого нет, хуже. Но молчать нельзя: место не
          // освободилось, и это не то же самое, что «освободилось».
          console.error('[offline] тайлы региона не удалены:',
            err instanceof Error ? err.message : err);
        }
      }

      // ── 2. Файлы своей карты — только те клетки, которые никто не держит.
      //    Не смогли прочитать соседей — не стираем: место дешевле дыры в карте.
      try {
        const meta = await getRegion(regionId);
        if (meta?.fileUrls) await deletePackUrls(releasablePackUrls(meta.fileUrls, await otherPackHolders(regionId)));
      } catch (err) {
        console.error('[offline] файлы карты региона не удалены:', err instanceof Error ? err.message : err);
      }

      // ── 3. Метаданные и маршруты из IndexedDB
      await deleteRegion(regionId);

      setRegionMeta(null);
      setStatus('idle');
      setProgress(EMPTY_PROGRESS);
      setError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка удаления';
      setError(message);
    }
  }, [regionId]);

  return { status, progress, regionMeta, error, download, remove };
}
