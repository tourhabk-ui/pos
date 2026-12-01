/**
 * Шаг 2 серии «ядро», PR 2b (29.11): ядро записывает, какой фоновый агент
 * упёрся в закрытый суточный стоп LLM — событие policy_denied со scope 'agent'
 * на задаче суток llm.budget_stop, не больше одного на агента.
 *
 * Без БД и сети: подменены пул и appendEvent ядра. Часы двигает только
 * vi.setSystemTime.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  appendEvent: vi.fn(),
  createTask: vi.fn(),
  claimTaskById: vi.fn(),
  transition: vi.fn(),
  readSpendKey: vi.fn(),
}));

vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/agents/kernel/kernel', () => ({
  createTask: h.createTask,
  claimTaskById: h.claimTaskById,
  appendEvent: h.appendEvent,
  transition: h.transition,
}));
vi.mock('@/lib/ai/anon-chat-guard', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/anon-chat-guard')>()),
  readLlmSpendWithDayKey: h.readSpendKey,
}));

import {
  recordBudgetStop,
  recordAgentBudgetDenial,
  resetBudgetStopThrottleForTests,
  LLM_BUDGET_DENY_REASON,
  BUDGET_STOP_THROTTLE_MS,
} from '@/lib/agents/kernel/llm-budget';

const T0 = new Date('2026-11-29T05:00:00Z').getTime();
const TASK = 'task-day-1';
const call = (agentId: string, taskId = TASK) => recordAgentBudgetDenial({ taskId, agentId, spentUsd: 6.2, limitUsd: 5 });
let errSpy: ReturnType<typeof vi.spyOn>;
let savedKernel: string | undefined;

beforeEach(() => {
  savedKernel = process.env.LLM_BUDGET_KERNEL;
  delete process.env.LLM_BUDGET_KERNEL;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  resetBudgetStopThrottleForTests();
  for (const f of Object.values(h)) f.mockReset();
  h.poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  h.appendEvent.mockResolvedValue({ ok: true });
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  errSpy.mockRestore();
  if (savedKernel === undefined) delete process.env.LLM_BUDGET_KERNEL; else process.env.LLM_BUDGET_KERNEL = savedKernel;
});

describe('recordAgentBudgetDenial', () => {
  it('первый вызов — одно событие с ровно этими ключами и группой из реестра', async () => {
    expect(await call('editor')).toBe('written');
    expect(h.appendEvent).toHaveBeenCalledTimes(1);
    const [taskId, actor, type, details] = h.appendEvent.mock.calls[0]!;
    expect([taskId, actor, type]).toEqual([TASK, 'kernel', 'policy_denied']);
    expect(details).toEqual({
      reason: LLM_BUDGET_DENY_REASON(6.2, 5),
      phase: 'admission',
      scope: 'agent',
      agent_id: 'editor',
      agent_group: 'content_growth',
      spent_usd: 6.2,
      limit_usd: 5,
    });
    // Журнал спрошен по задаче и агенту до записи.
    expect(h.poolQuery).toHaveBeenCalledTimes(1);
    expect(h.poolQuery.mock.calls[0]![1]).toEqual([TASK, 'editor']);
    expect(String(h.poolQuery.mock.calls[0]![0])).toMatch(/details->>'agent_id' = \$2/);
  });

  it('повтор того же агента на ту же задачу — без БД, seen', async () => {
    await call('editor');
    h.poolQuery.mockClear();
    h.appendEvent.mockClear();
    expect(await call('editor')).toBe('seen');
    expect(h.poolQuery).not.toHaveBeenCalled();
    expect(h.appendEvent).not.toHaveBeenCalled();
  });

  it('другой агент — вторая запись; другая задача суток — тоже', async () => {
    await call('editor');
    expect(await call('leads')).toBe('written');
    expect(await call('editor', 'task-day-2')).toBe('written');
    expect(h.appendEvent).toHaveBeenCalledTimes(3);
    expect(h.appendEvent.mock.calls[1]![3]).toMatchObject({ agent_id: 'leads', agent_group: 'leads_moderation_digest' });
  });

  it('журнал уже знает агента (другой процесс) — без записи, exists, дальше seen', async () => {
    h.poolQuery.mockResolvedValueOnce({ rows: [{ found: 1 }], rowCount: 1 });
    expect(await call('editor')).toBe('exists');
    expect(h.appendEvent).not.toHaveBeenCalled();
    expect(await call('editor')).toBe('seen');
  });

  it('appendEvent вернул ok:false — failed с причиной в логе; повтор раньше 10 минут — seen, позже — новая попытка', async () => {
    h.appendEvent.mockResolvedValueOnce({ ok: false, reason: 'задача не найдена' });
    expect(await call('editor')).toBe('failed');
    expect(errSpy).toHaveBeenCalledWith('[kernel/llm-budget] отказ агенту не записан:', 'задача не найдена');
    vi.setSystemTime(T0 + BUDGET_STOP_THROTTLE_MS - 1);
    expect(await call('editor')).toBe('seen');
    expect(h.appendEvent).toHaveBeenCalledTimes(1);
    vi.setSystemTime(T0 + BUDGET_STOP_THROTTLE_MS + 1);
    expect(await call('editor')).toBe('written');
    expect(h.appendEvent).toHaveBeenCalledTimes(2);
  });

  it('исключение БД — failed, не бросает', async () => {
    h.poolQuery.mockRejectedValueOnce(Object.assign(new Error('нет связи'), { code: '57P01' }));
    await expect(call('editor')).resolves.toBe('failed');
    expect(errSpy).toHaveBeenCalledWith('[kernel/llm-budget] отказ агенту не записан:', 'нет связи');
  });

  it('неизвестный id — agent_group unknown', async () => {
    await call('новый-агент');
    expect(h.appendEvent.mock.calls[0]![3]).toMatchObject({ agent_id: 'новый-агент', agent_group: 'unknown' });
  });

  it('LLM_BUDGET_KERNEL=off — disabled, ни одного запроса', async () => {
    process.env.LLM_BUDGET_KERNEL = 'off';
    expect(await call('editor')).toBe('disabled');
    expect(h.poolQuery).not.toHaveBeenCalled();
    expect(h.appendEvent).not.toHaveBeenCalled();
  });

  it('два одновременных вызова одного агента — одна запись', async () => {
    let release!: () => void;
    h.poolQuery.mockImplementationOnce(() => new Promise((r) => { release = () => r({ rows: [], rowCount: 0 }); }));
    const a = call('editor');
    const b = call('editor');
    expect(await b).toBe('seen');
    release();
    expect(await a).toBe('written');
    expect(h.appendEvent).toHaveBeenCalledTimes(1);
  });

  it('карта памяти не растёт без предела: после 1000 записей очищается целиком', async () => {
    for (let i = 0; i < 1001; i++) await call(`a-${i}`);
    h.poolQuery.mockClear();
    // a-0 был записан, но карта очищена при 1002-м ключе — снова спрашиваем журнал.
    await call('a-1001');
    expect(await call('a-0')).toBe('written');
    expect(h.poolQuery).toHaveBeenCalled();
  });

  it('запись суток из троттлинга отдаёт taskId и сумму — запись агента в окне 10 минут возможна', async () => {
    h.readSpendKey.mockResolvedValue({ spentUsd: 6.2, dayKey: '2026-11-29' });
    h.createTask.mockResolvedValue({ created: true, task: { id: TASK } });
    h.claimTaskById.mockResolvedValue({ id: TASK });
    h.transition.mockResolvedValue({ ok: true });
    const first = await recordBudgetStop({ limitUsd: 5, trigger: 'gate' });
    vi.setSystemTime(T0 + 60_000);
    const second = await recordBudgetStop({ limitUsd: 5, trigger: 'gate' });
    expect(first).toMatchObject({ first: true, taskId: TASK, spentUsd: 6.2 });
    expect(second).toMatchObject({ throttled: true, taskId: TASK, spentUsd: 6.2 });
    expect(h.createTask).toHaveBeenCalledTimes(1);
  });

  it('resetBudgetStopThrottleForTests чистит и эту карту', async () => {
    await call('editor');
    resetBudgetStopThrottleForTests();
    h.poolQuery.mockClear();
    await call('editor');
    expect(h.poolQuery).toHaveBeenCalledTimes(1);
  });
});
