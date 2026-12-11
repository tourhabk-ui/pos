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
    const grep = cmd.match(/grep -rlE '([^']+)' tests\/unit/);
    expect(grep, 'шаг не собирает тесты поиском по tests/unit').not.toBeNull();
    const found = execFileSync('grep', ['-rlE', grep![1], 'tests/unit'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const guard of [
      'tests/unit/agent-problem-report.test.ts',
      'tests/unit/agent-run-cost-guard.test.ts',
      'tests/unit/workflow-permissions.test.ts',
      'tests/unit/privileged-workflow-source.test.ts',
    ]) expect(found, guard).toContain(guard);
    expect(cmd).toMatch(/npx vitest run "\$\{files\[@\]\}"/);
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
