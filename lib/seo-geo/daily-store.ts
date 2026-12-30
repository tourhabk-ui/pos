/**
 * Дневная статистика сводки /hub/admin/seo-geo: чтение для экрана и запись от рутин.
 * На проде нет токенов Вебмастера, Search Console и Метрики, поэтому точки
 * присылают рутины через POST /api/admin/seo-geo/daily.
 */
import { z } from 'zod';
import { pool } from '@/lib/db-pool';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import { buildMovers, compactMovers, mergeSpans } from './daily';
import type { AiReferralRow, CoverageRow, DailyItemRow, DailySearchRow, DailyStats, ItemDimension, SearchEngineKey } from './daily-types';

/**
 * Сегодня по Камчатке для проверки строк. Дата проверяется у каждой строки, а их десятки тысяч:
 * пересчёт на каждой занимал сервер на секунды, поэтому значение живёт одну секунду.
 */
let todayMemo = { at: 0, value: '' };
function todayForRows(): string {
  const now = Date.now();
  if (Math.abs(now - todayMemo.at) > 1000) todayMemo = { at: now, value: kamchatkaToday() };
  return todayMemo.value;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — в виде ГГГГ-ММ-ДД')
  .refine((s) => !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s), 'Такой даты нет')
  .refine((s) => s <= todayForRows(), 'Этот день ещё не наступил');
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
    /** Общее покрытие строк, если страницы и запросы выгружены вместе и обе выгрузки удались. */
    items_coverage: Coverage.optional(),
    pages: z.array(ItemRow).max(60_000).optional(),
    queries: z.array(ItemRow).max(60_000).optional(),
    /** Покрытие страниц, если оно отличается от общего или выгружены только страницы. */
    pages_coverage: Coverage.optional(),
    /** Выгрузка страниц неполная (упёрлась в предел строк): полученные строки записываются, пропавшие не удаляются. */
    pages_partial: z.boolean().optional(),
    /** Покрытие запросов, если оно отличается от общего или выгружены только запросы. */
    queries_coverage: Coverage.optional(),
    /** Выгрузка запросов неполная: полученные строки записываются, пропавшие не удаляются. */
    queries_partial: z.boolean().optional(),
    /** Источник отдаёт не все строки (Google — «top ones»): покрытие расширяется, но сохранённые строки, которых нет в выгрузке, не удаляются. */
    items_keep_missing: z.boolean().optional(),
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
  return { ok: false, error: (issue.path.length ? issue.path.join('.') + ': ' : '') + issue.message };
}

type Client = { query: <T = unknown>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };

type Span = { from: string; to: string };

async function readSpans(client: Client, key: string): Promise<Span[]> {
  const rows = await client.query<{ coverage_from: string; coverage_to: string }>(
    "SELECT to_char(coverage_from, 'YYYY-MM-DD') AS coverage_from, to_char(coverage_to, 'YYYY-MM-DD') AS coverage_to FROM seo_geo_daily_coverage_spans WHERE source_key = $1",
    [key],
  );
  return rows.rows.map((r) => ({ from: r.coverage_from, to: r.coverage_to }));
}

async function upsertCoverage(client: Client, key: string, c: { from: string; to: string }, note: string, legacyKey?: string) {
  const prev = await client.query<{ coverage_from: string; coverage_to: string }>(
    "SELECT to_char(coverage_from, 'YYYY-MM-DD') AS coverage_from, to_char(coverage_to, 'YYYY-MM-DD') AS coverage_to FROM seo_geo_daily_coverage WHERE source_key = $1 FOR UPDATE",
    [key],
  );
  let spans = await readSpans(client, key);
  if (prev.rows[0] && spans.length === 0) spans = [{ from: prev.rows[0].coverage_from, to: prev.rows[0].coverage_to }];
  // Первая запись отдельного покрытия страниц или запросов продолжает прежнее общее покрытие *_items.
  if (!prev.rows[0] && legacyKey) {
    const legacy = await client.query<{ coverage_from: string; coverage_to: string }>(
      "SELECT to_char(coverage_from, 'YYYY-MM-DD') AS coverage_from, to_char(coverage_to, 'YYYY-MM-DD') AS coverage_to FROM seo_geo_daily_coverage WHERE source_key = $1",
      [legacyKey],
    );
    const legacySpans = await readSpans(client, legacyKey);
    spans = legacySpans.length ? legacySpans : legacy.rows[0] ? [{ from: legacy.rows[0].coverage_from, to: legacy.rows[0].coverage_to }] : [];
  }
  const merged = mergeSpans(spans, { from: c.from, to: c.to });
  const latest = merged.reduce((a, b) => (b.to > a.to ? b : a), merged[0]);
  const gap = merged.length > 1;
  const savedNote = gap
    ? (note + '; отрезки покрытия через разрыв: ' + merged.map((sp) => sp.from + '–' + sp.to).join(', ')).slice(0, 500)
    : note;
  await client.query(
    "INSERT INTO seo_geo_daily_coverage (source_key, coverage_from, coverage_to, note, updated_at) VALUES ($1, $2::date, $3::date, $4, NOW())" +
    " ON CONFLICT (source_key) DO UPDATE SET coverage_from = EXCLUDED.coverage_from, coverage_to = EXCLUDED.coverage_to, note = EXCLUDED.note, updated_at = NOW()",
    [key, latest.from, latest.to, savedNote],
  );
  await client.query("DELETE FROM seo_geo_daily_coverage_spans WHERE source_key = $1", [key]);
  for (const sp of merged) {
    await client.query(
      "INSERT INTO seo_geo_daily_coverage_spans (source_key, coverage_from, coverage_to, updated_at) VALUES ($1, $2::date, $3::date, NOW())",
      [key, sp.from, sp.to],
    );
  }
}

const CHUNK = 2000;

function dedupe<T>(rows: T[], key: (r: T) => string): T[] {
  const m = new Map<string, T>();
  for (const r of rows) m.set(key(r), r);
  return [...m.values()];
}

export interface DailyWriteResult { days: number; pages: number; queries: number; ai_referrals: number }

/** Записывает присланные дни пакетами. Дни вне присланного покрытия не принимаются: это ошибка источника. */
export async function recordDaily(input: DailyInput): Promise<DailyWriteResult> {
  const client = await pool.connect() as unknown as Client & { release: () => void };
  const result: DailyWriteResult = { days: 0, pages: 0, queries: 0, ai_referrals: 0 };
  try {
    await client.query('BEGIN');
    const s = input.search;
    if (s) {
      const inCov = (d: string, c: { from: string; to: string }) => d >= c.from && d <= c.to;
      for (const r of s.days) if (!inCov(r.day, s.coverage)) throw new Error('день ' + r.day + ' вне покрытия ' + s.coverage.from + '–' + s.coverage.to);
      const days = dedupe(s.days, (r) => r.day);
      for (let i = 0; i < days.length; i += CHUNK) {
        const part = days.slice(i, i + CHUNK);
        await client.query(
          "INSERT INTO seo_geo_search_daily (engine, day, impressions, clicks, avg_position, source, updated_at)" +
          " SELECT $1, d::date, i, c, p, $6, NOW() FROM unnest($2::text[], $3::int[], $4::int[], $5::float8[]) AS t(d, i, c, p)" +
          " ON CONFLICT (engine, day) DO UPDATE SET impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks," +
          " avg_position = EXCLUDED.avg_position, source = EXCLUDED.source, updated_at = NOW()",
          [s.engine, part.map((r) => r.day), part.map((r) => r.impressions), part.map((r) => r.clicks), part.map((r) => r.avg_position), input.source],
        );
      }
      result.days = days.length;
      // Повторная выгрузка того же отрезка — источник истины: строки, которых в ней больше нет,
      // удаляются. У Google день без строки внутри покрытия читается как ноль показов.
      // Пустой список дней — пустой или некорректный ответ источника, а не «показов не было»:
      // сохранённые дни он не удаляет.
      if (days.length > 0) await client.query(
        "DELETE FROM seo_geo_search_daily WHERE engine = $1 AND day >= $2::date AND day <= $3::date AND NOT (to_char(day, 'YYYY-MM-DD') = ANY($4::text[]))",
        [s.engine, s.coverage.from, s.coverage.to, days.map((r) => r.day)],
      );
      // Пустая выгрузка дней не расширяет покрытие: иначе неизвестные дни Google внутри нового
      // покрытия читались бы как нули показов.
      if (days.length > 0) await upsertCoverage(client, s.engine, s.coverage, input.source);

      // Страницы и запросы покрываются по отдельности: если одна выгрузка не пришла, её покрытие не меняется.
      const dims: Array<[ItemDimension, 'pages' | 'queries', typeof s.pages, { from: string; to: string } | undefined]> = [
        ['page', 'pages', s.pages, s.pages_coverage ?? (s.pages !== undefined ? s.items_coverage : undefined)],
        ['query', 'queries', s.queries, s.queries_coverage ?? (s.queries !== undefined ? s.items_coverage : undefined)],
      ];
      for (const [dim, plural, rows, cov] of dims) {
        if (rows === undefined || !cov) continue;
        for (const r of rows) if (!inCov(r.day, cov)) throw new Error('день ' + r.day + ' вне покрытия строк ' + cov.from + '–' + cov.to);
        const uniq = dedupe(rows, (r) => r.day + '\u0000' + r.item);
        for (let i = 0; i < uniq.length; i += CHUNK) {
          const part = uniq.slice(i, i + CHUNK);
          await client.query(
            "INSERT INTO seo_geo_search_daily_items (engine, dimension, day, item, impressions, clicks, avg_position, updated_at)" +
            " SELECT $1, $2, d::date, it, i, c, p, NOW() FROM unnest($3::text[], $4::text[], $5::int[], $6::int[], $7::float8[]) AS t(d, it, i, c, p)" +
            " ON CONFLICT (engine, dimension, day, item) DO UPDATE SET impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks," +
            " avg_position = EXCLUDED.avg_position, updated_at = NOW()",
            [s.engine, dim, part.map((r) => r.day), part.map((r) => r.item), part.map((r) => r.impressions), part.map((r) => r.clicks), part.map((r) => r.avg_position)],
          );
        }
        result[plural] = uniq.length;
        // Пустая выгрузка страниц или запросов не стирает сохранённые строки.
        const partial = plural === 'pages' ? s.pages_partial === true : s.queries_partial === true;
        if (uniq.length > 0 && !partial && s.items_keep_missing !== true) await client.query(
          "DELETE FROM seo_geo_search_daily_items i WHERE i.engine = $1 AND i.dimension = $2 AND i.day >= $3::date AND i.day <= $4::date" +
          " AND NOT EXISTS (SELECT 1 FROM unnest($5::text[], $6::text[]) AS k(d, it) WHERE k.d = to_char(i.day, 'YYYY-MM-DD') AND k.it = i.item)",
          [s.engine, dim, cov.from, cov.to, uniq.map((r) => r.day), uniq.map((r) => r.item)],
        );
        // Пустая или частичная выгрузка не расширяет покрытие: пропущенные страницы и запросы
        // иначе выглядели бы как рост с нуля или падение до нуля.
        if (uniq.length > 0 && !partial) await upsertCoverage(client, s.engine + '_' + plural, cov, input.source, s.engine + '_items');
      }
    }
    const a = input.ai_referrals;
    if (a) {
      for (const r of a.rows) if (r.day < a.coverage.from || r.day > a.coverage.to) throw new Error('день ' + r.day + ' вне покрытия ' + a.coverage.from + '–' + a.coverage.to);
      const rows = dedupe(a.rows, (r) => r.day + '\u0000' + r.source);
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK);
        await client.query(
          "INSERT INTO seo_geo_ai_referrals_daily (day, source, visits, updated_at)" +
          " SELECT d::date, s, v, NOW() FROM unnest($1::text[], $2::text[], $3::int[]) AS t(d, s, v)" +
          " ON CONFLICT (day, source) DO UPDATE SET visits = EXCLUDED.visits, updated_at = NOW()",
          [part.map((r) => r.day), part.map((r) => r.source), part.map((r) => r.visits)],
        );
      }
      result.ai_referrals = rows.length;
      // Пустой ответ Метрики (нет строк переходов из ИИ) не стирает сохранённые переходы за период.
      if (rows.length > 0) await client.query(
        "DELETE FROM seo_geo_ai_referrals_daily a WHERE a.day >= $1::date AND a.day <= $2::date" +
        " AND NOT EXISTS (SELECT 1 FROM unnest($3::text[], $4::text[]) AS k(d, s) WHERE k.d = to_char(a.day, 'YYYY-MM-DD') AND k.s = a.source)",
        [a.coverage.from, a.coverage.to, rows.map((r) => r.day), rows.map((r) => r.source)],
      );
      // Метрика: пустой корректный ответ (массив data есть, переходов из ИИ в нём нет) — настоящий ноль,
      // поэтому покрытие расширяется, и дни без строк внутри него читаются как 0 переходов.
      // Сохранённые переходы пустой ответ при этом не удаляет. Некорректный ответ (нет массива data)
      // до записи не доходит: сборщик его не отправляет.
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

const iso = (col: string) => "to_char(" + col + ", 'YYYY-MM-DD')";

/**
 * Всё для сводки. Сырые строки страниц и запросов (десятки тысяч) в ответ не кладутся:
 * на сервере из них считаются списки растущих и падающих, браузер получает только их.
 */
export async function loadDailyStats(): Promise<DailyStats> {
  const [search, items, refs, coverage, spansQ] = await Promise.all([
    pool.query<DailySearchRow>("SELECT engine, " + iso('day') + " AS day, impressions, clicks, avg_position FROM seo_geo_search_daily ORDER BY engine, day"),
    pool.query<DailyItemRow>("SELECT engine, dimension, " + iso('day') + " AS day, item, impressions, clicks FROM seo_geo_search_daily_items WHERE day >= CURRENT_DATE - INTERVAL '400 days'"),
    pool.query<AiReferralRow>("SELECT " + iso('day') + " AS day, source, visits FROM seo_geo_ai_referrals_daily ORDER BY day, source"),
    pool.query<CoverageRow>("SELECT source_key, " + iso('coverage_from') + " AS coverage_from, " + iso('coverage_to') + " AS coverage_to, note FROM seo_geo_daily_coverage"),
    pool.query<{ source_key: string; coverage_from: string; coverage_to: string }>("SELECT source_key, " + iso('coverage_from') + " AS coverage_from, " + iso('coverage_to') + " AS coverage_to FROM seo_geo_daily_coverage_spans ORDER BY source_key, coverage_from"),
  ]);
  for (const row of coverage.rows) {
    const spans = spansQ.rows.filter((sp) => sp.source_key === row.source_key).map((sp) => ({ from: sp.coverage_from, to: sp.coverage_to }));
    if (spans.length > 1) row.spans = spans;
  }
  const base: DailyStats = { search: search.rows, items: items.rows, ai_referrals: refs.rows, coverage: coverage.rows, today: kamchatkaToday() };
  return { search: base.search, movers: compactMovers(buildMovers(base)), ai_referrals: base.ai_referrals, coverage: base.coverage, today: base.today };
}

export { mergeSpans };
export type { SearchEngineKey };
