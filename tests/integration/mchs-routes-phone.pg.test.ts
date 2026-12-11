/**
 * Телефон МЧС у маршрутов с обязательной регистрацией — на настоящем
 * PostgreSQL (миграция 1545, самопроверка безопасности 06.12).
 *
 * Повод: Watchdog 06.12 — «Safety Self-Check: 8 прогонов подряд без
 * результата» из-за «1 из 102 МЧС-маршрутов без телефона». Миграция 1542
 * поставила Вачкажцу обязательную регистрацию без номера. Здесь судится:
 *   - проверка называет пустой маршрут адресом, а не одним счётом;
 *   - миграция 1545 ставит проверенный номер ЦУКС только пустым (NULL и
 *     пробелы), записанный номер не трогает, маршрут без регистрации — тоже;
 *   - после миграции проверка зелёная.
 *
 * Своя база `mchs_routes_phone_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDatabase } from '../helpers/pg-schema';
import { CUKS_CONSULT_PHONE } from '@/lib/facts/kamchatka';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[mchs-routes-phone.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'mchs_routes_phone_test';
const MIGRATION = readFileSync(join(process.cwd(), 'migrations', '1545_mchs_routes_cuks_phone.sql'), 'utf8');

const R = {
  empty: { id: 'c4500000-0000-4000-8000-000000000001', slug: 'test-mchs-empty', mchs: true, phone: null, visible: true },
  spaces: { id: 'c4500000-0000-4000-8000-000000000002', slug: 'test-mchs-spaces', mchs: true, phone: '   ', visible: true },
  own: { id: 'c4500000-0000-4000-8000-000000000003', slug: 'test-mchs-own-phone', mchs: true, phone: '+7 (4152) 00-00-00', visible: true },
  noReg: { id: 'c4500000-0000-4000-8000-000000000004', slug: 'test-no-mchs', mchs: false, phone: null, visible: true },
  hidden: { id: 'c4500000-0000-4000-8000-000000000005', slug: 'test-mchs-hidden', mchs: true, phone: null, visible: false },
};

withPg('телефон МЧС у маршрутов с обязательной регистрацией (1545)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Чужие маршруты базы (если миграции их завели) — с номером: счёт
    // проверки тогда зависит только от маршрутов сцены.
    await pool.query(`UPDATE kamchatka_routes SET mchs_phone = '+7 (4152) 11-11-11' WHERE mchs_registration_required = TRUE`);
    for (const r of Object.values(R)) {
      await pool.query(
        `INSERT INTO kamchatka_routes (id, slug, category, title, zone, is_visible, mchs_registration_required, mchs_phone)
         VALUES ($1, $2, 'trekking', $2, 'avachinsky', $3, $4, $5)`,
        [r.id, r.slug, r.visible, r.mchs, r.phone],
      );
    }
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  const phoneOf = async (id: string) =>
    (await pool.query<{ mchs_phone: string | null }>('SELECT mchs_phone FROM kamchatka_routes WHERE id = $1', [id])).rows[0]?.mchs_phone ?? null;

  it('проверка называет пустые видимые маршруты адресом; скрытый и без регистрации не считаются', async () => {
    const { runSafetySelfCheck } = await import('@/lib/safety/safety-selfcheck');
    const report = await runSafetySelfCheck();
    const c = report.checks.find((x) => x.id === 'mchs_routes_have_phone');
    expect(c?.pass).toBe(false);
    // Пусты ровно два видимых: NULL и пробелы.
    expect(c?.detail).toMatch(/^2 из \d+ МЧС-маршрутов без телефона: /);
    expect(c?.detail).toContain('test-mchs-empty');
    expect(c?.detail).toContain('test-mchs-spaces');
    expect(c?.detail).not.toContain('test-mchs-hidden');
    expect(c?.detail).not.toContain('test-no-mchs');
    expect(c?.detail).not.toContain('test-mchs-own-phone');
  });

  it('миграция ставит проверенный номер ЦУКС пустым, записанный и маршрут без регистрации не трогает; повтор ничего не меняет', async () => {
    await pool.query(MIGRATION);
    expect(await phoneOf(R.empty.id)).toBe(CUKS_CONSULT_PHONE.value);
    expect(await phoneOf(R.spaces.id)).toBe(CUKS_CONSULT_PHONE.value);
    expect(await phoneOf(R.hidden.id)).toBe(CUKS_CONSULT_PHONE.value);
    expect(await phoneOf(R.own.id)).toBe('+7 (4152) 00-00-00');
    expect(await phoneOf(R.noReg.id)).toBeNull();
    await pool.query(MIGRATION);
    expect(await phoneOf(R.own.id)).toBe('+7 (4152) 00-00-00');
  });

  it('после миграции проверка зелёная', async () => {
    const { runSafetySelfCheck } = await import('@/lib/safety/safety-selfcheck');
    const c = (await runSafetySelfCheck()).checks.find((x) => x.id === 'mchs_routes_have_phone');
    expect(c?.pass).toBe(true);
    expect(c?.detail).toMatch(/^все \d+ МЧС-маршрутов с телефоном$/);
  });
});
