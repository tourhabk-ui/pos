/**
 * Чтение для приговора по правке (этап 5, `pulse-edits.ts`).
 *
 * Два источника, по порядку:
 *  1. GitHub — влитые PR за EDIT_LOOKBACK_DAYS, в описании которых есть слово
 *     «Пульс» (поиск GitHub, один запрос на сто записей). Из ответа читаются
 *     `number`, `pull_request.merged_at` и `body`; описание идёт только в
 *     разбор заявки и дальше не уходит — ни в ответ, ни в лог, ни в кэш.
 *     Токен и релей — те же, что у строк «Пульса» из GitHub (`githubFetch`).
 *  2. База — снимки памяти «Пульса» за нужные дни, одним запросом READ ONLY
 *     под тем же потолком времени, что остальной «Пульс». Заявок нет — база
 *     не читается вовсе.
 * Сеть идёт первой и соединение пула не держит.
 *
 * Отказ — код, а не пустой список (§4.0): «правок с заявкой нет» и «не смог
 * прочитать» — разные ответы. Больше ста PR со словом «Пульс» за окно —
 * `page_full`: счёт по неполному списку был бы занижен молча.
 *
 * Кэш модуля 30 минут — и на удачу, и на отказ: поиск GitHub ограничен по
 * частоте строже остального API. Выключатель общий — `VEDAR_PULSE_GITHUB=off`.
 */
import { pool } from '@/lib/db-pool';
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { PULSE_STATEMENT_TIMEOUT_MS } from '@/lib/agents/pulse/pulse';
import { PULSE_AGENT_ID } from '@/lib/agents/pulse/pulse-memory';
import { GITHUB_TIMEOUT_MS, PULSE_GITHUB_CACHE_MS } from '@/lib/agents/pulse/pulse-github';
import {
  EDIT_LOOKBACK_DAYS,
  judgeEdits,
  parsePulseClaim,
  snapshotDaysFor,
  type ClaimedPr,
  type PulseEditsResult,
} from '@/lib/agents/pulse/pulse-edits';

const SEARCH_API = 'https://api.github.com/search/issues';
const REPO = 'tourhabk-ui/pos';
const PAGE = 100;
const DAY_MS = 86_400_000;

/**
 * Снимки за перечисленные дни: на день — самый ранний (как у колонки
 * «7 дней назад»). $1 — agent_id, $2 — дни YYYY-MM-DD.
 */
export const PULSE_EDIT_SNAPSHOTS_SQL = `
SELECT h.metadata->>'pulse_date' AS pulse_date,
       (ARRAY_AGG(h.metadata ORDER BY h.ended_at ASC))[1] AS snapshot
  FROM agent_run_history h
 WHERE h.agent_id = $1 AND h.status = 'success'
   AND h.metadata->>'pulse_date' = ANY($2::text[])
 GROUP BY 1`;

export type PulseEditsRead =
  | ({ state: 'read'; measured_at: string } & PulseEditsResult)
  | { state: 'failed'; code: string };

const sqlstateOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
    ? (err as { code: string }).code
    : 'нет SQLSTATE';

/** Запрос поиска: влитые PR репозитория со словом «Пульс» в описании, влитые не раньше `since`. */
export function editsSearchUrl(since: string): string {
  const q = `repo:${REPO} is:pr is:merged in:body Пульс merged:>=${since}`;
  return `${SEARCH_API}?q=${encodeURIComponent(q)}&per_page=${PAGE}&sort=updated&order=desc`;
}

/**
 * Ответ поиска → PR с заявкой. PR без строки-заявки (слово «Пульс» в прозе)
 * отбрасывается. Не та форма — исключение с кодом.
 */
export function claimedFromSearch(body: unknown): ClaimedPr[] {
  const bad = (): never => { throw Object.assign(new Error('github_bad_json'), { code: 'github_bad_json' }); };
  if (typeof body !== 'object' || body === null) bad();
  const b = body as Record<string, unknown>;
  if (b.incomplete_results === true) throw Object.assign(new Error('search_incomplete'), { code: 'search_incomplete' });
  if (!Array.isArray(b.items) || typeof b.total_count !== 'number') bad();
  const items = b.items as unknown[];
  // Список длиннее страницы — счёт по нему был бы занижен.
  if ((b.total_count as number) > items.length) throw Object.assign(new Error('page_full'), { code: 'page_full' });
  const out: ClaimedPr[] = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) bad();
    const it = raw as Record<string, unknown>;
    const pr = it.pull_request as Record<string, unknown> | null | undefined;
    const mergedAt = pr && typeof pr.merged_at === 'string' ? Date.parse(pr.merged_at) : NaN;
    if (typeof it.number !== 'number' || !Number.isInteger(it.number) || !Number.isFinite(mergedAt)) bad();
    const claim = parsePulseClaim(typeof it.body === 'string' ? it.body : '');
    if (claim.keys.length === 0 && claim.unknown.length === 0) continue;
    out.push({ number: it.number as number, merged_date: kamchatkaToday(mergedAt), ...claim });
  }
  return out;
}

async function fetchClaimed(nowMs: number): Promise<ClaimedPr[] | { code: string }> {
  const since = new Date(nowMs - EDIT_LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10);
  let res: Response;
  try {
    res = await githubFetch(editsSearchUrl(since), {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return { code: name === 'TimeoutError' || name === 'AbortError' ? 'github_timeout' : 'github_network' };
  }
  if (!res.ok) return { code: `github_http_${res.status}` };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { code: 'github_bad_json' };
  }
  try {
    return claimedFromSearch(json);
  } catch (err) {
    return { code: sqlstateOf(err) === 'нет SQLSTATE' ? 'compute_error' : sqlstateOf(err) };
  }
}

async function readSnapshots(days: string[]): Promise<Map<string, unknown> | { code: string }> {
  const client = await pool.connect();
  let fatal: Error | undefined;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${PULSE_STATEMENT_TIMEOUT_MS}`);
    const r = await client.query<{ pulse_date: string; snapshot: unknown }>(
      PULSE_EDIT_SNAPSHOTS_SQL, [PULSE_AGENT_ID, days],
    );
    await client.query('COMMIT');
    return new Map(r.rows.map((row) => [row.pulse_date, row.snapshot]));
  } catch (err) {
    fatal = err instanceof Error ? err : new Error(String(err));
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      console.error('[vedar-pulse] правки: ROLLBACK не прошёл', sqlstateOf(rbErr));
    }
    return { code: sqlstateOf(err) };
  } finally {
    // Сломанное соединение в общий пул не возвращаем.
    client.release(fatal);
  }
}

const failed = (where: string, code: string): PulseEditsRead => {
  console.error('[vedar-pulse] правки не прочитаны', where, code);
  return { state: 'failed', code };
};

/**
 * Вторая половина: снимки памяти за нужные дни и приговор. Отдельной
 * функцией — её исполняет проверка на настоящей базе без сети. Не бросает.
 */
export async function judgeClaimed(claimed: readonly ClaimedPr[], nowMs: number): Promise<PulseEditsRead> {
  let snapshots: Map<string, unknown> = new Map();
  if (claimed.length > 0) {
    let read: Map<string, unknown> | { code: string };
    try {
      read = await readSnapshots(snapshotDaysFor(claimed));
    } catch (err) {
      // Соединение из пула не получено.
      return failed('пул', sqlstateOf(err));
    }
    if (!(read instanceof Map)) return failed('память', read.code);
    snapshots = read;
  }
  try {
    const result = judgeEdits(claimed, snapshots, kamchatkaToday(nowMs));
    return { state: 'read', measured_at: new Date(nowMs).toISOString(), ...result };
  } catch (err) {
    console.error('[vedar-pulse] правки не рассужены', err instanceof Error ? err.name : 'ошибка');
    return { state: 'failed', code: 'compute_error' };
  }
}

/** Прочитать и рассудить без кэша. Не бросает: отказ — код. */
export async function fetchPulseEdits(nowMs: number): Promise<PulseEditsRead> {
  if (process.env.VEDAR_PULSE_GITHUB === 'off') return { state: 'failed', code: 'switched_off' };
  const claimed = await fetchClaimed(nowMs);
  if (!Array.isArray(claimed)) return failed('github', claimed.code);
  return judgeClaimed(claimed, nowMs);
}

let cache: { at: number; value: PulseEditsRead } | null = null;
let inflight: Promise<PulseEditsRead> | null = null;

/** Сброс кэша — только для тестов. */
export function resetPulseEditsCache(): void {
  cache = null;
  inflight = null;
}

/** С кэшем 30 минут — и удача, и отказ. */
export async function readPulseEdits(nowMs: number = Date.now()): Promise<PulseEditsRead> {
  if (cache && nowMs - cache.at >= 0 && nowMs - cache.at < PULSE_GITHUB_CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = fetchPulseEdits(nowMs)
      .then((value) => {
        cache = { at: nowMs, value };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
