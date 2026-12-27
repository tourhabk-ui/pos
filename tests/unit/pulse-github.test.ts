// @vitest-environment node
/**
 * «Пульс Ведара», этап 2.3: строки из GitHub (`lib/agents/pulse/pulse-github.ts`).
 *
 * Держится: запуски по push не в счёт; дни — целые вниз; главное число руки —
 * худшее из двух; пустая история и полная страница — «нет данных» с кодом, а
 * не ноль; боты, черновики и PR в списке задач; отказ одного запроса гасит
 * только свою строку; кэш 30 минут и на удачу, и на отказ; выключатель не
 * делает ни одного запроса; логины и заголовки наружу не уходят.
 * Числа петли самоулучшения (04.12): рука и ночной разбор по отдельности и
 * серия незапустившихся прогонов проверки защищённых зон — каждое со своим
 * кодом отказа.
 * GitHub подменён — в сеть тест не ходит.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

const ghFetch = vi.fn();
vi.mock('@/lib/agents/evo/github-fetch', () => ({
  githubFetch: (...a: unknown[]) => ghFetch(...a),
}));

import {
  HAND_RUNS_CHECKED,
  HAND_STEP,
  HAND_WORKFLOW,
  PULSE_GITHUB_CACHE_MS,
  daysSinceSuccess,
  failuresNotPush,
  fetchPulseGitHub,
  gateStartupStreak,
  handsValue,
  ownerGithubValue,
  readPulseGitHub,
  resetPulseGitHubCache,
} from '@/lib/agents/pulse/pulse-github';
import { failureWords } from '@/lib/agents/pulse/pulse';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const ago = (days: number, hours = 0) => new Date(NOW - days * 86_400_000 - hours * 3_600_000).toISOString();
const json = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
const codeOf = (fn: () => unknown): string | null => {
  try { fn(); return null; } catch (e) { return (e as { code?: string }).code ?? 'бросило без кода'; }
};

const ok = (runs: Array<{ id?: number; event: string; updated_at: string }>, total = runs.length) => ({ total_count: total, workflow_runs: runs });

beforeEach(() => {
  ghFetch.mockReset();
  resetPulseGitHubCache();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('рука и ночной разбор', () => {
  it('запуск по push не в счёт: последний успех по push вчера, по расписанию — 12 дней назад → 12', () => {
    const body = ok([{ event: 'push', updated_at: ago(1) }, { event: 'schedule', updated_at: ago(12) }], 30);
    expect(daysSinceSuccess(body, NOW)).toBe(12);
  });

  it('дни — целые вниз: 13 дней 23 часа → 13', () => {
    expect(daysSinceSuccess(ok([{ event: 'issues', updated_at: ago(13, 23) }]), NOW)).toBe(13);
  });

  it('главное число — худшее из двух; части называют обе', () => {
    const v = handsValue({
      handOk: ok([{ event: 'issues', updated_at: ago(2) }]),
      handFailed: { total_count: 3, workflow_runs: [{ event: 'issues' }, { event: 'push' }, { event: 'workflow_dispatch' }] },
      triageOk: ok([{ event: 'schedule', updated_at: ago(14) }]),
      triageFailed: { total_count: 0, workflow_runs: [] },
    }, NOW);
    expect(v.primary).toBe(14);
    expect(v.parts).toEqual([
      { label: 'рука: дней без успеха', value: 2 },
      { label: 'отказов руки за 7 дней', value: 2 },
      { label: 'ночной разбор: дней без успеха', value: 14 },
      { label: 'отказов разбора за 7 дней', value: 0 },
    ]);
  });

  it('успехов в истории нет — свой код; на странице одни push — «не уместилось», а не ноль дней', () => {
    expect(codeOf(() => daysSinceSuccess(ok([], 0), NOW))).toBe('no_success_in_history');
    expect(codeOf(() => daysSinceSuccess(ok([{ event: 'push', updated_at: ago(0) }], 40), NOW))).toBe('page_full');
  });

  it('вся история на странице и в ней одни push — «успехов нет», а не «не уместилось» (Bugbot #4010)', () => {
    const whole = ok([{ event: 'push', updated_at: ago(0) }, { event: 'push', updated_at: ago(3) }], 2);
    expect(codeOf(() => daysSinceSuccess(whole, NOW))).toBe('no_success_in_history');
  });

  it('отказов больше страницы — «не уместилось»; не тот ответ — «не разобрался»', () => {
    expect(codeOf(() => failuresNotPush({ total_count: 150, workflow_runs: [{ event: 'issues' }] }))).toBe('page_full');
    expect(codeOf(() => failuresNotPush({ workflow_runs: [] }))).toBe('page_full');
    expect(codeOf(() => daysSinceSuccess([], NOW))).toBe('github_bad_json');
    expect(codeOf(() => daysSinceSuccess(ok([{ event: 'issues', updated_at: 'вчера' }]), NOW))).toBe('github_bad_json');
  });
});

describe('ждёт владельца', () => {
  it('PR людей и задачи «нужен владелец»; боты, черновики, PR в списке задач, задачи без разбора', () => {
    const v = ownerGithubValue({
      pulls: [
        { user: { type: 'User' }, draft: false, created_at: ago(43) },
        { user: { type: 'User' }, draft: true, created_at: ago(3) },
        { user: { type: 'Bot' }, draft: false, created_at: ago(90) },
      ],
      issues: [
        { labels: [{ name: 'needs-owner' }, { name: 'triaged' }], created_at: ago(94) },
        { labels: [], created_at: ago(5) },
        { labels: [{ name: 'needs-owner' }], created_at: ago(1), pull_request: {} },
      ],
    }, NOW);
    expect(v.primary).toBe(3);
    expect(v.parts).toEqual([
      { label: 'PR от людей', value: 2 },
      { label: 'из них черновиков', value: 1 },
      { label: 'PR от ботов', value: 1 },
      { label: 'задач «нужен владелец»', value: 1 },
      { label: 'задач без разбора', value: 1 },
      { label: 'старшему PR, дней', value: 43 },
      { label: 'старшей задаче «нужен владелец», дней', value: 94 },
    ]);
  });

  it('пустая очередь — 0, и возраста у неё нет', () => {
    const v = ownerGithubValue({ pulls: [], issues: [] }, NOW);
    expect(v.primary).toBe(0);
    expect(v.parts.map((p) => p.label)).not.toContain('старшему PR, дней');
    expect(v.parts.map((p) => p.label)).not.toContain('старшей задаче «нужен владелец», дней');
  });

  it('сто PR — страница полная: «не уместилось», а не заниженное число', () => {
    const many = Array.from({ length: 100 }, () => ({ labels: [], created_at: ago(1), user: { type: 'User' } }));
    expect(codeOf(() => ownerGithubValue({ pulls: many, issues: [] }, NOW))).toBe('page_full');
  });
});

const jobsWith = (conclusion: string) => ({ total_count: 2, jobs: [
  { name: 'claude', steps: [{ name: 'Суточный предел запусков руки', conclusion: 'success' }, { name: HAND_STEP, conclusion }] },
  { name: 'usage-books', steps: [] },
] });
const worked = jobsWith('success');
const capped = jobsWith('skipped');

/** Ответы GitHub по адресу; в них есть логины и заголовки — наружу они не должны уйти. */
function github(over: Partial<Record<'runsOk' | 'runsFailed' | 'pulls' | 'issues' | 'gate' | 'jobs', (url: string) => Promise<Response>>> = {}) {
  ghFetch.mockImplementation(async (url: string) => {
    if (url.includes('/jobs?')) return over.jobs ? over.jobs(url) : json(worked);
    if (url.includes('/runs?status=completed')) {
      return over.gate ? over.gate(url) : json({ total_count: 2500, workflow_runs: [{ conclusion: 'success' }, { conclusion: 'startup_failure' }] });
    }
    if (url.includes('/runs?status=success')) {
      return over.runsOk ? over.runsOk(url) : json(ok([{ id: 1, event: 'issues', updated_at: ago(2) }], 9));
    }
    if (url.includes('/runs?status=failure')) {
      return over.runsFailed ? over.runsFailed(url) : json({ total_count: 1, workflow_runs: [{ event: 'issues', actor: { login: 'login-v-otvete' } }] });
    }
    if (url.includes('/pulls?')) {
      return over.pulls ? over.pulls(url) : json([{ user: { type: 'User', login: 'login-v-otvete' }, draft: false, created_at: ago(4), title: 'Заголовок из GitHub' }]);
    }
    if (url.includes('/issues?')) {
      return over.issues ? over.issues(url) : json([{ labels: [{ name: 'needs-owner' }], created_at: ago(9), title: 'Заголовок из GitHub', body: 'текст задачи' }]);
    }
    return json({ message: 'Not Found' }, 404);
  });
}

describe('чтение из GitHub', () => {
  it('восемь запросов к репозиторию, с заголовком API и тайм-аутом; наружу — только числа', async () => {
    github();
    const r = await fetchPulseGitHub(NOW);
    expect(ghFetch).toHaveBeenCalledTimes(8);
    for (const [url, init] of ghFetch.mock.calls as Array<[string, RequestInit]>) {
      expect(url.startsWith('https://api.github.com/repos/tourhabk-ui/pos/')).toBe(true);
      expect(new Headers(init.headers).get('Accept')).toBe('application/vnd.github+json');
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
    const urls = ghFetch.mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes('/actions/workflows/claude.yml/'))).toHaveLength(2);
    expect(urls.filter((u) => u.includes('/actions/workflows/issue-triage.yml/'))).toHaveLength(2);
    expect(urls.filter((u) => u.includes('/actions/workflows/protected-zones.yml/runs?status=completed&per_page=30'))).toHaveLength(1);
    // Окно отказов — 7 суток до «сейчас».
    expect(urls.some((u) => u.includes('created=%3E%3D2026-11-23'))).toBe(true);
    expect(r.hands).toMatchObject({ value: { primary: 2 } });
    expect(r.owner_github).toMatchObject({ value: { primary: 2 } });
    expect(JSON.stringify(r)).not.toMatch(/login-v-otvete|Заголовок из GitHub|текст задачи/);
  });

  for (const [name, reply, code] of [
    ['403', async () => json({ message: 'API rate limit exceeded' }, 403), 'github_http_403'],
    ['тайм-аут', async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); }, 'github_timeout'],
    ['сеть', async () => { throw new TypeError('fetch failed'); }, 'github_network'],
    ['не JSON', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } }) as unknown as Response, 'github_bad_json'],
  ] as const) {
    it(`отказ списка PR (${name}) — «нет данных» только у своей строки; рука цела`, async () => {
      github({ pulls: reply as () => Promise<Response> });
      const r = await fetchPulseGitHub(NOW);
      expect(r.owner_github).toEqual({ code });
      expect(r.hands).toMatchObject({ value: { primary: 2 } });
      expect(failureWords(code)).not.toMatch(/^не прочитан \(/);
    });
  }

  it('список задач читается по страницам: PR в нём не съедают место задач (Bugbot #4010)', async () => {
    // Страница 1 — 90 PR и 10 задач (ровно сто), страница 2 — ещё 5 задач «нужен владелец».
    const pr = { pull_request: {}, labels: [], created_at: ago(1) };
    const issue = (owner: boolean) => ({ labels: owner ? [{ name: 'needs-owner' }] : [{ name: 'triaged' }], created_at: ago(2) });
    const page1 = [...Array.from({ length: 90 }, () => pr), ...Array.from({ length: 10 }, () => issue(false))];
    const page2 = Array.from({ length: 5 }, () => issue(true));
    github({ issues: async () => json([]) });
    ghFetch.mockImplementation(async (url: string) => {
      if (url.includes('/issues?')) {
        const page = Number(/[?&]page=(\d+)/.exec(url)?.[1]);
        return json(page === 1 ? page1 : page === 2 ? page2 : []);
      }
      if (url.includes('/pulls?')) return json([]);
      if (url.includes('/runs?status=success')) return json(ok([{ id: 1, event: 'issues', updated_at: ago(2) }], 9));
      return json({ total_count: 0, workflow_runs: [] });
    });
    const r = await fetchPulseGitHub(NOW);
    expect(r.owner_github).toMatchObject({ value: { primary: 5 } });
    const v = (r.owner_github as { value: { parts: Array<{ label: string; value: number }> } }).value;
    expect(v.parts.find((p) => p.label === 'задач «нужен владелец»')?.value).toBe(5);
    expect(ghFetch.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/issues?'))).toHaveLength(2);
  });

  it('три полные страницы задач — «не уместилось», четвёртую не спрашиваем', async () => {
    const full = Array.from({ length: 100 }, () => ({ labels: [], created_at: ago(1) }));
    ghFetch.mockImplementation(async (url: string) => {
      if (url.includes('/issues?')) return json(full);
      if (url.includes('/pulls?')) return json([]);
      if (url.includes('/runs?status=success')) return json(ok([{ id: 1, event: 'issues', updated_at: ago(2) }], 9));
      return json({ total_count: 0, workflow_runs: [] });
    });
    const r = await fetchPulseGitHub(NOW);
    expect(r.owner_github).toEqual({ code: 'page_full' });
    expect(ghFetch.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/issues?'))).toHaveLength(3);
  });

  it('у кода http — номер ответа словами', () => {
    expect(failureWords('github_http_403')).toBe('GitHub отказал (403)');
    expect(failureWords('github_http_502')).toBe('GitHub отказал (502)');
  });

  it('выключатель VEDAR_PULSE_GITHUB=off — ни одного запроса, обе строки с кодом', async () => {
    vi.stubEnv('VEDAR_PULSE_GITHUB', 'off');
    github();
    const r = await fetchPulseGitHub(NOW);
    expect(ghFetch).not.toHaveBeenCalled();
    const off = { code: 'switched_off' };
    expect(r).toEqual({ hands: off, owner_github: off, loop: { hand_days: off, hand_failed: off, triage_days: off, gate: off } });
  });

  it('кэш 30 минут — и на удачу, и на отказ; после — заново', async () => {
    expect(PULSE_GITHUB_CACHE_MS).toBe(30 * 60_000);
    github({ pulls: async () => json({}, 403) });
    await readPulseGitHub(NOW);
    expect(ghFetch).toHaveBeenCalledTimes(8);
    const again = await readPulseGitHub(NOW + 29 * 60_000);
    expect(again.owner_github).toEqual({ code: 'github_http_403' });
    expect(ghFetch).toHaveBeenCalledTimes(8);
    await readPulseGitHub(NOW + 30 * 60_000);
    expect(ghFetch).toHaveBeenCalledTimes(16);
  });

  it('модуль не берёт пишущий токен (запрет)', () => {
    const src = readFileSync(join(process.cwd(), 'lib/agents/pulse/pulse-github.ts'), 'utf-8')
      .split('\n').filter((l) => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join('\n');
    expect(src).not.toMatch(/GITHUB_TOKEN|process\.env\.GITHUB_API_TOKEN/);
  });
});

describe('числа петли самоулучшения', () => {
  const runs = (...conclusions: Array<string | null>) => ({ total_count: 2500, workflow_runs: conclusions.map((conclusion) => ({ conclusion })) });

  it('серия считается от свежего прогона до первого запустившегося', () => {
    expect(gateStartupStreak(runs('startup_failure', 'startup_failure', 'failure', 'startup_failure'))).toEqual({ streak: 2, read: 4 });
    expect(gateStartupStreak(runs('success', 'startup_failure'))).toEqual({ streak: 0, read: 2 });
  });

  it('красный прогон проверки зон — она запустилась: это не серия', () => {
    expect(gateStartupStreak(runs('failure', 'failure', 'failure'))).toEqual({ streak: 0, read: 3 });
  });

  it('все прочитанные не запустились — серия равна прочитанному', () => {
    expect(gateStartupStreak(runs(...Array.from({ length: 30 }, () => 'startup_failure')))).toEqual({ streak: 30, read: 30 });
  });

  it('прогонов нет вовсе и прогон без исхода — код, а не ноль', () => {
    expect(codeOf(() => gateStartupStreak(runs()))).toBe('no_runs');
    expect(codeOf(() => gateStartupStreak(runs(null)))).toBe('github_bad_json');
    expect(codeOf(() => gateStartupStreak({ message: 'Not Found' }))).toBe('github_bad_json');
  });

  it('рука, разбор и проверка зон — каждое число само по себе', async () => {
    github({ gate: async () => json(runs('startup_failure', 'startup_failure', 'startup_failure', 'success')) });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop).toEqual({
      hand_days: { n: 2 }, hand_failed: { n: 1 }, triage_days: { n: 2 }, gate: { streak: 3, read: 4 },
    });
  });

  it('отказ прогонов проверки зон гасит только её число; строки «Пульса» целы', async () => {
    github({ gate: async () => json({ message: 'API rate limit exceeded' }, 403) });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop.gate).toEqual({ code: 'github_http_403' });
    expect(r.loop.hand_days).toEqual({ n: 2 });
    expect(r.hands).toMatchObject({ value: { primary: 2 } });
    expect(r.owner_github).toMatchObject({ value: { primary: 2 } });
  });

  it('успешных запусков нет в истории — у руки и разбора свой код, проверка зон цела', async () => {
    github({ runsOk: async () => json({ total_count: 0, workflow_runs: [] }) });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop.hand_days).toEqual({ code: 'no_success_in_history' });
    expect(r.loop.triage_days).toEqual({ code: 'no_success_in_history' });
    expect(r.loop.hand_failed).toEqual({ n: 1 });
    expect(r.loop.gate).toEqual({ streak: 0, read: 2 });
  });
});

describe('успех руки — только запуск, где агент работал (25.12)', () => {
  /** Успешные прогоны руки с номерами; у ночного разбора — свой успех вчера. */
  const history = (runs: Array<{ id: number; event: string; updated_at: string }>, total = runs.length) => async (url: string) =>
    json(url.includes(`/${HAND_WORKFLOW}/`) ? ok(runs, total) : ok([{ id: 900, event: 'schedule', updated_at: ago(1) }]));
  const jobsCalls = () => ghFetch.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/jobs?'));

  it('прогоны, остановленные суточным пределом, не в счёт: дни считаются от настоящего', async () => {
    github({
      runsOk: history([
        { id: 11, event: 'issues', updated_at: ago(2) },
        { id: 12, event: 'issue_comment', updated_at: ago(3) },
        { id: 13, event: 'issues', updated_at: ago(39) },
      ], 89),
      jobs: async (url) => json(url.includes('/runs/13/') ? worked : capped),
    });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop.hand_days).toEqual({ n: 39 });
    expect(r.hands).toMatchObject({ value: { primary: 39 } });
    // Ночной разбор по шагам не проверяется — у него предела запусков нет.
    expect(r.loop.triage_days).toEqual({ n: 1 });
    expect(jobsCalls()).toHaveLength(3);
  });

  it('все проверенные пустые, история длиннее — «не прочитано» со словами, дальше не спрашиваем', async () => {
    github({
      runsOk: history(Array.from({ length: 20 }, (_, i) => ({ id: i + 1, event: 'issues', updated_at: ago(i) })), 89),
      jobs: async () => json(capped),
    });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop.hand_days).toEqual({ code: 'hand_runs_empty' });
    expect(jobsCalls()).toHaveLength(HAND_RUNS_CHECKED);
    expect(failureWords('hand_runs_empty')).not.toMatch(/^не прочитан \(/);
  });

  it('вся история — пустые прогоны: успешных запусков нет, шаг разорван', async () => {
    github({ runsOk: history([{ id: 1, event: 'issues', updated_at: ago(0) }]), jobs: async () => json(capped) });
    expect((await fetchPulseGitHub(NOW)).loop.hand_days).toEqual({ code: 'no_success_in_history' });
  });

  it('шаги не прочитались — код отказа, а не «успех 2 дня назад»; остальное цело', async () => {
    github({ jobs: async () => json({ message: 'rate limit' }, 403) });
    const r = await fetchPulseGitHub(NOW);
    expect(r.loop.hand_days).toEqual({ code: 'github_http_403' });
    expect(r.loop.triage_days).toEqual({ n: 2 });
    expect(r.loop.hand_failed).toEqual({ n: 1 });
  });

  it('шаг с этим именем есть в claude.yml, и запускает он агента', () => {
    const doc = load(readFileSync(join(process.cwd(), '.github/workflows', HAND_WORKFLOW), 'utf-8')) as {
      jobs: Record<string, { steps?: Array<{ name?: string; uses?: string }> }>;
    };
    const steps = Object.values(doc.jobs).flatMap((j) => j.steps ?? []).filter((s) => s.name === HAND_STEP);
    expect(steps).toHaveLength(1);
    expect(steps[0].uses).toMatch(/^anthropics\/claude-code-action@/);
  });
});
