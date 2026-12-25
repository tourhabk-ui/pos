// @vitest-environment node
/**
 * Цвет прогона руки (слово владельца 25.12 «да, засчитывай прогон руки»).
 * Закончила сама, но ходов вышло больше предела, — прогон засчитан; всё
 * остальное красное, как прежде. Шаг claude.yml исполняется настоящим bash.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { HAND_STEP } from '@/lib/agents/pulse/pulse-github';

type Step = { name?: string; id?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown>; 'continue-on-error'?: boolean };
const doc = load(readFileSync('.github/workflows/claude.yml', 'utf-8')) as { jobs: Record<string, { steps: Step[]; 'continue-on-error'?: unknown }> };
const job = doc.jobs.claude!;
const hand = job.steps.find((s) => s.name === HAND_STEP)!;
const verdict = job.steps.find((s) => s.name === 'Исход руки')!;

const done = { type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed', num_turns: 153 };

function run(content: string | null): { status: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), 'hand-outcome-'));
  const file = join(dir, 'out.json');
  if (content !== null) writeFileSync(file, content);
  const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', verdict.run!], {
    env: { PATH: process.env.PATH ?? '', RUNNER_TEMP: dir, HAND_EXECUTION_FILE: file, HAND_MAX_TURNS: verdict.env!.HAND_MAX_TURNS! },
    encoding: 'utf-8',
  });
  return { status: r.status, out: r.stdout + r.stderr };
}
const withResult = (over: Record<string, unknown>) => run(JSON.stringify([{ type: 'system' }, { ...done, ...over }]));

describe('исход руки', () => {
  it('закончила сама за 153 хода — прогон засчитан, число ходов названо', () => {
    const r = withResult({});
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('153');
  });

  it.each([
    ['оборвана пределом ходов', { subtype: 'error_max_turns', terminal_reason: 'max_turns' }],
    ['кончились кредиты', { is_error: true }],
    ['остановлена не сама', { terminal_reason: 'aborted' }],
    ['отказ не из-за ходов', { num_turns: 40 }],
    ['ровно предел — не превышение', { num_turns: 120 }],
    ['ходы не записаны', { num_turns: null }],
  ])('%s — красный', (_name, over) => {
    expect(withResult(over).status).toBe(1);
  });

  it('файла нет, не JSON, пусто или без итога — красный', () => {
    for (const c of [null, 'не json', '', '[]', '{}', '[{"type":"assistant"}]']) expect(run(c).status, String(c)).toBe(1);
  });

  it('судит последний итог, а не первый', () => {
    expect(run(JSON.stringify([done, { ...done, is_error: true }])).status).toBe(1);
  });
});

describe('проводка в claude.yml', () => {
  it('отказ руки не теряется: за ней всегда стоит шаг исхода, и он вправе красить', () => {
    expect(hand['continue-on-error']).toBe(true);
    expect(hand.id).toBe('hand');
    expect(verdict.if).toBe("always() && steps.hand.outcome == 'failure'");
    expect(verdict['continue-on-error']).toBeUndefined();
    expect(job['continue-on-error']).toBeUndefined();
    expect(job.steps.indexOf(verdict)).toBe(job.steps.length - 1);
  });

  it('порог шага — тот же, что у руки', () => {
    expect(String(hand.with?.claude_args)).toContain(`--max-turns ${verdict.env!.HAND_MAX_TURNS}`);
  });
});
