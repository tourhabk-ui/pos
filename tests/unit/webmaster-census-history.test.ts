/**
 * Итоги и строки для журнала замеров: история показов и аналитика запросов (26.12).
 */
import { describe, expect, it } from 'vitest';
import { analyticsRow, historyTotals, queryAnalyticsList, webmasterCensus, type Fetcher } from '@/lib/seo/webmaster-census';

const HOST = `/user/42/hosts/${encodeURIComponent('https:vedarai.ru:443')}`;

describe('historyTotals', () => {
  it('суммирует показы и клики, позицию взвешивает по показам дня', () => {
    const t = historyTotals({ indicators: {
      TOTAL_SHOWS: [{ date: '2026-12-01T00:00:00.000+03:00', value: 100 }, { date: '2026-12-02T00:00:00.000+03:00', value: 300 }],
      TOTAL_CLICKS: [{ date: '2026-12-01T00:00:00.000+03:00', value: 3 }, { date: '2026-12-02T00:00:00.000+03:00', value: 7 }],
      AVG_SHOW_POSITION: [{ date: '2026-12-01T00:00:00.000+03:00', value: 10 }, { date: '2026-12-02T00:00:00.000+03:00', value: 6 }],
    } });
    expect(t).toEqual({ impressions: 400, clicks: 10, avg_position: 7, date_from: '2026-12-01', date_to: '2026-12-02' });
  });

  it('нет показателей — null, а не ноль', () => {
    expect(historyTotals({})).toMatchObject({ impressions: null, clicks: null, avg_position: null });
  });
});

describe('analyticsRow', () => {
  it('складывает дневную статистику и взвешивает позицию', () => {
    expect(analyticsRow({ text_indicator: { type: 'URL', value: '/flights' }, statistics: [
      { date: '2026-12-07', field: 'IMPRESSIONS', value: 100 }, { date: '2026-12-07', field: 'CLICKS', value: 1 }, { date: '2026-12-07', field: 'POSITION', value: 10 },
      { date: '2026-12-08', field: 'IMPRESSIONS', value: 300 }, { date: '2026-12-08', field: 'CLICKS', value: 3 }, { date: '2026-12-08', field: 'POSITION', value: 6 },
    ] })).toEqual({ value: '/flights', impressions: 400, clicks: 4, position: 7 });
  });

  it('строка без текста пропускается', () => {
    expect(analyticsRow({ statistics: [] })).toBeNull();
  });
});

describe('queryAnalyticsList: страницы по 500', () => {
  it('читает все страницы POST-запросом до count', async () => {
    const offsets: number[] = [];
    const fetcher: Fetcher = async (url, init) => {
      expect(url).toContain(`${HOST}/query-analytics/list`);
      expect(init.method).toBe('POST');
      const b = JSON.parse(init.body ?? '{}') as { offset: number; limit: number; text_indicator: string };
      offsets.push(b.offset);
      const n = b.offset === 0 ? 500 : 120;
      return { ok: true, status: 200, json: async () => ({
        count: 620,
        text_indicator_to_statistics: Array.from({ length: n }, (_, i) => ({
          text_indicator: { type: b.text_indicator, value: `q${b.offset + i}` },
          statistics: [{ date: '2026-12-07', field: 'IMPRESSIONS', value: 1 }],
        })),
      }) };
    };
    const r = await queryAnalyticsList(fetcher, 't', HOST, 'QUERY');
    expect(offsets).toEqual([0, 500]);
    expect(r).toMatchObject({ count: 620, date_from: '2026-12-07', date_to: '2026-12-07' });
    expect(r.rows).toHaveLength(620);
  });
});

describe('webmasterCensus кладёт историю и аналитику рядом с прежними разделами', () => {
  it('popular остаётся для текстовой переписи, история и аналитика — для журнала замеров', async () => {
    const fetcher: Fetcher = async (url, init) => {
      const path = url.replace('https://api.webmaster.yandex.net/v4', '');
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (path === '/user') return json({ user_id: 42 });
      if (path === '/user/42/hosts') return json({ hosts: [{ host_id: 'https:vedarai.ru:443', ascii_host_url: 'https://vedarai.ru/', verified: true }] });
      if (path.startsWith(`${HOST}/search-queries/popular?`)) return json({ count: 0, queries: [] });
      if (path.startsWith(`${HOST}/search-queries/all/history?`)) {
        expect(path).toContain('date_from=');
        return json({ indicators: { TOTAL_SHOWS: [{ date: '2026-12-01', value: 15415 }], TOTAL_CLICKS: [{ date: '2026-12-01', value: 234 }] } });
      }
      if (path === `${HOST}/query-analytics/list`) {
        const b = JSON.parse(init.body ?? '{}') as { text_indicator: string };
        return json({ count: 1, text_indicator_to_statistics: [{
          text_indicator: { value: b.text_indicator === 'URL' ? '/flights' : 'табло' },
          statistics: [{ date: '2026-12-07', field: 'IMPRESSIONS', value: 5 }],
        }] });
      }
      return json({});
    };
    const r = await webmasterCensus({ env: { YANDEX_WEBMASTER_TOKEN: 'tok' }, fetcher, today: '2026-12-26', days: 90, topQueries: 100 });
    expect(r.queries).toMatchObject({ ok: true, data: { total: 0 } });
    expect(r.history).toMatchObject({ ok: true, data: { impressions: 15415, clicks: 234 } });
    expect(r.analytics_queries).toMatchObject({ ok: true, data: { rows: [{ value: 'табло', impressions: 5 }] } });
    expect(r.analytics_pages).toMatchObject({ ok: true, data: { rows: [{ value: '/flights', impressions: 5 }] } });
  });
});
