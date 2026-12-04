/**
 * #3961, шаг 3: дневной предел ИИ кабинета оператора на настоящем PostgreSQL.
 *
 * Мок ответил бы на любой SQL. Что вернут `SUM … FILTER`, `ON CONFLICT … DO
 * UPDATE` и выдержит ли блокировка гонку двух запросов на последнем месте,
 * решает сервер. Счёт идёт через настоящий `transaction()` приложения.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[operator-ai-quota.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'operator_ai_quota_test';
// Полдень по Камчатке 1 декабря: камчатские сутки — 2026-12-01.
const NOON = Date.parse('2026-12-01T00:00:00Z');
const NEXT_DAY = Date.parse('2026-12-02T00:00:00Z');

withPg('дневной предел ИИ кабинета оператора на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let approved = '';
  let pending = '';

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    // Предел ходит пулом приложения — ему нужен тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    const mk = async (slug: string, status: string) => (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
       VALUES ($1, 'operator', '{}', TRUE, TRUE, $1, $2) RETURNING id`,
      [slug, status],
    )).rows[0]!.id;
    approved = await mk('op-ai-approved', 'approved');
    pending = await mk('op-ai-pending', 'pending');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('компания на проверке: пять вызовов за сутки, шестой — отказ и не засчитан; новые сутки — заново', async () => {
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    const out = [];
    for (let i = 0; i < 6; i++) out.push(await takeOperatorAiCall(pending, i % 2 ? 'pdf_import' : 'auto_fill', NOON));
    expect(out.slice(0, 5).every((o) => o.ok)).toBe(true);
    expect(out[5]).toEqual({ ok: false, reason: 'company_limit', limit: 5, approved: false });
    const rows = await pool.query<{ kind: string; n: number }>(
      `SELECT kind, n FROM operator_ai_calls WHERE partner_id = $1 AND day = '2026-12-01' ORDER BY kind`, [pending]);
    expect(rows.rows).toEqual([{ kind: 'auto_fill', n: 3 }, { kind: 'pdf_import', n: 2 }]);
    expect(await takeOperatorAiCall(pending, 'auto_fill', NEXT_DAY)).toMatchObject({ ok: true, used: 1, limit: 5 });
  });

  it('одобренная компания: двадцать вызовов, и два запроса разом на последнем месте не проходят оба', async () => {
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    for (let i = 0; i < 19; i++) expect((await takeOperatorAiCall(approved, 'photo_tags', NOON)).ok).toBe(true);
    const race = await Promise.all([
      takeOperatorAiCall(approved, 'photo_tags', NOON),
      takeOperatorAiCall(approved, 'auto_fill', NOON),
    ]);
    expect(race.filter((o) => o.ok)).toHaveLength(1);
    expect(race.filter((o) => !o.ok)).toEqual([{ ok: false, reason: 'company_limit', limit: 20, approved: true }]);
    const total = await pool.query<{ n: number }>(
      `SELECT SUM(n)::int AS n FROM operator_ai_calls WHERE partner_id = $1 AND day = '2026-12-01'`, [approved]);
    expect(total.rows[0]!.n).toBe(20);
  });

  it('общий потолок кабинетов: при 100 вызовах за сутки отказ и компании со свободным пределом', async () => {
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    const fresh = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
       VALUES ('op-ai-fresh', 'operator', '{}', TRUE, TRUE, 'op-ai-fresh', 'approved') RETURNING id`,
    )).rows[0]!.id;
    // Чужие сутки потолок не трогают: вчерашние 500 вызовов не в счёт.
    await pool.query(
      `INSERT INTO operator_ai_calls (day, partner_id, kind, n) VALUES ('2026-11-30', $1, 'auto_fill', 500)`, [approved]);
    // За 1 декабря уже 25 (5 + 20 из сцен выше); добиваем до 100 строкой третьей компании.
    const third = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
       VALUES ('op-ai-third', 'operator', '{}', TRUE, TRUE, 'op-ai-third', 'approved') RETURNING id`,
    )).rows[0]!.id;
    await pool.query(
      `INSERT INTO operator_ai_calls (day, partner_id, kind, n) VALUES ('2026-12-01', $1, 'auto_fill', 74)`, [third]);
    expect(await takeOperatorAiCall(fresh, 'auto_fill', NOON)).toMatchObject({ ok: true, used: 1 });
    expect(await takeOperatorAiCall(fresh, 'auto_fill', NOON)).toEqual({ ok: false, reason: 'cabinets_limit' });
  });

  it('удалили компанию — её счёт уходит с ней', async () => {
    const gone = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
       VALUES ('op-ai-gone', 'operator', '{}', TRUE, TRUE, 'op-ai-gone', 'approved') RETURNING id`,
    )).rows[0]!.id;
    await pool.query(`INSERT INTO operator_ai_calls (day, partner_id, kind) VALUES ('2026-12-01', $1, 'auto_fill')`, [gone]);
    await pool.query(`DELETE FROM partners WHERE id = $1`, [gone]);
    const left = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM operator_ai_calls WHERE partner_id = $1`, [gone]);
    expect(left.rows[0]!.n).toBe(0);
  });
});
