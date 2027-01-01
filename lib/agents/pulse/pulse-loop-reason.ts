/**
 * Настоящая причина на разорванном шаге петли (01.01).
 *
 * Новые прогоны записывают причину отдельным шагом: её видно из списка шагов.
 * Для старых прогонов читаются аннотации и итоговый результат в логе.
 * Наружу уходят только признак, провайдер из списка и дата.
 * Кэш 30 минут, как у остальных чтений «Пульса»; выключатель общий.
 */
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { pulseGitHubFailure, pulseLimitBlocked } from '@/lib/agents/pulse/pulse-github-limit';
import { kamchatkaToday } from '@/lib/seat-requests/core';

const API = 'https://api.github.com/repos/tourhabk-ui/pos';
const CACHE_MS = 30 * 60_000;
const PREFIX = 'Пульс: нет кредитов ';
const TURNS_STEP = 'Пульс: лимит ходов';
const PROVIDERS: Readonly<Record<string, string>> = {
  xai: 'xAI', xAI: 'xAI', anthropic: 'Anthropic', Anthropic: 'Anthropic',
  openrouter: 'OpenRouter', OpenRouter: 'OpenRouter', 'провайдера': 'провайдера',
};

type StepReasonKind = 'spending_limit' | 'max_turns' | 'failed' | 'unreadable';
export type StepReason = { kind: StepReasonKind; since: string; provider?: string; earlier?: boolean };
type Specific = Exclude<StepReasonKind, 'failed' | 'unreadable'>;
type Step = { name: string; conclusion: string | null };

export function providerCreditsMarked(steps: Step[]): boolean {
  return steps.some((s) => s.name.startsWith(PREFIX) && s.conclusion === 'success');
}

export function reasonFromLog(text: string): Specific | null {
  // Только последний итоговый объект перед строкой сохранения файла выполнения.
  // Текст задач, вывод инструментов и сам скрипт workflow не читаются.
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^.*?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/, ''));
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^Log saved to \/\S+claude-execution-output\.json\s*$/.test(lines[i]!)) { end = i; break; }
  }
  if (end < 1) return null;
  let close = end - 1;
  while (close >= 0 && lines[close]!.trim() === '') close--;
  if (close < 0 || lines[close] !== '}') return null;
  let start = close - 1;
  while (start >= 0 && lines[start] !== '{') start--;
  if (start < 0) return null;
  try {
    const r = JSON.parse(lines.slice(start, close + 1).join('\n')) as Record<string, unknown>;
    if (r.type !== 'result' || r.is_error !== true) return null;
    if (r.subtype === 'error_max_turns') return 'max_turns';
    if (r.api_error_status === 402 || (typeof r.result === 'string' && /^API Error: 402\b/.test(r.result))) return 'spending_limit';
    return null;
  } catch {
    return null;
  }
}

type Note = { title?: string | null; message?: string | null; annotation_level?: string };

export function reasonFromNotes(notes: Note[]): Specific | null {
  if (notes.some((n) => n.title === 'provider-credits')) return 'spending_limit';
  if (notes.some((n) => n.title === 'hand-max-turns'
    || /^Execution failed: Reached maximum number of turns \(\d+\)$/.test(n.message ?? ''))) return 'max_turns';
  return null;
}

function providerName(name: string | undefined): string {
  return name && Object.prototype.hasOwnProperty.call(PROVIDERS, name) ? PROVIDERS[name]! : 'провайдера';
}

export function reasonWords(r: StepReason, provider = r.provider ?? 'xAI'): string {
  if (r.kind === 'unreadable') return 'причину последнего прогона прочитать не удалось';
  const [, m, d] = r.since.split('-');
  if (r.kind === 'spending_limit') return 'нет кредитов ' + provider + ' с ' + d + '.' + m + (r.earlier ? ' или раньше' : '');
  if (r.kind === 'max_turns') return 'упёрся в лимит ходов ' + d + '.' + m + ', задачу стоит разбить';
  return 'последний рабочий прогон завершился отказом ' + d + '.' + m;
}

// Ответы, которые уже прочитал общий «Пульс»: второй раз GitHub не спрашиваем.
const shared = new Map<string, { at: number; body: unknown }>();

export function sharePulseGitHubRead(path: string, body: unknown): void {
  if (!/\/actions\/(?:workflows\/(?:claude\.yml|issue-triage\.yml)\/runs|runs\/\d+\/jobs)/.test(path)) return;
  if (shared.size >= 200 && !shared.has(path)) {
    const first = shared.keys().next().value;
    if (first !== undefined) shared.delete(first);
  }
  shared.set(path, { at: Date.now(), body });
}

export function clearSharedPulseGitHubReads(): void {
  shared.clear();
}

async function get(url: string, text = false): Promise<unknown | null> {
  if (!text && url.startsWith(API)) {
    const hit = shared.get(url.slice(API.length));
    if (hit && Date.now() - hit.at >= 0 && Date.now() - hit.at < CACHE_MS) return hit.body;
  }
  if (pulseLimitBlocked(url)) return null;
  try {
    const res = await githubFetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) {
      await pulseGitHubFailure(url, res);
      return null;
    }
    return text ? await res.text() : await res.json();
  } catch {
    return null;
  }
}

type Run = { id: number; event: string; conclusion: string; created_at: string; updated_at?: string; run_attempt?: number };
type Job = { id: number; name: string; steps?: Step[] };
type Read = { type: 'idle' } | { type: 'unknown' } | { type: 'done'; kind: StepReasonKind | null; provider?: string };

const cache = new Map<string, { at: number; value: Promise<StepReason | null> }>();
const runCache = new Map<string, Read>();

function remember(key: string, value: Read): Read {
  if (value.type !== 'unknown') {
    if (runCache.size >= 200) {
      const first = runCache.keys().next().value;
      if (first !== undefined) runCache.delete(first);
    }
    runCache.set(key, value);
  }
  return value;
}

async function readRun(run: Run, stepName: string): Promise<Read> {
  const key = run.id + ':' + (run.run_attempt ?? 1) + ':' + (run.updated_at ?? '') + ':' + stepName;
  const cached = runCache.get(key);
  if (cached) return cached;
  const body = await get(API + '/actions/runs/' + run.id + '/jobs?per_page=30') as { jobs?: Job[] } | null;
  if (!Array.isArray(body?.jobs)) return { type: 'unknown' };
  const job = body!.jobs.find((j) => (j.steps ?? []).some((s) => s.name === stepName));
  const steps = job?.steps ?? [];
  const step = steps.find((s) => s.name === stepName);
  if (!job || !step || step.conclusion === 'skipped') {
    return remember(key, run.conclusion === 'success'
      ? { type: 'idle' }
      : { type: 'done', kind: 'failed' });
  }
  const marker = steps.find((s) => s.name.startsWith(PREFIX) && s.conclusion === 'success');
  if (marker) return remember(key, { type: 'done', kind: 'spending_limit', provider: providerName(marker.name.slice(PREFIX.length)) });
  if (steps.some((s) => s.name === TURNS_STEP && s.conclusion === 'success')) {
    return remember(key, { type: 'done', kind: 'max_turns' });
  }
  if (steps.some((s) => s.name === TURNS_STEP)) {
    return remember(key, { type: 'done', kind: run.conclusion === 'success' ? null : 'failed' });
  }

  // Прогоны до появления шагов-отметок.
  const rawNotes = await get(API + '/check-runs/' + job.id + '/annotations?per_page=100');
  if (!Array.isArray(rawNotes)) return { type: 'unknown' };
  const notes = rawNotes as Note[];
  let kind: StepReasonKind | null = reasonFromNotes(notes);
  if (!kind && run.conclusion !== 'success') {
    const log = await get(API + '/actions/jobs/' + job.id + '/logs', true);
    kind = typeof log === 'string' ? reasonFromLog(log) : null;
    kind = kind ?? 'failed';
  }
  if (kind === 'spending_limit') {
    const note = notes.find((n) => n.title === 'provider-credits');
    const match = note?.message?.match(/^нет кредитов ([^:]+):/);
    // Старые логи xAI — единственный известный исторический случай без аннотации.
    return remember(key, { type: 'done', kind, provider: note ? providerName(match?.[1]) : 'xAI' });
  }
  return remember(key, { type: 'done', kind });
}

async function listRuns(workflow: string, status: 'success' | 'failure'): Promise<Run[] | null> {
  const body = await get(API + '/actions/workflows/' + workflow + '/runs?status=' + status + '&per_page=30') as { workflow_runs?: Run[] } | null;
  return Array.isArray(body?.workflow_runs) ? body!.workflow_runs.filter((r) => r && r.event !== 'push') : null;
}

const unknown = (): StepReason => ({ kind: 'unreadable', since: '' });

async function readUncached(workflow: string, stepName: string): Promise<StepReason | null> {
  const [ok, failed] = await Promise.all([listRuns(workflow, 'success'), listRuns(workflow, 'failure')]);
  if (!ok || !failed) return unknown();
  const runs = [...ok, ...failed].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  let found: StepReason | null = null;
  let reads = 0;
  for (const run of runs) {
    if (reads >= 30) return found ? { ...found, earlier: true } : unknown();
    reads++;
    const r = await readRun(run, stepName);
    if (r.type === 'unknown') return found ? { ...found, earlier: true } : unknown();
    if (r.type === 'idle') {
      // Успешный ночной разбор без задач завершает серию отказов.
      if (workflow === 'issue-triage.yml') return found;
      continue; // Руку остановил суточный предел: агент не работал.
    }
    if (!r.kind) return found;
    const reason: StepReason = { kind: r.kind, since: kamchatkaToday(Date.parse(run.created_at)), ...(r.provider ? { provider: r.provider } : {}) };
    if (!found) found = reason;
    if (found.kind !== 'spending_limit') return found;
    if (reason.kind !== 'spending_limit' || reason.provider !== found.provider) return found;
    if (reason.since < found.since) found = reason;
  }
  return found ? { ...found, earlier: true } : null;
}

export async function readStepReason(workflow: string, stepOrWorked: string | ((runId: number) => Promise<boolean>)): Promise<StepReason | null> {
  if (process.env.VEDAR_PULSE_GITHUB === 'off') return null;
  const stepName = typeof stepOrWorked === 'string' ? stepOrWorked : workflow === 'claude.yml' ? 'Run Claude' : 'Run Claude triage';
  const now = Date.now();
  const hit = cache.get(workflow);
  if (hit && now - hit.at >= 0 && now - hit.at < CACHE_MS) {
    // Отказ чтения перечитывается через 5 минут.
    if (now - hit.at < 5 * 60_000) return hit.value;
    const previous = await hit.value;
    if (previous?.kind !== 'unreadable') return hit.value;
  }
  const value = readUncached(workflow, stepName).catch(() => unknown());
  cache.set(workflow, { at: now, value });
  return value;
}
