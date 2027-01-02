/**
 * Сбой и отказ MCP — на настоящем PostgreSQL (владелец 08.10, панель MCP).
 *
 * Колонка «Ошибок» складывала падения инструментов с отказами по входу: из 36
 * внешних ошибок месяца сбоем после 04.10 не было ни одной, а get_place_info
 * горел красными «16». Теперь срез панели и перепись считают раздельно, и
 * вопросы здесь — серверные, мок ответил бы на любой SQL:
 *
 *  - строка без рода (`error_kind IS NULL`) — сбой, а не отказ: `NULL = ANY`
 *    даёт NULL, и неосторожный FILTER потерял бы её из обоих счётов;
 *  - сбой раньше первой строки `refused` — смесь (до #2191 отказ писался
 *    сбоем), позже — чистый сбой;
 *  - по дням сбои и отказы в сумме равны ошибкам — ни одна строка не выпала
 *    и не посчитана дважды;
 *  - перепись раскладывает внешние ошибки по клиенту, а проверки (смоук) в
 *    неё не попадают;
 *  - язык запроса в SQL — тот же, что судит detectQueryLang (#4483).
 *
 * Вторая часть файла — заметки Кузьмича только с источником (#3514); там же,
 * на той же таблице, память канала разведки (аудит 23.11).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';

const holder = vi.hoisted(() => ({ pool: null as null | { query: (sql: string, params?: unknown[]) => Promise<unknown> } }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => holder.pool!.query(sql, params) },
}));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));

import { GET as panelGet } from '@/app/api/admin/analytics/mcp/route';
import { CUT_WINDOW_MS, logRateLimited } from '@/lib/mcp/call-log';
import { GET as censusGet } from '@/app/api/cron/mcp-census/route';
import { sweepPendingRequests } from '@/lib/mcp/pending-request';
import { detectQueryLang, queryLangSql } from '@/lib/mcp/query-lang';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { KUZMICH_KNOWLEDGE_SCOPE_SQL } from '@/lib/kuzmich/knowledge-scope';
import { placeInfoForKuzmich } from '@/lib/kuzmich/place-info-tool';
import { getGuardianContextDetailed } from '@/lib/kuzmich/guardian-context';
import { resolvePlaceCoords } from '@/lib/kuzmich/weather-tool';
import { loadStayFacts, searchAccommodationsForKuzmich } from '@/lib/kuzmich/accommodation-search';
import { searchGearForKuzmich } from '@/lib/kuzmich/gear-search';
import { recentPublishedDigests } from '@/lib/agents/scout-digest';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

const TEST_DB = 'mcp_failure_refusal_test';

if (!PG_URL) {
  console.warn('[mcp-failure-refusal] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

/**
 * h1 — внешний клиент, h2 — смоук деплоя (проверка, в срез не входит).
 * Первая строка `refused` — 7 дней назад: сбой 10 дней назад — смесь,
 * сбой 5 дней назад — чистый.
 */
const SEED = `
INSERT INTO mcp_clients (caller_hash, day, client_name)
  SELECT 'h1', (NOW() - (d || ' days')::interval)::date, 'trip-planner' FROM generate_series(0, 12) d;
INSERT INTO mcp_clients (caller_hash, day, client_name)
  SELECT 'h2', (NOW() - (d || ' days')::interval)::date, 'vedar-deploy-smoke' FROM generate_series(0, 12) d;
INSERT INTO mcp_tool_calls (tool, ok, error_kind, caller_hash, created_at, error_code, arg_key) VALUES
  ('get_place_info',   TRUE,  NULL,           'h1', NOW() - interval '1 day',   NULL,                 'name'),
  ('get_place_info',   FALSE, 'refused',      'h1', NOW() - interval '1 day',   'invalid_args:empty', NULL),
  ('get_place_info',   FALSE, 'execution',    'h1', NOW() - interval '5 days',  'pg:28P01',           'name'),
  ('get_tour_details', FALSE, 'execution',    'h1', NOW() - interval '10 days', NULL,                 NULL),
  ('get_tour_details', FALSE, 'refused',      'h1', NOW() - interval '7 days',  NULL,                 NULL),
  ('get_place_info',   FALSE, 'execution',    'h2', NOW() - interval '2 days',  'tool_failed',        'name'),
  ('unknown',          FALSE, 'unknown_tool', 'h1', NOW() - interval '2 days',  'unknown_tool',       NULL),
  ('get_weather',      FALSE, NULL,           'h1', NOW() - interval '3 days',  NULL,                 NULL);
`;

interface ToolRow { tool: string; calls_30d: number; errors_30d: number; failures_30d: number; failures_unsplit_30d: number; refusals_30d: number }
interface DayRow { errors: number; failures: number; refusals: number }

withPg('сбой и отказ MCP на настоящем PostgreSQL', () => {
  let pool: Pool;

  beforeAll(async () => {
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);

    pool = new Pool({ connectionString: dbUrl, max: 2 });
    // Сид не глушится: молчаливый отказ вставки сделал бы проверку счёта
    // проверкой пустоты.
    await pool.query(SEED);
    holder.pool = pool;
    process.env.CRON_SECRET = 'mcp-failure-refusal-secret';
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    await bootstrap.query(`DROP DATABASE IF EXISTS ${TEST_DB}`);
    await bootstrap.end();
  });

  it('панель: сбои и отказы по инструменту раздельно, смесь до первого refused названа', async () => {
    const res = await panelGet(new NextRequest('http://localhost/api/admin/analytics/mcp'));
    expect(res.status).toBe(200);
    const json = await res.json() as { by_tool_30d: ToolRow[]; daily_30d: DayRow[]; origins_30d: { refused_since: string | null } };
    const by = Object.fromEntries(json.by_tool_30d.map((r) => [r.tool, r]));

    // Смоук (h2) не входит: у get_place_info три внешних вызова, сбой один.
    expect(by.get_place_info).toMatchObject({ calls_30d: 3, errors_30d: 2, failures_30d: 1, failures_unsplit_30d: 0, refusals_30d: 1 });
    // Сбой за три дня до первого refused — смесь.
    expect(by.get_tour_details).toMatchObject({ errors_30d: 2, failures_30d: 1, failures_unsplit_30d: 1, refusals_30d: 1 });
    // Строка без рода — сбой, а не потерянная.
    expect(by.get_weather).toMatchObject({ errors_30d: 1, failures_30d: 1, refusals_30d: 0 });
    expect(by.unknown).toMatchObject({ failures_30d: 0, refusals_30d: 1 });

    expect(json.daily_30d).toHaveLength(30);
    expect(json.daily_30d.every((d) => d.failures + d.refusals === d.errors)).toBe(true);
    expect(json.daily_30d.reduce((a, d) => a + d.failures, 0)).toBe(3);
    expect(json.daily_30d.reduce((a, d) => a + d.refusals, 0)).toBe(3);

    expect(json.origins_30d.refused_since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('перепись: внешние ошибки по клиенту, проверки не входят; refused_since в отметках', async () => {
    const res = await censusGet(new NextRequest('http://localhost/api/cron/mcp-census?days=30', {
      headers: { authorization: 'Bearer mcp-failure-refusal-secret' },
    }));
    const json = await res.json() as {
      ok: boolean; failed_measures: unknown[];
      errors_by_client_external: Array<{ client: string; tool: string; error_code: string | null; n: number }>;
      marks: { refused_since: string | null };
    };
    expect(json.failed_measures).toEqual([]);
    expect(json.ok).toBe(true);
    expect(json.errors_by_client_external.length).toBeGreaterThan(0);
    expect(json.errors_by_client_external.every((r) => r.client === 'trip-planner')).toBe(true);
    expect(json.errors_by_client_external.find((r) => r.error_code === 'invalid_args:empty')).toMatchObject({ tool: 'get_place_info', n: 1 });
    expect(json.marks.refused_since).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('язык запроса: SQL судит так же, как detectQueryLang; проверки и пустые аргументы долю не портят', async () => {
    const texts = ['火山', '勘察加 Mutnovsky', 'Мутновский', 'Ё', 'ё', 'Толбачик tour', 'Mutnovsky', 'BEAR', '62', '2027-07-01 — 5', '〇', '한국'];
    const { rows } = await pool.query<{ t: string; lang: string }>(`SELECT t, ${queryLangSql('t')} AS lang FROM UNNEST($1::text[]) AS t`, [texts]);
    expect(rows).toEqual(texts.map((t) => ({ t, lang: detectQueryLang(t) })));

    const census = async () => {
      const res = await censusGet(new NextRequest('http://localhost/api/cron/mcp-census?days=30', { headers: { authorization: 'Bearer mcp-failure-refusal-secret' } }));
      const json = await res.json() as { failed_measures: unknown[]; query_langs_external: Array<{ lang: string; calls: number; caller_days: number }> };
      expect(json.failed_measures).toEqual([]);
      return Object.fromEntries(json.query_langs_external.map((r) => [r.lang, r.calls]));
    };
    const slugs = await pool.query<{ lang: string }>(`SELECT ${queryLangSql('t')} AS lang FROM UNNEST(ARRAY['tour:62', 'tour:62; tour:70', 'avacha-5', 'Avacha Bay', 'Petropavlovsk-Kamchatsky', '4 day trek', '[скрыто]', ' ']) AS t`);
    expect(slugs.rows.map((r) => r.lang)).toEqual(['no_text', 'no_text', 'no_text', 'en', 'en', 'en', 'no_text', 'no_text']);
    const before = await census();
    expect(Object.keys(before)).toEqual(['no_text']);
    // Три строки внешнего клиента по-китайски, по одной по-русски и по-английски;
    // скрытое значение, номер записи у fetch и смоук (h2) — не язык. Имя
    // аргумента не решает: название под чужим именем (title) тоже считается.
    await pool.query(`INSERT INTO mcp_tool_calls (tool, ok, caller_hash, arg_key, arg_value) VALUES
      ('get_place_info', TRUE, 'h1', 'name', '火山'), ('get_tours', TRUE, 'h1', 'query', '观熊'), ('get_tours', TRUE, 'h1', 'query', 'медведи'),
      ('fetch', TRUE, 'h1', 'id', 'cmabcdef'), ('get_place_info', TRUE, 'h1', 'title', '阿瓦恰火山'),
      ('get_tours', TRUE, 'h1', 'query', 'bears'), ('get_tour_details', TRUE, 'h1', 'tour', '62'), ('get_tours', TRUE, 'h1', 'query', '[скрыто]'),
      ('get_tours', TRUE, 'h2', 'query', '火山')`);
    expect(await census()).toEqual({ no_text: before.no_text! + 2, zh: 3, ru: 1, en: 1, other: 1 });
  });
});

/**
 * ── Вторая часть файла: заметки Кузьмича (#3514) ──
 *
 * Здесь, а не отдельным файлом: число pg-файлов держит сторож
 * pg-tests-run-in-ci, а файл должен быть на шаблоне прода
 * (pg-tests-use-real-schema). Своя база, тот же мок пула приложения.
 *
 * Заметки Кузьмича о местах уходят к человеку только с источником (#3514,
 * слово владельца 19.11 «1 поменять ответ из источников»).
 *
 * Мир теста — настоящие файлы миграций: 141 (place/faq/transport без
 * источника), 669 (двадцать «традиционных знаний» с пометкой seed_indigenous),
 * 1377 (расстояния сверены) и 1462 (две записи переписаны фактами из
 * источника). Снимок схемы данных не несёт, поэтому записи 141 и 669 здесь
 * заводит их собственный SQL, а не подложенные строки.
 *
 * Судятся не тексты запросов, а то, что получает человек: область на
 * настоящем PostgreSQL, справка о месте (get_place_info) и ответ стража
 * (get_guardian_context) — вызовом.
 */
const SOURCED_TEST_DB = 'kuzmich_knowledge_sourced_test';
const migrationFile = (name: string) => readFileSync(join(process.cwd(), 'migrations', name), 'utf-8');

withPg('заметки Кузьмича — только с источником (#3514)', () => {
  let pool: Pool;

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, SOURCED_TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    holder.pool = pool;
    await pool.query(`DELETE FROM agent_knowledge`);
    for (const f of [
      '141_kuzmich_agent_knowledge.sql',
      '669_indigenous_knowledge_seed.sql',
      '1377_kuzmich_knowledge_distances.sql',
    ]) {
      await pool.query(migrationFile(f));
    }
  });

  afterAll(async () => {
    await pool?.end();
    if (PG_URL) await dropTestDatabase(PG_URL, SOURCED_TEST_DB);
  });

  const scoped = async () => (await pool.query<{ slug: string }>(
    `SELECT slug FROM agent_knowledge WHERE ${KUZMICH_KNOWLEDGE_SCOPE_SQL} ORDER BY slug`,
  )).rows.map((r) => r.slug);

  it('до 1462: в базе 30 курируемых записей, и ни одна не проходит — у них нет источника', async () => {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM agent_knowledge
        WHERE agent_id = 'kuzmich' AND type IN ('place', 'faq', 'transport', 'indigenous')`,
    );
    expect(rows[0].n).toBe(30);
    expect(await scoped()).toEqual([]);
  });

  it('пометка «seed_indigenous» и адрес без схемы источником не считаются; роды из разговоров не проходят и с адресом', async () => {
    await pool.query(
      `INSERT INTO agent_knowledge (slug, type, title, compiled_truth, agent_id, metadata) VALUES
         ('t-no-scheme', 'place', 'Тест без схемы', 'текст', 'kuzmich', '{"source_url":"paratunka-sp.ru"}'),
         ('t-blank', 'place', 'Тест пустой', 'текст', 'kuzmich', '{"source_url":"   "}'),
         ('t-with-space', 'place', 'Тест пробел', 'текст', 'kuzmich', '{"source_url":"https://a.ru/ b"}'),
         ('t-ok-other-agent', 'place', 'Тест чужой агент', 'текст', 'scout', '{"source_url":"https://a.ru/x"}'),
         ('t-ok-search', 'search_result', 'Тест поиск', 'текст', 'kuzmich', '{"source_url":"https://a.ru/x"}'),
         ('t-ok-outcome', 'outcome', 'Тест оценка', 'Вопрос: реплика человека', 'kuzmich', '{"source_url":"https://a.ru/x"}')`,
    );
    expect(await scoped()).toEqual([]);
    await pool.query(`DELETE FROM agent_knowledge WHERE slug LIKE 't-%'`);
  });

  it('1462 переписывает две записи фактами из источника, остальные 28 не трогает', async () => {
    const before = await pool.query<{ slug: string; compiled_truth: string }>(
      `SELECT slug, compiled_truth FROM agent_knowledge ORDER BY slug`,
    );
    await pool.query(migrationFile('1462_kuzmich_notes_sourced.sql'));
    expect(await scoped()).toEqual(['malkinskie-springs', 'paratunka-thermal']);

    const after = await pool.query<{ slug: string; compiled_truth: string; metadata: Record<string, unknown> }>(
      `SELECT slug, compiled_truth, metadata FROM agent_knowledge ORDER BY slug`,
    );
    const was = new Map(before.rows.map((r) => [r.slug, r.compiled_truth]));
    for (const r of after.rows) {
      if (r.slug === 'paratunka-thermal' || r.slug === 'malkinskie-springs') {
        // Прежний текст сохранён — вернуть можно по одной записи.
        expect(r.metadata.withdrawn_truth).toBe(was.get(r.slug));
        // Ни цены, ни автобуса: в источниках 1377 их не сверяли.
        expect(r.compiled_truth).not.toMatch(/автобус|р\.|₽|руб/);
      } else {
        expect(r.compiled_truth, r.slug).toBe(was.get(r.slug));
      }
    }
    const paratunka = after.rows.find((r) => r.slug === 'paratunka-thermal');
    expect(paratunka?.compiled_truth).toContain('60 км');
    expect(paratunka?.compiled_truth).toContain('paratunka-sp.ru');

    // Повтор миграции ничего не меняет: withdrawn_truth не затирается новым текстом.
    await pool.query(migrationFile('1462_kuzmich_notes_sourced.sql'));
    const again = await pool.query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM agent_knowledge WHERE slug = 'paratunka-thermal'`,
    );
    expect(again.rows[0].metadata.withdrawn_truth).toBe(was.get('paratunka-thermal'));
  });

  it('1464 снимает «по прямой 120 км» с заметки о Малки и больше ничего не трогает', async () => {
    const read = async () => new Map((await pool.query<{ slug: string; compiled_truth: string; metadata: Record<string, unknown> }>(
      `SELECT slug, compiled_truth, metadata FROM agent_knowledge ORDER BY slug`,
    )).rows.map((r) => [r.slug, r]));
    const before = await read();
    expect(before.get('malkinskie-springs')?.compiled_truth).toContain('по прямой — 120 км');

    await pool.query(migrationFile('1464_kuzmich_malki_no_straight_line.sql'));
    const after = await read();
    const malki = after.get('malkinskie-springs');
    expect(malki?.compiled_truth).toBe(
      'Малкинские горячие источники — у посёлка Малки, около 130 км от Петропавловска-Камчатского '
      + 'по трассе на Мильково, источники в 4 км от трассы (источники: topkam.ru, kamchatskiytour.ru, '
      + 'nextroute.ru, Википедия «Малки (Камчатский край)»).',
    );
    // Прежний текст 141 по-прежнему восстановим, источник на месте.
    expect(malki?.metadata.withdrawn_truth).toBe(before.get('malkinskie-springs')?.metadata.withdrawn_truth);
    expect(malki?.metadata.source_url).toBe(before.get('malkinskie-springs')?.metadata.source_url);
    for (const [slug, r] of after) {
      if (slug === 'malkinskie-springs') continue;
      expect(r.compiled_truth, slug).toBe(before.get(slug)?.compiled_truth);
      expect(r.metadata, slug).toEqual(before.get(slug)?.metadata);
    }
    expect(await scoped()).toEqual(['malkinskie-springs', 'paratunka-thermal']);

    // Повтор ничего не меняет.
    await pool.query(migrationFile('1464_kuzmich_malki_no_straight_line.sql'));
    expect((await read()).get('malkinskie-springs')?.compiled_truth).toBe(malki?.compiled_truth);
  });

  it('get_place_info: о Курильском озере — ни «Камбальным», ни цены вертолёта; о Паратунке — заметка с источником', async () => {
    const kuril = await placeInfoForKuzmich('Курильское озеро');
    expect(kuril ?? '').not.toContain('Камбальным');
    expect(kuril ?? '').not.toContain('Заметка Кузьмича');
    expect(kuril ?? '').not.toContain('25 000');

    const paratunka = await placeInfoForKuzmich('Паратунка');
    expect(paratunka).toContain('Заметка Кузьмича «Паратунка — сколько ехать от Петропавловска»');
    expect(paratunka).toContain('paratunka-sp.ru');
    expect(paratunka).not.toContain('№111');
  });

  it('get_guardian_context: без «традиционных знаний» без источника; с источником — заметка в ответе', async () => {
    const koryak = await getGuardianContextDetailed('Корякский вулкан');
    expect(koryak.text).not.toContain('Кухх');
    expect(koryak.text).not.toContain('[Традиционные знания]');

    const malki = await getGuardianContextDetailed('Малкинские источники');
    expect(malki.text).toContain('130 км');
    expect(malki.text).toContain('topkam.ru');
    expect(malki.text).not.toContain('3000');
    expect(malki.text).not.toContain('120 км');
  });

  // 25.12: get_place_info на «Мёртвый лес» отвечал «места нет в справочнике» —
  // запись названа через «е», а ILIKE «ё» и «е» не равняет. Здесь инструменты
  // ИСПОЛНЯЮТСЯ на настоящей базе в обе стороны: «ё» в записи и «ё» в вопросе.
  it('«ё» и «е» — одна буква: место, псевдоним, тревога о месте и погода находятся в любом написании', async () => {
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('yo-e-in-base', 'Пробный Мертвый Бор', 55.83, 160.33, 'forest', TRUE),
         ('yo-yo-in-base', 'Пробная Озёрная Падь', 53.10, 158.40, 'lake', TRUE),
         ('yo-alias', 'Пробный Кордон Дальний', 53.20, 158.50, 'other', TRUE)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(`INSERT INTO place_aliases (place_id, alias) VALUES ('yo-alias', 'Пробный Тёплый Ключ')`);
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id)
       VALUES ('weather', 2, $1, $2, ARRAY[]::text[], (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://example.test/yo', 'yo-alert-1')`,
      ['Пробная Озерная Падь: подход закрыт', 'Сводка пишет название через «е».'],
    );
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id)
       VALUES ('weather', 2, $1, $2, ARRAY[]::text[], (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://example.test/yo2', 'yo-alert-2')`,
      ['Пробный Мёртвый Бор: тропа размыта', 'Сводка пишет название через «ё».'],
    );
    await pool.query(
      `INSERT INTO agent_knowledge (slug, type, title, compiled_truth, agent_id, metadata) VALUES
         ('yo-note-yo', 'place', 'Пробная Озёрная Падь — подъезд', 'Проба заметки: подъезд грунтовый.', 'kuzmich', '{"source_url":"https://example.test/yo-note"}'),
         ('yo-note-ye', 'place', 'Пробный Мертвый Бор — стоянка', 'Проба заметки: стоянка у кордона.', 'kuzmich', '{"source_url":"https://example.test/yo-note2"}')`,
    );

    // Запись через «е», вопрос через «ё» — случай 25.12.
    expect(await placeInfoForKuzmich('Пробный Мёртвый Бор')).toContain('Пробный Мертвый Бор');
    // Запись через «ё», вопрос через «е».
    expect(await placeInfoForKuzmich('Пробная Озерная Падь')).toContain('Пробная Озёрная Падь');
    // Псевдоним через «ё», вопрос через «е».
    expect(await placeInfoForKuzmich('Пробный Теплый Ключ')).toContain('Пробный Кордон Дальний');
    // Чужое слово по-прежнему не находит ничего.
    expect(await placeInfoForKuzmich('Пробный Мёртвый Овраг')).toBeNull();

    // Страж: место находится, и тревога, записанная через «е», не теряется.
    const guard = await getGuardianContextDetailed('Пробная Озёрная Падь');
    expect(guard.text).toContain('Пробная Озёрная Падь');
    expect(guard.text).toContain('подход закрыт');
    const guardE = await getGuardianContextDetailed('Пробный Мёртвый Бор');
    expect(guardE.text).toContain('Пробный Мертвый Бор');
    // Совпадение сильное, а не «похожее название»: сила совпадения судится в
    // коде (gradeNameMatch), и буква там приводится так же, как в запросе.
    expect(guard.found).toBe(true);
    expect(guardE.found).toBe(true);
    // Тревога через «ё», вопрос через «е» — и наоборот заметка: обе стороны сравнения.
    const guardAsk = await getGuardianContextDetailed('Пробный Мертвый Бор');
    expect(guardAsk.text).toContain('тропа размыта');
    expect(guardE.text).toContain('стоянка у кордона');
    expect((await getGuardianContextDetailed('Пробная Озерная Падь')).text).toContain('подъезд грунтовый');

    // Заметка Кузьмича о месте — тоже в обе стороны.
    expect(await placeInfoForKuzmich('Пробная Озерная Падь')).toContain('Заметка Кузьмича «Пробная Озёрная Падь — подъезд»');
    expect(await placeInfoForKuzmich('Пробный Мёртвый Бор')).toContain('Заметка Кузьмича «Пробный Мертвый Бор — стоянка»');

    // Погода по названию места: координаты найдены в обоих написаниях.
    expect((await resolvePlaceCoords('Пробный Мёртвый Бор'))?.name).toBe('Пробный Мертвый Бор');
    expect((await resolvePlaceCoords('Пробная Озерная Падь'))?.name).toBe('Пробная Озёрная Падь');

    // Порядок слов и разговорное имя — как в справке о месте: живой случай 02.01,
    // «Авачинский вулкан» погоды не получал, каталог зовёт его «Вулкан Авачинский».
    expect((await resolvePlaceCoords('бор пробный мёртвый'))?.name).toBe('Пробный Мертвый Бор');
    expect((await resolvePlaceCoords('Пробный Теплый Ключ'))?.name).toBe('Пробный Кордон Дальний');
    // Одного общего слова мало: погода чужого места хуже отказа.
    expect(await resolvePlaceCoords('Пробный Мёртвый Овраг')).toBeNull();
    // Знаки шаблона — не «любое место» (находка ревью #5168).
    for (const junk of ['%', '__', '% %']) expect(await resolvePlaceCoords(junk)).toBeNull();
    // Точное имя важнее вулкана с этим именем внутри; без точного имени первым идёт вулкан.
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('wx-lake', 'Озеро Пробновское', 51.45, 157.10, 'lake', TRUE),
         ('wx-volcano', 'Кальдера Озеро Пробновское', 51.50, 157.00, 'volcano', TRUE),
         ('wx-hidden', 'Скрытая Пробная Гряда', 51.60, 157.20, 'mountain', FALSE)`,
    );
    expect((await resolvePlaceCoords('озеро  Пробновское'))?.name).toBe('Озеро Пробновское');
    expect((await resolvePlaceCoords('Пробновское'))?.name).toBe('Кальдера Озеро Пробновское');
    expect(await resolvePlaceCoords('Гряда Скрытая Пробная')).toBeNull();

    // Высота горы — из профиля места: по ней считается погода у вершины (#5114).
    const peak = (await pool.query<{ ark_id: string }>(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible, ark_id)
       VALUES (gen_random_uuid()::text, 'Пробная Вершина Погоды', 53.3, 158.8, 'volcano', TRUE, gen_random_uuid()) RETURNING ark_id::text AS ark_id`)).rows[0].ark_id;
    expect(await resolvePlaceCoords('Пробная Вершина Погоды')).toMatchObject({ locationType: 'volcano', altitudeM: null });
    await pool.query(`INSERT INTO location_safety_profile (agent_route_id, altitude_m) VALUES ($1::uuid, 2741)`, [peak]);
    expect(await resolvePlaceCoords('Пробная Вершина Погоды')).toMatchObject({ locationType: 'volcano', altitudeM: 2741 });
  });

  it('«ё» и «е» — одна буква у жилья и проката: район, название и позиция находятся в любом написании', async () => {
    const partner = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Партнёр пробы букв', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, 'yo-probe-partner') RETURNING id`,
    );
    await pool.query(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, moderation_status, location_zone) VALUES
         ($1, 'Пробный дом Берёзка', 'hotel', '{"lat":53,"lng":158}', 'approved', 'Пробный Озёрновский'),
         ($1, 'Пробный дом Ежовый', 'hotel', '{"lat":53,"lng":158}', 'approved', 'Пробный Зеленый Мыс')`,
      [partner.rows[0].id],
    );
    await pool.query(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, moderation_status) VALUES
         ($1, 'Пробная плёнка под палатку', 'tents', 500, 'approved'),
         ($1, 'Пробный шатер зимний', 'tents', 900, 'approved')`,
      [partner.rows[0].id],
    );

    // Жильё: запись через «ё», вопрос через «е» — по району и по названию.
    expect(await searchAccommodationsForKuzmich({ zone: 'Пробный Озерновский' })).toContain('Пробный дом Берёзка');
    expect(await searchAccommodationsForKuzmich({ zone: 'дом Березка' })).toContain('Пробный дом Берёзка');
    // Запись через «е», вопрос через «ё».
    expect(await searchAccommodationsForKuzmich({ zone: 'Пробный Зелёный Мыс' })).toContain('Пробный дом Ежовый');
    const facts = await loadStayFacts('Пробный Озерновский');
    expect(facts.ok && facts.items.map((i) => i.name)).toContain('Пробный дом Берёзка');
    const factsYo = await loadStayFacts('Пробный Зелёный Мыс');
    expect(factsYo.ok && factsYo.items.map((i) => i.name)).toContain('Пробный дом Ежовый');
    // Чужой район не находит ничего из проб.
    expect(await searchAccommodationsForKuzmich({ zone: 'Пробный Озёрный Овраг' })).not.toContain('Пробный дом');

    // Прокат: в обе стороны.
    expect(await searchGearForKuzmich({ query: 'пленка под палатку' })).toContain('Пробная плёнка под палатку');
    expect(await searchGearForKuzmich({ query: 'шатёр зимний' })).toContain('Пробный шатер зимний');
  });

  // Аудит 23.11: выпуск, который Telegram не принял, записывался в ту же
  // таблицу и читался как опубликованный — повторная попытка отсекалась как
  // «почти дословный повтор» самой себя. `->>` по jsonb судит сервер.
  it('память канала разведки: неотправленный выпуск опубликованным не считается', async () => {
    await pool.query(
      `INSERT INTO agent_knowledge (slug, type, title, compiled_truth, agent_id, metadata) VALUES
         ('intel/scout/2026-11-19', 'intel', 'Scout Digest 2026-11-19', 'старая запись без поля', 'scout', '{}'),
         ('intel/scout/2026-11-20', 'intel', 'Scout Digest 2026-11-20', 'выпуск ушёл', 'scout', '{"sent_to_tg": true}'),
         ('intel/scout/2026-11-21', 'intel', 'Scout Digest 2026-11-21', 'выпуск не ушёл', 'scout', '{"sent_to_tg": false}'),
         ('intel/other/2026-11-22', 'intel', 'Не выпуск', 'чужая запись', 'scout', '{"sent_to_tg": true}')`,
    );
    expect(await recentPublishedDigests()).toEqual(['выпуск ушёл', 'старая запись без поля']);
    expect(await recentPublishedDigests(1)).toEqual(['выпуск ушёл']);
    await pool.query(`DELETE FROM agent_knowledge WHERE slug LIKE 'intel/%'`);
  });
});

/**
 * ── Третья часть файла: перепись MCP #4292 на настоящем PostgreSQL ──
 *
 * Воронка до заявки, пары соседних инструментов, отказы «заявка не того вида»,
 * накопление суточного итога черновиков при SWEEP_PENDING_SQL и честные нули
 * с пометкой «вызовов не было» на пустом журнале (§4.0).
 */
const FUNNEL_TEST_DB = 'mcp_census_funnel_4292_test';

withPg('перепись MCP #4292: воронка, пары соседей и суточный итог черновиков', () => {
  let pool: Pool;

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, FUNNEL_TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    holder.pool = pool;
    process.env.CRON_SECRET = 'mcp-failure-refusal-secret';
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    await dropTestDatabase(PG_URL, FUNNEL_TEST_DB);
  });

  it('пустой журнал — нули с пометкой «вызовов не было», без отказа переписи (§4.0)', async () => {
    const res = await censusGet(new NextRequest('http://localhost/api/cron/mcp-census?days=30', {
      headers: { authorization: 'Bearer mcp-failure-refusal-secret' },
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.failed_measures).toEqual([]);
    expect(json.funnel).toMatchObject({
      empty: true,
      status: 'вызовов не было',
      caller_days: 0,
      write_caller_days: 0,
      drafts_created: 0,
      drafts_opened: 0,
      drafts_sent: 0,
      drafts_expired: 0,
    });
    expect(json.neighbor_pairs).toEqual({
      place_info_and_guardian: 0,
      safety_and_volcano: 0,
      consecutive_two_writes: 0,
    });
    expect(json.wrong_tool_refusals).toEqual({ total: 0, by_code: [] });
    expect(json.pending_by_tool).toEqual([]);
  });

  it('подставные вызовы и черновики: воронка, пары соседей, отказы и итог после уборки (пробы и свои исключены)', async () => {
    // Клиенты: e1, e2, e3 — внешние; p1 — проба (vedar-deploy-smoke); s1 — свой (is_self=TRUE).
    await pool.query(`
      INSERT INTO mcp_clients (caller_hash, day, client_name) VALUES
        ('e1', (NOW() - interval '1 day')::date, 'ClaudeDesktop'),
        ('e2', (NOW() - interval '1 day')::date, 'trip-planner'),
        ('e3', (NOW() - interval '2 days')::date, 'Cursor'),
        ('p1', (NOW() - interval '1 day')::date, 'vedar-deploy-smoke');

      INSERT INTO mcp_tool_calls (tool, ok, error_kind, error_code, caller_hash, is_self, arg_key, arg_value, created_at) VALUES
        -- «Вчера» — от полудня: от NOW() после 23:29 UTC минуты вызова уходили в следующий
        -- день, проба p1 теряла строку клиента за свой день и попадала в счёт внешних.
        -- e1: пара get_place_info + get_guardian_context с ОДНИМ аргументом (разный регистр),
        -- затем отказ create_booking_request (tour_ambiguous) и сразу create_lead подряд.
        ('get_place_info',         TRUE,  NULL,      NULL,              'e1', FALSE, 'name',  'Авачинский', date_trunc('day', NOW()) - interval '12 hours' + interval '1 minute'),
        ('get_guardian_context',   TRUE,  NULL,      NULL,              'e1', FALSE, 'place', 'авачинский', date_trunc('day', NOW()) - interval '12 hours' + interval '2 minutes'),
        ('create_booking_request', FALSE, 'refused', 'tour_ambiguous',  'e1', FALSE, 'tour',  NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '3 minutes'),
        ('create_lead',            TRUE,  NULL,      NULL,              'e1', FALSE, 'name',  NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '4 minutes'),

        -- e2: пара safety_status + get_volcano_status в пределах суток;
        -- также get_place_info + get_guardian_context с РАЗНЫМИ аргументами (не пара!);
        -- также отказ create_stay_request (stay_other_path).
        ('safety_status',          TRUE,  NULL,      NULL,              'e2', FALSE, NULL,    NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '10 minutes'),
        ('get_volcano_status',     TRUE,  NULL,      NULL,              'e2', FALSE, 'volcano', 'Шивелуч',  date_trunc('day', NOW()) - interval '12 hours' + interval '11 minutes'),
        ('get_place_info',         TRUE,  NULL,      NULL,              'e2', FALSE, 'name',  'Горелый',    date_trunc('day', NOW()) - interval '12 hours' + interval '12 minutes'),
        ('get_guardian_context',   TRUE,  NULL,      NULL,              'e2', FALSE, 'place', 'Мутновский', date_trunc('day', NOW()) - interval '12 hours' + interval '13 minutes'),
        ('create_stay_request',    FALSE, 'refused', 'stay_other_path', 'e2', FALSE, 'accommodation', NULL, date_trunc('day', NOW()) - interval '12 hours' + interval '14 minutes'),

        -- e3: только читающий вызов (не пишущий).
        ('get_weather',            TRUE,  NULL,      NULL,              'e3', FALSE, NULL,    NULL,         NOW() - interval '2 days'),

        -- e4: зовёт заявку без единого аргумента (так делают проверяльщики каталогов):
        -- пишущий, но не «с данными».
        ('create_stay_request',    FALSE, 'refused', 'invalid_args:empty', 'e4', FALSE, NULL, NULL,         NOW() - interval '2 days'),

        -- p1 (проба) и s1 (свой): вызывают обе пары и два пишущих подряд — в счёт НЕ входят.
        ('get_place_info',         TRUE,  NULL,      NULL,              'p1', FALSE, 'name',  'Авачинский', date_trunc('day', NOW()) - interval '12 hours' + interval '20 minutes'),
        ('get_guardian_context',   TRUE,  NULL,      NULL,              'p1', FALSE, 'place', 'Авачинский', date_trunc('day', NOW()) - interval '12 hours' + interval '21 minutes'),
        ('create_booking_request', FALSE, 'refused', 'tour_not_found',  'p1', FALSE, 'tour',  NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '22 minutes'),
        ('create_lead',            TRUE,  NULL,      NULL,              'p1', FALSE, 'name',  NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '23 minutes'),
        ('safety_status',          TRUE,  NULL,      NULL,              's1', TRUE,  NULL,    NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '30 minutes'),
        ('get_volcano_status',     TRUE,  NULL,      NULL,              's1', TRUE,  NULL,    NULL,         date_trunc('day', NOW()) - interval '12 hours' + interval '31 minutes');

      -- Черновики:
      --  1) старый отправленный (> 1 дня назад) — будет убран SWEEP_PENDING_SQL и попадёт в mcp_pending_daily;
      --  2) старый просроченный (открыт, не отправлен) — будет убран SWEEP_PENDING_SQL и попадёт в mcp_pending_daily;
      --  3) живой свежий (открыт, не отправлен) — останется в mcp_pending_requests;
      --  4) свой (is_self=TRUE) — уберётся, но во внешнюю воронку НЕ пойдёт.
      INSERT INTO mcp_pending_requests (token_hash, tool, args, draft_text, via, is_self, created_at, expires_at, opened_at, sent_at) VALUES
        ('tok_sent_old', 'create_lead',            '{}'::jsonb, 'd1', 'mcp', FALSE, NOW() - interval '2 days', NOW() - interval '2 days' + interval '1 hour', NOW() - interval '2 days' + interval '5 minutes', NOW() - interval '2 days' + interval '6 minutes'),
        ('tok_exp_old',  'create_booking_request', '{}'::jsonb, 'd2', 'mcp', FALSE, NOW() - interval '2 days', NOW() - interval '2 days' + interval '1 hour', NOW() - interval '2 days' + interval '5 minutes', NULL),
        ('tok_live',     'create_lead',            '{}'::jsonb, 'd3', 'mcp', FALSE, NOW() - interval '5 minutes', NOW() + interval '55 minutes', NOW() - interval '2 minutes', NULL),
        ('tok_self_old', 'create_lead',            '{}'::jsonb, 'd4', 'mcp', TRUE,  NOW() - interval '2 days', NOW() - interval '2 days' + interval '1 hour', NOW() - interval '2 days' + interval '5 minutes', NULL);
    `);

    // Уборка: 3 отживших строки удаляются и копятся в mcp_pending_daily, 1 живая остаётся.
    const swept = await sweepPendingRequests();
    expect(swept).toBe(3);

    const remaining = await pool.query<{ n: string }>('SELECT COUNT(*) AS n FROM mcp_pending_requests');
    expect(Number(remaining.rows[0]!.n)).toBe(1);

    const daily = await pool.query<{ tool: string; is_self: boolean; created: number; opened: number; sent: number; expired: number }>(
      'SELECT tool, is_self, created, opened, sent, expired FROM mcp_pending_daily ORDER BY tool, is_self',
    );
    expect(daily.rows).toEqual([
      { tool: 'create_booking_request', is_self: false, created: 1, opened: 1, sent: 0, expired: 1 },
      { tool: 'create_lead', is_self: false, created: 1, opened: 1, sent: 1, expired: 0 },
      { tool: 'create_lead', is_self: true, created: 1, opened: 1, sent: 0, expired: 1 },
    ]);

    // Перепись складывает живые + убранные без двойного счёта и без проб/своих.
    const res = await censusGet(new NextRequest('http://localhost/api/cron/mcp-census?days=30', {
      headers: { authorization: 'Bearer mcp-failure-refusal-secret' },
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.failed_measures).toEqual([]);

    expect(json.funnel).toMatchObject({
      empty: false,
      status: 'ok',
      caller_days: 4,       // e1, e2, e3, e4 (p1 и s1 исключены)
      write_caller_days: 3, // e1, e2, e4
      write_with_args_caller_days: 2, // e1, e2: у e4 вызов без аргументов
      drafts_created: 3,    // 2 убранных внешних + 1 живой (is_self исключён)
      drafts_opened: 3,
      drafts_sent: 1,
      drafts_expired: 1,
    });
    expect(json.funnel.summary).toContain('клиенты 4');
    expect(json.funnel.summary).toContain('пишущие 3');
    expect(json.funnel.summary).toContain('с данными 2');
    expect(json.funnel.summary).toContain('отправлено 1');

    expect(json.pending_by_tool).toEqual([
      { tool: 'create_lead', created: 2, opened: 2, sent: 1, expired: 0 },
      { tool: 'create_booking_request', created: 1, opened: 1, sent: 0, expired: 1 },
    ]);

    expect(json.neighbor_pairs).toEqual({
      place_info_and_guardian: 1, // только e1 (у e2 разные аргументы, p1 — проба)
      safety_and_volcano: 1,      // только e2 (s1 — свой)
      consecutive_two_writes: 1,  // только e1 (create_booking_request -> create_lead; p1 — проба)
    });

    expect(json.wrong_tool_refusals).toEqual({
      total: 2,
      by_code: [
        { tool: 'create_booking_request', error_code: 'tour_ambiguous', n: 1, caller_days: 1 },
        { tool: 'create_stay_request', error_code: 'stay_other_path', n: 1, caller_days: 1 },
      ],
    });
  });

  it('срезанные лимитом вызовы: число пишется в строку, перепись складывает вызовы, а не строки (#4722)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (let i = 0; i < 10; i += 1) logRateLimited({ tool: 'get_tour_details', ip: '10.9.9.1', userAgent: 'connectors-manager/0.1.0' });
      logRateLimited({ tool: 'get_tours', ip: '10.9.9.2', userAgent: 'connectors-manager/0.1.0' });
      // Проверка (своя) в счёт внешних не идёт.
      for (let i = 0; i < 5; i += 1) logRateLimited({ tool: 'get_tours', ip: '10.9.9.3', userAgent: 'x', self: true });
      vi.advanceTimersByTime(CUT_WINDOW_MS);
    } finally {
      vi.useRealTimers();
    }
    const cut = async () => (await pool.query<{ tool: string; cut_calls: number | null }>(
      "SELECT tool, cut_calls FROM mcp_tool_calls WHERE error_kind = 'rate_limited' AND NOT is_self ORDER BY tool")).rows;
    await vi.waitFor(async () => {
      expect(await cut()).toEqual([{ tool: 'get_tour_details', cut_calls: 10 }, { tool: 'get_tours', cut_calls: null }]);
    }, { timeout: 5_000 });

    const res = await censusGet(new NextRequest('http://localhost/api/cron/mcp-census?days=30', {
      headers: { authorization: 'Bearer mcp-failure-refusal-secret' },
    }));
    const json = await res.json();
    expect(json.failed_measures).toEqual([]);
    expect(json.rate_limited_external.calls).toBe(11);
    expect(json.rate_limited_external.by_client.reduce((sum: number, r: { n: number }) => sum + r.n, 0)).toBe(2);
  });
});
