/**
 * Маршрут к месту Топ-16 МЧС — на настоящем PostgreSQL (#4467,
 * lib/routes/top16-routes): какой маршрут достаётся месту и какие места
 * остаются без строки. Без KERNEL_PG_TEST_URL файл честно пропускается.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Pool } from 'pg';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

withPg('Топ-16 МЧС: место → маршрут', () => {
  let pool: Pool;
  let load: typeof import('@/lib/routes/top16-routes').loadTop16Routes;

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

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'top16_routes_test');
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    ({ loadTop16Routes: load } = await import('@/lib/routes/top16-routes'));
    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places CASCADE');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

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

    const got = await load();
    expect(got.map((r) => [r.place.slug, r.title, r.distanceKm, r.difficulty])).toEqual([
      ['vulkan-gorelyj', 'Вулкан Горелый', 12.2, 'medium'],
      ['vulkan-mutnovskij', 'Кратер и каньон', 14, 'hard'],
    ]);
    expect(got[0].id).toBe(ark);
  });
});
