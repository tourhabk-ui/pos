/**
 * Возврат людей по ярлыкам первого просмотра визита (#4945) — на PostgreSQL.
 *
 * Судится то, что решает база: ярлыки только живых туристов, визит — единица,
 * когорты по ISO-неделям камчатских суток, «не узнать» отдельно от «впервые».
 * Без KERNEL_PG_TEST_URL файл пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { readReturning, returningLine } from '@/lib/analytics/returning';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[returning.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'returning_test';
const now = new Date();
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

withPg('возврат людей', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('TRUNCATE page_views');
    const view = (at: string, hash: string, bucket: string | null, cohort: string | null, bot = false) => pool.query(
      `INSERT INTO page_views (path, visitor_hash, session_id, is_bot, is_self, client_beacon, ip_hash, dwell_ms, created_at, return_bucket, cohort_week, referrer)
       VALUES ('/', $1, $2, $3, FALSE, TRUE, $4, 20000, $5, $6, $7, 'https://yandex.ru/')`,
      [hash, `s-${hash}`, bot, `ip-${hash}`, at, bucket, cohort]);
    await view(ago(100), 'a', 'new', '2026-W53');
    await view(ago(90), 'a', null, null); // второй просмотр визита — без ярлыка
    await view(ago(80), 'b', 'd1_7', '2026-W52');
    await view(ago(70), 'c', 'd8_30', '2026-W50');
    await view(ago(60), 'd', 'same_day', '2026-W53');
    await view(ago(50), 'e', 'unknown', null);
    await view(ago(40), 'bot', 'd1_7', '2026-W52', true); // бот — мимо
  });

  afterAll(async () => {
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('визиты по ярлыку, только живые туристы', async () => {
    const r = await readReturning(new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 60_000), pool as never);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.by).toEqual({ new: 1, same_day: 1, d1_7: 1, d8_30: 1, d30_plus: 0, unknown: 1 });
    expect(r.value.visits).toBe(5);
    expect(r.value.returned_other_day).toBe(2);
    expect(returningLine(r, 'за неделю')).toBe('Возврат за неделю: из 5 визитов вернулись в другой день 2 (через 1–7 дней 1, 8–30 — 1, позже — 0), впервые 1, не узнать 1');
  });

  it('когорты: неделя визита × неделя первого визита, без «не узнать»', async () => {
    const r = await readReturning(new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 60_000), pool as never);
    if (!r.ok) throw new Error(r.error);
    const total = r.value.cohorts.reduce((s, c) => s + c.visits, 0);
    expect(total).toBe(4);
    expect(new Set(r.value.cohorts.map((c) => c.cohort_week))).toEqual(new Set(['2026-W53', '2026-W52', '2026-W50']));
    for (const c of r.value.cohorts) expect(c.visit_week).toMatch(/^\d{4}-W\d{2}$/);
  });

  it('до миграции 1671 отчёт выполняется: ярлыков нет, а не «не прочитано»', async () => {
    // Bugbot после влития PR 4996: колонки читались напрямую, и без миграции
    // строка дайджеста становилась «не прочитано».
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE page_views DROP COLUMN return_bucket, DROP COLUMN cohort_week');
      const r = await readReturning(new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 60_000), client as never);
      expect(r.ok).toBe(true);
      expect(returningLine(r, 'за неделю')).toBe('Возврат за неделю: визитов с отметкой нет');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('пустое окно — «визитов с отметкой нет»', async () => {
    const r = await readReturning(new Date(now.getTime() - 9 * 86_400_000), new Date(now.getTime() - 8 * 86_400_000), pool as never);
    expect(returningLine(r, 'за неделю')).toBe('Возврат за неделю: визитов с отметкой нет');
  });
});
