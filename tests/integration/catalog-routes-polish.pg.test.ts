/**
 * Каталог маршрутов /routes на настоящем PostgreSQL (13.12): порядок «кадр —
 * выше», сортировка «по длине» и «по сложности», статьи-двойники «Камчатского
 * лексикона» без цифр маршрута — вне выдачи, счёт и страницы честные.
 *
 * Юнит-проверка текста запроса — tests/unit/routes-catalog-polish.test.tsx;
 * здесь исполняется сам queryCatalog на схеме прода (tests/helpers/pg-schema.ts).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Pool } from 'pg';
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
});
