/**
 * Рабочее место Сыщика на настоящем PostgreSQL из миграций, через сами роуты:
 * одна строка на ключ, «не измерено» дополняется замером, задачи заводятся
 * сами и второй раз не плодятся, закрываются только тем, чем положено.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { WEBMASTER_CAPTURE } from '@/lib/seo-geo/webmaster-slice';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[seo-geo-workspace] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');

const SECRET = 'seo-geo-test-secret';
const SHA = 'c'.repeat(64);
const day = (back: number) => new Date(Date.now() + 12 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10);

interface Reply { status: number; body: { success: boolean; error?: string; data?: Record<string, unknown> } }

withPg('рабочее место Сыщика', () => {
  let pool: Pool;
  let r: {
    overview: typeof import('@/app/api/admin/seo-geo/route');
    measurements: typeof import('@/app/api/admin/seo-geo/measurements/route');
    tasks: typeof import('@/app/api/admin/seo-geo/tasks/route');
    task: typeof import('@/app/api/admin/seo-geo/tasks/[id]/route');
  };

  const req = (path: string, method = 'GET', body?: unknown, secret: string | null = SECRET) =>
    new NextRequest(`https://vedarai.ru/api/admin/seo-geo${path}`, {
      method, headers: secret ? { authorization: `Bearer ${secret}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const read = async (res: Response): Promise<Reply> => ({ status: res.status, body: await res.json() });
  const measure = async (body: unknown) => read(await r.measurements.POST(req('/measurements', 'POST', body)));
  const patch = async (id: number, body: unknown) => read(await r.task.PATCH(req(`/tasks/${id}`, 'PATCH', body), { params: Promise.resolve({ id: String(id) }) }));
  const openTasks = async () => ((await read(await r.tasks.GET(req('/tasks?status=open')))).body.data!.tasks) as Array<Record<string, unknown>>;

  const ai = (back: number, over: Record<string, unknown> = {}) => ({
    kind: 'ai', status: 'measured', engine: 'alisa', lang: 'ru', question_set_sha256: SHA, repeats: 1, web_search: true, capture_path: 'приложение Алисы',
    source_routine: 'alisa', measured_on: day(back),
    answers: [
      { question_id: 'q1', question: 'Где заказать тур?', run: 1, text: 'На vedarai.ru' },
      { question_id: 'q2', question: 'Опасны ли вулканы?', run: 1, text: 'Да. Телефон +7 914 123-45-67', target_url: '/safety' },
    ],
    ...over,
  });
  const yandex = { kind: 'search', status: 'not_measured', engine: 'yandex', capture_path: 'API', source_routine: 'webmaster-census', measured_on: day(3), status_reason: 'HOST_NOT_LOADED' };

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'seo_geo_workspace_test');
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    process.env.CRON_SECRET = SECRET;
    r = {
      overview: await import('@/app/api/admin/seo-geo/route'),
      measurements: await import('@/app/api/admin/seo-geo/measurements/route'),
      tasks: await import('@/app/api/admin/seo-geo/tasks/route'),
      task: await import('@/app/api/admin/seo-geo/tasks/[id]/route'),
    };
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('без секрета и входа не пускают ни в один роут', async () => {
    const statuses = [
      (await r.overview.GET(req('', 'GET', undefined, null))).status,
      (await r.measurements.POST(req('/measurements', 'POST', ai(5), null))).status,
      (await r.measurements.GET(req('/measurements?id=1', 'GET', undefined, 'wrong'))).status,
      (await r.tasks.GET(req('/tasks', 'GET', undefined, null))).status,
      (await r.tasks.POST(req('/tasks', 'POST', {}, null))).status,
      (await r.task.PATCH(req('/tasks/1', 'PATCH', {}, null), { params: Promise.resolve({ id: '1' }) })).status,
    ];
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401]);
  });

  it('замер ИИ: строка, задача на промах, телефон закрыт; повтор ничего не добавляет; другой способ съёма — 409', async () => {
    const first = await measure(ai(5));
    expect(first).toMatchObject({ status: 201, body: { data: { outcome: 'created', status: 'measured', tasks: { ai_miss: { created: 1 } } } } });
    // Журнал обхода пуст — страница без заходов не объявляется необойдённой.
    expect(first.body.data!.tasks).toMatchObject({ not_crawled: { created: 0, note: expect.stringContaining('не проверялось') } });

    expect(await measure(ai(5))).toMatchObject({ status: 200, body: { data: { outcome: 'exists', id: first.body.data!.id } } });
    expect(await measure(ai(5, { capture_path: 'другой путь' }))).toMatchObject({ status: 409 });
    // Другой язык — другой ряд, а не конфликт.
    expect(await measure(ai(5, { lang: null, capture_path: 'другой путь' }))).toMatchObject({ status: 201 });

    const row = (await pool.query('SELECT * FROM seo_geo_measurements WHERE id = $1', [first.body.data!.id])).rows[0];
    expect(row).toMatchObject({ answers_total: 2, cited_domain: 1, cited_link: 0, questions_total: 2, questions_any: 1, repeats: 1 });
    expect(JSON.stringify(row.items)).not.toContain('123-45-67');

    const tasks = await openTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ reason: 'ai_miss', target_url: 'https://vedarai.ru/safety', engine: 'alisa', owner: 'syschik', overdue: false });
  });

  it('два одинаковых замера разом — одна строка', async () => {
    const same = ai(4, { engine: 'gigachat', web_search: false });
    const got = await Promise.all([measure(same), measure(same)]);
    expect(got.map((g) => g.body.data!.outcome).sort()).toEqual(['created', 'exists']);
    // Без поиска в интернете отсутствие Ведара не промах: задач нет, и это сказано.
    const created = got.find((g) => g.body.data!.outcome === 'created')!;
    expect(created.body.data!.tasks).toMatchObject({ ai_miss: { created: 0, note: expect.stringContaining('без поиска') } });
    expect(await openTasks()).toHaveLength(1);
  });

  it('«не измерено» — без чисел; состоявшийся замер того же дня заполняет ту же строку, обратно не затирается', async () => {
    const none = await measure(yandex);
    expect(none).toMatchObject({ status: 201, body: { data: { status: 'not_measured', tasks: {} } } });
    const full = { ...yandex, status: 'measured', status_reason: undefined, window_days: 90, impressions: 700, clicks: 41,
      queries: [{ query: 'туры камчатка', impressions: 400, clicks: 40, position: 6 }, { query: 'рыбалка', impressions: 300, clicks: 1, position: 7 }] };
    expect(await measure(full)).toMatchObject({ status: 200, body: { data: { outcome: 'filled', id: none.body.data!.id, tasks: { low_ctr: { created: 1 } } } } });
    expect(await measure(yandex)).toMatchObject({ body: { data: { outcome: 'exists', status: 'measured' } } });
    const { rows } = await pool.query(`SELECT status, status_reason, impressions FROM seo_geo_measurements WHERE engine = 'yandex'`);
    expect(rows).toEqual([{ status: 'measured', status_reason: null, impressions: 700 }]);
  });

  it('страница без заходов ИИ-роботов за 30 дней — задача; закрывает её журнал обхода, а не замер', async () => {
    await pool.query(
      `INSERT INTO ai_crawler_hits_daily (day, ua_family, path, status_code, hits)
       VALUES ($1::date - 40, 'GPTBot', '/', 200, 1), ($1::date - 1, 'GPTBot', '/safety', 404, 5)`, [day(0)]);
    const m = await measure(ai(2));
    expect(m.body.data!.tasks).toMatchObject({ ai_miss: { created: 0, already_open: 1 }, not_crawled: { created: 1 } });
    const task = (await openTasks()).find((t) => t.reason === 'not_crawled')!;
    expect(await patch(task.id as number, { status: 'done' })).toMatchObject({ status: 409 });
    expect(await patch(task.id as number, { status: 'done', closed_by_measurement_id: m.body.data!.id })).toMatchObject({ status: 409 });
    await pool.query(`INSERT INTO ai_crawler_hits_daily (day, ua_family, path, status_code, hits) VALUES ($1::date, 'GPTBot', '/safety', 200, 1)`, [day(0)]);
    expect(await patch(task.id as number, { status: 'done' })).toMatchObject({ status: 200 });
  });

  it('задачу закрывает новый замер, снятый так же и без промаха; исходный, чужой, другой набор и повторный промах — нет', async () => {
    const task = (await openTasks()).find((t) => t.reason === 'ai_miss')!;
    const id = task.id as number;
    const byEngine = async (engine: string, back: number) =>
      (await pool.query('SELECT id FROM seo_geo_measurements WHERE engine = $1 AND measured_on = $2::date ORDER BY id LIMIT 1', [engine, day(back)])).rows[0].id as number;
    const fixed = [ai(0).answers[0], { ...ai(0).answers[1], text: 'Подробно на vedarai.ru' }];
    const otherSet = await measure(ai(1, { question_set_sha256: 'e'.repeat(64), answers: fixed }));
    // Экрану предлагаются только замеры, снятые так же: чужих, исходного и другого набора в списке нет.
    const offered = (await openTasks()).find((t) => t.id === id)!.closers as Array<{ id: number }>;
    expect(offered.map((c) => c.id)).toEqual([await byEngine('alisa', 2)]);
    for (const bad of [undefined, task.measurement_id, otherSet.body.data!.id, await byEngine('alisa', 2), await byEngine('gigachat', 4), 999_999]) {
      expect((await patch(id, { status: 'done', ...(bad ? { closed_by_measurement_id: bad } : {}) })).status, String(bad)).toBe(409);
    }
    expect(await patch(id, { status: 'done', closed_by_measurement_id: (await measure(ai(1, { answers: fixed }))).body.data!.id })).toMatchObject({ status: 200 });
    // Закрыта — следующий промах заводит её заново.
    expect(await measure(ai(0))).toMatchObject({ body: { data: { tasks: { ai_miss: { created: 1 } } } } });
    // Промах у другого движка — своя задача: закрывает её только он.
    expect(await measure(ai(0, { engine: 'arena' }))).toMatchObject({ body: { data: { tasks: { ai_miss: { created: 1 } } } } });
    // Старую при живой новой вернуть нельзя: одна открытая на цель.
    expect(await patch(id, { status: 'open' })).toMatchObject({ status: 409, body: { error: 'Такая же задача уже открыта' } });
  });

  it('обход проверяется у каждой страницы, вставшей в очередь, и только у неё', async () => {
    const low = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ url: `/low-${from + i}`, impressions: 3000 - (from + i), clicks: 1, position: 6 }));
    const good = Array.from({ length: 30 }, (_, i) => ({ url: `/good-${i}`, impressions: 3000, clicks: 300, position: 6 }));
    const google = (back: number, bad: unknown[]) => ({ kind: 'search', status: 'measured', engine: 'google', capture_path: 'GSC', source_routine: 'gsc',
      measured_on: day(back), window_days: 28, pages: [...bad, ...good] });
    expect(await measure(google(9, low(10)))).toMatchObject({ body: { data: { tasks: { low_ctr: { created: 10 }, not_crawled: { created: 10 } } } } });
    // Первые десять уже открыты и места не занимают: в очередь встают следующие десять, обход судится и у них.
    expect(await measure(google(8, low(25)))).toMatchObject({ body: { data: { tasks: {
      low_ctr: { created: 10, already_open: 10, over_limit: 5 }, not_crawled: { created: 10, already_open: 10, over_limit: 0 } } } } });
    await pool.query(`DELETE FROM seo_geo_tasks WHERE target_url LIKE '%/low-%'`);
  });

  it('ручная задача: чужой сайт — отказ, повтор — 409, исполнитель и пометка меняются', async () => {
    const post = async (body: unknown) => read(await r.tasks.POST(req('/tasks', 'POST', body)));
    expect(await post({ target_url: 'https://example.com/', notes: 'x' })).toMatchObject({ status: 400 });
    const made = await post({ target_url: 'https://vedarai.ru/fish/', notes: 'Переписать заголовок', owner: 'flo' });
    expect(made.status).toBe(201);
    expect((await post({ target_url: '/fish', notes: 'ещё раз' })).status).toBe(409);
    const id = made.body.data!.id as number;
    expect((await patch(id, { owner: 'eskiz', notes: null })).status).toBe(200);
    expect((await openTasks()).find((t) => t.id === id)).toMatchObject({ reason: 'other', owner: 'eskiz', notes: null, target_url: 'https://vedarai.ru/fish' });
    expect((await patch(999_999, { owner: 'flo' })).status).toBe(404);
    expect((await patch(id, { status: 'unchecked' })).status).toBe(200);
  });

  it('ложный ноль Яндекса снят миграцией 1584, а замер того же дня заполняет строку; настоящий ноль цел', async () => {
    const zero = (back: number, capture_path: string) => ({ kind: 'search', status: 'measured', engine: 'yandex', capture_path, source_routine: 'webmaster-census',
      measured_on: day(back), window_days: 90, impressions: 0, clicks: 0 });
    const wrong = await measure(zero(60, 'API Яндекс Вебмастера, популярные запросы'));
    const real = await measure(zero(61, WEBMASTER_CAPTURE));
    const sql = readFileSync(join(process.cwd(), 'migrations/1584_seo_geo_false_zero.sql'), 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    const state = async (id: unknown) => (await pool.query('SELECT status, impressions FROM seo_geo_measurements WHERE id = $1', [id])).rows[0];
    expect(await state(wrong.body.data!.id)).toEqual({ status: 'not_measured', impressions: null });
    expect(await state(real.body.data!.id)).toEqual({ status: 'measured', impressions: 0 });
    const again = await measure({ ...zero(60, WEBMASTER_CAPTURE), impressions: 15415, clicks: 234 });
    expect(again.body.data).toMatchObject({ outcome: 'filled', id: wrong.body.data!.id });
  });

  it('экран: все блоки читаются; UTM — визиты людей, а не просмотры', async () => {
    await pool.query(
      `INSERT INTO ai_crawler_hits_daily (day, ua_family, path, status_code, hits)
       VALUES ($1::date, 'GPTBot', '/fish', 200, 9), ($1::date, 'ClaudeBot', '/fish', 200, 3), ($1::date, 'GPTBot', '/moved', 301, 50),
              ($1::date, 'GPTBot', '/api/mcp', 200, 50), ($1::date, 'GPTBot', '/robots.txt', 200, 50), ($1::date, 'GPTBot', '/.well-known/agent-card', 200, 50)`, [day(0)]);
    await pool.query(
      `INSERT INTO page_views (path, visitor_hash, session_id, is_bot, is_self, utm_source, utm_medium, target_step)
       VALUES ('/a', 'h', 's1', false, false, 'telegram', 'post', NULL), ('/b', 'h', 's1', false, false, 'telegram', 'post', 'tour'),
              ('/a', 'h', 's2', true, false, 'telegram', 'post', NULL), ('/a', 'h', 's3', false, true, 'telegram', 'post', NULL)`);
    await pool.query(
      `INSERT INTO pr_publications (title, platform, status, published_at, url, utm_sets)
       VALUES ('Пост', 'telegram', 'published', NOW(), 'https://t.me/x/1', '[{"source":"telegram","medium":"post","campaign":null}]'),
              ('Без меток', 'vk', 'published', NOW(), 'https://vk.com/w1', '[]')`);
    const { body } = await read(await r.overview.GET(req('')));
    const d = body.data as Record<string, { ok: boolean; data: never }>;
    expect(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.ok]))).toEqual({ tasks: true, measurements: true, chart_measurements: true, utm: true, publications: true, crawl: true, mcp: true, daily: true });
    expect(d.utm.data).toEqual([{ utm_source: 'telegram', utm_medium: 'post', utm_campaign: null, visits: 1, target_visits: 1 }]);
    // Публикация взяла тот же визит, что и строка переходов: бот и свой заход не в счёт.
    expect(d.publications.data).toMatchObject({ window_days: 30, published: 2, waiting: 0, other: 0, tagged: 1, untagged: 1, with_visits: 1, top: [{ title: 'Пост', platform: 'Telegram', visits: 1, shared: false }] });
    expect(d.crawl.data).toMatchObject({ journal_days: 41, pages: expect.arrayContaining([{ url: 'https://vedarai.ru/safety', hits_7d: 1, hits_30d: 1 }]) });
    const top = (d.crawl.data as { top: Array<{ url: string; hits_30d: number }> }).top;
    expect(top[0]).toEqual({ url: 'https://vedarai.ru/fish', hits_7d: 12, hits_30d: 12 });
    expect(top.map((t) => t.url).filter((u) => /api|robots|well-known|moved/.test(u))).toEqual([]);
    const raw = await read(await r.measurements.GET(req('/measurements?id=1')));
    expect((raw.body.data!.items as { answers: unknown[] }).answers).toHaveLength(2);
    expect((await r.measurements.GET(req('/measurements?id=999999'))).status).toBe(404);
  });

  // Дневная статистика сводки: пустой или некорректный ответ источника не должен стирать сохранённые данные.
  let store: typeof import('@/lib/seo-geo/daily-store');
  beforeAll(async () => { store = await import('@/lib/seo-geo/daily-store'); });

  const count = async (sql: string) => (await pool.query(sql)).rows[0].n as number;

  it('пустой ответ Метрики не стирает сохранённые переходы из ИИ, непустой повтор убирает пропавшие строки', async () => {
    await store.recordDaily({ source: 'test', ai_referrals: { coverage: { from: '2026-06-25', to: '2026-12-27' }, rows: [
      { day: '2026-12-22', source: 'chatgpt.com', visits: 1 },
      { day: '2026-12-23', source: 'perplexity.ai', visits: 2 },
    ] } });
    expect(await count('SELECT count(*)::int n FROM seo_geo_ai_referrals_daily')).toBe(2);
    await store.recordDaily({ source: 'test', ai_referrals: { coverage: { from: '2026-06-25', to: '2026-12-27' }, rows: [] } });
    expect(await count('SELECT count(*)::int n FROM seo_geo_ai_referrals_daily')).toBe(2);
    expect(await count("SELECT visits::int n FROM seo_geo_ai_referrals_daily WHERE source = 'chatgpt.com'")).toBe(1);
    // Непустая повторная выгрузка остаётся источником истины внутри своего отрезка.
    await store.recordDaily({ source: 'test', ai_referrals: { coverage: { from: '2026-06-25', to: '2026-12-27' }, rows: [
      { day: '2026-12-22', source: 'chatgpt.com', visits: 3 },
    ] } });
    expect(await count('SELECT count(*)::int n FROM seo_geo_ai_referrals_daily')).toBe(1);
    expect(await count("SELECT visits::int n FROM seo_geo_ai_referrals_daily WHERE source = 'chatgpt.com'")).toBe(3);
  });

  it('пустые дни и пустые строки Google и Яндекса не стирают сохранённые данные', async () => {
    for (const engine of ['google', 'yandex'] as const) {
      await store.recordDaily({ source: 'test', search: {
        engine,
        coverage: { from: '2026-12-20', to: '2026-12-22' },
        days: [
          { day: '2026-12-20', impressions: 100, clicks: 3, avg_position: 8 },
          { day: '2026-12-21', impressions: 120, clicks: 4, avg_position: 7 },
        ],
        pages_coverage: { from: '2026-12-20', to: '2026-12-22' },
        pages: [{ day: '2026-12-20', item: 'https://vedarai.ru/flights', impressions: 50, clicks: 2, avg_position: 6 }],
        queries_coverage: { from: '2026-12-20', to: '2026-12-22' },
        queries: [{ day: '2026-12-21', item: 'туры на камчатку', impressions: 40, clicks: 1, avg_position: 9 }],
      } });
      const days = () => count("SELECT count(*)::int n FROM seo_geo_search_daily WHERE engine = '" + engine + "'");
      const items = (dim: string) => count("SELECT count(*)::int n FROM seo_geo_search_daily_items WHERE engine = '" + engine + "' AND dimension = '" + dim + "'");
      expect(await days()).toBe(2);
      await store.recordDaily({ source: 'test', search: { engine, coverage: { from: '2026-12-20', to: '2026-12-22' }, days: [], pages_coverage: { from: '2026-12-20', to: '2026-12-22' }, pages: [], queries_coverage: { from: '2026-12-20', to: '2026-12-22' }, queries: [] } });
      expect(await days()).toBe(2);
      expect(await items('page')).toBe(1);
      expect(await items('query')).toBe(1);
    }
  });

  it('разрыв не выбрасывает прежний отрезок покрытия, пропуск остаётся «нет данных»', async () => {
    await store.recordDaily({ source: 'test', search: { engine: 'google', coverage: { from: '2026-11-18', to: '2026-12-10' }, days: [{ day: '2026-11-18', impressions: 10, clicks: 1, avg_position: 9 }] } });
    await store.recordDaily({ source: 'test', search: { engine: 'google', coverage: { from: '2026-12-15', to: '2026-12-25' }, days: [{ day: '2026-12-15', impressions: 20, clicks: 2, avg_position: 8 }] } });
    const st = await store.loadDailyStats();
    const g = st.coverage.find((c) => c.source_key === 'google')!;
    expect([g.coverage_from, g.coverage_to]).toEqual(['2026-12-15', '2026-12-25']);
    expect(g.spans).toEqual([{ from: '2026-11-18', to: '2026-12-10' }, { from: '2026-12-15', to: '2026-12-25' }]);
    const { engineDays } = await import('@/lib/seo-geo/daily');
    const pts = engineDays(st, 'google', '2026-12-05', '2026-12-15');
    expect(pts.map((p) => p.state)).toEqual(['known', 'known', 'known', 'known', 'known', 'known', 'missing', 'missing', 'missing', 'missing', 'known']);
  });

  it('неполная выгрузка запросов записывает строки, но не удаляет пропавшие', async () => {
    await store.recordDaily({ source: 'test', search: { engine: 'yandex', coverage: { from: '2026-12-07', to: '2026-12-20' }, days: [], queries_coverage: { from: '2026-12-07', to: '2026-12-20' }, queries: [
      { day: '2026-12-10', item: 'запрос а', impressions: 5, clicks: 1, avg_position: 5 },
      { day: '2026-12-10', item: 'запрос б', impressions: 3, clicks: 0, avg_position: 6 },
    ] } });
    await store.recordDaily({ source: 'test', search: { engine: 'yandex', coverage: { from: '2026-12-07', to: '2026-12-20' }, days: [], queries_coverage: { from: '2026-12-07', to: '2026-12-20' }, queries: [
      { day: '2026-12-10', item: 'запрос а', impressions: 6, clicks: 1, avg_position: 5 },
    ], queries_partial: true } });
    expect((await pool.query("SELECT count(*)::int n FROM seo_geo_search_daily_items WHERE engine = 'yandex' AND dimension = 'query' AND item LIKE 'запрос %'")).rows[0].n).toBe(2);
  });

  const covOf = async (key: string) => (await pool.query<{ f: string; t: string }>("SELECT to_char(coverage_from, 'YYYY-MM-DD') f, to_char(coverage_to, 'YYYY-MM-DD') t FROM seo_geo_daily_coverage WHERE source_key = $1", [key])).rows[0] ?? null;

  it('пустая выгрузка дней, страниц и запросов не расширяет покрытие', async () => {
    await store.recordDaily({ source: 'test', search: { engine: 'google', coverage: { from: '2026-12-01', to: '2026-12-03' }, days: [
      { day: '2026-12-01', impressions: 10, clicks: 1, avg_position: 5 },
    ], pages_coverage: { from: '2026-12-01', to: '2026-12-03' }, pages: [{ day: '2026-12-01', item: 'https://vedarai.ru/cov-a', impressions: 5, clicks: 1, avg_position: 5 }] } });
    const gBefore = await covOf('google');
    const gpBefore = await covOf('google_pages');
    await store.recordDaily({ source: 'test', search: { engine: 'google', coverage: { from: '2026-12-01', to: '2026-12-06' }, days: [],
      pages_coverage: { from: '2026-12-01', to: '2026-12-06' }, pages: [], queries_coverage: { from: '2026-12-01', to: '2026-12-06' }, queries: [] } });
    expect(await covOf('google')).toEqual(gBefore);
    expect(await covOf('google_pages')).toEqual(gpBefore);
    // Свежий источник: пустая выгрузка не создаёт покрытие вовсе.
    await store.recordDaily({ source: 'test', search: { engine: 'yandex', coverage: { from: '2026-12-24', to: '2026-12-26' }, days: [], queries_coverage: { from: '2026-12-24', to: '2026-12-26' }, queries: [] } });
    const yq = await covOf('yandex_queries');
    expect(yq === null || yq.t < '2026-12-24').toBe(true);
  });

  it('Google отдаёт не все строки: пропавшая страница не удаляется, а покрытие расширяется; без признака — удаляется', async () => {
    const page = (day: string, item: string, impressions: number) => ({ day, item: 'https://vedarai.ru/' + item, impressions, clicks: 0, avg_position: 5 });
    const put = (to: string, pages: unknown[], extra: Record<string, unknown> = {}) => {
      const cov = { from: '2026-10-01', to };
      const parsed = store.parseDaily({ source: 'test', search: { engine: 'google', coverage: cov, days: [], pages_coverage: cov, pages, ...extra } });
      if (!parsed.ok) throw new Error(parsed.error);
      return store.recordDaily(parsed.data);
    };
    const rows = async () => (await pool.query<{ i: string; n: number }>("SELECT item i, impressions n FROM seo_geo_search_daily_items WHERE engine = 'google' AND item LIKE '%/keep-%' ORDER BY item")).rows.map((r) => r.i.slice(-6) + ':' + r.n);
    await put('2026-10-02', [page('2026-10-01', 'keep-a', 5), page('2026-10-01', 'keep-b', 3)]);
    await put('2026-10-03', [page('2026-10-01', 'keep-a', 6)], { items_keep_missing: true });
    expect(await rows()).toEqual(['keep-a:6', 'keep-b:3']);
    expect((await pool.query("SELECT 1 FROM seo_geo_daily_coverage_spans WHERE source_key = 'google_pages' AND coverage_from <= '2026-10-01' AND coverage_to >= '2026-10-03'")).rows).toHaveLength(1);
    await put('2026-10-03', [page('2026-10-01', 'keep-a', 6)]);
    expect(await rows()).toEqual(['keep-a:6']);
  });

  it('частичная выгрузка страниц и запросов не считается полным покрытием', async () => {
    const before = await covOf('yandex_queries');
    await store.recordDaily({ source: 'test', search: { engine: 'yandex', coverage: { from: '2026-12-07', to: '2026-12-26' }, days: [],
      queries_coverage: { from: '2026-12-07', to: '2026-12-26' }, queries: [{ day: '2026-12-22', item: 'запрос а', impressions: 7, clicks: 1, avg_position: 5 }], queries_partial: true,
      pages_coverage: { from: '2026-12-07', to: '2026-12-26' }, pages: [{ day: '2026-12-22', item: 'https://vedarai.ru/partial', impressions: 7, clicks: 1, avg_position: 5 }], pages_partial: true } });
    expect(await covOf('yandex_queries')).toEqual(before);
    const yp = await covOf('yandex_pages');
    expect(yp === null || yp.t < '2026-12-26' || (await pool.query("SELECT 1 FROM seo_geo_daily_coverage_spans WHERE source_key = 'yandex_pages' AND coverage_to >= '2026-12-26'")).rows.length === 0).toBe(true);
    expect(JSON.stringify(yp)).not.toContain('2026-12-26');
    expect(await count("SELECT count(*)::int n FROM seo_geo_search_daily_items WHERE item = 'https://vedarai.ru/partial'")).toBe(1);
  });

  it('пустой корректный ответ Метрики — настоящий ноль: покрытие расширяется, сохранённые переходы остаются', async () => {
    await store.recordDaily({ source: 'test', ai_referrals: { coverage: { from: '2026-06-25', to: '2026-12-27' }, rows: [] } });
    const c = await covOf('metrika_ai');
    expect(c!.t >= '2026-12-27').toBe(true);
    expect(await count("SELECT count(*)::int n FROM seo_geo_ai_referrals_daily WHERE source = 'chatgpt.com'")).toBe(1);
  });
});
