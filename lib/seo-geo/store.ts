/**
 * Рабочее место Сыщика: запись замеров и задач (SEO_GEO_WORKSPACE.md §4.2–4.3).
 */
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { redactPII } from '@/lib/security/pii-redact';
import { stripDispatchControls } from './issue-text';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { CRAWL_WINDOW_DAYS, crawledSince, crawlHits, crawlJournalDays } from './crawl';
import {
  aiItems, aiMissTasks, lowCtrTasks, priorityPages, recheckTask, searchItems, summarizeAi, TASKS_PER_RULE, type AiSummary, type TaskDraft,
} from './measure';
import type { MeasurementInput, TaskCreate, TaskPatch } from './schema';
import { isGithubOwner, type TaskOwner, type TaskReason, type TaskStatus } from './words';
import type { TaskRow } from './types';

/** Через сколько дней задачу пора проверить следующим замером. */
export const CHECK_AFTER_DAYS = 14;

interface RuleReport { created: number; already_open: number; over_limit: number; note?: string }
export type RecordResult =
  | { outcome: 'created' | 'filled'; id: number; status: 'measured' | 'not_measured'; tasks: Partial<Record<TaskReason, RuleReport>> }
  | { outcome: 'exists'; id: number; status: 'measured' | 'not_measured' }
  | { outcome: 'conflict'; id: number; capture_path: string };

const NO_ANSWERS = 'ИИ не ответил ни на один вопрос';
const OFFLINE_NOTE = 'не заводились: ИИ отвечал без поиска в интернете';
const SEARCH_UNKNOWN_NOTE = 'не заводились: неизвестно, искал ли ИИ в интернете';

/** Страницы, которые ИИ-роботы не открывали; журнал короче окна — не судим. */
async function notCrawled(pages: readonly string[]): Promise<{ drafts: TaskDraft[]; note?: string }> {
  if (pages.length === 0) return { drafts: [] };
  try {
    const days = await crawlJournalDays();
    if (days === null || days < CRAWL_WINDOW_DAYS) {
      return { drafts: [], note: `не проверялось: журнал обхода ведётся ${days ?? 0} дн. из ${CRAWL_WINDOW_DAYS}` };
    }
    const hits = await crawlHits(pages);
    return {
      drafts: hits.filter((h) => h.hits_30d === 0)
        .map((h) => ({ reason: 'not_crawled', target_url: h.url, target_query: null, details: { window_days: CRAWL_WINDOW_DAYS } })),
    };
  } catch (err) {
    logSwallowedFailure('seo-geo', 'журнал обхода ИИ-роботами', err);
    return { drafts: [], note: 'не проверялось: журнал обхода не прочитался' };
  }
}

async function insertDrafts(client: PoolClient, measurementId: number, engine: string, measuredOn: string, drafts: readonly TaskDraft[], queued?: Set<string>): Promise<RuleReport> {
  const report: RuleReport = { created: 0, already_open: 0, over_limit: 0 };
  for (const d of drafts) {
    // Предел — на новые: уже открытые задачи места в нём не занимают.
    if (report.created >= TASKS_PER_RULE) { report.over_limit += 1; continue; }
    const r = await client.query(
      `INSERT INTO seo_geo_tasks (measurement_id, engine, target_url, target_query, reason, details, check_after)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::date + $8::int)
       ON CONFLICT (reason, COALESCE(engine, ''), COALESCE(target_url, ''), COALESCE(target_query, '')) WHERE status IN ('open', 'queued_for_claude') DO NOTHING`,
      [measurementId, d.reason === 'not_crawled' ? null : engine, d.target_url, d.target_query, d.reason, JSON.stringify(d.details), measuredOn, CHECK_AFTER_DAYS],
    );
    if (r.rowCount) report.created += 1; else report.already_open += 1;
    if (d.target_url) queued?.add(d.target_url);
  }
  return report;
}

export async function recordMeasurement(m: MeasurementInput): Promise<RecordResult> {
  let ai: AiSummary | null = null;
  let items: unknown = null;
  let status: 'measured' | 'not_measured' = m.status;
  let reason: string | null = m.status === 'not_measured' ? m.status_reason : null;
  let drafts: TaskDraft[] = [];
  let pages: string[] = [];
  let note: string | undefined;
  if (m.status === 'measured' && m.kind === 'ai') {
    ai = summarizeAi(m);
    items = aiItems(m);
    if (ai) {
      // Без поиска в интернете ссылаться ИИ не на что: это не промах (docs/agents/RUSSIA.md, шаг 3).
      if (m.web_search === true) drafts = aiMissTasks(m);
      else note = m.web_search === false ? OFFLINE_NOTE : SEARCH_UNKNOWN_NOTE;
      pages = priorityPages(drafts, m);
    }
    else { status = 'not_measured'; reason = NO_ANSWERS; }
  } else if (m.status === 'measured' && m.kind === 'search') {
    items = searchItems(m);
    drafts = lowCtrTasks(m);
    pages = priorityPages(drafts, m);
  }
  const search = m.status === 'measured' && m.kind === 'search' ? m : null;
  // До транзакции: сбой чтения журнала не должен откатить сам замер.
  const crawl = await notCrawled(pages);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query<{ id: number; inserted: boolean }>(
      `INSERT INTO seo_geo_measurements AS t
         (kind, measured_on, engine, lang, question_set_sha256, capture_path, repeats, model, location_note, window_days,
          web_search, status, status_reason, impressions, clicks, avg_position, answers_total, cited_domain, cited_link, brand_name_only,
          questions_total, questions_any, questions_all, wilson_low, wilson_high, items, source_routine)
       VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26::jsonb, $27)
       ON CONFLICT (engine, measured_on, COALESCE(lang, ''), COALESCE(question_set_sha256, '')) DO UPDATE SET
          kind = EXCLUDED.kind, capture_path = EXCLUDED.capture_path, repeats = EXCLUDED.repeats, model = EXCLUDED.model,
          location_note = EXCLUDED.location_note, window_days = EXCLUDED.window_days, web_search = EXCLUDED.web_search, status = EXCLUDED.status,
          status_reason = EXCLUDED.status_reason, impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
          avg_position = EXCLUDED.avg_position, answers_total = EXCLUDED.answers_total, cited_domain = EXCLUDED.cited_domain,
          cited_link = EXCLUDED.cited_link, brand_name_only = EXCLUDED.brand_name_only, questions_total = EXCLUDED.questions_total,
          questions_any = EXCLUDED.questions_any, questions_all = EXCLUDED.questions_all, wilson_low = EXCLUDED.wilson_low,
          wilson_high = EXCLUDED.wilson_high, items = EXCLUDED.items, source_routine = EXCLUDED.source_routine, created_at = NOW()
        WHERE t.status = 'not_measured' AND EXCLUDED.status = 'measured'
       RETURNING id, (xmax = 0) AS inserted`,
      [m.kind, m.measured_on, m.engine, m.lang, m.question_set_sha256, m.capture_path,
        m.status === 'measured' && m.kind === 'ai' ? m.repeats : null, m.model, m.location_note, search?.window_days ?? null,
        m.status === 'measured' && m.kind === 'ai' ? m.web_search : null, status, reason, search?.impressions ?? null, search?.clicks ?? null, search?.avg_position ?? null,
        ai?.answers_total ?? null, ai?.cited_domain ?? null, ai?.cited_link ?? null, ai?.brand_name_only ?? null,
        ai?.questions_total ?? null, ai?.questions_any ?? null, ai?.questions_all ?? null, ai?.wilson_low ?? null, ai?.wilson_high ?? null,
        items === null ? null : JSON.stringify(items), m.source_routine],
    );

    if (!ins.rows[0]) {
      const old = await client.query<{ id: number; status: 'measured' | 'not_measured'; capture_path: string; kind: string }>(
        `SELECT id, status, capture_path, kind FROM seo_geo_measurements
          WHERE engine = $1 AND measured_on = $2::date AND COALESCE(lang, '') = COALESCE($3::text, '')
            AND COALESCE(question_set_sha256, '') = COALESCE($4::text, '')`,
        [m.engine, m.measured_on, m.lang, m.question_set_sha256],
      );
      await client.query('COMMIT');
      const row = old.rows[0];
      if (status === 'measured' && (row.capture_path !== m.capture_path || row.kind !== m.kind)) {
        return { outcome: 'conflict', id: row.id, capture_path: row.capture_path };
      }
      return { outcome: 'exists', id: row.id, status: row.status };
    }

    const { id, inserted } = ins.rows[0];
    const tasks: Partial<Record<TaskReason, RuleReport>> = {};
    const queued = new Set<string>();
    if (status === 'measured') {
      tasks[m.kind === 'ai' ? 'ai_miss' : 'low_ctr'] = { ...(await insertDrafts(client, id, m.engine, m.measured_on, drafts, queued)), ...(note ? { note } : {}) };
      // Обход судится у страниц, попавших в очередь: кто в неё встал, известно только сейчас.
      const uncrawled = crawl.drafts.filter((d) => m.kind === 'ai' || queued.has(String(d.target_url)));
      tasks.not_crawled = { ...(await insertDrafts(client, id, m.engine, m.measured_on, uncrawled)), ...(crawl.note ? { note: crawl.note } : {}) };
    }
    await client.query('COMMIT');
    return { outcome: inserted ? 'created' : 'filled', id, status, tasks };
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('seo-geo', 'откат записи замера', e));
    throw err;
  } finally {
    client.release();
  }
}

// ── Задачи ──────────────────────────────────────────────────────────────

/**
 * Замер `c` снят так же, как исходный `o`, и не раньше его; у ручной задачи
 * исходного нет — не раньше дня, когда она заведена. Одно правило на список
 * замеров у задачи и на само закрытие.
 */
const comparableSql = (createdOn: string) => `
  (c.status = 'measured' AND c.measured_on >= COALESCE(o.measured_on, ${createdOn})
   AND (o.id IS NULL OR (c.engine = o.engine AND c.capture_path = o.capture_path
        AND c.lang IS NOT DISTINCT FROM o.lang AND c.question_set_sha256 IS NOT DISTINCT FROM o.question_set_sha256
        AND c.web_search IS NOT DISTINCT FROM o.web_search AND c.window_days IS NOT DISTINCT FROM o.window_days)))`;

const CREATED_DAY = `(t.created_at AT TIME ZONE 'Asia/Kamchatka')::date`;

/** Свежие замеры, которыми задачу можно пробовать закрыть. Исчез ли промах, решает closeProblem. */
const CLOSERS_SQL = `
  CASE WHEN t.status <> 'open' OR t.reason = 'not_crawled' THEN '[]'::json ELSE COALESCE((
    SELECT json_agg(x) FROM (
      SELECT c.id, c.engine, to_char(c.measured_on, 'YYYY-MM-DD') AS measured_on
        FROM seo_geo_measurements c
       WHERE c.id IS DISTINCT FROM t.measurement_id AND ${comparableSql(CREATED_DAY)}
       ORDER BY c.measured_on DESC, c.id DESC LIMIT 20) x), '[]'::json) END AS closers`;

const TASK_COLUMNS = `
  t.id, t.measurement_id, t.engine, to_char(o.measured_on, 'YYYY-MM-DD') AS measured_on, t.target_url, t.target_query,
  t.reason, t.details, t.owner, t.status, to_char(t.check_after, 'YYYY-MM-DD') AS check_after,
  (t.status = 'open' AND t.check_after IS NOT NULL AND t.check_after <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date) AS overdue,
  t.closed_by_measurement_id, t.notes, t.github_issue_number, t.github_issue_url, t.github_dispatch_error,
  t.closed_by_pr_url, to_char(${CREATED_DAY}, 'YYYY-MM-DD') AS created_on, ${CLOSERS_SQL}`;

/** Порядок очереди: пора проверить → крупный недобор кликов → старые раньше новых. */
export async function listTasks(f: { status?: TaskStatus; statuses?: readonly TaskStatus[]; owner?: TaskOwner; limit?: number } = {}): Promise<{ tasks: TaskRow[]; total: number }> {
  const statuses = f.statuses ?? (f.status ? [f.status] : null);
  const { rows } = await pool.query<TaskRow & { total: number }>(
    `SELECT ${TASK_COLUMNS}, COUNT(*) OVER ()::int AS total
       FROM seo_geo_tasks t LEFT JOIN seo_geo_measurements o ON o.id = t.measurement_id
      WHERE ($1::text[] IS NULL OR t.status = ANY($1::text[])) AND ($2::text IS NULL OR t.owner = $2)
      ORDER BY overdue DESC, (t.details->>'missed_clicks')::numeric DESC NULLS LAST, t.created_at, t.id
      LIMIT $3`,
    [statuses, f.owner ?? null, f.limit ?? 200],
  );
  return { tasks: rows.map(({ total: _total, ...t }) => t), total: rows[0]?.total ?? 0 };
}

export async function getTask(id: number): Promise<TaskRow | null> {
  const { rows } = await pool.query<TaskRow>(
    `SELECT ${TASK_COLUMNS}
       FROM seo_geo_tasks t LEFT JOIN seo_geo_measurements o ON o.id = t.measurement_id
      WHERE t.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

const cleanText = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const text = stripDispatchControls(redactPII(value));
  return text || null;
};

export async function createTask(t: TaskCreate & { target_url?: string }): Promise<TaskRow | null> {
  const status = t.owner === 'claude' ? 'queued_for_claude' : 'open';
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO seo_geo_tasks (target_url, target_query, reason, owner, status, check_after, notes)
     VALUES ($1, $2, 'other', $3, $4, $5::date, $6)
     ON CONFLICT (reason, COALESCE(engine, ''), COALESCE(target_url, ''), COALESCE(target_query, '')) WHERE status IN ('open', 'queued_for_claude') DO NOTHING
     RETURNING id`,
    [t.target_url ?? null, cleanText(t.target_query), t.owner, status, t.check_after ?? null, cleanText(t.notes)],
  );
  return rows[0] ? getTask(rows[0].id) : null;
}

export type PatchResult = { ok: true; task: TaskRow } | { ok: false; code: 404 | 409 | 422; error: string };

interface ClosingTask {
  id: number; reason: TaskReason; target_url: string | null; target_query: string | null;
  details: Record<string, unknown>; measurement_id: number | null; created_on: string;
  owner: TaskOwner; status: TaskStatus; github_issue_number: number | null;
}

/**
 * Почему этим замером задачу закрыть нельзя; null — можно. Замер обязан быть
 * снят так же, как исходный, и показать, что промаха больше нет.
 */
async function closeProblem(task: ClosingTask, by: number | undefined): Promise<string | null> {
  if (task.reason === 'not_crawled') {
    if (by !== undefined) return 'Эту задачу закрывает журнал обхода, а не замер';
    return task.target_url && await crawledSince(task.target_url, task.created_on) ? null : 'ИИ-роботы страницу ещё не открывали';
  }
  if (by === undefined) return 'Чтобы закрыть задачу, нужен новый замер';
  if (by === task.measurement_id) return 'Замер, из которого задача появилась, закрыть её не может';
  const { rows } = await pool.query<{ ok: boolean; items: unknown }>(
    `SELECT c.items, ${comparableSql('$3::date')} AS ok
       FROM seo_geo_measurements c LEFT JOIN seo_geo_measurements o ON o.id = $2
      WHERE c.id = $1`,
    [by, task.measurement_id, task.created_on],
  );
  if (!rows[0]) return 'Такого замера нет';
  if (!rows[0].ok) return 'Нужен состоявшийся замер не раньше исходного, снятый так же: движок, способ, язык, набор вопросов, длина окна';
  // Ручную задачу правилом не проверить: её закрывает человек или рутина по замеру.
  if (task.reason === 'other') return null;
  const verdict = recheckTask(task, rows[0].items);
  if (verdict === 'unknown') return 'В этом замере нет данных по задаче — она остаётся открытой';
  return verdict === 'still' ? 'Замер показал то же самое — задача остаётся открытой' : null;
}

function nextStatus(row: ClosingTask, p: TaskPatch): TaskStatus {
  if (p.status) return p.status;
  const owner = p.owner ?? row.owner;
  if (p.owner === 'claude' && row.github_issue_number === null && (row.status === 'open' || row.status === 'queued_for_claude')) {
    return 'queued_for_claude';
  }
  if (owner !== 'claude' && row.status === 'queued_for_claude' && row.github_issue_number === null) return 'open';
  return row.status;
}

export async function patchTask(id: number, p: TaskPatch): Promise<PatchResult> {
  const { rows } = await pool.query<ClosingTask>(
    `SELECT id, reason, target_url, target_query, details, measurement_id, owner, status, github_issue_number,
            to_char(created_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS created_on
       FROM seo_geo_tasks WHERE id = $1`,
    [id],
  );
  if (!rows[0]) return { ok: false, code: 404, error: 'Такой задачи нет' };
  if (p.status === 'done') {
    const problem = await closeProblem(rows[0], p.closed_by_measurement_id);
    if (problem) return { ok: false, code: 409, error: problem };
  }
  const owner = p.owner ?? rows[0].owner;
  const status = nextStatus(rows[0], p);
  // Смена исполнителя до создания issue отменяет начатую отправку: и Клоду, и Duet.
  const cancel = owner !== rows[0].owner && isGithubOwner(rows[0].owner) && rows[0].github_issue_number === null;
  try {
    await pool.query(
      `UPDATE seo_geo_tasks SET
          status = $2,
          closed_by_measurement_id = CASE WHEN $3::boolean THEN $4::int ELSE closed_by_measurement_id END,
          owner = $5,
          check_after = CASE WHEN $6::boolean THEN $7::date ELSE check_after END,
          notes = CASE WHEN $8::boolean THEN $9::text ELSE notes END,
          dispatch_generation = dispatch_generation + $10::int,
          github_dispatch_error = CASE WHEN $11::boolean THEN NULL ELSE github_dispatch_error END,
          updated_at = NOW()
        WHERE id = $1`,
      [id, status, p.status !== undefined, p.closed_by_measurement_id ?? null, owner,
        p.check_after !== undefined, p.check_after ?? null, p.notes !== undefined, p.notes ? cleanText(p.notes) : null,
        cancel ? 1 : 0, (p.owner !== undefined && isGithubOwner(p.owner)) || cancel],
    );
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === '23505') return { ok: false, code: 409, error: 'Такая же задача уже открыта' };
    if (code === '23514') return { ok: false, code: 409, error: 'Закрыть задачу можно замером или слитым PR, который подтвердил сервер' };
    throw err;
  }
  const task = await getTask(id);
  if (!task) return { ok: false, code: 404, error: 'Такой задачи нет' };
  return { ok: true, task };
}
