/**
 * Рассуждение выключено там, где ждёт человек (22.12). У qwen3.5/3.6/3.7-plus
 * и у qwen3.7/3.8-max рассуждение включено по умолчанию (страница Alibaba
 * «Deep thinking», 22.12), и ответ шёл бы с цепочкой мыслей, которую
 * оплачиваем как выход и ждём секундами. Параметр шлётся только гибридным
 * моделям: модели, которая думает всегда или не думает вовсе,
 * `enable_thinking: false` может вернуть invalid_parameter_error (так у
 * glm-5.4 по той же странице).
 *
 * Гибрид — имя модели, алиас `-latest` (его берёт подмена при исчерпанной
 * квоте) и снимки с датой (`-2026-05-26`, `-0902`), у plus и у max. Модели
 * «только рассуждение» по той же странице — qwen3.7-max-preview,
 * qwen3.7-max-2026-05-17 и qwen3.8-2.4t-a95b: им параметр не шлём. Первая
 * под шаблон не подходит, вторая исключена явно, третья — не plus и не max.
 * Снимок, которого нет на странице (qwen3.8-max-0902), считается гибридом,
 * как его модель.
 */
const QWEN_HYBRID_THINKING = /^qwen3\.\d+-(?:plus|max)(?:-latest|-\d{4}-\d{2}-\d{2}|-\d{4})?$/i;
const QWEN_THINKING_ONLY = new Set(['qwen3.7-max-2026-05-17']);

export function qwenThinkingOff(model: string): { enable_thinking?: false } {
  const id = model.toLowerCase();
  return QWEN_HYBRID_THINKING.test(id) && !QWEN_THINKING_ONLY.has(id) ? { enable_thinking: false } : {};
}
