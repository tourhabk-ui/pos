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
      return json(id === 0 || id === 4 ? [] : [{ title: 'provider-credits', message: 'нет кредитов xai: провайдер ответил 402' }]);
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
    expect(r).toEqual({ kind: 'spending_limit', since: '2026-12-28', provider: 'xAI' });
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

  it('отметки шагов называют провайдера без чтения аннотаций, пропуски предела не скрывают отказ', async () => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    const skipped = Array.from({ length: 10 }, (_, i) => run(20 + i, 'success', '2027-01-02T00:00:00Z'));
    gh.fetch.mockImplementation(async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/runs')) {
        return json({ workflow_runs: u.searchParams.get('status') === 'success'
          ? [...skipped, run(3, 'success', '2027-01-01T00:00:00Z'), run(2, 'success', '2026-12-31T00:00:00Z')]
          : [] });
      }
      const parts = u.pathname.split('/');
      if (parts[parts.length - 1] !== 'jobs') throw new Error('лишнее чтение: ' + url);
      const id = Number(parts[parts.length - 2]);
      const steps = id >= 20
        ? [{ name: 'Run Claude', conclusion: 'skipped' }]
        : [
          { name: 'Run Claude', conclusion: 'success' },
          { name: 'Пульс: нет кредитов Anthropic', conclusion: id === 3 ? 'success' : 'skipped' },
          { name: 'Пульс: лимит ходов', conclusion: 'skipped' },
        ];
      return json({ jobs: [{ id, name: 'claude', steps }] });
    });
    const { readStepReason, reasonWords } = await import('@/lib/agents/pulse/pulse-loop-reason');
    const r = await readStepReason('claude.yml', 'Run Claude');
    expect(r).toEqual({ kind: 'spending_limit', since: '2027-01-01', provider: 'Anthropic' });
    expect(reasonWords(r!)).toBe('нет кредитов Anthropic с 01.01');
    const { handStepRan } = await import('@/lib/agents/pulse/pulse-github');
    expect(handStepRan({ jobs: [{ steps: [
      { name: 'Run Claude', conclusion: 'success' },
      { name: 'Пульс: нет кредитов Anthropic', conclusion: 'success' },
    ] }] })).toBe(false);
  });

  it('непрочитанные аннотации или список прогонов не выдаются за восстановление', async () => {
    setup();
    const original = gh.fetch.getMockImplementation()!;
    gh.fetch.mockImplementation(async (url: string) => url.includes('/annotations')
      ? new Response('', { status: 403 }) : original(url));
    const { readStepReason, reasonWords } = await import('@/lib/agents/pulse/pulse-loop-reason');
    const r = await readStepReason('claude.yml', 'Run Claude');
    expect(r?.kind).toBe('unreadable');
    expect(reasonWords(r!)).toBe('причину последнего прогона прочитать не удалось');

    vi.resetModules();
    gh.fetch.mockImplementation(async (url: string) => url.includes('status=success')
      ? new Response('', { status: 403 }) : original(url));
    const again = await import('@/lib/agents/pulse/pulse-loop-reason');
    expect((await again.readStepReason('claude.yml', 'Run Claude'))?.kind).toBe('unreadable');
  });

  it('выключатель GitHub останавливает все чтения', async () => {
    vi.stubEnv('VEDAR_PULSE_GITHUB', 'off');
    const { readStepReason } = await import('@/lib/agents/pulse/pulse-loop-reason');
    expect(await readStepReason('claude.yml', 'Run Claude')).toBeNull();
    expect(gh.fetch).not.toHaveBeenCalled();
  });
});
