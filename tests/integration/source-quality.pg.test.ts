/**
 * Источник визита и его польза (#4948) — на настоящем PostgreSQL.
 *
 * Судится: источник по первому просмотру, а без реферера — по метке ссылки;
 * глубина, возврат по ярлыку и польза — у того же человеко-дня; SEO-сервис и
 * бот — не в источниках (правило «живой турист»). Без KERNEL_PG_TEST_URL
 * файл пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { readSourceQuality, sourceQualityLine } from '@/lib/analytics/source-quality';
import { sourceGroup, sourceHostOf } from '@/lib/analytics/visit-sources';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[source-quality.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'source_quality_test';
const now = new Date();
// Сцена лежит внутри одних камчатских суток (UTC+12): польза засчитывается
// в те же сутки, и полночь между просмотром и действием разорвала бы пару.
// В первые три часа после полуночи сцена сдвигается на час до неё.
const KMT_DAY_START = Math.floor((now.getTime() + 12 * 3_600_000) / 86_400_000) * 86_400_000 - 12 * 3_600_000;
const sceneAt = now.getTime() - KMT_DAY_START < 3 * 3_600_000 ? KMT_DAY_START - 3_600_000 : now.getTime();
const ago = (min: number) => new Date(sceneAt - min * 60_000).toISOString();

describe('хост источника', () => {
  it('реферер важнее метки; без реферера — метка ссылки', () => {
    expect(sourceHostOf('https://yandex.ru/search?text=x', 'chatgpt.com')).toBe('yandex.ru');
    expect(sourceHostOf(null, 'chatgpt.com')).toBe('chatgpt.com');
    expect(sourceHostOf('', 'dzen')).toBe('dzen.ru');
    expect(sourceHostOf(null, 'не хост')).toBeNull();
    expect(sourceHostOf(null, null)).toBeNull();
  });

  it('метка с именем свойства объекта — не источник и не падение', () => {
    for (const mark of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const host = sourceHostOf(null, mark);
      expect(host).toBeNull();
      expect(sourceGroup(host)).toBe('direct');
    }
  });
});

withPg('источники и польза', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query('TRUNCATE page_views, funnel_events');
    const view = (at: string, hash: string, path: string, o: { ref?: string | null; utm?: string | null; dwell?: number; bucket?: string | null; bot?: boolean } = {}) => pool.query(
      `INSERT INTO page_views (path, visitor_hash, session_id, is_bot, is_self, client_beacon, ip_hash, dwell_ms, created_at, referrer, utm_source, return_bucket)
       VALUES ($1, $2, $3, $4, FALSE, TRUE, $5, $6, $7, $8, $9, $10)`,
      [path, hash, `s-${hash}`, o.bot ?? false, `ip-${hash}`, o.dwell ?? 20_000, at, o.ref ?? null, o.utm ?? null, o.bucket ?? null]);
    // Яндекс: двое, один читает рейсы и вернулся, другой глянул главную.
    await view(ago(100), 'y1', '/flights', { ref: 'https://yandex.ru/search', bucket: 'd1_7' });
    await view(ago(99), 'y1', '/weather', { dwell: 3_000 });
    await view(ago(90), 'y2', '/', { ref: 'https://ya.ru/', dwell: 2_000, bucket: 'new' });
    // ChatGPT без реферера, с меткой; открыл карточку места на карте.
    await view(ago(80), 'g1', '/map', { utm: 'chatgpt.com', dwell: 4_000, bucket: 'new' });
    await pool.query(`INSERT INTO funnel_events (step, entity_id, visitor_hash, is_self, created_at) VALUES ('tool_map_place', 'p1', 'g1', FALSE, $1)`, [ago(79)]);
    // Напрямую.
    await view(ago(70), 'd1', '/sos', { dwell: 30_000 });
    // SEO-сервис и бот — мимо.
    await view(ago(60), 'seo', '/', { ref: 'https://keys.so/ru/', dwell: 90_000 });
    await view(ago(50), 'bot', '/', { ref: 'https://yandex.ru/', bot: true });
  });

  afterAll(async () => {
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('по группам: визиты, глубина, возврат, польза', async () => {
    const r = await readSourceQuality(new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 60_000), pool as never);
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toEqual([
      { group: 'search', label: 'Поисковики', visits: 2, deep: 1, returned: 1, useful: 1 },
      { group: 'ai', label: 'Нейросети', visits: 1, deep: 0, returned: 0, useful: 1 },
      { group: 'direct', label: 'Напрямую', visits: 1, deep: 0, returned: 0, useful: 1 },
    ]);
    expect(sourceQualityLine(r, 'за неделю')).toBe(
      'Источники за неделю: Поисковики 2 (с делом 1, вернулись 1); Нейросети 1 (с делом 1, вернулись 0); Напрямую 1 (с делом 1, вернулись 0)');
  });

  it('польза не переходит на соседние камчатские сутки под тем же суточным хэшем', async () => {
    // Bugbot после влития PR 4996: хэш посетителя суточный по UTC, одна его
    // строка покрывает камчатский вечер и утро следующих суток. Действие утром
    // не должно делать полезным вчерашний визит.
    const DAY = 86_400_000, KMT = 12 * 3_600_000;
    const todayStart = Math.floor((now.getTime() + KMT) / DAY) * DAY - KMT;
    const mid = todayStart - 2 * DAY;
    const at = (ms: number) => new Date(ms).toISOString();
    await pool.query(
      `INSERT INTO page_views (path, visitor_hash, session_id, is_bot, is_self, client_beacon, ip_hash, dwell_ms, created_at, referrer)
       VALUES ('/', 'night', 's-night', FALSE, FALSE, TRUE, 'ip-night', 2000, $1, 'https://yandex.ru/')`,
      [at(mid - 2 * 3_600_000)],
    );
    await pool.query(
      `INSERT INTO funnel_events (step, entity_id, visitor_hash, is_self, created_at) VALUES ('tool_map_place', 'p1', 'night', FALSE, $1)`,
      [at(mid + 3_600_000)],
    );
    try {
      const r = await readSourceQuality(new Date(mid - DAY), new Date(mid + DAY), pool as never);
      if (!r.ok) throw new Error(r.error);
      expect(r.value).toEqual([{ group: 'search', label: 'Поисковики', visits: 1, deep: 0, returned: 0, useful: 0 }]);
    } finally {
      await pool.query(`DELETE FROM page_views WHERE visitor_hash = 'night'`);
      await pool.query(`DELETE FROM funnel_events WHERE visitor_hash = 'night'`);
    }
  });

  it('неделя «Нужен ли Ведар» (#4949): посчитана один раз и читается обратно', async () => {
    const n = await import('@/lib/analytics/need-weeks');
    // «Сейчас» — понедельник после сцены; до 04.01.2027 отметок нет.
    const scene = new Date(sceneAt - 100 * 60_000);
    const start = n.weekStart(scene);
    const next = new Date(new Date(`${start}T00:00:00Z`).getTime() + 7 * 86_400_000 + 3_600_000);
    const first = await n.rollupNeedWeeks(next, pool as never);
    expect(first).toEqual({ counted: 4, failed: 0 });
    const weeks = await n.loadNeedWeeks(next, 8, pool as never);
    expect(weeks).toHaveLength(4);
    expect(weeks[0].week_start).toBe(start);
    expect(weeks[0].people).toBe(4);
    expect(weeks[1].people).toBe(0);
    // Самая старая из окна — в первой же порции: её журнал уберут раньше.
    const monday = Date.parse(`${start}T00:00:00Z`);
    expect(weeks.map((w) => (monday - Date.parse(`${w.week_start}T00:00:00Z`)) / 604_800_000)).toEqual([0, 8, 9, 10]);
    const marked = start >= n.MARKS_FROM_WEEK;
    expect(weeks[0].useful).toBe(marked ? 3 : null);
    expect(weeks[0].back_1_7).toBe(marked ? 1 : null);
    expect(weeks[0].sources.find((s) => s.group === 'search')).toEqual({ group: 'search', visits: 2, useful: marked ? 1 : null, returned: marked ? 1 : null });
    // Журнал почистили — записанная неделя не меняется, досчитываются только новые.
    await pool.query('TRUNCATE page_views');
    expect(await n.rollupNeedWeeks(next, pool as never)).toEqual({ counted: 4, failed: 0 });
    const all = await n.loadNeedWeeks(next, 20, pool as never);
    expect(all[0].people).toBe(4);
    expect(all).toHaveLength(8);
  });
});
