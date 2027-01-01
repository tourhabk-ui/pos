/**
 * Данные экрана /hub/admin/seo-geo. Каждый блок читается сам по себе: сбой
 * одного называется в нём словами и остальных не роняет (§4.0).
 */
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { PROBE_PARAMS, probeCallSql } from '@/lib/mcp/probe-clients';
import { crawlHits, crawlJournalDays, measurementPageUrls, priorityCrawlUrls, CRAWL_WINDOW_DAYS, topCrawled } from './crawl';
import { splitAiAnswers } from './charts';
import { loadDailyStats } from './daily-store';
import { loadPublicationsSummary } from './publications';
import { listTasks } from './store';
import type { Block, ChartMeasurementRow, MeasurementRow, SeoGeoOverview, UtmRow } from './types';

async function block<T>(name: string, read: () => Promise<T>): Promise<Block<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (err) {
    logSwallowedFailure('admin/seo-geo', name, err);
    return { ok: false };
  }
}

const MEASUREMENTS_SQL = `
  SELECT id, kind, to_char(measured_on, 'YYYY-MM-DD') AS measured_on, engine, lang, question_set_sha256, capture_path, repeats, web_search,
         model, location_note, window_days, status, status_reason, impressions, clicks, avg_position, answers_total, cited_domain,
         cited_link, brand_name_only, questions_total, questions_any, questions_all, wilson_low, wilson_high, source_routine
    FROM seo_geo_measurements ORDER BY seo_geo_measurements.measured_on DESC, engine, id DESC LIMIT 60`;

/** Визиты людей с метками: свои заходы и роботы не в счёт. */
const UTM_SQL = `
  SELECT utm_source, utm_medium, utm_campaign,
         COUNT(DISTINCT COALESCE(session_id, id::text))::int AS visits,
         COUNT(DISTINCT COALESCE(session_id, id::text)) FILTER (WHERE target_step IS NOT NULL)::int AS target_visits
    FROM page_views
   WHERE utm_source IS NOT NULL AND is_bot IS NOT TRUE AND is_self IS NOT TRUE
     AND created_at >= NOW() - INTERVAL '30 days'
   GROUP BY 1, 2, 3 ORDER BY visits DESC, utm_source LIMIT 30`;

const PRIORITY_PAGES_SQL = `
  SELECT target_url FROM seo_geo_tasks WHERE status = 'open' AND target_url IS NOT NULL
   GROUP BY target_url ORDER BY MIN(created_at) LIMIT 50`;

const MEASUREMENT_COLUMNS = `id, kind, to_char(measured_on, 'YYYY-MM-DD') AS measured_on, engine, lang, question_set_sha256, capture_path, repeats, web_search,
         model, location_note, window_days, status, status_reason, impressions, clicks, avg_position, answers_total, cited_domain,
         cited_link, brand_name_only, questions_total, questions_any, questions_all, wilson_low, wilson_high, source_routine`;

/**
 * Все замеры для графиков, без LIMIT журнала. Сырьё берётся только у состоявшихся
 * замеров ИИ — чтобы отделить брендовые вопросы; наружу уходят лишь счётчики.
 */
async function loadChartMeasurements(): Promise<ChartMeasurementRow[]> {
  const { rows } = await pool.query<MeasurementRow & { ai_items: unknown }>(`
    SELECT ${MEASUREMENT_COLUMNS},
           CASE WHEN kind = 'ai' AND status = 'measured' THEN items END AS ai_items
      FROM seo_geo_measurements ORDER BY seo_geo_measurements.measured_on, engine, id`);
  return rows.map(({ ai_items, ...r }) => {
    const split = r.kind === 'ai' && r.status === 'measured' ? splitAiAnswers(ai_items) : null;
    return { ...r, ai_nonbrand: split?.nonbrand ?? null, ai_brand: split?.brand ?? null };
  });
}

/** Страницы последних состоявшихся поисковых замеров — тоже приоритетные для обхода. */
const RECENT_SEARCH_ITEMS_SQL = `
  SELECT items FROM seo_geo_measurements
   WHERE kind = 'search' AND status = 'measured' AND items IS NOT NULL
   ORDER BY measured_on DESC, id DESC LIMIT 3`;

export async function loadSeoGeoOverview(): Promise<SeoGeoOverview> {
  const [tasks, measurements, chartMeasurements, utm, publications, crawl, mcp, daily] = await Promise.all([
    block('очередь задач', () => listTasks({ statuses: ['open', 'queued_for_claude'], limit: 500 })),
    block('журнал замеров', async () => (await pool.query<MeasurementRow>(MEASUREMENTS_SQL)).rows),
    block('графики замеров', loadChartMeasurements),
    block('переходы по UTM', async () => (await pool.query<UtmRow>(UTM_SQL)).rows),
    loadPublicationsSummary(),
    block('обход ИИ-роботами', async () => {
      const [tasks, recent] = await Promise.all([
        pool.query<{ target_url: string }>(PRIORITY_PAGES_SQL),
        pool.query<{ items: unknown }>(RECENT_SEARCH_ITEMS_SQL),
      ]);
      const urls = priorityCrawlUrls(
        tasks.rows.map((r) => r.target_url),
        measurementPageUrls(recent.rows.map((r) => r.items)),
      );
      return { journal_days: await crawlJournalDays(), window_days: CRAWL_WINDOW_DAYS, pages: await crawlHits(urls), top: await topCrawled() };
    }),
    block('внешние вызовы MCP', async () => {
      const { rows } = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM mcp_tool_calls t
          WHERE t.created_at >= NOW() - INTERVAL '30 days' AND t.is_self = FALSE AND NOT ${probeCallSql('t', '$1', '$2', '$3')}`,
        PROBE_PARAMS,
      );
      return { external_30d: rows[0].n };
    }),
    block('дневная статистика', loadDailyStats),
  ]);
  return { tasks, measurements, chart_measurements: chartMeasurements, utm, publications, crawl, mcp, daily };
}

/** Сырьё одного замера; null — такого замера нет. */
export async function loadMeasurementItems(id: number): Promise<{ items: unknown } | null> {
  const { rows } = await pool.query<{ items: unknown }>('SELECT items FROM seo_geo_measurements WHERE id = $1', [id]);
  return rows[0] ?? null;
}
