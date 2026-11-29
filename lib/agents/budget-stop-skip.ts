/**
 * lib/agents/budget-stop-skip.ts
 *
 * Крон при закрытом суточном стопе LLM пропускает прогон, а не падает
 * (шаг 3 серии «ядро», 30.11; решение владельца в #3924: «при стопе кроны
 * user-photo-moderate, leads и editor пропускают прогон … без падения и
 * тревоги»).
 *
 * До этого дня три крона узнавали о стопе по отказу модели посреди работы:
 * модерация фото слала админу «не смог — Кузьмич на сегодня отдыхает» по
 * каждому снимку до семи раз за день, разбор лидов каждые полчаса писал тот же
 * текст в журнал лида, который видит оператор, а редактор называл причиной
 * «все провайдеры отказали» и поднимал тревогу дымовой проверки.
 *
 * Решение о стопе здесь не принимается: его принимают ворота
 * lib/ai/daily-spend-gate.ts. Помощник только задаёт вопрос от имени агента.
 */
import { isBackgroundLlmBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { withSpendAgent } from '@/lib/ai/usage-context';

/**
 * Код пропуска в журнале прогонов (`metadata.skip_reason`). Тот же, что пишет
 * эвал Кузьмича; слова для человека — в lib/agents/scout-skip-reasons.ts.
 * Сторож бесплодных прогонов (lib/agents/cron-fruitless.ts) такие прогоны в
 * серию не считает.
 */
export const BUDGET_STOP_SKIP_REASON = 'daily_budget_stopped' as const;

/**
 * Кроны, которые пропускают прогон при стопе: метка агента из реестра
 * lib/ai/llm-agent-registry.ts. Перечень закрытый: метка здесь не литерал, и
 * сторож меток (tests/unit/background-llm-budget.test.ts) держит именно эти id.
 */
export type BudgetSkippingAgent = 'editor' | 'leads' | 'user-photo-moderate';

/**
 * Закрыт ли суточный стоп LLM для этого крона.
 *
 * Вопрос задаётся в контексте метки агента, поэтому все ранние выходы ворот
 * действуют как есть: `LLM_BUDGET_KERNEL=off`, раннер GitHub, освобождённые
 * агенты — ответ `false`, и крон идёт прежним путём. При закрытом стопе ядро
 * само записывает, какой агент упёрся (`policy_denied` у задачи суток, PR 2b):
 * запись идёт после ответа и не чаще одной на агента за сутки, здесь её не
 * ждут и своих событий не пишут.
 */
export async function isCronBudgetStopped(agentId: BudgetSkippingAgent): Promise<boolean> {
  return withSpendAgent(agentId, () => isBackgroundLlmBudgetStopped());
}
