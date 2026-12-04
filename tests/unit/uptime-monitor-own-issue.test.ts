// @vitest-environment node
/**
 * Тревога «Прод недоступен» признаёт своей только задачу автомата (04.12).
 *
 * Внешняя проверка доступности (uptime-monitor.yml) ведёт одну задачу и пишет
 * владельцу в Telegram. До 04.12 «тревога уже открыта» решалась по одному
 * заголовку, а час между повторами считался от последнего комментария любого
 * автора. Репозиторий публичный: посторонний мог заранее открыть задачу с этим
 * заголовком и комментировать её раз в 50 минут — падение прода уходило бы
 * записью «повтор позже», без сообщения владельцу (та же форма, что нашло
 * ревью безопасности на #4124).
 *
 * Час между повторами считается от отметки в ТЕЛЕ своей задачи, а не от
 * комментариев: комментарий от имени автомата может вызвать и посторонний —
 * рука отвечает в задаче на его «@claude» тем же логином github-actions[bot]
 * (ревью безопасности #4125).
 *
 * Сторож судит ПОВЕДЕНИЕ (CLAUDE.md §4, 13.10): шаг «Тревога или
 * восстановление» вынимается из workflow и исполняется в bash так, как его
 * запускает раннер (`bash -e`), с подложенными gh и curl.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadWorkflow, stepByName } from '../helpers/workflow-semantics';

const wf = loadWorkflow('.github/workflows/uptime-monitor.yml');
const job = wf.jobs.ping as typeof wf.jobs.ping & { env?: Record<string, string> };
const STEP = stepByName(job, 'Тревога или восстановление').run ?? '';
const TITLE = job.env?.TITLE ?? '';
const BOT = 'github-actions[bot]';

const GH_STUB = `#!/usr/bin/env bash
printf 'gh' >> "$CALLS"; for a in "$@"; do printf '\\t%s' "\${a//$'\\n'/ }" >> "$CALLS"; done; printf '\\n' >> "$CALLS"
if [ "$1" = "api" ]; then
  for a in "$@"; do
    case "$a" in
      */comments\\?*) cat "$COMMENTS"; exit 0;;
      */issues\\?*) cat "$ISSUES"; exit 0;;
      */issues/[0-9]*)
        case " $* " in *" PATCH "*) [ -n "\${PATCH_FAILS:-}" ] && exit 1; exit 0;; esac
        cat "$ISSUE"; exit 0;;
    esac
  done
fi
exit 0
`;
const CURL_STUB = `#!/usr/bin/env bash
printf 'curl' >> "$CALLS"; for a in "$@"; do printf '\\t%s' "$a" >> "$CALLS"; done; printf '\\n' >> "$CALLS"
exit 0
`;

let dir = '';
let seq = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'uptime-own-'));
  writeFileSync(join(dir, 'gh'), GH_STUB); chmodSync(join(dir, 'gh'), 0o755);
  writeFileSync(join(dir, 'curl'), CURL_STUB); chmodSync(join(dir, 'curl'), 0o755);
  writeFileSync(join(dir, 'step.sh'), STEP);
});
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const epochAgo = (min: number) => Math.floor(Date.now() / 1000) - min * 60;
const mark = (epoch: number | string) => `<!-- uptime-monitor:last-alert=${epoch} -->`;

interface Scene {
  /** Непустая строка — прод недоступен. */
  fails: string;
  /** Открытые задачи: номер, заголовок, автор. */
  issues?: Array<[number, string, string]>;
  /** Комментарии своей задачи: автор и сколько минут назад. На час между повторами они не влияют. */
  comments?: Array<[string, number]>;
  /** Сколько минут назад открыта своя задача. */
  createdMinAgo?: number;
  /** Тело своей задачи; по умолчанию — без отметки времени тревоги. */
  body?: string;
  /** Запись отметки в тело задачи отказывает. */
  patchFails?: boolean;
}
interface Run { code: number; out: string; calls: string[][] }

function run(scene: Scene): Run {
  const id = String(seq++);
  const calls = join(dir, `calls-${id}`);
  const issues = join(dir, `issues-${id}`);
  const comments = join(dir, `comments-${id}`);
  const issue = join(dir, `issue-${id}`);
  writeFileSync(calls, '');
  writeFileSync(issue, JSON.stringify({ body: scene.body ?? 'Внешняя проверка: health: HTTP 502;', created_at: ago(scene.createdMinAgo ?? 600) }));
  writeFileSync(issues, JSON.stringify((scene.issues ?? []).map(([number, title, login]) => ({ number, title, user: { login } }))));
  writeFileSync(comments, JSON.stringify((scene.comments ?? []).map(([login, min]) => ({ user: { login }, created_at: ago(min) }))));
  const env: Record<string, string> = {
    // Подложенные gh и curl стоят в PATH раньше настоящих; jq и date — настоящие.
    PATH: `${dir}:${process.env.PATH ?? ''}`, CALLS: calls, ISSUES: issues, COMMENTS: comments,
    ISSUE: issue, FAILS: scene.fails, REPO: 'o/r', TITLE, ...(scene.patchFails ? { PATCH_FAILS: '1' } : {}),
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '1',
    // Заглушки, не секреты: собраны из частей, чтобы сканер не принял за настоящие.
    TELEGRAM_BOT_TOKEN: ['test', 'bot'].join('-'), TELEGRAM_OWNER_ID: '1',
  };
  const r = spawnSync('bash', ['-e', join(dir, 'step.sh')], { env, encoding: 'utf-8' });
  const rows = readFileSync(calls, 'utf-8').split('\n').filter(Boolean).map((l) => l.split('\t'));
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, calls: rows };
}

const issueCalls = (r: Run, verb: string) => r.calls.filter((c) => c[0] === 'gh' && c[1] === 'issue' && c[2] === verb);
const tgText = (r: Run) => r.calls.filter((c) => c[0] === 'curl').map((c) => c.find((a) => a.startsWith('text=')) ?? '');
const patches = (r: Run) => r.calls.filter((c) => c[0] === 'gh' && c[1] === 'api' && c.includes('PATCH'));
const patchedBody = (r: Run) => (patches(r)[0] ?? []).find((a) => a.startsWith('body=')) ?? '';
const marksIn = (text: string) => [...text.matchAll(/<!-- uptime-monitor:last-alert=(\d+) -->/g)].map((m) => Number(m[1]));
const nowEpoch = () => Math.floor(Date.now() / 1000);
const DOWN = 'health: HTTP 502; ';

describe('uptime-monitor: шаг тревоги найден', () => {
  it('шаг и заголовок прочитаны из workflow', () => {
    expect(STEP).toContain('gh issue create');
    expect(TITLE).not.toBe('');
  });
});

describe('uptime-monitor: прод недоступен', () => {
  it('тревоги нет — открывает задачу и пишет владельцу', () => {
    const r = run({ fails: DOWN });
    expect(issueCalls(r, 'create')).toHaveLength(1);
    expect(tgText(r)).toHaveLength(1);
    expect(tgText(r)[0]).toContain('Ведар недоступен');
    expect(r.code).toBe(1);
  });

  it('чужая задача с точным заголовком тревогу не глушит: своя открывается, владельцу пишут', () => {
    const r = run({ fails: DOWN, issues: [[5, TITLE, 'postoronniy']], comments: [['postoronniy', 5]], createdMinAgo: 5 });
    expect(issueCalls(r, 'create')).toHaveLength(1);
    expect(issueCalls(r, 'comment')).toHaveLength(0);
    expect(tgText(r)[0]).toContain('Ведар недоступен');
    expect(r.out).not.toContain('повтор позже');
  });

  it('новая тревога несёт отметку времени в теле задачи', () => {
    const r = run({ fails: DOWN });
    const created = issueCalls(r, 'create')[0];
    const marks = marksIn(created[created.indexOf('--body') + 1]);
    expect(marks).toHaveLength(1);
    expect(Math.abs(marks[0] - nowEpoch())).toBeLessThan(120);
  });

  it('своя задача, отметка 10 минут назад — повтор позже, без сообщения', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: `текст\n${mark(epochAgo(10))}` });
    expect(r.out).toContain('повтор позже');
    expect(tgText(r)).toHaveLength(0);
    expect(issueCalls(r, 'comment')).toHaveLength(0);
    expect(patches(r)).toHaveLength(0);
    expect(r.code).toBe(1);
  });

  it('отметка два часа назад — запись, сообщение владельцу и новая отметка вместо старой', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: `Внешняя проверка: текст задачи\n${mark(epochAgo(120))}` });
    expect(issueCalls(r, 'comment')).toHaveLength(1);
    expect(issueCalls(r, 'comment')[0][3]).toBe('7');
    expect(tgText(r)[0]).toContain('всё ещё недоступен');
    const body = patchedBody(r);
    expect(body).toContain('Внешняя проверка: текст задачи');
    const marks = marksIn(body);
    expect(marks).toHaveLength(1);
    expect(Math.abs(marks[0] - nowEpoch())).toBeLessThan(120);
  });

  it('свежий комментарий от имени автомата и от постороннего повтор не откладывает', () => {
    // Рука отвечает в задаче на «@claude» постороннего тем же логином
    // github-actions[bot] (ревью безопасности #4125).
    const r = run({
      fails: DOWN, issues: [[7, TITLE, BOT]], body: mark(epochAgo(120)),
      comments: [[BOT, 3], ['postoronniy', 5]],
    });
    expect(r.out).not.toContain('повтор позже');
    expect(tgText(r)[0]).toContain('всё ещё недоступен');
  });

  it('отметки в теле нет — час считается от открытия задачи', () => {
    const fresh = run({ fails: DOWN, issues: [[7, TITLE, BOT]], createdMinAgo: 10 });
    expect(fresh.out).toContain('повтор позже');
    expect(tgText(fresh)).toHaveLength(0);
    const old = run({ fails: DOWN, issues: [[7, TITLE, BOT]], createdMinAgo: 120 });
    expect(tgText(old)[0]).toContain('всё ещё недоступен');
  });

  it('отметка не число — как будто её нет: считается от открытия задачи', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: mark('abc'), createdMinAgo: 120 });
    expect(tgText(r)[0]).toContain('всё ещё недоступен');
    const fresh = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: mark('abc'), createdMinAgo: 10 });
    expect(fresh.out).toContain('повтор позже');
  });

  it('из двух отметок считается последняя', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: `${mark(epochAgo(300))}\n${mark(epochAgo(10))}` });
    expect(r.out).toContain('повтор позже');
  });

  it('отметка из будущего тревогу не глушит', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: mark(epochAgo(-600)) });
    expect(r.out).not.toContain('повтор позже');
    expect(tgText(r)[0]).toContain('всё ещё недоступен');
  });

  it('отметка не записалась — сообщение владельцу всё равно уходит, об отказе сказано', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT]], body: mark(epochAgo(120)), patchFails: true });
    expect(tgText(r)[0]).toContain('всё ещё недоступен');
    expect(r.out).toContain('::warning::Отметка времени тревоги не записана');
  });

  it('две свои задачи — запись идёт в первую', () => {
    const r = run({ fails: DOWN, issues: [[7, TITLE, BOT], [9, TITLE, BOT]], body: mark(epochAgo(120)) });
    expect(issueCalls(r, 'comment')[0][3]).toBe('7');
  });

  it('чужая задача стоит раньше своей — берётся своя', () => {
    const r = run({ fails: DOWN, issues: [[5, TITLE, 'postoronniy'], [7, TITLE, BOT]], body: mark(epochAgo(120)) });
    expect(issueCalls(r, 'create')).toHaveLength(0);
    expect(issueCalls(r, 'comment')[0][3]).toBe('7');
  });
});

describe('uptime-monitor: прод доступен', () => {
  it('своя тревога открыта — закрывает её и пишет «снова доступен»', () => {
    const r = run({ fails: '', issues: [[7, TITLE, BOT]] });
    expect(issueCalls(r, 'close')).toHaveLength(1);
    expect(issueCalls(r, 'close')[0][3]).toBe('7');
    expect(tgText(r)[0]).toContain('снова доступен');
    expect(r.code).toBe(0);
  });

  it('чужую задачу не закрывает и ничего не шлёт', () => {
    const r = run({ fails: '', issues: [[5, TITLE, 'postoronniy']] });
    expect(issueCalls(r, 'close')).toHaveLength(0);
    expect(tgText(r)).toHaveLength(0);
    expect(r.code).toBe(0);
  });

  it('задача с похожим заголовком — не тревога', () => {
    const r = run({ fails: '', issues: [[7, `${TITLE} — архив`, BOT]] });
    expect(issueCalls(r, 'close')).toHaveLength(0);
  });
});
