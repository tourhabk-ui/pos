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

  it('счёт строк не назван — страницы читаются, пока полные; слишком длинный список — отказ, а не обрезок', async () => {
    const rows = Array.from({ length: 730 }, (_, i) => monitoringRow(`запрос ${i}`, { shows: 1 }));
    const uncounted: Ask = async (path, body) => {
      const r = await ask(rows, [])(path, body);
      return path.includes('/all/history') ? r : { ...(r as object), count: null };
    };
    expect((await readShows(uncounted, '/h', '2026-12-26')).queries.rows).toHaveLength(730);
    const huge: Ask = async (path, body) => ({ ...((await ask(rows, [])(path, body)) as object), count: 50_000 });
    const full: Ask = async (path, body) => (path.includes('/all/history') ? history(1, 1)
      : { count: 10_000, text_indicator_to_statistics: Array.from({ length: 100 }, (_, i) => monitoringRow(`${(body as { offset: number }).offset + i}`, { shows: 1 }, DAYS.slice(-1))) });
    expect((await readShows(full, '/h', '2026-12-26')).queries.rows).toHaveLength(10_000);
    await expect(readShows(huge, '/h', '2026-12-26')).rejects.toThrow('прочитан не весь');
  });

  it('первый день окна не теряется: Яндекс датирует его полуночью по Москве', async () => {
    const byInstant: Ask = async (path, body) => {
      if (!path.includes('/all/history')) return ask([monitoringRow('ведар', { shows: 1 })], [])(path, body);
      const q = new URL(`https://x${path}`).searchParams;
      const inRange = (p: { date: string }) => {
        const at = Date.parse(p.date.replace('+0300', '+03:00'));
        return at >= Date.parse(q.get('date_from')!) && at <= Date.parse(q.get('date_to')!);
      };
      const { TOTAL_SHOWS, TOTAL_CLICKS } = history(10, 1).indicators;
      return { indicators: { TOTAL_SHOWS: TOTAL_SHOWS.filter(inRange), TOTAL_CLICKS: TOTAL_CLICKS.filter(inRange) } };
    };
    expect((await readShows(byInstant, '/h', '2026-12-26')).totals).toEqual({ shows: 140, clicks: 14 });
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
    const before = history(9, 9, ['2026-12-08']);
    expect((await readShows(ask([monitoringRow('ведар', { shows: 2 })], [], before), '/h', '2026-12-26')).totals).toBeNull();
  });

  it('незнакомая форма ответа — отказ с названиями полей, а не ноль', async () => {
    await expect(readShows(async () => ({ count: 1, rows: 'иначе' }), '/h', '2026-12-26')).rejects.toThrow('поля: count, rows');
    await expect(readShows(ask([{ query: 'x', statistics: [] }], []), '/h', '2026-12-26')).rejects.toThrow('поля: query, statistics');
    await expect(readShows(ask([{ text_indicator: { value: 'x' }, statistics: [{ day: DAYS[0], n: 1 }] }], []), '/h', '2026-12-26')).rejects.toThrow('поля: day, n');
  });
});
