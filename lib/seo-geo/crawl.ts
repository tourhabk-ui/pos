/**
 * Открывали ли ИИ-роботы страницы: чтение `ai_crawler_hits_daily` (1565).
 * Путь сверяется в том виде, в каком его пишет сам журнал (`aiCrawlerPath`).
 */
import { pool } from '@/lib/db-pool';
import { aiCrawlerPath } from '@/lib/analytics/ai-crawler-hits';
import type { CrawlRow } from './types';

export const CRAWL_WINDOW_DAYS = 30;
const TODAY = `(NOW() AT TIME ZONE 'Asia/Kamchatka')::date`;
/** Робот получил страницу: отданная или не изменившаяся; редирект и отказ — нет. */
const SERVED = `(status_code BETWEEN 200 AND 299 OR status_code = 304)`;

export const crawlPath = (url: string): string => aiCrawlerPath(new URL(url).pathname, 200);

/** Сколько суток ведётся журнал, включая сегодня; null — в нём ещё ни строки. */
export async function crawlJournalDays(): Promise<number | null> {
  const { rows } = await pool.query<{ days: number | null }>(
    `SELECT (${TODAY} - MIN(day) + 1)::int AS days FROM ai_crawler_hits_daily`,
  );
  return rows[0]?.days ?? null;
}

export async function crawlHits(urls: readonly string[]): Promise<CrawlRow[]> {
  if (urls.length === 0) return [];
  const { rows } = await pool.query<{ path: string; hits_7d: number; hits_30d: number }>(
    `SELECT path,
            COALESCE(SUM(hits) FILTER (WHERE day > ${TODAY} - 7), 0)::int AS hits_7d,
            SUM(hits)::int AS hits_30d
       FROM ai_crawler_hits_daily
      WHERE path = ANY($1::text[]) AND day > ${TODAY} - $2::int AND ${SERVED}
      GROUP BY path`,
    [urls.map(crawlPath), CRAWL_WINDOW_DAYS],
  );
  const by = new Map(rows.map((r) => [r.path, r]));
  return urls.map((url) => {
    const r = by.get(crawlPath(url));
    return { url, hits_7d: r?.hits_7d ?? 0, hits_30d: r?.hits_30d ?? 0 };
  });
}

/** Открыл ли ИИ-робот страницу в день `since` (ГГГГ-ММ-ДД) или позже. */
export async function crawledSince(url: string, since: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM ai_crawler_hits_daily WHERE path = $1 AND day >= $2::date AND ${SERVED} LIMIT 1`,
    [crawlPath(url), since],
  );
  return rows.length > 0;
}
