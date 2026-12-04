/**
 * #3961, шаг 4: квоты кабинета оператора на настоящем PostgreSQL.
 *
 * Мок ответил бы на любой SQL. Создание тура идёт настоящим `createTour`
 * (та же транзакция, что у формы и CSV-импорта) и `createOwnTourDraft` (свои
 * туры гида), счёт загрузок — настоящим `takeUploads`. Выдержит ли блокировка по компании гонку двух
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

  it('свои туры гида: десять до одобрения карточки, одиннадцатый — отказ (проверка безопасности #4027)', async () => {
    const { createOwnTourDraft } = await import('@/lib/guides/own-tour-create');
    const { TourQuotaReached } = await import('@/lib/operators/cabinet-quotas');
    const { transaction } = await import('@/lib/database');
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug, profile_status)
       VALUES ('quota-guide', 'guide', '{}', FALSE, FALSE, 'quota-guide', 'none') RETURNING id`,
    )).rows[0]!.id;
    const input = { title: 'Прогулка к водопаду', base_price: 5000, price_unit: 'per_person', max_participants: 6, description: 'Короткая прогулка к водопаду' };
    for (let i = 0; i < 10; i++) {
      const made = await transaction((c) => createOwnTourDraft(c, { ownerId: guide, userId, input }));
      expect(made.outcome).toBe('created');
    }
    await expect(transaction((c) => createOwnTourDraft(c, { ownerId: guide, userId, input }))).rejects.toBeInstanceOf(TourQuotaReached);
    const n = (await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1`, [guide])).rows[0]!.n;
    expect(n).toBe(10);
  });

  it('загрузки: компания на проверке — тридцать, двое разом на последнем месте проходит одна; одобренной — 300', async () => {
    const { takeUploads } = await import('@/lib/operators/cabinet-quotas');
    const pending = await company('upload-pending', 'pending');
    const P = { kind: 'partner', id: pending } as const;
    for (let i = 0; i < 29; i++) expect((await takeUploads(P, 1, NOON)).ok).toBe(true);
    const race = await Promise.all([takeUploads(P, 1, NOON), takeUploads(P, 1, NOON)]);
    expect(race.filter((o) => o.ok)).toHaveLength(1);
    expect(race.find((o) => !o.ok)).toEqual({ ok: false, reason: 'daily_limit', limit: 30, scope: 'company_pending' });
    const row = await pool.query<{ n: number }>(`SELECT n FROM account_uploads WHERE subject = $1 AND day = '2026-12-01'`, [`partner:${pending}`]);
    expect(row.rows[0]!.n).toBe(30);

    const approved = await company('upload-approved', 'approved');
    await pool.query(`INSERT INTO account_uploads (day, subject, n) VALUES ('2026-12-01', $1, 299)`, [`partner:${approved}`]);
    expect(await takeUploads({ kind: 'partner', id: approved }, 1, NOON)).toEqual({ ok: true, used: 300, limit: 300 });
    expect(await takeUploads({ kind: 'partner', id: approved }, 1, NOON)).toMatchObject({ ok: false, reason: 'daily_limit', limit: 300, scope: 'company_approved' });
  });

  it('загрузки аккаунта без компании: тридцать за сутки, пачка из пяти при 28 не засчитана целиком', async () => {
    const { takeUploads } = await import('@/lib/operators/cabinet-quotas');
    const U = { kind: 'user', id: userId } as const;
    expect(await takeUploads(U, 28, NOON)).toEqual({ ok: true, used: 28, limit: 30 });
    expect(await takeUploads(U, 5, NOON)).toEqual({ ok: false, reason: 'daily_limit', limit: 30, scope: 'account' });
    const row = await pool.query<{ n: number }>(`SELECT n FROM account_uploads WHERE subject = $1 AND day = '2026-12-01'`, [`user:${userId}`]);
    expect(row.rows[0]!.n).toBe(28);
    expect(await takeUploads(U, 2, NOON)).toEqual({ ok: true, used: 30, limit: 30 });
    // Чужой текст в субъекте счётчик не примет: только partner:/user: и UUID.
    await expect(pool.query(`INSERT INTO account_uploads (day, subject, n) VALUES ('2026-12-01', 'кто-то', 1)`)).rejects.toMatchObject({ code: '23514' });
  });
});
