/**
 * Чтение для приговора по правке (этап 5, `pulse-edits.ts`).
 *
 * Два источника, по порядку:
 *  1. GitHub — закрытые PR репозитория, постранично, от недавно обновлённых.
 *     Берутся влитые за EDIT_LOOKBACK_DAYS; из каждого читаются `number`,
 *     `merged_at`, `body` и `user.login`; описание идёт только в разбор заявки,
 *     логин — только в сравнение с логином руки, и дальше они не уходят — ни в
 *     ответ, ни в лог, ни в кэш.
 *     Токен и релей — те же, что у строк «Пульса» из GitHub (`githubFetch`).
 *
 *     До 01.01 здесь был поиск GitHub по слову «Пульс» в описании. Из-за него
 *     подсказки о заявке не могло быть в шаблоне PR: каждый PR стал бы находкой
 *     поиска, и за несколько дней список упёрся бы в потолок (находка Bugbot,
 *     #4101). Подсказки не было — и за 60 дней ни один из 1679 влитых PR строку
 *     «Пульс: ключ» не назвал. Список закрытых PR от слова в шаблоне не зависит,
 *     поэтому подсказка теперь стоит в шаблоне.
 *  2. База — снимки памяти «Пульса» за нужные дни, одним запросом READ ONLY
 *     под тем же потолком времени, что остальной «Пульс». Заявок нет — база
 *     не читается вовсе.
 * Сеть идёт первой и соединение пула не держит.
 *
 * Отказ — код, а не пустой список (§4.0): «правок с заявкой нет» и «не смог
 * прочитать» — разные ответы.
 *
 * 02.01: 60 дней — уже 18 страниц, и вместе с остальным Пульсом чтение
 * исчерпывало 60 запросов в час. Читаются только изменения после сохранённой
 * истории; после выкладки её начало — снимок в репозитории. Основной список —
 * не больше двух страниц; если истории нет или изменений больше, старые заявки
 * ищутся поиском GitHub с отдельным лимитом. Подсказка шаблона может попасть в
 * поиск, но заявкой считается только строка, разобранная parsePulseClaim.
 * Неполный поиск — отказ, а не заниженный счёт.
 *
 * Кэш модуля 30 минут — и на удачу, и на отказ: поиск GitHub ограничен по
 * частоте строже остального API. Выключатель общий — `VEDAR_PULSE_GITHUB=off`.
 */
import { pool } from '@/lib/db-pool';
import { PULSE_CLAIMS_BASELINE } from '@/lib/agents/pulse/pulse-edits-baseline';
import { pulseGitHubFailure, pulseLimitBlocked, clearPulseGitHubLimit, pulseRateRetryAt } from '@/lib/agents/pulse/pulse-github-limit';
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

const PULLS_API = 'https://api.github.com/repos/tourhabk-ui/pos/pulls';
const REPO = 'tourhabk-ui/pos';
const PAGE = 100;
/**
 * Логин, под которым рука (claude.yml) открывает PR. Сессии Claude Code и
 * люди открывают PR под своими именами — их правки самоулучшением не считаются.
 */
export const HAND_LOGIN = 'claude[bot]';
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

/** Запрос списка: закрытые PR, недавно обновлённые первыми, страница `page`. */
export function editsListUrl(page = 1): string {
  // Порядок по обновлению: PR, влитый в окне, обновлён не раньше влития, поэтому
  // все PR окна лежат до первой записи, обновлённой раньше начала окна.
  return `${PULLS_API}?state=closed&sort=updated&direction=desc&per_page=${PAGE}&page=${page}`;
}

const coded = (code: string): Error => Object.assign(new Error(code), { code });

/**
 * Страница списка → PR с заявкой, влитые не раньше `sinceMs`, и признак, что
 * страница дошла до записей старше окна. PR без строки-заявки (слово «Пульс»
 * в прозе, подсказка шаблона «Пульс: <ключ>») отбрасывается. Невлитый
 * закрытый PR не в счёт. У PR с заявкой день влития обязателен: без него
 * правку не к чему приложить — отказ с кодом, а не молчаливый пропуск.
 */
export function claimedFromList(body: unknown, sinceMs: number): { claimed: ClaimedPr[]; beforeWindow: boolean; size: number } {
  if (!Array.isArray(body)) throw coded('github_bad_json');
  const claimed: ClaimedPr[] = [];
  let beforeWindow = false;
  for (const raw of body as unknown[]) {
    if (typeof raw !== 'object' || raw === null) throw coded('github_bad_json');
    const it = raw as Record<string, unknown>;
    if (typeof it.number !== 'number' || !Number.isInteger(it.number)) throw coded('github_bad_json');
    const updated = typeof it.updated_at === 'string' ? Date.parse(it.updated_at) : NaN;
    if (!Number.isFinite(updated)) throw coded('github_bad_json');
    if (updated < sinceMs) beforeWindow = true;
    if (typeof it.merged_at !== 'string') continue;
    const mergedAt = Date.parse(it.merged_at);
    if (!Number.isFinite(mergedAt)) throw coded('github_bad_json');
    if (mergedAt < sinceMs) continue;
    const claim = parsePulseClaim(typeof it.body === 'string' ? it.body : '');
    if (claim.keys.length === 0 && claim.unknown.length === 0) continue;
    const user = it.user as Record<string, unknown> | null | undefined;
    const by_hand = typeof user === 'object' && user !== null && user.login === HAND_LOGIN;
    claimed.push({ number: it.number, merged_date: kamchatkaToday(mergedAt), ...claim, by_hand });
  }
  return { claimed, beforeWindow, size: body.length };
}

async function fetchPage(url: string): Promise<unknown | { code: string }> {
  const blocked = pulseLimitBlocked(url);
  if (blocked) return { code: blocked };
  let res: Response;
  try {
    res = await githubFetch(url, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return { code: name === 'TimeoutError' || name === 'AbortError' ? 'github_timeout' : 'github_network' };
  }
  if (!res.ok) return { code: await pulseGitHubFailure(url, res) };
  try {
    return { json: await res.json() };
  } catch {
    return { code: 'github_bad_json' };
  }
}

const SEARCH_API = 'https://api.github.com/search/issues';
/** Столько страниц основного списка читается за раз; дальше — поиск с отдельным лимитом. */
const EDIT_CORE_PAGES = 2;
/** Поиск GitHub отдаёт не больше 1000 записей. */
const EDIT_SEARCH_PAGES_MAX = 10;

interface StoredClaim {
  number: number;
  merged_at: string;
  keys: ClaimedPr['keys'];
  unknown: string[];
  by_hand: boolean;
}

/** Полностью прочитанная история заявок: только разобранные ключи, без описаний и логинов. */
export interface PulseClaimsState {
  as_of: string;
  from: string;
  claims: StoredClaim[];
}

let history: PulseClaimsState | null = null;

export function editsSearchUrl(since: string, page = 1): string {
  const q = 'repo:' + REPO + ' is:pr is:merged in:body Пульс merged:>=' + since;
  return SEARCH_API + '?q=' + encodeURIComponent(q) + '&per_page=' + PAGE + '&sort=created&order=desc&page=' + page;
}

function storedClaims(items: unknown[], sinceMs: number): StoredClaim[] {
  const out: StoredClaim[] = [];
  for (const raw of items) {
    const it = raw as Record<string, unknown>;
    const claim = parsePulseClaim(typeof it.body === 'string' ? it.body : '');
    if (claim.keys.length === 0 && claim.unknown.length === 0) continue;
    if (typeof it.merged_at !== 'string') continue;
    const merged = Date.parse(it.merged_at);
    if (!Number.isFinite(merged)) throw coded('github_bad_json');
    if (merged < sinceMs) continue;
    const user = it.user as Record<string, unknown> | null | undefined;
    out.push({
      number: it.number as number,
      merged_at: new Date(merged).toISOString(),
      ...claim,
      by_hand: typeof user === 'object' && user !== null && user.login === HAND_LOGIN,
    });
  }
  return out;
}

function usableHistory(s: PulseClaimsState | null, nowMs: number, sinceMs: number): s is PulseClaimsState {
  if (!s) return false;
  const at = Date.parse(s.as_of);
  const from = Date.parse(s.from);
  return Number.isFinite(at) && Number.isFinite(from) && at <= nowMs && at >= sinceMs && from <= sinceMs;
}

async function searchClaims(sinceMs: number): Promise<StoredClaim[] | { code: string }> {
  const since = new Date(sinceMs).toISOString().slice(0, 10);
  const all = new Map<number, StoredClaim>();
  const seen = new Set<number>();
  for (let page = 1; page <= EDIT_SEARCH_PAGES_MAX; page++) {
    const r = await fetchPage(editsSearchUrl(since, page));
    if (typeof r === 'object' && r !== null && 'code' in r) return { code: (r as { code: string }).code };
    try {
      const body = (r as { json: unknown }).json;
      if (typeof body !== 'object' || body === null) throw coded('github_bad_json');
      const b = body as Record<string, unknown>;
      if (b.incomplete_results === true) throw coded('search_incomplete');
      if (!Array.isArray(b.items) || typeof b.total_count !== 'number') throw coded('github_bad_json');
      if (b.total_count > PAGE * EDIT_SEARCH_PAGES_MAX) return { code: 'page_full' };
      const normalized = b.items.map((raw: unknown) => {
        if (typeof raw !== 'object' || raw === null) throw coded('github_bad_json');
        const it = raw as Record<string, unknown>;
        if (typeof it.number !== 'number' || !Number.isInteger(it.number)) throw coded('github_bad_json');
        seen.add(it.number);
        const pr = it.pull_request as Record<string, unknown> | null | undefined;
        const claim = parsePulseClaim(typeof it.body === 'string' ? it.body : '');
        if (claim.keys.length || claim.unknown.length) {
          if (!pr || typeof pr.merged_at !== 'string' || !Number.isFinite(Date.parse(pr.merged_at))) {
            throw coded('github_bad_json');
          }
        }
        return { ...it, merged_at: pr?.merged_at ?? null };
      });
      for (const c of storedClaims(normalized, sinceMs)) if (!all.has(c.number)) all.set(c.number, c);
      if (seen.size >= b.total_count) return [...all.values()];
      if (b.items.length === 0) return { code: 'search_incomplete' };
    } catch (err) {
      return { code: sqlstateOf(err) === 'нет SQLSTATE' ? 'compute_error' : sqlstateOf(err) };
    }
  }
  return { code: 'page_full' };
}

async function fetchClaimed(nowMs: number): Promise<ClaimedPr[] | { code: string }> {
  const sinceMs = nowMs - EDIT_LOOKBACK_DAYS * DAY_MS;
  const base = usableHistory(history, nowMs, sinceMs)
    ? history
    : usableHistory(PULSE_CLAIMS_BASELINE, nowMs, sinceMs)
      ? PULSE_CLAIMS_BASELINE
      : null;
  const recent = new Map<number, StoredClaim | null>();

  const finish = (older: readonly StoredClaim[]): ClaimedPr[] => {
    // Свежий список важнее истории и поиска: снятая из описания заявка исчезает.
    const all = new Map<number, StoredClaim>();
    for (const c of older) if (Date.parse(c.merged_at) >= sinceMs) all.set(c.number, c);
    for (const [n, c] of recent) {
      if (c) all.set(n, c);
      else all.delete(n);
    }
    // Минута запаса — на расхождение часов и изменения во время чтения страниц.
    let asOf = nowMs - 60_000;
    if (base) asOf = Math.max(asOf, Date.parse(base.as_of));
    history = {
      as_of: new Date(asOf).toISOString(),
      from: new Date(sinceMs).toISOString(),
      claims: [...all.values()],
    };
    return history.claims.map((c) => ({
      number: c.number,
      merged_date: kamchatkaToday(Date.parse(c.merged_at)),
      keys: c.keys,
      unknown: c.unknown,
      by_hand: c.by_hand,
    }));
  };

  for (let page = 1; page <= EDIT_CORE_PAGES; page++) {
    const r = await fetchPage(editsListUrl(page));
    if (typeof r === 'object' && r !== null && 'code' in r) return { code: (r as { code: string }).code };
    try {
      const body = (r as { json: unknown }).json;
      const parsed = claimedFromList(body, sinceMs);
      const items = body as Array<Record<string, unknown>>;
      const claims = new Map(storedClaims(items, sinceMs).map((c) => [c.number, c]));
      for (const it of items) {
        const n = it.number as number;
        // Страницы могли сдвинуться: первая (более свежая) запись важнее.
        if (!recent.has(n)) recent.set(n, claims.get(n) ?? null);
      }
      if (parsed.beforeWindow || parsed.size < PAGE) return finish([]);
      if (base && items.some((it) => Date.parse(it.updated_at as string) < Date.parse(base.as_of))) {
        return finish(base.claims);
      }
    } catch (err) {
      return { code: sqlstateOf(err) === 'нет SQLSTATE' ? 'compute_error' : sqlstateOf(err) };
    }
  }

  // Истории нет либо она слишком старая. Поиск GitHub имеет отдельный лимит
  // (x-ratelimit-resource: search) и не расходует основной лимит Пульса.
  const found = await searchClaims(sinceMs);
  if (!Array.isArray(found)) return found;
  return finish(found);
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

let cache: { at: number; value: PulseEditsRead; retryAt?: number | null } | null = null;
let inflight: Promise<PulseEditsRead> | null = null;

/** Сброс кэша — только для тестов. */
export function resetPulseEditsCache(): void {
  cache = null;
  inflight = null;
  history = null;
  clearPulseGitHubLimit();
}

/** С кэшем 30 минут — и удача, и отказ. */
export async function readPulseEdits(nowMs: number = Date.now()): Promise<PulseEditsRead> {
  const retryDue = cache?.retryAt != null && Date.now() >= cache.retryAt;
  if (!retryDue && cache && nowMs - cache.at >= 0 && nowMs - cache.at < PULSE_GITHUB_CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = fetchPulseEdits(nowMs)
      .then((value) => {
        const limited = value.state === 'failed' && 'code' in value &&
          (value.code === 'github_http_403' || value.code === 'github_http_429');
        cache = { at: nowMs, value, retryAt: pulseRateRetryAt(limited) };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
