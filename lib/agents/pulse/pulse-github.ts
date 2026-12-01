/**
 * «Пульс Ведара», этап 2.3: две строки из GitHub — живость петли и очередь
 * владельца.
 *
 *  - `hands` — рука (claude.yml) и ночной разбор задач (issue-triage.yml):
 *    сколько дней без успешного запуска и сколько отказов за 7 дней. Запуски
 *    по push не считаются: работа петли — по задаче, по расписанию или
 *    пересланная как workflow_dispatch.
 *  - `owner_github` — что ждёт владельца: открытые PR от людей и задачи с
 *    меткой `needs-owner`; рядом — черновики, PR ботов, задачи без разбора
 *    (без метки `triaged`) и возраст старших.
 *
 * Только числа: из ответов GitHub читаются `event`, `updated_at`,
 * `created_at`, `draft`, `user.type`, `labels[].name` и наличие
 * `pull_request`. Ни заголовков, ни логинов, ни текстов наружу не уходит.
 *
 * Токен — только `GITHUB_API_TOKEN` через `githubFetch` (пишущий
 * `GITHUB_TOKEN` не берётся). Без токена GitHub даёт 60 запросов в час на
 * адрес; здесь шесть запросов на прочтение (список задач — до трёх страниц,
 * то есть до восьми) и кэш модуля 30 минут — и на удачу, и на отказ,
 * «обновить» его не сбрасывает: не больше 16 запросов в час.
 * Отказ одного запроса гасит только свою строку — «нет данных» с кодом, а не
 * ноль. Выключатель — `VEDAR_PULSE_GITHUB=off`: ни одного запроса.
 */
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import type { PulseValue } from '@/lib/agents/pulse/pulse';

const API = 'https://api.github.com/repos/tourhabk-ui/pos';
export const HAND_WORKFLOW = 'claude.yml';
export const TRIAGE_WORKFLOW = 'issue-triage.yml';
export const GITHUB_TIMEOUT_MS = 5_000;
export const PULSE_GITHUB_CACHE_MS = 30 * 60_000;
const PAGE = 100;
/**
 * Список задач GitHub отдаёт задачи вместе с PR; он читается постранично, не
 * дальше трёх страниц. Три полные страницы — «не уместилось», а не заниженное
 * число.
 */
export const ISSUE_PAGES_MAX = 3;
const DAY_MS = 86_400_000;

export type GitHubOutcome = { value: PulseValue } | { code: string };
export interface PulseGitHubRead {
  hands: GitHubOutcome;
  owner_github: GitHubOutcome;
}

/** Ответ GitHub или код отказа. */
type Fetched = { body: unknown } | { code: string };

async function getJson(path: string): Promise<Fetched> {
  let res: Response;
  try {
    res = await githubFetch(`${API}${path}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return { code: name === 'TimeoutError' || name === 'AbortError' ? 'github_timeout' : 'github_network' };
  }
  if (!res.ok) return { code: `github_http_${res.status}` };
  try {
    return { body: await res.json() };
  } catch {
    return { code: 'github_bad_json' };
  }
}

class PulseGitHubError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const fail = (code: string): never => { throw new PulseGitHubError(code); };

function record(v: unknown): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail('github_bad_json');
  return v as Record<string, unknown>;
}

function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) fail('github_bad_json');
  return v as unknown[];
}

function timeOf(v: unknown): number {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms)) fail('github_bad_json');
  return ms;
}

const daysSince = (nowMs: number, atMs: number): number => Math.max(0, Math.floor((nowMs - atMs) / DAY_MS));

/** Дней с последнего успешного запуска не по push. Ответ — `runs?status=success`. */
export function daysSinceSuccess(body: unknown, nowMs: number): number {
  const b = record(body);
  if (b.total_count === 0) fail('no_success_in_history');
  const runs = list(b.workflow_runs).map(record);
  const run = runs.find((r) => r.event !== 'push');
  if (!run) {
    // Вся история на странице и в ней одни push — успеха петли нет вовсе;
    // на странице не вся история — дальше мог быть успех, число неизвестно.
    const whole = typeof b.total_count === 'number' && b.total_count <= runs.length;
    fail(whole ? 'no_success_in_history' : 'page_full');
  }
  return daysSince(nowMs, timeOf(run!.updated_at));
}

/** Отказов не по push за окно. Ответ — `runs?status=failure&created=>=…`. */
export function failuresNotPush(body: unknown): number {
  const b = record(body);
  const runs = list(b.workflow_runs).map(record);
  if (typeof b.total_count !== 'number' || b.total_count > runs.length) fail('page_full');
  return runs.filter((r) => r.event !== 'push').length;
}

/** Строка `hands` из четырёх ответов. */
export function handsValue(
  r: { handOk: unknown; handFailed: unknown; triageOk: unknown; triageFailed: unknown },
  nowMs: number,
): PulseValue {
  const hand = daysSinceSuccess(r.handOk, nowMs);
  const triage = daysSinceSuccess(r.triageOk, nowMs);
  return {
    primary: Math.max(hand, triage),
    parts: [
      { label: 'рука: дней без успеха', value: hand },
      { label: 'отказов руки за 7 дней', value: failuresNotPush(r.handFailed) },
      { label: 'ночной разбор: дней без успеха', value: triage },
      { label: 'отказов разбора за 7 дней', value: failuresNotPush(r.triageFailed) },
    ],
  };
}

const labelsOf = (item: Record<string, unknown>): string[] =>
  Array.isArray(item.labels)
    ? item.labels.map((l) => (typeof l === 'object' && l !== null ? (l as { name?: unknown }).name : null))
        .filter((n): n is string => typeof n === 'string')
    : [];

/**
 * Строка `owner_github` из списка открытых PR (одна страница) и всех страниц
 * списка задач (`fetchIssuePages`: в нём и PR — они отбрасываются здесь).
 */
export function ownerGithubValue(r: { pulls: unknown; issues: unknown }, nowMs: number): PulseValue {
  const pulls = list(r.pulls).map(record);
  const items = list(r.issues).map(record);
  // Полная страница PR — могли не увидеть остальные: число было бы ниже правды.
  if (pulls.length >= PAGE) fail('page_full');

  const isBot = (p: Record<string, unknown>) =>
    typeof p.user === 'object' && p.user !== null && (p.user as { type?: unknown }).type === 'Bot';
  const human = pulls.filter((p) => !isBot(p));
  const issues = items.filter((i) => !('pull_request' in i));
  const needsOwner = issues.filter((i) => labelsOf(i).includes('needs-owner'));
  const untriaged = issues.filter((i) => !labelsOf(i).includes('triaged'));

  const parts: PulseValue['parts'] = [
    { label: 'PR от людей', value: human.length },
    { label: 'из них черновиков', value: human.filter((p) => p.draft === true).length },
    { label: 'PR от ботов', value: pulls.length - human.length },
    { label: 'задач «нужен владелец»', value: needsOwner.length },
    { label: 'задач без разбора', value: untriaged.length },
  ];
  // Возраст старшего — только если есть хоть один: у пустой очереди возраста нет.
  if (human.length > 0) {
    parts.push({ label: 'старшему PR, дней', value: daysSince(nowMs, Math.min(...human.map((p) => timeOf(p.created_at)))) });
  }
  if (needsOwner.length > 0) {
    parts.push({
      label: 'старшей задаче «нужен владелец», дней',
      value: daysSince(nowMs, Math.min(...needsOwner.map((i) => timeOf(i.created_at)))),
    });
  }
  return { primary: human.length + needsOwner.length, parts };
}

/**
 * Все открытые задачи — страница за страницей, пока страница не окажется
 * неполной. Три полные страницы — «не уместилось».
 */
async function fetchIssuePages(): Promise<Fetched> {
  const all: unknown[] = [];
  for (let page = 1; page <= ISSUE_PAGES_MAX; page++) {
    const r = await getJson(`/issues?state=open&per_page=${PAGE}&page=${page}`);
    if ('code' in r) return r;
    if (!Array.isArray(r.body)) return { code: 'github_bad_json' };
    all.push(...r.body);
    if (r.body.length < PAGE) return { body: all };
  }
  return { code: 'page_full' };
}

/** Посчитать строку; отказ запроса или формы — код, а не исключение. */
async function outcome(fetches: Record<string, Promise<Fetched>>, build: (bodies: Record<string, unknown>) => PulseValue): Promise<GitHubOutcome> {
  const bodies: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(fetches)) {
    const r = await p;
    if ('code' in r) return { code: r.code };
    bodies[k] = r.body;
  }
  try {
    return { value: build(bodies) };
  } catch (err) {
    if (err instanceof PulseGitHubError) return { code: err.code };
    console.error('[vedar-pulse] ответ GitHub не разобран', err instanceof Error ? err.name : 'ошибка');
    return { code: 'compute_error' };
  }
}

/** Прочитать обе строки из GitHub без кэша. Не бросает. */
export async function fetchPulseGitHub(nowMs: number): Promise<PulseGitHubRead> {
  if (process.env.VEDAR_PULSE_GITHUB === 'off') {
    return { hands: { code: 'switched_off' }, owner_github: { code: 'switched_off' } };
  }
  const since = new Date(nowMs - 7 * DAY_MS).toISOString().slice(0, 10);
  const runs = (wf: string, q: string) => getJson(`/actions/workflows/${wf}/runs?${q}`);
  const handOk = runs(HAND_WORKFLOW, 'status=success&per_page=30');
  const handFailed = runs(HAND_WORKFLOW, `status=failure&created=%3E%3D${since}&per_page=${PAGE}`);
  const triageOk = runs(TRIAGE_WORKFLOW, 'status=success&per_page=30');
  const triageFailed = runs(TRIAGE_WORKFLOW, `status=failure&created=%3E%3D${since}&per_page=${PAGE}`);
  const pulls = getJson(`/pulls?state=open&per_page=${PAGE}&sort=created&direction=asc`);
  const issues = fetchIssuePages();

  const [hands, owner_github] = await Promise.all([
    outcome({ handOk, handFailed, triageOk, triageFailed }, (b) =>
      handsValue({ handOk: b.handOk, handFailed: b.handFailed, triageOk: b.triageOk, triageFailed: b.triageFailed }, nowMs)),
    outcome({ pulls, issues }, (b) => ownerGithubValue({ pulls: b.pulls, issues: b.issues }, nowMs)),
  ]);
  for (const [key, o] of [['hands', hands], ['owner_github', owner_github]] as const) {
    if ('code' in o) console.error('[vedar-pulse] GitHub не прочитан', key, o.code);
  }
  return { hands, owner_github };
}

let cache: { at: number; value: PulseGitHubRead } | null = null;
let inflight: Promise<PulseGitHubRead> | null = null;

/** Сброс кэша — только для тестов. */
export function resetPulseGitHubCache(): void {
  cache = null;
  inflight = null;
}

/**
 * Обе строки с кэшем 30 минут — и удача, и отказ. «Обновить» его не
 * сбрасывает: лимит GitHub без токена общий с эволюцией.
 */
export async function readPulseGitHub(nowMs: number = Date.now()): Promise<PulseGitHubRead> {
  if (cache && nowMs - cache.at >= 0 && nowMs - cache.at < PULSE_GITHUB_CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = fetchPulseGitHub(nowMs)
      .then((value) => {
        cache = { at: nowMs, value };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
