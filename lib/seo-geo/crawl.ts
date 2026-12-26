/**
 * Открывали ли ИИ-роботы страницы: чтение `ai_crawler_hits_daily` (1565).
 * Путь сверяется в том виде, в каком его пишет сам журнал (`aiCrawlerPath`).
 */
import { pool } from '@/lib/db-pool';
import { aiCrawlerPath } from '@/lib/analytics/ai-crawler-hits';
import { storedPage } from './measure';
import type { CrawlRow } from './types';
import { SITE_ORIGIN } from './words';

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

/** Что ИИ-роботы открывали чаще всего: только страницы — без API, служебных адресов и файлов. */
export async function topCrawled(limit = 10): Promise<CrawlRow[]> {
  const { rows } = await pool.query<{ path: string; hits_7d: number; hits_30d: number }>(
    `SELECT path,
            COALESCE(SUM(hits) FILTER (WHERE day > ${TODAY} - 7), 0)::int AS hits_7d,
            SUM(hits)::int AS hits_30d
       FROM ai_crawler_hits_daily
      WHERE day > ${TODAY} - $1::int AND ${SERVED}
        AND path NOT LIKE '/api/%' AND path NOT LIKE '/.well-known/%' AND path !~ '[.][a-z0-9]+$'
      GROUP BY path ORDER BY hits_30d DESC, path LIMIT $2`,
    [CRAWL_WINDOW_DAYS, limit],
  );
  return rows.map((r) => ({ url: SITE_ORIGIN + r.path, hits_7d: r.hits_7d, hits_30d: r.hits_30d }));
}

/** Открыл ли ИИ-робот страницу в день `since` (ГГГГ-ММ-ДД) или позже. */
export async function crawledSince(url: string, since: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM ai_crawler_hits_daily WHERE path = $1 AND day >= $2::date AND ${SERVED} LIMIT 1`,
    [crawlPath(url), since],
  );
  return rows.length > 0;
}

/**
 * Базовые приоритетные страницы блока обхода. Раньше список брался только из
 * открытых задач, и при пустой очереди блок показывал `pages: []`, хотя журнал
 * вёлся (26.12).
 */
export const BASE_PRIORITY_PATHS = [
  '/', '/fish', '/fish/forel', '/voshozhdenie-na-avachinskij-vulkan', '/flights', '/map', '/places', '/tours',
] as const;
export const PRIORITY_PAGES_LIMIT = 50;

/**
 * Приоритетные страницы: базовый список, затем страницы открытых задач, затем
 * страницы последних поисковых замеров. Без дублей, в одном виде адреса, не больше лимита.
 */
export function priorityCrawlUrls(
  taskUrls: readonly (string | null | undefined)[],
  measurementUrls: readonly (string | null | undefined)[],
  limit = PRIORITY_PAGES_LIMIT,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...BASE_PRIORITY_PATHS.map((p) => `${SITE_ORIGIN}${p}`), ...taskUrls, ...measurementUrls]) {
    // Только путь или полный адрес: пометка «(не страница vedarai.ru)» из сырья замера — не страница.
    if (typeof raw !== 'string' || !/^(\/|https?:\/\/)/i.test(raw.trim())) continue;
    const url = storedPage(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
    if (out.length >= limit) break;
  }
  return out;
}

/** Страницы из сырья последних поисковых замеров (`items.pages[].url`). */
export function measurementPageUrls(items: readonly unknown[]): string[] {
  return items.flatMap((it) => {
    const pages = (it as { pages?: unknown } | null)?.pages;
    if (!Array.isArray(pages)) return [];
    return pages.map((p) => (p as { url?: unknown } | null)?.url).filter((u): u is string => typeof u === 'string');
  });
}
