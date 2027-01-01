// @vitest-environment node
/**
 * Автоматический сбор сводки SEO/GEO по дням (lib/seo-geo/daily-auto.ts).
 * Сеть подставная: проверяется, что уходит в Google, Яндекс и на сайт,
 * и что без ключа или при отказе источника ничего не записывается.
 */
import { describe, it, expect, vi } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import {
  runDailyAuto,
  finishDailyAuto,
  googleCredentialKind,
  serviceAccountAssertion,
  buildMetrikaPayload,
  splitItems,
} from '@/lib/seo-geo/daily-auto';
import { parseDaily } from '@/lib/seo-geo/daily-store';
import type { Fetcher } from '@/lib/seo/webmaster-census';

const TODAY = '2026-12-27';
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'gsc@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });

interface Call { url: string; body?: string; auth?: string }

function fakeNet(opts: { metrika?: unknown; metrikaStatus?: number; gscDays?: unknown[]; gscPages?: unknown[][]; gscPagesFail?: boolean; wmQueriesFail?: boolean; wmQueryStats?: unknown[][] } = {}) {
  const calls: Call[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, body: init.body, auth: init.headers.Authorization });
    if (url === 'https://oauth2.googleapis.com/token') return json(200, { access_token: 'g-access' });
    if (url.includes('/searchAnalytics/query')) {
      const b = JSON.parse(init.body ?? '{}');
      const pageNo = b.startRow / b.rowLimit;
      if (b.dimensions.join() === 'date,page' && opts.gscPagesFail) return json(500, {});
      if (b.dimensions.join() === 'date,page' && opts.gscPages) return json(200, { rows: opts.gscPages[pageNo] });
      if (pageNo > 0) return json(200, {}); // дальше конца Google отвечает успехом без rows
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
      if (b.text_indicator === 'QUERY' && opts.wmQueryStats) return json(200, { count: opts.wmQueryStats.length, text_indicator_to_statistics: opts.wmQueryStats
        .slice(b.offset, b.offset + b.limit).map((statistics, i) => ({ text_indicator: { value: 'запрос ' + (b.offset + i) }, statistics })) });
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

function fakeSite(status = 200, failFrom = Infinity) {
  const posts: Array<{ url: string; body: any; auth: string }> = [];
  const siteFetch = (async (url: string, init: RequestInit) => {
    posts.push({ url: String(url), body: JSON.parse(String(init.body)), auth: String((init.headers as Record<string, string>).Authorization) });
    const st = posts.length > failFrom ? 500 : status;
    return { ok: st < 400, status: st, json: async () => (st < 400 ? { success: true, data: { days: 1 } } : { error: 'нет' }) };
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
    expect(gsc.map((c) => { const b = JSON.parse(c.body!); return b.dimensions.join() + ':' + b.startRow; })).toEqual(['date:0', 'date:25000', 'date,page:0', 'date,page:25000', 'date,query:0']);
    for (const c of gsc) expect(JSON.parse(c.body!).dataState).toBe('final');
    const g = site.posts[0].body;
    expect(g.search.engine).toBe('google');
    expect(g.search.coverage).toEqual({ from: '2026-12-24', to: '2026-12-25' });
    expect(g.search.days[0]).toEqual({ day: '2026-12-24', impressions: 40, clicks: 3, avg_position: 12.35 });
    expect(g.search.pages).toHaveLength(1);
    expect(g.search.items_keep_missing).toBe(true); // Google отдаёт не все строки: сохранённые не удаляются
    expect(site.posts[1].body.search.items_keep_missing).toBeUndefined();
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

  it('есть только токен Вебмастера и CRON_SECRET — Яндекс пишется, Google и Метрика пропускаются без записи', async () => {
    const net = fakeNet();
    const site = fakeSite();
    const r = await runDailyAuto({ env: { CRON_SECRET: 'cron', YANDEX_WEBMASTER_TOKEN: 'wm' }, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    expect(r.outcomes.map((o) => [o.source, o.state])).toEqual([['google', 'skipped_no_key'], ['yandex', 'written'], ['metrika', 'skipped_no_key']]);
    expect(r.ok).toBe(true);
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

  it('короткая страница Google — не конец: выгрузка идёт до пустого ответа', async () => {
    const row = (d: string, u: string) => ({ keys: [d, u], clicks: 1, impressions: 2, position: 3 });
    const net = fakeNet({ gscPages: [[row('2026-12-24', 'https://vedarai.ru/a')], [row('2026-12-25', 'https://vedarai.ru/b')], []] });
    const site = fakeSite();
    await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch });
    const g = site.posts[0].body.search;
    expect(g.pages.map((x: any) => x.item)).toEqual(['https://vedarai.ru/a', 'https://vedarai.ru/b']);
    expect(g.pages_coverage).toEqual({ from: '2026-12-24', to: '2026-12-25' });
    expect(g.pages_partial).toBeUndefined();
  });

  it('упавшая выгрузка страниц Google: дни пишутся, исход неуспешный — и в пробном запуске', async () => {
    for (const dryRun of [false, true]) {
      const site = fakeSite();
      const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: fakeNet({ gscPagesFail: true }).fetcher, siteFetch: site.siteFetch, dryRun });
      expect(r.outcomes[0].state).toBe('failed');
      expect(r.ok).toBe(false);
      if (dryRun) continue;
      expect(site.posts[0].body.search.days).toHaveLength(2);
      expect(site.posts[0].body.search.pages).toBeUndefined();
    }
  });

  it('больше 60 000 строк уходят частями, каждую сайт принимает; дни первыми, отрезки встык', async () => {
    // 700 запросов Яндекса × 100 дней = 70 000 строк.
    const dates = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
    const stats = dates.map((date) => ({ date, field: 'IMPRESSIONS', value: 1 }));
    const env = { CRON_SECRET: 'cron', YANDEX_WEBMASTER_TOKEN: 'wm' };
    const opts = { env, today: TODAY, fetcher: fakeNet({ wmQueryStats: Array.from({ length: 700 }, () => stats) }).fetcher };
    const site = fakeSite();
    const r = await runDailyAuto({ ...opts, siteFetch: site.siteFetch });
    expect(r.outcomes[1].state).toBe('written');
    for (const p of site.posts) expect(parseDaily(p.body)).toMatchObject({ ok: true });
    expect(site.posts[0].body.search.days).toHaveLength(2);
    expect(site.posts[0].body.search.queries).toBeUndefined();
    const parts = site.posts.map((p) => p.body.search).filter((x) => x.queries);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.reduce((n, x) => n + x.queries.length, 0)).toBe(70_000);
    expect(parts[0].queries_coverage.from).toBe(dates[0]);
    expect(parts[parts.length - 1].queries_coverage.to).toBe(dates[99]);
    for (let i = 1; i < parts.length; i += 1) {
      expect(Date.parse(parts[i].queries_coverage.from) - Date.parse(parts[i - 1].queries_coverage.to)).toBe(86_400_000);
    }
    expect(parts.every((x) => x.days.length === 0 && x.queries_partial === undefined)).toBe(true);

    // Сбой на третьей записи: исход неуспешный, и сказано, что успело записаться.
    const broken = fakeSite(200, 2);
    const b = await runDailyAuto({ ...opts, siteFetch: broken.siteFetch });
    expect(b.outcomes[1].state).toBe('failed');
    expect(b.outcomes[1].text).toContain('частей 2 из ' + site.posts.length);
    expect(broken.posts).toHaveLength(3);
  });

  it('части не рвут день и накрывают дни без строк; день больше предела сайта — неполные части', () => {
    const it1 = (day: string, n: number) => Array.from({ length: n }, (_, i) => ({ day, item: 'u' + i, impressions: 1, clicks: 0, avg_position: 1 }));
    const cov = { from: '2026-12-01', to: '2026-12-09' };
    const parts = splitItems([...it1('2026-12-07', 3), ...it1('2026-12-01', 2), ...it1('2026-12-04', 2)], cov, 4, 10);
    expect(parts.map((p) => [p.coverage.from, p.coverage.to, p.items.length, p.partial])).toEqual([
      ['2026-12-01', '2026-12-04', 4, false], ['2026-12-05', '2026-12-09', 3, false],
    ]);
    const big = splitItems([...it1('2026-12-01', 1), ...it1('2026-12-04', 11), ...it1('2026-12-07', 1)], cov, 4, 10);
    expect(big.map((p) => [p.coverage.from, p.coverage.to, p.items.length, p.partial])).toEqual([
      ['2026-12-01', '2026-12-01', 1, false],
      ['2026-12-04', '2026-12-04', 4, true], ['2026-12-04', '2026-12-04', 4, true], ['2026-12-04', '2026-12-04', 3, true],
      ['2026-12-05', '2026-12-09', 1, false],
    ]);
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

const CURRENT_ENV = { CRON_SECRET: 'cron', YANDEX_WEBMASTER_TOKEN: 'wm', YANDEX_OAUTH_TOKEN: 'oauth' };

  it.each([false, true])('нет ключа Google: предупреждение, код 0, данные Google не записываются (dryRun=%s)', async (dryRun) => {
    const net = fakeNet();
    const site = fakeSite();
    const r = await runDailyAuto({ env: CURRENT_ENV, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch, dryRun });
    const state = dryRun ? 'dry' : 'written';
    expect(r.outcomes.map((o) => [o.source, o.state])).toEqual([['google', 'skipped_no_key'], ['yandex', state], ['metrika', state]]);
    const logs: string[] = [];
    expect(finishDailyAuto(r, (line) => logs.push(line))).toBe(0);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^::warning::Google: не собрано — нет ключа Google/);
    expect(logs[0]).toContain('сохранённые данные не тронуты');
    expect(net.calls.some((c) => c.url.includes('googleapis'))).toBe(false);
    expect(site.posts.some((p) => p.body.search?.engine === 'google')).toBe(false);
    expect(site.posts).toHaveLength(dryRun ? 0 : 2);
  });

  it('со всеми ключами и успешным сбором код 0 без предупреждений', async () => {
    const r = await runDailyAuto({ env: FULL_ENV, today: TODAY, fetcher: fakeNet().fetcher, siteFetch: fakeSite().siteFetch });
    const logs: string[] = [];
    expect(finishDailyAuto(r, (line) => logs.push(line))).toBe(0);
    expect(logs).toEqual([]);
  });

  it.each([
    ['ошибка Метрики', { metrikaStatus: 403, metrika: {} }, {}, 200, 'Метрика', false],
    ['ошибка Вебмастера', { wmQueriesFail: true }, {}, 200, 'Яндекс', false],
    ['ошибка записи', {}, {}, 500, 'Яндекс', false],
    ['нет CRON_SECRET', {}, { CRON_SECRET: '' }, 200, 'Яндекс', false],
    ['ошибка Метрики в пробном запуске', { metrikaStatus: 403, metrika: {} }, {}, 200, 'Метрика', true],
    ['пустой ответ настроенного Google', { gscDays: [] }, { GSC_SERVICE_ACCOUNT_JSON: SA }, 200, 'Google', false],
    ['неверный ключ настроенного Google', {}, { GSC_SERVICE_ACCOUNT_JSON: 'invalid' }, 200, 'Google', false],
  ] as Array<[string, Parameters<typeof fakeNet>[0], Record<string, string>, number, string, boolean]>)('код 1: %s', async (_name, netOpts, envOpts, status, label, dryRun) => {
    const net = fakeNet(netOpts);
    const site = fakeSite(status);
    const r = await runDailyAuto({ env: { ...CURRENT_ENV, ...envOpts }, today: TODAY, fetcher: net.fetcher, siteFetch: site.siteFetch, dryRun });
    const logs: string[] = [];
    expect(r.ok).toBe(false);
    expect(finishDailyAuto(r, (line) => logs.push(line))).toBe(1);
    expect(logs.some((line) => line.startsWith('::error::' + label + ':'))).toBe(true);
  });

  it('фактический код выхода скрипта соответствует результату, неожиданная ошибка даёт 1', async () => {
    const cases: Array<{ result?: Awaited<ReturnType<typeof runDailyAuto>>; code: number; annotation?: string }> = [];
    const missing = await runDailyAuto({ env: CURRENT_ENV, today: TODAY, fetcher: fakeNet().fetcher, siteFetch: fakeSite().siteFetch });
    cases.push({ result: missing, code: 0, annotation: '::warning::Google:' });
    const failed = await runDailyAuto({ env: CURRENT_ENV, today: TODAY, fetcher: fakeNet().fetcher, siteFetch: fakeSite(500).siteFetch });
    cases.push({ result: failed, code: 1, annotation: '::error::' });
    cases.push({ code: 1, annotation: '::error::' });

    for (const c of cases) {
      vi.resetModules();
      vi.doMock('@/lib/seo-geo/daily-auto', async (original) => ({
        ...(await original<typeof import('@/lib/seo-geo/daily-auto')>()),
        runDailyAuto: async () => {
          if (!c.result) throw new Error('подставной сбой');
          return c.result;
        },
      }));
      const logs: string[] = [];
      const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { logs.push(args.join(' ')); });
      const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { logs.push(args.join(' ')); });
      let exited!: (code: unknown) => void;
      const exitPromise = new Promise<unknown>((resolve) => { exited = resolve; });
      const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: unknown) => { exited(code); }) as never);
      const summary = process.env.GITHUB_STEP_SUMMARY;
      delete process.env.GITHUB_STEP_SUMMARY;
      try {
        await import('@/scripts/seo-geo-daily');
        expect(await exitPromise).toBe(c.code);
        expect(logs.some((line) => c.annotation && line.startsWith(c.annotation))).toBe(true);
      } finally {
        if (summary !== undefined) process.env.GITHUB_STEP_SUMMARY = summary;
        log.mockRestore();
        error.mockRestore();
        exit.mockRestore();
        vi.doUnmock('@/lib/seo-geo/daily-auto');
        vi.resetModules();
      }
    }
  });

  it('workflow запускается ежедневно в 06:00 по Камчатке, ручной запуск по умолчанию пробный', () => {
    const wf = readFileSync(join(process.cwd(), '.github/workflows/seo-geo-daily.yml'), 'utf8');
    expect(wf).toMatch(/^  schedule:\n    - cron: '0 18 \* \* \*'/m);
    expect(wf).toMatch(/default: true/);
    expect(wf).toContain('secrets.YANDEX_WEBMASTER_TOKEN');
  });

  it.each([
    ['schedule', '', 'tsx scripts/seo-geo-daily.ts'],
    ['schedule', 'true', 'tsx scripts/seo-geo-daily.ts'],
    ['workflow_dispatch', 'false', 'tsx scripts/seo-geo-daily.ts'],
    ['workflow_dispatch', 'true', 'tsx scripts/seo-geo-daily.ts --dry-run'],
    ['workflow_dispatch', '', 'tsx scripts/seo-geo-daily.ts --dry-run'],
  ])('выбор режима workflow: %s, DRY_RUN=%s', (event, dry, expected) => {
    const wf = readFileSync(join(process.cwd(), '.github/workflows/seo-geo-daily.yml'), 'utf8');
    const marker = '        run: |\n';
    const start = wf.lastIndexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const body = wf.slice(start + marker.length).split('\n').map((line) => line.replace(/^          /, '')).join('\n');
    const script = 'npx() { printf "CALL:%s\n" "$*"; }\n' + body;
    const emptySecrets = Object.fromEntries([...wf.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => [m[1], '']));
    const out = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { ...emptySecrets, PATH: process.env.PATH ?? '', GITHUB_EVENT_NAME: event, DRY_RUN: dry, NODE_ENV: 'test' },
    });
    expect(out.status).toBe(0);
    expect(out.stdout.trim()).toBe('CALL:' + expected);
  });
});
