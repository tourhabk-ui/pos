/**
 * Наблюдения туристов у маршрута на настоящем PostgreSQL (#5040).
 *
 * Мок ответил бы на любой SQL. Здесь сервер решает то, ради чего блок
 * заведён: неодобренное не видно, одобренное видно, пятнадцатидневное не
 * видно, далёкое от маршрута не видно, свежие первыми и не больше предела.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[route-observations.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'route_observations_test';
// Опорная точка маршрута — Авачинский перевал (примерно).
const ANCHOR = { lat: 53.2, lng: 158.82 };

withPg('наблюдения туристов у маршрута на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let lib: typeof import('@/lib/routes/route-observations');
  const q = <T,>(sql: string, params: unknown[]) => pool.query(sql, params) as unknown as Promise<{ rows: T[] }>;

  const report = (opts: { text: string; status?: string; daysAgo?: number; lat?: number; lng?: number }) => pool.query(
    `INSERT INTO trail_reports (report_type, text, lat, lng, status, created_at)
     VALUES ('trail', $1::text, $2::float8, $3::float8, $4::varchar, NOW() - ($5::int * interval '1 day'))`,
    [opts.text, opts.lat ?? ANCHOR.lat, opts.lng ?? ANCHOR.lng, opts.status ?? 'approved', opts.daysAgo ?? 0],
  );

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    lib = await import('@/lib/routes/route-observations');
  }, 300_000);

  beforeEach(async () => { await pool.query('DELETE FROM trail_reports'); });

  afterAll(async () => { await pool?.end().catch(() => undefined); });

  it('неодобренное не видно, одобренное видно с давностью, пятнадцатидневное не видно', async () => {
    await report({ text: 'Брод по колено', daysAgo: 3 });
    await report({ text: 'Ждёт модерации', status: 'pending' });
    await report({ text: 'Отклонено', status: 'rejected' });
    await report({ text: 'Старое', daysAgo: 15 });
    const r = await lib.loadRouteObservations([ANCHOR], q);
    expect(r.state).toBe('ok');
    if (r.state !== 'ok') return;
    expect(r.items.map((o) => o.text)).toEqual(['Брод по колено']);
    expect(r.items[0]).toMatchObject({ daysAgo: 3, typeLabel: 'Состояние тропы', km: 0 });
  });

  it('в радиусе видно, за радиусом нет; без координаты нет', async () => {
    await report({ text: 'Рядом', lat: ANCHOR.lat + 0.018 }); // ~2 км к северу
    await report({ text: 'Далеко', lat: ANCHOR.lat + 0.09 }); // ~10 км
    await pool.query(`INSERT INTO trail_reports (report_type, text, status) VALUES ('bear', 'Без координаты', 'approved')`);
    const r = await lib.loadRouteObservations([ANCHOR, { lat: 53.0, lng: 158.5 }], q);
    expect(r.state === 'ok' && r.items.map((o) => o.text)).toEqual(['Рядом']);
    expect(r.state === 'ok' && r.items[0]!.km).toBeGreaterThan(1.8);
    expect(r.state === 'ok' && r.items[0]!.km).toBeLessThan(2.2);
  });

  it('свежие первыми и не больше предела', async () => {
    for (let d = 0; d < lib.OBSERVATION_LIMIT + 2; d++) await report({ text: `день ${d}`, daysAgo: d });
    const r = await lib.loadRouteObservations([ANCHOR], q);
    expect(r.state === 'ok' && r.items.map((o) => o.text)).toEqual(
      Array.from({ length: lib.OBSERVATION_LIMIT }, (_, d) => `день ${d}`),
    );
  });

  it('отметки состояния пути (миграция 1676): CHECK пропускает все девять, чужую — нет; на маршруте — с названием', async () => {
    const { TRAIL_CONDITION_TYPES: values } = await import('@/lib/safety/report-type-labels');
    for (const v of values) {
      await pool.query(`INSERT INTO trail_reports (report_type, text, status) VALUES ($1::varchar, 'отметка', 'rejected')`, [v]);
    }
    await expect(pool.query(`INSERT INTO trail_reports (report_type, text) VALUES ('ford_waist', 'Брод по пояс')`))
      .rejects.toMatchObject({ code: '23514' });
    await pool.query(
      `INSERT INTO trail_reports (report_type, text, lat, lng, status) VALUES ('ford_knee', 'Брод: по колено', $1::float8, $2::float8, 'approved')`,
      [ANCHOR.lat, ANCHOR.lng],
    );
    const r = await lib.loadRouteObservations([ANCHOR], q);
    expect(r.state === 'ok' && r.items.map((o) => [o.type, o.typeLabel, o.text])).toEqual([['ford_knee', 'Брод: по колено', 'Брод: по колено']]);
  });

  it('ничего нет — пустой список с исходом «проверили»', async () => {
    expect(await lib.loadRouteObservations([ANCHOR], q)).toEqual({ state: 'ok', items: [] });
  });
});
