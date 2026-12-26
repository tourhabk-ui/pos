// @vitest-environment node
/**
 * Заметка для продолжения (issue #4680): оборванный свип и рука оставляют
 * короткую заметку, следующий прогон той же задачи её видит.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadWorkflow, stepByName } from '../helpers/workflow-semantics';

const SCRIPT = join(process.cwd(), 'scripts/agent-handoff.mjs');

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'handoff-'));
  execFileSync('git', ['-c', 'color.ui=false', 'init', '-q'], { cwd: dir });
  execFileSync('git', ['-c', 'color.ui=false', 'config', 'user.email', 't@example.com'], { cwd: dir });
  execFileSync('git', ['-c', 'color.ui=false', 'config', 'user.name', 't'], { cwd: dir });
  writeFileSync(join(dir, 'a.ts'), 'export const a = 1;\n');
  execFileSync('git', ['-c', 'color.ui=false', 'add', 'a.ts'], { cwd: dir });
  execFileSync('git', ['-c', 'color.ui=false', 'commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

function run(args: string[], env: Record<string, string>) {
  const outFile = join(tmpdir(), `handoff-gh-out-${Math.random().toString(16).slice(2)}`);
  writeFileSync(outFile, '');
  execFileSync('node', [SCRIPT, ...args], {
    env: { ...process.env, ...env, GITHUB_OUTPUT: outFile },
    encoding: 'utf8',
  });
  return readFileSync(outFile, 'utf8');
}

describe('заметка продолжения свипера', () => {
  it('оборванный свип без sweep.json сохраняет заметку и diff, следующий той же ветки и коммита их получает', () => {
    const cwd = repo();
    writeFileSync(join(cwd, 'a.ts'), 'export const a = 2;\n');
    writeFileSync(join(cwd, 'b.ts'), 'новый\n');
    const out = mkdtempSync(join(tmpdir(), 'handoff-out-'));
    const saved = run(['save-sweep'], {
      GITHUB_WORKSPACE: cwd,
      OUT_DIR: out,
      BRANCH: 'feat/x',
      FAILED_SHA: 'a'.repeat(40),
      RUN_ID: '9',
      HAND_OUTCOME: 'failure',
    });
    expect(saved).toContain('saved=true');
    const note = JSON.parse(readFileSync(join(out, 'note.json'), 'utf8'));
    expect(note.branch).toBe('feat/x');
    expect(note.failed_sha).toBe('a'.repeat(40));
    expect(note.files).toEqual(['a.ts', 'b.ts']);
    expect(note.diff_saved).toBe(true);
    const diff = readFileSync(join(out, 'changes.diff'), 'utf8');
    expect(diff).toContain('b.ts');
    expect(diff).toContain('export const a = 2;');

    const restored = run(['restore-sweep'], {
      GITHUB_WORKSPACE: cwd,
      HANDOFF_DIR: out,
      BRANCH: 'feat/x',
      FAILED_SHA: 'a'.repeat(40),
    });
    expect(restored).toContain('loaded=true');
    expect(restored).toContain('ПРОШЛЫЙ ПРОГОН');
    expect(existsSync(join(cwd, '.agent-out', 'handoff.diff'))).toBe(true);
    expect(existsSync(join(cwd, '.agent-out', 'handoff-note.json'))).toBe(true);
    rmSync(cwd, { recursive: true, force: true });
  });

  it('другой коммит упавшего CI заметку не получает', () => {
    const cwd = repo();
    writeFileSync(join(cwd, 'a.ts'), 'export const a = 3;\n');
    const out = mkdtempSync(join(tmpdir(), 'handoff-out-'));
    run(['save-sweep'], {
      GITHUB_WORKSPACE: cwd,
      OUT_DIR: out,
      BRANCH: 'feat/x',
      FAILED_SHA: 'a'.repeat(40),
      RUN_ID: '9',
      HAND_OUTCOME: 'failure',
    });
    const restored = run(['restore-sweep'], {
      GITHUB_WORKSPACE: cwd,
      HANDOFF_DIR: out,
      BRANCH: 'feat/x',
      FAILED_SHA: 'b'.repeat(40),
    });
    expect(restored).toContain('loaded=false');
    expect(existsSync(join(cwd, '.agent-out', 'handoff.diff'))).toBe(false);
    rmSync(cwd, { recursive: true, force: true });
  });

  it('строка, похожая на ключ, оставляет только список файлов', () => {
    const cwd = repo();
    const token = 'ghp_' + 'a'.repeat(36);
    writeFileSync(join(cwd, 'leak.ts'), `const token = ${token};\n`);
    const out = mkdtempSync(join(tmpdir(), 'handoff-out-'));
    run(['save-sweep'], {
      GITHUB_WORKSPACE: cwd,
      OUT_DIR: out,
      BRANCH: 'feat/x',
      FAILED_SHA: 'a'.repeat(40),
      RUN_ID: '9',
      HAND_OUTCOME: 'failure',
    });
    const note = JSON.parse(readFileSync(join(out, 'note.json'), 'utf8'));
    expect(note.files).toContain('leak.ts');
    expect(note.diff_saved).toBe(false);
    expect(existsSync(join(out, 'changes.diff'))).toBe(false);
    expect(JSON.stringify(note)).not.toContain(token);
    rmSync(cwd, { recursive: true, force: true });
  });

  it('нет заметки — загрузка ничего не меняет и выходит успешно', () => {
    const cwd = repo();
    const restored = run(['restore-sweep'], {
      GITHUB_WORKSPACE: cwd,
      HANDOFF_DIR: join(cwd, 'missing'),
      BRANCH: 'feat/x',
      FAILED_SHA: 'a'.repeat(40),
    });
    expect(restored).toContain('loaded=false');
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe('заметка продолжения руки', () => {
  it('оборванная рука сохраняет заметку задачи, следующий прогон той же задачи видит блок, другая задача — нет', () => {
    const cwd = repo();
    writeFileSync(join(cwd, 'a.ts'), 'export const a = 4;\n');
    const out = mkdtempSync(join(tmpdir(), 'handoff-hand-'));
    const saved = run(['save-hand'], {
      GITHUB_WORKSPACE: cwd,
      OUT_DIR: out,
      ISSUE: '4680',
      HAND_OUTCOME: 'failure',
    });
    expect(saved).toContain('saved=true');
    expect(saved).toContain('hand-handoff-4680');
    const note = JSON.parse(readFileSync(join(out, 'note.json'), 'utf8'));
    expect(note.issue).toBe('4680');
    expect(note.files).toContain('a.ts');
    expect(existsSync(join(out, 'changes.diff'))).toBe(false);

    const same = run(['restore-hand'], { GITHUB_WORKSPACE: cwd, HANDOFF_DIR: out, ISSUE: '4680' });
    expect(same).toContain('loaded=true');
    expect(same).toContain('Прошлый прогон');

    const other = run(['restore-hand'], { GITHUB_WORKSPACE: cwd, HANDOFF_DIR: out, ISSUE: '1' });
    expect(other).toContain('loaded=false');
    expect(other).not.toContain('Прошлый прогон');
    rmSync(cwd, { recursive: true, force: true });
  });

  it('нет заметки руки — промпт не получает блок', () => {
    const cwd = repo();
    const restored = run(['restore-hand'], {
      GITHUB_WORKSPACE: cwd,
      HANDOFF_DIR: join(cwd, 'missing'),
      ISSUE: '4680',
    });
    expect(restored).toContain('loaded=false');
    rmSync(cwd, { recursive: true, force: true });
  });
});

describe('workflow заметки продолжения', () => {
  it('потолки ходов не изменены, свипер не получает contents: write, шаги заметки не красят прогон', () => {
    const sweeper = loadWorkflow('.github/workflows/ci-sweeper.yml');
    const hand = loadWorkflow('.github/workflows/claude.yml');
    const sweepJob = sweeper.jobs.sweep;
    const claudeJob = hand.jobs.claude;
    const sweepAgent = stepByName(sweepJob, 'Run Claude sweeper');
    const handAgent = stepByName(claudeJob, 'Run Claude');
    expect(String(sweepAgent.with?.claude_args)).toContain('--max-turns 50');
    expect(String(handAgent.with?.claude_args)).toContain('--max-turns 120');
    expect(sweepJob.permissions?.contents).toBe('read');
    expect(String(sweepAgent.with?.prompt)).toContain('steps.handoff.outputs.block');
    expect(String(handAgent.with?.prompt)).toContain('steps.handoff.outputs.block');

    for (const name of [
      'Скрипт заметки продолжения из main',
      'Заметка прошлого свипа — скачать',
      'Заметка прошлого свипа — в промпт',
      'Заметка незаконченного свипа — сохранить',
      'Заметка незаконченного свипа — артефактом',
    ]) {
      expect(stepByName(sweepJob, name)['continue-on-error']).toBe(true);
    }
    for (const name of [
      'Скрипт заметки продолжения из main',
      'Заметка прошлого прогона — скачать',
      'Заметка прошлого прогона — в промпт',
      'Заметка прогона руки — сохранить',
      'Заметка прогона руки — артефактом',
    ]) {
      expect(stepByName(claudeJob, name)['continue-on-error']).toBe(true);
    }
  });
});
