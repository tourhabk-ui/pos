import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { failureKind } from '../../scripts/hand-failure-kind.mjs';
import { reasonFromLog, reasonWords } from '@/lib/agents/pulse/pulse-loop-reason';
import { judgeLoop, type LoopInput } from '@/lib/agents/pulse/pulse-loop';

describe('чем кончилась рука', () => {
  it('402 / spending-limit, лимит ходов и прочее различаются', () => {
    expect(failureKind('API Error: 402 {"code":"personal-team-blocked:spending-limit"}')).toBe('spending_limit');
    expect(failureKind('"api_error_status": 402')).toBe('spending_limit');
    expect(failureKind('Claude execution failed: Reached maximum number of turns (120)')).toBe('max_turns');
    expect(failureKind('что-то другое')).toBe('other');
    expect(failureKind('')).toBe('other');
  });

  it('причина шага словами: нет кредитов xAI с ДД.ММ', () => {
    expect(reasonFromLog('x spending-limit y')).toBe('spending_limit');
    expect(reasonFromLog('Reached maximum number of turns (120)')).toBe('max_turns');
    expect(reasonFromLog('ok')).toBeNull();
    expect(reasonWords({ kind: 'spending_limit', since: '2026-12-28' })).toBe('нет кредитов xAI с 28.12');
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

  it('workflow пишут предупреждение provider-credits и не красят прогон при 402', () => {
    const triage = readFileSync('.github/workflows/issue-triage.yml', 'utf-8');
    const hand = readFileSync('.github/workflows/claude.yml', 'utf-8');
    expect(triage).toContain('title=provider-credits');
    expect(hand).toContain('title=provider-credits');
    expect(hand).toContain('split-oversized');
    expect(hand).toContain('size-L,needs-owner');
    const doc = load(triage) as { jobs: { triage: { steps: Array<{ id?: string; 'continue-on-error'?: boolean }> } } };
    expect(doc.jobs.triage.steps.find((s) => s.id === 'hand')?.['continue-on-error']).toBe(true);
  });
});
