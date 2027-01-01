/**
 * «Пульс Ведара», этап 2.3: две строки из GitHub — живость петли и очередь
 * владельца.
 *
 *  - `hands` — рука (claude.yml) и ночной разбор задач (issue-triage.yml):
 *    сколько дней без успешного запуска и сколько отказов за 7 дней. Запуски
 *    по push не считаются: работа петли — по задаче, по расписанию или
 *    пересланная как workflow_dispatch. Успех руки — только запуск, в котором
 *    шаг агента выполнился: прогон, остановленный суточным пределом, GitHub
 *    тоже называет `success`, а рука в нём не начинала (25.12: три таких
 *    «успеха» 22.12 скрывали, что настоящий был 16.11).
 *  - `owner_github` — что ждёт владельца: открытые PR от людей и задачи с
 *    меткой `needs-owner`; рядом — черновики, PR ботов, задачи без разбора
 *    (без метки `triaged`) и возраст старших.
 *
 * Рядом — числа для петли самоулучшения (`pulse-loop.ts`, 04.12): те же
 * ответы о руке и ночном разборе по отдельности и ещё один запрос — последние
 * завершённые прогоны проверки защищённых зон (`protected-zones.yml`): сколько
 * из них подряд не запустились (`startup_failure`). Отказ одного ответа гасит
 * только своё число.
 *
 * Только числа: из ответов GitHub читаются `event`, `updated_at`,
 * `created_at`, `conclusion`, `draft`, `user.type`, `labels[].name`, наличие
 * `pull_request`, номер прогона и имена и исходы его шагов. Ни заголовков, ни логинов, ни текстов наружу не уходит.
 *
 * Токен — только `GITHUB_API_TOKEN` через `githubFetch` (пишущий
 * `GITHUB_TOKEN` не берётся). Без токена GitHub даёт 60 запросов в час на
 * адрес; здесь восемь запросов на прочтение (список задач — до трёх страниц,
 * шаги успешных прогонов руки — до восьми, то есть до семнадцати) и кэш модуля
 * 30 минут — и на удачу, и на отказ, «обновить» его не сбрасывает: не больше
 * 34 запросов в час.
 * Отказ одного запроса гасит только свою строку — «нет данных» с кодом, а не
 * ноль. Выключатель — `VEDAR_PULSE_GITHUB=off`: ни одного запроса.
 */
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { pulseGitHubFailure, pulseLimitBlocked, clearPulseGitHubLimit, pulseRateRetryAt } from '@/lib/agents/pulse/pulse-github-limit';
import { providerCreditsMarked, sharePulseGitHubRead, clearSharedPulseGitHubReads } from '@/lib/agents/pulse/pulse-loop-reason';
import type { PulseValue } from '@/lib/agents/pulse/pulse';
import { HAND_RUNS_EMPTY_CODE, type Counted, type GateRead } from '@/lib/agents/pulse/pulse-loop';

const API = 'https://api.github.com/repos/tourhabk-ui/pos';
export const HAND_WORKFLOW = 'claude.yml';
/** Имя шага, в котором работает агент, — как в `claude.yml`. */
export const HAND_STEP = 'Run Claude';
/** Сколько последних успешных прогонов руки проверяется по шагам. */
export const HAND_RUNS_CHECKED = 8;
export const TRIAGE_WORKFLOW = 'issue-triage.yml';
/** Проверка защищённых зон на PR — замок петли самоулучшения. */
export const GATE_WORKFLOW = 'protected-zones.yml';
/** Сколько последних завершённых прогонов проверки зон читается. */
export const GATE_RUNS_READ = 30;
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
/** Числа петли самоулучшения: каждое — само по себе, со своим кодом отказа. */
export interface PulseLoopGitHub {
  /** Дней без успешного запуска руки. */
  hand_days: Counted;
  /** Отказов руки за 7 дней. */
  hand_failed: Counted;
  /** Дней без успешного запуска ночного разбора. */
  triage_days: Counted;
  gate: GateRead;
}
export interface PulseGitHubRead {
  hands: GitHubOutcome;
  owner_github: GitHubOutcome;
  loop: PulseLoopGitHub;
}

/** Ответ GitHub или код отказа. */
type Fetched = { body: unknown } | { code: string };

async function getJson(path: string): Promise<Fetched> {
  const blocked = pulseLimitBlocked(API + path);
  if (blocked) return { code: blocked };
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
  if (!res.ok) return { code: await pulseGitHubFailure(API + path, res) };
  try {
    const body: unknown = await res.json();
    sharePulseGitHubRead(path, body);
    return { body };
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

/**
 * Сколько последних завершённых прогонов подряд не запустились. Ответ —
 * `runs?status=completed`, свежие первыми. Прогонов нет вовсе — `no_runs`:
 * о проверке, которая ни разу не шла, сказать нечего.
 */
export function gateStartupStreak(body: unknown): { streak: number; read: number } {
  const runs = list(record(body).workflow_runs).map(record);
  if (runs.length === 0) fail('no_runs');
  let streak = 0;
  for (const r of runs) {
    if (typeof r.conclusion !== 'string') fail('github_bad_json');
    if (r.conclusion !== 'startup_failure') break;
    streak += 1;
  }
  return { streak, read: runs.length };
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

/** Выполнился ли в прогоне шаг агента. Ответ — `runs/{id}/jobs`. */
export function handStepRan(body: unknown): boolean {
  const jobs = list(record(body).jobs).map(record);
  if (jobs.length === 0) fail('github_bad_json');
  const steps = jobs.flatMap((j) => (Array.isArray(j.steps) ? j.steps.map(record) : []));
  // Пропуск из-за нехватки кредитов завершается зелёным, но успехом агента не считается.
  if (providerCreditsMarked(steps as Array<{ name: string; conclusion: string | null }>)) return false;
  return steps.some((s) => s.name === HAND_STEP && s.conclusion === 'success');
}

/**
 * Из успешных прогонов руки (свежие первыми) оставить последний, где агент
 * работал. Форма ответа та же, что у списка прогонов: дальше его читает
 * `daysSinceSuccess`. Все проверенные пустые, а история длиннее — код
 * `hand_runs_empty`, а не ноль дней.
 */
async function lastWorkedHandRun(fetched: Promise<Fetched>): Promise<Fetched> {
  const r = await fetched;
  if ('code' in r) return r;
  try {
    const b = record(r.body);
    const all = list(b.workflow_runs).map(record);
    const runs = all.filter((run) => run.event !== 'push');
    // Нет ни одного прогона по задаче — исход назовёт `daysSinceSuccess`.
    if (runs.length === 0) return r;
    for (const run of runs.slice(0, HAND_RUNS_CHECKED)) {
      if (typeof run.id !== 'number') fail('github_bad_json');
      const jobs = await getJson(`/actions/runs/${run.id}/jobs?per_page=30`);
      if ('code' in jobs) return jobs;
      if (handStepRan(jobs.body)) return { body: { total_count: 1, workflow_runs: [run] } };
    }
    const whole = typeof b.total_count === 'number' && b.total_count <= all.length && runs.length <= HAND_RUNS_CHECKED;
    return whole ? { body: { total_count: 0, workflow_runs: [] } } : { code: HAND_RUNS_EMPTY_CODE };
  } catch (err) {
    if (err instanceof PulseGitHubError) return { code: err.code };
    console.error('[vedar-pulse] прогоны руки не разобраны', err instanceof Error ? err.name : 'ошибка');
    return { code: 'compute_error' };
  }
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

/** Одно число из одного ответа; отказ запроса или формы — код. */
function single<T>(r: Fetched, build: (body: unknown) => T): T | { code: string } {
  if ('code' in r) return { code: r.code };
  try {
    return build(r.body);
  } catch (err) {
    if (err instanceof PulseGitHubError) return { code: err.code };
    console.error('[vedar-pulse] ответ GitHub не разобран', err instanceof Error ? err.name : 'ошибка');
    return { code: 'compute_error' };
  }
}

/** Прочитать обе строки и числа петли из GitHub без кэша. Не бросает. */
export async function fetchPulseGitHub(nowMs: number): Promise<PulseGitHubRead> {
  if (process.env.VEDAR_PULSE_GITHUB === 'off') {
    const off = { code: 'switched_off' };
    return { hands: off, owner_github: off, loop: { hand_days: off, hand_failed: off, triage_days: off, gate: off } };
  }
  const since = new Date(nowMs - 7 * DAY_MS).toISOString().slice(0, 10);
  const runs = (wf: string, q: string) => getJson(`/actions/workflows/${wf}/runs?${q}`);
  const handOk = lastWorkedHandRun(runs(HAND_WORKFLOW, 'status=success&per_page=30'));
  const handFailed = runs(HAND_WORKFLOW, `status=failure&created=%3E%3D${since}&per_page=${PAGE}`);
  const triageOk = runs(TRIAGE_WORKFLOW, 'status=success&per_page=30');
  const triageFailed = runs(TRIAGE_WORKFLOW, `status=failure&created=%3E%3D${since}&per_page=${PAGE}`);
  const pulls = getJson(`/pulls?state=open&per_page=${PAGE}&sort=created&direction=asc`);
  const issues = fetchIssuePages();
  const gate = runs(GATE_WORKFLOW, `status=completed&per_page=${GATE_RUNS_READ}`);

  const [hands, owner_github] = await Promise.all([
    outcome({ handOk, handFailed, triageOk, triageFailed }, (b) =>
      handsValue({ handOk: b.handOk, handFailed: b.handFailed, triageOk: b.triageOk, triageFailed: b.triageFailed }, nowMs)),
    outcome({ pulls, issues }, (b) => ownerGithubValue({ pulls: b.pulls, issues: b.issues }, nowMs)),
  ]);
  for (const [key, o] of [['hands', hands], ['owner_github', owner_github]] as const) {
    if ('code' in o) console.error('[vedar-pulse] GitHub не прочитан', key, o.code);
  }
  // Те же ответы, уже полученные: новых запросов, кроме прогонов проверки зон, нет.
  const loop: PulseLoopGitHub = {
    hand_days: single(await handOk, (b) => ({ n: daysSinceSuccess(b, nowMs) })),
    hand_failed: single(await handFailed, (b) => ({ n: failuresNotPush(b) })),
    triage_days: single(await triageOk, (b) => ({ n: daysSinceSuccess(b, nowMs) })),
    gate: single(await gate, gateStartupStreak),
  };
  for (const [key, o] of Object.entries(loop)) {
    if ('code' in o) console.error('[vedar-pulse] GitHub не прочитан: петля', key, o.code);
  }
  return { hands, owner_github, loop };
}

let cache: { at: number; value: PulseGitHubRead; retryAt?: number | null } | null = null;
let inflight: Promise<PulseGitHubRead> | null = null;

/** Сброс кэша — только для тестов. */
export function resetPulseGitHubCache(): void {
  clearSharedPulseGitHubReads();
  clearPulseGitHubLimit();
  cache = null;
  inflight = null;
}

/**
 * Обе строки с кэшем 30 минут — и удача, и отказ. «Обновить» его не
 * сбрасывает: лимит GitHub без токена общий с эволюцией.
 */
export async function readPulseGitHub(nowMs: number = Date.now()): Promise<PulseGitHubRead> {
  const retryDue = cache?.retryAt != null && Date.now() >= cache.retryAt;
  if (!retryDue && cache && nowMs - cache.at >= 0 && nowMs - cache.at < PULSE_GITHUB_CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = fetchPulseGitHub(nowMs)
      .then((value) => {
        const limited = [value.hands, value.owner_github, ...Object.values(value.loop)]
          .some((o) => 'code' in o && (o.code === 'github_http_403' || o.code === 'github_http_429'));
        cache = { at: nowMs, value, retryAt: pulseRateRetryAt(limited) };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
