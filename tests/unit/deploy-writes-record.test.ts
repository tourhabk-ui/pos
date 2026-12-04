// @vitest-environment node
/**
 * Запись выката: deploy.yml после сверки пишет GitHub Deployment «этот sha на
 * проде» (15.10, выкат только проверенного sha; статья Anthropic о source
 * control, находка AR-deploy).
 *
 * Зачем запись. Без автодеплоя образ ПРЕДЫДУЩЕГО коммита строится после ЕГО
 * CI и кончается позже пуша нашего на 15–60 минут — built_at маркера прода
 * его от нашего не отличает (#1762, только хуже), а sha маркер не знает
 * (reason no_git_head). Запись называет коммит, и по ней
 * scripts/wait-for-deploy.sh отвечает точно (сторож wait-for-deploy-record).
 *
 * Запись обязана говорить правду о проде, а не о намерении. Поэтому сторож
 * держит связку целиком и судит ПОВЕДЕНИЕ (CLAUDE.md §4, 13.10):
 *  - джобу дано право писать записи, шаг стоит после сверки и до смоука;
 *  - шаг сверки ИСПОЛНЯЕТСЯ целиком (заглушки curl и sleep, настоящий git):
 *    в выход уходит sha, который сверка доказала, а не эхо заказа из панели;
 *    образ предыдущего коммита, начатый до нашего заказа сборки, за наш не
 *    сходит — прежний запас 600 с от времени коммита его принимал; образ,
 *    начатый после нашего заказа, сходит за наш, только если последний заказ
 *    в панели содержит наш коммит (замечание ревью 15.10: старший коммит,
 *    заказанный следом, иначе записался бы как наш);
 *  - шаг записи ИСПОЛНЯЕТСЯ с заглушкой gh: тело запроса, статус success,
 *    отказ записи не роняет джоб, пустой sha — записи нет, но вслух;
 *  - выкат, чей контейнер назвал в /api/health migrations.state = failed
 *    (схема отстаёт от кода, аудит 15.10, A08), не признаётся: шаг красный,
 *    записи нет; «не узнали» — предупреждение, запись пишется.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadWorkflow,
  stepByName,
  evalIf,
  evalTemplate,
  type WorkflowStep,
} from '../helpers/workflow-semantics';

const deploy = loadWorkflow('.github/workflows/deploy.yml');
const job = deploy.jobs['deploy'];
const ASK = 'Ask Timeweb to build this commit';
const VERIFY = 'Verify deploy reached production';
const RECORD = 'Запись выката — этот sha на проде';
const SMOKE = 'Production smoke (каталог, деталь маршрута, MCP read)';

const REPO = 'tourhabk-ui/pos';
const RUN_URL = `https://github.com/${REPO}/actions/runs/4242`;

// curl: Timeweb (панель, список сборок, заказ) и /version.json прода.
const CURL_STUB = `#!/usr/bin/env bash
out=""; wfmt=""; method=""; url=""; data=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2;;
    -w) wfmt="$2"; shift 2;;
    -X) method="$2"; shift 2;;
    -d|--data) data="$2"; shift 2;;
    -H|--max-time) shift 2;;
    http*) url="$1"; shift;;
    *) shift;;
  esac
done
[ -n "$method" ] || { [ -n "$data" ] && method=POST || method=GET; }
printf '%s\\t%s\\n' "$method" "$url" >> "$FAKE_DIR/curl.log"
case "$url" in
  */version.json) key=served;;
  */api/health) key=health;;
  */deploys\\?*) key=deploys;;
  */deploy) key=deploy;;
  */apps/198048) key=app;;
  *) key=other;;
esac
# Последовательность ответов: <key>.seq — имя ответа на каждый вызов по
# порядку, последний повторяется.
if [ -f "$FAKE_DIR/$key.seq" ]; then
  n=$(cat "$FAKE_DIR/$key.n" 2>/dev/null || echo 0)
  total=$(wc -l < "$FAKE_DIR/$key.seq")
  idx=$(( n < total ? n + 1 : total ))
  echo $((n + 1)) > "$FAKE_DIR/$key.n"
  key=$(sed -n "\${idx}p" "$FAKE_DIR/$key.seq")
fi
code=$(cat "$FAKE_DIR/$key.code" 2>/dev/null || echo 200)
body=$(cat "$FAKE_DIR/$key.json" 2>/dev/null || echo '{}')
if [ -n "$out" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi
[ -z "$wfmt" ] || printf '%s' "$code"
exit 0
`;

// gh: запись выката и её статус; тело запроса сохраняется для проверки.
const GH_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_DIR/gh.log"
input=""
prev=""
for a in "$@"; do
  [ "$prev" = "--input" ] && input="$a"
  prev="$a"
done
case "$*" in
  *"/statuses"*) [ ! -f "$FAKE_DIR/status-fail" ] || { echo "HTTP 422: status refused" >&2; exit 1; } ;;
  *"/deployments"*)
    [ -z "$input" ] || cp "$input" "$FAKE_DIR/deploy-body.json"
    [ ! -f "$FAKE_DIR/deploy-fail" ] || { echo "HTTP 403: Resource not accessible by integration" >&2; exit 1; }
    cat "$FAKE_DIR/deploy-id" 2>/dev/null || echo 4242 ;;
esac
exit 0
`;

const SLEEP_STUB = '#!/usr/bin/env bash\nexit 0\n';

let work: string;
let bin: string;
let repo: string;
let C0 = ''; // старый коммит — прод на нём, если выкат не доехал
let C1 = ''; // коммит, который проверил CI и чью сборку заказали
let C2 = ''; // более новый коммит (его заказ мог прийти следом)
let NEED = 0; // время коммита C1, epoch

function git(args: string[], cwd = repo): string {
  return execFileSync('git', ['-c', 'color.ui=false', ...args], { cwd, encoding: 'utf-8' }).trim();
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'deploy-record-'));
  bin = join(work, 'bin');
  mkdirSync(bin);
  for (const [name, body] of [['curl', CURL_STUB], ['gh', GH_STUB], ['sleep', SLEEP_STUB]] as const) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  repo = join(work, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'user.name', 'test']);
  const commit = (file: string, msg: string) => {
    writeFileSync(join(repo, file), `${msg}\n`);
    git(['add', file]);
    git(['commit', '-q', '-m', msg]);
    return git(['rev-parse', 'HEAD']);
  };
  C0 = commit('a.ts', 'старая правка');
  C1 = commit('b.ts', 'правка, прошедшая CI');
  C2 = commit('c.ts', 'правка следом');
  NEED = Number(git(['show', '-s', '--format=%ct', C1]));
});

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

function ctx(outputs: Record<string, Record<string, string>> = {}, eventName = 'workflow_run'): Record<string, unknown> {
  return {
    github: {
      event_name: eventName,
      repository: REPO,
      sha: C2,
      run_id: 4242,
      server_url: 'https://github.com',
      token: 'ghs_test',
      event: { workflow_run: eventName === 'workflow_run' ? { head_sha: C1, conclusion: 'success', event: 'push', head_repository: { full_name: REPO } } : undefined },
    },
    secrets: { TIMEWEB_TOKEN: 'tw-token' },
    vars: {},
    env: deploy.env ?? {},
    steps: Object.fromEntries(Object.entries(outputs).map(([id, o]) => [id, { outputs: o }])),
  };
}

function stepEnv(step: WorkflowStep, c: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { ...(deploy.env ?? {}) };
  for (const [k, v] of Object.entries(step.env ?? {})) {
    const val = evalTemplate(v, c);
    out[k] = val === null || val === undefined ? '' : String(val);
  }
  return out;
}

interface Run { code: number; out: string; outputs: Record<string, string>; curl: string[]; gh: string[]; body: unknown }

function runStep(step: WorkflowStep, env: Record<string, string>, fake: Record<string, string>): Run {
  const fakeDir = mkdtempSync(join(work, 'fake-'));
  for (const [f, body] of Object.entries(fake)) writeFileSync(join(fakeDir, f), body);
  const outputFile = join(fakeDir, 'output.txt');
  let code = 0;
  let out = '';
  try {
    out = execFileSync('bash', ['-e', '-c', step.run ?? ''], {
      cwd: repo,
      env: {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        HOME: process.env.HOME ?? work,
        FAKE_DIR: fakeDir,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: join(fakeDir, 'summary.md'),
        ...env,
      },
      encoding: 'utf-8',
      stdio: 'pipe',
    });
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    code = e.status ?? 1;
    out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  const read = (f: string) => (existsSync(join(fakeDir, f)) ? readFileSync(join(fakeDir, f), 'utf-8') : '');
  const outputs = Object.fromEntries(
    read('output.txt').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  const rawBody = read('deploy-body.json');
  return {
    code,
    out,
    outputs,
    curl: read('curl.log').split('\n').filter(Boolean),
    gh: read('gh.log').split('\n').filter(Boolean),
    body: rawBody ? JSON.parse(rawBody) : null,
  };
}

const app = (commit: string) => JSON.stringify({ app: { id: 198048, status: 'active', commit_sha: commit, is_auto_deploy: false } });
const served = (commit: string, builtAt: number) =>
  JSON.stringify({ commit, built_at: new Date(builtAt * 1000).toISOString(), reason: commit === 'unknown' ? 'no_git_head' : undefined });

describe('право и место записи', () => {
  it('джобу выката дано право писать записи выката', () => {
    expect(job.permissions?.deployments).toBe('write');
  });

  it('запись — сразу после сверки и до смоука', () => {
    const names = (job.steps ?? []).map((s) => s.name);
    const v = names.indexOf(VERIFY);
    const r = names.indexOf(RECORD);
    const s = names.indexOf(SMOKE);
    expect(v).toBeGreaterThan(-1);
    expect(r, 'запись «этот sha на проде» стоит не после сверки').toBe(v + 1);
    expect(s, 'запись говорит о проде, а не о смоуке — она раньше смоука').toBeGreaterThan(r);
  });

  it('запись пишется и при ручном выкате, и по зелёному CI', () => {
    const rec = stepByName(job, RECORD);
    expect(evalIf(rec.if, ctx({}, 'workflow_dispatch'))).toBe(true);
    expect(evalIf(rec.if, ctx())).toBe(true);
  });

  it('sha записи берётся из выхода сверки, время заказа сверка берёт у шага заказа', () => {
    const ask = stepByName(job, ASK);
    const verify = stepByName(job, VERIFY);
    expect(ask.id).toBeTruthy();
    expect(verify.id).toBeTruthy();
    const c = ctx({ [ask.id!]: { ordered_at: '1790000000' }, [verify.id!]: { deployed_sha: C1, confirmed_by: 'ordered' } });
    expect(stepEnv(verify, c).ORDERED_AT).toBe('1790000000');
    const env = stepEnv(stepByName(job, RECORD), c);
    expect(env.DEPLOYED_SHA).toBe(C1);
    expect(env.CONFIRMED_BY).toBe('ordered');
    expect(env.DEPLOY_ENVIRONMENT).toBe('vedarai.ru');
  });
});

describe('заказ сборки сообщает время заказа — только когда заказ принят', () => {
  const ask = stepByName(job, ASK);

  it('заказ принят (2xx) — ordered_at в выходе, не раньше запроса', () => {
    const before = Math.floor(Date.now() / 1000);
    const r = runStep(ask, stepEnv(ask, ctx()), { 'app.json': app(C0), 'deploys.json': '{"deploys":[]}' });
    expect(r.code).toBe(0);
    expect(Number(r.outputs.ordered_at)).toBeGreaterThanOrEqual(before);
  });

  it('заказ отвергнут — времени заказа нет', () => {
    const r = runStep(ask, stepEnv(ask, ctx()), { 'app.json': app(C0), 'deploys.json': '{"deploys":[]}', 'deploy.code': '400' });
    expect(r.code).toBe(0);
    expect(r.outputs.ordered_at).toBeUndefined();
  });

  it('Timeweb уже собирает потомка — не заказываем, времени заказа нет', () => {
    const r = runStep(ask, stepEnv(ask, ctx()), {
      'app.json': app(C0), 'deploys.json': JSON.stringify({ deploys: [{ status: 'building', commit_sha: C2 }] }),
    });
    expect(r.outputs.ordered_at).toBeUndefined();
  });
});

// Неподтверждённый исход проходит всё окно сверки (60 опросов сайта, сон
// подменён) — это секунды, а не умолчание vitest.
describe('сверка отдаёт в выход то, что доказала, — и только это', { timeout: 60_000 }, () => {
  const verify = stepByName(job, VERIFY);
  const env = (orderedAt?: number) =>
    stepEnv(verify, ctx(orderedAt ? { ask: { ordered_at: String(orderedAt) } } : {}));

  it('сайт назвал потомка — выкачен он, полным sha', () => {
    const r = runStep(verify, env(NEED + 900), { 'app.json': app(C1), 'served.json': served(C2.slice(0, 12), NEED + 1000) });
    expect(r.code).toBe(0);
    expect(r.outputs.deployed_sha).toBe(C2);
    expect(r.outputs.confirmed_by).toBe('commit');
  });

  it('sha нет, образ начат после нашего заказа — выкачен наш коммит, а не эхо панели', () => {
    // Панель уже показывает более новый заказ (C2) — его сборка могла ещё не
    // доехать. Доказано лишь «прод содержит C1».
    const r = runStep(verify, env(NEED + 900), { 'app.json': app(C2), 'served.json': served('unknown', NEED + 930) });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Деплой подтверждён заказом сборки/);
    expect(r.outputs.deployed_sha).toBe(C1);
    expect(r.outputs.confirmed_by).toBe('ordered');
  });

  it('после нас заказан СТАРШИЙ коммит — образ «после заказа» не наш, записи нет', () => {
    // Замечание ревью 15.10: прогон старшего коммита (C0), запущенный повторно
    // или задержанный очередью, заказал сборку после нашего заказа и
    // остановил нашу. Образ C0 начат после нашего заказа; без сверки панели
    // запись назвала бы на проде C1, когда там C0. Фаза 1 видит в панели наш
    // заказ, к моменту принятия последний заказ — уже C0.
    const r = runStep(verify, env(NEED + 900), {
      'app.seq': 'app-ours\napp-older\n',
      'app-ours.json': app(C1),
      'app-older.json': app(C0),
      'served.json': served('unknown', NEED + 930),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(new RegExp(`последний заказ в панели — ${C0.slice(0, 7)}, он не содержит ${C1.slice(0, 7)}`));
    expect(r.out).not.toMatch(/Деплой подтверждён заказом сборки/);
    expect(r.outputs.deployed_sha).toBe('');
    expect(r.outputs.confirmed_by).toBe('none');
  });

  it('панель не ответила в момент принятия — «по заказу» не подтверждаем', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.seq': 'app-ours\napp-down\n',
      'app-ours.json': app(C1),
      'app-down.code': '503',
      'served.json': served('unknown', NEED + 930),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/панель не ответила \(HTTP 503\) — чей заказ последний, не сверить/);
    expect(r.outputs.deployed_sha).toBe('');
  });

  it('образ предыдущего коммита, законченный после пуша, но начатый до заказа, — не подтверждение', () => {
    // Без автодеплоя сборка предыдущего коммита заказывается после ЕГО CI и
    // кончается позже нашего пуша. Прежнее правило (built_at на 600 с позже
    // коммита) приняло бы этот образ за наш и записало бы ложь о проде.
    const r = runStep(verify, env(NEED + 1800), { 'app.json': app(C1), 'served.json': served('unknown', NEED + 1500) });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::НЕ СМОГЛИ ПОДТВЕРДИТЬ/);
    expect(r.outputs.deployed_sha).toBe('');
    expect(r.outputs.confirmed_by).toBe('none');
  });

  it('не заказывали, образ новее коммита на запас — подтверждение временем, выкачен наш', () => {
    const r = runStep(verify, env(), { 'app.json': app(C1), 'served.json': served('unknown', NEED + 4000) });
    expect(r.code).toBe(0);
    expect(r.outputs.deployed_sha).toBe(C1);
    expect(r.outputs.confirmed_by).toBe('built_at');
  });

  it('не заказывали, образ новее коммита на 25 минут — «не знаю», записи нет', () => {
    const r = runStep(verify, env(), { 'app.json': app(C1), 'served.json': served('unknown', NEED + 1500) });
    expect(r.code).toBe(0);
    expect(r.outputs.deployed_sha).toBe('');
  });

  it('сайт назвал старый коммит — красный, выхода для записи нет', () => {
    const r = runStep(verify, env(NEED + 900), { 'app.json': app(C1), 'served.json': served(C0, NEED - 60) });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/::error::/);
    expect(r.outputs.deployed_sha).toBeUndefined();
  });
});

// 02.12 (тикет Timeweb 13221389): четыре сборки подряд упали на заливке образа
// в реестр, а приложение отвечало status=active и commit_sha заказа — шаг
// печатал «Итог: status=active», и это читалось как успех сборки. Исход
// сборки — в списке выкатов (`GET .../deploys`).
describe('сверка читает исход самой сборки, а не состояние приложения', { timeout: 60_000 }, () => {
  const verify = stepByName(job, VERIFY);
  const env = (orderedAt?: number) =>
    stepEnv(verify, ctx(orderedAt ? { ask: { ordered_at: String(orderedAt) } } : {}));
  const list = (...rows: Array<[string, string, string]>) =>
    JSON.stringify({ deploys: rows.map(([status, id, commit_sha]) => ({ status, id, commit_sha })) });
  const siteCalls = (r: Run) => r.curl.filter((l) => l.endsWith('/version.json')).length;

  it('сборка нашего коммита упала — красный сразу, причина словами, сайт 15 минут не ждём', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served('unknown', NEED - 4000),
      'deploys.json': list(['failure', 'dep-385a', C1], ['success', 'dep-ca61', C0]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`::error::Сборка ${C1.slice(0, 7)} на Timeweb упала (выкат dep-385a, статус failure). Прод остаётся на прежнем контейнере`);
    expect(r.out).toContain('workflow «Логи сборки Timeweb по deploy_id»');
    expect(siteCalls(r)).toBe(0);
    expect(r.outputs.deployed_sha).toBeUndefined();
  });

  it('«Итог: status=active» больше не печатается: панель названа состоянием приложения и эхом заказа', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served(C2.slice(0, 12), NEED + 1000),
      'deploys.json': list(['success', 'dep-1', C1]),
    });
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/Итог: status=/);
    expect(r.out).toContain(`Панель приложения: status=active, последний заказ ${C1.slice(0, 7)} (ожидался ${C1.slice(0, 7)}). Это состояние приложения и эхо заказа сборки, а не исход сборки.`);
    expect(r.out).toContain(`Сборка Timeweb dep-1 по ${C1.slice(0, 7)}: статус success`);
    // Успех сборки — не подтверждение выката: последнее слово по-прежнему за сайтом.
    expect(r.outputs.confirmed_by).toBe('commit');
  });

  it('сборка ещё шла после фазы 2 и упала, пока ждали сайт, — причина названа в конце', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served('unknown', NEED - 4000),
      'deploys.seq': 'deploys-building\ndeploys-failure\n',
      'deploys-building.json': list(['building', 'dep-9', C1]),
      'deploys-failure.json': list(['failure', 'dep-9', C1]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Сборка Timeweb dep-9 по ${C1.slice(0, 7)}: статус building`);
    expect(r.out).toContain(`::error::Сборка ${C1.slice(0, 7)} на Timeweb упала (выкат dep-9, статус failure)`);
    expect(siteCalls(r)).toBeGreaterThan(0);
    expect(r.out).not.toMatch(/::error::За \d+с прод ни разу/);
  });

  // Ревью Bugbot #4053: чаще всего при упавшей сборке сайт отдаёт образ
  // ПРЕДЫДУЩЕГО коммита, собранный после нашего пуша, — ветка «не смогли
  // подтвердить», зелёная. Исход сборки перечитывается и там.
  it('сайт отдаёт образ предыдущего коммита (ветка «не смогли подтвердить»), а сборка упала за время ожидания — красный, причина названа', () => {
    const r = runStep(verify, env(NEED + 1800), {
      'app.json': app(C1), 'served.json': served('unknown', NEED + 1500),
      'deploys.seq': 'deploys-building\ndeploys-failure\n',
      'deploys-building.json': list(['building', 'dep-7', C1]),
      'deploys-failure.json': list(['failure', 'dep-7', C1]),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`::error::Сборка ${C1.slice(0, 7)} на Timeweb упала (выкат dep-7, статус failure)`);
    expect(r.out).not.toMatch(/::warning::НЕ СМОГЛИ ПОДТВЕРДИТЬ/);
    expect(r.outputs.deployed_sha).toBeUndefined();
  });

  it('сайт уже отдаёт наш код — последнее слово за ним, даже если в списке позже значится упавшая сборка', () => {
    // Наш коммит на проде (сайт назвал потомка) — выкат состоялся. Упавшая
    // запись в списке (повторный заказ того же коммита) этого не отменяет.
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served(C2.slice(0, 12), NEED + 1000),
      'deploys.seq': 'deploys-building\ndeploys-failure\n',
      'deploys-building.json': list(['building', 'dep-8', C1]),
      'deploys-failure.json': list(['failure', 'dep-8', C1]),
    });
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/на Timeweb упала/);
    expect(r.outputs.deployed_sha).toBe(C2);
  });

  it('та же ветка, сборка ещё идёт — как раньше: «не смогли подтвердить», зелёный, записи нет', () => {
    const r = runStep(verify, env(NEED + 1800), {
      'app.json': app(C1), 'served.json': served('unknown', NEED + 1500),
      'deploys.json': list(['building', 'dep-7', C1]),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::НЕ СМОГЛИ ПОДТВЕРДИТЬ/);
    expect(r.outputs.deployed_sha).toBe('');
  });

  it('список выкатов не прочитан — «не прочитан», судит сайт, как раньше', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served(C2.slice(0, 12), NEED + 1000),
      'deploys.code': '500', 'deploys.json': '{"error":"x"}',
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('Исход сборки в списке выкатов Timeweb не прочитан или сборки с нашим коммитом там нет — судит проверка сайта ниже.');
    expect(r.outputs.deployed_sha).toBe(C2);
  });

  it('упала чужая, старшая сборка — к нашему коммиту она не относится, судит сайт', () => {
    const r = runStep(verify, env(NEED + 900), {
      'app.json': app(C1), 'served.json': served(C2.slice(0, 12), NEED + 1000),
      'deploys.json': list(['failure', 'dep-old', C0]),
    });
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/на Timeweb упала/);
    expect(r.outputs.deployed_sha).toBe(C2);
  });
});

// Аудит 15.10, A08: start.js отказ наката миграций не роняет, но называет
// его в /api/health. Выкат, у которого схема отстаёт от кода, «доехавшим» не
// признаётся: записи нет, шаг красный. «Не узнали» — не провал.
describe('сверка не признаёт выкат со схемой, отстающей от кода', { timeout: 60_000 }, () => {
  const verify = stepByName(job, VERIFY);
  const env = (gate = 'block') => ({ ...stepEnv(verify, ctx({ ask: { ordered_at: String(NEED + 900) } })), MIGRATIONS_GATE: gate });
  // Функция, а не объект: C1 и NEED заполняет beforeAll, после сбора describe.
  const confirmed = () => ({ 'app.json': app(C1), 'served.json': served(C1, NEED + 1000) });
  const health = (migrations: unknown) => JSON.stringify({ status: 'ok', next: { state: 'running' }, migrations });
  const healthCalls = (r: Run) => r.curl.filter((l) => l === 'GET\thttps://vedarai.ru/api/health');

  it('migrations failed — красный, выхода для записи нет, причина словами с файлом и SQLSTATE', () => {
    const r = runStep(verify, env(), {
      ...confirmed(),
      'health.json': health({ state: 'failed', reason: 'file_failed', file: '1300_tour_access.sql', sqlstate: '42703', failed_count: 1, at: '2026-10-15T03:00:00.000Z' }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`::error::Выкат ${C1.slice(0, 7)} не признан: при старте контейнера накат миграций не завершён \\(reason=file_failed, файл 1300_tour_access\\.sql, SQLSTATE 42703\\)`));
    expect(r.outputs.deployed_sha).toBe('');
    expect(r.outputs.confirmed_by).toBe('migrations_failed');
    expect(healthCalls(r)).toHaveLength(1);
    // И шаг записи с этими выходами ничего не пишет.
    const rec = stepByName(job, RECORD);
    const w = runStep(rec, stepEnv(rec, ctx({ [verify.id!]: r.outputs })), {});
    expect(w.gh).toEqual([]);
  });

  // Гейт заведён в два шага: warn до первого замера migrations.state на
  // проде, block после него (prod-check 138, 15.10: state ok). Оба режима
  // исполняются здесь: warn остаётся откатом на время разбора.
  it('гейт заведён в режиме block: шаг сверки без подмены env не признаёт выкат с failed', () => {
    expect(verify.env?.MIGRATIONS_GATE).toBe('block');
    const r = runStep(verify, { ...stepEnv(verify, ctx({ ask: { ordered_at: String(NEED + 900) } })) }, {
      ...confirmed(),
      'health.json': health({ state: 'failed', reason: 'file_failed', file: '1300_tour_access.sql', sqlstate: '42703', failed_count: 1 }),
    });
    expect(r.code).toBe(1);
    expect(r.outputs.deployed_sha).toBe('');
    expect(r.outputs.confirmed_by).toBe('migrations_failed');
  });

  it('гейт в режиме warn (откат): failed — ::error словами, но запись пишется', () => {
    const r = runStep(verify, env('warn'), {
      ...confirmed(),
      'health.json': health({ state: 'failed', reason: 'file_failed', file: '1300_tour_access.sql', sqlstate: '42703', failed_count: 1 }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(new RegExp(`::error::Схема отстаёт от кода на выкате ${C1.slice(0, 7)}: .*1300_tour_access\\.sql, SQLSTATE 42703.*Запись выката пишется`));
    expect(r.outputs.deployed_sha).toBe(C1);
  });

  it('failed без файла (раннер упал без отчёта) — тоже красный, файл «неизвестно»', () => {
    const r = runStep(verify, env(), {
      ...confirmed(),
      'health.json': health({ state: 'failed', reason: 'exit_1', file: null, sqlstate: null }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/reason=exit_1, файл неизвестно, SQLSTATE -/);
    expect(r.outputs.deployed_sha).toBe('');
  });

  it('migrations ok — запись проходит', () => {
    const r = runStep(verify, env(), { ...confirmed(), 'health.json': health({ state: 'ok', reason: 'applied' }) });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/migrations\.state=ok/);
    expect(r.outputs.deployed_sha).toBe(C1);
  });

  it('unknown — предупреждение, коммит на проде доказан: запись пишется', () => {
    const r = runStep(verify, env(), { ...confirmed(), 'health.json': health({ state: 'unknown', reason: 'no_report' }) });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::Исход наката миграций на проде неизвестен \(migrations\.state=unknown, reason=no_report\)/);
    expect(r.outputs.deployed_sha).toBe(C1);
  });

  it('health не назвал migrations (образ до 15.10, отказ) — «не узнали», три попытки, запись пишется', () => {
    const r = runStep(verify, env(), { ...confirmed(), 'health.code': '503', 'health.json': '<html>' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::НЕ СМОГЛИ УЗНАТЬ исход наката миграций/);
    expect(healthCalls(r)).toHaveLength(3);
    expect(r.outputs.deployed_sha).toBe(C1);
  });

  it('выкат не подтверждён — health не спрашивается: чей образ ответил бы, неизвестно', () => {
    const r = runStep(verify, stepEnv(verify, ctx()), {
      'app.json': app(C1), 'served.json': served('unknown', NEED + 1500),
      'health.json': health({ state: 'failed', reason: 'exit_1' }),
    });
    expect(r.code).toBe(0);
    expect(r.outputs.deployed_sha).toBe('');
    expect(healthCalls(r)).toEqual([]);
  });
});

describe('шаг записи', () => {
  const rec = stepByName(job, RECORD);
  const env = (deployed: string, by = 'ordered') => stepEnv(rec, ctx({ verify: { deployed_sha: deployed, confirmed_by: by } }));

  it('пишет запись с выкаченным sha в vedarai.ru и ставит ей success', () => {
    const r = runStep(rec, env(C1), {});
    expect(r.code).toBe(0);
    expect(r.body).toEqual(expect.objectContaining({
      ref: C1,
      environment: 'vedarai.ru',
      required_contexts: [],
      auto_merge: false,
      production_environment: true,
    }));
    expect(r.gh[0]).toMatch(new RegExp(`^api -X POST repos/${REPO}/deployments `));
    const status = r.gh.find((l) => l.includes('/deployments/4242/statuses')) ?? '';
    expect(status).toMatch(/state=success/);
    expect(status).toMatch(/environment_url=https:\/\/vedarai\.ru/);
    expect(status).toContain(`log_url=${RUN_URL}`);
    expect(r.out).toMatch(new RegExp(`Запись выката #4242: ${C1.slice(0, 7)}`));
  });

  it('сверка ничего не доказала — записи нет, и это сказано', () => {
    const r = runStep(rec, env('', 'none'), {});
    expect(r.code).toBe(0);
    expect(r.gh).toEqual([]);
    expect(r.out).toMatch(/::warning::Запись выката не создана: сверка не доказала/);
  });

  it('GitHub отказал в записи — выкат не роняется, предупреждение с причиной', () => {
    const r = runStep(rec, env(C1), { 'deploy-fail': '1' });
    expect(r.code, 'выкат уже состоялся — ронять его из-за записи неправда о проде').toBe(0);
    expect(r.out).toMatch(/::warning::Запись выката не создана \(HTTP 403/);
    expect(r.gh.some((l) => l.includes('/statuses'))).toBe(false);
  });

  it('ответ без id — не «записано»', () => {
    const r = runStep(rec, env(C1), { 'deploy-id': 'null' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::Запись выката не создана/);
    expect(r.gh.some((l) => l.includes('/statuses'))).toBe(false);
  });

  it('статус не записан — предупреждение, выкат не роняется', () => {
    const r = runStep(rec, env(C1), { 'status-fail': '1' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/::warning::Запись выката #4242 создана, статус success не записан/);
  });
});

describe('связка: что сверка доказала, то и записано', () => {
  it('выход сверки уходит в тело записи без потерь', () => {
    const verify = stepByName(job, VERIFY);
    const v = runStep(verify, stepEnv(verify, ctx({ ask: { ordered_at: String(NEED + 900) } })), {
      'app.json': app(C2), 'served.json': served(C2, NEED + 1000),
    });
    expect(v.code).toBe(0);
    const rec = stepByName(job, RECORD);
    const r = runStep(rec, stepEnv(rec, ctx({ [verify.id!]: v.outputs })), {});
    expect((r.body as { ref?: string } | null)?.ref).toBe(C2);
  });
});
