/**
 * Рассуждение выключено там, где ждёт человек (22.12). У qwen3.5/3.6/3.7-plus
 * и у qwen3.7/3.8-max рассуждение включено по умолчанию (страница Alibaba
 * «Deep thinking», 22.12), и ответ шёл бы с цепочкой мыслей, которую
 * оплачиваем как выход и ждём секундами. Параметр шлётся только гибридным
 * моделям: модели, которая думает всегда или не думает вовсе,
 * `enable_thinking: false` может вернуть invalid_parameter_error (так у
 * glm-5.4 по той же странице).
 *
 * У plus — само имя, алиас `-latest` (его берёт подмена при исчерпанной
 * квоте) и снимки с датой. У max — только имя и `-latest`: среди снимков max
 * есть модели, которые думают всегда (qwen3.7-max-2026-05-17 и -preview).
 */
const QWEN_HYBRID_THINKING = /^qwen3\.\d+-(?:plus(?:-latest|-\d{4}-\d{2}-\d{2})?|max(?:-latest)?)$/i;

export function qwenThinkingOff(model: string): { enable_thinking?: false } {
  return QWEN_HYBRID_THINKING.test(model) ? { enable_thinking: false } : {};
}
