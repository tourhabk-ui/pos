/**
 * Дыры каталога на настоящем PostgreSQL (#4476): вид без живого тура — дыра, с
 * живыми турами двух компаний — нет; спроса в журнале нет — «не измерен».
 *
 * Запуск: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл
 * честно пропускается (не прогнан, а не зелёный).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[partner-gaps.pg] KERNEL_PG_TEST_URL не задан — тесты пропущены (не прогнаны, а не зелёные)');

const A = 'b1300000-0000-4000-8000-000000000001';
const B = 'b1300000-0000-4000-8000-000000000002';

withPg('дыры каталога', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'partner_gaps_test');
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Сцена своя: туры из миграций с витрины снимаются, журнал MCP пуст.
    await pool.query('UPDATE operator_tours SET is_published = FALSE');
    await pool.query('DELETE FROM mcp_tool_calls');
    for (const [id, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`, [id, `Дыры тест ${n}`, `gaps-test-${n}`]);
    }
    const tour = (op: string, type: string, end: string, published = true) => pool.query(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit, min_participants,
                                   max_participants, duration_hours, difficulty, is_active, is_published, season_start, season_end)
       VALUES ($1::uuid, $2, $3, $4, 1000, 'per_person', 1, 10, 8, 'easy', TRUE, $5, CURRENT_DATE - 200, CURRENT_DATE + $6::int)`,
      [op, `${type} ${op.slice(-1)}`, `gaps-${type}-${op.slice(-1)}`, type, published, end]);
    await tour(A, 'rafting', '30'); await tour(B, 'rafting', '30');
    await tour(A, 'fishing', '30');
    await tour(A, 'bears', '-60'); await tour(B, 'bears', '-60');
    await tour(A, 'diving', '30', false);
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  const load = async () => (await import('@/lib/partners/catalog-gaps')).loadCatalogGaps();
  type Report = Awaited<ReturnType<typeof load>>;
  const type = (r: Report, key: string) => r.gaps.find((g) => g.shelf === 'tour_type' && g.key === key);

  it('живой вид у двух компаний — не дыра; черновик, прошедший сезон и одна компания — дыра', async () => {
    const r = await load();
    expect(r.failures).toEqual([]);
    expect(r.tours).toBe(5);
    expect(type(r, 'rafting')).toBeUndefined();
    expect(type(r, 'diving')?.reason).toBe('none');
    expect(type(r, 'bears')?.reason).toBe('season_over');
    expect(type(r, 'fishing')?.reason).toBe('one_company');
  });

  it('снаряжение, которого нет в наличии, предложением не считается', async () => {
    await pool.query('DELETE FROM gear_items');
    await pool.query(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, quantity, available_quantity, is_active, moderation_status)
       VALUES ($1::uuid, 'Палатка', 'camping', 500, 1, 0, TRUE, 'approved')`, [A]);
    const gear = async () => (await load()).gaps.find((g) => g.key === 'gear')?.companies;
    expect(await gear()).toBe(0);
    await pool.query('UPDATE gear_items SET available_quantity = 1');
    expect(await gear()).toBe(1);
  });

  it('журнал пуст — «не измерен»; со спросом — число, и спрошенное стоит первым', async () => {
    expect(type(await load(), 'diving')?.demand).toEqual({ state: 'not_measured' });
    await pool.query(
      `INSERT INTO mcp_tool_calls (tool, ok, is_self, arg_key, arg_value)
       VALUES ('get_tours', TRUE, FALSE, 'activity_type', 'дайвинг'), ('get_tours', TRUE, TRUE, 'activity_type', 'рыбалка')`);
    const r = await load();
    expect(r.gaps[0].key).toBe('diving');
    expect(type(r, 'diving')?.demand).toEqual({ state: 'measured', calls: 1 });
    // Свой вызов спросом не считается.
    expect(type(r, 'fishing')?.demand).toEqual({ state: 'measured', calls: 0 });
  });
});
