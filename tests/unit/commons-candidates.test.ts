/**
 * Список свободных фото для мест без снимка (31.12): какие места спрашиваются,
 * чем ищется имя и что снимок без автора в список не попадает.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { barePlacesOf, findFor, linesFor, radiusFor, runFailed } from '@/scripts/commons-candidates';
import { commonsNameQueries, searchCommonsByName, type WikiCandidate } from '@/lib/services/ingest/wikimedia-photos';

const cand = (title: string, author: string): WikiCandidate => ({
  title, pageId: 1, distanceM: null, imageUrl: 'https://upload.wikimedia.org/a.jpg', thumbUrl: 'https://upload.wikimedia.org/t.jpg',
  thumbWidth: 640, thumbHeight: 480, width: 2000, height: 1500, mime: 'image/jpeg', author, license: 'CC BY-SA 4.0', licenseUrl: '', descriptionUrl: '',
});
const PLACE = { slug: 'opala', title: 'Опала', type: 'volcano', lat: 52.5, lng: 157.3 };

afterEach(() => vi.unstubAllGlobals());

describe('кандидаты фото с Commons', () => {
  it('спрашиваются только места без обложки, с адресом и координатами', () => {
    const row = { urlSlug: 'opala', title: 'Опала', locationType: 'volcano', lat: 52.5, lng: 157.3, imageUrl: null };
    expect(barePlacesOf([row, { ...row, imageUrl: '/x.jpg' }, { ...row, lat: null }, { ...row, urlSlug: null }, null])).toEqual([PLACE]);
  });

  it('вулкан ищется шире, чем водопад', () => {
    expect(radiusFor('volcano')).toBeGreaterThan(radiusFor('waterfall'));
  });

  it('имя для поиска — без скобок и кавычек, с привязкой к краю', () => {
    expect(commonsNameQueries('Парк «Ключевской» (вид)')).toEqual(['Парк Ключевской Камчатка', 'Парк Ключевской Kamchatka']);
  });

  it('спрашиваются оба написания края, скобок и OR в запросе нет, повтор — один раз', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      const q = new URL(u).searchParams;
      if (q.get('list') !== 'search') return new Response(JSON.stringify({ query: { pages: { 1: page('File:A.jpg', 'cc0'), 2: page('File:B.jpg', 'cc0') } } }));
      asked.push(q.get('srsearch') ?? '');
      return new Response(JSON.stringify({ query: { search: asked.length === 1 ? [{ title: 'File:A.jpg' }] : [{ title: 'File:A.jpg' }, { title: 'File:B.jpg' }] } }));
    }));
    expect((await searchCommonsByName('Опала')).map((c) => c.title)).toEqual(['File:A.jpg', 'File:B.jpg']);
    expect(asked).toEqual(['Опала Камчатка', 'Опала Kamchatka']);
    expect(asked.join()).not.toMatch(/[()]|\bOR\b/);
  });

  it('снимок без автора и повтор в список не попадают', () => {
    const lines = linesFor(PLACE, [cand('File:A.jpg', 'Автор')], [cand('File:A.jpg', 'Автор'), cand('File:B.jpg', '')]);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!.slice(5))[1]).toBe('File:A.jpg');
  });

  const page = (title: string, code: string) => ({
    title, imageinfo: [{ url: 'https://upload.wikimedia.org/a.jpg', width: 1600, height: 900, mime: 'image/jpeg', extmetadata: { License: { value: code }, LicenseShortName: { value: code }, Artist: { value: 'Автор' } } }],
  });

  it('по имени: порядок — как у поиска, а не по номеру страницы, и предел режет хвост', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(JSON.stringify(
      u.includes('list=search')
        ? { query: { search: [{ title: 'File:Best.jpg' }, { title: 'File:Old.jpg' }] } }
        : { query: { pages: { 5: page('File:Old.jpg', 'cc0'), 900: page('File:Best.jpg', 'cc0') } } },
    ))));
    expect((await searchCommonsByName('Опала', { limit: 1 })).map((c) => c.title)).toEqual(['File:Best.jpg']);
  });

  it.each([['geosearch', 'list=geosearch'], ['поиск по имени', 'list=search']])('отказал %s — найденное вторым поиском остаётся, отказ назван', async (_n, broken) => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      if (u.includes(broken)) return new Response('', { status: 429 });
      if (u.includes('list=geosearch')) return new Response(JSON.stringify({ query: { geosearch: [{ title: 'File:A.jpg', dist: 5 }] } }));
      if (u.includes('list=search')) return new Response(JSON.stringify({ query: { search: [{ title: 'File:A.jpg' }] } }));
      return new Response(JSON.stringify({ query: { pages: { 1: page('File:A.jpg', 'cc0') } } }));
    }));
    const { lines, errors } = await findFor(PLACE, 0);
    expect(lines).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('429');
  });

  it('прогон красный, когда без полного ответа ровно половина, и когда мест нет', () => {
    expect([runFailed(0, 0), runFailed(4, 2), runFailed(4, 1)]).toEqual([true, true, false]);
  });

  it('поиск по имени: несвободный снимок отброшен, отказ Commons — ошибка, а не пустой список', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(JSON.stringify(
      u.includes('list=search')
        ? { query: { search: [{ title: 'File:Free.jpg' }, { title: 'File:Closed.jpg' }] } }
        : { query: { pages: { 1: page('File:Free.jpg', 'cc-by-sa-4.0'), 2: page('File:Closed.jpg', 'fair use') } } },
    ))));
    expect((await searchCommonsByName('Опала')).map((c) => [c.title, c.distanceM])).toEqual([['File:Free.jpg', null]]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429 })));
    await expect(searchCommonsByName('Опала')).rejects.toThrow('429');
  });
});
