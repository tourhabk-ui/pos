// @vitest-environment node
/**
 * Погода у вершины (#5114): отдельный запрос на высоту из профиля места.
 *
 * Держится: температура просится для высоты горы; отказ второго запроса не
 * трогает прогноз точки и назван словами; ветер не выдаётся за пересчитанный;
 * точка у самой вершины порывов и тумана не отнимает (живой случай 02.01,
 * Авачинский); у не-гор, низких гор и без записанной высоты запроса нет.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/lib/weather/ugms-forecast', () => ({ loadUgmsForecast: vi.fn(async () => null), ugmsLinesForKuzmich: () => [] }));

const { pool } = await import('@/lib/db-pool');
const { weatherOutcome } = await import('@/lib/kuzmich/weather-tool');
const { loadUgmsForecast } = await import('@/lib/weather/ugms-forecast');
const { formatLiveSourceLine } = await import('@/lib/kuzmich/live-source-line');
type Ask = Parameters<typeof weatherOutcome>[0];
const weatherForKuzmich = async (args: Ask) => (await weatherOutcome(args)).text;
const { beaufortWords, fetchSummitForecast, parseSummitDays, summitLines } = await import('@/lib/weather/summit-forecast');
const { kamchatkaDate } = await import('@/lib/analytics/kamchatka-day');
const q = pool.query as unknown as ReturnType<typeof vi.fn>;

const TODAY = kamchatkaDate(new Date());
const DM = `${TODAY.slice(8)}.${TODAY.slice(5, 7)}`;
const hourly = (day = TODAY) => ({
  time: Array.from({ length: 24 }, (_, h) => `${day}T${String(h).padStart(2, '0')}:00`),
  // Ночью крайние значения — в день они не входят.
  temperature_2m: Array.from({ length: 24 }, (_, h) => (h < 6 ? -40 : -12 + (h === 14 ? 4 : 0))),
  wind_gusts_10m: Array.from({ length: 24 }, (_, h) => (h < 6 ? 150 : h === 10 ? 66 : 30)),
  visibility: Array.from({ length: 24 }, (_, h) => (h === 9 ? 180 : 20000)),
  freezing_level_height: Array.from({ length: 24 }, () => 610),
});
const point = (elevation: number) => JSON.stringify({
  elevation,
  daily: { time: [TODAY], temperature_2m_max: [-1], temperature_2m_min: [-5], precipitation_sum: [0], wind_speed_10m_max: [20], weather_code: [3] },
});

let n = 0;
/** Ответы точки и вершины; у каждого теста своя точка — кэш прогноза общий на процесс. */
function serve(place: object, pointElevation: number, summit: () => Response) {
  n += 1;
  q.mockImplementation(async (sql: string) => (/FROM places/.test(sql)
    ? { rows: [{ name: 'Вулкан Авачинский', lat: 53 + n / 10, lng: 158.8, ...place }] } : { rows: [] }));
  const fetchMock = vi.fn(async (url: string) => (String(url).includes('&elevation=') ? summit() : new Response(point(pointElevation))));
  vi.stubGlobal('fetch', fetchMock);
  return () => fetchMock.mock.calls.map(([u]) => String(u));
}
const VOLCANO = { altitudeM: 2741, locationType: 'volcano' };
const ok = () => new Response(JSON.stringify({ hourly: hourly() }));

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); q.mockReset(); });

describe('get_weather у горы', () => {
  it('просит прогноз для высоты горы отдельным запросом; ночные крайности в день не входят', async () => {
    const urls = serve(VOLCANO, 940, ok);
    const out = await weatherForKuzmich({ place: 'Авачинский', days: '1' });
    expect(urls()).toHaveLength(2);
    expect(urls()[0]).not.toContain('elevation=');
    expect(urls()[1]).toMatch(/&elevation=2741&hourly=.*freezing_level_height/);
    expect(out).toContain('высота точки ~940 м');
    expect(out).toContain('У ВЕРШИНЫ («Вулкан Авачинский», 2741 м)');
    expect(out).toContain(`- ${DM}: днём -12…-8°C, порывы до 18 м/с (ветер такой силы — 8 баллов по шкале Бофорта, идти против него очень трудно), 0°C на высоте ~600 м, выше мороз, видимость падает до 180 м — туман`);
    expect(out).toMatch(/ветер — нет: на гребне и у вершины он обычно сильнее/);
    expect(out).toMatch(/не разрешение и не запрет/);
  });

  it('вершина не ответила — прогноз точки цел, а о вершине сказано «не получен»', async () => {
    serve(VOLCANO, 940, () => new Response('{}', { status: 503 }));
    const out = await weatherForKuzmich({ place: 'Авачинский', days: '1' });
    expect(out).toContain(`${DM}: -5…-1°C`);
    expect(out).toMatch(/У ВЕРШИНЫ .*не получен/);
    expect(out).not.toMatch(/Бофорта|мороз/);
  });

  it('строка источника: у вершины своё время, стоит более раннее; отказ вершины прогноз точки не спорит', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      serve(VOLCANO, 940, ok);
      vi.setSystemTime(new Date('2027-01-02T01:00:00Z')); // 13:00 на Камчатке
      const { live } = await weatherOutcome({ place: 'Авачинский', days: '1' });
      const at = '2027-01-02T01:00:00.000Z';
      expect(live).toEqual([1, 2].map(() => ({ kind: 'weather', source: 'Open-Meteo', verb: 'received', at })));
      // Запас точки уже обновился, запас вершины ещё прежний: свежее, чем есть, ответ не выглядит.
      const line = formatLiveSourceLine([{ ...live[0], at: '2027-01-02T03:30:00.000Z' }, live[1]], new Date('2027-01-02T03:30:00Z'));
      expect(line).toBe('Источник: Open-Meteo, получено в 13:00 по Камчатке');

      serve(VOLCANO, 940, () => new Response('{}', { status: 503 }));
      const failed = await weatherOutcome({ place: 'Авачинский', days: '1' });
      expect(failed.text).toMatch(/У ВЕРШИНЫ .*не получен/);
      expect(formatLiveSourceLine(failed.live, new Date(at))).toBe('Источник: Open-Meteo, получено в 13:00 по Камчатке');
    } finally { vi.useRealTimers(); }
  });

  it('прогноз УГМС из дней, прочитанных в разное время: стоит самое раннее, неизвестное время не прячется', async () => {
    const day = (fetchedAt: string | null) => ({ kind: 'daily', date: TODAY, zone: 'south', text: 'снег', notes: [], fetchedAt });
    const line = async (...times: (string | null)[]) => {
      vi.mocked(loadUgmsForecast).mockResolvedValueOnce({ kind: 'ok', zones: ['south'], ambiguous: false, items: times.map(day) } as never);
      serve({ altitudeM: null, locationType: 'settlement' }, 20, ok);
      const { live } = await weatherOutcome({ place: 'Посёлок', days: '1' });
      return formatLiveSourceLine(live.filter((s) => s.source === 'Камчатский УГМС'), new Date('2027-01-02T05:00:00Z'));
    };
    expect(await line('2027-01-02T04:00:00Z', '2027-01-02T01:00:00Z')).toBe('Источник: Камчатский УГМС, получено в 13:00 по Камчатке');
    expect(await line('2027-01-02T04:00:00Z', null)).toBe('Источник: Камчатский УГМС, время данных неизвестно');
  });

  it('точка уже у вершины — порывы, туман и ноль градусов всё равно названы', async () => {
    const urls = serve(VOLCANO, 2710, ok);
    const out = await weatherForKuzmich({ place: 'Авачинский', days: '1' });
    expect(urls()).toHaveLength(2);
    expect(out).toContain('высота точки ~2710 м');
    expect(out).toMatch(/У ВЕРШИНЫ .*2741 м[^]*порывы до 18 м\/с[^]*0°C на высоте ~600 м[^]*туман/);
  });

  it('второго запроса нет: высота не записана, место не гора, гора низкая', async () => {
    for (const [place, elevation] of [
      [{ ...VOLCANO, altitudeM: null }, 940], [{ altitudeM: 1500, locationType: 'lake' }, 940], [{ ...VOLCANO, altitudeM: 400 }, 20],
    ] as const) {
      const urls = serve(place, elevation, ok);
      const out = await weatherForKuzmich({ place: 'Авачинский', days: '1' });
      expect(urls(), JSON.stringify(place)).toHaveLength(1);
      expect(out).not.toContain('У ВЕРШИНЫ');
    }
  });
});

describe('разбор и слова', () => {
  it('пропуск — «нет данных», а не ноль; прошедший день из кэша не печатается', () => {
    const days = parseSummitDays({ time: [`${TODAY}T12:00`], temperature_2m: [null], wind_gusts_10m: ['x'] });
    expect(days).toEqual([{ date: TODAY, tempMin: null, tempMax: null, gustKmh: null, visibilityM: null, freezingMinM: null, freezingMaxM: null }]);
    const text = summitLines('Гора', 2000, { ok: true, days }).join('\n');
    expect(text).toContain('температура — нет данных, порывы — нет данных');
    expect(text).not.toMatch(/0°C|туман|мороз/);
    expect(summitLines('Гора', 2000, { ok: true, days: parseSummitDays(hourly('2020-01-01')) }).join()).toMatch(/не получен/);
    expect(parseSummitDays(undefined)).toEqual([]);
  });

  it('после полуночи по Камчатке вчерашний ответ не берётся — прогноз спрашивается заново', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const days: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async () => {
        days.push(kamchatkaDate(new Date()));
        return new Response(JSON.stringify({ hourly: hourly(days[days.length - 1]) }));
      }));
      vi.setSystemTime(new Date('2027-01-02T11:30:00Z')); // 23:30 на Камчатке
      await fetchSummitForecast(55.5, 160.5, 2000, 1);
      await fetchSummitForecast(55.5, 160.5, 2000, 1);
      expect(days).toEqual(['2027-01-02']);
      vi.setSystemTime(new Date('2027-01-02T12:30:00Z'));
      const f = await fetchSummitForecast(55.5, 160.5, 2000, 1);
      expect(days).toEqual(['2027-01-02', '2027-01-03']);
      expect(summitLines('Гора', 2000, f, new Date()).join('\n')).toContain('- 03.01:');
    } finally { vi.useRealTimers(); }
  });

  it('после полуночи дни точки и вершины одни и те же: вчера не печатается, последний день на месте', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let lat = 52.3; // у каждого захода своя точка: запас прогноза общий на процесс
      q.mockImplementation(async (sql: string) => (/FROM places/.test(sql)
        ? { rows: [{ name: 'Вулкан Авачинский', lat, lng: 157.1, ...VOLCANO }] } : { rows: [] }));
      const from = (n: number) => Array.from({ length: n }, (_, i) => kamchatkaDate(new Date(Date.now() + i * 86_400_000)));
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const dates = from(Number(/forecast_days=(\d+)/.exec(String(url))![1]));
        if (String(url).includes('&elevation=')) {
          const all = dates.map((d) => hourly(d));
          return new Response(JSON.stringify({ hourly: Object.fromEntries(Object.keys(all[0]).map((k) => [k, all.flatMap((h) => (h as Record<string, unknown[]>)[k])])) }));
        }
        const same = (v: number) => dates.map(() => v);
        return new Response(JSON.stringify({ elevation: 940, daily: { time: dates, temperature_2m_max: same(-1), temperature_2m_min: same(-5), precipitation_sum: same(0), wind_speed_10m_max: same(20), weather_code: same(3) } }));
      }));
      const dates = (out: string) => {
        const [slope, top = ''] = out.split('У ВЕРШИНЫ');
        return [slope, top].map((part) => [...part.matchAll(/^(?:- )?(\d\d\.\d\d):/gm)].map((m) => m[1]));
      };
      for (const [days, want] of [['1', ['03.01']], ['2', ['03.01', '04.01']]] as const) {
        lat += 0.1;
        vi.setSystemTime(new Date('2027-01-02T11:50:00Z')); // 23:50 на Камчатке
        expect(dates(await weatherForKuzmich({ place: 'Авачинский', days }))[0][0]).toBe('02.01');
        vi.setSystemTime(new Date('2027-01-02T12:10:00Z'));
        expect(dates(await weatherForKuzmich({ place: 'Авачинский', days }))).toEqual([want, want]);
      }
    } finally { vi.useRealTimers(); }
  });

  it('после полуночи источник молчит: вчера не выдаётся за прогноз, а свежий короткий не меняется на старый', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let lat = 51.4;
      q.mockImplementation(async (sql: string) => (/FROM places/.test(sql) ? { rows: [{ name: 'Посёлок', lat, lng: 157.9, altitudeM: null, locationType: 'settlement' }] } : { rows: [] }));
      const serveDays = () => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const dates = Array.from({ length: Number(/forecast_days=(\d+)/.exec(String(url))![1]) }, (_, i) => kamchatkaDate(new Date(Date.now() + i * 86_400_000)));
        const same = (v: number) => dates.map(() => v);
        return new Response(JSON.stringify({ elevation: 20, daily: { time: dates, temperature_2m_max: same(-1), temperature_2m_min: same(-5), precipitation_sum: same(0), wind_speed_10m_max: same(20), weather_code: same(3) } }));
      }));
      const silent = () => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
      const ask = (days: string) => weatherForKuzmich({ place: 'Посёлок', days });

      vi.setSystemTime(new Date('2027-01-02T11:50:00Z'));
      serveDays();
      await ask('1');
      vi.setSystemTime(new Date('2027-01-02T12:10:00Z'));
      silent();
      const gone = await ask('1');
      expect(gone).toContain('ПОГОДА НЕДОСТУПНА');
      expect(gone).not.toContain('02.01:');

      // Старый запас на три дня взят утром, свежий на два — перед полуночью.
      lat = 51.6;
      vi.setSystemTime(new Date('2027-01-02T04:00:00Z'));
      serveDays();
      await ask('3');
      vi.setSystemTime(new Date('2027-01-02T11:50:00Z'));
      serveDays();
      await ask('2');
      vi.setSystemTime(new Date('2027-01-02T12:10:00Z'));
      silent();
      const kept = await ask('2');
      expect(kept).toContain('03.01:');
      expect(kept).not.toContain('02.01:');
      expect(kept).not.toContain('источник сейчас не отвечает');
    } finally { vi.useRealTimers(); }
  });

  it('шкала Бофорта — по стандартным границам', () => {
    expect([13.8, 13.9, 17.2, 20.8].map((ms) => beaufortWords(ms * 3.6 + 0.001)?.match(/(\d) балл/)?.[1] ?? null)).toEqual([null, '7', '8', '9']);
    expect(beaufortWords(null)).toBeNull();
  });
});
