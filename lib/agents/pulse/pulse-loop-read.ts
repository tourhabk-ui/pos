/**
 * Чтение для петли самоулучшения (`pulse-loop.ts`).
 *
 * Три источника, ни один не бросает:
 *  1. GitHub — числа руки, ночного разбора и проверки защищённых зон
 *     (`readPulseGitHub`, кэш 30 минут, общий с «Пульсом»).
 *  2. Приговор по правке (`readPulseEdits`, кэш 30 минут): прочитан ли список
 *     влитых правок с заявкой.
 *  3. База — день последнего снимка «Пульса», одним запросом.
 * Сеть идёт первой и соединение пула не держит.
 *
 * Отказ источника — код у своего шага, а не «всё хорошо» (§4.0): «не смог
 * прочитать» и «разорвано» — разные ответы.
 *
 * Потребитель — утренняя сводка ядра (`lib/agents/kernel-digest.ts`).
 * Сторожа: tests/unit/pulse-loop.test.ts, сцена в
 * tests/integration/vedar-pulse.pg.test.ts.
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { PULSE_AGENT_ID } from '@/lib/agents/pulse/pulse-memory';
import { readPulseGitHub } from '@/lib/agents/pulse/pulse-github';
import { readPulseEdits } from '@/lib/agents/pulse/pulse-edits-read';
import { EDIT_LOOKBACK_DAYS, selfImprovementsOf } from '@/lib/agents/pulse/pulse-edits';
import { readStepReason, reasonWords } from '@/lib/agents/pulse/pulse-loop-reason';
import { judgeLoop, type LoopInput, type LoopSelf, type PulseLoop } from '@/lib/agents/pulse/pulse-loop';

/** День последнего снимка «Пульса». Без снимков — одна строка с NULL. $1 — agent_id. */
export const PULSE_LAST_SNAPSHOT_SQL = `
SELECT MAX(h.metadata->>'pulse_date') AS last_date
  FROM agent_run_history h
 WHERE h.agent_id = $1 AND h.status = 'success' AND h.metadata ? 'pulse_date'`;

const sqlstateOf = (err: unknown): string =>
  typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
    ? (err as { code: string }).code
    : 'нет SQLSTATE';

/** День последнего снимка или код отказа. Не бросает. */
export async function readLastSnapshot(): Promise<LoopInput['last_snapshot']> {
  try {
    const { rows } = await pool.query<{ last_date: unknown }>(PULSE_LAST_SNAPSHOT_SQL, [PULSE_AGENT_ID]);
    // Агрегат без GROUP BY отдаёт ровно одну строку: пусто — отказ чтения, а не «снимков нет».
    if (rows.length !== 1) return { code: 'compute_error' };
    const date = rows[0].last_date ?? null;
    if (date === null) return { date: null };
    return typeof date === 'string' ? { date } : { code: 'compute_error' };
  } catch (err) {
    const code = sqlstateOf(err);
    console.error('[vedar-pulse] петля: день последнего снимка не прочитан', code);
    return { code };
  }
}

export interface PulseLoopRead {
  measured_at: string;
  loop: PulseLoop;
  /** Счёт самоулучшений; приговор по правке не прочитан — код, а не ноль. */
  self: LoopSelf;
}

/**
 * Пять шагов петли и счёт самоулучшений. Не бросает: отказ источника — «не
 * прочитан» у своего шага и код у счёта.
 */
export async function readPulseLoopFull(nowMs: number = Date.now()): Promise<PulseLoopRead> {
  const [github, edits] = await Promise.all([readPulseGitHub(nowMs), readPulseEdits(nowMs)]);
  const last_snapshot = await readLastSnapshot();
  const self: LoopSelf = edits.state === 'read'
    ? { window_days: EDIT_LOOKBACK_DAYS, ...selfImprovementsOf(edits.edits) }
    : { code: edits.code };
  // Причина — дополнение. Если сами данные шага не прочитаны, не тратить
  // на неё новые запросы к GitHub.
  const triageGithubFailed = 'code' in github.loop.triage_days && github.loop.triage_days.code.startsWith('github_');
  const handGithubFailed = 'code' in github.loop.hand_days && github.loop.hand_days.code.startsWith('github_');
  const [triageReason, handReason] = await Promise.all([
    triageGithubFailed ? null : readStepReason('issue-triage.yml', 'Run Claude triage').catch(() => null),
    handGithubFailed ? null : readStepReason('claude.yml', 'Run Claude').catch(() => null),
  ]);
  const loop = judgeLoop({
    today: kamchatkaToday(nowMs),
    last_snapshot,
    triage_days: github.loop.triage_days,
    hand_days: github.loop.hand_days,
    hand_failed: github.loop.hand_failed,
    gate: github.loop.gate,
    edits: edits.state === 'read' ? { claimed: edits.edits.length } : { code: edits.code },
    triage_reason: triageReason ? reasonWords(triageReason) : null,
    hand_reason: handReason ? reasonWords(handReason) : null,
  });
  return { measured_at: new Date(nowMs).toISOString(), loop, self };
}

/** Только пять шагов — для утренней сводки. Не бросает. */
export async function readPulseLoop(nowMs: number = Date.now()): Promise<PulseLoop> {
  return (await readPulseLoopFull(nowMs)).loop;
}
