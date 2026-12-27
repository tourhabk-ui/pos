/**
 * Дневная статистика сводки /hub/admin/seo-geo: чтение для экрана и запись от рутин.
 * На проде нет токенов Вебмастера, Search Console и Метрики, поэтому точки
 * присылают рутины через POST /api/admin/seo-geo/daily.
 */
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import type { AiReferralRow, CoverageRow, DailyItemRow, DailySearchRow, DailyStats } from './daily-types';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — в виде ГГГГ-ММ-ДД')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Такой даты нет')
  .refine((s) => s <= kamchatkaToday(), 'Этот день ещё не наступил');
const count = z.number().int().min(0).max(2_000_000_000).nullable();
const position = z.number().min(0).max(1000).nullable();

const DayRow = z.strictObject({ day, impressions: count.default(null), clicks: count.default(null), avg_position: position.default(null) });
const ItemRow = DayRow.extend({ item: z.string().trim().min(1).max(2000) });
const Coverage = z.strictObject({ from: day, to: day }).refine((c) => c.from <= c.to, 'Покрытие: начало позже конца');

export const DailyInput = z.strictObject({
  source: z.string().trim().min(1).max(100),
  search: z.strictObject({
    engine: z.enum(['google', 'yandex']),
    coverage: Coverage,
    days: z.array(DayRow).max(1000),
    items_coverage: Coverage.optional(),
    pages: z.array(ItemRow).max(60_000).optional(),
    queries: z.array(ItemRow).max(60_000).optional(),
  }).optional(),
  ai_referrals: z.strictObject({
    coverage: Coverage,
    rows: z.array(z.strictObject({ day, source: z.string().trim().min(1).max(200), visits: z.number().int().min(0).max(2_000_000_000) })).max(20_000),
  }).optional(),
}).refine((d) => d.search || d.ai_referrals, 'Нечего записывать: нужен search или ai_referrals');
export type DailyInput = z.infer<typeof DailyInput>;

export function parseDaily(raw: unknown): { ok: true; data: DailyInput } | { ok: false; error: string } {
  const r = DailyInput.safeParse(raw);
  if (r.success) return { ok: true, data: r.data };
  const issue = r.error.issues[0];
  return { ok: false, error: `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}` };
}

async function upsertCoverage(client: { query: (sql: string, params: unknown[]) => Promise<unknown> }, key: string, c: { from: string; to: string }, note: string) {
  await client.query(
    `INSERT INTO seo_geo_daily_coverage (source_key, coverage_from, coverage_to, note, updated_at)
     VALUES ($1, $2::date, $3::date, $4, NOW())
     ON CONFLICT (source_key) DO UPDATE SET coverage_from = EXCLUDED.coverage_from, coverage_to = EXCLUDED.coverage_to,
       note = EXCLUDED.note, updated_at = NOW()`,
    [key, c.from, c.to, note],
  );
}

export interface DailyWriteResult { days: number; pages: number; queries: number; ai_referrals: number }

/** Записывает присланные дни. Дни вне присланного покрытия не принимаются: это ошибка источника. */
export async function recordDaily(input: DailyInput): Promise<DailyWriteResult> {
  const client = await pool.connect();
  const result: DailyWriteResult = { days: 0, pages: 0, queries: 0, ai_referrals: 0 };
  try {
    await client.query('BEGIN');
    const s = input.search;
    if (s) {
      const inCov = (d: string, c: { from: string; to: string }) => d >= c.from && d <= c.to;
      for (const r of s.days) {
        if (!inCov(r.day, s.coverage)) throw new Error(`день ${r.day} вне покрытия ${s.coverage.from}–${s.coverage.to}`);
        await client.query(
          `INSERT INTO seo_geo_search_daily (engine, day, impressions, clicks, avg_position, source, updated_at)
           VALUES ($1, $2::date, $3, $4, $5, $6, NOW())
           ON CONFLICT (engine, day) DO UPDATE SET impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
             avg_position = EXCLUDED.avg_position, source = EXCLUDED.source, updated_at = NOW()`,
          [s.engine, r.day, r.impressions, r.clicks, r.avg_position, input.source],
        );
        result.days += 1;
      }
      await upsertCoverage(client, s.engine, s.coverage, input.source);
      if (s.items_coverage) {
        for (const [dim, rows] of [['page', s.pages ?? []], ['query', s.queries ?? []]] as const) {
          for (const r of rows) {
            if (!inCov(r.day, s.items_coverage)) throw new Error(`день ${r.day} вне покрытия строк ${s.items_coverage.from}–${s.items_coverage.to}`);
            await client.query(
              `INSERT INTO seo_geo_search_daily_items (engine, dimension, day, item, impressions, clicks, avg_position, updated_at)
               VALUES ($1, $2, $3::date, $4, $5, $6, $7, NOW())
               ON CONFLICT (engine, dimension, day, item) DO UPDATE SET impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
                 avg_position = EXCLUDED.avg_position, updated_at = NOW()`,
              [s.engine, dim, r.day, r.item, r.impressions, r.clicks, r.avg_position],
            );
            if (dim === 'page') result.pages += 1; else result.queries += 1;
          }
        }
        await upsertCoverage(client, `${s.engine}_items`, s.items_coverage, input.source);
      }
    }
    const a = input.ai_referrals;
    if (a) {
      for (const r of a.rows) {
        if (r.day < a.coverage.from || r.day > a.coverage.to) throw new Error(`день ${r.day} вне покрытия ${a.coverage.from}–${a.coverage.to}`);
        await client.query(
          `INSERT INTO seo_geo_ai_referrals_daily (day, source, visits, updated_at) VALUES ($1::date, $2, $3, NOW())
           ON CONFLICT (day, source) DO UPDATE SET visits = EXCLUDED.visits, updated_at = NOW()`,
          [r.day, r.source, r.visits],
        );
        result.ai_referrals += 1;
      }
      await upsertCoverage(client, 'metrika_ai', a.coverage, input.source);
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const iso = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

/** Всё для сводки. Строки страниц и запросов — только последние 200 дней, чтобы ответ не рос бесконечно. */
export async function loadDailyStats(): Promise<DailyStats> {
  const [search, items, refs, coverage] = await Promise.all([
    pool.query<DailySearchRow>(`SELECT engine, ${iso('day')} AS day, impressions, clicks, avg_position FROM seo_geo_search_daily ORDER BY engine, day`),
    pool.query<DailyItemRow>(`SELECT engine, dimension, ${iso('day')} AS day, item, impressions, clicks, avg_position
       FROM seo_geo_search_daily_items WHERE day >= CURRENT_DATE - INTERVAL '200 days' ORDER BY engine, dimension, day`),
    pool.query<AiReferralRow>(`SELECT ${iso('day')} AS day, source, visits FROM seo_geo_ai_referrals_daily ORDER BY day, source`),
    pool.query<CoverageRow>(`SELECT source_key, ${iso('coverage_from')} AS coverage_from, ${iso('coverage_to')} AS coverage_to, note FROM seo_geo_daily_coverage`),
  ]);
  return { search: search.rows, items: items.rows, ai_referrals: refs.rows, coverage: coverage.rows };
}
