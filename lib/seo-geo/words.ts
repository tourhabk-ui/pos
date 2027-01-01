/** Словарь рабочего места Сыщика: причины, исполнители, движки. Без zod — файл читает и браузер. */

export const TASK_REASONS = ['low_ctr', 'not_crawled', 'ai_miss', 'other'] as const;
export type TaskReason = (typeof TASK_REASONS)[number];
export const REASON_LABEL: Record<TaskReason, string> = {
  low_ctr: 'Показывают, но не нажимают (позиции 4–15)',
  not_crawled: 'ИИ-роботы не открывали страницу 30 дней',
  ai_miss: 'ИИ ответил без vedarai.ru',
  other: 'Заведена вручную',
};

export const TASK_OWNERS = ['syschik', 'flo', 'glo', 'eskiz', 'claude', 'duet'] as const;
export type TaskOwner = (typeof TASK_OWNERS)[number];
export const OWNER_LABEL: Record<TaskOwner, string> = {
  syschik: 'Сыщик', flo: 'Фло', glo: 'Гло', eskiz: 'Эскиз', claude: 'Клод', duet: 'Duet',
};
/** Исполнители, чья задача уходит issue в tourhabk-ui/pos. */
export const GITHUB_OWNERS = ['claude', 'duet'] as const satisfies readonly TaskOwner[];
export const isGithubOwner = (owner: string): owner is (typeof GITHUB_OWNERS)[number] =>
  (GITHUB_OWNERS as readonly string[]).includes(owner);

export const TASK_STATUSES = ['open', 'done', 'unchecked', 'queued_for_claude'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const ENGINE_LABEL: Record<string, string> = {
  google: 'Google', yandex: 'Яндекс', bing: 'Bing', alisa: 'Алиса', gigachat: 'GigaChat', arena: 'Arena',
  chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity', grok: 'Grok',
};
export const engineLabel = (engine: string): string => ENGINE_LABEL[engine] ?? engine;

export const SITE_ORIGIN = 'https://vedarai.ru';
