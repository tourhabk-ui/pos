// @vitest-environment node
/**
 * Автоматический сбор сводки SEO/GEO по дням (lib/seo-geo/daily-auto.ts).
 * Сеть подставная: проверяется, что уходит в Google, Яндекс и на сайт,
 * и что без ключа или при отказе источника ничего не записывается.
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  runDailyAuto,
  googleCredentialKind,
  serviceAccountAssertion,
  buildMetrikaPayload,
} from '@/lib/seo-geo/daily-auto';
import type { Fetcher } from '@/lib/seo/webmaster-census';

const TODAY = '2026-12-27';
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'gsc@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });

interface Call { url: string; body?: string; auth?: string }

function fakeNet(opts: { metrika?: unknown; metrikaStatus?: number; gscDays?: unknown[]; wmQueriesFail?: boolean } = {}) {
  const calls: Call[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, body: init.body, auth: init.headers.Authorization });
    if (url === 'https://oauth2.googleapis.com/token') return json(200, { access_token: 'g-access' });
    if (url.includes('/searchAnalytics/query')) {
      const b = JSON.parse(init.body ?? '{}');
      if (b.dimensions.join() === 'date') return json(200, { rows: opts.gscDays ?? [
        { keys: ['2026-12-24'], clicks: 3, impressions: 40, position: 12.345 },
        { keys: ['2026-12-25'], clicks: 1, impressions: 30, position: 10 },
      ] });
      if (b.dimensions.join() === 'date,page') return json(200, { rows: [{ keys: ['2026-12-25', 'https://vedarai.ru/fish'], clicks: 1, impressions: 5, position: 4 }] });
      return json(200, {});
    }
    if (url.endsWith('/v4/user')) return json(200, { user_id: 26262331 });
    if (url.endsWith('/hosts')) return json(200, { hosts: [{ host_id: 'https:vedarai.ru:443', ascii_host_url: 'https://vedarai.ru/' }] });
    if (url.includes('/search-queries/all/history')) return json(200, { indicators: {
      TOTAL_SHOWS: [{ date: '2026-12-22T00:00:00+03:00', value: 100 }, { date: '2026-12-23T00:00:00+03:00', value: 90 }, { date: '2026-12-24T00:00:00+03:00', value: 0 }],
      TOTAL_CLICKS: [{ date: '2026-12-22T00:00:00+03:00', value: 5 }, { date: '2026-12-23T00:00:00+03:00', value: 4 }, { date: '2026-12-24T00:00:00+03:00', value: 0 }],
      AVG_SHOW_POSITION: [{ date: '2026-12-22T00:00:00+03:00', value: 8.1 }, { date: '2026-12-23T00:00:00+03:00', value: 7.9 }],
    } });
    if (url.includes('/query-analytics/list')) {
      const b = JSON.parse(init.body ?? '{}');
      if (b.text_indicator === 'QUERY' && opts.wmQueriesFail) return json(500, {});
      return json(200, { count: 1, text_indicator_to_statistics: [{ text_indicator: { value: b.text_indicator === 'URL' ? '/fish' : 'рыбалка' }, statistics: [
        { date: '2026-12-23', field: 'IMPRESSIONS', value: 10 }, { date: '2026-12-23', field: 'CLICKS', value: 1 }, { date: '2026-12-23', field: 'POSITION', value: 3.456 },
      ] }] });
    }
    if (url.startsWith('https://api-metrika.yandex.net/')) return json(opts.metrikaStatus ?? 200, opts.metrika ?? { data: [
      { dimensions: [{ name: 'chatgpt.com' }, { name: '2026-12-26' }], metrics: [2] },
      { dimensions: [{ name: 'google' }, { name: '2026-12-26' }], metrics: [50] },
    ] });
    return json(404, {});
  };
  return { calls, fetcher };
}

function fakeSite(status = 200) {
  const posts: Array<{ url: string; body: any; auth: string }> = [];
  const siteFetch = (async (url: string, init: RequestInit) => {
    posts.push({ url: String(url), body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).Authorization) });
    return { ok: status < 400, status, json: async () => (status < 400 ? { success: true, data: { days: 1 } } : { error: 'нет' }) };
  }) as unknown as typeof fetch;
  return { posts, siteFetch };
}

const FULL_ENV = { CRON_SECRET: 'cron', YANDEX_WEBMASTER_TOKEN: 'wm', YANDEX_OAUTH_TOKEN: 'oauth', GSC_SERVICE_ACCOUNT_JSON: SA };

describe('автосбор сводки по дням', () => {
  it('со всеми ключами записывает три источника; Google только final; хвост нулей Яндекса не пишется; Метрика до вчера', async () => {
    const net = fakeNet();
    const site = fakeSite();
    const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    expect(r.outcomes.map((o) => [o.source, o.state])).toEqual([['google', 'written'], ['yandex', 'written'], ['metrika', 'written']]);
    expect(r.ok).toBe(true);
    expect(site.posts).toHaveLength(3);
    expect(site.posts.every((p) => p.url === 'https://vedarai.ru/api/admin/seo-geo/daily' && p.auth === 'Bearer cron')).toBe(true);

    const gsc = net.calls.filter((c) => c.url.includes('/searchAnalytics/query'));
    expect(gsc.length).toBe(3);
    for (const c of gsc) expect(JSON.parse(c.body!).dataState).toBe('final');
    const g = site.posts[0].body;
    expect(g.search.engine).toBe('google');
    expect(g.search.coverage).toEqual({ from: '2026-12-24', to: '2026-12-25' });
    expect(g.search.days[0]).toEqual({ day: '2026-12-24', impressions: 40, clicks: 3, avg_position: 12.35 });
    expect(g.search.pages).toHaveLength(1);
    expect(g.search.queries).toBeUndefined(); // пустая выгрузка запросов не отправляется

    const y = site.posts[1].body.search;
    expect(y.coverage).toEqual({ from: '2026-12-22', to: '2026-12-23' });
    expect(y.days.map((d: any) => d.day)).toEqual(['2026-12-22', '2026-12-23']);
    expect(y.pages[0].item).toBe('https://vedarai.ru/fish');
    expect(y.queries[0].avg_position).toBe(3.46);

    const m = site.posts[2].body.ai_referrals;
    expect(m.coverage.to).toBe('2026-12-26');
    expect(m.rows).toEqual([{ day: '2026-12-26', source: 'chatgpt.com', visits: 2 }]);
    const murl = net.calls.find((c) => c.url.startsWith('https://api-metrika'))!.url;
    expect(murl).toContain('date2=2026-12-26');
  });

  it('как сейчас в GitHub: есть только токен Вебмастера и CRON_SECRET — Яндекс пишется, Google и Метрика пропускаются без записи', async () => {
    const net = fakeNet();
    const site = fakeSite();
    const r = await runDailyAuto({ env: { CRON_SECRET: 'cron', YANDEX_WEBMASTER_TOKEN: 'wm' }, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    expect(r.outcomes.map((o) => [o.source, o.state])).toEqual([['google', 'skipped_no_key'], ['yandex', 'written'], ['metrika', 'skipped_no_key']]);
    expect(r.ok).toBe(false);
    expect(site.posts).toHaveLength(1);
    expect(site.posts[0].body.search.engine).toBe('yandex');
    expect(net.calls.some((c) => c.url.startsWith('https://api-metrika'))).toBe(false);
    expect(net.calls.some((c) => c.url.includes('googleapis'))).toBe(false);
  });

  it('пробный запуск ничего не пишет на сайт', async () => {
    const net = fakeNet();
    const site = fakeSite();
    const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch, dryRun: true });
    expect(site.posts).toHaveLength(0);
    expect(r.outcomes.map((o) => o.state)).toEqual(['dry', 'dry', 'dry']);
  });

  it('пустая выгрузка дней Google не отправляется', async () => {
    const net = fakeNet({ gscDays: [] });
    const site = fakeSite();
    const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    expect(r.outcomes[0].state).toBe('failed');
    expect(site.posts.some((p) => p.body.search?.engine === 'google')).toBe(false);
  });

  it('некорректный или обрезанный ответ Метрики не отправляется, отказ 403 не пишется', async () => {
    for (const o of [{ metrika: {} }, { metrika: { data: [], total_rows: 5 } }, { metrikaStatus: 403, metrika: { errors: [] } }]) {
      const net = fakeNet(o);
      const site = fakeSite();
      const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
      expect(r.outcomes[2].state).toBe('failed');
      expect(site.posts.some((p) => p.body.ai_referrals)).toBe(false);
    }
  });

  it('корректный ответ Метрики без переходов из ИИ — настоящий ноль, отправляется', async () => {
    const net = fakeNet({ metrika: { data: [] } });
    const site = fakeSite();
    await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    const m = site.posts.find((p) => p.body.ai_referrals);
    expect(m?.body.ai_referrals.rows).toEqual([]);
  });

  it('упавшая выгрузка запросов Яндекса не отправляется, дни и страницы пишутся, исход неуспешный', async () => {
    const net = fakeNet({ wmQueriesFail: true });
    const site = fakeSite();
    const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    const y = site.posts.find((p) => p.body.search?.engine === 'yandex')!.body.search;
    expect(y.queries).toBeUndefined();
    expect(y.pages).toHaveLength(1);
    expect(r.outcomes[1].state).toBe('failed');
  });

  it('без CRON_SECRET ничего не записывается', async () => {
    const net = fakeNet();
    const site = fakeSite();
    const { CRON_SECRET, ...env } = FULL_ENV;
    const r = await runDailyAuto({ env, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    expect(site.posts).toHaveLength(0);
    expect(r.ok).toBe(false);
  });

  it('утверждение сервисного аккаунта подписано и только на чтение', () => {
    const a = serviceAccountAssertion({ client_email: 'gsc@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }, 1_800_000_000);
    const [h, c, s] = a.split('.');
    const claim = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claim.scope).toBe('https://www.googleapis.com/auth/webmasters.readonly');
    expect(claim.exp - claim.iat).toBe(3600);
    expect(createVerify('RSA-SHA256').update(h + '.' + c).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    expect(googleCredentialKind({})).toBeNull();
    expect(googleCredentialKind({ GSC_OAUTH_CLIENT_ID: 'a', GSC_OAUTH_CLIENT_SECRET: 'b' })).toBeNull();
    expect(googleCredentialKind({ GSC_OAUTH_CLIENT_ID: 'a', GSC_OAUTH_CLIENT_SECRET: 'b', GSC_OAUTH_REFRESH_TOKEN: 'c' })).toBe('oauth_refresh');
  });

  it('workflow пока без расписания и по умолчанию пробный', () => {
    const wf = readFileSync(join(process.cwd(), '.github/workflows/seo-geo-daily.yml'), 'utf8');
    expect(wf).not.toMatch(/^\s*schedule:/m);
    expect(wf).toMatch(/default: true/);
    expect(wf).toContain('secrets.YANDEX_WEBMASTER_TOKEN');
  });
});
