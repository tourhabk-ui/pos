import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { failureKind } from '../../scripts/hand-failure-kind.mjs';
import { reasonFromLog, reasonWords, reasonFromNotes } from '@/lib/agents/pulse/pulse-loop-reason';
import { judgeLoop, type LoopInput } from '@/lib/agents/pulse/pulse-loop';

describe('чем кончилась рука', () => {
  it('402 / spending-limit, лимит ходов и прочее различаются', () => {
    expect(failureKind('API Error: 402 {"code":"personal-team-blocked:spending-limit"}')).toBe('spending_limit');
    expect(failureKind(JSON.stringify([{ type: 'result', subtype: 'success', is_error: true, api_error_status: 402 }]))).toBe('spending_limit');
    expect(failureKind('Claude execution failed: Reached maximum number of turns (120)')).toBe('max_turns');
    expect(failureKind('что-то другое')).toBe('other');
    expect(failureKind('')).toBe('other');
  });

  it('причина шага словами: нет кредитов xAI с ДД.ММ', () => {
    const log = (result: object) => JSON.stringify(result, null, 2) + '\nLog saved to /home/runner/work/_temp/claude-execution-output.json';
    expect(reasonFromLog(log({ type: 'result', is_error: true, api_error_status: 402 }))).toBe('spending_limit');
    expect(reasonFromLog(log({ type: 'result', is_error: true, subtype: 'error_max_turns' }))).toBe('max_turns');
    expect(reasonFromLog('"api_error_status": 402')).toBeNull();
    expect(reasonFromLog('echo "Reached maximum number of turns (120)"')).toBeNull();
    expect(reasonFromLog(log({ type: 'result', is_error: true, result: 'crash' }))).toBeNull();
    expect(reasonFromLog('ok')).toBeNull();
    expect(reasonWords({ kind: 'spending_limit', since: '2026-12-28' })).toBe('нет кредитов xAI с 28.12');
    expect(reasonWords({ kind: 'spending_limit', since: '2026-12-28', provider: 'Anthropic' })).toBe('нет кредитов Anthropic с 28.12');
  });

  it('разорванный шаг называет причину; пропуск из-за кредитов делает живой шаг разорванным', () => {
    const base: LoopInput = {
      today: '2027-01-01',
      last_snapshot: { date: '2027-01-01' },
      triage_days: { n: 5 },
      hand_days: { n: 0 },
      hand_failed: { n: 34 },
      gate: { streak: 0, read: 5 },
      edits: { claimed: 0 },
    };
    const broken = judgeLoop({ ...base, triage_reason: 'нет кредитов xAI с 28.12' });
    expect(broken.steps[1]!.words).toContain('нет кредитов xAI с 28.12');
    expect(broken.broken).toContain(2);
    const skipped = judgeLoop({ ...base, triage_days: { n: 0 }, triage_reason: 'нет кредитов xAI с 01.01' });
    expect(skipped.steps[1]!.state).toBe('broken');
    const plain = judgeLoop(base);
    expect(plain.steps[1]!.words).toBe('ночной разбор задач без успешного запуска 5 дн.');
  });

  it('упоминания в тексте задачи и выводе инструментов не скрывают настоящий отказ', () => {
    const history = [
      { type: 'user', message: { content: 'API Error: 402 spending-limit' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Reached maximum number of turns (120)' }] } },
    ];
    expect(failureKind(JSON.stringify([...history, { type: 'result', subtype: 'error_during_execution', is_error: true, result: 'crash' }]))).toBe('other');
    expect(failureKind(JSON.stringify(history))).toBe('other');
    expect(failureKind(JSON.stringify([...history, { type: 'result', subtype: 'error_max_turns', is_error: true }]))).toBe('max_turns');
    expect(failureKind(JSON.stringify([...history, { type: 'result', is_error: true, result: 'API Error: 402 Insufficient Balance' }]))).toBe('spending_limit');
    expect(failureKind(JSON.stringify([{ type: 'result', is_error: false, result: 'API Error: 402' }]))).toBe('other');
  });

  it('аннотации прогонов называют причину', () => {
    expect(reasonFromNotes([{ title: 'provider-credits', message: 'нет кредитов xAI' }])).toBe('spending_limit');
    expect(reasonFromNotes([{ message: 'Execution failed: Reached maximum number of turns (120)' }])).toBe('max_turns');
    expect(reasonFromNotes([{ message: 'Process completed with exit code 1.' }])).toBeNull();
  });

  it('крупная задача получает size-L и «разбить» и не уходит руке', () => {
    type Step = { name?: string; id?: string; run?: string };
    type Doc = { jobs: Record<string, { if?: string; steps: Step[] }> };
    const triage = load(readFileSync('.github/workflows/issue-triage.yml', 'utf8')) as Doc;
    const hand = load(readFileSync('.github/workflows/claude.yml', 'utf8')) as Doc;
    expect(hand.jobs['split-oversized']!.if).toContain('!github.event.issue.pull_request');
    expect(hand.jobs['split-oversized']!.steps[0]!.run).toContain('labels[]=разбить');
    expect(triage.jobs['triage-oversized']!.steps[0]!.run).toContain('labels[]=size-L');

    const dir = mkdtempSync(join(tmpdir(), 'triage-split-'));
    try {
      mkdirSync(join(dir, 'agent'));
      writeFileSync(join(dir, 'agent', 'triage.json'), JSON.stringify([
        { number: 1, labels: ['type-feature', 'size-M', 'разбить', 'agent-proposal'], comment: 'Разбить на части' },
        { number: 2, labels: ['type-bug', 'size-S', 'agent-proposal'], comment: 'Маленькая задача' },
      ]));
      const calls = join(dir, 'calls');
      writeFileSync(join(dir, 'gh'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$CALLS"\n', { mode: 0o755 });
      const script = triage.jobs.labels!.steps.find((s) => s.name === 'Разметка — применить вывод триажа')!.run!;
      const res = spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: { ...process.env, PATH: dir + ':' + process.env.PATH, RUNNER_TEMP: dir, NUMBERS: '[1,2]', CALLS: calls },
      });
      expect(res.status, res.stderr).toBe(0);
      const out = readFileSync(calls, 'utf8');
      const first = out.split('\n').find((l) => l.startsWith('issue edit 1 '))!;
      expect(first).toContain('size-L');
      expect(first).toContain('разбить');
      expect(first).toContain('needs-owner');
      expect(first).not.toContain('agent-proposal');
      expect(first).not.toContain('size-M');
      expect(out).toContain('issue edit 2 --add-label agent-proposal');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('пропуск руки только при 402 и совпавших аннотациях', () => {
    type Doc = { jobs: Record<string, { steps: Array<{ run?: string }> }> };
    const hand = load(readFileSync('.github/workflows/claude.yml', 'utf8')) as Doc;
    const script = hand.jobs['hand-verdict']!.steps[0]!.run!;
    const dir = mkdtempSync(join(tmpdir(), 'hand-verdict-'));
    try {
      writeFileSync(join(dir, 'gh'), '#!/bin/sh\ncase "$2" in\n */jobs*) echo 10;;\n *) printf "%s\\n" "$NOTES";;\nesac\n', { mode: 0o755 });
      const run = (notes: string, blocked: string) => spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: {
          ...process.env, PATH: dir + ':' + process.env.PATH, REPO: 'o/r', RUN_ID: '1', ATTEMPT: '1',
          PAUSE: '0', PROVIDER_BLOCKED: blocked, NOTES: notes,
        },
      });
      const api = [
        'Process completed with exit code 1.',
        'Action failed with error: Claude execution failed: result is_error:true',
        'Claude result reported subtype success with is_error:true (run did not complete successfully)',
      ].join('\n');
      const skip = run(api, 'true');
      expect(skip.status, skip.stdout + skip.stderr).toBe(0);
      expect(skip.stdout).toContain('provider-credits');
      expect(run(api, '').status).toBe(1);
      expect(run('Execution failed: Reached maximum number of turns (120)', 'true').status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('workflow пишут предупреждение provider-credits и не красят прогон при 402', () => {
    const triage = readFileSync('.github/workflows/issue-triage.yml', 'utf-8');
    const hand = readFileSync('.github/workflows/claude.yml', 'utf-8');
    expect(triage).toContain('title=provider-credits');
    expect(hand).toContain('title=provider-credits');
    expect(hand).toContain('split-oversized');
    expect(hand).toContain('labels[]=size-L');
    const doc = load(triage) as { jobs: { triage: { steps: Array<{ id?: string; 'continue-on-error'?: boolean }> } } };
    expect(doc.jobs.triage.steps.find((s) => s.id === 'hand')?.['continue-on-error']).toBe(true);
  });
});
