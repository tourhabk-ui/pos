// @vitest-environment node
/**
 * Цвет прогона руки (слово владельца 25.12 «да, засчитывай прогон руки»).
 * Закончила сама, но ходов вышло больше предела, — прогон засчитан; всё
 * остальное красное, как прежде. Работа hand-verdict исполняется настоящим bash
 * с подложенным gh; сообщения — дословно из аннотаций живых прогонов.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { HAND_STEP } from '@/lib/agents/pulse/pulse-github';

type Step = { name?: string; id?: string; run?: string; uses?: string; env?: Record<string, string>; 'continue-on-error'?: boolean };
type Job = { needs?: string; if?: string; steps: Step[]; permissions?: Record<string, string>; outputs?: Record<string, string>; 'continue-on-error'?: unknown };
const doc = load(readFileSync('.github/workflows/claude.yml', 'utf-8')) as { jobs: Record<string, Job> };
const claude = doc.jobs.claude!;
const verdict = doc.jobs['hand-verdict']!;
const step = verdict.steps[0]!;

const EXIT = 'Process completed with exit code 1.';
const OVER = 'Claude reported a successful result after 153 turns, exceeding the configured maximum of 120';
const pair = (s: string) => [EXIT, `Action failed with error: ${s}`, s];

/** messages: null — GitHub не ответил. Подложенный gh исполняет настоящий --jq. */
function run(messages: string[] | null, jobs: unknown[] = [{ id: 7, name: 'claude' }, { id: 8, name: 'hand-verdict' }]) {
  const dir = mkdtempSync(join(tmpdir(), 'hand-outcome-'));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify({ jobs }));
  writeFileSync(join(dir, 'notes.json'), JSON.stringify((messages ?? []).map((message) => ({ annotation_level: 'failure', message }))));
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env bash
${messages === null ? 'echo "HTTP 500" >&2; exit 1' : ''}
case "$2" in
  repos/o/r/actions/runs/5/attempts/2/jobs*) f=jobs.json ;;
  repos/o/r/check-runs/7/annotations*) f=notes.json ;;
  *) echo "не тот адрес: $2" >&2; exit 1 ;;
esac
jq -r "$4" "${dir}/$f"
`);
  chmodSync(join(dir, 'gh'), 0o755);
  const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', step.run!], {
    env: { PATH: `${dir}:${process.env.PATH ?? ''}`, GH_TOKEN: 'x', REPO: 'o/r', RUN_ID: '5', ATTEMPT: '2', PAUSE: '0' },
    encoding: 'utf-8',
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe('исход руки', () => {
  it('закончила сама за 153 хода — прогон засчитан, числа названы', () => {
    const r = run(pair(OVER));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('за 153 ходов при пороге 120');
  });

  it.each([
    ['оборвана пределом', pair('Execution failed: Reached maximum number of turns (60)')],
    ['кончились кредиты', pair('Claude result reported subtype success with is_error:true (run did not complete successfully)')],
    ['рядом другая причина', [...pair(OVER), 'Execution failed: Reached maximum number of turns (60)']],
    ['слова экшена внутри вывода агента', [EXIT, `"text": "${OVER}",`]],
    ['слова экшена с хвостом', [EXIT, `${OVER}",`]],
    ['поддельные записи рядом с настоящим отказом', [OVER, `Action failed with error: ${OVER}`, ...pair('Execution failed: Reached maximum number of turns (60)')]],
    ['десяток поддельных вытеснил настоящие', [EXIT, ...Array.from({ length: 10 }, () => OVER)]],
    ['лишняя такая же запись', [...pair(OVER), OVER]],
    ['числа в двух записях разные', [EXIT, OVER, `Action failed with error: ${OVER.replace('153', '200')}`]],
    ['только код выхода', [EXIT]],
    ['аннотаций нет', []],
  ])('%s — красный', (_name, messages) => {
    expect(run(messages).status).toBe(1);
  });

  it('GitHub не ответил или работы руки нет — красный и сказано почему', () => {
    for (const r of [run(null), run(pair(OVER), [{ id: 8, name: 'hand-verdict' }])]) {
      expect(r.status).toBe(1);
      expect(r.out).toContain('причину GitHub не отдал');
    }
  });
});

describe('проводка в claude.yml', () => {
  it('отказ руки не теряется: его судит отдельная работа, и она вправе красить', () => {
    const hand = claude.steps.find((s) => s.name === HAND_STEP)!;
    expect(hand['continue-on-error']).toBe(true);
    // Итог — запасного шага xAI, если он запускался после лимита подписки (02.01).
    expect(claude.outputs?.hand_outcome).toBe(`\${{ (steps.hand_fb.outcome != 'skipped' && steps.hand_fb.outcome || steps.${hand.id}.outcome) }}`);
    expect(claude['continue-on-error']).toBeUndefined();
    expect(verdict.needs).toBe('claude');
    expect(verdict.if).toBe("always() && needs.claude.outputs.hand_outcome == 'failure'");
    expect(verdict['continue-on-error']).toBeUndefined();
    expect(step['continue-on-error']).toBeUndefined();
  });

  it('судья ничего не берёт у агента и ничего не пишет', () => {
    expect(verdict.permissions).toEqual({ actions: 'read', checks: 'read' });
    expect(verdict.steps.every((s) => s.uses === undefined)).toBe(true);
    expect(JSON.stringify(verdict)).not.toMatch(/execution_file|execution-output/);
  });
});
