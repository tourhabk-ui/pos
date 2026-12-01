/**
 * Автомат не снимает тур партнёра с витрины (слово владельца 30.11).
 *
 * До этого дня `initiative.tour_suspend` стояла в РАЗРЕШЁННЫХ политики ядра:
 * «приостановка тура с плохими отзывами: is_active=false». Производителя у
 * пути не было — одобренных строк такого типа никто не заводил, — но право
 * было записано, а исполнитель лежит готовым. Оно спорит с главным правилом
 * платформы: чужое правдивое не убирается (CLAUDE.md §0). Плохой отзыв — это
 * правда о туре, и турист видит её на карточке; прятать тур за неё автомат
 * не вправе.
 *
 * Сторож — вызовом (правило 13.10): настоящая `decidePolicy`, настоящие
 * `enqueueInitiative` и `drainInitiativeQueue` на подставных хранилище ядра
 * и базе. Исполнитель подменён счётчиком: он не должен быть вызван.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  createTask: vi.fn(),
  appendEvent: vi.fn(),
  claimNextTask: vi.fn(),
  claimTaskById: vi.fn(),
  transition: vi.fn(),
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

import { decidePolicy, CAPABILITY_REGISTRY, FORBIDDEN_CAPABILITIES } from '@/lib/agents/kernel/policy';
import {
  allowedInitiativeCapabilities,
  drainInitiativeQueue,
  enqueueInitiative,
  type ApprovalPayload,
} from '@/lib/agents/kernel/adapters/initiative-tasks';
import { configureDailySpendGateForTests } from '@/lib/ai/daily-spend-gate';
import type { TrustedPrincipal } from '@/lib/agents/kernel/types';

const CAP = 'initiative.tour_suspend';
const PRINCIPALS: TrustedPrincipal[] = [
  { type: 'admin', id: '1' },
  { type: 'cron', id: 'kernel-worker' },
  { type: 'system', id: 'x' },
  { type: 'operator', id: '7' },
];

const APPROVAL: ApprovalPayload = {
  id: 'ap-tour-suspend', action_type: 'tour_suspend', description: 'приостановить тур с плохими отзывами',
  context: { tour_id: 7, reason: 'оценка 2.1 по трём отзывам' },
  executor_agent_id: null, executor_name: null, due_date: null,
};

const sqlCalls = () => h.poolQuery.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  // Суточный стоп открыт: отказ обязан прийти от запрета, а не от бюджета.
  configureDailySpendGateForTests({ readSpendToday: async () => 0, budgetUsd: () => 5 });
  h.poolQuery.mockReset();
  h.poolQuery.mockResolvedValue({ rows: [], rowCount: 1 });
  h.createTask.mockReset();
  h.createTask.mockImplementation(async (input: { capability: string; state?: string }) => ({
    created: true, task: { id: `task-${input.capability}`, state: input.state ?? 'queued' },
  }));
  h.appendEvent.mockReset();
  h.appendEvent.mockResolvedValue({ ok: true });
  h.claimNextTask.mockReset();
  h.claimNextTask.mockResolvedValue(null);
  h.claimTaskById.mockReset();
  h.transition.mockReset();
  h.executeEffect.mockReset();
});

describe('политика ядра: приостановка тура партнёра автоматом запрещена', () => {
  it('отказ — кому угодно и на обеих фазах, с причиной запрета', async () => {
    for (const principal of PRINCIPALS) {
      for (const phase of ['admission', 'pre_commit'] as const) {
        const v = await decidePolicy({ principal, capability: CAP, phase, resource: { type: 'tour', id: '7' } });
        expect(v.decision, `${principal.type}/${phase}`).toBe('deny');
        // Запрет, а не «незнакомая capability» и не суточный стоп.
        expect(v.reason, `${principal.type}/${phase}`).toBe(FORBIDDEN_CAPABILITIES[CAP]);
        expect(v.code).toBeUndefined();
      }
    }
  });

  it('причина называет правило и то, кто снимает тур', () => {
    const reason = FORBIDDEN_CAPABILITIES[CAP];
    expect(reason).toContain('чужое правдивое не убирается');
    expect(reason).toContain('только человек');
    expect(reason).toContain('слово владельца 30.11');
  });

  it('в разрешённых её нет: ни в реестре, ни в очереди инициатив', () => {
    expect(CAPABILITY_REGISTRY[CAP]).toBeUndefined();
    expect(allowedInitiativeCapabilities()).not.toContain(CAP);
    // Остальные разрешённые инициативы на месте — сторож не пуст.
    expect(allowedInitiativeCapabilities()).toContain('initiative.operator_warning');
  });

  it('одобренная строка такого типа отклоняется политикой: задача rejected, строка failed, тур не тронут', async () => {
    const out = await enqueueInitiative(APPROVAL, { type: 'cron', id: 'kernel-worker' });
    expect(out.outcome).toBe('rejected');
    expect(out).toMatchObject({ reason: FORBIDDEN_CAPABILITIES[CAP] });

    expect(h.createTask).toHaveBeenCalledTimes(1);
    expect(h.createTask.mock.calls[0][0]).toMatchObject({ capability: CAP, risk: 'forbidden', state: 'rejected' });
    expect(h.appendEvent.mock.calls.some((c) => c[2] === 'policy_denied')).toBe(true);

    const failed = h.poolQuery.mock.calls.find((c) => /UPDATE agent_approvals\s+SET execution_status = 'failed'/.test(String(c[0])));
    expect(failed, 'строка одобрения помечена отказом политики').toBeTruthy();
    expect(String((failed![1] as unknown[])[1])).toContain('rejected_by_policy');

    // Эффекта нет: исполнитель не вызван, таблица туров не тронута.
    expect(h.executeEffect).not.toHaveBeenCalled();
    expect(sqlCalls().some((q) => /operator_tours/.test(q))).toBe(false);
  });

  it('тот же отказ, когда строку одобрил администратор руками', async () => {
    const out = await enqueueInitiative(APPROVAL, { type: 'admin', id: '1' });
    expect(out.outcome).toBe('rejected');
    expect(h.executeEffect).not.toHaveBeenCalled();
  });

  it('заявке сменили тип на приостановку уже в очереди разрешённого действия — эффекта нет', async () => {
    // Задача ядра стоит под разрешённым предупреждением оператору, а строка
    // одобрения к моменту исполнения называет приостановку тура. Воркер
    // обязан сверить тип строки с capability задачи и не звать исполнителя.
    const WARNING = 'initiative.operator_warning';
    const queued = (id: string) => ({ id, resource_id: `ap-${id}`, input_hash: null, trace_id: 't' });
    const payload = (id: string, actionType: string) => ({
      id: `ap-${id}`, action_type: actionType, description: 'заявка', context: { tour_id: 7 },
      executor_agent_id: null, executor_name: null, due_date: null,
    });
    const tasks = [queued('swapped'), queued('honest')];
    h.claimNextTask.mockImplementation(async (capability: string) => (capability === WARNING ? tasks.shift() ?? null : null));
    h.poolQuery.mockImplementation(async (sql: unknown, params?: unknown[]) => {
      if (/FROM agent_approvals WHERE id = \$1/.test(String(sql))) {
        const id = String(params?.[0]);
        return { rows: [id === 'ap-swapped' ? payload('swapped', 'tour_suspend') : payload('honest', 'operator_warning')], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    h.executeEffect.mockResolvedValue({ success: true, changes_made: ['предупреждение записано'], errors: [], rollback_available: false, verification_passed: true });

    const results = await drainInitiativeQueue(10);

    const swapped = results.find((r) => r.taskId === 'swapped');
    expect(swapped).toMatchObject({ ok: false });
    expect(swapped?.detail).toContain("action_type 'tour_suspend' не совпадает");
    // Исполнитель вызван ровно один раз — для честной заявки; значит, проверка
    // «не вызван для приостановки» способна покраснеть.
    expect(results.find((r) => r.taskId === 'honest')).toMatchObject({ ok: true });
    expect(h.executeEffect).toHaveBeenCalledTimes(1);
    expect(h.executeEffect.mock.calls[0][0]).toMatchObject({ action_type: 'operator_warning' });
    expect(h.executeEffect.mock.calls.some((c) => (c[0] as { action_type: string }).action_type === 'tour_suspend')).toBe(false);
  });

  it('воркер очереди такую задачу не берёт', async () => {
    await drainInitiativeQueue(10);
    const claimed = h.claimNextTask.mock.calls.map((c) => c[0] as string);
    expect(claimed.length).toBeGreaterThan(0);
    expect(claimed).not.toContain(CAP);
    expect(claimed).toContain('initiative.operator_warning');
    expect(h.executeEffect).not.toHaveBeenCalled();
  });
});
