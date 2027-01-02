// @vitest-environment node
/** Перед платным агентом свипер проверяет, красный ли ещё CI и не разобрано ли уже это падение. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadWorkflow, evalIf, evalTemplate, type WorkflowStep } from '../helpers/workflow-semantics';

const wf = loadWorkflow('.github/workflows/ci-sweeper.yml');
const steps = wf.jobs.sweep.steps ?? [];
const byId = (id: string): WorkflowStep => {
  const s = steps.find((x) => x.id === id);
  if (!s) throw new Error('нет шага ' + id);
  return s;
};
const repo = 'tourhabk-ui/pos';
let dir: string;

const FAKE_GH = "#!/usr/bin/env python3\nimport os,sys,json,urllib.parse\nd=json.load(open(os.environ['FAKE']))\nif len(sys.argv)<3 or sys.argv[1]!='api':\n sys.exit(0)\nprefix='repos/tourhabk-ui/pos'\npath=sys.argv[2]\nif not path.startswith(prefix): sys.exit(2)\npath=path[len(prefix):]\nu=urllib.parse.urlsplit(path)\nq=urllib.parse.parse_qs(u.query)\ndef done(x):\n print(json.dumps(x));sys.exit(0)\nif d.get('fail') and d['fail'] in path:\n print('HTTP 502',file=sys.stderr);sys.exit(1)\nif path=='': done({'id':1})\nif u.path=='/actions/runs/77':\n done({'path':d.get('source','.github/workflows/ci-sweeper.yml'),'created_at':d.get('source_created')})\nif u.path=='/actions/runs/'+str(d['run']):\n done({'status':d.get('status','completed'),'conclusion':d.get('conclusion','failure')})\nif u.path=='/actions/runs/'+str(d['run'])+'/jobs':\n done({'total_count':1,'jobs':[{'name':'ci','conclusion':'failure','steps':[{'name':d['step'],'conclusion':'failure'}]}]})\nif u.path=='/actions/runs/77/jobs':\n done({'jobs':[{'name':'deliver','conclusion':d.get('delivery','success')}]})\nif u.path=='/actions/workflows/ci.yml/runs' and q.get('status')==['success']:\n done({'workflow_runs':d.get('older_green',[])})\nif u.path=='/actions/workflows/ci.yml/runs':\n done({'workflow_runs':d.get('runs',[])})\nif u.path=='/actions/artifacts':\n arts=d.get('artifacts',[])\n done({'artifacts':[a for a in arts if a['name']==q.get('name',[''])[0]]})\nprint('unexpected '+path,file=sys.stderr)\nsys.exit(2)\n";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sweeper-dedup-'));
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, '.agent-out'));
  writeFileSync(join(dir, 'bin', 'gh'), FAKE_GH);
  chmodSync(join(dir, 'bin', 'gh'), 0o755);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

type Run = { id: number; status: string; conclusion: string | null; head_branch?: string; updated_at?: string };
interface Scenario {
  branch?: string; run?: number; sha?: string; status?: string; conclusion?: string;
  test?: string; error?: string; lines?: string[]; step?: string; time?: string; duration?: string;
  runs?: Run[]; previous?: string; expired?: boolean; foreign?: boolean; source?: string; fail?: string; delivery?: string; olderGreen?: boolean;
}

function execute(step: WorkflowStep, env: Record<string, string>): Record<string, string> {
  const file = join(dir, 'output-' + (step.id ?? 'x'));
  writeFileSync(file, '');
  const r = spawnSync('bash', ['-e', '-c', String(step.run)], {
    cwd: dir, encoding: 'utf8',
    env: { PATH: join(dir, 'bin') + ':' + (process.env.PATH ?? ''), RUNNER_TEMP: dir, GITHUB_OUTPUT: file, FAKE: join(dir, 'fake.json'), ...env },
  });
  expect(r.status, r.stdout + r.stderr).toBe(0);
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

function check(o: Scenario = {}) {
  const branch = o.branch ?? 'claude/feature';
  const run = o.run ?? 1000;
  const step = o.step ?? 'Run tests';
  const time = o.time ?? '2027-01-01T10:00:00.123Z';
  const lines = o.lines ?? [
    ' FAIL  |node| ' + (o.test ?? 'tests/unit/a.test.ts > работает'),
    o.error ?? 'AssertionError: expected 1 to be 2',
    'Duration ' + (o.duration ?? '120ms'),
    '##[error]Process completed with exit code 1.',
  ];
  writeFileSync(join(dir, '.agent-out', 'failed.log'), lines.map((l) => ['ci', step, time + ' ' + l].join('\t')).join('\n'));
  const created = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  writeFileSync(join(dir, 'fake.json'), JSON.stringify({
    run, step, status: o.status, conclusion: o.conclusion, source: o.source, fail: o.fail,
    source_created: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    delivery: o.delivery,
    older_green: o.olderGreen ? [{ id: 900, head_branch: branch, status: 'completed', conclusion: 'success' }] : [],
    runs: (o.runs ?? []).map((r) => ({ head_branch: branch, updated_at: new Date().toISOString(), ...r })),
    artifacts: o.previous ? [{
      name: o.previous, expired: o.expired ?? false, created_at: created,
      workflow_run: { id: 77, head_repository_id: o.foreign ? 2 : 1 },
    }] : [],
  }));
  return execute(byId('dedup'), { GH_TOKEN: 'test', REPO: repo, RUN_ID: String(run), BRANCH: branch, SHA: o.sha ?? 'a'.repeat(40) });
}

function agentRuns(dedup: Record<string, string>): boolean {
  return evalIf(byId('hand').if, {
    steps: { branch: { outputs: { exists: 'true' } }, dedup: { outputs: dedup } },
    vars: {},
  });
}

describe('свипер не зовёт агента, если чинить нечего', () => {
  it('новое красное падение — агент зовётся', () => {
    const r = check();
    expect(r.artifact).toMatch(/^sweep-handled-[a-f0-9]{32}-[a-f0-9]{32}$/);
    expect(agentRuns(r)).toBe(true);
  });

  it('CI уже зелёный или перезапущен — агент не зовётся', () => {
    expect(agentRuns(check({ conclusion: 'success' }))).toBe(false);
    const rerun = check({ status: 'in_progress', conclusion: '' });
    expect(agentRuns(rerun)).toBe(false);
    for (const s of steps.slice(steps.indexOf(byId('dedup')) + 1, steps.indexOf(byId('hand')) + 1)) {
      expect(evalIf(s.if, {
        steps: { branch: { outputs: { exists: 'true' } }, dedup: { outputs: rerun } },
        vars: { AGENTS_PROVIDER: 'xai' },
      }), s.name).toBe(false);
    }
  });

  for (const newer of [
    { id: 1001, status: 'in_progress', conclusion: null },
    { id: 1001, status: 'completed', conclusion: 'success' },
    { id: 1001, status: 'completed', conclusion: 'failure' },
  ]) {
    it('PR: более свежий CI своей ветки ' + newer.status + '/' + (newer.conclusion ?? '-') + ' решает сам', () => {
      expect(agentRuns(check({ runs: [newer] }))).toBe(false);
    });
  }

  it('PR: отменённый свежий CI или CI другой ветки не отменяет разбор', () => {
    expect(agentRuns(check({ runs: [
      { id: 1001, status: 'completed', conclusion: 'cancelled' },
      { id: 1002, status: 'completed', conclusion: 'skipped' },
      { id: 1003, status: 'completed', conclusion: 'success', head_branch: 'other' },
    ] }))).toBe(true);
  });
});

describe('свипер не повторяет уже разобранное падение', () => {
  it('то же падение на следующем коммите — пропуск, хотя время и длительность другие', () => {
    const first = check();
    const again = check({ run: 1001, sha: 'b'.repeat(40), time: '2027-01-01T11:00:00.000Z', duration: '900ms', previous: first.artifact });
    expect(again.artifact).toBe(first.artifact);
    expect(agentRuns(again)).toBe(false);
  });

  it('другой тест, другая ошибка или другая ветка — агент зовётся', () => {
    const first = check().artifact;
    expect(agentRuns(check({ previous: first, test: 'tests/unit/b.test.ts > другое' }))).toBe(true);
    expect(agentRuns(check({ previous: first, error: 'AssertionError: expected 3 to be 2' }))).toBe(true);
    expect(agentRuns(check({ previous: first, branch: 'claude/other' }))).toBe(true);
  });

  it('ошибки TypeScript сравниваются без сдвига строк', () => {
    const first = check({ step: 'TypeScript type check', lines: ['lib/a.ts(10,3): error TS2322: Type bad.'] });
    const same = check({ sha: 'b'.repeat(40), step: 'TypeScript type check', lines: ['lib/a.ts(20,4): error TS2322: Type bad.'], previous: first.artifact });
    expect(agentRuns(same)).toBe(false);
    const other = check({ step: 'TypeScript type check', lines: ['lib/a.ts(20,4): error TS2304: Cannot find name x.'], previous: first.artifact });
    expect(agentRuns(other)).toBe(true);
  });

  it('неизвестная ошибка пропускается только на том же коммите', () => {
    const lines = ['что-то сломалось', '##[error]Process completed with exit code 1.'];
    const first = check({ lines });
    expect(agentRuns(check({ lines, previous: first.artifact }))).toBe(false);
    expect(agentRuns(check({ lines, sha: 'b'.repeat(40), previous: first.artifact }))).toBe(true);
  });

  it('если CI становился зелёным, повтор того же теста — новое падение', () => {
    const first = check();
    const again = check({ run: 1005, previous: first.artifact, runs: [{ id: 1003, status: 'completed', conclusion: 'success' }] });
    expect(agentRuns(again)).toBe(true);
  });

  it('CI позеленел, пока прошлый свипер ещё работал, — повтор разбирается заново', () => {
    const first = check();
    const again = check({ run: 1005, previous: first.artifact, runs: [{
      id: 1003, status: 'completed', conclusion: 'success',
      updated_at: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
    }] });
    expect(agentRuns(again)).toBe(true);
  });

  it('прошлый результат не доставлен или зелёный CI остался за пределами последних 100 прогонов — агент зовётся', () => {
    const first = check().artifact;
    expect(agentRuns(check({ previous: first, delivery: 'failure' }))).toBe(true);
    expect(agentRuns(check({ previous: first, delivery: 'cancelled' }))).toBe(true);
    expect(agentRuns(check({ previous: first, olderGreen: true }))).toBe(true);
  });

  it('ошибки ESLint в разных файлах корня не считаются одинаковыми', () => {
    const first = check({ step: 'ESLint', lines: ['middleware.ts', '  3:1  error  Unexpected var  no-var'] });
    expect(agentRuns(check({ step: 'ESLint', lines: ['middleware.ts', '  5:1  error  Unexpected var  no-var'], previous: first.artifact }))).toBe(false);
    expect(agentRuns(check({ step: 'ESLint', lines: ['next.config.ts', '  3:1  error  Unexpected var  no-var'], previous: first.artifact }))).toBe(true);
  });

  it('просроченная или чужая метка не отменяет разбор', () => {
    const first = check().artifact;
    expect(agentRuns(check({ previous: first, expired: true }))).toBe(true);
    expect(agentRuns(check({ previous: first, foreign: true }))).toBe(true);
    expect(agentRuns(check({ previous: first, source: '.github/workflows/other.yml' }))).toBe(true);
  });

  it('GitHub не ответил или лога нет — агент зовётся', () => {
    const first = check().artifact;
    for (const fail of ['/actions/artifacts', '/jobs', '/actions/workflows/ci.yml/runs']) {
      const r = check({ previous: fail.includes('workflows') ? undefined : first, fail });
      expect(agentRuns(r)).toBe(true);
    }
    expect(agentRuns(check({ lines: [''] , previous: first }))).toBe(true);
  });
});

describe('метка остаётся только после полезного результата', () => {
  function mark(action: string, opts: { patch?: boolean; attempt?: string } = {}) {
    const out = join(dir, 'sweep-output');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'sweep.json'), JSON.stringify({ action }));
    writeFileSync(join(out, 'fix.patch'), opts.patch ? 'diff' : '');
    return execute(byId('handled'), { HANDLED: 'sweep-handled-test', ATTEMPT: opts.attempt ?? '1' }).save === 'true';
  }
  it('патч и диагноз — да; пустой патч и первый перезапуск — нет', () => {
    expect(mark('fix', { patch: true })).toBe(true);
    expect(mark('diagnose')).toBe(true);
    expect(mark('fix')).toBe(false);
    expect(mark('rerun', { attempt: '1' })).toBe(false);
    expect(mark('rerun', { attempt: '2' })).toBe(true);
    expect(mark('unknown')).toBe(false);
  });
  it('агент не оставил результата — метки нет, следующая попытка возможна', () => {
    const c = {
      cancelled: false,
      steps: { result: { outputs: {} }, dedup: { outputs: { artifact: 'sweep-handled-test' } } },
    };
    expect(evalIf(byId('handled').if, c)).toBe(false);
    const upload = steps.find((s) => s.name === 'Разобранное падение — метка против повторного свипа');
    expect(upload?.with?.name).toBe(wf.jobs.sweep.steps?.find((s) => s.id === 'handled')?.env?.HANDLED);
    expect(String(evalTemplate(String(upload?.with?.name), c))).toBe('sweep-handled-test');
  });
});
