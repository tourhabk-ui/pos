/**
 * Счёт замера и правила автозадач (SEO_GEO_WORKSPACE.md §4.2–4.3). Без базы.
 *
 * Долю ответов с vedarai.ru считает `lib/ai/visibility-panel` — то же правило,
 * что у панели видимости; недобор кликов — `lib/seo/search-weight.mjs`, то же,
 * что у `scripts/seo/gsc-weigh.mjs`. Своих правил счёта здесь нет.
 */
import { markAnswer, oursRule, shareByAssistant, type PanelAnswer } from '@/lib/ai/visibility-panel';
import { weighPages, type WeighRow } from '@/lib/seo/search-weight.mjs';
import { cutBeforeRedact, redactPII } from '@/lib/security/pii-redact';
import { stripPathToken } from '@/lib/analytics/token-path';
import { ourPage, QUERY_MAX, type AiMeasurement, type SearchMeasurement } from './schema';
import { SITE_ORIGIN, type TaskReason } from './words';

/** Больше задач за одно правило из одного замера не заводится: очередь — не свалка. */
export const TASKS_PER_RULE = 10;
export const LOW_CTR_POSITIONS = { min: 4, max: 15 } as const;
export const MIN_MISSED_CLICKS = 1;
const STORED_ANSWER_MAX = 8000;

export interface TaskDraft {
  reason: TaskReason;
  target_url: string | null;
  target_query: string | null;
  details: Record<string, unknown>;
}

const clean = (s: string, max: number) => redactPII(cutBeforeRedact(s, max).text);

/**
 * Ответ ИИ — не реплика туриста (#5000): номер статьи в адресе и цена с
 * разрядами («95 000–140 000 ₽») давали десять цифр подряд и ложились в базу
 * как «[телефон]». Здесь они остаются, всё прочее идёт через ту же маску.
 *
 * Общая маска (lib/security/pii-redact) намеренно не тронута: она стоит перед
 * зарубежной моделью, и там лишнее вырезанное лучше пропущенного номера.
 */
const DASH = '[-\u2010-\u2014\u2212]';
const SP = '[ \u00A0\u202F]';
const SUM = `\\d{1,3}(?:${SP}\\d{3}){1,2}`;
const KEPT = new RegExp(
  `https?://[^\\s<>"']+|(?:от${SP}+)?${SUM}(?:${SP}*(?:${DASH}|до)${SP}*${SUM})?${SP}*(?:₽|руб|тыс)`,
  'giu',
);
/** Ссылка, по которой пишут или звонят: номер в ней — контакт, а не номер страницы. */
const CONTACT_LINK = /^https?:\/\/(?:[^/]+\.)?(?:wa\.me|whatsapp\.com|t\.me|telegram\.me|viber\.com|max\.ru)(?:[/:?#]|$)/iu;
const keepsNumbers = (url: string) => /^https?:\/\/\S+$/i.test(url) && !CONTACT_LINK.test(url)
  && !/(?:phone|tel|whatsapp)=|tel:/i.test(url)
  // Почта внутри адреса — тоже контакт; «@имя» в пути (medium.com/@имя) и снимок photo@2x.jpg — нет.
  && !/[^\s/@]+(?:@|%40)(?![1-4]x\.(?:jpe?g|png|webp|gif|avif)(?![a-z.]))[^\s/@]+\.[a-z\u0430-\u044f]{2,}/iu.test(url);
/**
 * Сумма после цифры или «+» может быть концом номера: отделять её могут любые
 * знаки и пробелы (невидимые, минус, полная ширина). Поэтому цена остаётся,
 * только если перед ней ничего такого нет или стоит узнанное: номер пункта в
 * начале строки, оценка («4.8 —»), год («2026 —»). Остальное судит маска.
 * Буквы, знаки препинания, «|», «%», «₽» и конец строки номер обрывают.
 */
const BEFORE_SUM = /[^\p{L},;:!?|%₽\n]*$/u;
const KNOWN_BEFORE = /(?:^|\n)[ \t]*\d{1,2}[.)][ \t]+$|(?:^|[^\d+.,() \u2013\u2014-])[ ]*(?:\d\.\d|20\d\d)[ ][\u2013\u2014-][ ]$/u;
function phoneBefore(text: string): boolean {
  const tail = BEFORE_SUM.exec(text)?.[0] ?? '';
  return /[\d+\uFF0B]/.test(tail) && !KNOWN_BEFORE.test(text);
}

export function cleanAnswer(text: string, max: number): string {
  // «%40» в адресе — та же почта, а общая маска знает только «@».
  const s = cutBeforeRedact(text, max).text.replace(/%40(?![1-4]x\.(?:jpe?g|png|webp|gif|avif)(?![a-z.]))(?=[^\s/@]+\.[a-z]{2,})/giu, '@');
  let out = '';
  let from = 0;
  for (const m of s.matchAll(KEPT)) {
    const isUrl = /^https?:/i.test(m[0]);
    if (isUrl ? !keepsNumbers(m[0]) : phoneBefore(s.slice(from, m.index))) continue;
    out += redactPII(s.slice(from, m.index)) + m[0];
    from = m.index + m[0].length;
  }
  return out + redactPII(s.slice(from));
}

/** Адрес источника — как пришёл, кроме ссылок-контактов. Текст после адреса — уже не адрес: судит маска ответа. */
const cleanSource = (s: string, max: number) => (keepsNumbers(s.trim()) ? cutBeforeRedact(s, max).text : cleanAnswer(s, max));

/** Адрес страницы для хранения: наш — в одном виде и без ключа в пути, чужой — null. */
export function storedPage(raw: string): string | null {
  const url = ourPage(raw);
  if (!url) return null;
  return `${SITE_ORIGIN}${stripPathToken(url.slice(SITE_ORIGIN.length))}`;
}

// ── Поиск ───────────────────────────────────────────────────────────────

interface SearchItemRow { impressions: number | null; clicks: number | null; position: number | null }

/** Строки, ставшие после чистки одной, складываются; неизвестное слагаемое делает неизвестной и сумму, и позицию. */
function mergeRows<T extends SearchItemRow>(rows: T[], key: (r: T) => string): T[] {
  const by = new Map<string, T>();
  const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  const weighed = (r: SearchItemRow) => (r.impressions === 0 ? 0 : r.impressions === null || r.position === null ? null : r.position * r.impressions);
  for (const r of rows) {
    const was = by.get(key(r));
    if (!was) { by.set(key(r), r); continue; }
    const impressions = sum(was.impressions, r.impressions);
    const places = sum(weighed(was), weighed(r));
    const position = impressions && places !== null ? places / impressions : null;
    by.set(key(r), { ...was, impressions, clicks: sum(was.clicks, r.clicks), position });
  }
  return [...by.values()];
}

export function searchItems(m: SearchMeasurement) {
  return {
    pages: mergeRows(m.pages.map((p) => ({ ...p, url: storedPage(p.url) ?? '(не страница vedarai.ru)' })), (p) => p.url),
    queries: mergeRows(m.queries.map((q) => ({ ...q, query: clean(q.query, QUERY_MAX) })), (q) => q.query),
  };
}

type SearchItems = { pages: Array<SearchItemRow & { url: string }>; queries: Array<SearchItemRow & { query: string }> };

const row = (key: string, r: SearchItemRow): WeighRow => ({ key, impressions: r.impressions, clicks: r.clicks, position: r.position });
const pageRows = (i: SearchItems) => i.pages.filter((p) => p.url.startsWith(SITE_ORIGIN)).map((p) => row(p.url, p));
const queryRows = (i: SearchItems) => i.queries.map((q) => row(q.query, q));

function lowCtr(rows: WeighRow[]): Array<{ key: string; details: Record<string, unknown> }> {
  return weighPages(rows)
    .filter((w) => w.position !== null && w.position >= LOW_CTR_POSITIONS.min && w.position <= LOW_CTR_POSITIONS.max
      && w.missedClicks !== null && w.missedClicks >= MIN_MISSED_CLICKS)
    .map((w) => ({
      key: w.url,
      details: {
        missed_clicks: Math.round((w.missedClicks ?? 0) * 10) / 10,
        impressions: w.impressions, clicks: w.clicks, position: w.position,
      },
    }));
}

/** Страницы и запросы с недобором: страница и запрос взвешиваются каждый среди своих. */
export function lowCtrTasks(m: SearchMeasurement): TaskDraft[] {
  const items = searchItems(m);
  return [
    ...lowCtr(pageRows(items)).map(({ key, details }) => ({ reason: 'low_ctr' as const, target_url: key, target_query: null, details })),
    ...lowCtr(queryRows(items)).map(({ key, details }) => ({ reason: 'low_ctr' as const, target_url: null, target_query: key, details })),
  ].sort((a, b) => Number(b.details.missed_clicks) - Number(a.details.missed_clicks));
}

// ── Ответы ИИ ───────────────────────────────────────────────────────────

export interface AiSummary {
  answers_total: number;
  cited_domain: number;
  cited_link: number;
  brand_name_only: number;
  questions_total: number;
  questions_any: number;
  questions_all: number;
  wilson_low: number;
  wilson_high: number;
}

function marked(m: AiMeasurement): PanelAnswer[] {
  return m.answers.map((a) => ({
    assistant: m.engine, question_id: a.question_id, day: m.measured_on, repeat: a.run,
    outcome: a.outcome, text: a.text,
    marks: a.outcome === 'answered' ? markAnswer(a.text, a.sources) : null,
  }));
}

/** null — ни на один вопрос ответа нет: замер не состоялся, доли из него не будет. */
export function summarizeAi(m: AiMeasurement): AiSummary | null {
  const answers = marked(m);
  const [share] = shareByAssistant(answers, oursRule);
  if (!share || share.answered === 0 || !share.ci) return null;
  const hitsBy = new Map<string, number>();
  for (const a of answers) if (a.marks?.ours) hitsBy.set(a.question_id, (hitsBy.get(a.question_id) ?? 0) + 1);
  return {
    answers_total: share.answered,
    cited_domain: share.hits,
    cited_link: answers.filter((a) => a.marks?.ours_in_sources).length,
    brand_name_only: answers.filter((a) => a.marks?.brand_only).length,
    questions_total: share.questions,
    questions_any: share.questions_hit,
    // «Во всех прогонах» — во всех объявленных: пропущенный прогон не засчитан.
    questions_all: [...hitsBy.values()].filter((n) => n === m.repeats).length,
    wilson_low: share.ci.low,
    wilson_high: share.ci.high,
  };
}

export function aiItems(m: AiMeasurement) {
  const marks = marked(m);
  return {
    answers: m.answers.map((a, i) => ({
      question_id: a.question_id, question: clean(a.question, QUERY_MAX), run: a.run, outcome: a.outcome,
      text: cleanAnswer(a.text, STORED_ANSWER_MAX), sources: a.sources.map((s) => cleanSource(s, 500)),
      cited: marks[i].marks?.ours ?? null,
      ...(a.target_url ? { target_url: storedPage(a.target_url) } : {}),
    })),
  };
}

/** Вопросы, на которые ИИ ответил и ни разу не назвал vedarai.ru. Одна страница — одна задача. */
export function aiMissTasks(m: AiMeasurement): TaskDraft[] {
  const answers = marked(m);
  const byTarget = new Map<string, TaskDraft & { details: { engine: string; questions: string[]; brand_name: boolean } }>();
  for (const id of new Set(m.answers.map((a) => a.question_id))) {
    const got = answers.filter((a) => a.question_id === id && a.marks);
    if (got.length === 0 || got.some((a) => a.marks?.ours)) continue;
    const asked = m.answers.filter((a) => a.question_id === id);
    const url = asked.map((a) => a.target_url).find(Boolean);
    const page = url ? storedPage(url) : null;
    const question = clean(asked[0].question, QUERY_MAX);
    const key = page ?? `? ${question}`;
    const draft = byTarget.get(key) ?? {
      reason: 'ai_miss' as const, target_url: page, target_query: page ? null : question,
      details: { engine: m.engine, questions: [], brand_name: false },
    };
    draft.details.questions.push(question);
    draft.details.brand_name ||= got.some((a) => a.marks?.brand_only);
    byTarget.set(key, draft);
  }
  return [...byTarget.values()];
}

/**
 * Что показал повторный замер о задаче. `unknown` — страницы, запроса или
 * ответа в нём нет: это не «исправлено» (§4.0).
 */
export type Recheck = 'resolved' | 'still' | 'unknown';

export function recheckTask(
  task: { reason: TaskReason; target_url: string | null; target_query: string | null; details: Record<string, unknown> },
  items: unknown,
): Recheck {
  if (task.reason === 'low_ctr') {
    const i = items as SearchItems;
    const rows = weighPages(task.target_url ? pageRows(i) : queryRows(i))
      .filter((w) => w.url === (task.target_url ?? task.target_query) && w.missedClicks !== null);
    if (rows.length === 0) return 'unknown';
    // Позиция здесь не смотрится: уход с 7-й на 20-ю — не исправление.
    return rows.some((w) => (w.missedClicks ?? 0) >= MIN_MISSED_CLICKS) ? 'still' : 'resolved';
  }
  // Задача заведена на страницу: новый промах другого её вопроса тоже держит задачу открытой.
  const asked = Array.isArray(task.details.questions) ? task.details.questions : [task.target_query];
  const cited = new Map<string, boolean>();
  for (const a of (items as ReturnType<typeof aiItems>).answers) {
    if (a.cited === null || !(asked.includes(a.question) || (a.target_url && a.target_url === task.target_url))) continue;
    cited.set(a.question, (cited.get(a.question) ?? false) || a.cited);
  }
  // Каждый вопрос задачи должен получить ответ: неспрошенный не засчитан.
  if (asked.some((q) => !cited.has(String(q)))) return 'unknown';
  return [...cited.values()].every(Boolean) ? 'resolved' : 'still';
}

/** Приоритетные страницы замера: из его задач и указанные у вопросов. */
export function priorityPages(drafts: readonly TaskDraft[], m: AiMeasurement | SearchMeasurement): string[] {
  const asked = m.kind === 'ai' ? m.answers.flatMap((a) => (a.target_url ? [storedPage(a.target_url)] : [])) : [];
  return [...new Set([...drafts.map((d) => d.target_url), ...asked].filter((u): u is string => u !== null))];
}
