// @vitest-environment node
/**
 * Шаг 3 серии «ядро» (30.11): помощник, которым крон спрашивает, закрыт ли
 * суточный стоп LLM (lib/agents/budget-stop-skip.ts).
 *
 * Вопрос обязан задаваться в контексте метки агента: без неё ворота считают
 * вызов туристским и всегда отвечают «открыто», а ядро не узнаёт, какой агент
 * упёрся в стоп. Решения о стопе помощник не принимает — его принимают ворота
 * lib/ai/daily-spend-gate.ts; здесь проверено, что их ранние выходы доходят
 * до крона как есть.
 *
 * Ни сети, ни базы: сумма подменена, ядро подменено.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kernel = vi.hoisted(() => ({
  recordBudgetStop: vi.fn(async () => ({ first: false, throttled: true, taskId: 'task-суток', spentUsd: 5.4, dayKey: '2026-11-30' })),
  ensureBudgetAlert: vi.fn(async () => ({ status: 'skipped' })),
  recordAgentBudgetDenial: vi.fn(async () => 'written'),
}));
vi.mock('@/lib/agents/kernel/llm-budget', () => kernel);
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));
// Ворота настоящие, но под шпионом: в части кейсов ответ подменяется, чтобы
// прочитать контекст, в котором их спросили.
vi.mock('@/lib/ai/daily-spend-gate', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/daily-spend-gate')>();
  return { ...real, isBackgroundLlmBudgetStopped: vi.fn(real.isBackgroundLlmBudgetStopped) };
});

import { configureDailySpendGateForTests, isBackgroundLlmBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { currentAgentId, withSpendAgent } from '@/lib/ai/usage-context';
import { BUDGET_STOP_SKIP_REASON, isCronBudgetStopped } from '@/lib/agents/budget-stop-skip';
import { findFruitlessCrons, type CronOutcomeRow } from '@/lib/agents/cron-fruitless';
import type { CronEntry } from '@/lib/agents/cron-registry';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';
import { llmAgentEntry } from '@/lib/ai/llm-agent-registry';

const gate = vi.mocked(isBackgroundLlmBudgetStopped);
const spend = (usd: number) => configureDailySpendGateForTests({ readSpendToday: async () => usd, budgetUsd: () => 5 });

beforeEach(() => {
  // На CI GITHUB_ACTIONS задана: без снятия ворота в фоне там открыты всегда.
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('LLM_BUDGET_KERNEL', '');
  spend(5.4);
  gate.mockClear();
  for (const f of Object.values(kernel)) f.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  configureDailySpendGateForTests(null);
  vi.restoreAllMocks();
});

describe('isCronBudgetStopped: вопрос от имени агента', () => {
  it.each(['user-photo-moderate', 'leads', 'editor'] as const)('ворота спрошены в контексте метки %s', async (id) => {
    const seen: Array<string | null> = [];
    gate.mockImplementationOnce(async () => { seen.push(currentAgentId()); return true; });
    expect(await isCronBudgetStopped(id)).toBe(true);
    expect(seen).toEqual([id]);
    // Метка не вытекает наружу: после ответа контекста нет.
    expect(currentAgentId()).toBeNull();
  });

  it('стоп открыт — false, закрыт — true (ответ ворот отдаётся как есть)', async () => {
    gate.mockImplementationOnce(async () => false);
    expect(await isCronBudgetStopped('leads')).toBe(false);
    gate.mockImplementationOnce(async () => true);
    expect(await isCronBudgetStopped('leads')).toBe(true);
    expect(gate).toHaveBeenCalledTimes(2);
  });

  it('внутри метки самого крона вопрос идёт под той же меткой', async () => {
    const seen: Array<string | null> = [];
    gate.mockImplementationOnce(async () => { seen.push(currentAgentId()); return true; });
    await withSpendAgent('user-photo-moderate', () => isCronBudgetStopped('user-photo-moderate'));
    expect(seen).toEqual(['user-photo-moderate']);
  });
});

describe('isCronBudgetStopped на настоящих воротах', () => {
  it('сумма дошла до порога — true, и ядру назван агент', async () => {
    expect(await isCronBudgetStopped('leads')).toBe(true);
    // Запись идёт после ответа (её не ждут): одна на агента, с его меткой.
    await vi.waitFor(() => expect(kernel.recordAgentBudgetDenial).toHaveBeenCalledTimes(1));
    expect(kernel.recordAgentBudgetDenial).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'leads', taskId: 'task-суток' }));
  });

  it('сумма ниже порога — false, ядро не тронуто', async () => {
    spend(1);
    expect(await isCronBudgetStopped('editor')).toBe(false);
    expect(kernel.recordBudgetStop).not.toHaveBeenCalled();
    expect(kernel.recordAgentBudgetDenial).not.toHaveBeenCalled();
  });

  it('LLM_BUDGET_KERNEL=off — false при закрытом стопе: крон идёт прежним путём', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
    expect(await isCronBudgetStopped('user-photo-moderate')).toBe(false);
    expect(kernel.recordBudgetStop).not.toHaveBeenCalled();
  });

  it('раннер GitHub — false при закрытом стопе', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    expect(await isCronBudgetStopped('editor')).toBe(false);
  });
});

describe('код пропуска и метки', () => {
  it('код тот же, что у эвала Кузьмича, и переведён в словаре причин', () => {
    expect(BUDGET_STOP_SKIP_REASON).toBe('daily_budget_stopped');
    expect(SKIP_REASON_LABELS[BUDGET_STOP_SKIP_REASON]).toBeTruthy();
  });

  it('прогон с этим кодом сторож бесплодных прогонов в серию не считает', () => {
    const entry: CronEntry = {
      key: 'leads', label: 'leads', description: '', workflow: 'x.yml', cron: '*/30 * * * *',
      schedule: 'каждые 30 мин', everyMin: 30, tier: 'ops', agentId: 'leads', triggerable: false,
    };
    const now = Date.parse('2026-11-30T09:00:00Z');
    const rows: CronOutcomeRow[] = Array.from({ length: 6 }, (_, i) => ({
      agent_id: 'leads', status: 'partial', ended_at: new Date(now - i * 1_800_000).toISOString(), skip_reason: BUDGET_STOP_SKIP_REASON,
    }));
    expect(findFruitlessCrons([entry], rows, now)).toEqual([]);
  });

  it('три крона помощника — агенты под стопом, а не освобождённые', () => {
    for (const id of ['user-photo-moderate', 'leads', 'editor']) expect(llmAgentEntry(id)?.budget, id).toBe('gated');
  });
});
