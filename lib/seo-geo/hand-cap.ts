/**
 * Суточный предел руки для очереди SEO/GEO.
 *
 * Считает те же отметки, что scripts/hand-daily-cap.mjs, но сервер не
 * отправляет больше 12 задач, даже если переменная репозитория выше.
 * «Не прочиталось» — null, не ноль.
 *
 * Сопоставление с отметками. Отметка не несёт номер issue. Прогон workflow,
 * чей id уже есть среди отметок, вторым разом не считается. Прогон без отметки
 * и задача без прогона считаются сверху: так одновременные назначения не
 * превышают остаток. Если список прогонов прочитать не удалось, все недавние
 * отправки без подтверждённого пропуска считаются сверху — это меньше, чем
 * предел, а не больше. Пропуск («Рука не запущена» от GitHub Actions) запуском
 * не считается.
 */

export const SERVER_HAND_CEILING = 12;
export const HAND_WINDOW_MS = 24 * 3_600_000;
export const HAND_RUN_MARK = 'claude-hand-run';

/** То же правило, что limitOf в scripts/hand-daily-cap.mjs. */
export function limitOfText(raw: string | null | undefined): number {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,4}$/.test(text)) return SERVER_HAND_CEILING;
  const n = Number(text);
  if (n < 1) return SERVER_HAND_CEILING;
  return Math.min(n, 100);
}

/** Предел сервера: правило руки, но не выше 12. */
export function serverHandLimit(raw: string | null | undefined): number {
  return Math.min(limitOfText(raw), SERVER_HAND_CEILING);
}

/** Сколько отметок в окне. Не та форма — null. */
export function artifactCount(body: unknown, sinceMs: number): number | null {
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { artifacts?: unknown }).artifacts)) return null;
  let n = 0;
  for (const a of (body as { artifacts: unknown[] }).artifacts) {
    if (typeof a !== 'object' || a === null) return null;
    const row = a as { name?: unknown; created_at?: unknown; workflow_run?: { id?: unknown } };
    const at = typeof row.created_at === 'string' ? Date.parse(row.created_at) : NaN;
    if (!Number.isFinite(at)) return null;
    if (row.name !== HAND_RUN_MARK || at < sinceMs) continue;
    n += 1;
  }
  return n;
}

export function artifactRunIds(body: unknown, sinceMs: number): Set<number> | null {
  if (artifactCount(body, sinceMs) === null) return null;
  const ids = new Set<number>();
  for (const a of (body as { artifacts: Array<{ name?: unknown; created_at?: unknown; workflow_run?: { id?: unknown } }> }).artifacts) {
    const at = typeof a.created_at === 'string' ? Date.parse(a.created_at) : NaN;
    if (a.name !== HAND_RUN_MARK || at < sinceMs) continue;
    const id = Number(a.workflow_run?.id);
    if (Number.isInteger(id)) ids.add(id);
  }
  return ids;
}

export interface QueueDispatch {
  taskId: number;
  issueNumber: number;
  issueCreatedAtMs: number;
  title: string;
  /** GitHub Actions уже написал «Рука не запущена» — это не запуск. */
  skipSeen: boolean;
}

export interface HandRun {
  id: number;
  title: string;
  createdAtMs: number;
}

/**
 * Сколько отправок очереди ещё не покрыты отметкой.
 * runs === null — список прогонов не прочитан: считаем все без пропуска (безопасно).
 */
export function unmatchedDispatches(
  dispatches: readonly QueueDispatch[],
  artifactIds: ReadonlySet<number>,
  runs: readonly HandRun[] | null,
): number {
  let extra = 0;
  for (const d of dispatches) {
    if (d.skipSeen) continue;
    if (runs === null) {
      extra += 1;
      continue;
    }
    const matched = runs.filter((r) => r.createdAtMs >= d.issueCreatedAtMs - 60_000 && titleHits(r.title, d));
    const covered = matched.some((r) => artifactIds.has(r.id));
    if (!covered) extra += 1;
  }
  return extra;
}

function titleHits(runTitle: string, d: QueueDispatch): boolean {
  // Точный номер задачи: «№12» не совпадает с «№120».
  return runTitle === d.title || runTitle.startsWith(`Ведар, задача №${d.taskId}:`) || runTitle.startsWith(`Ведар, задача №${d.taskId} `);
}

export type CapOutcome =
  | { outcome: 'allowed'; used: number; limit: number }
  | { outcome: 'exhausted'; used: number; limit: number; reason: string }
  | { outcome: 'unknown'; reason: string; limit: number };

export function decideQueueCap(used: number | null, limit: number): CapOutcome {
  if (used === null || !Number.isInteger(used) || used < 0) {
    return { outcome: 'unknown', reason: 'Число запусков за сутки прочитать не удалось.', limit };
  }
  if (used >= limit) {
    return {
      outcome: 'exhausted',
      used,
      limit,
      reason: `Суточный предел исчерпан: ${used} запусков за 24 часа при пределе ${limit}.`,
    };
  }
  return { outcome: 'allowed', used, limit };
}
