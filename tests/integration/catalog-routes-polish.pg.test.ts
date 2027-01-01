/**
 * Каталог маршрутов /routes на настоящем PostgreSQL (13.12): порядок «кадр —
 * выше», сортировка «по длине» и «по сложности», статьи-двойники «Камчатского
 * лексикона» без цифр маршрута — вне выдачи, счёт и страницы честные. Последней
 * сценой — маршрут к месту Топ-16 МЧС для «Еду сам» (22.12, #4467).
 *
 * Юнит-проверка текста запроса — tests/unit/routes-catalog-polish.test.tsx;
 * здесь исполняется сам queryCatalog на схеме прода (tests/helpers/pg-schema.ts).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client, type Pool } from 'pg';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

if (!PG_URL) {
  console.warn('[catalog-routes-polish] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

const TEST_DB = 'catalog_routes_polish_test';

/** [название, slug, расстояние км, сложность, metadata] */
const ROUTES: Array<[string, string, number | null, string | null, Record<string, unknown>]> = [
  ['Т Кадр из payload А', 't-kadr-a', 12, 'medium', { cover_image: '/api/images/s3/x-a.jpg' }],
  ['Т Кадр из payload Б', 't-kadr-b', 30, 'hard', { photos: ['https://example.org/b.jpg'] }],
  ['Т Пусто 1', 't-pusto-1', 5, 'easy', {}],
  ['Т Пусто 2', 't-pusto-2', 20, 'extreme', {}],
  ['Т Пусто 3', 't-pusto-3', null, null, {}],
  ['Т Лёгкий, но 15 км', 't-legkij-15', 15, 'easy', {}],
  // статьи-двойники «Камчатского лексикона»
  ['Т Посёлок Эссо', 'kl-esso', null, null, {}],
  ['Т Озеро Ажабачье', 'kl-ozero', 0, '', {}],
  ['Т Статья с длиной', 'kl-s-dlinoj', 8, null, {}],
  ['Т Статья со сложностью', 'kl-so-slozhnostyu', null, 'hard', {}],
];

withPg('каталог маршрутов: порядок, сортировки, статьи', () => {
  let pool: Pool;
  let queryCatalog: typeof import('@/lib/routes/catalog-query').queryCatalog;
  let schema: typeof import('@/lib/routes/catalog-query').CatalogQuerySchema;

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    ({ queryCatalog, CatalogQuerySchema: schema } = await import('@/lib/routes/catalog-query'));

    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places CASCADE');
    for (const [title, slug, km, difficulty, metadata] of ROUTES) {
      await pool.query(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, distance_km, difficulty, metadata)
         VALUES ('hiking', $1::text, $2::text, TRUE, 53.25, 158.83, $3::numeric, $4::text, $5::jsonb)`,
        [title, slug, km, difficulty, JSON.stringify(metadata)],
      );
    }
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  async function list(params: Record<string, string>) {
    const { items, meta } = await queryCatalog(schema.parse({ kind: 'route', limit: '2000', ...params }));
    return { titles: items.map((i) => i.title), total: meta.total };
  }

  it('страница вида берёт длину, сложность и часы из строки маршрута — по любому из двух номеров', async () => {
    const slugs = ['t-vid-1', 't-vid-2', 't-vid-3'];
    for (const [i, slug] of slugs.entries()) {
      await pool.query(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, distance_km, distance_note, difficulty, duration_hours, ark_id)
         VALUES ('trekking', $1::text, $1::text, TRUE, 53.25, 158.83, $2::numeric, 'в одну сторону', 'hard', 7, $3::uuid)`,
        [slug, 30 + i, i === 0 ? 'c0101000-0000-4000-8000-000000000001' : null]);
    }
    try {
      const { default: CategoryPage } = await import('@/components/routes/CategoryPage');
      const found: Array<Record<string, unknown>> = [];
      const walk = (n: unknown): void => {
        if (Array.isArray(n)) { n.forEach(walk); return; }
        if (!n || typeof n !== 'object' || !('props' in n)) return;
        const props = (n as { props: Record<string, unknown> }).props;
        if (props.route) found.push(props.route as Record<string, unknown>);
        walk(props.children);
      };
      walk(await CategoryPage({ category: 'trekking' }));
      expect(found.filter((r) => slugs.includes(String(r.title)))).toMatchObject(slugs.map((title, i) => ({
        title, pathFigures: true, distanceKm: 30 + i, distanceNote: 'в одну сторону', difficulty: 'hard', durationHours: 7 })));
    } finally {
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
    }
  });

  it('фильтр занятия находит маршрут без записанного занятия по категории — как подписана плитка', async () => {
    // [slug, категория, занятие]
    const rows: Array<[string, string, string | null]> = [
      ['t-zan-trek-kat', 'trekking', null],
      ['t-zan-trek', 'volcano', 'trekking'],
      ['t-zan-zima', 'trekking', 'winter_hiking'],
      ['t-zan-istochnik', 'hot_spring', null],
      ['t-zan-more', 'sea_cruise', null],
      ['t-zan-dzhip', 'excursion', 'jeep_safari'],
    ];
    for (const [slug, category, activity] of rows) {
      await pool.query(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, activity_type)
         VALUES ($2::text, $1::text, $1::text, TRUE, 53.25, 158.83, $3::text)`, [slug, category, activity]);
    }
    try {
      const found = async (activity: string) =>
        (await list({ activity_type: activity })).titles.filter((t) => t.startsWith('t-zan-')).sort();
      expect(await found('trekking')).toEqual(['t-zan-trek', 't-zan-trek-kat']);
      expect(await found('thermal')).toEqual(['t-zan-istochnik']);
      expect(await found('boat_trip')).toEqual(['t-zan-more']);
      expect(await found('jeep')).toEqual(['t-zan-dzhip']);
      expect(await found('fishing')).toEqual([]);
    } finally {
      await pool.query(`DELETE FROM kamchatka_routes WHERE slug LIKE 't-zan-%'`);
    }
  });

  it('строка маршрута по любому из двух номеров находится без чтения всей таблицы (1640)', async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      // Таблица сцены мала, и без запрета база читала бы её целиком при любом индексе.
      await c.query('SET LOCAL enable_seqscan = off');
      const plan = (await c.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT 1 FROM kamchatka_routes k WHERE k.id = $1::uuid OR k.ark_id = $1::uuid`,
        ['00000000-0000-4000-8000-000000000001'],
      )).rows.map((r) => r['QUERY PLAN']).join('\n');
      expect(plan).not.toMatch(/Seq Scan/);
      expect(plan).toContain('kamchatka_routes_pkey');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('каталог не собирает search_text без нужды, а туры маршрута берёт по индексу (1644)', async () => {
    const { routeToursKeySql } = await import('@/lib/routes/route-tour-price-sql');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL enable_seqscan = off');
      const planOf = async (sql: string) =>
        (await c.query<{ 'QUERY PLAN': string }>(`EXPLAIN (VERBOSE) ${sql}`)).rows.map((r) => r['QUERY PLAN']).join('\n');

      // Обе половины: разбор описания не должен считаться, когда просят один номер.
      const ids = await planOf('SELECT id FROM agent_route_knowledge');
      expect(ids).toContain('kamchatka_routes');
      expect(ids).toContain('places');
      expect(ids).not.toContain('to_tsvector');

      // Мало назвать индекс: с `OR` база проходит его целиком. Нужен отбор по номеру.
      const tours = await planOf(
        `SELECT 1 FROM (SELECT id AS route_id FROM _agent_route_knowledge_legacy) v
          WHERE ${routeToursKeySql('v', "'00000000-0000-4000-8000-000000000001'::uuid")}`);
      expect(tours).toMatch(/idx_agent_route_knowledge_legacy_id[\s\S]*Index Cond: \([^\n]*\bid = ANY/);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('JIT выключен у роли в этой базе (1642), и диагностика каталога это называет', async () => {
    const jitOfNewConnection = async () => {
      const c = new Client({ connectionString: process.env.DATABASE_URL });
      await c.connect();
      try { return (await c.query<{ jit: string }>('SHOW jit')).rows[0].jit; } finally { await c.end(); }
    };
    const migration = readFileSync(join(process.cwd(), 'migrations', '1642_role_jit_off.sql'), 'utf-8');
    // Настройка роли в базу-копию не переходит, поэтому миграция играется здесь.
    expect(await jitOfNewConnection()).toBe('on');
    await pool.query(migration);
    await pool.query(migration);
    expect(await jitOfNewConnection()).toBe('off');

    vi.stubEnv('CRON_SECRET', 'diag-pg-secret');
    try {
      const { GET } = await import('@/app/api/cron/catalog-diag/route');
      const res = await GET(new NextRequest('http://x/api/cron/catalog-diag', { headers: { authorization: 'Bearer diag-pg-secret' } }));
      const body = await res.json() as { steps: Array<{ step: string; ok: boolean; ms?: number; candidates?: Array<Record<string, string>> }> };
      expect(body.steps.filter((x) => !x.ok)).toEqual([]);
      const settings = body.steps.find((x) => /настройки базы/.test(x.step))?.candidates ?? [];
      expect(settings.map((x) => x.name)).toContain('jit');
      const plan = body.steps.find((x) => /^план/.test(x.step))?.candidates ?? [];
      expect(plan.map((x) => x['QUERY PLAN']).join('\n')).toMatch(/Execution Time/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('статья «Долина гейзеров» (1579): история и правила, без среза цен; сезон — словами посадочной; повтор ничего не меняет', async () => {
    // Статьи заведены на проде загрузчиком: миграции их только правят. Строка своя, текст кладёт 1471.
    const migration = (f: string) => pool.query(readFileSync(join(process.cwd(), 'migrations', f), 'utf-8'));
    await pool.query(`INSERT INTO articles (slug, title, body, topic) VALUES ('dolina-gejzerov', 'Долина Гейзеров', 'прежний текст', 'Вулканы и гейзеры')`);
    await migration('1471_articles_rewritten_texts.sql');
    await migration('1579_geyser_article_role.sql');
    const read = async () => (await pool.query<{ title: string; meta_title: string; meta_description: string; body: string; updated_at: Date }>(
      `SELECT title, meta_title, meta_description, body, updated_at FROM articles WHERE slug = 'dolina-gejzerov'`,
    )).rows[0];
    const a = await read();
    expect(a.title).toBe('Долина гейзеров: история, гейзеры и правила заповедника');
    expect(a.meta_description.length).toBeLessThanOrEqual(160);
    expect(`${a.title} ${a.meta_title} ${a.meta_description}`).not.toMatch(/сколько стоит|как попасть|₽/);
    expect(a.body).not.toMatch(/₽/);
    expect(a.body.match(/основной сезон — с начала июля/g)).toHaveLength(2);
    expect(a.body).toContain('https://vedarai.ru/dolina-gejzerov-ekskursiya)');
    expect(a.body).toContain('## Как менялась долина после открытия в 1941 году');
    await migration('1579_geyser_article_role.sql');
    expect(await read()).toEqual(a);
  });

  it('статьи /articles (1607): ноябрьских цен, числа туров и «на 20 ноября» нет; повтор ничего не меняет', async () => {
    const dir = join(process.cwd(), 'migrations');
    const sql = (f: string) => readFileSync(join(dir, f), 'utf-8');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql') && parseInt(f, 10) >= 1471 && /UPDATE articles/.test(sql(f)))
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const slugs = [...new Set([...sql('1471_articles_rewritten_texts.sql').matchAll(/WHERE slug = '([^']+)'/g)].map((m) => m[1]))];
    await pool.query(
      `INSERT INTO articles (slug, title, body) SELECT s, s, 'прежний текст' FROM unnest($1::text[]) s ON CONFLICT (slug) DO NOTHING`, [slugs]);
    for (const f of files) await pool.query(sql(f));
    const read = async () => (await pool.query<{ slug: string; body: string; meta_description: string | null; updated_at: Date }>(
      'SELECT slug, body, meta_description, updated_at FROM articles WHERE slug = ANY($1::text[]) ORDER BY slug', [slugs])).rows;
    const rows = await read();
    expect(rows.length).toBe(slugs.length);
    for (const a of rows) {
      const lines = a.body.split('\n');
      expect(lines.filter((l) => /каталогу Ведара на \d|на 20 ноября|20\.11\.2026|действовало сообщение/i.test(l)), a.slug).toEqual([]);
      expect(lines.filter((l) => /свободн[а-яё]+ (дат|мест)[^.|]*\d{1,2} [а-я]+ 20\d\d/i.test(l)), a.slug).toEqual([]);
      // Рубли остались только у перевозчиков — и названы прайсом.
      expect(lines.filter((l) => l.includes('₽') && !/прайс/i.test(l)), a.slug).toEqual([]);
      expect(lines.filter((l) => !/^\d+\. /.test(l) && /\d+ тур(а|ов)?(?![а-яё])/.test(l)), a.slug).toEqual([]);
      expect(a.meta_description ?? '', a.slug).not.toMatch(/цен[аы] (туров|прогулок)/);
    }
    const month = rows.find((a) => a.slug === 'kogda-luchshe-ehat-na-kamchatku')!.body;
    expect(month).toContain('| Месяц | Что идёт | Рыба в сезоне |\n|---|---|---|\n| Январь | обзорные экскурсии');
    expect(month).toContain('[«Когда ехать на Камчатку»](/kogda-ehat-na-kamchatku)');
    await pool.query(sql('1607_articles_no_november_snapshot.sql'));
    expect(await read()).toEqual(rows);
  });

  it('exclude_articles: статья без длины и сложности — вне выдачи; двойник с цифрами — остаётся; счёт тот же', async () => {
    const all = await list({});
    expect(all.titles).toEqual(expect.arrayContaining(['Т Посёлок Эссо', 'Т Озеро Ажабачье']));
    const r = await list({ exclude_articles: 'true' });
    expect(r.titles).not.toContain('Т Посёлок Эссо');
    expect(r.titles).not.toContain('Т Озеро Ажабачье');
    expect(r.titles).toEqual(expect.arrayContaining(['Т Статья с длиной', 'Т Статья со сложностью', 'Т Пусто 1']));
    expect(r.total).toBe(all.total - 2);
    expect(r.titles).toHaveLength(r.total);
  });

  it('recommended: маршруты с кадром — первыми; страницы не теряют и не повторяют записи', async () => {
    const r = await list({ sort: 'recommended', exclude_articles: 'true' });
    expect(r.titles.slice(0, 2).sort()).toEqual(['Т Кадр из payload А', 'Т Кадр из payload Б']);
    const pages: string[] = [];
    for (let page = 1; page <= 4; page++) {
      const { items } = await queryCatalog(schema.parse({ kind: 'route', sort: 'recommended', exclude_articles: 'true', limit: '3', page: String(page) }));
      pages.push(...items.map((i) => i.title));
    }
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages.slice().sort()).toEqual(r.titles.slice().sort());
  });

  it('по длине: записанное по возрастанию/убыванию, «не записано» — в конце в обе стороны', async () => {
    const asc = (await list({ sort: 'length_asc', exclude_articles: 'true' })).titles;
    const desc = (await list({ sort: 'length_desc', exclude_articles: 'true' })).titles;
    const known = (t: string[]) => t.filter((x) => !['Т Пусто 3', 'Т Статья со сложностью'].includes(x));
    expect(known(asc).slice(0, 3)).toEqual(['Т Пусто 1', 'Т Статья с длиной', 'Т Кадр из payload А']);
    expect(known(desc).slice(0, 2)).toEqual(['Т Кадр из payload Б', 'Т Пусто 2']);
    expect(asc.slice(-2).sort()).toEqual(['Т Пусто 3', 'Т Статья со сложностью']);
    expect(desc.slice(-2).sort()).toEqual(['Т Пусто 3', 'Т Статья со сложностью']);
  });

  it('по сложности: лёгкий … экстремальный; не записана и «лёгкий» при 15 км — в конце', async () => {
    const asc = (await list({ sort: 'difficulty_asc', exclude_articles: 'true' })).titles;
    expect(asc.slice(0, 5)).toEqual(['Т Пусто 1', 'Т Кадр из payload А', 'Т Кадр из payload Б', 'Т Статья со сложностью', 'Т Пусто 2']);
    expect(asc.slice(5).sort()).toEqual(['Т Лёгкий, но 15 км', 'Т Пусто 3', 'Т Статья с длиной']);
    const desc = (await list({ sort: 'difficulty_desc', exclude_articles: 'true' })).titles;
    expect(desc[0]).toBe('Т Пусто 2');
    expect(desc.slice(5).sort()).toEqual(['Т Лёгкий, но 15 км', 'Т Пусто 3', 'Т Статья с длиной']);
  });

  it('Bugbot: сложность двойника только в metadata.difficulty — карточка её показывает, двойник остаётся', async () => {
    await pool.query(
      `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, distance_km, difficulty, metadata)
       VALUES ('hiking', 'Т Статья со сложностью в metadata', 'kl-metadata-slozhnost', TRUE, 53.25, 158.83, NULL, NULL, '{"difficulty":"hard"}'::jsonb),
              ('hiking', 'Т Статья с пустой сложностью в metadata', 'kl-metadata-pusto', TRUE, 53.25, 158.83, NULL, '  ', '{"difficulty":" "}'::jsonb)`,
    );
    const r = await list({ exclude_articles: 'true' });
    expect(r.titles).toContain('Т Статья со сложностью в metadata');
    expect(r.titles).not.toContain('Т Статья с пустой сложностью в metadata');
    const { items } = await queryCatalog(schema.parse({ kind: 'route', exclude_articles: 'true', limit: '2000' }));
    expect(items.find((i) => i.title === 'Т Статья со сложностью в metadata')?.difficulty).toBe('hard');
  });

  it('Bugbot: слитый или скрытый двойник kl-* с тем же id не прячет живой маршрут', async () => {
    // Живой маршрут: id VIEW = ark_id. Чужая строка с id = этому ark_id —
    // статья kl-* без цифр, слитая или скрытая: во VIEW её нет, но поиск
    // «по обоим id» её находил и убирал живой маршрут.
    const cases: Array<[string, string, boolean, boolean]> = [
      ['Т Живой при слитом двойнике', 't-zhivoj-slityj', true, false],
      ['Т Живой при скрытом двойнике', 't-zhivoj-skrytyj', false, true],
    ];
    for (const [title, slug, merged, hidden] of cases) {
      const twinId = (await pool.query<{ id: string }>('SELECT uuid_generate_v4()::text AS id')).rows[0].id;
      const live = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, distance_km, difficulty, ark_id)
         VALUES ('hiking', $1::text, $2::text, TRUE, 53.25, 158.83, 11, 'medium', $3::uuid) RETURNING id::text AS id`,
        [title, slug, twinId],
      );
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, slug, is_visible, lat, lng, distance_km, difficulty, merged_into_id)
         VALUES ($1::uuid, 'hiking', $2::text, $3::text, $4::boolean, 53.25, 158.83, NULL, NULL, $5::text)`,
        [twinId, `${title} (двойник)`, `kl-${slug}`, !hidden, merged ? live.rows[0].id : null],
      );
    }
    const all = await list({});
    const r = await list({ exclude_articles: 'true' });
    for (const [title] of cases) {
      expect(all.titles).toContain(title);
      expect(r.titles).toContain(title);
    }
    // сами статьи-двойники без цифр по-прежнему вне выдачи
    expect(r.titles).not.toContain('Т Посёлок Эссо');
    // Само соединение с kamchatka_routes по обоим id может удвоить строку
    // живого маршрута в выдаче — это отдельный вопрос, здесь проверяется отбор.
  });

  // Последней: сцена кладёт свои места и маршруты, прежние считают выдачу.
  describe('Топ-16 МЧС: какой маршрут достаётся месту (#4467, lib/routes/top16-routes)', () => {
    const place = async (id: string, slug: string, name: string, visible = true) => pool.query(
      `INSERT INTO places (id, slug, name, location_type, lat, lng, is_visible)
       VALUES ($1::text, $2::text, $3::text, 'volcano', 52.5, 158.0, $4::boolean)`, [id, slug, name, visible]);
    const route = async (title: string, over: { km?: number | null; difficulty?: string | null; visible?: boolean; meta?: object; ark?: string } = {}) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, distance_km, difficulty, metadata, ark_id)
         VALUES ('hiking', $1::text, NULL, $2::boolean, $3::numeric, $4::text, $5::jsonb, $6::uuid) RETURNING id::text`,
        [title, over.visible ?? true, over.km === undefined ? 10 : over.km, over.difficulty ?? null, JSON.stringify(over.meta ?? {}), over.ark ?? null])).rows[0].id;
    const link = async (routeId: string, placeId: string, kind: string, position = 1) => pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2::text, $3::int, $4::text)`, [routeId, placeId, position, kind]);

    it('одна строка на место: своё имя раньше чужого, путь раньше неразмеченного, «рядом» и скрытое не в счёт', async () => {
      const ark = '11111111-2222-4333-8444-555555555555';
      // Горелый: сквозной переход и свой маршрут — берётся свой, id карточки — ark_id.
      await place('t-gor', 'vulkan-gorelyj', 'Вулкан Горелый');
      await link(await route('Большой переход через юг края', { km: 90 }), 't-gor', 'waypoint');
      await link(await route('Вулкан Горелый', { km: 12.2, difficulty: 'medium', ark }), 't-gor', 'waypoint');
      // Мутновский: одноимённый, но не размеченный, уступает размеченной точке пути.
      await place('t-mut', 'vulkan-mutnovskij', 'Вулкан Мутновский');
      await link(await route('Вулкан Мутновский', { km: 9 }), 't-mut', 'unknown');
      await link(await route('Кратер и каньон', { km: 14, meta: { difficulty: 'hard' } }), 't-mut', 'waypoint');
      // Халактырский пляж: только «рядом» — маршрута к нему нет.
      await place('t-hal', 'halaktyrskij-plyazh', 'Халактырский пляж');
      await link(await route('Скалы Три Брата'), 't-hal', 'nearby');
      // Вачкажец: маршрут скрыт; Толбачик: скрыто само место.
      await place('t-vach', 'vachkazhets', 'Вачкажец');
      await link(await route('Вачкажец', { visible: false }), 't-vach', 'waypoint');
      await place('t-tol', 'vulkan-tolbachik', 'Вулкан Толбачик', false);
      await link(await route('Вулкан Толбачик'), 't-tol', 'waypoint');
      // Место не из списка МЧС.
      await place('t-other', 'drugoe-mesto', 'Другое место');
      await link(await route('Другое место'), 't-other', 'waypoint');

      const { loadTop16Routes } = await import('@/lib/routes/top16-routes');
      const got = await loadTop16Routes();
      expect(got.map((r) => [r.place.slug, r.title, r.distanceKm, r.difficulty])).toEqual([
        ['vulkan-gorelyj', 'Вулкан Горелый', 12.2, 'medium'],
        ['vulkan-mutnovskij', 'Кратер и каньон', 14, 'hard'],
      ]);
      expect(got[0].id).toBe(ark);
    });
  });
});
