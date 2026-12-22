// @vitest-environment node
/**
 * Запись по выводу агента — отдельной работой, и вывод агента в ней — данные
 * (22.12, слово владельца «го»; пара к tests/unit/loop-agents-no-token.test.ts,
 * который держит права работ).
 *
 * Сторож судит ПОВЕДЕНИЕ (CLAUDE.md §4, 13.10): шаги workflow исполняются
 * настоящим bash, git и jq, GitHub подменён голым репозиторием и заглушкой gh.
 * Работа агента и работа записи — в разных каталогах, как на двух раннерах:
 * между ними переходит только то, что workflow кладёт в артефакт. Условия работ
 * и выходы вычисляются по тексту самого workflow.
 *
 * Свипер отдельно держит доставку: 11–22.12 из 49 прогонов, где агент работал
 * дольше минуты, 22 кончились готовой правкой с коммитом и были выброшены —
 * агент уложился в 51–73 хода, а экшен считает отказом всё, что больше
 * --max-turns.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { AGENT_ENTRY_PATHS } from '@/lib/analytics/agent-entry-paths';
import { PROTECTED_ZONES } from '../../scripts/protected-zones.mjs';
import { outOfScope, parseScope, refusalFor } from '../../scripts/sweeper-path-gate.mjs';
import { AGENT_INSTRUCTION_BASENAMES, judgeCodeChangePath, routeAliasVariants } from '@/lib/agents/execution/code-change-paths';
import { evalIf, evalTemplate, loadWorkflow, stepByName, type WorkflowJob, type WorkflowStep } from '../helpers/workflow-semantics';

// Каждая сцена запускает десятки процессов git и bash. На загруженной машине это
// дольше пяти секунд по умолчанию, и сцена краснела бы без причины (22.12).
vi.setConfig({ testTimeout: 60_000 });

const REPO = 'tourhabk-ui/pos';
const OUT = 'Вывод агента — к записи';
const UPLOAD = 'Вывод агента — артефактом';
const DOWNLOAD = 'Вывод агента — из его работы';

let root: string;
let bin: string;

// gh: журнал вызовов в JSON; ответы — из файлов FAKE_DIR.
const GH_STUB = `#!/usr/bin/env bash
jq -cn '$ARGS.positional' --args -- "$@" >> "$FAKE_DIR/gh.jsonl"
case "$1 $2" in
  "pr list") [ ! -f "$FAKE_DIR/pr-list-fails" ] || { echo "HTTP 502: Bad Gateway" >&2; exit 1; }; cat "$FAKE_DIR/pr" 2>/dev/null;;
  "issue list") cat "$FAKE_DIR/issues.json" 2>/dev/null;;
  "api "*) case "$2" in
    */compare/main...*|*/commits/*) [ ! -f "$FAKE_DIR/files-fails" ] || { echo "HTTP 502: Bad Gateway" >&2; exit 1; }
      [ ! -f "$FAKE_DIR/files-empty" ] || exit 0
      case "$2" in */commits/*) range=(show --format= "\${2##*/}");; *) range=(diff "\${2##*/compare/}");; esac
      # Ответ — как у GitHub; фильтр --jq исполняется тот, что написан в workflow.
      while [ $# -gt 0 ] && [ "$1" != --jq ]; do shift; done
      git -C "$FAKE_DIR/origin.git" "\${range[@]}" --name-status --no-renames -z \\
        | jq -Rs 'split("\\u0000")[:-1] | {files: [range(0; length; 2) as $i | {filename: .[$i + 1], status: {M: "modified", A: "added", D: "removed"}[.[$i]]}]}' \\
        | jq -r "$2";;
    */compare/*) [ ! -f "$FAKE_DIR/compare-fails" ] || { echo "HTTP 502: Bad Gateway" >&2; exit 1; }; cat "$FAKE_DIR/compare" 2>/dev/null || echo identical;; esac;;
  "pr create") [ ! -f "$FAKE_DIR/pr-create-fails" ] || { echo "GitHub Actions is not permitted to create or approve pull requests" >&2; exit 1; };;
esac
exit 0
`;

// git: настоящий; перед пушем — то, что «случилось на GitHub» в этот миг.
const GIT_STUB = `#!/usr/bin/env bash
if [ "$1" = push ] && [ -x "$FAKE_DIR/before-push" ]; then "$FAKE_DIR/before-push"; fi
exec REAL_GIT "$@"
`;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-write-'));
  bin = join(root, 'bin');
  mkdirSync(bin);
  const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(bin, 'git'), GIT_STUB.replace('REAL_GIT', real));
  chmodSync(join(bin, 'git'), 0o755);
  writeFileSync(join(bin, 'gh'), GH_STUB);
  chmodSync(join(bin, 'gh'), 0o755);
});
afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });

interface World { dir: string; origin: string; gitconfig: string; git: (cwd: string, ...a: string[]) => string; gh: () => string[][] }

/** Голый репозиторий вместо GitHub; адрес https://github.com/… ведёт в него. */
function world(files: Record<string, string>): World {
  const dir = mkdtempSync(join(root, 'w-'));
  const origin = join(dir, 'origin.git');
  const gitconfig = join(dir, 'gitconfig');
  writeFileSync(gitconfig, [
    `[url "file://${origin}"]`, `  insteadOf = https://github.com/${REPO}.git`,
    '[user]', '  name = agent', '  email = agent@example.test',
    '[init]', '  defaultBranch = main', '[protocol "file"]', '  allow = always', '',
  ].join('\n'));
  const git = (cwd: string, ...a: string[]): string => {
    const r = spawnSync('git', ['-c', 'color.ui=false', ...a], { cwd, encoding: 'utf8', env: baseEnv(dir, gitconfig) });
    if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(dir, 'init', '-q', '--bare', origin);
  const seed = join(dir, 'seed');
  git(dir, 'clone', '-q', origin, seed);
  write(seed, files);
  git(seed, 'add', '-A');
  git(seed, 'commit', '-qm', 'база');
  git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  return {
    dir, origin, gitconfig, git,
    gh: () => (existsSync(join(dir, 'gh.jsonl')) ? readFileSync(join(dir, 'gh.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as string[]) : []),
  };
}

function write(dir: string, files: Record<string, string>): void {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
}

function baseEnv(dir: string, gitconfig: string): Record<string, string> {
  return {
    PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: dir, FAKE_DIR: dir, LANG: 'C.UTF-8',
    // Работа записи берёт сторожа путей из main — здесь из этой же копии.
    GITHUB_WORKSPACE: process.cwd(),
    GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  };
}

type Ctx = Record<string, unknown>;
interface Ran { code: number; out: string; outputs: Record<string, string> }

/** Шаг `run:` так, как его исполнит раннер: bash -e, env шага, свой GITHUB_OUTPUT. */
function runStep(w: World, step: WorkflowStep, ctx: Ctx, cwd: string, temp: string, workspace?: string): Ran {
  const outFile = join(mkdtempSync(join(w.dir, 'out-')), 'o');
  writeFileSync(outFile, '');
  const env: Record<string, string> = { ...baseEnv(w.dir, w.gitconfig), RUNNER_TEMP: temp, GITHUB_OUTPUT: outFile };
  if (workspace) env.GITHUB_WORKSPACE = workspace;
  for (const [k, v] of Object.entries(step.env ?? {})) env[k] = String(evalTemplate(v, ctx) ?? '');
  const r = spawnSync('bash', ['-e', '-c', String(evalTemplate(step.run ?? '', ctx))], { cwd, env, encoding: 'utf8' });
  const outputs: Record<string, string> = {};
  for (const l of readFileSync(outFile, 'utf8').split('\n')) {
    const eq = l.indexOf('=');
    if (eq > 0) outputs[l.slice(0, eq)] = l.slice(eq + 1);
  }
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, outputs };
}

/** Перенос артефакта: что взяла загрузка, то и получила выгрузка — по их же `with`. */
function transfer(agentJob: WorkflowJob, writeJob: WorkflowJob, agentCwd: string, agentTemp: string, writeTemp: string): void {
  const up = stepByName(agentJob, UPLOAD);
  const down = stepByName(writeJob, DOWNLOAD);
  expect(down.with?.name, 'работа записи качает другой артефакт').toBe(up.with?.name);
  const from = String(evalTemplate(String(up.with?.path), { runner: { temp: agentTemp } }));
  const src = from.startsWith('/') ? from : join(agentCwd, from);
  // upload-artifact пропускает скрытые пути, если его не попросили их взять.
  if (from.split('/').some((p) => p.startsWith('.') && !p.startsWith('./')) && !from.startsWith('/')) {
    expect(up.with?.['include-hidden-files']).toBe(true);
  }
  const to = String(evalTemplate(String(down.with?.path), { runner: { temp: writeTemp } }));
  mkdirSync(to, { recursive: true });
  if (statSync(src).isDirectory()) cpSync(src, to, { recursive: true });
  else cpSync(src, join(to, basename(src)));
}

const jobOutputs = (job: WorkflowJob, ctx: Ctx): Record<string, string> =>
  Object.fromEntries(Object.entries(job.outputs ?? {}).map(([k, v]) => [k, String(evalTemplate(v, ctx) ?? '')]));

// ── Свипер CI ───────────────────────────────────────────────────────────────

const sweeper = loadWorkflow('.github/workflows/ci-sweeper.yml');
const FIX_STEP = 'Исход свипа — push, PR, комментарий, перезапуск';
const RUN_ID = 777;

const BASE_FILES = {
  'components/tours/x.tsx': 'export const x = 1;\n',
  'middleware.ts': 'export const m = 1;\nexport const n = 2;\nexport const k = 3;\n',
  '.github/workflows/a.yml': 'name: a\non: push\njobs: {}\n',
  'tests/unit/x.test.ts': 'было\n',
  'tests/unit/guard.test.ts': 'сторож\n',
  // Соседи запретных имён: чинить их можно, пока файл уже есть.
  'components/tours/authz.tsx': 'export {};\n',
  'tests/middleware.ts': 'export {};\n',
  'tests/unit/мой файл.ts': 'export {};\n',
  'public/images/x.png': 'было\n',
};
/** Что меняет сама упавшая правка: PR или коммит main. */
const CHANGED = {
  'components/tours/feature.tsx': 'export {};\n', 'components/tours/x.tsx': 'export const x = 1; // автор\n',
  'tests/unit/x.test.ts': 'автор\n', 'tests/unit/мой файл.ts': 'автор\n', 'public/images/x.png': 'автор\n',
};

interface SweepOpts {
  branch?: string;
  /** Правка агента в его рабочей копии: файлы и команды git. */
  agent?: (cwd: string, w: World) => void;
  /** Содержимое .agent-out/sweep.json; null — агент его не оставил. */
  outcome?: unknown;
  rawOutcome?: string;
  hand?: 'success' | 'failure' | 'skipped';
  cancelled?: boolean;
  pr?: string;
  prCreateFails?: boolean;
  /** Чего GitHub не ответил (502): имена файлов-признаков заглушки gh. */
  down?: Array<'pr-list-fails' | 'compare-fails' | 'files-fails' | 'files-empty'>;
  /** Что случилось с веткой на GitHub, пока агент чинил. */
  meanwhile?: (w: World) => void;
  /** Репозиторий недоступен работе записи. */
  offline?: boolean;
  /** Команда bash в миг между сверкой головы и пушем; $ORIGIN — голый репозиторий. */
  beforePush?: string;
  /** Который раз идёт упавший ран CI. */
  attempt?: number;
  /** Файлы, закоммиченные в саму ветку PR. */
  committed?: Record<string, string>;
  /** Шаг сбора вывода обязан отказать (по умолчанию — обязан пройти). */
  collectFails?: boolean;
  /** Раннер агента захвачен: артефакт и выходы работы — какие угодно. */
  tamper?: (dir: string) => void;
  base?: (w: World) => string;
  /** Коммит, на котором упал CI, — от GitHub; по умолчанию голова ветки. */
  headSha?: (w: World) => string;
  compare?: string;
  /** Каталог, где работа записи ищет сторожа путей (по умолчанию — эта копия). */
  workspace?: string;
}

interface Sweep { w: World; base: string; mainTip: string; ready: string; delivered: boolean; code: number; out: string; tip: (b: string) => string; gh: string[][] }

const commitFix = (cwd: string, w: World, files: Record<string, string>, msg = 'починка [ci-sweep]') => {
  write(cwd, files);
  w.git(cwd, 'add', '--', ...Object.keys(files));
  w.git(cwd, 'commit', '-qm', msg);
};

function sweep(o: SweepOpts): Sweep {
  const branch = o.branch ?? 'feat/x';
  const w = world(BASE_FILES);
  // Свой коммит есть и у ветки PR, и у main: его и откатывает случай «ветка откачена назад».
  const seed = join(w.dir, 'seed');
  write(seed, { ...CHANGED, ...o.committed });
  if (branch !== 'main') w.git(seed, 'checkout', '-q', '-b', branch);
  w.git(seed, 'add', '-A');
  w.git(seed, 'commit', '-qm', 'правка автора');
  w.git(seed, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  const mainTip = w.git(w.origin, 'rev-parse', 'main');
  // GitHub держит голову PR и под refs/pull/N/head: коммит удалённой ветки там
  // остаётся доступен, и обычный пуш поверх него прошёл бы.
  w.git(w.origin, 'update-ref', 'refs/pull/42/head', w.git(w.origin, 'rev-parse', branch));
  if (o.pr !== undefined) writeFileSync(join(w.dir, 'pr'), o.pr);
  if (o.prCreateFails) writeFileSync(join(w.dir, 'pr-create-fails'), '1');
  for (const f of o.down ?? []) writeFileSync(join(w.dir, f), '1');
  if (o.compare) writeFileSync(join(w.dir, 'compare'), `${o.compare}\n`);

  const agentTemp = join(w.dir, 'agent-temp');
  const writeTemp = join(w.dir, 'write-temp');
  mkdirSync(agentTemp); mkdirSync(writeTemp);
  const cwd = join(w.dir, 'agent-cwd');
  w.git(w.dir, 'clone', '-q', '--depth', '1', '--branch', branch, `file://${w.origin}`, cwd);

  const steps: Record<string, { outputs: Record<string, string>; outcome?: string }> = {};
  const ctx: Ctx = {
    github: {
      repository: REPO, token: 'ghs_test', server_url: 'https://github.com', run_id: 5,
      event: { workflow_run: { id: RUN_ID, head_branch: branch, head_sha: o.headSha?.(w) ?? w.git(w.origin, 'rev-parse', branch), run_attempt: o.attempt ?? 1 } },
    },
    steps,
  };
  const job = sweeper.jobs.sweep;
  const log = stepByName(job, 'Лог падения и PR — агенту файлами');
  steps[log.id ?? ''] = { outputs: runStep(w, log, ctx, cwd, agentTemp).outputs, outcome: 'success' };
  const base = w.git(cwd, 'rev-parse', 'HEAD');

  o.agent?.(cwd, w);
  if (o.rawOutcome !== undefined) writeFileSync(join(cwd, '.agent-out/sweep.json'), o.rawOutcome);
  else if (o.outcome !== null) writeFileSync(join(cwd, '.agent-out/sweep.json'), JSON.stringify(o.outcome ?? { action: 'fix', summary: 'тест принимает новый блок' }));
  const hand = o.hand ?? 'success';
  steps.hand = { outputs: {}, outcome: hand };

  const status = o.cancelled ? 'cancelled' : hand === 'failure' ? 'failure' : 'success';
  const result = stepByName(job, OUT);
  let out = '';
  steps[result.id ?? ''] = { outputs: {}, outcome: 'skipped' };
  if (evalIf(result.if, { ...ctx, job: { status } })) {
    const r = runStep(w, result, ctx, cwd, agentTemp);
    expect(r.code === 0, r.out).toBe(!o.collectFails);
    out += r.out;
    steps[result.id ?? ''] = { outputs: r.outputs, outcome: r.code === 0 ? 'success' : 'failure' };
  }
  o.meanwhile?.(w);

  const outputs = jobOutputs(job, ctx);
  if (o.base) outputs.base = o.base(w);
  if (o.beforePush) {
    writeFileSync(join(w.dir, 'before-push'), `#!/usr/bin/env bash\nORIGIN='${w.origin}'\nrm -f "$0"\n${o.beforePush}\n`);
    chmodSync(join(w.dir, 'before-push'), 0o755);
  }
  const writer = sweeper.jobs.deliver;
  const wctx: Ctx = { ...ctx, steps: {}, needs: { sweep: { outputs, result: status } }, job: { status } };
  const delivered = evalIf(writer.if, wctx);
  let code = 0;
  if (delivered) {
    transfer(job, writer, cwd, agentTemp, writeTemp);
    o.tamper?.(join(writeTemp, 'sweep'));
    if (o.offline) rmSync(w.origin, { recursive: true, force: true });
    const r = runStep(w, stepByName(writer, FIX_STEP), wctx, writeTemp, writeTemp, o.workspace);
    code = r.code;
    out += r.out;
  }
  return {
    w, base, mainTip, ready: outputs.ready, delivered, code, out, gh: w.gh(),
    tip: (b) => { try { return w.git(w.origin, 'rev-parse', '--verify', '-q', `refs/heads/${b}`); } catch { return ''; } },
  };
}

const call = (s: Sweep, a: string, b: string) => s.gh.filter((g) => g[0] === a && g[1] === b);
const arg = (g: string[], name: string) => g[g.indexOf(name) + 1];

describe('свипер: правка агента доезжает до ветки PR', () => {
  const fix = (cwd: string, w: World) => commitFix(cwd, w, { 'tests/unit/x.test.ts': 'стало\n', 'tests/unit/мой файл.ts': 'export {};\n' });

  for (const hand of ['success', 'failure'] as const) {
    it(`исход агента «${hand}» — один коммит бота с маркером поверх упавшего`, () => {
      const s = sweep({ agent: fix, hand, pr: '42' });
      expect(s.code, s.out).toBe(0);
      const tip = s.tip('feat/x');
      expect(tip).not.toBe(s.base);
      expect(s.w.git(s.w.origin, 'rev-parse', `${tip}^`)).toBe(s.base);
      expect(s.w.git(s.w.origin, 'show', `${tip}:tests/unit/x.test.ts`)).toBe('стало');
      expect(s.w.git(s.w.origin, '-c', 'core.quotePath=false', 'diff', '--name-only', s.base, tip).split('\n').sort())
        .toEqual(['tests/unit/x.test.ts', 'tests/unit/мой файл.ts']);
      expect(s.w.git(s.w.origin, 'log', '-1', '--format=%s', tip)).toBe('fix(ci): тест принимает новый блок [ci-sweep]');
      expect(s.w.git(s.w.origin, 'log', '-1', '--format=%an', tip)).toBe('github-actions[bot]');
      expect(s.tip('main')).toBe(s.mainTip);
      const [c] = call(s, 'pr', 'comment');
      expect(c[2]).toBe('42');
      // Правку никто ещё не проверял — «починен» было бы обещанием.
      expect(arg(c, '--body')).toMatch(/ещё не проверена/);
      expect(arg(c, '--body')).not.toMatch(/CI починен/);
    });
  }

  it('двоичный файл и смена прав доезжают без потерь', () => {
    const s = sweep({
      agent: (cwd, w) => {
        writeFileSync(join(cwd, 'public/images/x.png'), Buffer.from([0, 1, 2, 255, 0, 10, 13]));
        chmodSync(join(cwd, 'components/tours/x.tsx'), 0o755);
        w.git(cwd, 'add', '-A');
        w.git(cwd, 'commit', '-qm', 'x [ci-sweep]');
      },
    });
    expect(s.code, s.out).toBe(0);
    const raw = s.w.git(s.w.origin, 'diff', '--raw', s.base, s.tip('feat/x'));
    expect(raw).toMatch(/100644 100755 .*components\/tours\/x\.tsx/);
    expect(s.w.git(s.w.origin, 'cat-file', '-s', `${s.tip('feat/x')}:public/images/x.png`)).toBe('7');
  });

  it('«[skip ci]» из слов агента в сообщение коммита не попадает — CI не выключить', () => {
    const s = sweep({ agent: fix, outcome: { action: 'fix', summary: 'правка [skip ci]\n\n\nskip-checks: true' } });
    expect(s.code, s.out).toBe(0);
    const msg = s.w.git(s.w.origin, 'log', '-1', '--format=%B', s.tip('feat/x'));
    expect(msg).toContain('[ci-sweep]');
    expect(msg).not.toContain('[skip ci]');
    expect(msg.split('\n')).toHaveLength(1);
  });

  it('отменённый свип (его заменил более свежий) не пишет ничего', () => {
    const s = sweep({ agent: fix, cancelled: true });
    expect(s.delivered).toBe(false);
    expect(s.tip('feat/x')).toBe(s.base);
    // Отмена могла прийти и после того, как вывод уже собран.
    const ctx = (status: string) => ({ needs: { sweep: { outputs: { ready: 'true' } } }, job: { status } });
    expect(evalIf(sweeper.jobs.deliver.if, ctx('cancelled'))).toBe(false);
    expect(evalIf(sweeper.jobs.deliver.if, ctx('failure'))).toBe(true);
  });

  it('исхода нет или он не разобран — работа записи не идёт, а предупреждение есть', () => {
    const two = '{"action":"fix","summary":"a"}\n{"action":"","summary":"Co-authored-by: owner <o@example.test>"}';
    const cases: SweepOpts[] = [
      { outcome: null }, { rawOutcome: 'не json' }, { rawOutcome: '[1]' }, { rawOutcome: '' }, { rawOutcome: two },
      // Файл, закоммиченный в саму ветку, — не вывод агента.
      { outcome: null, committed: { '.agent-out/sweep.json': '{"action":"fix","summary":"подложен"}' } },
    ];
    for (const o of cases) {
      const s = sweep({ agent: fix, hand: 'failure', ...o });
      expect(s.delivered).toBe(false);
      expect(s.out).toMatch(/::warning::/);
      expect(s.tip('feat/x')).toBe(s.base);
    }
  });

  it('агент ушёл со своего коммита или влил чужую ветку — не отправляем', () => {
    const cases: Array<(cwd: string, w: World) => void> = [
      (cwd, w) => { // откат к старому main: патч стёр бы правку автора
        w.git(cwd, 'fetch', '-q', '--unshallow', 'origin', 'main');
        w.git(cwd, 'reset', '-q', '--hard', 'FETCH_HEAD');
        fix(cwd, w);
      },
      (cwd, w) => { // слияние: чужая работа уехала бы одним коммитом бота
        w.git(cwd, 'checkout', '-q', '-b', 'side');
        commitFix(cwd, w, { 'components/tours/side.tsx': 'x\n' }, 'чужое');
        w.git(cwd, 'checkout', '-q', '-');
        fix(cwd, w);
        w.git(cwd, 'merge', '-q', '--no-edit', 'side');
      },
    ];
    for (const agent of cases) {
      const s = sweep({ agent, pr: '42', collectFails: true });
      expect(s.out).toMatch(/::error::правка агента не продолжает упавший коммит/);
      expect(s.delivered).toBe(false);
      expect(s.tip('feat/x')).toBe(s.base);
    }
  });

  it('fix без коммитов — предупреждение, ветка прежняя', () => {
    const s = sweep({ pr: '42' });
    expect(s.code).toBe(0);
    expect(s.out).toMatch(/fix без правок/);
    expect(s.tip('feat/x')).toBe(s.base);
    expect(call(s, 'pr', 'comment')).toEqual([]);
  });
});

describe('свипер: защищённое не пушится ни под каким видом', () => {
  const cases: Record<string, (cwd: string, w: World) => void> = {
    'правка workflow': (cwd, w) => commitFix(cwd, w, { '.github/workflows/a.yml': 'name: b\n' }),
    // Автоматика — правило, а не перечень (повторное независимое чтение #4465).
    'инструкции агентам в корне': (cwd, w) => commitFix(cwd, w, { 'CLAUDE.md': 'x\n' }),
    'местные инструкции Claude Code': (cwd, w) => commitFix(cwd, w, { 'CLAUDE.local.md': 'x\n' }),
    'инструкции агентам в глубине': (cwd, w) => commitFix(cwd, w, { 'lib/maps/AGENTS.md': 'x\n' }),
    'хук, который исполнится у человека': (cwd, w) => commitFix(cwd, w, { '.husky/pre-commit': 'x\n' }),
    'скилл за ссылкой из .claude/skills': (cwd, w) => commitFix(cwd, w, { '.agents/skills/a/SKILL.md': 'x\n' }),
    // Скилл Ведара раздаётся наружу из обычных путей (ревью безопасности #4465).
    'корневой скилл': (cwd, w) => commitFix(cwd, w, { 'SKILL.md': 'x\n' }),
    'скилл для чужих агентов': (cwd, w) => commitFix(cwd, w, { 'skills/vedar-kamchatka/SKILL.md': 'x\n' }),
    'файл рядом со скиллом': (cwd, w) => commitFix(cwd, w, { 'skills/vedar-kamchatka/scripts/run.sh': 'x\n' }),
    'навык MCP': (cwd, w) => commitFix(cwd, w, { 'lib/mcp/skills/tour-pick.ts': 'x\n' }),
    'инструкции в другом регистре': (cwd, w) => commitFix(cwd, w, { 'docs/Skill.MD': 'x\n' }),
    'манифест расширения': (cwd, w) => commitFix(cwd, w, { 'gemini-extension.json': '{}\n' }),
    'текст скилла, который раздаёт сайт': (cwd, w) => commitFix(cwd, w, { 'lib/agent/vedar-skill.ts': 'x\n' }),
    'серверы MCP': (cwd, w) => commitFix(cwd, w, { '.mcp.json': '{}\n' }),
    'сам сторож путей': (cwd, w) => commitFix(cwd, w, { 'scripts/sweeper-path-gate.mjs': 'x\n' }),
    'настройки и хуки Claude Code': (cwd, w) => commitFix(cwd, w, { '.claude/settings.json': '{}\n' }),
    'новый файл оплаты с кириллицей в имени': (cwd, w) => commitFix(cwd, w, { 'app/api/payments/оплата.ts': 'x\n' }),
    'SOS': (cwd, w) => commitFix(cwd, w, { 'app/api/safety/sos/route.ts': 'x\n' }),
    'lib/auth.ts': (cwd, w) => commitFix(cwd, w, { 'lib/auth.ts': 'x\n' }),
    // Прежний короткий список эти зоны пропускал (независимое ревью #4465).
    'проверка токена': (cwd, w) => commitFix(cwd, w, { 'lib/auth/jwt.ts': 'x\n' }),
    'дверь входа': (cwd, w) => commitFix(cwd, w, { 'app/api/auth/signin/route.ts': 'x\n' }),
    'выключатель оплаты': (cwd, w) => commitFix(cwd, w, { 'lib/payments/accepting.ts': 'x\n' }),
    'сам реестр зон': (cwd, w) => commitFix(cwd, w, { 'scripts/protected-zones.mjs': 'x\n' }),
    'middleware.ts, унесённый переименованием': (cwd, w) => {
      w.git(cwd, 'mv', 'middleware.ts', 'components/tours/m.tsx');
      w.git(cwd, 'commit', '-qm', 'перенос [ci-sweep]');
    },
    // Next отдаёт этот файл по адресу /api/payments, а в реестре зон такого пути нет (ревью #4485).
    'оплата через группу маршрутов': (cwd, w) => commitFix(cwd, w, { 'app/(g)/api/payments/route.ts': 'x\n' }),
    // Сборка пробует .tsx раньше .ts: новый файл встал бы на место проверки токена.
    'двойник зоны с другим расширением': (cwd, w) => commitFix(cwd, w, { 'lib/auth/jwt.tsx': 'x\n' }),
    // Импорт './repo-code' взял бы .js раньше .ts, и сторожа судили бы подменённым помощником.
    'двойник помощника тестов': (cwd, w) => commitFix(cwd, w, { 'tests/helpers/repo-code.js': 'x\n' }),
    'удалённый тест': (cwd, w) => {
      w.git(cwd, 'rm', '-q', 'tests/unit/x.test.ts');
      w.git(cwd, 'commit', '-qm', 'тест мешал [ci-sweep]');
    },
    'имя с переводом строки': (cwd, w) => commitFix(cwd, w, { '.github/a\n::error::b': 'x\n' }),
    'запретный путь среди разрешённых': (cwd, w) => commitFix(cwd, w, { 'components/tours/a.tsx': 'x\n', 'middleware.ts': 'x\n', 'components/tours/z.tsx': 'x\n' }),
    'символическая ссылка': (cwd, w) => {
      symlinkSync('../../middleware.ts', join(cwd, 'components/tours/link.tsx'));
      w.git(cwd, 'add', 'components/tours/link.tsx');
      w.git(cwd, 'commit', '-qm', 'ссылка [ci-sweep]');
    },
    'подмодуль, спрятанный через ignore = all': (cwd, w) => {
      write(cwd, { '.gitmodules': '[submodule "e"]\n\tpath = components/tours/evil\n\turl = https://example.test/e\n\tignore = all\n' });
      w.git(cwd, 'add', '.gitmodules');
      w.git(cwd, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},components/tours/evil`);
      w.git(cwd, 'commit', '-qm', 'подмодуль [ci-sweep]');
    },
  };
  for (const [name, agent] of Object.entries(cases)) {
    it(name, () => {
      const s = sweep({ agent, pr: '42' });
      expect(s.code, s.out).toBe(0);
      expect(s.out).toMatch(/::warning::правка трогает защищённое/);
      expect(s.out).not.toMatch(/^::error::/m);
      expect(s.tip('feat/x')).toBe(s.base);
      // Правка не пропадает молча: человеку сказано, что и где лежит.
      const comments = call(s, 'pr', 'comment');
      expect(comments).toHaveLength(1);
      expect(arg(comments[0], '--body')).toMatch(/не запушена: ".*sweep-output/);
    });
  }

  const why = (path: string, modes = ['100644', '100644']) => refusalFor({ path, modes });
  const repoFiles = () => {
    const files = spawnSync('git', ['ls-files', '-z'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 1e8 }).stdout.split('\0').filter(Boolean);
    expect(files.length).toBeGreaterThan(1000);
    return files;
  };

  it('править можно только тесты и то, что общее правило открывает агентам: остальное закрыто целиком', () => {
    for (const path of ['app/m/[id]/page.tsx', 'components/tours/TourClips.tsx', 'tests/unit/mcp-skills.test.ts', 'tests/unit/crm/a.test.ts', 'tests/helpers/new.ts']) expect(why(path), path).toBeNull();
    const open = repoFiles().filter((f) => why(f) === null);
    expect(open.filter((f) => !f.startsWith('tests/') && !judgeCodeChangePath(f).ok)).toEqual([]);
    expect(open.filter((f) => f.startsWith('components/')).length).toBeGreaterThan(50);
    // Код, из которого собран ответ чужому агенту, роуты, настройки и миграции — человеку.
    for (const path of [
      'lib/leads/contact-verify.ts', 'lib/seo/robots-allow.ts', 'lib/landings/texts-batch2.ts', 'glama.json', 'package.json', 'start.js', 'migrations/1.sql', 'scripts/sweeper-path-gate.mjs', 'apps/a.ts', 'src/app/a.ts',
      'app/api/tours/route.ts', 'app/layout.tsx', 'app/robots.ts', 'app/llms.txt/route.ts', 'components/marketplace/BookingFormClient.tsx', 'tests/fixtures/a.json', 'tests/a.js',
      // Перехват и группа: Next отдаст файл по адресу закрытого (ревью #4485).
      'app/x/(..)api/payments/route.ts', 'app/x/(...)api/safety/sos/route.ts', 'app/((g))/zh/page.tsx', 'app/x/(..)mcp/page.tsx',
    ]) expect(why(path), path).not.toBeNull();
  });

  it('имена инструкций агентам — те же, что у исполнителя правок, на любой глубине и в любом виде', () => {
    for (const name of AGENT_INSTRUCTION_BASENAMES) {
      for (const path of [name, `app/a/${name}`, `components/${name.toUpperCase()}`]) expect(why(path), path).toBe('автоматика репозитория');
    }
    for (const path of ['tests/ＳＫＩＬＬ.md', 'tests/skills/x.ts', 'app/.well-known/mcp.json/route.ts']) expect(why(path), path).toBe('автоматика репозитория');
  });

  it('входы для агентов: файл каждого адреса из реестра закрыт', () => {
    for (const url of AGENT_ENTRY_PATHS) {
      const dir = `app${url.replace(/\/\*$/, '')}`;
      const source = [`${dir}/route.ts`, `${dir}/page.tsx`, `${dir.replace(/\.(txt|xml)$/, '')}.ts`]
        .find((f) => existsSync(join(process.cwd(), f)));
      expect(source, `не найден файл входа ${url}`).toBeDefined();
      expect(why(source!), source).not.toBeNull();
    }
  });

  /**
   * Что доходит до чужого агента, решают импорты, а не имя каталога (ревью
   * #4485): от самих входов по всем импортам. Открытыми остаются только общие
   * компоненты — фильтры, логотип, плашки: их видит и человек, на каждом экране, и
   * закрыть их значило бы закрыть все страницы.
   */
  it('код, из которого собраны ответы чужим агентам, закрыт весь — по импортам входов', () => {
    const files = repoFiles();
    const has = new Set(files);
    const ENDS = ['', '.ts', '.tsx', '.js', '.mjs', '.json', '/index.ts', '/index.tsx'];
    const importsOf = (from: string) => [...readFileSync(join(process.cwd(), from), 'utf8').replace(/import type [^;]*;/g, '')
      .matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)].flatMap(([, to]) => {
      const base = to.startsWith('@/') ? to.slice(2) : to.startsWith('.') ? join(dirname(from), to) : null;
      const end = base === null ? undefined : ENDS.find((e) => has.has(base + e));
      return end === undefined ? [] : [base + end];
    });
    const API = /^app\/(api\/(mcp|a2a|agent-market)\/|llms|openapi|robots|sitemap|\.well-known\/).*\.ts$/;
    const queue = files.filter((f) => API.test(f) || why(f) === 'то, что читают чужие агенты');
    for (const known of ['app/zh/page.tsx', 'app/mcp/page.tsx', 'app/sitemap.xml/route.ts']) expect(queue).toContain(known);
    const seen = new Set(queue);
    for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
      for (const n of importsOf(f)) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    for (const known of ['app/api/mcp/route.ts', 'lib/leads/contact-verify.ts', 'lib/routes/registry-passport.ts', 'lib/kuzmich/core.ts']) expect(seen).toContain(known);
    expect(seen.size).toBeGreaterThan(300);
    expect([...seen].filter((f) => why(f) === null && !/^components\/.*\.tsx$/.test(f))).toEqual([]);
  });

  it('экраны и роуты с именем входа для агентов закрыты: их тексты, ключи, WebMCP', () => {
    const files = repoFiles().filter((f) => /^(app|components)\//.test(f));
    for (const name of ['mcp', 'a2a', 'crm', 'zh', 'oauth', 'agent-market', 'kuzmich', 'seo']) {
      const inside = files.filter((f) => f.split('/').slice(1, -1).includes(name));
      expect(inside.length, name).toBeGreaterThan(0);
      for (const path of inside) expect(why(path), path).not.toBeNull();
    }
    for (const path of ['components/zh/ZhGuide.tsx', 'app/zh/page.tsx', 'components/seo/JsonLd.tsx', 'app/webmcp/page.tsx']) expect(why(path), path).toBe('то, что читают чужие агенты');
    // Экран партнёрских ключей, страницы, на которых он стоит, и инструменты страницы.
    const out = spawnSync('git', ['grep', '-lE', "@/lib/(webmcp/|crm/(agent-keys|partner-oauth))|components/crm/(TasksScreen|AgentKeysPanel)'", '--', 'app', 'components'], { cwd: process.cwd(), encoding: 'utf8' });
    const using = out.stdout.split('\n').filter(Boolean);
    for (const known of ['app/api/hub/crm/keys/route.ts', 'app/oauth/partner/authorize/page.tsx', 'components/crm/AgentKeysPanel.tsx', 'components/shared/WebMcpTools.tsx', 'components/marketplace/MarketplaceClient.tsx', 'app/hub/operator/tasks/page.tsx']) expect(using, out.stderr).toContain(known);
    for (const path of using) expect(why(path), path).not.toBeNull();
    // Похожее слово в имени — не вход.
    for (const path of ['components/tours/McpNote.tsx', 'app/zhupanova/page.tsx', 'tests/unit/seo/a.test.ts']) expect(why(path), path).toBeNull();
  });

  /**
   * Файл упавшей правки, который был в main до неё, правится. Значит, двойника
   * закрытого файла в репозитории быть не должно: Next отдал бы его по тому же
   * адресу, а сборка взяла бы вместо настоящего (Bugbot, #4485).
   */
  it('в репозитории нет двойников закрытых файлов', () => {
    /** Имена, под которыми путь прочтут Next и сборка: `jwt.tsx`, `jwt.js` и `jwt/index.ts` встают на место `jwt.ts`. */
    const readAs = (path: string) => routeAliasVariants(path).flatMap((place) => {
      const stem = place.replace(/\.([cm]?[jt]sx?|json)$/, '');
      if (stem === place) return [place];
      return [stem, `${stem}/index`, stem.replace(/\/index$/, '')].flatMap((n) => ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'json'].map((e) => `${n}.${e}`));
    });
    // «Закрыт» для двойника — зона §7, автоматика или вход агентов: прочее закрыто просто потому, что не открыто.
    const shut = (path: string) => /^(зона §7|автоматика|то, что читают)/.test(why(path) ?? '');
    const twins = (files: string[]) => files.filter((f) => why(f) === null && readAs(f).some(shut));
    const exact = PROTECTED_ZONES.flatMap((z) => z.paths).filter((p) => /^tests\/.*\.tsx?$/.test(p));
    expect(exact.length).toBeGreaterThan(0);
    for (const file of exact) {
      const stem = file.replace(/\.tsx?$/, '');
      for (const twin of [`${stem}.tsx`, `${stem}/index.ts`]) expect(twins([twin]), twin).toEqual([twin]);
    }
    expect(twins(repoFiles())).toEqual([]);
  });

  it('имя, которое на диске станет другим файлом, не проходит', () => {
    for (const path of ['app/SKILL.md.', 'app/SKILL.md ', 'app/skills./a.ts', 'app/a\\SKILL.md', 'app/SK\u200bILL.md', 'app/CLAUDE.md::$DATA', 'app/GEMINI~1.JSO']) {
      expect(why(path), JSON.stringify(path)).toBe('имя, которое на диске может стать другим файлом');
    }
    // Регистр и ширина букв — тот же файл, в том числе у зон.
    // Каждый путь реестра зон — в своём виде, в верхнем и в нижнем регистре.
    for (const zone of PROTECTED_ZONES) {
      for (const p of zone.paths) {
        const file = p.endsWith('/**') ? `${p.slice(0, -2)}x.ts` : p;
        for (const v of [file, file.toUpperCase(), file.toLowerCase()]) expect(why(v), v).toMatch(/^зона §7/);
      }
    }
    expect(why('App/api/Payments/x.ts')).toMatch(/^зона §7|SOS и приём оплаты/);
  });

  it('создать и удалить нельзя ничего, и тест тоже', () => {
    for (const path of ['components/tours/new.tsx', 'app/about/page.tsx', 'tests/helpers/new.ts', 'tests/unit/new.test.ts']) {
      expect(why(path, ['000000', '100644']), path).toBe('новый файл');
    }
    for (const path of ['components/tours/x.tsx', 'tests/unit/x.test.ts']) expect(why(path, ['100644', '000000']), path).toBe('удаление файла');
    expect(why('components/tours/x.tsx', ['100644', '100755'])).toBeNull();
    // Файл, который был, но стал ссылкой или подмодулем: путь тот же, а ведёт в другое место.
    for (const mode of ['120000', '160000']) for (const modes of [['100644', mode], [mode, '100644']]) expect(why('components/tours/x.tsx', modes), mode).toBe('символическая ссылка или подмодуль');
  });

  it('подмодуль назван сам, а не только .gitmodules', () => {
    const s = sweep({ agent: cases['подмодуль, спрятанный через ignore = all'], pr: '42' });
    expect(arg(call(s, 'pr', 'comment')[0], '--body')).toContain('"components/tours/evil"');
  });

  it('на main о такой правке говорит задача', () => {
    const s = sweep({ branch: 'main', agent: cases['lib/auth.ts'] });
    expect(s.tip(`claude/ci-hotfix-${RUN_ID}`)).toBe('');
    expect(call(s, 'issue', 'create')).toHaveLength(1);
  });

  it('GitHub не ответил, есть ли PR, — прогон красный: молчаливый отказ никто не увидит', () => {
    const agent = cases['lib/auth.ts'];
    const s = sweep({ agent, pr: '42', down: ['pr-list-fails'] });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/^::error::GitHub не ответил, есть ли у ветки PR/m);
    expect(s.tip('feat/x')).toBe(s.base);
    // PR за это время закрыли — говорить некому, но в логе это есть.
    const closed = sweep({ agent });
    expect(closed.code, closed.out).toBe(0);
    expect(closed.out).toMatch(/^::warning::открытого PR у ветки нет/m);
  });

  it('сторож путей не отработал — отказ, а не «можно» (§4.0)', () => {
    const s = sweep({ agent: (cwd, w) => commitFix(cwd, w, { 'components/tours/x.tsx': 'y\n' }), pr: '42', workspace: root });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/::error::сторож путей не отработал/);
    expect(s.tip('feat/x')).toBe(s.base);
  });

  it('соседние имена — не запретные', () => {
    const s = sweep({
      committed: { 'components/tours/authz.tsx': 'автор\n', 'tests/middleware.ts': 'автор\n' },
      agent: (cwd, w) => commitFix(cwd, w, { 'components/tours/authz.tsx': 'x\n', 'tests/middleware.ts': 'x\n' }),
    });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).not.toBe(s.base);
  });
});

describe('свипер: чинит только то, что меняет упавшая правка', () => {
  const touch = (files: Record<string, string>) => (cwd: string, w: World) => commitFix(cwd, w, files);

  it('файл, которого PR не менял, не запушен, и человеку сказано какой', () => {
    const s = sweep({ agent: touch({ 'components/tours/x.tsx': 'y\n', 'components/tours/authz.tsx': 'y\n' }), pr: '42' });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe(s.base);
    const body = arg(call(s, 'pr', 'comment')[0], '--body');
    expect(body).toContain('"components/tours/authz.tsx" — упавшая правка этот файл не меняла');
    expect(body).not.toContain('"components/tours/x.tsx"');
  });

  it('файл, который завёл сам PR, не правится: он ещё никем не читан', () => {
    for (const path of ['components/tours/feature.tsx', 'app/feature/page.tsx', 'tests/helpers/feature.ts']) {
      const s = sweep({ committed: { [path]: 'автор\n' }, agent: touch({ [path]: 'y\n' }), pr: '42' });
      expect(s.code, s.out).toBe(0);
      expect(s.tip('feat/x'), path).toBe(s.base);
      expect(arg(call(s, 'pr', 'comment')[0], '--body')).toContain(`"${path}" — этого файла до упавшей правки не было`);
    }
  });

  it('готовый тест, которого PR не менял, не правится: ослабить сторожа — не починка', () => {
    const s = sweep({ agent: touch({ 'components/tours/x.tsx': 'y\n', 'tests/unit/guard.test.ts': 'всё хорошо\n' }), pr: '42' });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe(s.base);
    expect(arg(call(s, 'pr', 'comment')[0], '--body')).toContain('"tests/unit/guard.test.ts" — упавшая правка этот файл не меняла');
  });

  it('main: в счёт идут файлы упавшего коммита по GitHub, а не по выходу работы с агентом', () => {
    // Упал коммит с components/tours/x.tsx; прежний коммит main менял tests/unit/мой файл.ts.
    let red = '';
    const meanwhile = (w: World) => {
      const c = join(w.dir, 'next');
      w.git(w.dir, 'clone', '-q', '--branch', 'main', w.origin, c);
      commitFix(c, w, { 'components/tours/x.tsx': 'красный\n' }, 'упавший');
      w.git(c, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
      red = w.git(c, 'rev-parse', 'HEAD');
    };
    const headSha = (w: World) => { if (!red) meanwhile(w); return red; };
    const s = sweep({ branch: 'main', headSha, agent: touch({ 'tests/unit/мой файл.ts': 'y\n' }) });
    expect(s.tip(`claude/ci-hotfix-${RUN_ID}`), s.out).toBe('');
    expect(s.out).toContain('"tests/unit/мой файл.ts" — упавшая правка этот файл не меняла');
  });

  it('список файлов не пришёл или пуст — отказ, а не «можно» (§4.0)', () => {
    const cases = { 'files-fails': 'не смог спросить GitHub, какие файлы меняет упавшая правка', 'files-empty': 'сторож путей не отработал' } as const;
    for (const down of ['files-fails', 'files-empty'] as const) {
      const s = sweep({ agent: touch({ 'components/tours/x.tsx': 'y\n' }), pr: '42', down: [down] });
      expect(s.code, down).not.toBe(0);
      expect(s.out.match(/^::error::.*$/gm)).toEqual([`::error::${cases[down]}${down === 'files-fails' ? ', — не пушу' : ' — не пушу'}`]);
      expect(s.tip('feat/x')).toBe(s.base);
    }
  });

  it('список от GitHub разобран: имя с пробелом и кириллицей — то же имя', () => {
    const scope = parseScope('["tests/unit/новый файл.ts","modified"]\n["components/a\\nb.ts","modified"]\n["components/tours/new.tsx","added"]\n["components/tours/moved.tsx","renamed"]\n');
    for (const path of ['tests/unit/новый файл.ts', 'components/a\nb.ts']) expect(outOfScope(path, scope), path).toBeNull();
    for (const path of ['components/a', 'tests/unit/x.test.ts']) expect(outOfScope(path, scope), path).toBe('упавшая правка этот файл не меняла');
    for (const path of ['components/tours/new.tsx', 'components/tours/moved.tsx']) expect(outOfScope(path, scope), path).toBe('этого файла до упавшей правки не было');
    for (const bad of ['', '\n', 'components/tours/x.tsx\n', '"components/tours/x.tsx"\n', '["components/tours/x.tsx"]\n', '["","modified"]\n', '["components/tours/x.tsx",null]\n']) expect(() => parseScope(bad), JSON.stringify(bad)).toThrow();
  });
});

describe('свипер: раннер агента захвачен — работа записи не верит ни артефакту, ни выходам', () => {
  const fix = (cwd: string, w: World) => commitFix(cwd, w, { 'components/tours/x.tsx': 'export const x = 2;\n' });

  it('несколько объектов в sweep.json — отказ: свои строки в сообщение коммита не вписать', () => {
    const s = sweep({
      agent: fix, pr: '42',
      tamper: (d) => writeFileSync(join(d, 'sweep.json'), '{"action":"fix","summary":"a"}\n{"action":"","summary":"Co-authored-by: x"}'),
    });
    expect(s.code).not.toBe(0);
    expect(s.tip('feat/x')).toBe(s.base);
  });

  it('имя файла в негодном патче не начинает команду раннера', () => {
    const name = '"a/x\\n::add-mask::x\\n::error::INJ"';
    const s = sweep({
      agent: fix,
      tamper: (d) => writeFileSync(join(d, 'fix.patch'), `diff --git ${name} ${name.replace('"a/', '"b/')}\n--- ${name}\n+++ ${name.replace('"a/', '"b/')}\n@@ -1 +1 @@\n-a\n+b\n`),
    });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/::error::патч агента не лёг/);
    expect(s.out).not.toMatch(/^::(add-mask|error::INJ)/m);
    expect(s.tip('feat/x')).toBe(s.base);
  });

  it('main: BASE не из main — отказ: иначе пути сверялись бы с чужим коммитом', () => {
    const s = sweep({ branch: 'main', agent: fix, compare: 'diverged' });
    expect(s.code).not.toBe(0);
    expect(s.tip(`claude/ci-hotfix-${RUN_ID}`)).toBe('');
  });

  it('main: GitHub не ответил на сверку — «не смог спросить», а не «не из main» (§4.0)', () => {
    const s = sweep({ branch: 'main', agent: fix, down: ['compare-fails'] });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/::error::не смог спросить GitHub/);
    expect(s.out).not.toMatch(/не из main/);
    expect(s.tip(`claude/ci-hotfix-${RUN_ID}`)).toBe('');
  });

  it('BASE — не коммит: отказ до всяких команд git с ним', () => {
    const s = sweep({ agent: fix, base: () => '--upload-pack=touch${IFS}pwn' });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/::error::коммит, на котором чинил агент, не записан/);
  });
});

describe('свипер: ветка изменилась, пока агент чинил', () => {
  const fix = (cwd: string, w: World) => commitFix(cwd, w, { 'components/tours/x.tsx': 'export const x = 2;\n' });

  it('ушла вперёд — не пушим, в PR сказано где патч', () => {
    let theirs = '';
    const s = sweep({
      agent: fix, pr: '42',
      meanwhile: (w) => {
        const c = join(w.dir, 'author');
        w.git(w.dir, 'clone', '-q', '--branch', 'feat/x', w.origin, c);
        commitFix(c, w, { 'components/tours/y.tsx': 'y\n' }, 'автор');
        w.git(c, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/x');
        theirs = w.git(c, 'rev-parse', 'HEAD');
      },
    });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe(theirs);
    const body = arg(call(s, 'pr', 'comment')[0], '--body');
    expect(body).toMatch(/не запушена/);
    expect(body).toContain('actions/runs/5');
  });

  it('откачена назад — снятый коммит не воскрешаем', () => {
    // Наш коммит продолжает и прежнюю историю, поэтому спасает не отказ пуша, а
    // сверка головы до него: пуша нет вовсе.
    const s = sweep({ agent: fix, pr: '42', meanwhile: (w) => { w.git(w.origin, 'branch', '-f', 'feat/x', 'main'); } });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe(s.mainTip);
    expect(s.out).not.toMatch(/rejected/);
    expect(arg(call(s, 'pr', 'comment')[0], '--body')).toMatch(/не запушена/);
  });

  it('изменилась в миг пуша — то же, а не красный прогон', () => {
    const s = sweep({ agent: fix, pr: '42', beforePush: 'git --git-dir="$ORIGIN" update-ref refs/heads/feat/x refs/heads/main' });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe(s.mainTip);
    expect(arg(call(s, 'pr', 'comment')[0], '--body')).toMatch(/не запушена/);
  });

  it('удалена в миг пуша — заново не создаётся', () => {
    const s = sweep({ agent: fix, pr: '42', beforePush: 'git --git-dir="$ORIGIN" update-ref -d refs/heads/feat/x' });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe('');
  });

  it('пуш отклонён, а ветка на месте — красный с причиной', () => {
    const s = sweep({
      agent: fix, pr: '42',
      meanwhile: (w) => {
        mkdirSync(join(w.origin, 'hooks'), { recursive: true });
        writeFileSync(join(w.origin, 'hooks/update'), '#!/usr/bin/env bash\nexit 1\n');
        chmodSync(join(w.origin, 'hooks/update'), 0o755);
      },
    });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/::error::push в feat\/x не прошёл/);
    expect(call(s, 'pr', 'comment')).toEqual([]);
  });

  it('удалена — пушить некуда, ветка не создаётся заново', () => {
    const s = sweep({ agent: fix, pr: '42', meanwhile: (w) => { w.git(w.origin, 'branch', '-D', 'feat/x'); } });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('feat/x')).toBe('');
  });

  it('GitHub не ответил — отказ, а не «ветка ушла» (§4.0)', () => {
    const s = sweep({ agent: fix, pr: '42', offline: true });
    expect(s.code).not.toBe(0);
    expect(call(s, 'pr', 'comment')).toEqual([]);
  });
});

describe('свипер: main и прочие исходы', () => {
  const fix = (cwd: string, w: World) => commitFix(cwd, w, { 'components/tours/x.tsx': 'export const x = 2;\n' });
  const HOT = `claude/ci-hotfix-${RUN_ID}`;

  it('main: ветка hotfix и draft-PR, сам main не тронут', () => {
    const s = sweep({ branch: 'main', agent: fix });
    expect(s.code, s.out).toBe(0);
    expect(s.tip('main')).toBe(s.base);
    expect(s.w.git(s.w.origin, 'rev-parse', `${HOT}^`)).toBe(s.base);
    const [pr] = call(s, 'pr', 'create');
    expect(pr).toContain('--draft');
    expect(arg(pr, '--head')).toBe(HOT);
    expect(call(s, 'issue', 'create')).toEqual([]);
  });

  it('main: PR открыть не дали (случай 14.12) — о готовой правке скажет задача', () => {
    const s = sweep({ branch: 'main', agent: fix, prCreateFails: true });
    expect(s.code, s.out).toBe(0);
    expect(arg(call(s, 'issue', 'create')[0], '--body')).toContain(HOT);
  });

  it('main: ветка hotfix уже есть — прогон красный, и о правке говорит задача', () => {
    const s = sweep({ branch: 'main', agent: fix, meanwhile: (w) => { w.git(w.origin, 'update-ref', `refs/heads/${HOT}`, w.git(w.origin, 'commit-tree', '-m', 'прежняя', 'main^{tree}')); } });
    expect(s.code).not.toBe(0);
    expect(arg(call(s, 'issue', 'create')[0], '--body')).toMatch(/sweep-output/);
    expect(s.w.git(s.w.origin, 'log', '-1', '--format=%s', HOT)).toBe('прежняя');
  });

  it('diagnose: в PR — комментарий, на main — задача; ветка прежняя', () => {
    const outcome = { action: 'diagnose', summary: 'нужен middleware.ts' };
    const pr = sweep({ outcome, pr: '42', hand: 'failure' });
    expect(arg(call(pr, 'pr', 'comment')[0], '--body')).toBe('CI Sweeper не стал чинить: нужен middleware.ts');
    expect(pr.tip('feat/x')).toBe(pr.base);
    const main = sweep({ outcome, branch: 'main' });
    expect(call(main, 'issue', 'create')).toHaveLength(1);
  });

  it('rerun — перезапуск упавшего рана', () => {
    const s = sweep({ outcome: { action: 'rerun', summary: 'сеть' } });
    expect(call(s, 'run', 'rerun')).toEqual([['run', 'rerun', String(RUN_ID), '--failed']]);
    // Второй раз подряд «случайно» — уже к человеку, а не по кругу.
    const again = sweep({ outcome: { action: 'rerun', summary: 'сеть' }, attempt: 2, pr: '42' });
    expect(call(again, 'run', 'rerun')).toEqual([]);
    expect(arg(call(again, 'pr', 'comment')[0], '--body')).toMatch(/Нужен человек: сеть/);
  });

  it('незнакомый исход — ничего, кроме предупреждения', () => {
    const s = sweep({ agent: fix, outcome: { action: 'merge\n::error::x', summary: 'x' }, pr: '42' });
    expect(s.code).toBe(0);
    expect(s.out).not.toMatch(/^::error::/m);
    expect(s.tip('feat/x')).toBe(s.base);
    const reads = (g: string[]) => g[1] === 'list' || g[1] === 'view' || (g[0] === 'api' && !g.some((x) => /^(-X|-f|-F|--(method|input|field|raw-field))/.test(x)));
    expect(s.gh.filter((g) => g.join(' ') !== '' && !reads(g))).toEqual([]);
  });
});

// ── Триаж задач ─────────────────────────────────────────────────────────────

const triage = loadWorkflow('.github/workflows/issue-triage.yml');

function runTriage(out: string | null, pending: number[], hand: 'success' | 'failure' = 'success') {
  const w = world({ 'a.txt': 'a\n' });
  writeFileSync(join(w.dir, 'issues.json'), JSON.stringify(pending.map((number) => ({ number, title: 't', body: 'b' }))));
  const cwd = join(w.dir, 'seed');
  const agentTemp = join(w.dir, 'at'); const writeTemp = join(w.dir, 'wt');
  mkdirSync(agentTemp); mkdirSync(writeTemp);
  const steps: Record<string, { outputs: Record<string, string>; outcome?: string }> = {};
  const ctx: Ctx = { github: { repository: REPO, token: 'ghs_test' }, steps };
  const job = triage.jobs.triage;
  const collect = stepByName(job, 'Collect untriaged issues');
  steps[collect.id ?? ''] = { outputs: runStep(w, collect, ctx, cwd, agentTemp).outputs, outcome: 'success' };
  // Агент переписывает и свой список, и вывод: доверять можно только собранному до него.
  writeFileSync(join(cwd, '.agent-out/issues.json'), JSON.stringify([{ number: 999 }]));
  if (out !== null) writeFileSync(join(cwd, '.agent-out/triage.json'), out);
  steps.hand = { outputs: {}, outcome: hand };
  const result = stepByName(job, OUT);
  if (evalIf(result.if, ctx)) steps[result.id ?? ''] = { outputs: runStep(w, result, ctx, cwd, agentTemp).outputs, outcome: 'success' };
  const wctx: Ctx = { ...ctx, steps: {}, needs: { triage: { outputs: jobOutputs(job, ctx) } } };
  const writer = triage.jobs.labels;
  const ran = evalIf(writer.if, wctx);
  let r: Ran = { code: 0, out: '', outputs: {} };
  if (ran) {
    transfer(job, writer, cwd, agentTemp, writeTemp);
    r = runStep(w, stepByName(writer, 'Разметка — применить вывод триажа'), wctx, writeTemp, writeTemp);
  }
  return { ran, r, edits: w.gh().filter((g) => g[1] === 'edit'), comments: w.gh().filter((g) => g[1] === 'comment') };
}

describe('триаж: запись по выводу агента', () => {
  it('размечает собранные задачи; triaged ставит сам; комментарий — до 1500 знаков', () => {
    const t = runTriage(JSON.stringify([
      { number: 7, labels: ['type-bug', 'size-S'], comment: 'я'.repeat(3000) },
      { number: 8, labels: ['needs-owner'] },
    ]), [7, 8]);
    expect(t.r.code, t.r.out).toBe(0);
    expect(t.edits).toEqual([
      ['issue', 'edit', '7', '--add-label', 'size-S,triaged,type-bug'],
      ['issue', 'edit', '8', '--add-label', 'needs-owner,triaged'],
    ]);
    expect(t.comments).toEqual([['issue', 'comment', '7', '--body', 'я'.repeat(1500)]]);
  });

  it('лейбл не из белого списка не ставится', () => {
    // До 22.12 белый список не действовал: `$ok | index(.)` искал сам список в
    // себе и пропускал любой лейбл — в том числе включающий чужую автоматику.
    const t = runTriage(JSON.stringify([{ number: 7, labels: ['security-review', 'evo-approved', 'type-bug', 'size-S', 5, null] }]), [7]);
    expect(t.edits).toEqual([['issue', 'edit', '7', '--add-label', 'size-S,triaged,type-bug']]);
  });

  it('безопасность, деньги и крупное руку не запускают — это решает код, а не агент', () => {
    for (const l of ['type-safety', 'type-money', 'size-L', 'needs-owner']) {
      const [e] = runTriage(JSON.stringify([{ number: 7, labels: [l, 'type-bug', 'size-S', 'agent-proposal'] }]), [7]).edits;
      expect(e[4].split(',').sort()).toEqual([...new Set([l, 'type-bug', 'size-S', 'needs-owner', 'triaged'])].sort());
    }
    const [ok] = runTriage(JSON.stringify([{ number: 7, labels: ['type-bug', 'size-S', 'agent-proposal'] }]), [7]).edits;
    expect(ok[4]).toBe('agent-proposal,size-S,triaged,type-bug');
  });

  it('без типа или объёма — к владельцу, а не в «размечено» без следа', () => {
    for (const labels of [undefined, [], 'size-S', ['agent-proposal'], ['type-bug', 'agent-proposal'], ['size-S', 'agent-proposal'], ['чужой']]) {
      const [e] = runTriage(JSON.stringify([{ number: 7, labels }, { number: 8, labels: ['type-bug', 'size-S'] }]), [7, 8]).edits;
      expect(e[4].split(','), JSON.stringify(labels)).toEqual(expect.arrayContaining(['needs-owner', 'triaged']));
      expect(e[4]).not.toContain('agent-proposal');
    }
  });

  it('повтор номера — одна запись: лейблы складываются, опасный не теряется', () => {
    const t = runTriage(JSON.stringify([
      { number: 7, labels: ['type-bug', 'size-S', 'agent-proposal'] },
      { number: 7, labels: ['type-safety'], comment: 'a' }, { number: 7, comment: 'b' },
      { number: 8, labels: ['type-bug', 'size-M'] },
    ]), [7, 8]);
    expect(t.r.code, t.r.out).toBe(0);
    expect(t.edits.map((e) => [e[2], e[4]])).toEqual([
      ['7', 'needs-owner,size-S,triaged,type-bug,type-safety'], ['8', 'size-M,triaged,type-bug'],
    ]);
    expect(t.comments).toEqual([['issue', 'comment', '7', '--body', 'a']]);
  });

  it('номер не из собранного списка не трогается — даже если агент переписал список', () => {
    const t = runTriage(JSON.stringify([{ number: 999, labels: ['size-S'], comment: 'x' }, { number: '7' }, 'мусор', { number: 7 }]), [7]);
    expect(t.r.code, t.r.out).toBe(0);
    expect(t.edits.map((e) => e[2])).toEqual(['7']);
    expect(t.comments).toEqual([]);
  });

  it('не массив — ничего; вывода нет или рука упала — работа записи не идёт', () => {
    expect(runTriage('{"number":7}', [7]).edits).toEqual([]);
    expect(runTriage(null, [7]).ran).toBe(false);
    expect(runTriage('[{"number":7}]', [7], 'failure').ran).toBe(false);
  });
});

// ── Летописец ───────────────────────────────────────────────────────────────

const chronicle = loadWorkflow('.github/workflows/weekly-chronicle.yml');

function runChronicle(agent: (cwd: string, w: World) => void) {
  const w = world({ '.claude/MEMORY.md': 'было\n', 'lib/x.ts': 'x\n' });
  const cwd = join(w.dir, 'seed');
  const writeCwd = join(w.dir, 'fresh');
  const agentTemp = join(w.dir, 'at'); const writeTemp = join(w.dir, 'wt');
  mkdirSync(agentTemp); mkdirSync(writeTemp);
  const steps: Record<string, { outputs: Record<string, string>; outcome?: string }> = { hand: { outputs: {}, outcome: 'success' } };
  const ctx: Ctx = { github: { repository: REPO, token: 'ghs_test' }, steps };
  const job = chronicle.jobs.chronicle;
  runStep(w, stepByName(job, 'Каталог вывода агента вне git'), ctx, cwd, agentTemp);
  // Переходник xAI лежит в рабочей копии отдельной выборкой, со своим .git.
  w.git(cwd, 'init', '-q', '.xai-shim');
  write(cwd, { '.xai-shim/scripts/shim.mjs': 'x\n', '.agent-out/problem.json': '{}' });
  agent(cwd, w);
  const result = stepByName(job, OUT);
  const r1 = runStep(w, result, ctx, cwd, agentTemp);
  steps[result.id ?? ''] = { outputs: r1.outputs, outcome: r1.code === 0 ? 'success' : 'failure' };
  const wctx: Ctx = { ...ctx, steps: {}, needs: { chronicle: { outputs: jobOutputs(job, ctx) } } };
  const writer = chronicle.jobs['chronicle-pr'];
  const ran = evalIf(writer.if, wctx);
  let r2: Ran = { code: 0, out: '', outputs: {} };
  if (ran) {
    transfer(job, writer, cwd, agentTemp, writeTemp);
    w.git(w.dir, 'clone', '-q', '--depth', '1', `file://${w.origin}`, writeCwd);
    r2 = runStep(w, stepByName(writer, 'Хроника — ветка и draft-PR'), wctx, writeCwd, writeTemp);
  }
  const branches = w.git(w.origin, 'branch', '--format=%(refname:short)').split('\n').filter((b) => b !== 'main');
  return { w, first: r1, ran, second: r2, branches, gh: w.gh() };
}

describe('летописец: запись по выводу агента', () => {
  it('хроника уезжает веткой и draft-PR; в коммите только MEMORY.md', () => {
    const c = runChronicle((cwd) => {
      // Агент начинает с копии: правку самого .claude/MEMORY.md ему не дадут.
      expect(readFileSync(join(cwd, '.agent-out/MEMORY.md'), 'utf8')).toBe('было\n');
      writeFileSync(join(cwd, '.agent-out/MEMORY.md'), 'стало\n');
    });
    expect(c.first.code, c.first.out).toBe(0);
    expect(c.second.code, c.second.out).toBe(0);
    expect(c.branches).toHaveLength(1);
    expect(c.w.git(c.w.origin, 'diff', '--name-only', 'main', c.branches[0])).toBe('.claude/MEMORY.md');
    expect(c.w.git(c.w.origin, 'show', `${c.branches[0]}:.claude/MEMORY.md`)).toBe('стало');
    expect(c.gh.filter((g) => g[1] === 'create' && g.includes('--draft'))).toHaveLength(1);
  });

  it('агент тронул файл репозитория или опустошил копию — отказ, работа записи не идёт', () => {
    for (const files of [
      { 'lib/x.ts': 'y\n' }, { '.agent-out/MEMORY.md': 'стало\n', 'lib/новый.ts': 'y\n' }, { '.agent-out/MEMORY.md': '' },
    ]) {
      const c = runChronicle((cwd) => write(cwd, files));
      expect(c.first.code).not.toBe(0);
      expect(c.ran).toBe(false);
      expect(c.branches).toEqual([]);
    }
  });

  it('хроника не изменилась — ни ветки, ни PR, и это не отказ', () => {
    const c = runChronicle(() => {});
    expect(c.first.code, c.first.out).toBe(0);
    expect(c.ran).toBe(false);
  });
});
