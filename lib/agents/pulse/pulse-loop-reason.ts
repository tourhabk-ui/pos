/**
 * Настоящая причина на разорванном шаге петли (01.01).
 *
 * Шаг «Заводит дело» или «Берёт рука» говорит «без успешного запуска N дн.»,
 * но не почему. Здесь по последним завершённым прогонам workflow читается
 * причина: лог упавшей работы ищется на 402 / spending-limit («нет кредитов
 * xAI с ДД.ММ») или на лимит ходов. Ничего из лога наружу не уходит, кроме
 * этих двух признаков и даты.
 *
 * Не прочиталось — причины нет, шаг остаётся со своими словами.
 */
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { kamchatkaToday } from '@/lib/seat-requests/core';

const API = 'https://api.github.com/repos/tourhabk-ui/pos';
export type StepReason = { kind: 'spending_limit' | 'max_turns'; since: string };

export function reasonFromLog(text: string): StepReason['kind'] | null {
  if (/spending-limit|API Error: 402|"api_error_status":\s*402/.test(text)) return 'spending_limit';
  if (/maximum number of turns/i.test(text)) return 'max_turns';
  return null;
}

export function reasonWords(r: StepReason, provider = 'xAI'): string {
  const [, m, d] = r.since.split('-');
  if (r.kind === 'spending_limit') return `нет кредитов ${provider} с ${d}.${m}`;
  return `рука упёрлась в лимит ходов ${d}.${m}`;
}

const ddmmDate = (iso: string) => kamchatkaToday(Date.parse(iso));

async function getJson(url: string): Promise<unknown | null> {
  try {
    const res = await githubFetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getText(url: string): Promise<string | null> {
  try {
    const res = await githubFetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

type Run = { id: number; event: string; conclusion: string; created_at: string };

/**
 * Причина по workflow: идём от свежих завершённых прогонов (без push) назад,
 * пропуская прогоны, где агент не работал (`worked`), до первого успеха.
 * Причина — у самого раннего неуспешного прогона этой серии; если причины
 * разные, берётся причина самого свежего неуспешного.
 */
export async function readStepReason(
  workflow: string,
  worked: (runId: number) => Promise<boolean>,
): Promise<StepReason | null> {
  const body = await getJson(`${API}/actions/workflows/${workflow}/runs?status=completed&per_page=30`);
  const runs = (body && typeof body === 'object' && Array.isArray((body as { workflow_runs?: unknown }).workflow_runs)
    ? (body as { workflow_runs: Run[] }).workflow_runs : []).filter((r) => r && r.event !== 'push');
  let newest: StepReason | null = null;
  let earliest: StepReason | null = null;
  for (const run of runs.slice(0, 15)) {
    if (!(await worked(run.id))) continue;
    // Пропуск из-за кредитов завершается успехом (не красный), но работа не сделана.
    const blocked = run.conclusion === 'success' ? await creditsSkipped(run.id) : false;
    if (run.conclusion === 'success' && !blocked) break;
    if (run.conclusion === 'success' && blocked) {
      const reason = { kind: 'spending_limit' as const, since: ddmmDate(run.created_at) };
      if (!newest) newest = reason;
      earliest = reason;
      continue;
    }
    if (run.conclusion !== 'failure') continue;
    const jobs = await getJson(`${API}/actions/runs/${run.id}/jobs?per_page=30`);
    const list = jobs && typeof jobs === 'object' && Array.isArray((jobs as { jobs?: unknown }).jobs)
      ? (jobs as { jobs: Array<{ id: number; conclusion: string }> }).jobs : [];
    let kind: StepReason['kind'] | null = null;
    for (const j of list) {
      const log = await getText(`${API}/actions/jobs/${j.id}/logs`);
      if (log) kind = reasonFromLog(log);
      if (kind) break;
      const notes = await getJson(`${API}/check-runs/${j.id}/annotations?per_page=50`);
      if (Array.isArray(notes)) {
        const text = notes.map((n) => `${(n as { title?: string }).title ?? ''} ${(n as { message?: string }).message ?? ''}`).join('\n');
        if (/provider-credits/.test(text)) kind = 'spending_limit';
        else if (/hand-max-turns/.test(text)) kind = 'max_turns';
      }
      if (kind) break;
    }
    if (!kind) continue;
    const reason = { kind, since: ddmmDate(run.created_at) };
    if (!newest) newest = reason;
    earliest = reason;
  }
  if (!newest || !earliest) return null;
  return earliest.kind === newest.kind ? earliest : newest;
}

async function creditsSkipped(runId: number): Promise<boolean> {
  const jobs = await getJson(`${API}/actions/runs/${runId}/jobs?per_page=30`);
  const list = jobs && typeof jobs === 'object' && Array.isArray((jobs as { jobs?: unknown }).jobs)
    ? (jobs as { jobs: Array<{ id: number }> }).jobs : [];
  for (const j of list) {
    const notes = await getJson(`${API}/check-runs/${j.id}/annotations?per_page=50`);
    if (Array.isArray(notes) && notes.some((n) => /provider-credits/.test(String((n as { title?: string }).title ?? '')))) return true;
  }
  return false;
}

export async function jobStepRan(runId: number, stepName: string): Promise<boolean> {
  const jobs = await getJson(`${API}/actions/runs/${runId}/jobs?per_page=30`);
  const list = jobs && typeof jobs === 'object' && Array.isArray((jobs as { jobs?: unknown }).jobs)
    ? (jobs as { jobs: Array<{ steps?: Array<{ name: string; conclusion: string }> }> }).jobs : [];
  return list.some((j) => (j.steps ?? []).some((s) => s.name === stepName && s.conclusion !== 'skipped'));
}
