import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gh = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/agents/evo/github-fetch', () => ({ githubFetch: gh.fetch }));

const run = (id: number, conclusion: string, created_at: string) => ({ id, event: 'schedule', conclusion, created_at });
function setup(recovered = false) {
  gh.fetch.mockImplementation(async (url: string) => {
    const u = new URL(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.endsWith('/runs')) {
      if (u.searchParams.get('status') === 'success') {
        return json({ workflow_runs: [...(recovered ? [run(4, 'success', '2027-01-02T00:00:00Z')] : []), run(3, 'success', '2027-01-01T00:00:00Z'), run(0, 'success', '2026-12-27T00:00:00Z')] });
      }
      return json({ workflow_runs: [run(2, 'failure', '2026-12-29T00:00:00Z'), run(1, 'failure', '2026-12-28T00:00:00Z')] });
    }
    const parts = u.pathname.split('/');
    const jobs = parts.indexOf('runs');
    if (parts[parts.length - 1] === 'jobs') {
      return json({ jobs: [{ id: Number(parts[jobs + 1]), name: 'claude', steps: [{ name: 'Run Claude', conclusion: 'success' }] }] });
    }
    const check = parts.indexOf('check-runs');
    if (check >= 0) {
      const id = Number(parts[check + 1]);
      return json(id === 0 || id === 4 ? [] : [{ title: 'provider-credits', message: 'internal detail' }]);
    }
    return new Response('', { status: 403 });
  });
}

beforeEach(() => { vi.resetModules(); gh.fetch.mockReset(); vi.stubEnv('VEDAR_PULSE_GITHUB', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('причина разорванного шага', () => {
  it('находит начало нехватки кредитов и кэширует ответ', async () => {
    setup();
    const { readStepReason, reasonWords } = await import('@/lib/agents/pulse/pulse-loop-reason');
    const r = await readStepReason('claude.yml', 'Run Claude');
    expect(r).toEqual({ kind: 'spending_limit', since: '2026-12-28' });
    expect(reasonWords(r!)).toBe('нет кредитов xAI с 28.12');
    const calls = gh.fetch.mock.calls.length;
    await readStepReason('claude.yml', 'Run Claude');
    expect(gh.fetch.mock.calls.length).toBe(calls);
  });

  it('после успешного прогона причина исчезает', async () => {
    setup(true);
    const { readStepReason } = await import('@/lib/agents/pulse/pulse-loop-reason');
    expect(await readStepReason('claude.yml', 'Run Claude')).toBeNull();
  });

  it('выключатель GitHub останавливает все чтения', async () => {
    vi.stubEnv('VEDAR_PULSE_GITHUB', 'off');
    const { readStepReason } = await import('@/lib/agents/pulse/pulse-loop-reason');
    expect(await readStepReason('claude.yml', 'Run Claude')).toBeNull();
    expect(gh.fetch).not.toHaveBeenCalled();
  });
});
