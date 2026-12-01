/**
 * Agent-to-Model mapping — each agent gets a unique AI model.
 * All models are called via OpenRouter (single API key, single billing).
 *
 * To change an agent's model, edit the map below. No other files need changing.
 *
 * null — у агента нет закреплённой модели: вызов сразу идёт в водопад
 * (`callAIWaterfall`), где модель каждой ноги выбирается по каталогу
 * провайдера (`resolveBestModel` → `pickBestModel`, CLAUDE.md §8 «без
 * привязки к id»). 29.11.2026 (аудит пользы агентов): так переведены
 * служебные агенты, у которых стояли снятый `google/gemini-2.0-flash-001`
 * (Google отключил его 01.06.2026) и снапшоты 2024–2025 годов. Закреплённый
 * id без проверки по каталогу стоил каждому вызову до 15 с таймаута на
 * OpenRouter перед тем же водопадом.
 *
 * Не тронуты: rescue (разбор опасностей для туристов — отдельное решение),
 * флагманы planning/evo/vibe_coder (живые, выбраны намеренно) и туристские
 * kuzmich/planner/operator/router (правило владельца: модель ответов туристу
 * Кузьмича до конца 30.11 не меняется).
 */

export type AgentId =
  | 'admin' | 'legal' | 'security' | 'hacker' | 'rescue'
  | 'eco' | 'content' | 'quality' | 'planning' | 'evo'
  | 'finance' | 'infra' | 'vibe_coder'
  | 'kuzmich' | 'planner' | 'operator' | 'router';

/**
 * Map of agent ID to OpenRouter model ID.
 * Every model here is callable via https://openrouter.ai/api/v1/chat/completions.
 */
export const AGENT_MODEL_MAP: Record<AgentId, string | null> = {
  // Board Directors — служебные: модель выбирает водопад по каталогу (29.11.2026)
  admin:      null,
  legal:      null,
  security:   null,
  hacker:     null,
  rescue:     'meta-llama/llama-3.3-70b-instruct',        // SAR: не тронут, см. шапку
  eco:        null,
  content:    null,
  quality:    null,
  planning:   'anthropic/claude-fable-5',                 // стратегия: flagship качество
  evo:        'anthropic/claude-opus-5',                  // архитектор: premium reasoning
  finance:    null,
  infra:      null,
  vibe_coder: 'anthropic/claude-fable-5',                 // кодер: flagship качество кода
  // Site-wide agents — Fable 5 (flagship)
  kuzmich:    'anthropic/claude-fable-5',   // Telegram persona
  planner:    'anthropic/claude-fable-5',   // trip planning
  operator:   'anthropic/claude-fable-5',   // operator chat
  router:     'anthropic/claude-fable-5',   // route recommendations
};

/** Default model for consensus (Round 3 facilitator) */
export const CONSENSUS_MODEL = 'anthropic/claude-fable-5';

/**
 * Get the preferred OpenRouter model for an agent.
 * Returns null if agent ID is unknown (fallback to waterfall).
 *
 * Здесь была CRON_MODEL_MAP — «дешёвые модели для cron-задач» на 13 записей.
 * Сверка 24.07: `getModelForAgent(..., true)` не вызывался НИ РАЗУ во всём репо,
 * то есть карта не влияла ни на один прогон, а её комментарий утверждал
 * обратное («Used by cron jobs, scheduled reports»). Мёртвая конфигурация,
 * описывающая несуществующее поведение, удалена.
 *
 * Если удешевление cron-прогонов понадобится — это отдельное осознанное
 * изменение: нужно И вернуть карту, И реально прокинуть признак cron в места
 * вызова (сейчас таких мест нет).
 */
export function getModelForAgent(agentId: string): string | null {
  return (AGENT_MODEL_MAP as Record<string, string | null>)[agentId] ?? null;
}
