// @vitest-environment node
/**
 * API PR-агента: без CRON_SECRET и с неверным — 401 и запись/чтение не зовутся;
 * админский requireAdmin сюда не подмешивается. Формат аналитики — те же блоки,
 * что у вкладки студии. Секрет в тесте генерируется, в исходнике его нет.
 */
import { randomBytes } from 'node:crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  apply: vi.fn(), list: vi.fn(), analytics: vi.fn(),
}));
vi.mock('@/lib/pr-studio/registry-import', () => ({ applyImportedRecords: h.apply }));
vi.mock('@/lib/pr-studio/agent-publications', async (orig) => ({
  ...(await orig<typeof import('@/lib/pr-studio/agent-publications')>()),
  listAgentPublications: h.list,
}));
vi.mock('@/lib/pr-studio/analytics', () => ({ loadAnalyticsRange: h.analytics }));

import * as publications from '@/app/api/admin/pr-studio/agent/publications/route';
import * as analytics from '@/app/api/admin/pr-studio/agent/analytics/route';
import { recordsFromAgent } from '@/lib/pr-studio/agent-publications';
import { cronSecretMatches, requireAgentCron } from '@/lib/pr-studio/agent-auth';

const LAST_PAGE = { publications: [], truncated: false, nextOffset: null };
let SECRET = '';
let WRONG = '';

const req = (path: string, init: { method?: string; body?: unknown; secret?: string | null } = {}) => {
  const headers = new Headers();
  if (init.secret) headers.set('authorization', `Bearer ${init.secret}`);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
};

beforeEach(() => {
  SECRET = randomBytes(24).toString('base64url');
  WRONG = randomBytes(24).toString('base64url');
  h.apply.mockReset();
  h.list.mockReset();
  h.analytics.mockReset();
  vi.stubEnv('CRON_SECRET', SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('вход агента', () => {
  it('без секрета и с неверным — 401, база не зовётся', async () => {
    const calls = [
      publications.GET(req('/api/admin/pr-studio/agent/publications')),
      publications.GET(req('/api/admin/pr-studio/agent/publications', { secret: WRONG })),
      publications.POST(req('/api/admin/pr-studio/agent/publications', { method: 'POST', body: { url: 'https://habr.com/a', platform: 'habr' } })),
      publications.POST(req('/api/admin/pr-studio/agent/publications', { secret: WRONG, body: { url: 'https://habr.com/a', platform: 'habr' } })),
      analytics.GET(req('/api/admin/pr-studio/agent/analytics?date1=2026-12-01&date2=2026-12-26')),
      analytics.GET(req('/api/admin/pr-studio/agent/analytics?date1=2026-12-01&date2=2026-12-26', { secret: WRONG })),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(401);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ success: false, error: 'Нужен заголовок Authorization: Bearer <CRON_SECRET>' });
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(WRONG);
    }
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
    expect(h.analytics).not.toHaveBeenCalled();
  });

  it('секрет в query не пускает: его нет в Bearer', async () => {
    const res = await publications.GET(req(`/api/admin/pr-studio/agent/publications?secret=${SECRET}`));
    expect(res.status).toBe(401);
    expect(h.list).not.toHaveBeenCalled();
  });

  it('сравнение секрета — по хешам одной длины', () => {
    expect(cronSecretMatches(SECRET, SECRET)).toBe(true);
    expect(cronSecretMatches(WRONG, SECRET)).toBe(false);
    expect(cronSecretMatches('short', SECRET)).toBe(false);
  });

  it('requireAgentCron пускает только Bearer из окружения', () => {
    expect(requireAgentCron({ headers: new Headers() })?.status).toBe(401);
    expect(requireAgentCron({ headers: new Headers({ authorization: `Bearer ${WRONG}` }) })?.status).toBe(401);
    expect(requireAgentCron({ headers: new Headers({ authorization: `Bearer ${SECRET}` }) })).toBeNull();
  });
});

describe('запись и список', () => {
  it('верный секрет пишет нормализованные записи', async () => {
    h.apply.mockResolvedValue({ inserted: 1, updated: 0, unchanged: 0, keptManual: 0 });
    const res = await publications.POST(req('/x', {
      secret: SECRET,
      body: {
        date: '2026-12-26', platform: 'Хабр', title: 'Текст', url: 'https://habr.com/ru/articles/studio/',
        utm_source: 'habr', utm_campaign: 'zima', target_url: 'https://vedarai.ru/tours?utm_source=habr&utm_medium=article&utm_campaign=zima',
        status: 'published',
      },
    }));
    expect(res.status).toBe(200);
    expect(h.apply).toHaveBeenCalledTimes(1);
    const rec = h.apply.mock.calls[0][0][0];
    expect(rec).toMatchObject({
      platform: 'habr', title: 'Текст', url: 'https://habr.com/ru/articles/studio/',
      utmSets: [{ source: 'habr', medium: 'article', campaign: 'zima' }],
    });
  });

  it('повтор того же адреса в одном запросе — 400', async () => {
    const body = { publications: [
      { platform: 'vk', url: 'https://vk.com/wall-1_1' },
      { platform: 'vk', url: 'https://vk.com/wall-1_1' },
    ] };
    const res = await publications.POST(req('/x', { secret: SECRET, body }));
    expect(res.status).toBe(400);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('список отдаёт фильтры в чтение', async () => {
    h.list.mockResolvedValue(LAST_PAGE);
    const res = await publications.GET(req('/x?date1=2026-12-01&date2=2026-12-26&platform=vk', { secret: SECRET }));
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledWith({ platform: 'vk', date1: '2026-12-01', date2: '2026-12-26', limit: 500, offset: 0 });
    expect(await res.json()).toEqual({ success: true, data: { publications: [], truncated: false, next_offset: null } });
  });

  it('дату не прислали — берётся из адреса; у запланированного и у чужого адреса её нет (#5056)', () => {
    const url = 'https://x.com/vedar/status/2134634923422658617';
    const dateOf = (item: object) => {
      const out = recordsFromAgent([{ platform: 'X', url, ...item }]);
      return 'records' in out ? out.records[0].publishedDate : out.error;
    };
    expect(dateOf({})).toBe('2026-12-21');
    expect(dateOf({ date: '2026-12-25' })).toBe('2026-12-25');
    expect(dateOf({ status: 'planned' })).toBeNull();
    expect(dateOf({ url: 'https://vk.com/wall-1_2' })).toBeNull();
  });

  it('страница и признак обрезки: limit и offset доходят до чтения, негодные — 400 (#5056)', async () => {
    h.list.mockResolvedValue({ publications: [], truncated: true, nextOffset: 150 });
    const res = await publications.GET(req('/x?limit=50&offset=100', { secret: SECRET }));
    expect(h.list).toHaveBeenCalledWith({ platform: null, date1: null, date2: null, limit: 50, offset: 100 });
    expect((await res.json()).data).toEqual({ publications: [], truncated: true, next_offset: 150 });
    h.list.mockClear();
    for (const bad of ['limit=0', 'limit=501', 'limit=-1', 'limit=abc', 'offset=-5', 'offset=1.5']) {
      expect((await publications.GET(req(`/x?${bad}`, { secret: SECRET }))).status, bad).toBe(400);
    }
    expect(h.list).not.toHaveBeenCalled();
  });

  it('пустой фильтр даты не уходит в базу', async () => {
    h.list.mockResolvedValue(LAST_PAGE);
    const res = await publications.GET(req('/x?date1=&date2=', { secret: SECRET }));
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledWith({ platform: null, date1: null, date2: null, limit: 500, offset: 0 });
  });
});

describe('аналитика', () => {
  it('формат — блоки вкладки студии плюс date1/date2; без ПД посетителя', async () => {
    h.analytics.mockResolvedValue({
      days: 26, platform: null,
      periods: { current: ['2026-12-01'], previous: ['2026-11-05'] },
      platforms: [], slots: [], visitSlots: [], referrerSlots: [],
      publications: { ok: true, data: { published: { current: 1, previous: 0 } } },
      visits: { ok: true, data: { visits: { current: 2, previous: null }, pages: { rows: [], total: 0 }, unlinked: { rows: [], total: 0 } } },
      table: { ok: true, data: [] },
      top: { ok: true, data: { rows: [], total: 0 } },
      steps: { ok: true, data: [] },
      referrers: { ok: true, data: { visits: { current: 0, previous: null }, hosts: [] } },
      ai: { ok: true, data: {} },
      crawlers: { ok: true, data: {} },
    });
    const res = await analytics.GET(req('/x?date1=2026-12-01&date2=2026-12-26', { secret: SECRET }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.date1).toBe('2026-12-01');
    expect(body.data.date2).toBe('2026-12-26');
    for (const key of ['publications', 'visits', 'table', 'referrers', 'periods']) expect(body.data[key]).toBeDefined();
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/visitor_hash|session_id|ip_hash|@|\+7/);
    expect(h.analytics).toHaveBeenCalledWith('2026-12-01', '2026-12-26', null);
  });

  it('период длиннее 90 дней — 400', async () => {
    const res = await analytics.GET(req('/x?date1=2026-01-01&date2=2026-12-26', { secret: SECRET }));
    expect(res.status).toBe(400);
    expect(h.analytics).not.toHaveBeenCalled();
  });
});

describe('нормализация JSON', () => {
  it('YouTube Shorts узнаётся по адресу, метки чистятся как в журнале', () => {
    const built = recordsFromAgent([{
      platform: 'YouTube', url: 'https://youtube.com/shorts/abc',
      utm_url: 'https://vedarai.ru/places/x?utm_source=YouTube&utm_campaign=clip',
    }]);
    if ('error' in built) throw new Error(built.error);
    expect(built.records[0]).toMatchObject({
      platform: 'youtube_shorts',
      utmSets: [{ source: 'YouTube', medium: null, campaign: 'clip' }],
    });
  });

  it('пропущенные title и status помечены как неприсланные', () => {
    const built = recordsFromAgent([{ platform: 'vk', url: 'https://vk.com/wall-1_2' }]);
    if ('error' in built) throw new Error(built.error);
    expect(built.records[0].provided).toMatchObject({ title: false, status: false, date: false });
  });
});
