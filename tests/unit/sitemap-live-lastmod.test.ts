// @vitest-environment node
/**
 * lastmod живых страниц в sitemap — время снимка данных, а не время запроса
 * (Сыщик 05.12; слово владельца «да на невидимые правки»).
 *
 * До правки у 18 адресов (`/`, `/safety`, `/safety/incidents`, `/svodka`,
 * `/weather` и 8 страниц `/weather/<место>`, `/flights`,
 * `/skolko-stoit-poezdka-na-kamchatku`, `/razreshenie-na-poseshchenie`,
 * `/trending`, `/blog`) lastmod был `new Date()`. Google берёт lastmod, только
 * если он последовательно точен; постоянное «сейчас» — повод не верить датам
 * всей карты. Сторожа держат три вещи: источники времени, «не знаем — нет
 * lastmod», и что времени запроса в карте нет нигде.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

let boardAt: string | null = null;
vi.mock('@/lib/flights/pkc-board', async (orig) => ({
  ...(await orig<typeof import('@/lib/flights/pkc-board')>()),
  peekPkcBoardFetchedAt: () => boardAt,
}));

import { collectSitemapEntriesWithStatus } from '@/lib/seo/sitemap-entries';
import { latestOf, toDateOrNull, liveLastmods } from '@/lib/seo/live-snapshot';
import { PERMIT_GUIDE_DATE } from '@/lib/seo/permit-guide';
import { WEATHER_PLACES, DEFAULT_WEATHER_SLUG, weatherPlaceHref } from '@/lib/weather/places';

const BASE = 'https://vedarai.ru';
const INTAKE = '2026-12-05T03:50:00.000Z';
const VOLCANO = '2026-12-05T02:10:00.000Z';
const STATUS = '2026-12-05T03:55:00.000Z';
const FORECAST = '2026-12-05T02:00:00.000Z';
const BOARD = '2026-12-05T04:01:00.000Z';
const DIGEST = '2026-12-04T09:00:00.000Z';
const TOUR = '2026-12-02T01:00:00.000Z';
const STAY = '2026-11-20T01:00:00.000Z';

const LIVE_URLS = [
  BASE, `${BASE}/safety`, `${BASE}/safety/incidents`, `${BASE}/svodka`, `${BASE}/weather`,
  ...WEATHER_PLACES.filter((p) => p.slug !== DEFAULT_WEATHER_SLUG).map((p) => `${BASE}${weatherPlaceHref(p)}`),
  `${BASE}/flights`, `${BASE}/skolko-stoit-poezdka-na-kamchatku`, `${BASE}/razreshenie-na-poseshchenie`,
  `${BASE}/trending`, `${BASE}/blog`,
];

function answer(sql: string, known: boolean) {
  const s = String(sql);
  if (!known) return { rows: [] };
  if (s.includes('agent_run_history')) return { rows: [{ at: new Date(INTAKE) }] };
  if (s.includes('FROM volcano_status')) return { rows: [{ at: new Date(VOLCANO) }] };
  if (s.includes('FROM location_real_time_status')) return { rows: [{ at: STATUS }] };
  if (s.includes('weather_forecast_last_good')) return { rows: [{ at: new Date(FORECAST) }] };
  if (s.includes('FROM agent_knowledge')) return { rows: [{ at: new Date(DIGEST) }] };
  if (s.includes('FROM operator_tours')) return { rows: [{ id: 1, slug: 'tur-a', updated_at: new Date(TOUR) }] };
  if (s.includes('FROM accommodations')) return { rows: [{ id: 'a1', updated_at: new Date(STAY) }] };
  return { rows: [] };
}

const lastmod = (entries: Awaited<ReturnType<typeof collectSitemapEntriesWithStatus>>['entries'], url: string) => {
  const e = entries.find((x) => x.url === url);
  expect(e, url).toBeTruthy();
  return e!.lastModified == null ? null : new Date(e!.lastModified).toISOString();
};

beforeEach(() => {
  query.mockReset();
  boardAt = BOARD;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

describe('sitemap: lastmod живых страниц — время снимка данных', () => {
  beforeEach(() => { query.mockImplementation(async (sql: string) => answer(sql, true)); });

  it('/safety и /svodka — позднее из «приём обстановки» и «опрос KVERT»; /safety/incidents — пересчёт статуса мест', async () => {
    const { entries } = await collectSitemapEntriesWithStatus();
    expect(lastmod(entries, `${BASE}/safety`)).toBe(INTAKE);
    expect(lastmod(entries, `${BASE}/svodka`)).toBe(INTAKE);
    expect(lastmod(entries, `${BASE}/safety/incidents`)).toBe(STATUS);
  });

  it('/weather и все страницы мест — последний удачный прогноз; /flights — снимок табло', async () => {
    const { entries } = await collectSitemapEntriesWithStatus();
    expect(lastmod(entries, `${BASE}/weather`)).toBe(FORECAST);
    const places = WEATHER_PLACES.filter((p) => p.slug !== DEFAULT_WEATHER_SLUG);
    expect(places.length).toBeGreaterThanOrEqual(8);
    for (const p of places) expect(lastmod(entries, `${BASE}${weatherPlaceHref(p)}`), p.slug).toBe(FORECAST);
    expect(lastmod(entries, `${BASE}/flights`)).toBe(BOARD);
  });

  it('главная — позднее из статуса мест и туров; /blog — свежий дайджест; /skolko-stoit — туры и жильё; /razreshenie — ревизия текста', async () => {
    const { entries } = await collectSitemapEntriesWithStatus();
    expect(lastmod(entries, BASE)).toBe(STATUS);
    expect(lastmod(entries, `${BASE}/blog`)).toBe(DIGEST);
    expect(lastmod(entries, `${BASE}/skolko-stoit-poezdka-na-kamchatku`)).toBe(TOUR);
    expect(lastmod(entries, `${BASE}/razreshenie-na-poseshchenie`)).toBe(`${PERMIT_GUIDE_DATE}T00:00:00.000Z`);
  });

  it('/trending — даты правки у списка нет, <lastmod> не печатается', async () => {
    const { entries } = await collectSitemapEntriesWithStatus();
    expect(lastmod(entries, `${BASE}/trending`)).toBeNull();
  });

  it('время запроса не подставляется: часы переведены далеко вперёд, а lastmod остались прежними', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const { entries } = await collectSitemapEntriesWithStatus();
    const far = new Date('2029-12-01T00:00:00Z').getTime();
    for (const url of LIVE_URLS) {
      const e = entries.find((x) => x.url === url)!;
      if (e.lastModified != null) expect(new Date(e.lastModified).getTime(), url).toBeLessThan(far);
    }
    expect(lastmod(entries, `${BASE}/safety`)).toBe(INTAKE);
  });
});

describe('sitemap: времени нет — lastmod нет, а не «сейчас»', () => {
  it('источники не ответили: у всех 18 адресов нет lastmod', async () => {
    boardAt = null;
    query.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (/agent_run_history|volcano_status|location_real_time_status|weather_forecast_last_good|agent_knowledge/.test(s)) {
        throw new Error('boom');
      }
      return answer(sql, false);
    });
    const { entries } = await collectSitemapEntriesWithStatus();
    for (const url of LIVE_URLS) {
      if (url === `${BASE}/razreshenie-na-poseshchenie`) continue; // дата ревизии текста, из кода
      expect(lastmod(entries, url), url).toBeNull();
    }
    expect(lastmod(entries, `${BASE}/razreshenie-na-poseshchenie`)).toBe(`${PERMIT_GUIDE_DATE}T00:00:00.000Z`);
  });

  it('ни у одного адреса карты lastmod не равен времени запроса (пустая база, табло в памяти нет)', async () => {
    boardAt = null;
    query.mockImplementation(async (sql: string) => answer(sql, false));
    const before = Date.now();
    const { entries } = await collectSitemapEntriesWithStatus();
    const after = Date.now();
    const near = entries.filter((e) => {
      if (e.lastModified == null) return false;
      const t = new Date(e.lastModified).getTime();
      return t >= before - 60_000 && t <= after + 60_000;
    });
    expect(near.map((e) => e.url)).toEqual([]);
  });
});

describe('исходник sitemap-entries.ts и чистые помощники', () => {
  it('в записях карты нет `lastModified: new Date()`', () => {
    const src = readFileSync(join(process.cwd(), 'lib/seo/sitemap-entries.ts'), 'utf8');
    expect(src).not.toMatch(/lastModified:\s*new Date\(\)/);
  });

  it('latestOf / toDateOrNull', () => {
    const a = new Date('2026-12-01T00:00:00Z');
    const b = new Date('2026-12-02T00:00:00Z');
    expect(latestOf()).toBeNull();
    expect(latestOf(null, undefined)).toBeNull();
    expect(latestOf(a, null, b)?.toISOString()).toBe(b.toISOString());
    expect(toDateOrNull('')).toBeNull();
    expect(toDateOrNull('мусор')).toBeNull();
    expect(toDateOrNull(null)).toBeNull();
    expect(toDateOrNull('2026-12-05 16:00:00.123+03')?.toISOString()).toBe('2026-12-05T13:00:00.123Z');
  });

  it('liveLastmods: все 10 «живых» адресов названы, /weather* добавляет вызывающий', () => {
    const m = liveLastmods(
      { alertsIntake: null, volcanoPoll: null, placeStatus: null, forecast: null, board: null, blogDigest: null },
      { tours: null, stays: null },
      BASE,
    );
    expect([...m.keys()].sort()).toEqual([
      BASE, `${BASE}/blog`, `${BASE}/flights`, `${BASE}/razreshenie-na-poseshchenie`, `${BASE}/safety`,
      `${BASE}/safety/incidents`, `${BASE}/skolko-stoit-poezdka-na-kamchatku`, `${BASE}/svodka`,
      `${BASE}/trending`, `${BASE}/weather`,
    ].sort());
  });
});
