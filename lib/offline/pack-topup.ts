/**
 * Докачать недостающие файлы карты — одно правило на регион и на карты,
 * которые сохраняются сами (01.01.2027).
 *
 * Качается только то, чего в телефоне нет: клетка весит до 120 МБ, и соседний
 * маршрут в той же клетке не должен платить за неё второй раз. Долг
 * записывается ДО первого файла: прерванная закачка остаётся неполной картой,
 * а не файлами без хозяина.
 */
import { missingFromCache } from '@/lib/offline/map-freshness';
import { downloadPackFiles, totalMb } from '@/lib/offline/pack-download';
import type { PackFile } from '@/lib/offline/pack-files';
import { preparePackStorage, type RouteMapProgress } from '@/lib/offline/route-map-save';

/** Файл плана с весом; null — сервер вес не назвал. */
export type WeighedFile = PackFile & { bytes: number | null };

export type TopUpResult =
  | { ok: true; persisted: boolean; downloaded: number; /** Сколько файлов карты в телефоне нет. */ missing: number }
  | { ok: false; error: string };

export async function topUpPacks(
  files: readonly WeighedFile[],
  onPlan: (missing: number) => Promise<void> | void,
  onProgress: (p: RouteMapProgress) => void = () => undefined,
  signal?: AbortSignal,
): Promise<TopUpResult> {
  const probe = await missingFromCache(files);
  // Кэш не ответил по части файлов — качаем всё: «не знаю» не равно «лежит».
  const gone = new Set((!probe || probe.unchecked > 0 ? files : probe.missing).map((f) => f.url));
  const todo = files.filter((f) => gone.has(f.url));
  const { mb } = totalMb(todo.map((f) => ({ ...f, status: null })));
  const room = await preparePackStorage(mb);
  if (!room.ok) return room;

  await onPlan(todo.length);
  const show = (doneMb: number, doneFiles: number) => onProgress(mb > 0
    ? { done: Math.min(mb, doneMb), total: mb, unit: 'МБ' }
    : { done: doneFiles, total: todo.length, unit: 'файлов' });
  show(0, 0);
  const res = await downloadPackFiles(todo, (p) => show(Math.floor(p.bytesDone / 1e6), p.done), { signal });
  if (res.failed.length > 0 && !signal?.aborted) {
    console.error('[offline] не легли файлы карты:', res.failed.map((f) => `${f.kind}: ${f.why}`).join('; '));
  }
  if (todo.length > 0 && res.saved === 0) {
    return { ok: false, error: `Карта не сохранилась: ${res.failed[0]?.why ?? 'причина неизвестна'}` };
  }
  // Сверка в конце, по кэшу: пока качали, общую с соседом клетку могли удалить.
  const after = await missingFromCache(files);
  return { ok: true, persisted: room.persisted, downloaded: res.saved, missing: Math.max(res.failed.length, after?.missing.length ?? 0) };
}
