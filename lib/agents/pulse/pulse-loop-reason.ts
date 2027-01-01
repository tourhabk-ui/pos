/**
 * Настоящая причина на разорванном шаге петли (01.01).
 *
 * По последним успешным и неуспешным прогонам workflow читается причина:
 * аннотации, а для старых прогонов без них — лог работы. Пропущенные прогоны
 * (skipped) не запрашиваются: у руки их большинство, и общий список не дошёл
 * бы до прогонов, где агент работал.
 * Наружу уходят только признак и дата — ни текста лога, ни аннотаций.
 *
 * Не прочиталось — причины нет, шаг остаётся со своими словами.
 * Кэш 30 минут, как у остальных чтений «Пульса»; выключатель общий.
 */
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { kamchatkaToday } from '@/lib/seat-requests/core';

const API = 'https://api.github.com/repos/tourhabk-ui/pos';
const CACHE_MS = 30 * 60_000;
export type StepReason = { kind: StepReasonKind; since: string };
type StepReasonKind = 'spending_limit' | 'max_turns' | 'failed';

export function reasonFromLog(text: string): Exclude<StepReasonKind, 'failed'> | null {
  // Только поля результата модели: в журнале печатается и сам скрипт workflow.
  if (/"api_error_status"\s*:\s*402|"(?:text|result)"\s*:\s*"API Error: 402/.test(text)) return 'spending_limit';
  if (/"subtype"\s*:\s*"error_max_turns"|##\[error\].*Reached maximum number of turns/.test(text)) return 'max_turns';
  return null;
}

type Note = { title?: string | null; message?: string | null; annotation_level?: string };

export function reasonFromNotes(notes: Note[]): Exclude<StepReasonKind, 'failed'> | null {
  if (notes.some((n) => n.title === 'provider-credits')) return 'spending_limit';
  if (notes.some((n) => n.title === 'hand-max-turns'
    || /^Execution failed: Reached maximum number of turns \(\d+\)$/.test(n.message ?? ''))) return 'max_turns';
  return null;
}

export function reasonWords(r: StepReason, provider = 'xAI'): string {
  const [, m, d] = r.since.split('-');
  if (r.kind === 'spending_limit') return `нет кредитов ${provider} с ${d}.${m}`;
  if (r.kind === 'max_turns') return `упёрся в лимит ходов ${d}.${m}, задачу стоит разбить`;
  return `последний рабочий прогон завершился отказом ${d}.${m}`;
}

async function get(url: string, text: boolean): Promise<unknown | null> {
  try {
    const res = await githubFetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return text ? await res.text() : await res.json();
  } catch {
    return null;
  }
}

type Run = { id: number; event: string; conclusion: string; created_at: string };
type Job = { id: number; name: string; steps?: Array<{ name: string; conclusion: string | null }> };

async function listRuns(workflow: string, status: 'success' | 'failure'): Promise<Run[]> {
  const body = await get(`${API}/actions/workflows/${workflow}/runs?status=${status}&per_page=15`, false) as { workflow_runs?: Run[] } | null;
  return Array.isArray(body?.workflow_runs) ? body!.workflow_runs.filter((r) => r && r.event !== 'push') : [];
}

const cache = new Map<string, { at: number; value: Promise<StepReason | null> }>();

export async function readStepReason(workflow: string, stepOrWorked: string | ((runId: number) => Promise<boolean>)): Promise<StepReason | null> {
  if (process.env.VEDAR_PULSE_GITHUB === 'off') return null;
  const stepName = typeof stepOrWorked === 'string' ? stepOrWorked : workflow === 'claude.yml' ? 'Run Claude' : 'Run Claude triage';
  const now = Date.now();
  const hit = cache.get(workflow);
  if (hit && now - hit.at >= 0 && now - hit.at < CACHE_MS) return hit.value;
  const value = readUncached(workflow, stepName).catch(() => null);
  cache.set(workflow, { at: now, value });
  return value;
}

async function readUncached(workflow: string, stepName: string): Promise<StepReason | null> {
  const [ok, failed] = await Promise.all([listRuns(workflow, 'success'), listRuns(workflow, 'failure')]);
  const runs = [...ok, ...failed].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  let found: StepReason | null = null;
  let reads = 0;
  for (const run of runs) {
    if (reads >= 8) break;
    reads++;
    const body = await get(`${API}/actions/runs/${run.id}/jobs?per_page=30`, false) as { jobs?: Job[] } | null;
    if (!Array.isArray(body?.jobs)) break;
    const job = body!.jobs.find((j) => (j.steps ?? []).some((s) => s.name === stepName));
    const step = job?.steps?.find((s) => s.name === stepName);
    if (!job || !step || step.conclusion === 'skipped') {
      if (run.conclusion === 'success') {
        // Ночной разбор без задач завершается успехом и пропускает агента.
        if (workflow === 'issue-triage.yml' && step?.conclusion === 'skipped') break;
        continue;
      }
      if (!found) found = { kind: 'failed', since: kamchatkaToday(Date.parse(run.created_at)) };
      if (found.kind !== 'spending_limit') break;
      continue;
    }
    const rawNotes = await get(`${API}/check-runs/${job.id}/annotations?per_page=100`, false);
    const notes = Array.isArray(rawNotes) ? rawNotes as Note[] : [];
    let kind: StepReasonKind | null = reasonFromNotes(notes);
    if (!kind && run.conclusion === 'success') break;
    if (!kind) {
      const log = await get(`${API}/actions/jobs/${job.id}/logs`, true);
      kind = typeof log === 'string' ? reasonFromLog(log) : null;
    }
    const reason: StepReason = { kind: kind ?? 'failed', since: kamchatkaToday(Date.parse(run.created_at)) };
    if (!found) found = reason;
    // Для нехватки кредитов нужна дата начала серии; для остального — свежий отказ.
    if (found.kind !== 'spending_limit') return found;
    if (reason.kind !== 'spending_limit') break;
    if (reason.since < found.since) found = reason;
  }
  return found;
}

export async function jobStepRan(runId: number, stepName: string): Promise<boolean> {
  const jobs = await get(`${API}/actions/runs/${runId}/jobs?per_page=30`, false) as { jobs?: Job[] } | null;
  return (jobs?.jobs ?? []).some((j) => (j.steps ?? []).some((s) => s.name === stepName && s.conclusion !== 'skipped'));
}
