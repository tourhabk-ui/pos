// @vitest-environment node
/**
 * WebPage.dateModified у живых страниц — время снимка данных, не время
 * запроса (Сыщик 05.12; слово владельца «да на невидимые правки»). Образец —
 * /flights (tests/unit/gsc-quick-wins-2811.test.tsx).
 *
 * Сторожа: (1) дата берётся только из поля данных; (2) снимка нет — узла и
 * поля нет; (3) часы переведены в 2030 год, а дата в разметке осталась
 * прежней, то есть время запроса не подставляется; (4) на /safety рядом со
 * статьёй стоит узел с тем же `@id`, на который ссылается
 * Article.mainEntityOfPage, а Article.dateModified остался датой текста.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

const ingest = vi.fn();
vi.mock('@/lib/safety/ingest-run', () => ({ lastIngestAt: () => ingest(), INGEST_AGENT_ID: 'safety-ingest' }));

const volcanoInput = vi.fn();
vi.mock('@/lib/kuzmich/volcano-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/volcano-tool')>()),
  loadVolcanoInput: () => volcanoInput(),
}));
vi.mock('@/lib/safety/current-status', () => ({ getCurrentSafetyStatus: vi.fn(async () => null) }));
vi.mock('@/lib/planner/intelligence', async (orig) => ({
  ...(await orig<typeof import('@/lib/planner/intelligence')>()),
  fetchForecastDays: vi.fn(async () => ({ ok: false, reason: 'тест' })),
}));
vi.mock('@/lib/kuzmich/weather-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/weather-tool')>()),
  resolvePlaceCoords: vi.fn(async () => null),
}));

const loadWeatherPage = vi.fn();
vi.mock('@/lib/weather/weather-page', async (orig) => ({
  ...(await orig<typeof import('@/lib/weather/weather-page')>()),
  loadWeatherPage: (...a: unknown[]) => loadWeatherPage(...a),
}));

const loadSafetyLive = vi.fn();

import { JsonLd } from '@/components/seo/JsonLd';
import { latestSnapshotIso, liveWebPageJsonLd, parseSnapshot, safetySnapshotIso, weatherSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { loadSvodka } from '@/lib/svodka/svodka';
import { safetyArticleJsonLd, SAFETY_PAGE_DATE } from '@/lib/seo/safety-page';
import type { PlaceWeather } from '@/lib/weather/weather-page';
import type { SafetyLiveData } from '@/app/_home/data';

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

/** JSON-LD узлы страницы: обходим дерево элементов, ничего не рендерим. */
function ldNodes(tree: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const el = n as { type?: unknown; props?: { children?: unknown; data?: Record<string, unknown> } };
    if (el.type === JsonLd && el.props?.data) out.push(el.props.data);
    if (el.props?.children !== undefined) walk(el.props.children);
  };
  walk(tree);
  return out;
}
const webPage = (nodes: Array<Record<string, unknown>>) => nodes.filter((d) => d['@type'] === 'WebPage');

const SNAP = '2026-12-05T03:50:00.000Z';
const FAR = new Date('2030-01-01T00:00:00Z');

beforeEach(() => {
  query.mockReset();
  ingest.mockReset();
  volcanoInput.mockReset();
  loadWeatherPage.mockReset();
  loadSafetyLive.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

describe('помощники времени снимка', () => {
  it('parseSnapshot: ISO, Date и timestamptz из PostgreSQL; без пояса и мусор — не момент', () => {
    expect(parseSnapshot('2026-12-05T03:50:00Z')?.toISOString()).toBe('2026-12-05T03:50:00.000Z');
    expect(parseSnapshot('2026-12-05T16:07:09+12:00')?.toISOString()).toBe('2026-12-05T04:07:09.000Z');
    expect(parseSnapshot('2026-12-05 16:00:00.123456+03')?.toISOString()).toBe('2026-12-05T13:00:00.123Z');
    expect(parseSnapshot('2026-12-05 16:00:00+00')?.toISOString()).toBe('2026-12-05T16:00:00.000Z');
    expect(parseSnapshot(new Date(SNAP))?.toISOString()).toBe(SNAP);
    expect(parseSnapshot('2026-12-05 16:00:00')).toBeNull(); // стенное время без зоны не угадываем
    expect(parseSnapshot('вчера')).toBeNull();
    expect(parseSnapshot('')).toBeNull();
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot(new Date('x'))).toBeNull();
  });

  it('latestSnapshotIso: позднее из времён; ни одного — null', () => {
    expect(latestSnapshotIso()).toBeNull();
    expect(latestSnapshotIso(null, undefined, 'мусор')).toBeNull();
    expect(latestSnapshotIso('2026-12-05T01:00:00Z', null, '2026-12-05T02:00:00Z')).toBe('2026-12-05T02:00:00.000Z');
  });

  it('liveWebPageJsonLd: снимка нет — узла нет; снимок есть — dateModified равен ему, а не часам', () => {
    expect(liveWebPageJsonLd({ url: 'https://vedarai.ru/x', name: 'X', snapshotAt: null })).toBeNull();
    expect(liveWebPageJsonLd({ url: 'https://vedarai.ru/x', name: 'X', snapshotAt: 'мусор' })).toBeNull();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FAR);
    const ld = liveWebPageJsonLd({ url: 'https://vedarai.ru/x', name: 'X', snapshotAt: SNAP })!;
    expect(ld['@type']).toBe('WebPage');
    expect(ld.url).toBe('https://vedarai.ru/x');
    expect(ld.dateModified).toBe(SNAP);
    expect(String(ld.dateModified)).not.toContain('2030');
  });

  it('weatherSnapshotIso: только свежий удачный прогноз; запасной (staleSince), отказ, нет места, нет времени — null', () => {
    const place = { slug: 'avachinsky' } as never;
    const ok = { kind: 'ok', place, fetchedAt: SNAP, staleSince: null } as unknown as PlaceWeather;
    expect(weatherSnapshotIso(ok)).toBe(SNAP);
    expect(weatherSnapshotIso({ ...ok, staleSince: '2026-12-05T00:00:00Z' } as never)).toBeNull();
    expect(weatherSnapshotIso({ ...ok, fetchedAt: null } as never)).toBeNull();
    expect(weatherSnapshotIso({ kind: 'failed', place, reason: 'x' })).toBeNull();
    expect(weatherSnapshotIso({ kind: 'missing', place })).toBeNull();
  });

  it('safetySnapshotIso: позднее из «спросили KVERT» и «опрос ленты»; updatedAt сейсмики (время сборки) не берётся', () => {
    const live = (v: string | null, s: string | null) => ({
      volcanoes: { checkedAt: v, updatedAt: '2026-01-01T00:00:00Z', items: [], degraded: false },
      seismic: { checkedAt: s, updatedAt: FAR.toISOString(), events: [], source: 'kbgsras' },
    }) as unknown as SafetyLiveData;
    expect(safetySnapshotIso(live('2026-12-05 12:00:00.5+00', '2026-12-05T11:00:00Z'))).toBe('2026-12-05T12:00:00.500Z');
    expect(safetySnapshotIso(live(null, '2026-12-05T11:00:00Z'))).toBe('2026-12-05T11:00:00.000Z');
    // обе отметки неизвестны: сборка ответа свежая, но это не снимок данных
    expect(safetySnapshotIso(live(null, null))).toBeNull();
    expect(safetySnapshotIso(null)).toBeNull();
  });
});

describe('/svodka: snapshotAt — данные, а не сборка страницы', () => {
  it('позднее из приёма обстановки и опроса KVERT; generatedAt (время запроса) не берётся', async () => {
    ingest.mockResolvedValue('2026-12-05T03:50:00.000Z');
    volcanoInput.mockResolvedValue({
      kvert: [
        { name: 'A', acc: 'green', ark: null, place_name: null, ash_height_m: null, observed_at: null, polled_at: '2026-12-05 03:00:00+00' },
        { name: 'B', acc: 'green', ark: null, place_name: null, ash_height_m: null, observed_at: null, polled_at: '2026-12-05 02:00:00+00' },
      ],
      kfegsDate: null, kfegs: [],
    });
    const now = FAR;
    const s = await loadSvodka(now);
    expect(s.generatedAt).toBe(now.toISOString());
    expect(s.snapshotAt).toBe('2026-12-05T03:50:00.000Z');
    expect(s.snapshotAt).not.toBe(s.generatedAt);
  });

  it('оба источника времени молчат — снимка нет, а не «сейчас»', async () => {
    ingest.mockResolvedValue(null);
    volcanoInput.mockResolvedValue({ kvert: null, kfegsDate: null, kfegs: null });
    const s = await loadSvodka(FAR);
    expect(s.snapshotAt).toBeNull();
  });
});

describe('страницы: узел WebPage с временем снимка', () => {
  it('/safety/incidents: dateModified = время пересчёта статуса мест; часы 2030 не влияют; нет времени — узла нет', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FAR);
    query.mockImplementation(async (sql: string) =>
      String(sql).includes('MAX(updated_at)') ? { rows: [{ at: SNAP }] } : { rows: [] });
    const { default: IncidentsPage } = await import('@/app/safety/incidents/page');
    const nodes = webPage(ldNodes(await IncidentsPage()));
    expect(nodes).toHaveLength(1);
    expect(nodes[0].dateModified).toBe(SNAP);
    expect(nodes[0].url).toBe('https://vedarai.ru/safety/incidents');

    query.mockImplementation(async () => { throw new Error('boom'); });
    expect(webPage(ldNodes(await IncidentsPage()))).toHaveLength(0);
  });

  it('/weather и /weather/<место>: dateModified = время получения прогноза; запасной — без даты', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FAR);
    const { default: WeatherPage } = await import('@/app/weather/(list)/page');
    const { default: WeatherPlacePage } = await import('@/app/weather/[place]/page');
    const { WEATHER_PLACES, DEFAULT_WEATHER_SLUG } = await import('@/lib/weather/places');
    const city = WEATHER_PLACES.find((p) => p.slug === DEFAULT_WEATHER_SLUG)!;
    const other = WEATHER_PLACES.find((p) => p.slug !== DEFAULT_WEATHER_SLUG)!;

    loadWeatherPage.mockResolvedValue({ selected: { kind: 'ok', place: city, fetchedAt: SNAP, staleSince: null }, warnings: { kind: 'failed' }, all: [], today: '2026-12-05', generatedAt: FAR.toISOString() });
    const list = webPage(ldNodes(await WeatherPage()));
    expect(list).toHaveLength(1);
    expect(list[0].dateModified).toBe(SNAP);
    expect(list[0].url).toBe('https://vedarai.ru/weather');

    loadWeatherPage.mockResolvedValue({ selected: { kind: 'ok', place: other, fetchedAt: SNAP, staleSince: null }, warnings: { kind: 'failed' }, all: [], today: '2026-12-05', generatedAt: FAR.toISOString() });
    const one = webPage(ldNodes(await WeatherPlacePage({ params: Promise.resolve({ place: other.slug }) })));
    expect(one).toHaveLength(1);
    expect(one[0].dateModified).toBe(SNAP);
    expect(String(one[0].url)).toMatch(/^https:\/\/vedarai\.ru\/weather\//);

    loadWeatherPage.mockResolvedValue({ selected: { kind: 'ok', place: city, fetchedAt: SNAP, staleSince: '2026-12-05T00:00:00Z' }, warnings: { kind: 'failed' }, all: [], today: '2026-12-05', generatedAt: FAR.toISOString() });
    expect(webPage(ldNodes(await WeatherPage()))).toHaveLength(0);
  });

  it('/svodka: dateModified = snapshotAt, а не generatedAt', async () => {
    const svodka = {
      dateLabel: '5 декабря', generatedAt: FAR.toISOString(), snapshotAt: SNAP,
      safety: null, volcanoes: null, weather: [],
    };
    vi.resetModules();
    vi.doMock('@/lib/svodka/svodka', async (orig) => ({
      ...(await orig<typeof import('@/lib/svodka/svodka')>()),
      loadSvodka: vi.fn(async () => svodka),
    }));
    const { default: SvodkaPage } = await import('@/app/svodka/page');
    const { JsonLd: Fresh } = await import('@/components/seo/JsonLd');
    const out: Array<Record<string, unknown>> = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      const el = n as { type?: unknown; props?: { children?: unknown; data?: Record<string, unknown> } };
      if (el.type === Fresh && el.props?.data) out.push(el.props.data);
      if (el.props?.children !== undefined) walk(el.props.children);
    };
    walk(await SvodkaPage());
    const nodes = webPage(out);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].dateModified).toBe(SNAP);
    expect(nodes[0].dateModified).not.toBe(FAR.toISOString());
    vi.doUnmock('@/lib/svodka/svodka');
  });

  it('/safety: узел со временем снимка и тем же @id, что у Article.mainEntityOfPage; Article.dateModified — дата текста', async () => {
    vi.resetModules();
    const { default: SafetySnapshotJsonLd } = await import('@/app/safety/SafetySnapshotJsonLd');
    const { JsonLd: Fresh } = await import('@/components/seo/JsonLd');
    loadSafetyLive.mockResolvedValue({
      volcanoes: { checkedAt: '2026-12-05 03:50:00+00', updatedAt: null, items: [], degraded: false },
      seismic: { checkedAt: '2026-12-05T03:40:00Z', updatedAt: FAR.toISOString(), events: [], source: 'kbgsras' },
    });
    const el = (await SafetySnapshotJsonLd({ site: 'https://vedarai.ru', load: () => loadSafetyLive() })) as { type: unknown; props: { data: Record<string, unknown> } };
    expect(el.type).toBe(Fresh);
    const ld = el.props.data;
    const article = safetyArticleJsonLd('https://vedarai.ru');
    expect(ld['@type']).toBe('WebPage');
    expect(ld.dateModified).toBe('2026-12-05T03:50:00.000Z');
    expect(ld['@id']).toBe((article.mainEntityOfPage as { '@id': string })['@id']);
    expect(ld.mainEntity).toEqual({ '@id': article['@id'] });
    expect(article.dateModified).toBe(new Date(SAFETY_PAGE_DATE).toISOString());

    // источники не ответили: узла нет вовсе
    loadSafetyLive.mockResolvedValue(null);
    expect(await SafetySnapshotJsonLd({ site: 'https://vedarai.ru', load: () => loadSafetyLive() })).toBeNull();
  });
});

describe('исходники: время запроса в разметку не попадает, видимого не добавлено', () => {
  it('lib/seo/live-page-jsonld.ts не читает часы', () => {
    const s = src('lib/seo/live-page-jsonld.ts').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(s).not.toMatch(/Date\.now\(|new Date\(\s*\)/);
  });

  it('страницы передают в разметку только поля снимка, а не generatedAt и не часы', () => {
    for (const p of [
      'app/safety/incidents/page.tsx', 'app/svodka/page.tsx', 'app/weather/(list)/page.tsx',
      'app/weather/[place]/page.tsx', 'app/safety/SafetySnapshotJsonLd.tsx',
    ]) {
      const s = src(p);
      const calls = [...s.matchAll(/liveWebPageJsonLd\(\{[\s\S]*?\}\);?/g)].map((m) => m[0]);
      expect(calls.length, p).toBe(1);
      expect(calls[0], p).not.toMatch(/generatedAt|new Date|Date\.now|updatedAt/);
    }
  });

  it('/safety: статья осталась с датой текста, узел снимка — вне <main>, обёрнут в Suspense без fallback', () => {
    const page = src('app/safety/page.tsx');
    expect(page).toMatch(/safetyArticleJsonLd\(SITE\)/);
    const at = page.indexOf('<SafetySnapshotJsonLd');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(page.indexOf('<main'));
    expect(page.slice(page.lastIndexOf('<Suspense', at), at)).toContain('fallback={null}');
    expect(src('lib/seo/safety-page.ts')).toContain("export const SAFETY_PAGE_DATE = '2026-11-23';");
  });
});
