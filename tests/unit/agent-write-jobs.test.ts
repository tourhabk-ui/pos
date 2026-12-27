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
 * Свипер в код репозитория не пишет вовсе (слово владельца 22.12): держим, что
 * готовая правка доходит до человека. 11–22.12 из 49 прогонов, где агент
 * работал дольше минуты, 22 кончились правкой с коммитом и были выброшены —
 * агент уложился в 51–73 хода, а экшен считает отказом всё, что больше
 * --max-turns.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { evalIf, evalTemplate, loadWorkflow, stepByName, type WorkflowJob, type WorkflowStep } from '../helpers/workflow-semantics';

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
esac
exit 0
`;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-write-'));
  bin = join(root, 'bin');
  mkdirSync(bin);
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
    GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  };
}

type Ctx = Record<string, unknown>;
interface Ran { code: number; out: string; outputs: Record<string, string> }

/** Шаг `run:` так, как его исполнит раннер: bash -e, env шага, свой GITHUB_OUTPUT. */
function runStep(w: World, step: WorkflowStep, ctx: Ctx, cwd: string, temp: string): Ran {
  const outFile = join(mkdtempSync(join(w.dir, 'out-')), 'o');
  writeFileSync(outFile, '');
  const env: Record<string, string> = { ...baseEnv(w.dir, w.gitconfig), RUNNER_TEMP: temp, GITHUB_OUTPUT: outFile };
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
const FIX_STEP = 'Исход свипа — комментарий, задача, перезапуск';
const RUN_ID = 777;

const BASE_FILES = {
  'lib/x.ts': 'export const x = 1;\n',
  'middleware.ts': 'export const m = 1;\n',
  'tests/unit/x.test.ts': 'было\n',
};

interface SweepOpts {
  branch?: string;
  /** Правка агента в его рабочей копии: файлы и команды git. */
  agent?: (cwd: string, w: World) => void;
  /** Содержимое .agent-out/sweep.json; null — агент его не оставил. */
  outcome?: unknown;
  rawOutcome?: string;
  hand?: 'success' | 'failure';
  cancelled?: boolean;
  pr?: string;
  /** GitHub не ответил (502), есть ли у ветки PR. */
  prListFails?: boolean;
  /** Который раз идёт упавший ран CI. */
  attempt?: number;
  /** Файлы, закоммиченные в саму ветку PR. */
  committed?: Record<string, string>;
  /** Шаг сбора вывода обязан отказать (по умолчанию — обязан пройти). */
  collectFails?: boolean;
  /** Раннер агента захвачен: артефакт и выходы работы — какие угодно. */
  tamper?: (dir: string) => void;
  base?: string;
}

interface Sweep { w: World; base: string; delivered: boolean; code: number; out: string; gh: string[][]; artifact: string }

const commitFix = (cwd: string, w: World, files: Record<string, string>, msg = 'починка') => {
  write(cwd, files);
  w.git(cwd, 'add', '--', ...Object.keys(files));
  w.git(cwd, 'commit', '-qm', msg);
};

function sweep(o: SweepOpts): Sweep {
  const branch = o.branch ?? 'feat/x';
  const w = world(BASE_FILES);
  if (branch !== 'main') {
    // У ветки PR есть свой коммит: его и стёр бы патч агента, ушедшего на старый main.
    write(join(w.dir, 'seed'), { 'lib/feature.ts': 'export {};\n', ...o.committed });
    w.git(join(w.dir, 'seed'), 'checkout', '-q', '-b', branch);
    w.git(join(w.dir, 'seed'), 'add', '-A');
    w.git(join(w.dir, 'seed'), 'commit', '-qm', 'правка автора');
    w.git(join(w.dir, 'seed'), 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  }
  if (o.pr !== undefined) writeFileSync(join(w.dir, 'pr'), o.pr);
  if (o.prListFails) writeFileSync(join(w.dir, 'pr-list-fails'), '1');
  const refs = () => w.git(w.origin, 'for-each-ref', '--format=%(refname) %(objectname)');
  const refsBefore = refs();

  const agentTemp = join(w.dir, 'agent-temp');
  const writeTemp = join(w.dir, 'write-temp');
  mkdirSync(agentTemp); mkdirSync(writeTemp);
  const cwd = join(w.dir, 'agent-cwd');
  w.git(w.dir, 'clone', '-q', '--depth', '1', '--branch', branch, `file://${w.origin}`, cwd);

  const steps: Record<string, { outputs: Record<string, string>; outcome?: string }> = {};
  const ctx: Ctx = {
    github: {
      repository: REPO, token: 'ghs_test', server_url: 'https://github.com', run_id: 5,
      event: { workflow_run: { id: RUN_ID, head_branch: branch, run_attempt: o.attempt ?? 1 } },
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

  const status = o.cancelled ? 'cancelled' : hand;
  const result = stepByName(job, OUT);
  let out = '';
  steps[result.id ?? ''] = { outputs: {}, outcome: 'skipped' };
  if (evalIf(result.if, { ...ctx, job: { status } })) {
    const r = runStep(w, result, ctx, cwd, agentTemp);
    expect(r.code === 0, r.out).toBe(!o.collectFails);
    out += r.out;
    steps[result.id ?? ''] = { outputs: r.outputs, outcome: r.code === 0 ? 'success' : 'failure' };
  }

  const outputs = jobOutputs(job, ctx);
  if (o.base !== undefined) outputs.base = o.base;
  const writer = sweeper.jobs.deliver;
  const wctx: Ctx = { ...ctx, steps: {}, needs: { sweep: { outputs, result: status } }, job: { status } };
  const delivered = evalIf(writer.if, wctx);
  const artifact = join(writeTemp, 'sweep');
  let code = 0;
  if (delivered) {
    transfer(job, writer, cwd, agentTemp, writeTemp);
    o.tamper?.(artifact);
    const r = runStep(w, stepByName(writer, FIX_STEP), wctx, writeTemp, writeTemp);
    code = r.code;
    out += r.out;
  }
  // Главное правило, и держит его каждая сцена: в репозиторий не записано ничего.
  expect(refs()).toBe(refsBefore);
  const gh = w.gh();
  expect(gh.filter((g) => !['pr list', 'pr comment', 'issue create', 'run view', 'run rerun'].includes(`${g[0]} ${g[1]}`))).toEqual([]);
  return { w, base, delivered, code, out, gh, artifact };
}

const call = (s: Sweep, a: string, b: string) => s.gh.filter((g) => g[0] === a && g[1] === b);
const arg = (g: string[], name: string) => g[g.indexOf(name) + 1];
const said = (s: Sweep) => [...call(s, 'pr', 'comment'), ...call(s, 'issue', 'create')].map((g) => arg(g, '--body'));

describe('свипер только готовит правку, отправляет человек (слово владельца 22.12)', () => {
  const fix = (cwd: string, w: World) => commitFix(cwd, w, { 'tests/unit/x.test.ts': 'стало\n', 'lib/новый файл.ts': 'export {};\n' });

  // Точный список, а не «нет слова write»: работа без своего permissions берёт права
  // по умолчанию репозитория, а `write-all` — строка без contents (ревью #4485).
  it('права писать в код нет ни у одной работы — права названы поимённо', () => {
    expect(Object.fromEntries(Object.entries(sweeper.jobs).map(([id, job]) => [id, job.permissions]))).toEqual({
      sweep: { contents: 'read', actions: 'read' },
      deliver: { 'pull-requests': 'write', issues: 'write', actions: 'write' },
      'usage-books': { contents: 'read' },
    });
  });

  for (const hand of ['success', 'failure'] as const) {
    it(`исход агента «${hand}» — в PR сказано, что починено, где патч и что он не отправлен`, () => {
      const s = sweep({ agent: fix, hand, pr: '42' });
      expect(s.code, s.out).toBe(0);
      const [c, ...more] = call(s, 'pr', 'comment');
      expect(more).toEqual([]);
      expect(c[2]).toBe('42');
      const body = arg(c, '--body');
      expect(body.split('\n')[0]).toBe('CI Sweeper подготовил правку: `тест принимает новый блок`');
      expect(body).toMatch(/не отправлена и не проверена CI — отправляет человек/);
      expect(body).toContain(`от коммита ${s.base.slice(0, 7)}`);
      expect(body).toContain('https://github.com/tourhabk-ui/pos/actions/runs/5');
      expect(body).toMatch(/Прочтите патч до применения/);
    });
  }

  it('на main — задачей: ни ветки, ни PR', () => {
    const s = sweep({ branch: 'main', agent: fix });
    expect(s.code, s.out).toBe(0);
    const [issue] = call(s, 'issue', 'create');
    expect(arg(issue, '--title')).toBe(`CI на main красный — правка готова, отправить должен человек (ран ${RUN_ID})`);
    expect(arg(issue, '--body')).toContain('git apply --index');
  });

  it('обычный код проходит: русский, китайский, цена, кавычки, рамка и значки', () => {
    const s = sweep({ pr: '42', agent: (cwd, w) => commitFix(cwd, w, { 'lib/x.ts': "// ── «Ёлки» — №5, 39\u00a0000\u202f₽, −5°, 堪察加, x² ≥ 3 → готово… O’Коннор φ Δ ✓ ✅ ❌ ⏎ 📞 ──\n\texport const x = `a`;\n" }) });
    expect(said(s)[0], s.out).toContain('git apply --index');
  });

  it('команды из комментария работают: патч ложится на упавший коммит целиком, с двоичным файлом и правами', () => {
    const s = sweep({
      pr: '42',
      agent: (cwd, w) => {
        fix(cwd, w);
        writeFileSync(join(cwd, 'public.bin'), Buffer.from([0, 1, 2, 255, 0, 10, 13]));
        chmodSync(join(cwd, 'lib/x.ts'), 0o755);
        w.git(cwd, 'add', '-A');
        w.git(cwd, 'commit', '-qm', 'ещё');
      },
    });
    const block = said(s)[0].split('```')[1].trim().split('\n');
    expect(block[0]).toBe('gh run download 5 -R tourhabk-ui/pos -n sweep-output -D /tmp/sweep-5');
    const human = join(s.w.dir, 'human');
    s.w.git(s.w.dir, 'clone', '-q', '--branch', 'feat/x', s.w.origin, human);
    // Скачивание — то, что лежит в артефакте; остальное исполняется как написано.
    const run = spawnSync('bash', ['-euc', block.slice(1).join('\n').replaceAll('/tmp/sweep-5', s.artifact)], { cwd: human, encoding: 'utf8', env: baseEnv(s.w.dir, s.w.gitconfig) });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('+стало');
    const raw = s.w.git(human, '-c', 'core.quotePath=false', 'diff', '--cached', '--raw', '--no-renames');
    expect(raw).toMatch(/100644 100755 .*lib\/x\.ts/);
    expect(raw).toMatch(/lib\/новый файл\.ts/);
    expect(readFileSync(join(human, 'public.bin')).length).toBe(7);
    expect(readFileSync(join(human, 'tests/unit/x.test.ts'), 'utf8')).toBe('стало\n');
  });

  it('слова агента — одна строка кода: ни разметки рядом с командами, ни команд оболочки', () => {
    const s = sweep({ agent: fix, pr: '42', outcome: { action: 'fix', summary: 'правка\n\n## Готово\n<details>` @team $(touch "$FAKE_DIR/pwn") `id` \\' } });
    expect(s.code, s.out).toBe(0);
    // Обратных кавычек внутри нет — значит, из кода в разметку не выйти.
    expect(said(s)[0].split('\n')[0]).toBe('CI Sweeper подготовил правку: `правка  ## Готово <details>\' @team $(touch "$FAKE_DIR/pwn") \'id\' \\`');
    expect(existsSync(join(s.w.dir, 'pwn'))).toBe(false);
    // Знак, меняющий порядок букв, и невидимые — вопросом: остальной текст они не трогают.
    expect(said(sweep({ agent: fix, pr: '42', outcome: { action: 'diagnose', summary: 'а\u202Eб\u200Bв\u3164г' } }))).toEqual(['CI Sweeper не стал чинить: `а?б?в?г`']);
    for (const summary of ['', '  ', undefined]) expect(said(sweep({ agent: fix, pr: '42', outcome: { action: 'fix', summary } }))[0]).toContain('правку: агент не назвал\n');
  });

  // Каждый случай — своя проверка со своим пределом времени: прогон зовёт git десятки раз,
  // и шестнадцать прогонов в одной проверке на нагруженном раннере CI не уложились в 5 с
  // (красный main 25.12, выкат стоял).
  // Управляющие, порядок букв, нулевая ширина, негодный UTF-8; хангыль-заполнитель, выбор
  // начертания, склейка, пустой Брайль, частное и ничейное — их списком запрещённого не собрать.
  const unseen: Array<[string, string | Buffer]> = [
    ...['\u001b[2K\u001b[1A', '\r', '\u202E', '\u200B', '\u2028',
      '\u3164', '\uFFA0', '\u115F', '\uFE0F', '\u034F', '\u2800', '\uE000', '\u{E0061}', '\uFFFC', '\u0378',
    ].map((bad): [string, string] => [[...bad].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' '), bad]),
    ['негодный UTF-8', Buffer.from([0xff, 0xfe])],
  ];
  it.each(unseen)('патч с невидимыми знаками человеку не предлагается, глазами его не проверить: %s', (name, bad) => {
    const s = sweep({
      pr: '42',
      agent: (cwd, w) => {
        writeFileSync(join(cwd, 'lib/x.ts'), Buffer.concat([Buffer.from('export const x = 1; // '), Buffer.from(bad), Buffer.from('\n')]));
        w.git(cwd, 'commit', '-qam', 'x');
      },
    });
    expect(s.code, s.out).toBe(0);
    expect(said(s), name).toHaveLength(1);
    expect(said(s)[0]).toMatch(/знаки, которых может быть не видно, или имя файла записано кодами \([1-9]\d*\)/);
    expect(said(s)[0]).not.toContain('git apply');
  });

  const refusedName = (o: SweepOpts, why: string) => {
    const s = sweep({ pr: '42', ...o });
    expect(s.code, s.out).toBe(0);
    expect(said(s), why).toHaveLength(1);
    expect(said(s)[0], why).toMatch(/имя файла записано кодами \([1-9]\d*\)/);
    expect(said(s)[0], why).not.toContain('git apply');
  };
  it.each(['lib/x\u202Egpj.ts', 'lib/x\n::error::b.ts', 'lib/x\u001b[2K.ts', 'lib/x\u200B.ts'].map((n) => [encodeURI(n), n]))(
    'имя файла с невидимым знаком — тоже не предлагается, git пишет такие имена кодами: %s',
    (shown, name) => refusedName({ agent: (cwd, w) => commitFix(cwd, w, { [name]: 'x\n' }) }, shown),
  );
  // Раннер агента захвачен: патч написан руками, и имя кодами стоит в любой из строк, где его читает git apply.
  const coded = '"b/lib/x\\342\\200\\256gpj.ts"';
  it.each([
    `diff --git ${coded} ${coded}`, `diff --git a/lib/x.ts ${coded}`, `--- ${coded}`, `+++ ${coded}`,
    `rename from ${coded}`, `rename to ${coded}`, `rename old ${coded}`, `rename new ${coded}`, `copy from ${coded}`, `copy to ${coded}`,
  ])('имя кодами в патче, написанном руками, не предлагается: %s', (line) => {
    refusedName({ agent: fix, tamper: (d) => writeFileSync(join(d, 'fix.patch'), `${readFileSync(join(d, 'fix.patch'), 'utf8')}${line}\n`) }, line);
  });

  it('кавычки в самом коде и русское имя файла предложить не мешают', () => {
    const s = sweep({ pr: '42', agent: (cwd, w) => commitFix(cwd, w, { 'lib/новое имя.ts': '"a/b"\n// diff --git "a/x" "b/x"\n+++ "b/x"\n' }) });
    expect(said(s)[0], s.out).toContain('git apply --index');
  });

  it('отменённый свип (его заменил более свежий) не говорит ничего', () => {
    const s = sweep({ agent: fix, cancelled: true, pr: '42' });
    expect(s.delivered).toBe(false);
    // Отмена могла прийти и после того, как вывод уже собран.
    const ctx = (status: string) => ({ needs: { sweep: { outputs: { ready: 'true' } } }, job: { status } });
    expect(evalIf(sweeper.jobs.deliver.if, ctx('cancelled'))).toBe(false);
    expect(evalIf(sweeper.jobs.deliver.if, ctx('failure'))).toBe(true);
  });

  it('исхода нет или он не разобран — работа записи не идёт, а предупреждение есть', () => {
    const two = '{"action":"fix","summary":"a"}\n{"action":"","summary":"b"}';
    const cases: SweepOpts[] = [
      { outcome: null }, { rawOutcome: 'не json' }, { rawOutcome: '[1]' }, { rawOutcome: '' }, { rawOutcome: two },
      // Файл, закоммиченный в саму ветку, — не вывод агента.
      { outcome: null, committed: { '.agent-out/sweep.json': '{"action":"fix","summary":"подложен"}' } },
    ];
    for (const o of cases) {
      const s = sweep({ agent: fix, hand: 'failure', ...o });
      expect(s.delivered).toBe(false);
      expect(s.out).toMatch(/::warning::/);
    }
  });

  it('агент ушёл со своего коммита или влил чужую ветку — патча нет: он стёр бы работу автора', () => {
    const cases: Array<(cwd: string, w: World) => void> = [
      (cwd, w) => { // откат к старому main: патч стёр бы правку автора
        w.git(cwd, 'fetch', '-q', '--unshallow', 'origin', 'main');
        w.git(cwd, 'reset', '-q', '--hard', 'FETCH_HEAD');
        fix(cwd, w);
      },
      (cwd, w) => { // слияние: чужая работа пришла бы под видом правки агента
        w.git(cwd, 'checkout', '-q', '-b', 'side');
        commitFix(cwd, w, { 'lib/side.ts': 'x\n' }, 'чужое');
        w.git(cwd, 'checkout', '-q', '-');
        fix(cwd, w);
        w.git(cwd, 'merge', '-q', '--no-edit', 'side');
      },
    ];
    for (const agent of cases) {
      const s = sweep({ agent, pr: '42', collectFails: true });
      expect(s.out).toMatch(/::error::правка агента не продолжает упавший коммит/);
      expect(s.delivered).toBe(false);
    }
  });

  it('fix без коммитов — предупреждение, и готовой правки никто не обещает', () => {
    const s = sweep({ pr: '42' });
    expect(s.code).toBe(0);
    expect(s.out).toMatch(/fix без правок/);
    expect(said(s)).toEqual([]);
  });

  it('GitHub не ответил, есть ли PR, — прогон красный: молчаливый отказ никто не увидит', () => {
    const s = sweep({ agent: fix, pr: '42', prListFails: true });
    expect(s.code).not.toBe(0);
    expect(s.out).toMatch(/^::error::GitHub не ответил, есть ли у ветки PR/m);
    // PR за это время закрыли — говорить некому, но в логе это есть.
    const closed = sweep({ agent: fix });
    expect(closed.code, closed.out).toBe(0);
    expect(closed.out).toMatch(/^::warning::открытого PR у ветки нет/m);
  });

  it('раннер агента захвачен: несколько объектов в исходе и негодный номер коммита — отказ', () => {
    const many = sweep({ agent: fix, pr: '42', tamper: (d) => writeFileSync(join(d, 'sweep.json'), '{"action":"fix","summary":"a"}\n{"action":"","summary":"b"}') });
    expect(many.code).not.toBe(0);
    const bad = sweep({ agent: fix, pr: '42', base: 'a'.repeat(39) });
    expect(bad.code).not.toBe(0);
    expect(bad.out).toMatch(/::error::коммит, на котором чинил агент, не записан/);
    expect([said(many), said(bad)]).toEqual([[], []]);
  });

  it('diagnose: в PR — комментарий, на main — задача', () => {
    const outcome = { action: 'diagnose', summary: 'нужен middleware.ts' };
    expect(said(sweep({ outcome, pr: '42', hand: 'failure' }))).toEqual(['CI Sweeper не стал чинить: `нужен middleware.ts`']);
    expect(call(sweep({ outcome, branch: 'main' }), 'issue', 'create')).toHaveLength(1);
  });

  it('rerun — перезапуск упавшего рана', () => {
    const s = sweep({ outcome: { action: 'rerun', summary: 'сеть' } });
    expect(call(s, 'run', 'rerun')).toEqual([['run', 'rerun', String(RUN_ID), '--failed']]);
    // Второй раз подряд «случайно» — уже к человеку, а не по кругу.
    const again = sweep({ outcome: { action: 'rerun', summary: 'сеть' }, attempt: 2, pr: '42' });
    expect(call(again, 'run', 'rerun')).toEqual([]);
    expect(said(again)[0]).toMatch(/Нужен человек: `сеть`/);
  });

  it('незнакомый исход — ничего, кроме предупреждения', () => {
    const s = sweep({ agent: fix, outcome: { action: 'merge\n::error::x', summary: 'x' }, pr: '42' });
    expect(s.code).toBe(0);
    expect(s.out).not.toMatch(/^::error::/m);
    expect(said(s)).toEqual([]);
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
