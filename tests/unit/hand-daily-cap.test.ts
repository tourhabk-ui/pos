// @vitest-environment node
/**
 * Суточный предел запусков руки (scripts/hand-daily-cap.mjs, слово владельца
 * 04.12). Правило судится вызовом на ответах GitHub, скрипт — запуском с
 * подставным сервером, проводка в claude.yml — разбором самого workflow.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import {
  HAND_DAILY_RUNS_DEFAULT,
  HAND_RUN_MARK,
  capWords,
  checkHandCap,
  decideHandCap,
  limitOf,
  marksInWindow,
} from '../../scripts/hand-daily-cap.mjs';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const mark = (hoursAgo: number, run = 1, name = HAND_RUN_MARK) =>
  ({ name, created_at: ago(hoursAgo), workflow_run: { id: run } });
const env = (over: Record<string, string> = {}) =>
  ({ GITHUB_REPOSITORY: 'tourhabk-ui/pos', GITHUB_TOKEN: 'test-token', GITHUB_RUN_ID: '999', ...over });
const reply = (body: unknown, status = 200) =>
  (async () => ({ ok: status === 200, status, json: async () => body })) as unknown as typeof fetch;

describe('предел из переменной', () => {
  it('целое от 1 — оно; пусто, мусор, ноль — по умолчанию; больше страницы — потолок', () => {
    expect(limitOf('5')).toBe(5);
    expect(limitOf(' 20 ')).toBe(20);
    expect(limitOf(undefined)).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('')).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('0')).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('-3')).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('много')).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('1e9')).toBe(HAND_DAILY_RUNS_DEFAULT);
    expect(limitOf('5000')).toBe(100);
  });
});

describe('счёт отметок за сутки', () => {
  it('считаются отметки руки в окне; старше суток, чужое имя и свой прогон — нет', () => {
    const body = { artifacts: [mark(1, 10), mark(23.9, 11), mark(24.1, 12), mark(2, 13, 'hand-usage'), mark(0, 999)] };
    expect(marksInWindow(body, NOW - 24 * 3_600_000, '999')).toBe(2);
  });

  it('не та форма ответа — null, а не ноль', () => {
    expect(marksInWindow({}, 0, '1')).toBeNull();
    expect(marksInWindow({ artifacts: 'нет' }, 0, '1')).toBeNull();
    expect(marksInWindow({ artifacts: [{ name: HAND_RUN_MARK, created_at: 'вчера' }] }, 0, '1')).toBeNull();
    expect(marksInWindow(null, 0, '1')).toBeNull();
  });

  it('решение: меньше предела — можно; ровно предел — исчерпан; не число — «не смог»', () => {
    expect(decideHandCap(11, 12)).toEqual({ outcome: 'allowed', used: 11, limit: 12 });
    expect(decideHandCap(12, 12)).toEqual({ outcome: 'exhausted', used: 12, limit: 12 });
    expect(decideHandCap(NaN, 12).outcome).toBe('unknown');
    expect(decideHandCap(-1, 12).outcome).toBe('unknown');
  });
});

describe('проверка целиком', () => {
  it('спрашивает у GitHub отметки руки своим токеном и решает по окну', async () => {
    const seen: Array<{ url: string; auth: string | undefined }> = [];
    const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, auth: init.headers.Authorization });
      return { ok: true, status: 200, json: async () => ({ artifacts: [mark(1, 10), mark(30, 11)] }) };
    }) as unknown as typeof fetch;
    const r = await checkHandCap({ env: env({ HAND_DAILY_RUNS_MAX: '2' }), fetchImpl, nowMs: NOW });
    expect(r).toEqual({ outcome: 'allowed', used: 1, limit: 2 });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://api.github.com/repos/tourhabk-ui/pos/actions/artifacts?name=claude-hand-run&per_page=100');
    expect(seen[0]!.auth).toBe('Bearer test-token');
  });

  it('отметок столько же, сколько предел, — рука не запускается', async () => {
    const body = { artifacts: [mark(1, 10), mark(2, 11)] };
    expect(await checkHandCap({ env: env({ HAND_DAILY_RUNS_MAX: '2' }), fetchImpl: reply(body), nowMs: NOW }))
      .toEqual({ outcome: 'exhausted', used: 2, limit: 2 });
  });

  it('отказ GitHub, сбой сети, не та форма, нет токена — «не смог посчитать», а не «можно»', async () => {
    const throwing = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    for (const r of [
      await checkHandCap({ env: env(), fetchImpl: reply({}, 403), nowMs: NOW }),
      await checkHandCap({ env: env(), fetchImpl: throwing, nowMs: NOW }),
      await checkHandCap({ env: env(), fetchImpl: reply({ artifacts: null }), nowMs: NOW }),
      await checkHandCap({ env: env({ GITHUB_TOKEN: '' }), fetchImpl: reply({ artifacts: [] }), nowMs: NOW }),
    ]) {
      expect(r.outcome).toBe('unknown');
      expect(typeof (r as { reason: string }).reason).toBe('string');
    }
  });

  it('слова исхода: числа названы; упоминания руки нет ни в одном — комментарий не станет новой просьбой', () => {
    const texts = [
      capWords({ outcome: 'allowed', used: 3, limit: 12 }),
      capWords({ outcome: 'exhausted', used: 12, limit: 12 }),
      capWords({ outcome: 'unknown', reason: 'GitHub ответил HTTP 403 на список отметок', limit: 12 }),
    ];
    expect(texts[1]).toContain('12 запусков за 24 часа при пределе 12');
    expect(texts[1]).toContain('HAND_DAILY_RUNS_MAX');
    expect(texts[2]).toContain('HTTP 403');
    for (const t of texts) expect(t).not.toContain('@claude');
  });
});

describe('скрипт запуском', () => {
  let server: Server | null = null;
  afterEach(() => { server?.close(); server = null; });

  const serve = (body: unknown, status = 200): Promise<string> => new Promise((resolve) => {
    server = createServer((_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
    server.listen(0, '127.0.0.1', () => {
      const a = server!.address();
      resolve(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`);
    });
  });
  const run = (over: Record<string, string>): Promise<{ code: number | null; out: string; outputs: string }> => {
    const outFile = join(mkdtempSync(join(tmpdir(), 'hand-cap-')), 'out.txt');
    writeFileSync(outFile, '');
    return new Promise((resolve) => {
      const child = spawn(process.execPath, ['scripts/hand-daily-cap.mjs'], {
        // Без переменных раннера: только то, что подаёт тест.
        env: { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: outFile, ...over },
      });
      let out = '';
      child.stdout.on('data', (d) => { out += String(d); });
      child.on('close', (code) => resolve({ code, out, outputs: readFileSync(outFile, 'utf-8') }));
    });
  };

  it('предел не достигнут — код 0 и allowed=true в выводе шага', async () => {
    const api = await serve({ artifacts: [] });
    const r = await run({ ...env(), GITHUB_API_URL: api });
    expect(r.code).toBe(0);
    expect(r.outputs).toContain('allowed=true');
    expect(r.outputs).toContain('outcome=allowed');
  });

  it('предел исчерпан — код 0 (это не поломка), allowed=false, слова в выводе', async () => {
    const now = Date.now();
    const fresh = Array.from({ length: 2 }, (_, i) =>
      ({ name: HAND_RUN_MARK, created_at: new Date(now - 60_000).toISOString(), workflow_run: { id: i + 1 } }));
    const api = await serve({ artifacts: fresh });
    const r = await run({ ...env({ HAND_DAILY_RUNS_MAX: '2' }), GITHUB_API_URL: api });
    expect(r.code).toBe(0);
    expect(r.outputs).toContain('allowed=false');
    expect(r.outputs).toContain('outcome=exhausted');
    expect(r.outputs).toMatch(/words=Рука не запущена: суточный предел исчерпан/);
    expect(r.out).toContain('::warning::');
  });

  it('посчитать не удалось — код 1 и allowed=false: ограничитель не пускает', async () => {
    const api = await serve({ message: 'Forbidden' }, 403);
    const r = await run({ ...env(), GITHUB_API_URL: api });
    expect(r.code).toBe(1);
    expect(r.outputs).toContain('allowed=false');
    expect(r.outputs).toContain('outcome=unknown');
    expect(r.out).toContain('::error::');
  });
});

describe('проводка в claude.yml', () => {
  type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown>; 'continue-on-error'?: boolean };
  const wf = load(readFileSync(join(process.cwd(), '.github/workflows/claude.yml'), 'utf-8')) as {
    jobs: { claude: { permissions: Record<string, string>; steps: Step[] } };
  };
  const steps = wf.jobs.claude.steps;
  const idx = (pred: (s: Step) => boolean) => steps.findIndex(pred);
  const capIdx = idx((s) => s.id === 'cap');
  const handIdx = idx((s) => s.id === 'hand');
  const ALLOWED = "steps.cap.outputs.allowed == 'true'";

  it('предел считается первым делом, скриптом из main, а не из рабочей копии события', () => {
    const scriptCheckout = steps[capIdx - 1]!;
    expect(capIdx).toBe(1);
    expect(scriptCheckout.uses).toMatch(/^actions\/checkout@/);
    expect(scriptCheckout.with).toMatchObject({ ref: 'main', path: '.hand-cap', 'sparse-checkout': 'scripts/hand-daily-cap.mjs' });
    expect(steps[capIdx]!.run).toBe('node .hand-cap/scripts/hand-daily-cap.mjs');
    expect(steps[capIdx]!['continue-on-error']).toBeUndefined();
    expect(wf.jobs.claude.permissions.actions).toBe('read');
  });

  it('рука и всё, что её готовит, идут только при «можно»', () => {
    expect(handIdx).toBeGreaterThan(capIdx);
    expect(steps[handIdx]!.if).toBe(ALLOWED);
    // Каждый шаг между пределом и рукой, кроме сообщения в задачу, — под тем же условием.
    for (const s of steps.slice(capIdx + 1, handIdx)) {
      if (s.name === 'Сказать в задаче, что рука её не взяла') continue;
      // Условие «можно» обязано стоять первым и только сужаться через &&: шаг,
      // который ещё и выбирает провайдера (переходник xAI), всё равно не идёт,
      // когда предел исчерпан. `||` отпустил бы шаг мимо предела.
      const cond = s.if ?? '';
      expect(cond === ALLOWED || (cond.startsWith(`${ALLOWED} && `) && !cond.includes('||')), s.name).toBe(true);
    }
  });

  it('отметка запуска ставится до руки, без права на отказ, под тем именем, которое считает предел, и живёт сутки', () => {
    const markIdx = idx((s) => /^actions\/upload-artifact@/.test(s.uses ?? '') && s.with?.name === HAND_RUN_MARK);
    expect(markIdx).toBeGreaterThan(capIdx);
    expect(markIdx).toBeLessThan(handIdx);
    const m = steps[markIdx]!;
    expect(m['continue-on-error']).toBeUndefined();
    // overwrite: перезапуск упавшего прогона идёт с тем же run_id, и отметка
    // первой попытки уже лежит под этим именем; без замены загрузка отказывает,
    // и перезапуск руки не стартует никогда (Bugbot, PR 4102).
    expect(m.with).toMatchObject({ 'retention-days': 1, 'if-no-files-found': 'error', overwrite: true });
    // Другого шага с этим именем артефакта нет: счёт был бы двойным.
    expect(steps.filter((s) => s.with?.name === HAND_RUN_MARK)).toHaveLength(1);
  });
});
