/**
 * Реестр меток фонового контекста LLM (шаг 2 серии «ядро», PR 2a, 29.11).
 *
 * Метка агента — первый аргумент withSpendAgent или runWithUsageTracking
 * (lib/ai/usage-context.ts). Вызов под меткой
 * для суточного стопа — «фон»: на семи входах PR 1c его останавливает
 * `assertBackgroundLlmBudget` (lib/ai/daily-spend-gate.ts), если агент не
 * освобождён. Вызов без метки — «турист» и проходит.
 *
 * Здесь каждый id, который бывает в коде, с решением и группой. До этого PR
 * перечень жил только в тесте, и ни ядру, ни будущей сводке (шаг 3) не было
 * откуда узнать, какие агенты бывают и к какой группе относятся.
 *
 * Модуль без импортов: его берут и lib/ai, и ядро, и тесты, не наращивая граф.
 * Новый id — запись сюда с решением; без неё краснеют сторожа
 * tests/unit/background-llm-budget.test.ts и tests/unit/llm-agent-labels.test.ts.
 */

/** `exempt` — стоп фона не останавливает; `gated` — останавливает. */
export type LlmAgentBudget = 'gated' | 'exempt';

export type LlmAgentGroup =
  /** Пишут туристу или работают на безопасность. */
  | 'tourist_safety'
  /** Посты в публичный канал. */
  | 'channel_posts'
  /** Заявки, модерация снимков, дайджест владельцу. */
  | 'leads_moderation_digest'
  /** Контент и рост. */
  | 'content_growth'
  /** Пробы и диагностика. */
  | 'probes'
  /** Рабочий ядра. */
  | 'kernel'
  /** Проверка Кузьмича: эвал и красная команда. */
  | 'kuzmich_check'
  /** Скрипты раннера GitHub: GITHUB_ACTIONS и так обходит стоп. */
  | 'runner';

export interface LlmAgentEntry {
  budget: LlmAgentBudget;
  group: LlmAgentGroup;
  /** Почему освобождён. Обязателен для `exempt` — держит тест. */
  reason?: string;
}

const gated = (group: LlmAgentGroup): LlmAgentEntry => ({ budget: 'gated', group });

/**
 * Освобождённые — решение руководителя 28.11: пишут туристу или работают на
 * безопасность. Существующий стоп на трёх входах (callToolsWaterfall,
 * callAIWithModel, callAIWaterfallDetailed) этим списком не ослабляется.
 */
export const LLM_AGENTS: Readonly<Record<string, LlmAgentEntry>> = Object.freeze({
  'kuzmich-grader': { budget: 'exempt', group: 'tourist_safety', reason: 'оценщик ответов Кузьмича, зовётся из туристских ручек' },
  'tour-reminder': { budget: 'exempt', group: 'tourist_safety', reason: 'напоминание туристу о туре с предупреждениями МЧС' },
  'road-basis': { budget: 'exempt', group: 'tourist_safety', reason: 'зрение читает приказ о закрытии дороги' },
  'danger-analysis': { budget: 'exempt', group: 'tourist_safety', reason: 'оценка опасностей зон' },
  'rescue': { budget: 'exempt', group: 'tourist_safety', reason: 'спасательный контур' },

  'kuzmich-route': gated('channel_posts'),
  'kuzmich-tip': gated('channel_posts'),
  'kuzmich-tour': gated('channel_posts'),
  'kuzmich-friend': gated('channel_posts'),
  'channel-post': gated('channel_posts'),
  'channel-post-tour': gated('channel_posts'),

  'leads': gated('leads_moderation_digest'),
  'user-photo-moderate': gated('leads_moderation_digest'),
  'photo-audit': gated('leads_moderation_digest'),
  'digest': gated('leads_moderation_digest'),

  'editor': gated('content_growth'),
  'editor-runner': gated('content_growth'),
  'editor-eval': gated('content_growth'),
  'scout': gated('content_growth'),
  'scout-digest': gated('content_growth'),
  'scout-study': gated('content_growth'),
  'scout-diagnose': gated('content_growth'),
  'scout-relay-check': gated('content_growth'),
  'evo': gated('content_growth'),
  'kb-gap': gated('content_growth'),
  'intelligence': gated('content_growth'),
  'intel-feeds-census': gated('content_growth'),
  'place-description-drafts': gated('content_growth'),
  'legislation-sync': gated('content_growth'),
  'zh-translate': gated('content_growth'),
  'translation-probe': gated('content_growth'),
  'enrich-routes': gated('content_growth'),
  'enrich-passports': gated('content_growth'),
  'import-route-passports': gated('content_growth'),
  'route-endpoints': gated('content_growth'),
  'route-desc-census': gated('content_growth'),
  'routes-cache': gated('content_growth'),
  'backfill-place-images': gated('content_growth'),
  'kuzmich-places': gated('content_growth'),
  'memory-reflect': gated('content_growth'),
  'memory-contradiction': gated('content_growth'),
  // Помощники редактора в админке: зовёт администратор кнопкой, туристу не отвечают.
  'pr-studio': gated('content_growth'),

  'health': gated('probes'),
  'ai-models': gated('probes'),
  'voice-probe': gated('probes'),
  'vision-probe': gated('probes'),
  'yandex-mcp-probe': gated('probes'),
  'retrieval-probe': gated('probes'),
  'model-knowledge-probe': gated('probes'),
  'deepseek-model-probe': gated('probes'),
  'channel-parity': gated('probes'),

  'kernel_worker': gated('kernel'),

  // Три id эвала вычисляются в кроне переменной agentId.
  'kuzmich-eval': gated('kuzmich_check'),
  'kuzmich-eval-live': gated('kuzmich_check'),
  'kuzmich-eval-commercial': gated('kuzmich_check'),
  'kuzmich-redteam': gated('kuzmich_check'),

  'evo-review': gated('runner'),
  'evo-judge': gated('runner'),
});

/** Запись реестра или null, если такого id нет. */
export function llmAgentEntry(id: string): LlmAgentEntry | null {
  return Object.prototype.hasOwnProperty.call(LLM_AGENTS, id) ? LLM_AGENTS[id] ?? null : null;
}

/** Агенты, которых стоп фона не останавливает. */
export const LLM_BUDGET_EXEMPT_IDS: ReadonlySet<string> = new Set(
  Object.entries(LLM_AGENTS).filter(([, e]) => e.budget === 'exempt').map(([id]) => id),
);
