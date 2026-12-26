/** Показы Яндекса: окно в 14 дней данных, итог из истории, чужая форма — отказ, а не ноль. */
import { describe, expect, it } from 'vitest';
import { readShows, type Ask } from '@/lib/seo/webmaster-shows';
import { DAYS, history, monitoring, monitoringRow } from '../helpers/webmaster-shows-api';

const ask = (queries: unknown[], pages: unknown[], hist: unknown = history(100, 3)): Ask => async (path, body) => {
  if (path.includes('/all/history')) { if (hist instanceof Error) throw hist; return hist; }
  return monitoring((body as { text_indicator: string }).text_indicator === 'URL' ? pages : queries, JSON.stringify(body));
};

describe('показы Яндекса', () => {
  it('окно — последние 14 дней данных; строк больше страницы — читаются все', async () => {
    const many = Array.from({ length: 230 }, (_, i) => monitoringRow(`запрос ${i}`, { shows: i === 229 ? 9 : 1 }));
    const s = await readShows(ask(many, [monitoringRow('/fish', { shows: 10, clicks: 1, position: 6 })]), '/h', '2026-12-26');
    expect(s).toMatchObject({ date_from: '2026-12-09', date_to: '2026-12-22', days: 14, totals: { shows: 1400, clicks: 42 } });
    expect(s.queries).toMatchObject({ total: 230 });
    expect(s.queries.rows).toHaveLength(230);
    expect(s.queries.rows[0]).toEqual({ key: 'запрос 229', shows: 126, clicks: 0, position: null });
    expect(s.pages.rows).toEqual([{ key: '/fish', shows: 140, clicks: 14, position: 6 }]);
  });

  it('позиция взвешена показами дня', async () => {
    const row = { text_indicator: { value: '/a' }, statistics: [
      { date: '2026-12-21', field: 'IMPRESSIONS', value: 90 }, { date: '2026-12-21', field: 'POSITION', value: 5 },
      { date: '2026-12-22', field: 'IMPRESSIONS', value: 10 }, { date: '2026-12-22', field: 'POSITION', value: 15 },
    ] };
    const s = await readShows(ask([], [row]), '/h', '2026-12-26');
    expect(s.pages.rows[0]).toMatchObject({ shows: 100, position: 6 });
    expect(s.days).toBe(2);
  });

  it('история не прочиталась — итога нет и причина названа, строки на месте', async () => {
    const s = await readShows(ask([monitoringRow('ведар', { shows: 2 })], [], new Error('HTTP 500')), '/h', '2026-12-26');
    expect(s).toMatchObject({ totals: null, totals_error: 'HTTP 500' });
    expect(s.queries.rows).toHaveLength(1);
    const empty = await readShows(ask([], [], { indicators: { TOTAL_SHOWS: [], TOTAL_CLICKS: [] } }), '/h', '2026-12-26');
    expect(empty.totals).toBeNull();
  });

  it('незнакомая форма ответа — отказ с названиями полей, а не ноль', async () => {
    await expect(readShows(async () => ({ count: 1, rows: 'иначе' }), '/h', '2026-12-26')).rejects.toThrow('поля: count, rows');
    await expect(readShows(ask([{ query: 'x', statistics: [] }], []), '/h', '2026-12-26')).rejects.toThrow('поля: query, statistics');
    await expect(readShows(ask([{ text_indicator: { value: 'x' }, statistics: [{ day: DAYS[0], n: 1 }] }], []), '/h', '2026-12-26')).rejects.toThrow('поля: day, n');
  });
});
