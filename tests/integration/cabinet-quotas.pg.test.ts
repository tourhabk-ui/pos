/**
 * #3961, шаг 4: квоты кабинета оператора на настоящем PostgreSQL.
 *
 * Мок ответил бы на любой SQL. Создание тура идёт настоящим `createTour`
 * (та же транзакция, что у формы и CSV-импорта), счёт загрузок — настоящим
 * `takeOperatorUpload`. Выдержит ли блокировка по компании гонку двух
 * запросов на последнем месте и что вернут счётчики, решает сервер.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[cabinet-quotas.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'cabinet_quotas_test';
// Полдень по Камчатке 1 декабря: камчатские сутки — 2026-12-01.
const NOON = Date.parse('2026-12-01T00:00:00Z');

const TOUR = {
  title: 'Вулкан Горелый — восхождение', location_type: 'volcano', activity_type: 'trekking',
  location_name: 'Вулкан Горелый', base_price: 15000, max_participants: 8,
};

withPg('квоты кабинета оператора на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let userId = '';

  const company = async (slug: string, status: string): Promise<string> => (await pool.query<{ id: string }>(
    `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
     VALUES ($1, 'operator', '{}', TRUE, TRUE, $1, $2) RETURNING id`,
    [slug, status],
  )).rows[0]!.id;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    userId = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('quota-op@test', 'op', 'x', 'operator') RETURNING id`,
    )).rows[0]!.id;
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('профиль на проверке: десять туров заводятся, одиннадцатый — отказ; удалённый тур освобождает место', async () => {
    const { createTour, CreateTourSchema } = await import('@/lib/api/operator-tours');
    const { TourQuotaReached } = await import('@/lib/operators/cabinet-quotas');
    const op = await company('quota-pending', 'pending');
    const input = CreateTourSchema.parse(TOUR);
    for (let i = 0; i < 10; i++) await createTour(op, userId, input);
    await expect(createTour(op, userId, input)).rejects.toBeInstanceOf(TourQuotaReached);
    const count = async () => (await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1`, [op])).rows[0]!.n;
    expect(await count()).toBe(10);
    await pool.query(
      `UPDATE operator_tours SET deleted_at = NOW() WHERE id = (SELECT MIN(id) FROM operator_tours WHERE operator_id = $1)`, [op]);
    await createTour(op, userId, input);
    expect(await count()).toBe(11);
  });

  it('два тура разом на последнем месте: проходит один', async () => {
    const { createTour, CreateTourSchema } = await import('@/lib/api/operator-tours');
    const { TourQuotaReached } = await import('@/lib/operators/cabinet-quotas');
    const op = await company('quota-race', 'none');
    const input = CreateTourSchema.parse(TOUR);
    for (let i = 0; i < 9; i++) await createTour(op, userId, input);
    const race = await Promise.allSettled([createTour(op, userId, input), createTour(op, userId, input)]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = race.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(TourQuotaReached);
    const n = (await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1 AND deleted_at IS NULL`, [op])).rows[0]!.n;
    expect(n).toBe(10);
  });

  it('одобренная компания: предела туров нет', async () => {
    const { createTour, CreateTourSchema } = await import('@/lib/api/operator-tours');
    const op = await company('quota-approved', 'approved');
    const input = CreateTourSchema.parse(TOUR);
    for (let i = 0; i < 12; i++) await createTour(op, userId, input);
    const n = (await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1`, [op])).rows[0]!.n;
    expect(n).toBe(12);
  });

  it('загрузки: тридцать за сутки до одобрения, двое разом на последнем месте — проходит одна; одобренной — 300', async () => {
    const { takeOperatorUpload } = await import('@/lib/operators/cabinet-quotas');
    const pending = await company('upload-pending', 'pending');
    for (let i = 0; i < 29; i++) expect((await takeOperatorUpload(pending, NOON)).ok).toBe(true);
    const race = await Promise.all([takeOperatorUpload(pending, NOON), takeOperatorUpload(pending, NOON)]);
    expect(race.filter((o) => o.ok)).toHaveLength(1);
    expect(race.find((o) => !o.ok)).toEqual({ ok: false, reason: 'daily_limit', limit: 30, approved: false });
    const row = await pool.query<{ n: number }>(`SELECT n FROM operator_uploads WHERE partner_id = $1 AND day = '2026-12-01'`, [pending]);
    expect(row.rows[0]!.n).toBe(30);

    const approved = await company('upload-approved', 'approved');
    await pool.query(`INSERT INTO operator_uploads (day, partner_id, n) VALUES ('2026-12-01', $1, 299)`, [approved]);
    expect(await takeOperatorUpload(approved, NOON)).toEqual({ ok: true, used: 300, limit: 300 });
    expect(await takeOperatorUpload(approved, NOON)).toMatchObject({ ok: false, reason: 'daily_limit', limit: 300, approved: true });
  });
});
