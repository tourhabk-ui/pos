/**
 * PR 1b серии «ядро» (29.11): пока закрыт суточный стоп трат LLM, политика
 * ядра не пускает инициативы, чей исполнитель зовёт модель, — и при этом не
 * теряет одобренного человеком.
 *
 * Держит связку вызовом, на подменённой сумме (ни одного вызова модели):
 *   - decidePolicy: deny с code 'llm_budget' только на допуске и только для
 *     spendsLlm; pre_commit, прочие capability, выключатель и открытый стоп —
 *     allow;
 *   - enqueueInitiative: при стопе — deferred_budget, задачи нет, failed нет,
 *     маркер в execution_notes без потери прежнего; стоп открылся — маркер
 *     снят и при already_active / already_done; запреты — как раньше;
 *   - sweepApprovedInitiatives: отложенные берутся и за окном, но после
 *     остальных; повтор ничего не копит; кривые заметки не роняют;
 *   - drainInitiativeQueue: LLM-capability при стопе не захватываются,
 *     failed_terminal нет.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  createTask: vi.fn(),
  appendEvent: vi.fn(),
  claimNextTask: vi.fn(),
  claimTaskById: vi.fn(),
  transition: vi.fn(),
  readSpendKey: vi.fn(),
  notifyBudgetAlert: vi.fn(),
  executeEffect: vi.fn(),
}));

vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/agents/kernel/kernel', () => ({
  createTask: h.createTask,
  appendEvent: h.appendEvent,
  claimNextTask: h.claimNextTask,
  claimTaskById: h.claimTaskById,
  transition: h.transition,
}));
vi.mock('@/lib/agents/kernel/effects', () => ({
  beginEffect: vi.fn(async () => ({ outcome: 'started', effect: { id: 'eff-1' } })),
  commitEffect: vi.fn(async () => undefined),
  failEffect: vi.fn(async () => undefined),
}));
vi.mock('@/lib/agents/execution/initiative-executor', () => ({ executeInitiativeEffect: h.executeEffect }));
vi.mock('@/lib/ai/anon-chat-guard', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/anon-chat-guard')>();
  return { ...actual, readLlmSpendWithDayKey: h.readSpendKey };
});
vi.mock('@/lib/telegram/admin-notify', async (orig) => {
  const actual = await orig<typeof import('@/lib/telegram/admin-notify')>();
  return { ...actual, notifyBudgetAlert: h.notifyBudgetAlert };
});

import { decidePolicy, CAPABILITY_REGISTRY } from '@/lib/agents/kernel/policy';
import {
  enqueueInitiative,
  sweepApprovedInitiatives,
  drainInitiativeQueue,
  allowedInitiativeCapabilities,
  withBudgetDeferMark,
  withoutBudgetDeferMark,
  type ApprovalPayload,
} from '@/lib/agents/kernel/adapters/initiative-tasks';
import { resetBudgetStopThrottleForTests } from '@/lib/agents/kernel/llm-budget';
import { configureDailySpendGateForTests } from '@/lib/ai/daily-spend-gate';
import type { TrustedPrincipal } from '@/lib/agents/kernel/types';

const CRON: TrustedPrincipal = { type: 'cron', id: 'kernel-worker' };
const LLM_CAPS = [
  'initiative.ui_copy_change',
  'initiative.prompt_optimize',
  'initiative.code_change',
  'initiative.new_page_create',
];

let spent = 5.4;
let budgetThrows = false;
let savedKernel: string | undefined;
let savedGha: string | undefined;
let errSpy: ReturnType<typeof vi.spyOn>;

/** Строки agent_approvals, которые «видит» sweep, и счётчик UPDATE. */
let sweepRows: ApprovalPayload[] = [];
let notesRowCount = 1;
let selectNotes: string | null = null;

function approval(action: string, notes?: string | null, id = `ap-${action}`): ApprovalPayload {
  const a: ApprovalPayload = {
    id, action_type: action, description: 'инициатива', context: { k: 1 },
    executor_agent_id: null, executor_name: null, due_date: null,
  };
  if (notes !== undefined) a.execution_notes = notes;
  return a;
}

const calls = (re: RegExp) => h.poolQuery.mock.calls.filter((c) => re.test(String(c[0])));
const notesUpdates = () => calls(/UPDATE agent_approvals SET execution_notes = \$2/);
const failedUpdates = () => calls(/execution_status = 'failed'/);
const createdCaps = () => h.createTask.mock.calls.map((c) => (c[0] as { capability: string }).capability);

beforeEach(() => {
  // На раннере CI GITHUB_ACTIONS задана: расход там стопом не считается, и
  // проверки стопа молча прошли бы мимо (задание PR 1, «Тесты»).
  savedGha = process.env.GITHUB_ACTIONS;
  delete process.env.GITHUB_ACTIONS;
  savedKernel = process.env.LLM_BUDGET_KERNEL;
  delete process.env.LLM_BUDGET_KERNEL;
  spent = 5.4;
  budgetThrows = false;
  sweepRows = [];
  notesRowCount = 1;
  selectNotes = null;
  configureDailySpendGateForTests({
    readSpendToday: async () => spent,
    budgetUsd: () => { if (budgetThrows) throw new Error('порог не прочитан'); return 5; },
  });
  resetBudgetStopThrottleForTests();
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  h.poolQuery.mockReset();
  h.poolQuery.mockImplementation(async (sql: unknown) => {
    const text = String(sql);
    if (/FROM agent_approvals\s+WHERE status = 'approved'/.test(text)) return { rows: sweepRows, rowCount: sweepRows.length };
    if (/SELECT execution_notes FROM agent_approvals/.test(text)) return { rows: [{ execution_notes: selectNotes }], rowCount: 1 };
    if (/UPDATE agent_approvals SET execution_notes = \$2/.test(text)) return { rows: [], rowCount: notesRowCount };
    return { rows: [], rowCount: 1 };
  });
  h.createTask.mockReset();
  h.createTask.mockImplementation(async (input: { capability: string }) => ({
    created: true, task: { id: `task-${input.capability}`, state: 'queued' },
  }));
  h.appendEvent.mockReset();
  h.appendEvent.mockResolvedValue({ ok: true });
  h.claimNextTask.mockReset();
  h.claimNextTask.mockResolvedValue(null);
  h.claimTaskById.mockReset();
  h.claimTaskById.mockResolvedValue({ id: 'x' });
  h.transition.mockReset();
  h.transition.mockResolvedValue({ ok: true });
  h.readSpendKey.mockReset();
  h.readSpendKey.mockImplementation(async () => ({ spentUsd: spent, dayKey: '2026-11-29' }));
  h.notifyBudgetAlert.mockReset();
  h.notifyBudgetAlert.mockResolvedValue({ ok: true });
  h.executeEffect.mockReset();
});

afterEach(() => {
  if (savedGha === undefined) delete process.env.GITHUB_ACTIONS;
  else process.env.GITHUB_ACTIONS = savedGha;
  if (savedKernel === undefined) delete process.env.LLM_BUDGET_KERNEL;
  else process.env.LLM_BUDGET_KERNEL = savedKernel;
  configureDailySpendGateForTests(null);
  errSpy.mockRestore();
});

describe('реестр: spendsLlm ровно у исполнителей, которые зовут модель', () => {
  it('четыре инициативы, и только они', () => {
    const marked = Object.entries(CAPABILITY_REGISTRY).filter(([, e]) => e.spendsLlm).map(([c]) => c).sort();
    expect(marked).toEqual([...LLM_CAPS].sort());
  });
});

describe('decidePolicy при закрытом стопе', () => {
  it('LLM-инициатива на допуске — deny с code llm_budget и суммами из снимка', async () => {
    for (const capability of LLM_CAPS) {
      const v = await decidePolicy({ principal: CRON, capability, phase: 'admission' });
      expect(v.decision, capability).toBe('deny');
      expect(v.code, capability).toBe('llm_budget');
      expect(v.reason).toContain('дневной бюджет LLM');
      expect(v.reason).toContain('$5.40');
      expect(v.reason).toContain('$5.00');
    }
  });

  it('pre_commit бюджет не проверяет: захваченная задача не уходит в failed_terminal', async () => {
    const v = await decidePolicy({ principal: CRON, capability: 'initiative.ui_copy_change', phase: 'pre_commit' });
    expect(v.decision).toBe('allow');
    expect(v.code).toBeUndefined();
  });

  it('инициатива без модели и не-инициативы не затронуты', async () => {
    for (const capability of ['initiative.send_notification', 'initiative.operator_warning', 'initiative.bulk_notify']) {
      expect((await decidePolicy({ principal: CRON, capability, phase: 'admission' })).decision, capability).toBe('allow');
    }
    expect((await decidePolicy({ principal: { type: 'operator', id: '7' }, capability: 'tour.set_published', phase: 'admission' })).decision).toBe('allow');
    expect((await decidePolicy({ principal: CRON, capability: 'evo.run', phase: 'admission' })).decision).toBe('allow');
  });

  it('запрет и чужой principal решаются раньше бюджета — как раньше', async () => {
    const forbidden = await decidePolicy({ principal: CRON, capability: 'initiative.commission_change', phase: 'admission' });
    expect(forbidden.decision).toBe('deny');
    expect(forbidden.code).toBeUndefined();
    const wrong = await decidePolicy({ principal: { type: 'operator', id: '7' }, capability: 'initiative.ui_copy_change', phase: 'admission' });
    expect(wrong.decision).toBe('deny');
    expect(wrong.code).toBeUndefined();
  });

  it('LLM_BUDGET_KERNEL=off — allow', async () => {
    process.env.LLM_BUDGET_KERNEL = ' OFF ';
    expect((await decidePolicy({ principal: CRON, capability: 'initiative.code_change', phase: 'admission' })).decision).toBe('allow');
  });

  it('стоп открыт — allow', async () => {
    spent = 1.2;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
    expect((await decidePolicy({ principal: CRON, capability: 'initiative.ui_copy_change', phase: 'admission' })).decision).toBe('allow');
  });

  it('снимок не прочитался — allow и строка в лог: «не смог» стопом не считается', async () => {
    budgetThrows = true;
    const v = await decidePolicy({ principal: CRON, capability: 'initiative.ui_copy_change', phase: 'admission' });
    expect(v.decision).toBe('allow');
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('снимок бюджета LLM не прочитан'))).toBe(true);
  });

  it('факт стопа пишется в ядро фоном, одна запись на партию', async () => {
    for (let i = 0; i < 5; i += 1) {
      await decidePolicy({ principal: CRON, capability: 'initiative.ui_copy_change', phase: 'admission' });
    }
    await vi.waitFor(() => expect(createdCaps()).toContain('llm.budget_stop'));
    expect(createdCaps().filter((c) => c === 'llm.budget_stop')).toHaveLength(1);
  });
});

describe('enqueueInitiative при закрытом стопе — отложить, не терять', () => {
  it('пустые заметки → deferred_budget, задачи нет, failed нет, маркер при assigned', async () => {
    const out = await enqueueInitiative(approval('ui_copy_change', null), CRON);
    expect(out).toEqual({ outcome: 'deferred_budget', reason: expect.stringContaining('дневной бюджет LLM') });
    expect(createdCaps()).not.toContain('initiative.ui_copy_change');
    expect(failedUpdates()).toHaveLength(0);
    const ups = notesUpdates();
    expect(ups).toHaveLength(1);
    expect(String(ups[0][0])).toMatch(/WHERE id = \$1 AND execution_status = 'assigned'/);
    expect(String(ups[0][0])).not.toMatch(/completed_at/);
    const written = JSON.parse(String((ups[0][1] as unknown[])[1]));
    expect(written).toEqual({
      deferred_by: 'llm_budget',
      deferred_reason: expect.stringContaining('дневной бюджет LLM'),
      deferred_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
  });

  it('JSON повтора исполнителя: retry_scheduled, attempt и reason на месте', async () => {
    const prev = JSON.stringify({ retry_scheduled: true, attempt: 1, reason: 'таймаут модели' });
    await enqueueInitiative(approval('prompt_optimize', prev), CRON);
    const written = JSON.parse(String((notesUpdates()[0][1] as unknown[])[1]));
    expect(written).toMatchObject({ retry_scheduled: true, attempt: 1, reason: 'таймаут модели', deferred_by: 'llm_budget' });
    expect(written.deferred_reason).toContain('дневной бюджет LLM');
  });

  it('не-JSON текст и массив — обёртка, исходный текст цел', async () => {
    for (const prev of ['просто текст', '[1,2]', '{сломанный']) {
      h.poolQuery.mockClear();
      await enqueueInitiative(approval('code_change', prev), CRON);
      const written = JSON.parse(String((notesUpdates()[0][1] as unknown[])[1]));
      expect(written.deferred_by).toBe('llm_budget');
      expect(written.deferred_prev_notes).toBe(prev);
    }
  });

  it('маркер уже стоит — второй записи нет, ничего не копится', async () => {
    const marked = withBudgetDeferMark(null, 'бюджет', '2026-11-29T01:00:00.000Z');
    const out = await enqueueInitiative(approval('ui_copy_change', marked), CRON);
    expect(out.outcome).toBe('deferred_budget');
    expect(notesUpdates()).toHaveLength(0);
  });

  it('исполнитель сменил статус (rowCount 0) — исход тот же, повторной записи нет', async () => {
    notesRowCount = 0;
    const out = await enqueueInitiative(approval('new_page_create', null), CRON);
    expect(out.outcome).toBe('deferred_budget');
    expect(notesUpdates()).toHaveLength(1);
    expect(failedUpdates()).toHaveLength(0);
  });

  it('без поля заметок — один SELECT, затем запись', async () => {
    selectNotes = JSON.stringify({ attempt: 2 });
    await enqueueInitiative(approval('ui_copy_change'), CRON);
    expect(calls(/SELECT execution_notes FROM agent_approvals WHERE id = \$1/)).toHaveLength(1);
    expect(JSON.parse(String((notesUpdates()[0][1] as unknown[])[1]))).toMatchObject({ attempt: 2, deferred_by: 'llm_budget' });
  });

  it('запрещённая capability — как раньше: rejected и failed', async () => {
    const out = await enqueueInitiative(approval('commission_change', null), CRON);
    expect(out.outcome).toBe('rejected');
    expect(failedUpdates()).toHaveLength(1);
    expect(createdCaps()).toContain('initiative.commission_change');
  });

  it('LLM_BUDGET_KERNEL=off — ставится в очередь при стопе', async () => {
    process.env.LLM_BUDGET_KERNEL = 'off';
    const out = await enqueueInitiative(approval('ui_copy_change', null), CRON);
    expect(out.outcome).toBe('enqueued');
    expect(createdCaps()).toContain('initiative.ui_copy_change');
  });
});

describe('стоп открылся — в очередь, маркер снят', () => {
  beforeEach(() => {
    spent = 0.5;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
  });
  const marked = (prev: string | null) => withBudgetDeferMark(prev, 'бюджет', '2026-11-29T01:00:00.000Z');

  it('JSON с retry_scheduled и маркером → маркер снят, retry_scheduled остался', async () => {
    const out = await enqueueInitiative(approval('ui_copy_change', marked(JSON.stringify({ retry_scheduled: true }))), CRON);
    expect(out.outcome).toBe('enqueued');
    const ups = notesUpdates();
    expect(ups).toHaveLength(1);
    expect(String(ups[0][0])).toMatch(/AND execution_status = 'assigned'/);
    expect(JSON.parse(String((ups[0][1] as unknown[])[1]))).toEqual({ retry_scheduled: true });
  });

  it('обёртка → исходный текст; только маркер → NULL', async () => {
    await enqueueInitiative(approval('code_change', marked('просто текст')), CRON);
    expect((notesUpdates()[0][1] as unknown[])[1]).toBe('просто текст');
    h.poolQuery.mockClear();
    await enqueueInitiative(approval('code_change', marked(null)), CRON);
    expect((notesUpdates()[0][1] as unknown[])[1]).toBeNull();
  });

  it('снимается и при already_active и already_done', async () => {
    for (const state of ['running', 'succeeded']) {
      h.poolQuery.mockClear();
      h.createTask.mockResolvedValueOnce({ created: false, existing: { id: 'old', state } });
      const out = await enqueueInitiative(approval('prompt_optimize', marked(JSON.stringify({ attempt: 1 }))), CRON);
      expect(out.outcome).toBe(state === 'succeeded' ? 'already_done' : 'already_active');
      expect(JSON.parse(String((notesUpdates()[0][1] as unknown[])[1]))).toEqual({ attempt: 1 });
    }
  });

  it('без маркера заметки не трогаются', async () => {
    await enqueueInitiative(approval('ui_copy_change', JSON.stringify({ retry_scheduled: true })), CRON);
    await enqueueInitiative(approval('send_notification', null), CRON);
    expect(notesUpdates()).toHaveLength(0);
  });
});

describe('снятие маркера: граничные заметки', () => {
  it('чужой маркер, не JSON и пусто — не трогаем', () => {
    expect(withoutBudgetDeferMark(null)).toBeNull();
    expect(withoutBudgetDeferMark('текст')).toBeNull();
    expect(withoutBudgetDeferMark(JSON.stringify({ deferred_by: 'other' }))).toBeNull();
  });
  it('обёртка с чужими полями рядом — не трогаем, чтобы не потерять их', () => {
    const wrapped = JSON.parse(withBudgetDeferMark('текст', 'r', 't') as string) as Record<string, unknown>;
    expect(withoutBudgetDeferMark(JSON.stringify({ ...wrapped, retry_scheduled: true }))).toBeNull();
  });
});

describe('sweepApprovedInitiatives', () => {
  it('при стопе: LLM — deferred_budget, уведомление — enqueued; failed нет; повтор тот же и без новой записи', async () => {
    sweepRows = [approval('ui_copy_change', null, 'a1'), approval('send_notification', null, 'a2')];
    const first = await sweepApprovedInitiatives(CRON);
    expect(first.outcomes.map((o) => o.outcome)).toEqual(['deferred_budget', 'enqueued']);
    expect(failedUpdates()).toHaveLength(0);
    const written = String((notesUpdates()[0][1] as unknown[])[1]);
    // Фоновая запись факта стопа должна закончиться до подмены следующего
    // createTask, иначе она заберёт подмену себе.
    await vi.waitFor(() => expect(createdCaps()).toContain('llm.budget_stop'));

    h.poolQuery.mockClear();
    sweepRows = [approval('ui_copy_change', written, 'a1'), approval('send_notification', null, 'a2')];
    h.createTask.mockResolvedValueOnce({ created: false, existing: { id: 'task-n', state: 'queued' } });
    const second = await sweepApprovedInitiatives(CRON);
    expect(second.outcomes.map((o) => o.outcome)).toEqual(['deferred_budget', 'already_active']);
    expect(notesUpdates()).toHaveLength(0);
    expect(failedUpdates()).toHaveLength(0);
  });

  it('SQL: отложенные — и за окном, но после остальных; LIKE, без регэкспа и ::jsonb; заметки в выборке', async () => {
    await sweepApprovedInitiatives(CRON);
    const sql = String(calls(/WHERE status = 'approved'/)[0][0]);
    expect(sql).toMatch(/SELECT[\s\S]*execution_notes[\s\S]*FROM agent_approvals/);
    expect(sql).toMatch(/created_at >= NOW\(\) - \(\$1 \|\| ' hours'\)::interval\s+OR \(/);
    expect(sql).toContain(`execution_notes LIKE '{%'`);
    expect(sql).toContain(`execution_notes LIKE '%"deferred_by":"llm_budget"%'`);
    expect(sql).not.toMatch(/~|::jsonb/);
    expect(sql).toMatch(/ORDER BY CASE\s+WHEN execution_notes LIKE '%"deferred_by":"llm_budget"%' THEN 1\s+ELSE 0\s+END ASC, created_at ASC\s+LIMIT 50/);
    expect(calls(/WHERE status = 'approved'/)[0][1]).toEqual([168]);
  });

  it('кривые заметки не роняют прогон', async () => {
    sweepRows = [approval('ui_copy_change', '{не json', 'a1'), approval('ui_copy_change', '', 'a2')];
    const out = await sweepApprovedInitiatives(CRON);
    expect(out.outcomes.map((o) => o.outcome)).toEqual(['deferred_budget', 'deferred_budget']);
  });

  it('факт стопа на партию LLM-строк — одна запись в ядро', async () => {
    sweepRows = Array.from({ length: 12 }, (_, i) => approval('ui_copy_change', null, `a${i}`));
    await sweepApprovedInitiatives(CRON);
    await vi.waitFor(() => expect(createdCaps()).toContain('llm.budget_stop'));
    expect(createdCaps().filter((c) => c === 'llm.budget_stop')).toHaveLength(1);
  });
});

describe('drainInitiativeQueue', () => {
  const claimedCaps = () => h.claimNextTask.mock.calls.map((c) => c[0] as string);

  it('при стопе LLM-capability не захватываются, failed_terminal нет', async () => {
    await drainInitiativeQueue(10);
    const claimed = claimedCaps();
    for (const c of LLM_CAPS) expect(claimed, c).not.toContain(c);
    const others = allowedInitiativeCapabilities().filter((c) => !LLM_CAPS.includes(c));
    expect(others.length).toBeGreaterThan(0);
    for (const c of others) expect(claimed, c).toContain(c);
    expect(h.transition.mock.calls.some((c) => c[2] === 'failed_terminal')).toBe(false);
  });

  it('стоп открыт или выключатель off — захватываются все', async () => {
    spent = 0.1;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
    await drainInitiativeQueue(10);
    expect(claimedCaps().sort()).toEqual(allowedInitiativeCapabilities().sort());

    h.claimNextTask.mockClear();
    spent = 9;
    configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
    process.env.LLM_BUDGET_KERNEL = 'off';
    await drainInitiativeQueue(10);
    expect(claimedCaps().sort()).toEqual(allowedInitiativeCapabilities().sort());
  });

  it('снимок не прочитался — очередь как раньше, строка в лог', async () => {
    budgetThrows = true;
    await drainInitiativeQueue(10);
    expect(claimedCaps().sort()).toEqual(allowedInitiativeCapabilities().sort());
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('снимок бюджета LLM не прочитан'))).toBe(true);
  });
});
