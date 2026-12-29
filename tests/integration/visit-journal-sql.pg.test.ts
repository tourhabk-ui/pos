/**
 * Журнал заходов и выгрузка CSV — на настоящей схеме page_views (#4700).
 *
 * Мок pool.query этой поломки не видел: запрос не выполнялся, а обработчик
 * принимал любой успешный ответ мока за файл. На сервере выгрузка за 48 часов
 * отвечала 42702 (session_id без имени таблицы рядом с JOIN goals), запасной
 * запрос без меток — 42703 (алиасов time_utc в judged нет), вкладка «Люди» —
 * 08P01 (обработчик передаёт 4 параметра, текст ссылался только на $1..$3).
 *
 * Здесь судья — сервер. Строки выдуманные: ни IP, ни User-Agent, ни хэша
 * живого посетителя в тесте нет. Без KERNEL_PG_TEST_URL файл пропускается —
 * «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { AI_FAMILY_NAMES } from '@/lib/analytics/bot-detect';
import {
  EXPORT_SQL,
  EXPORT_SQL_NO_UTM,
  SUSPECTED_MIN_REPEATS,
  VISITS_IN_PERIOD_SQL,
  VISIT_LOG_COUNTS_SQL,
  visitLogSql,
  type VisitLogTab,
} from '@/lib/analytics/suspected-bot';
import { HEADERS, HEADERS_NO_UTM } from '@/app/api/admin/analytics/visits-export/route';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[visit-journal-sql.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'visit_journal_sql_test';
const HOURS = 48;
const LIMIT = 100;
const SECRET = 'not-a-visitor';
const HASH = 'probe-hash-repeat';

const TABS: VisitLogTab[] = ['people', 'suspected', 'ai', 'search', 'self'];

function sqlState(err: unknown): string {
  return typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : 'без кода';
}

function assertPrivate(fields: string[], rows: Record<string, unknown>[]): void {
  for (const forbidden of ['ip_hash', 'visitor_hash', 'user_agent', 'referrer']) {
    expect(fields, forbidden).not.toContain(forbidden);
  }
  for (const row of rows) {
    const blob = JSON.stringify(row);
    expect(blob).not.toContain(SECRET);
    expect(blob).not.toContain(HASH);
    expect(blob).not.toContain('probe-visitor-hash');
    if (typeof row.path === 'string') {
      expect(row.path).not.toContain('?');
      expect(row.path).not.toContain('#');
    }
    if (typeof row.referrer_host === 'string') {
      expect(row.referrer_host).toBe('example.test');
    }
  }
}

withPg('журнал заходов и CSV на схеме page_views', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    const { Pool } = await import('pg');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('DELETE FROM page_views');
    await pool.query(
      `INSERT INTO page_views (
         path, referrer, visitor_hash, session_id, from_path, dwell_ms,
         is_bot, is_not_found, device, client_beacon, ua_family, ip_hash,
         anomaly_bot, is_self, utm_source, utm_medium, utm_campaign, target_step
       ) VALUES
       ($1, $2, 'probe-visitor-hash', 'probe-human', NULL, 1500, false, false, 'mobile', true, 'browser', 'probe-hash-human', false, false, 'probe', 'cpc', 'spring', 'tour'),
       ('/probe-journal/request?token=' || $3, NULL, 'probe-visitor-hash', 'probe-human', '/probe-journal/tour', 800, false, false, 'mobile', true, 'browser', 'probe-hash-human', false, false, NULL, NULL, NULL, 'request'),
       ('/probe-journal/once', NULL, NULL, 'probe-once', NULL, NULL, false, false, 'desktop', true, 'browser', 'probe-hash-once', false, false, NULL, NULL, NULL, NULL),
       ('/probe-journal/rep-1', NULL, NULL, 'probe-rep-1', NULL, NULL, false, false, 'desktop', true, 'browser', $4, false, false, NULL, NULL, NULL, NULL),
       ('/probe-journal/rep-2', NULL, NULL, 'probe-rep-2', NULL, NULL, false, false, 'desktop', true, 'browser', $4, false, false, NULL, NULL, NULL, NULL),
       ('/probe-journal/rep-3', NULL, NULL, 'probe-rep-3', NULL, NULL, false, false, 'desktop', true, 'browser', $4, false, false, NULL, NULL, NULL, NULL),
       ('/probe-journal/self', NULL, NULL, 'probe-self', NULL, 400, false, false, 'desktop', true, 'browser', NULL, false, true, NULL, NULL, NULL, NULL),
       ('/probe-journal/ai', NULL, NULL, 'probe-ai', NULL, NULL, true, false, 'desktop', false, 'openai', NULL, false, false, NULL, NULL, NULL, NULL),
       ('/probe-journal/search', NULL, NULL, 'probe-search', NULL, NULL, true, false, 'desktop', false, 'google', NULL, false, false, NULL, NULL, NULL, NULL)`,
      [`/probe-journal/tour?token=${SECRET}#frag`, 'https://example.test/search?q=' + SECRET, SECRET, HASH],
    );
  }, 600_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('CSV выполняется и отдаёт те же колонки, без хэша и параметров адреса', async () => {
    const res = await pool.query<Record<string, unknown>>(EXPORT_SQL, [HOURS, SUSPECTED_MIN_REPEATS, LIMIT]);
    expect(res.fields.map((f) => f.name)).toEqual(Object.keys(HEADERS));
    expect(res.rows.length).toBe(9);
    assertPrivate(res.fields.map((f) => f.name), res.rows);

    const human = res.rows.find((r) => r.session_id === 'probe-human' && r.path === '/probe-journal/tour');
    expect(human?.referrer_host).toBe('example.test');
    expect(human?.suspected_bot).toBe(false);
    expect(human?.utm_source).toBe('probe');
    const steps = String(human?.visit_target ?? '').split('+').filter(Boolean).sort();
    expect(steps).toEqual(['request', 'tour']);

    const repeats = res.rows.filter((r) => String(r.session_id).startsWith('probe-rep-'));
    expect(repeats).toHaveLength(3);
    expect(repeats.every((r) => r.suspected_bot === true)).toBe(true);
    const once = res.rows.find((r) => r.session_id === 'probe-once');
    expect(once?.suspected_bot).toBe(false);
  });

  it('запасной запрос без меток тоже выполняется на полной схеме', async () => {
    const res = await pool.query<Record<string, unknown>>(EXPORT_SQL_NO_UTM, [HOURS, SUSPECTED_MIN_REPEATS, LIMIT]);
    expect(res.fields.map((f) => f.name)).toEqual(Object.keys(HEADERS_NO_UTM));
    expect(res.rows).toHaveLength(9);
    assertPrivate(res.fields.map((f) => f.name), res.rows);
    expect(res.rows.filter((r) => r.suspected_bot === true)).toHaveLength(3);
  });

  it('каждая вкладка журнала принимает четыре параметра, включая «Люди»', async () => {
    const params = [HOURS, SUSPECTED_MIN_REPEATS, LIMIT, AI_FAMILY_NAMES];
    const byTab = new Map<VisitLogTab, Record<string, unknown>[]>();
    for (const tab of TABS) {
      const res = await pool.query<Record<string, unknown>>(visitLogSql(tab, false, false, true), params);
      expect(res.fields.map((f) => f.name)).not.toContain('ip_hash');
      assertPrivate(res.fields.map((f) => f.name), res.rows);
      byTab.set(tab, res.rows);
    }
    expect(byTab.get('people')?.map((r) => r.session_id).sort()).toEqual(['probe-human', 'probe-human', 'probe-once']);
    expect(byTab.get('suspected')?.map((r) => r.session_id).sort()).toEqual(['probe-rep-1', 'probe-rep-2', 'probe-rep-3']);
    expect(byTab.get('ai')?.map((r) => r.ua_family)).toEqual(['openai']);
    expect(byTab.get('search')?.map((r) => r.ua_family)).toEqual(['google']);
    expect(byTab.get('self')?.map((r) => r.session_id)).toEqual(['probe-self']);

    const counts = await pool.query<Record<string, number>>(VISIT_LOG_COUNTS_SQL, [HOURS, SUSPECTED_MIN_REPEATS, AI_FAMILY_NAMES]);
    expect(counts.rows[0]).toEqual({ people: 3, suspected: 3, ai: 1, search: 1, self: 1 });

    const filtered = await pool.query(visitLogSql('people', true, true, true), params);
    expect(filtered.rows).toHaveLength(0);
    const withUtm = await pool.query(visitLogSql('people', true, false, true), params);
    expect(withUtm.rows).toHaveLength(1);
    expect(withUtm.rows[0].session_id).toBe('probe-human');
  });

  it('без колонок меток полный запрос даёт 42703, запасной и вкладка «Люди» живы', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE page_views DROP COLUMN utm_source, DROP COLUMN utm_medium, DROP COLUMN utm_campaign, DROP COLUMN target_step');
      // Ошибка запроса рвёт транзакцию (25P02). Точка сохранения — чтобы следом
      // исполнить запасной запрос, а не увидеть только обрыв транзакции.
      await client.query('SAVEPOINT before_full');
      let code = 'нет';
      try {
        await client.query(EXPORT_SQL, [HOURS, SUSPECTED_MIN_REPEATS, LIMIT]);
      } catch (e) {
        code = sqlState(e);
        await client.query('ROLLBACK TO SAVEPOINT before_full');
      }
      expect(code).toBe('42703');

      const csv = await client.query<Record<string, unknown>>(EXPORT_SQL_NO_UTM, [HOURS, SUSPECTED_MIN_REPEATS, LIMIT]);
      expect(csv.fields.map((f) => f.name)).toEqual(Object.keys(HEADERS_NO_UTM));
      expect(csv.rows.filter((r) => r.suspected_bot === true)).toHaveLength(3);
      assertPrivate(csv.fields.map((f) => f.name), csv.rows);

      const from = new Date(Date.now() - 3_600_000); const to = new Date(Date.now() + 3_600_000);
      const digest = await client.query<Record<string, number>>(VISITS_IN_PERIOD_SQL, [HOURS, SUSPECTED_MIN_REPEATS, from, to]);
      expect(digest.rows[0]?.people).toBe(1);

      const people = await client.query(
        visitLogSql('people', true, false, false),
        [HOURS, SUSPECTED_MIN_REPEATS, LIMIT, AI_FAMILY_NAMES],
      );
      expect(people.rows.map((r) => r.session_id).sort()).toEqual(['probe-human', 'probe-human', 'probe-once']);
      await client.query('ROLLBACK');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('серия, проверочный 404 и живой гость размечаются на сервере', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO page_views (
           path, referrer, session_id, from_path, dwell_ms,
           is_bot, is_not_found, device, client_beacon, ua_family, ip_hash,
           anomaly_bot, is_self, utm_source
         ) VALUES
         ('/synthetic/place-a', NULL, 'mark-series-1', '/synthetic/catalog', 8000, false, false, 'desktop', true, 'browser', 'series-addr', false, false, NULL),
         ('/synthetic/place-a', NULL, 'mark-series-2', '/synthetic/catalog', 8000, false, false, 'mobile', true, 'browser', 'series-addr', false, false, NULL),
         ('/synthetic/place-a', NULL, 'mark-series-3', '/synthetic/catalog', 12000, false, false, 'desktop', true, 'browser', 'series-addr', false, false, NULL),
         ('/synthetic/place-long', NULL, 'mark-long-1', NULL, 120000, false, false, 'desktop', true, 'browser', 'long-addr', false, false, NULL),
         ('/synthetic/place-long', NULL, 'mark-long-2', NULL, 120000, false, false, 'desktop', true, 'browser', 'long-addr', false, false, NULL),
         ('/synthetic/place-long', NULL, 'mark-long-3', NULL, 90000, false, false, 'desktop', true, 'browser', 'long-addr', false, false, NULL),
         ('/.well-known/probe-extra', NULL, 'mark-probe-well', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/mcp)', NULL, 'mark-probe-mcp', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/:path', NULL, 'mark-probe-colon', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/trip/' || $1, NULL, 'mark-probe-template', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/a2a', NULL, 'mark-probe-a2a', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/sitemaps.xml', NULL, 'mark-probe-xml', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, false, NULL),
         ('/synthetic/from-search', 'https://yandex.ru/search?text=kamchatka', 'mark-search', NULL, 4000, false, false, 'mobile', true, 'browser', 'search-addr', false, false, NULL),
         ('/synthetic/multi-a', NULL, 'mark-multi', NULL, 2000, false, false, 'mobile', true, 'browser', 'multi-addr', false, false, NULL),
         ('/synthetic/multi-b', NULL, 'mark-multi', '/synthetic/multi-a', 3000, false, false, 'mobile', true, 'browser', 'multi-addr', false, false, NULL),
         ('/synthetic/places/no-such', NULL, 'mark-human-404', NULL, NULL, false, true, 'mobile', true, 'browser', 'human-404-addr', false, false, NULL),
         ('/synthetic/routes/old-slug', NULL, 'mark-route-404', NULL, NULL, false, true, 'mobile', true, 'browser', 'route-404-addr', false, false, NULL),
         ('/', NULL, 'mark-home', NULL, 6000, false, false, 'desktop', true, 'browser', 'home-addr', false, false, NULL),
         ('/synthetic/place-dzen', NULL, 'mark-dzen-1', NULL, 5000, false, false, 'desktop', true, 'browser', 'dzen-addr', false, false, 'dzen'),
         ('/synthetic/place-dzen', NULL, 'mark-dzen-2', NULL, 5000, false, false, 'desktop', true, 'browser', 'dzen-addr', false, false, 'dzen'),
         ('/synthetic/place-dzen', NULL, 'mark-dzen-3', NULL, 5000, false, false, 'desktop', true, 'browser', 'dzen-addr', false, false, 'dzen'),
         ('/a2a', NULL, 'mark-self-probe', NULL, NULL, false, true, 'desktop', true, 'browser', NULL, false, true, NULL),
         ('/synthetic/place-twice', NULL, 'mark-twice-1', NULL, 4000, false, false, 'desktop', true, 'browser', 'twice-addr', false, false, NULL),
         ('/synthetic/place-twice', NULL, 'mark-twice-2', NULL, 4000, false, false, 'desktop', true, 'browser', 'twice-addr', false, false, NULL),
         ('/synthetic/place-reload', NULL, 'mark-reload', NULL, 4000, false, false, 'mobile', true, 'browser', 'reload-addr', false, false, NULL),
         ('/synthetic/place-reload', NULL, 'mark-reload', NULL, 4000, false, false, 'mobile', true, 'browser', 'reload-addr', false, false, NULL),
         ('/synthetic/place-reload', NULL, 'mark-reload', NULL, 4000, false, false, 'mobile', true, 'browser', 'reload-addr', false, false, NULL),
         ('/synthetic/places/avacha)', NULL, 'mark-broken-link', NULL, NULL, false, true, 'mobile', true, 'browser', NULL, false, false, NULL),
         ('/synthetic/places/...', NULL, 'mark-cut-link', NULL, NULL, false, true, 'mobile', true, 'browser', NULL, false, false, NULL),
         ('/synthetic/place-mix', NULL, 'mark-mix-dzen', NULL, 5000, false, false, 'mobile', true, 'browser', 'mix-addr', false, false, 'dzen'),
         ('/synthetic/place-mix', NULL, 'mark-mix-1', NULL, 5000, false, false, 'mobile', true, 'browser', 'mix-addr', false, false, NULL),
         ('/synthetic/place-mix', NULL, 'mark-mix-2', NULL, 5000, false, false, 'mobile', true, 'browser', 'mix-addr', false, false, NULL),
         ('/synthetic/place-a', 'https://yandex.ru/search?text=x', 'mark-search-reload', NULL, 3000, false, false, 'mobile', true, 'browser', 'series-addr', false, false, NULL),
         ('/synthetic/place-a', 'https://example.test/synthetic/place-a', 'mark-search-reload', NULL, 3000, false, false, 'mobile', true, 'browser', 'series-addr', false, false, NULL),
         ('/synthetic/places/avacha...', NULL, 'mark-broken-dots', NULL, NULL, false, true, 'mobile', true, 'browser', NULL, false, false, NULL),
         ('/mcp)', 'https://www.google.com/search?q=vedar', 'mark-probe-search', NULL, NULL, false, true, 'mobile', true, 'browser', 'probe-search-addr', false, false, NULL)`,
        ['${token}'],
      );

      const csv = await client.query<Record<string, unknown>>(EXPORT_SQL, [HOURS, SUSPECTED_MIN_REPEATS, LIMIT]);
      const bySession = (id: string) => csv.rows.filter((r) => r.session_id === id);
      expect(csv.fields.map((f) => f.name)).toEqual(Object.keys(HEADERS));
      expect(JSON.stringify(csv.rows)).not.toContain('series-addr');

      expect(bySession('mark-series-1').every((r) => r.suspected_bot === true)).toBe(true);
      expect(bySession('mark-long-1').every((r) => r.suspected_bot === false)).toBe(true);
      for (const id of ['mark-probe-well', 'mark-probe-mcp', 'mark-probe-colon', 'mark-probe-template', 'mark-probe-a2a', 'mark-probe-xml']) {
        expect(bySession(id)[0]?.suspected_bot, id).toBe(true);
      }
      expect(bySession('mark-probe-template')[0]?.path).toBe('/trip/${token}');
      for (const id of ['mark-search', 'mark-multi', 'mark-human-404', 'mark-route-404', 'mark-home', 'mark-dzen-1', 'mark-twice-1', 'mark-probe-search', 'mark-reload', 'mark-broken-link', 'mark-broken-dots', 'mark-cut-link', 'mark-mix-1', 'mark-mix-2', 'mark-search-reload']) {
        expect(bySession(id).every((r) => r.suspected_bot === false), id).toBe(true);
      }

      const params = [HOURS, SUSPECTED_MIN_REPEATS, LIMIT, AI_FAMILY_NAMES];
      const people = await client.query<Record<string, unknown>>(visitLogSql('people', false, false, true), params);
      const suspected = await client.query<Record<string, unknown>>(visitLogSql('suspected', false, false, true), params);
      const peopleIds = people.rows.map((r) => r.session_id);
      const suspectedIds = suspected.rows.map((r) => r.session_id);
      expect(peopleIds).toContain('mark-search');
      expect(peopleIds).toContain('mark-human-404');
      expect(peopleIds).toContain('mark-home');
      expect(peopleIds).not.toContain('mark-series-1');
      expect(suspectedIds).toContain('mark-series-1');
      expect(suspectedIds).toContain('mark-probe-well');
      const seriesRow = suspected.rows.find((r) => r.session_id === 'mark-series-1');
      expect(seriesRow?.suspected_reason).toBe('series');
      const probeRow = suspected.rows.find((r) => r.session_id === 'mark-probe-well');
      expect(probeRow?.suspected_reason).toBe('probe');
      expect(people.fields.map((f) => f.name)).not.toContain('ip_hash');
      expect(suspectedIds).not.toContain('mark-self-probe');

      // Число на вкладке и сама вкладка — одно правило.
      const counts = await client.query<Record<string, number>>(VISIT_LOG_COUNTS_SQL, [HOURS, SUSPECTED_MIN_REPEATS, AI_FAMILY_NAMES]);
      expect(counts.rows[0]?.people).toBe(people.rows.length);
      expect(counts.rows[0]?.suspected).toBe(suspected.rows.length);

      // Утренний дайджест судит теми же словами: серия — роботы, переход из Дзена — люди.
      await client.query(`UPDATE page_views SET visitor_hash = session_id WHERE session_id LIKE 'mark-%'`);
      const now = await client.query<{ from: Date; to: Date }>(`SELECT NOW() - INTERVAL '1 hour' AS from, NOW() + INTERVAL '1 hour' AS to`);
      const digest = await client.query<Record<string, number>>(VISITS_IN_PERIOD_SQL, [HOURS, SUSPECTED_MIN_REPEATS, now.rows[0]!.from, now.rows[0]!.to]);
      const humans = new Set(people.rows.map((r) => String(r.session_id)).filter((id) => id.startsWith('mark-')));
      expect(humans.has('mark-dzen-1')).toBe(true);
      // Ещё один человек — строка первой сцены с её собственным отпечатком.
      expect(digest.rows[0]?.people).toBe(humans.size + 1);

      await client.query('ROLLBACK');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });
});
