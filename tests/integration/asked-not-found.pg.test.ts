/**
 * «Спрашивали — не нашли» на настоящем PostgreSQL (#5019).
 *
 * Мок ответил бы на любой SQL; здесь судится то, что решает база:
 *  - спрашивающий — пара (суточный ключ, сутки): один агент, позвавший одно и
 *    то же трижды за сутки, — один спрашивающий, а тот же ключ на другие
 *    сутки — второй;
 *  - свои вызовы (`is_self`) и пробы (смоук деплоя в `mcp_clients`) не
 *    считаются;
 *  - полные ответы, ответы без значения и вызовы старше окна не считаются;
 *  - одинаковые запросы в разном регистре и с ё/е склеиваются.
 *
 * Своя база `asked_not_found_test`. Без KERNEL_PG_TEST_URL файл пропускается —
 * «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';

const holder = vi.hoisted(() => ({ pool: null as null | { query: (sql: string, params?: unknown[]) => Promise<unknown> } }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => holder.pool!.query(sql, params) },
}));

import { createTestDatabase } from '../helpers/pg-schema';
import { queryAskedNotFound } from '@/lib/analytics/asked-not-found';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
const TEST_DB = 'asked_not_found_test';

if (!PG_URL) {
  console.warn('[asked-not-found.pg] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

// a1, a2 — внешние агенты; smoke — проба деплоя.
const SEED = `
INSERT INTO mcp_clients (caller_hash, day, client_name)
  SELECT h, (NOW() - (d || ' days')::interval)::date, n
    FROM (VALUES ('a1', 'trip-planner'), ('a2', 'claude-ai'), ('smoke', 'vedar-deploy-smoke')) AS c(h, n),
         generate_series(0, 12) d;
INSERT INTO mcp_tool_calls (tool, ok, caller_hash, created_at, error_code, arg_key, arg_value, is_self) VALUES
  -- Одни сутки — часами вчерашнего дня, а не отступом от NOW(): с 00:00 до 02:00
  -- UTC «день и два часа назад» — уже другие сутки, и набор краснел (02.01).
  -- «дайвинг»: a1 трижды за одни сутки и ещё раз на другие, a2 один раз (ё/е и регистр) — 3 спрашивающих, 5 вызовов
  ('get_tours', TRUE, 'a1', CURRENT_DATE - interval '12 hours', 'nothing_found', 'activity_type', 'дайвинг', FALSE),
  ('get_tours', TRUE, 'a1', CURRENT_DATE - interval '13 hours', 'nothing_found', 'activity_type', 'дайвинг', FALSE),
  ('get_tours', TRUE, 'a1', CURRENT_DATE - interval '14 hours', 'nothing_found', 'activity_type', 'Дайвинг', FALSE),
  ('get_tours', TRUE, 'a1', NOW() - interval '3 days',       'nothing_found', 'activity_type', 'дайвинг', FALSE),
  ('get_tours', TRUE, 'a2', NOW() - interval '2 days',       'nothing_found', 'activity_type', 'ДАЙВИНГ ', FALSE),
  -- место без ответа: один спрашивающий
  ('get_place_info', TRUE, 'a2', NOW() - interval '2 days', 'nothing_found', 'name', 'Озеро Дальнее', FALSE),
  -- не в счёт: свой вызов, проба, полный ответ, без значения, старше окна, скрытое
  ('get_place_info', TRUE, 'a1', NOW() - interval '1 day',  'nothing_found', 'name', 'Своё место', TRUE),
  ('get_place_info', TRUE, 'smoke', NOW() - interval '1 day', 'nothing_found', 'name', 'Смоук', FALSE),
  ('get_place_info', TRUE, 'a1', NOW() - interval '1 day',  NULL,            'name', 'Авачинский', FALSE),
  ('get_tours',      TRUE, 'a1', NOW() - interval '1 day',  'nothing_found', 'activity_type', NULL, FALSE),
  ('get_tours',      TRUE, 'a1', NOW() - interval '9 days', 'nothing_found', 'activity_type', 'сёрфинг', FALSE),
  ('search',         TRUE, 'a1', NOW() - interval '1 day',  'nothing_found', 'query', '[скрыто]', FALSE);
`;

withPg('«спрашивали — не нашли» на настоящем PostgreSQL', () => {
  let pool: Pool;
  let dbUrl = '';

  beforeAll(async () => {
    dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query(SEED);
    holder.pool = pool;
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    await bootstrap.query(`DROP DATABASE IF EXISTS ${TEST_DB}`);
    await bootstrap.end();
  });

  const check = async () => {
    const s = await queryAskedNotFound(7);
    expect(s.total).toBe(2);
    expect(s.items).toEqual([
      { value: expect.stringMatching(/^дайвинг$/i), action: 'tour_kind', askers: 3, calls: 5 },
      { value: 'Озеро Дальнее', action: 'place', askers: 1, calls: 1 },
    ]);
  };

  it('спрашивающие по суткам, свои и пробы мимо, одинаковые запросы склеены', check);

  // Часы базы не переведёшь, поэтому сдвигается пояс соединения: сейчас в нём
  // ровно названное время, и граница суток там же, где у базы в этот час UTC.
  it.each(['00:30', '01:59', '12:00', '23:30'])('в %s счёт тот же (#5135)', async (at) => {
    const [h, m] = at.split(':').map(Number);
    const now = new Date();
    let shift = h * 60 + m - (now.getUTCHours() * 60 + now.getUTCMinutes());
    if (shift < -720) shift += 1440;
    if (shift > 720) shift -= 1440;
    const abs = Math.abs(shift);
    // В записи POSIX знак обратный: «-03:00» — это восточнее Гринвича.
    const zone = `<T>${shift >= 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    const local = new Pool({ connectionString: dbUrl, max: 2, options: `-c TimeZone=${zone}` });
    try {
      const clock = (await local.query<{ t: string }>(`SELECT to_char(NOW(), 'HH24:MI') AS t`)).rows[0].t;
      expect(Math.abs(Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) - (h * 60 + m))).toBeLessThanOrEqual(1);
      await local.query('TRUNCATE mcp_tool_calls, mcp_clients');
      await local.query(SEED);
      holder.pool = local;
      await check();
    } finally {
      holder.pool = pool;
      await local.end();
    }
  });
});
