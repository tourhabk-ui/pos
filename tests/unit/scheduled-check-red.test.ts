// @vitest-environment node
/**
 * Тревога о красной проверке по расписанию (перепись автоматов 04.12).
 *
 * У четырёх проверок по расписанию итог оставался в журнале прогона: красный
 * исход не дошёл бы ни до кого. Workflow scheduled-check-red.yml срабатывает
 * после каждого их завершённого прогона и зовёт
 * scripts/ci/scheduled-check-red.sh.
 *
 * Сторож судит ПОВЕДЕНИЕ (CLAUDE.md §4, 13.10): настоящий bash-скрипт идёт с
 * подложенными gh и curl, которые пишут журнал вызовов. И держит связку:
 * имена в `workflow_run` — это `name:` существующих проверок с расписанием
 * (переименованная проверка молча выпала бы из тревоги), а условие джоба
 * судится вычислением, а не чтением строки.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { load } from 'js-yaml';
import { loadWorkflow, evalIf } from '../helpers/workflow-semantics';

const ROOT = process.cwd();
const SCRIPT = join(ROOT, 'scripts/ci/scheduled-check-red.sh');
const WF = '.github/workflows/scheduled-check-red.yml';
const NAME = 'Периметр с улицы';
const TITLE = `Проверка по расписанию красная: ${NAME}`;

/** gh: список открытых задач (ответ REST) — из файла, остальные вызовы — в журнал. */
const GH_STUB = `#!/usr/bin/env bash
printf 'gh' >> "$CALLS"; for a in "$@"; do printf '\\t%s' "\${a//$'\\n'/ }" >> "$CALLS"; done; printf '\\n' >> "$CALLS"
if [ "$1" = "api" ]; then
  [ -n "\${GH_LIST_FAILS:-}" ] && { echo "gh: HTTP 502" >&2; exit 1; }
  cat "$ISSUES"
fi
exit 0
`;
const CURL_STUB = `#!/usr/bin/env bash
printf 'curl' >> "$CALLS"; for a in "$@"; do printf '\\t%s' "$a" >> "$CALLS"; done; printf '\\n' >> "$CALLS"
exit \${CURL_RC:-0}
`;

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'sched-red-'));
  writeFileSync(join(dir, 'gh'), GH_STUB); chmodSync(join(dir, 'gh'), 0o755);
  writeFileSync(join(dir, 'curl'), CURL_STUB); chmodSync(join(dir, 'curl'), 0o755);
});
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

interface Run { code: number; out: string; calls: string[][] }

const BOT = 'github-actions[bot]';
/** Открытая задача: номер, заголовок, автор (по умолчанию — сам автомат), PR ли это. */
type Issue = [number, string, string?, boolean?];

function run(conclusion: string, issues: Issue[], extra: Record<string, string> = {}): Run {
  const calls = join(dir, `calls-${Math.random().toString(36).slice(2)}`);
  const list = join(dir, `issues-${Math.random().toString(36).slice(2)}`);
  writeFileSync(calls, '');
  writeFileSync(list, JSON.stringify(issues.map(([number, title, login = BOT, isPr = false]) => ({
    number, title, user: { login }, ...(isPr ? { pull_request: { url: 'x' } } : {}),
  }))));
  // Значения — заглушки, не секреты: собраны из частей, чтобы сканер секретов
  // не принял их за настоящие.
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '', GH: join(dir, 'gh'), CURL: join(dir, 'curl'), CALLS: calls, ISSUES: list,
    CHECK_NAME: NAME, CONCLUSION: conclusion, RUN_URL: 'https://github.com/o/r/actions/runs/1',
    GITHUB_REPOSITORY: 'o/r', TELEGRAM_BOT_TOKEN: ['test', 'bot'].join('-'), TELEGRAM_OWNER_ID: '1',
    ...extra,
  };
  const r = spawnSync('bash', [SCRIPT], { env, encoding: 'utf-8' });
  const rows = readFileSync(calls, 'utf-8').split('\n').filter(Boolean).map((l) => l.split('\t'));
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, calls: rows };
}

const ghCalls = (r: Run, verb: string) => r.calls.filter((c) => c[0] === 'gh' && c[1] === 'issue' && c[2] === verb);
const tg = (r: Run) => r.calls.filter((c) => c[0] === 'curl');
const arg = (c: string[], flag: string) => c[c.indexOf(flag) + 1];

describe('скрипт тревоги — исходы проверки', () => {
  it('красная, тревоги нет — открывает задачу и пишет владельцу', () => {
    const r = run('failure', []);
    expect(r.code).toBe(0);
    const created = ghCalls(r, 'create');
    expect(created).toHaveLength(1);
    expect(arg(created[0], '--title')).toBe(TITLE);
    expect(arg(created[0], '--body')).toContain('https://github.com/o/r/actions/runs/1');
    expect(arg(created[0], '--body')).toContain('failure');
    expect(tg(r)).toHaveLength(1);
    expect(tg(r)[0].join(' ')).toContain(`text=Проверка по расписанию красная: ${NAME}`);
  });

  it.each(['timed_out', 'startup_failure'])('исход %s — тоже красный', (conclusion) => {
    const r = run(conclusion, []);
    expect(ghCalls(r, 'create')).toHaveLength(1);
  });

  it('красная, тревога уже открыта — дописывает, второй задачи и второго сообщения нет', () => {
    const r = run('failure', [[7, TITLE]]);
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(0);
    const comments = ghCalls(r, 'comment');
    expect(comments).toHaveLength(1);
    expect(comments[0][3]).toBe('7');
    expect(tg(r)).toHaveLength(0);
  });

  it('зелёная, тревога открыта — закрывает её и пишет «снова зелёная»', () => {
    const r = run('success', [[7, TITLE]]);
    expect(r.code).toBe(0);
    const closed = ghCalls(r, 'close');
    expect(closed).toHaveLength(1);
    expect(closed[0][3]).toBe('7');
    expect(tg(r)).toHaveLength(1);
    expect(tg(r)[0].join(' ')).toContain('снова зелёная');
  });

  it('зелёная, тревоги нет — ни задачи, ни сообщения', () => {
    const r = run('success', []);
    expect(r.code).toBe(0);
    expect(r.calls.filter((c) => c[1] !== 'api')).toEqual([]);
  });

  it.each(['cancelled', 'skipped', ''])('исход «%s» — не красный и не зелёный: тревога не открыта и не закрыта', (conclusion) => {
    const r = run(conclusion, [[7, TITLE]]);
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(0);
    expect(ghCalls(r, 'close')).toHaveLength(0);
    expect(tg(r)).toHaveLength(0);
    expect(r.out).toContain('не красный и не зелёный');
  });

  it('задача с похожим заголовком — чужая: сравнение точное', () => {
    const other: Issue[] = [[5, `${TITLE} (архив)`], [6, 'Проверка по расписанию красная: Agent Skills Check']];
    const red = run('failure', other);
    expect(ghCalls(red, 'create')).toHaveLength(1);
    expect(ghCalls(red, 'comment')).toHaveLength(0);
    const green = run('success', other);
    expect(ghCalls(green, 'close')).toHaveLength(0);
  });

  it('чужая задача с точным заголовком тревогу не глушит: своя открывается, владельцу пишут', () => {
    // Репозиторий публичный: задачу с нужным заголовком может заранее открыть
    // кто угодно (ревью безопасности #4124).
    const r = run('failure', [[5, TITLE, 'postoronniy']]);
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(1);
    expect(ghCalls(r, 'comment')).toHaveLength(0);
    expect(tg(r)).toHaveLength(1);
  });

  it('чужую задачу зелёный прогон не закрывает и «снова зелёная» не шлёт', () => {
    const r = run('success', [[5, TITLE, 'postoronniy']]);
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'close')).toHaveLength(0);
    expect(tg(r)).toHaveLength(0);
  });

  it('чужая задача стоит раньше своей — берётся своя', () => {
    const r = run('failure', [[5, TITLE, 'postoronniy'], [8, TITLE]]);
    expect(ghCalls(r, 'create')).toHaveLength(0);
    expect(ghCalls(r, 'comment')[0][3]).toBe('8');
  });

  it('PR с таким заголовком — не тревога', () => {
    const r = run('failure', [[5, TITLE, BOT, true]]);
    expect(ghCalls(r, 'create')).toHaveLength(1);
  });

  it('из двух задач с этим заголовком берётся первая, скрипт не падает', () => {
    const r = run('failure', [[7, TITLE], [9, TITLE]]);
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'comment')[0][3]).toBe('7');
  });

  it('список задач не прочитался — прогон красный, задача вслепую не открывается', () => {
    const r = run('failure', [], { GH_LIST_FAILS: '1' });
    expect(r.code).not.toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(0);
  });

  it('секретов Telegram нет — задача открыта, о молчании сказано', () => {
    const r = run('failure', [], { TELEGRAM_BOT_TOKEN: '' });
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(1);
    expect(tg(r)).toHaveLength(0);
    expect(r.out).toContain('::warning::');
  });

  it('Telegram не ответил — задача открыта, прогон не красный, сказано', () => {
    const r = run('failure', [], { CURL_RC: '7' });
    expect(r.code).toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(1);
    expect(r.out).toContain('Telegram не ответил');
  });

  it('имя проверки не задано — отказ, а не задача без имени', () => {
    const r = run('failure', [], { CHECK_NAME: '' });
    expect(r.code).not.toBe(0);
    expect(ghCalls(r, 'create')).toHaveLength(0);
  });
});

describe('workflow тревоги — связка с проверками', () => {
  const wf = loadWorkflow(WF);
  const watched = ((wf.on.workflow_run as { workflows?: string[] }).workflows ?? []);
  const WF_DIR = join(ROOT, '.github/workflows');
  const byName = new Map<string, { file: string; on: Record<string, unknown> }>();
  for (const f of readdirSync(WF_DIR).filter((x) => /\.ya?ml$/.test(x))) {
    const doc = load(readFileSync(join(WF_DIR, f), 'utf-8')) as Record<string, unknown>;
    const on = (doc['on'] ?? doc['true']) as Record<string, unknown>;
    if (typeof doc.name === 'string') byName.set(doc.name, { file: f, on: on ?? {} });
  }

  it('список проверок не пуст', () => {
    expect(watched.length).toBeGreaterThan(0);
  });

  it.each(watched)('«%s» — имя существующей проверки с расписанием', (name) => {
    const found = byName.get(name);
    expect(found, `workflow с name: «${name}» не найден — тревога по нему молчит`).toBeDefined();
    expect(Object.keys(found?.on ?? {})).toContain('schedule');
  });

  it('четыре проверки без своего читателя — под тревогой', () => {
    const files = watched.map((n) => byName.get(n)?.file).sort();
    expect(files).toEqual(['agent-skills-check.yml', 'design-token-gate.yml', 'map-pack-verify.yml', 'perimeter-smoke.yml']);
  });

  it('своего расписания у тревоги нет — в очередь расписаний она не встаёт', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_run']);
  });

  const cond = wf.jobs.alert.if ?? '';
  const ctx = (event: string, repo: string) => ({
    github: { repository: 'tourhabk-ui/pos', event: { workflow_run: { event, head_repository: { full_name: repo } } } },
  });

  it('судится только прогон по расписанию из своего репозитория', () => {
    expect(evalIf(cond, ctx('schedule', 'tourhabk-ui/pos'))).toBe(true);
    expect(evalIf(cond, ctx('workflow_dispatch', 'tourhabk-ui/pos'))).toBe(false);
    expect(evalIf(cond, ctx('push', 'tourhabk-ui/pos'))).toBe(false);
    expect(evalIf(cond, ctx('schedule', 'чужой/форк'))).toBe(false);
  });

  it('скрипт берётся с main, а не по ссылке из события; имя и исход идут через окружение', () => {
    const steps = wf.jobs.alert.steps ?? [];
    const checkout = steps.find((s) => (s.uses ?? '').startsWith('actions/checkout'));
    expect((checkout as { with?: { ref?: string } } | undefined)?.with?.ref).toBe('main');
    const step = steps.find((s) => (s.run ?? '').includes('scheduled-check-red.sh'));
    expect(step?.run?.trim()).toBe('bash scripts/ci/scheduled-check-red.sh');
    expect(step?.env?.CHECK_NAME).toBe('${{ github.event.workflow_run.name }}');
    expect(step?.env?.CONCLUSION).toBe('${{ github.event.workflow_run.conclusion }}');
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it('права токена — только чтение кода и запись задач', () => {
    const doc = load(readFileSync(join(ROOT, WF), 'utf-8')) as { permissions?: Record<string, string> };
    expect(doc.permissions).toEqual({ contents: 'read', issues: 'write' });
  });
});
