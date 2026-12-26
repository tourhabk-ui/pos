/** Показы тремя методами Вебмастера: число, ноль и «не прочиталось» — разные ответы. */
import { describe, expect, it } from 'vitest';
import { checkShows, showsDigest, type Ask } from '@/lib/seo/webmaster-shows';

const SITES = [{ url: 'https://vedarai.ru/', path: '/user/1/hosts/s' }, { url: 'http://vedarai.ru/', path: '/user/1/hosts/p' }];
const asked: Array<{ path: string; body: unknown }> = [];
const ask: Ask = async (path, body) => {
  asked.push({ path, body });
  if (path.includes('/hosts/p/')) throw new Error('HTTP 404 (HOST_NOT_LOADED)');
  if (path.includes('/all/history')) return { indicators: { TOTAL_SHOWS: [{ date: 'd1', value: 1500 }, { date: 'd2', value: 0 }], TOTAL_CLICKS: [{ date: 'd1', value: 12 }] } };
  if (path.includes('/popular')) return { queries: [], count: 0, date_from: 'a', date_to: 'b' };
  if ((body as { text_indicator: string }).text_indicator === 'URL') return { count: 1, rows: 'иначе' };
  return { count: 2, text_indicator_to_statistics: [
    { text_indicator: { type: 'QUERY', value: 'камчатка' }, statistics: [{ date: 'd', field: 'IMPRESSIONS', value: 40 }, { date: 'd', field: 'CLICKS', value: 2 }, { date: 'd', field: 'POSITION', value: 7 }] },
    { text_indicator: { type: 'QUERY', value: 'вулкан' }, statistics: [{ date: 'd', field: 'IMPRESSIONS', value: 5 }] }] };
};

describe('показы тремя методами', () => {
  it('методы судятся порознь: где показы есть — число, где список пуст — ноль, где форма чужая — слова', async () => {
    const text = showsDigest(await checkShows(ask, SITES, { from: 'f', to: 't' }));
    expect(text).toContain('| https://vedarai.ru/ | история по всем запросам | 1500 | 12 | точек в истории 2, с показами 1 |');
    expect(text).toContain('| https://vedarai.ru/ | популярные запросы за неделю | 0 | 0 | запросов 0 из 0, окно a — b |');
    expect(text).toContain('| https://vedarai.ru/ | мониторинг, по запросам | 45 | 2 | строк 2 из 2 |');
    expect(text).toContain('| https://vedarai.ru/ | мониторинг, по страницам | — | — | не прочиталось: форма ответа не распознана, поля: count, rows |');
    expect(text.filter((l) => l.startsWith('| http://') && l.includes('HOST_NOT_LOADED'))).toHaveLength(4);
    expect(asked.filter((a) => a.body !== undefined).every((a) => a.path.endsWith('/query-analytics/list'))).toBe(true);
  });

  it('строки есть, а чисел в них нет — неизвестно, а не ноль', async () => {
    const blank: Ask = async () => ({ indicators: { TOTAL_SHOWS: [{ date: 'd', value: null }] }, queries: [{ query_text: 'x' }], count: 1 });
    const [site] = await checkShows(blank, SITES.slice(0, 1), { from: 'f', to: 't' });
    expect(site.readings.slice(0, 2).map((r) => r.ok && r.shows)).toEqual([null, null]);
  });
});
