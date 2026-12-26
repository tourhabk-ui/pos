/**
 * Рабочее место Сыщика: вход API и словарь (docs/agents/SEO_GEO_WORKSPACE.md §4).
 * Чистый модуль: его читают и роуты, и экран.
 */
import { z } from 'zod';
import { kamchatkaToday } from '@/lib/planner/calendar-days';

export const TASK_REASONS = ['low_ctr', 'not_crawled', 'ai_miss', 'other'] as const;
export type TaskReason = (typeof TASK_REASONS)[number];
export const REASON_LABEL: Record<TaskReason, string> = {
  low_ctr: 'Показывают, но не нажимают (позиции 4–15)',
  not_crawled: 'ИИ-роботы не открывали страницу 30 дней',
  ai_miss: 'ИИ ответил без vedarai.ru',
  other: 'Заведена вручную',
};

export const TASK_OWNERS = ['syschik', 'flo', 'glo', 'eskiz'] as const;
export type TaskOwner = (typeof TASK_OWNERS)[number];
export const OWNER_LABEL: Record<TaskOwner, string> = { syschik: 'Сыщик', flo: 'Фло', glo: 'Гло', eskiz: 'Эскиз' };

export const TASK_STATUSES = ['open', 'done', 'unchecked'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

const ENGINE_LABEL: Record<string, string> = {
  google: 'Google', yandex: 'Яндекс', bing: 'Bing', alisa: 'Алиса', gigachat: 'GigaChat', arena: 'Arena',
  chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity', grok: 'Grok',
};
export const engineLabel = (engine: string): string => ENGINE_LABEL[engine] ?? engine;

export const SITE_ORIGIN = 'https://vedarai.ru';
export const URL_MAX = 1000;
export const QUERY_MAX = 400;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — в виде ГГГГ-ММ-ДД')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Такой даты нет');
const count = z.number().int().min(0).max(2_000_000_000);
const position = z.number().min(0).max(1000);

const Protocol = {
  measured_on: day.refine((s) => s <= kamchatkaToday(), 'День замера ещё не наступил'),
  engine: z.string().regex(/^[a-z0-9-]{2,40}$/, 'Движок — латиницей: google, yandex, bing, alisa, gigachat, arena'),
  capture_path: z.string().trim().min(3).max(200),
  lang: z.enum(['ru', 'en', 'zh']).nullable().default(null),
  question_set_sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Хэш набора — sha256, 64 знака').nullable().default(null),
  model: z.string().trim().min(1).max(200).nullable().default(null),
  location_note: z.string().trim().min(1).max(200).nullable().default(null),
  source_routine: z.string().trim().min(1).max(100),
};

const SearchRow = z.strictObject({
  impressions: count.nullable(), clicks: count.nullable(), position: position.nullable(),
});

const AnswerRow = z.strictObject({
  question_id: z.string().trim().min(1).max(100),
  question: z.string().trim().min(1).max(1000),
  /** Номер прогона, с единицы. */
  run: z.number().int().min(1).max(100),
  outcome: z.enum(['answered', 'could_not_ask']).default('answered'),
  text: z.string().max(40_000).default(''),
  sources: z.array(z.string().max(2000)).max(100).default([]),
  /** Страница vedarai.ru, которая должна отвечать на вопрос. */
  target_url: z.string().max(URL_MAX).optional(),
});
export type AnswerInput = z.infer<typeof AnswerRow>;

const SearchMeasured = z.strictObject({
  kind: z.literal('search'), status: z.literal('measured'), ...Protocol,
  window_days: z.number().int().min(1).max(500),
  /** Итоги кабинета. Нет их — null, а не сумма неполной выборки. */
  impressions: count.nullable().default(null),
  clicks: count.nullable().default(null),
  avg_position: position.nullable().default(null),
  pages: z.array(SearchRow.extend({ url: z.string().min(1).max(2000) })).max(5000).default([]),
  queries: z.array(SearchRow.extend({ query: z.string().trim().min(1).max(1000) })).max(5000).default([]),
}).refine((m) => m.impressions !== null || m.pages.length > 0 || m.queries.length > 0,
  'Замер без единого числа — это status: "not_measured" с причиной');

const AiMeasured = z.strictObject({
  kind: z.literal('ai'), status: z.literal('measured'), ...Protocol,
  repeats: z.number().int().min(1).max(100),
  answers: z.array(AnswerRow).min(1).max(2000),
}).superRefine((m, ctx) => {
  const seen = new Set<string>();
  for (const a of m.answers) {
    const key = `${a.question_id}\n${a.run}`;
    if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `Ответ повторён: вопрос ${a.question_id}, прогон ${a.run}` });
    if (a.run > m.repeats) ctx.addIssue({ code: 'custom', message: `Прогон ${a.run} больше объявленного числа прогонов ${m.repeats}` });
    if (a.outcome === 'answered' && !a.text.trim()) ctx.addIssue({ code: 'custom', message: `Пустой ответ: вопрос ${a.question_id}, прогон ${a.run} — это could_not_ask` });
    if (a.target_url && !ourPage(a.target_url)) ctx.addIssue({ code: 'custom', message: `target_url вопроса ${a.question_id} — не страница vedarai.ru` });
    seen.add(key);
  }
});

const NotMeasured = z.strictObject({
  kind: z.enum(['search', 'ai']), status: z.literal('not_measured'), ...Protocol,
  status_reason: z.string().trim().min(3).max(500),
});

export const MeasurementInput = z.union([SearchMeasured, AiMeasured, NotMeasured]);
export type MeasurementInput = z.infer<typeof MeasurementInput>;
export type SearchMeasurement = z.infer<typeof SearchMeasured>;
export type AiMeasurement = z.infer<typeof AiMeasured>;

/** Схема по роду и статусу: у объединения Zod отвечает «неверный ввод» без причины. */
export function parseMeasurement(raw: unknown): { ok: true; data: MeasurementInput } | { ok: false; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { kind?: unknown; status?: unknown };
  const schema = o.status === 'not_measured' ? NotMeasured : o.kind === 'ai' ? AiMeasured : SearchMeasured;
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, data: r.data };
  const issue = r.error.issues[0];
  return { ok: false, error: `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` };
}

const note = z.string().trim().min(1).max(1000);

export const TaskCreate = z.strictObject({
  target_url: z.string().max(URL_MAX).optional(),
  target_query: z.string().trim().min(1).max(QUERY_MAX).optional(),
  owner: z.enum(TASK_OWNERS).default('syschik'),
  check_after: day.optional(),
  notes: note,
}).refine((t) => t.target_url || t.target_query, 'Нужна страница или запрос');
export type TaskCreate = z.infer<typeof TaskCreate>;

export const TaskPatch = z.strictObject({
  status: z.enum(TASK_STATUSES).optional(),
  closed_by_measurement_id: z.number().int().positive().optional(),
  owner: z.enum(TASK_OWNERS).optional(),
  check_after: day.nullable().optional(),
  notes: note.nullable().optional(),
}).refine((t) => Object.keys(t).length > 0, 'Менять нечего')
  .refine((t) => t.closed_by_measurement_id === undefined || t.status === 'done', 'Закрывающий замер указывают вместе со status: "done"');
export type TaskPatch = z.infer<typeof TaskPatch>;

/**
 * Адрес страницы Ведара в одном виде: без параметров, якоря и косой в конце.
 * null — не наш сайт или не адрес.
 */
export function ourPage(raw: string): string | null {
  try {
    const u = new URL(raw.trim(), SITE_ORIGIN);
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, '') !== 'vedarai.ru') return null;
    const path = u.pathname.replace(/\/+$/, '');
    const url = `${SITE_ORIGIN}${path || '/'}`;
    return url.length <= URL_MAX ? url : null;
  } catch {
    return null;
  }
}
