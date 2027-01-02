/**
 * Правило «живой турист» (#4944) на настоящем PostgreSQL: одно число людей в
 * Пульсе, сводке суток, дайджесте, журнале и странице воронки.
 *
 * До 01.01 Пульс и сводка считали людьми всё, что не бот и не свой заход, а
 * дайджест ещё вычитал подозрение на автоматику: одна неделя «людей» давала
 * три числа. Судья — сервер: один набор строк, пять запросов, один ответ.
 *
 * Строки выдуманные, ни IP, ни User-Agent, ни хэша живого посетителя здесь нет.
 * Без KERNEL_PG_TEST_URL файл пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import {
  EXPORT_SQL,
  SUSPECTED_MIN_REPEATS,
  VISITS_IN_PERIOD_SQL,
  VISIT_LOG_COUNTS_SQL,
  visitLogSql,
} from '@/lib/analytics/suspected-bot';
import { AI_FAMILY_NAMES } from '@/lib/analytics/bot-detect';
import { PEOPLE_DAY_SQL } from '@/lib/analytics/day-summary';
import { TRAFFIC_SQL } from '@/lib/agents/pulse/pulse';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[live-tourist-rule.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'live_tourist_rule_test';

withPg('одно правило «живой турист»', () => {
  let pool: import('pg').Pool;
  const now = new Date();
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('TRUNCATE page_views');

    const view = (r: {
      at: string; path?: string; hash: string; session: string; ip: string;
      referrer?: string | null; from?: string | null; dwell?: number | null;
      bot?: boolean; self?: boolean; offlineSos?: boolean;
    }) => pool.query(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, from_path, is_bot, is_self,
                               client_beacon, ip_hash, dwell_ms, created_at, via_offline_sos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $9, $10, $11)`,
      [r.path ?? '/', r.referrer ?? null, r.hash, r.session, r.from ?? null, r.bot ?? false, r.self ?? false,
        r.ip, r.dwell ?? null, r.at, r.offlineSos ?? false],
    );

    // Два живых туриста: один из поиска, второй смотрит две страницы.
    await view({ at: ago(60), hash: 'tourist-a', session: 'sess-tourist-a', ip: 'ip-a', referrer: 'https://yandex.ru/search', dwell: 20_000 });
    await view({ at: ago(50), path: '/map', hash: 'tourist-b', session: 'sess-tourist-b', ip: 'ip-b', dwell: 15_000 });
    await view({ at: ago(49), path: '/flights', hash: 'tourist-b', session: 'sess-tourist-b', ip: 'ip-b', from: '/map', dwell: 15_000 });
    // Экран SOS, который открыл сервис-воркер без сети: всё равно живой турист.
    await view({ at: ago(48), path: '/sos', hash: 'tourist-b', session: 'sess-tourist-b', ip: 'ip-b', offlineSos: true });

    // Бот и свой заход.
    await view({ at: ago(40), hash: 'robot', session: 'sess-robot', ip: 'ip-r', bot: true });
    await view({ at: ago(39), hash: 'owner', session: 'sess-owner', ip: 'ip-o', self: true });

    // Переход из SEO-сервиса: несколько страниц и долгое чтение туристом его не делают.
    await view({ at: ago(30), path: '/', hash: 'seo-pro', session: 'sess-seo', ip: 'ip-s', referrer: 'https://www.keys.so/ru/domain/vedarai.ru', dwell: 90_000 });
    await view({ at: ago(29), path: '/catalog', hash: 'seo-pro', session: 'sess-seo', ip: 'ip-s', from: '/', dwell: 90_000 });

    // Серия: одна страница с одного адреса в трёх визитах.
    // Повтор считается внутри камчатских суток. С 00:18 до 00:20 три отметки
    // «20, 19 и 18 минут назад» ложатся по разные стороны полуночи, серия
    // не набирает порог, и живых становится на три больше (03.01).
    const DAY = 86_400_000, KMT = 12 * 3_600_000;
    const todayStart = Math.floor((now.getTime() + KMT) / DAY) * DAY - KMT;
    const seriesBase = now.getTime() - todayStart < 25 * 60_000
      ? todayStart - 3 * 3_600_000
      : now.getTime() - 20 * 60_000;
    for (let i = 0; i < SUSPECTED_MIN_REPEATS; i++) {
      await view({ at: new Date(seriesBase + i * 60_000).toISOString(), path: '/kamchatka-s-detmi', hash: `series-${i}`, session: `sess-series-${i}`, ip: 'ip-series', dwell: 3_000 });
    }
  });

  afterAll(async () => {
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('дайджест: людей двое, роботы отдельно', async () => {
    const from = ago(24 * 60);
    const { rows: [r] } = await pool.query<{ people: number; robot_views: number; own_views: number }>(
      VISITS_IN_PERIOD_SQL, [48, SUSPECTED_MIN_REPEATS, from, ago(-1)],
    );
    expect(r.people).toBe(2);
    expect(r.own_views).toBe(1);
    // бот 1 + SEO 2 + серия 3
    expect(r.robot_views).toBe(1 + 2 + SUSPECTED_MIN_REPEATS);
  });

  it('сводка суток: те же двое и те же роботы', async () => {
    const start = ago(24 * 60);
    const { rows } = await pool.query<{ d: string; visitors: number; views: number; bot_views: number }>(
      PEOPLE_DAY_SQL, [start, start, now.toISOString(), SUSPECTED_MIN_REPEATS],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ d: 'today', visitors: 2, views: 4, bot_views: 1 + 2 + SUSPECTED_MIN_REPEATS });
  });

  it('Пульс: просмотры тех же людей', async () => {
    const { rows: [r] } = await pool.query<{ views_7: number; views_prev: number }>(TRAFFIC_SQL, [SUSPECTED_MIN_REPEATS]);
    expect(r).toEqual({ views_7: 4, views_prev: 0 });
  });

  it('журнал: вкладка «Люди» — те же четыре просмотра, SEO-сервис — в подозрении с причиной', async () => {
    const { rows: [c] } = await pool.query<{ people: number; suspected: number }>(
      VISIT_LOG_COUNTS_SQL, [48, SUSPECTED_MIN_REPEATS, [...AI_FAMILY_NAMES]],
    );
    expect(c.people).toBe(4);
    expect(c.suspected).toBe(2 + SUSPECTED_MIN_REPEATS);

    const { rows } = await pool.query<{ path: string; suspected_reason: string | null }>(
      visitLogSql('suspected', false, false, true), [48, SUSPECTED_MIN_REPEATS, 100, [...AI_FAMILY_NAMES]],
    );
    const seo = rows.filter((r) => r.suspected_reason?.split('+').includes('seo'));
    expect(seo.map((r) => r.path).sort()).toEqual(['/', '/catalog']);
  });

  it('страница воронки: визитов столько же', async () => {
    const { buildFunnelReport } = await import('@/lib/analytics/funnel-window');
    const rep = await buildFunnelReport({
      kind: 'rolling', from: new Date(now.getTime() - 24 * 3_600_000), to: null, date: null, days: 1,
      partial: false, label: 'тест', visitor_unit: 'people',
    }, pool);
    expect(rep.counts.visits).toBe(2);
    expect(rep.bot_views).toBe(1 + 2 + SUSPECTED_MIN_REPEATS);
    expect((rep.top_paths ?? []).map((p) => p.path).sort()).toEqual(['/', '/flights', '/map', '/sos']);
  });

  it('выгрузка: показ SOS без сети отличим от открытия человеком', async () => {
    const { rows } = await pool.query<{ path: string; offline_sos: boolean }>(EXPORT_SQL, [48, SUSPECTED_MIN_REPEATS, 100]);
    const sos = rows.filter((r) => r.path === '/sos');
    expect(sos).toHaveLength(1);
    expect(sos[0].offline_sos).toBe(true);
    expect(rows.filter((r) => r.path !== '/sos').every((r) => r.offline_sos === false)).toBe(true);
  });

  it('вкладка за полночь: закрытые сутки одинаковы в сводке и дайджесте и не меняются', async () => {
    // Bugbot на PR 4956: признаки сессии брались и из просмотров следующих
    // суток. Полночь по Камчатке (UTC+12, без перехода).
    const DAY = 86_400_000, KMT = 12 * 3_600_000;
    const todayStart = Math.floor((now.getTime() + KMT) / DAY) * DAY - KMT;
    // Сутки на два дня назад: строки сцены из beforeAll (последний час) не
    // попадают в окно даже в первый час после полуночи.
    const split = todayStart - 2 * DAY;
    const end = split + DAY;
    const at = (ms: number) => new Date(ms).toISOString();
    await pool.query(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, is_bot, is_self, client_beacon, created_at)
       VALUES ('/',        NULL,                                    'midnight', 'sess-midnight', FALSE, FALSE, TRUE, $1),
              ('/catalog', 'https://www.keys.so/ru/domain/vedarai.ru', 'midnight', 'sess-midnight', FALSE, FALSE, TRUE, $2)`,
      [at(split - 10 * 60_000), at(split + 5 * 60_000)],
    );
    try {
      const { rows } = await pool.query<{ d: string; visitors: number; bot_views: number }>(
        PEOPLE_DAY_SQL, [at(split - DAY), at(split), at(end), SUSPECTED_MIN_REPEATS],
      );
      const byDay = Object.fromEntries(rows.map((r) => [r.d, r]));
      expect(byDay.yesterday).toMatchObject({ visitors: 1, bot_views: 0 });
      expect(byDay.today).toMatchObject({ visitors: 0, bot_views: 1 });

      const { rows: [digest] } = await pool.query<{ people: number; robot_views: number }>(
        VISITS_IN_PERIOD_SQL, [96, SUSPECTED_MIN_REPEATS, at(split - DAY), at(split)],
      );
      expect(digest).toMatchObject({ people: 1, robot_views: 0 });
    } finally {
      await pool.query(`DELETE FROM page_views WHERE session_id = 'sess-midnight'`);
    }
  });

  it('вкладка за полночь: вход из SEO-сервиса вчера действует и на сегодняшние страницы', async () => {
    const DAY = 86_400_000, KMT = 12 * 3_600_000;
    const todayStart = Math.floor((now.getTime() + KMT) / DAY) * DAY - KMT;
    // Сутки на два дня назад: строки сцены из beforeAll (последний час) не
    // попадают в окно даже в первый час после полуночи.
    const split = todayStart - 2 * DAY;
    const end = split + DAY;
    const at = (ms: number) => new Date(ms).toISOString();
    await pool.query(
      `INSERT INTO page_views (path, referrer, visitor_hash, session_id, is_bot, is_self, client_beacon, created_at)
       VALUES ('/',        'https://www.keys.so/ru/domain/vedarai.ru', 'seo-night', 'sess-seo-night', FALSE, FALSE, TRUE, $1),
              ('/catalog', NULL,                                        'seo-night', 'sess-seo-night', FALSE, FALSE, TRUE, $2)`,
      [at(split - 10 * 60_000), at(split + 5 * 60_000)],
    );
    try {
      const { rows } = await pool.query<{ d: string; visitors: number; bot_views: number }>(
        PEOPLE_DAY_SQL, [at(split - DAY), at(split), at(end), SUSPECTED_MIN_REPEATS],
      );
      const byDay = Object.fromEntries(rows.map((r) => [r.d, r]));
      expect(byDay.yesterday).toMatchObject({ visitors: 0, bot_views: 1 });
      expect(byDay.today).toMatchObject({ visitors: 0, bot_views: 1 });
    } finally {
      await pool.query(`DELETE FROM page_views WHERE session_id = 'sess-seo-night'`);
    }
  });
});
