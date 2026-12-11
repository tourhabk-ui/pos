// @vitest-environment node
/**
 * Сторожа workflow запускаются и на PR, который трогает только workflow
 * (ревью безопасности на #4305, 11.12).
 *
 * Общий CI на PR идёт по путям кода, и `.github/workflows/**` в них нет.
 * Поэтому правка одного workflow — шага после агента, потолка ходов, прав —
 * входила в main, не запустив ни одного сторожа, который её судит.
 * `workflow-guards.yml` закрывает это: на любую правку workflow он гоняет тесты,
 * читающие `.github/workflows`. Здесь держится связка: триггер по этому
 * каталогу, сборщик списка находит настоящих сторожей (исполняется тот же
 * поиск), и сам список ими непуст.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

interface Step { name?: string; run?: string; uses?: string }
interface Wf {
  on: { pull_request?: { branches?: string[]; paths?: string[] } };
  permissions?: Record<string, string>;
  jobs: Record<string, { steps: Step[] }>;
}

const WF = load(readFileSync(join(process.cwd(), '.github/workflows/workflow-guards.yml'), 'utf8')) as Wf;
const runStep = Object.values(WF.jobs).flatMap((j) => j.steps).find((s) => s.name === 'Тесты, читающие .github/workflows');

/** Тот же поиск, что в шаге: шаблон берётся из самого шага и исполняется grep. */
function collected(): string[] {
  const m = (runStep?.run ?? '').match(/grep (-[a-zA-Z]+) '([^']+)' tests\/unit/);
  if (!m) throw new Error('шаг не собирает тесты поиском grep по tests/unit');
  return execFileSync('grep', [m[1], m[2], 'tests/unit'], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
}

describe('сторожа workflow на PR с одними workflow', () => {
  it('запускается на любую правку .github/workflows в PR в main, только с чтением', () => {
    expect(WF.on.pull_request?.branches).toEqual(['main']);
    expect(WF.on.pull_request?.paths).toContain('.github/workflows/**');
    expect(WF.permissions).toEqual({ contents: 'read' });
  });

  it('общий CI на PR каталог workflow не покрывает — поэтому эта работа и нужна', () => {
    // Если однажды ci.yml начнёт запускаться на `.github/workflows/**`, эта
    // работа станет дублем: тогда её убирают вместе с этим тестом.
    const ci = load(readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8')) as Wf;
    expect(ci.on.pull_request?.paths ?? []).not.toContain('.github/workflows/**');
  });

  it('сборщик списка находит настоящих сторожей workflow — тот же поиск, что в шаге', () => {
    const cmd = runStep?.run ?? '';
    const found = collected();
    for (const guard of [
      'tests/unit/agent-problem-report.test.ts',
      'tests/unit/agent-run-cost-guard.test.ts',
      'tests/unit/workflow-permissions.test.ts',
      'tests/unit/privileged-workflow-source.test.ts',
      // Девятая находка ревью: путь из частей и чтение через помощник.
      'tests/unit/workflow-yaml-valid.test.ts',
      'tests/unit/secret-in-url.test.ts',
      'tests/unit/workflow-scripts-checked.test.ts',
      'tests/unit/cron-single-schedule.test.ts',
    ]) expect(found, guard).toContain(guard);
    expect(runStep?.run ?? '').toMatch(/npx vitest run "\$\{files\[@\]\}"/);
  });

  it('полнота: каждый тест, который читает файлы .yml, — в собранном списке', () => {
    // Независимый признак, а не тот же поиск: в тексте есть литерал «….yml» или
    // «….yaml» и чтение файла. Под него попадают все способы записать путь к
    // workflow. Тесты, где .yml упомянут лишь в комментарии, — в списке ниже с
    // причиной; запись самоустаревает: стал читать workflow или выпал из
    // признака — тест требует её убрать.
    const NOT_WORKFLOW_READERS: Record<string, string> = {
      'tests/unit/place-description-drafts-review-route.test.ts': 'probe-url.yml только в комментарии',
      'tests/unit/tour-writers-census.test.ts': '«.yml» только в комментарии о видах файлов',
    };
    const readers = execFileSync('grep', ['-rlE', '\\.ya?ml[\'"`]', 'tests/unit'], { encoding: 'utf8' })
      .split('\n').filter(Boolean)
      .filter((f) => /readFileSync|readdirSync|loadWorkflow|\bload\(/.test(readFileSync(f, 'utf8')))
      .sort();
    const found = new Set(collected());
    const missing = readers.filter((f) => !found.has(f) && !(f in NOT_WORKFLOW_READERS));
    expect(missing, 'тест читает .yml, а сторожа workflow его не запустят').toEqual([]);
    const stale = Object.keys(NOT_WORKFLOW_READERS).filter((f) => !readers.includes(f) || found.has(f));
    expect(stale, 'запись исключения устарела — убрать').toEqual([]);
  });

  it('шаг исполняется: находит сторожа и зовёт vitest с ним; пустой список — отказ (§4.0)', () => {
    const run = runStep?.run ?? '';
    const dir = mkdtempSync(join(tmpdir(), 'wf-guards-'));
    mkdirSync(join(dir, 'tests/unit'), { recursive: true });
    mkdirSync(join(dir, 'bin'));
    // Подставной npx пишет свои аргументы — так видно, что передал шаг.
    writeFileSync(join(dir, 'bin/npx'), '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$OUT"\n');
    chmodSync(join(dir, 'bin/npx'), 0o755);
    const env = { PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`, OUT: join(dir, 'args.txt') };

    expect(() => execFileSync('bash', ['-c', run], { cwd: dir, env, encoding: 'utf8' })).toThrow();

    writeFileSync(join(dir, 'tests/unit/a.test.ts'), "readFileSync('.github/workflows/x.yml')");
    writeFileSync(join(dir, 'tests/unit/b.test.ts'), 'другое');
    execFileSync('bash', ['-c', run], { cwd: dir, env, encoding: 'utf8' });
    expect(readFileSync(join(dir, 'args.txt'), 'utf8').split('\n').filter(Boolean)).toEqual(['vitest', 'run', 'tests/unit/a.test.ts']);
  });
});
