/**
 * Сторож двух инструментов Кузьмича и MCP (25.09): погода по месту или
 * координатам и вулканы по двум шкалам.
 *
 * Повод — сверка владельца: у `get_weather` схема была пустой, описание
 * обещало только Петропавловск-Камчатский (а английское в MCP — «place or
 * coordinates», которых не было), и своего инструмента вулканов не было.
 *
 * Держится поведение: что спрошено — то и отвечено, отказ назван словами,
 * «повышенных нет» говорится только при свежих обеих шкалах.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
const forecast = vi.fn();
vi.mock('@/lib/planner/intelligence', () => ({ fetchForecastDays: (...a: unknown[]) => forecast(...a) }));

import { pool } from '@/lib/db-pool';
import { weatherTarget, parseDays, forecastLine, weatherOutcome } from '@/lib/kuzmich/weather-tool';
import { composeVolcanoReport, type VolcanoInput, type VonaFeed } from '@/lib/kuzmich/volcano-tool';
import { TOOL_REGISTRY } from '@/lib/kuzmich/tool-schemas';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const q = pool.query as unknown as ReturnType<typeof vi.fn>;
const DAY = { date: '2026-09-26', tempMax: 9.4, tempMin: -1.2, precipMm: 3.1, windKmh: 42.6, weatherCode: 3, description: 'пасмурно' };

describe('get_weather: что спрошено', () => {
  it('координаты главнее имени', () => {
    const t = weatherTarget({ place: 'Мутновский', lat: '52.45', lng: '158,19' });
    expect(t).toMatchObject({ kind: 'point', lat: 52.45, lng: 158.19, outsideKrai: false });
  });

  it('одна координата без второй — отказ словами, а не подстановка города', () => {
    const t = weatherTarget({ lat: '52.45' });
    expect(t.kind).toBe('invalid');
  });

  it('координаты вне диапазона и не-числа — отказ', () => {
    expect(weatherTarget({ lat: '95', lng: '158' }).kind).toBe('invalid');
    expect(weatherTarget({ lat: 'север', lng: '158' }).kind).toBe('invalid');
  });

  it('точка вне края — прогноз даётся, но это сказано', () => {
    expect(weatherTarget({ lat: '55.75', lng: '37.62' })).toMatchObject({ kind: 'point', outsideKrai: true });
  });

  it('дни: по умолчанию 3, не больше 7', () => {
    expect(parseDays(undefined)).toBe(3);
    expect(parseDays('10')).toBe(7);
    expect(parseDays('0')).toBe(3);
  });

  it('пропуск в прогнозе — «нет данных», а не ноль', () => {
    const line = forecastLine({ ...DAY, windKmh: null, precipMm: null });
    expect(line).toContain('ветер — нет данных');
    expect(line).toContain('осадки — нет данных');
    expect(line).not.toMatch(/ветер до 0/);
  });
});

describe('get_weather: исполнитель', () => {
  beforeEach(() => { q.mockReset(); forecast.mockReset(); });

  it('по координатам прогноз берётся для ЭТОЙ точки, справочник не спрашивается', async () => {
    forecast.mockResolvedValueOnce({ ok: true, days: [DAY] });
    const out = (await weatherOutcome({ lat: '52.45', lng: '158.19', days: '2' })).text;
    expect(forecast).toHaveBeenCalledWith(52.45, 158.19, 2);
    // Справочник мест не спрашивается. База читается ради двух вещей:
    // действующих предупреждений Росгидромета для района точки (#2289) и
    // прогноза Камчатского УГМС по району (29.10) — обе по координате, не по имени.
    for (const [sql] of q.mock.calls as Array<[string]>) expect(sql).toMatch(/FROM external_alerts|FROM ugms_forecasts/);
    expect(q.mock.calls.some(([sql]) => /FROM ugms_forecasts/.test(String(sql)))).toBe(true);
    expect(out).toContain('точка 52.45, 158.19');
    expect(out).toContain('26.09: -1…+9°C');
  });

  it('место из справочника — его координаты', async () => {
    q.mockResolvedValueOnce({ rows: [{ name: 'Вулкан Мутновский', lat: 52.45, lng: 158.19 }] });
    forecast.mockResolvedValueOnce({ ok: true, days: [DAY] });
    const out = (await weatherOutcome({ place: 'Мутновский' })).text;
    expect(forecast).toHaveBeenCalledWith(52.45, 158.19, 3);
    expect(out).toContain('«Вулкан Мутновский»');
  });

  it('места нет — так и сказано, город не подставлен', async () => {
    q.mockResolvedValueOnce({ rows: [] });
    const out = (await weatherOutcome({ place: 'Нигдейка' })).text;
    expect(out).toContain('нет в справочнике');
    expect(forecast).not.toHaveBeenCalled();
  });

  it('прогноз не пришёл — «не смог», а не погода', async () => {
    forecast.mockResolvedValueOnce({ ok: false, reason: 'Open-Meteo HTTP 503' });
    const out = (await weatherOutcome({})).text;
    expect(out).toMatch(/^ПОГОДА НЕДОСТУПНА/);
    expect(out).toContain('Open-Meteo HTTP 503');
  });

  it('схема и описание обещают ровно то, что исполняется', () => {
    const def = TOOL_REGISTRY.get_weather.definition.function;
    expect(Object.keys(def.parameters.properties)).toEqual(['place', 'lat', 'lng', 'days']);
    expect(def.description).not.toMatch(/^Получить текущую погоду в Петропавловске/);
  });
});

const NOW = Date.parse('2026-09-25T06:00:00Z');
const VONA: VonaFeed = { latest: 160, latestIssued: { number: 160, issuedAt: '2026-09-22T03:00:00Z', volcano: 'Шивелуч' }, failed: [], truncated: false, error: null, readAt: '2026-09-25T05:17:10Z' };
const FRESH: VolcanoInput = {
  vona: VONA,
  kvert: [
    { ark: 'a1', place_name: 'Вулкан Ключевской', name: 'Klyuchevskoy', acc: 'orange', ash_height_m: 6000, observed_at: '2026-09-25T01:00:00Z' },
    { ark: 'a2', place_name: 'Вулкан Мутновский', name: 'Mutnovsky', acc: 'green', ash_height_m: null, observed_at: '2026-09-24T20:00:00Z' },
    { ark: null, place_name: null, name: 'Karymsky', acc: 'green', ash_height_m: null, observed_at: '2026-09-24T20:00:00Z' },
  ],
  kfegsDate: '2026-09-24',
  kfegs: [
    { ark: 'a2', place_name: 'Вулкан Мутновский', name: 'Мутновский', name_en: 'Mutnovsky', color: 'yellow', raw: 'Ж', seismicity: 'Сейсмичность выше фона, событий 255.' },
    { ark: 'a1', place_name: 'Вулкан Ключевской', name: 'Ключевской', name_en: 'Klyuchevskoy', color: 'orange', raw: 'О', seismicity: null },
  ],
};

describe('get_volcano_status: две шкалы, победителя нет', () => {
  it('без имени — повышенные по ЛЮБОЙ шкале, обе шкалы в строке', () => {
    const out = composeVolcanoReport(FRESH, undefined, NOW);
    expect(out).toContain('Повышенная активность хотя бы по одной шкале — 2');
    // Мутновский зелёный по KVERT, жёлтый по КФ ЕГС — случай 22.09.
    expect(out).toMatch(/Вулкан Мутновский: КФ ЕГС[^\n]*жёлтый[^\n]*KVERT \(авиация\): зелёный/);
    expect(out).toMatch(/пепел до 6\.0 км/);
    expect(out).not.toContain('Karymsky');
  });

  it('дата сводки в шапке та же, что в строках (приёмка 25.09: шапка убегала на сутки)', () => {
    const out = composeVolcanoReport(FRESH, undefined, NOW);
    expect(out).toContain('КФ ЕГС: сводка за 24.09.2026');
    expect(out).toContain('за 24.09)');
  });

  it('вулкан вне свежей сводки — «в сводке нет», а не «сводки нет»', () => {
    const withKuril: VolcanoInput = {
      ...FRESH,
      kvert: [...FRESH.kvert!, { ark: null, place_name: null, name: 'CHIKURACHKI', acc: 'orange', ash_height_m: null, observed_at: '2026-09-25T01:00:00Z' }],
    };
    const out = composeVolcanoReport(withKuril, undefined, NOW);
    // Имя — по-русски: KVERT присылает латиницей, а словарь знает русское
    // (29.09, tests/unit/volcano-tool-names.test.ts). Смысл прежний: «этого
    // вулкана в сводке нет», а не «сводки нет».
    expect(out).toMatch(/Чикурачки: КФ ЕГС: в сводке этого вулкана нет/);
    expect(out).not.toMatch(/Чикурачки: КФ ЕГС: свежей сводки нет/);
  });

  it('самые опасные первыми', () => {
    const out = composeVolcanoReport(FRESH, undefined, NOW);
    expect(out.indexOf('Ключевской')).toBeLessThan(out.indexOf('Мутновский'));
  });

  it('по имени — этот вулкан по обеим шкалам, в том числе спокойный', () => {
    // Карымский у KVERT записан латиницей и без места в каталоге. До 29.09
    // русский запрос его не находил (имя бралось сырым) и агент слышал «нет в
    // сводках» о вулкане, который KVERT ведёт зелёным. Теперь имя русское, и
    // ответ — про оба источника.
    const out = composeVolcanoReport(FRESH, 'Карымский', NOW);
    expect(out).toContain('Карымский: КФ ЕГС: в сводке этого вулкана нет');
    expect(out).toContain('KVERT (авиация): зелёный');
    expect(out).not.toContain('нет в сводках');
    const kl = composeVolcanoReport(FRESH, 'ключевской', NOW);
    expect(kl).toContain('Вулкан Ключевской: КФ ЕГС');
  });

  it('вулкана нет ни в одной сводке — так и сказано, и это не «спокоен»', () => {
    // Слова про «не значит, что спокоен» остаются за вулканом, которого
    // действительно нигде нет.
    const out = composeVolcanoReport(FRESH, 'Ичинский', NOW);
    expect(out).toContain('нет в сводках');
    expect(out).toContain('НЕ значит, что он спокоен');
  });

  it('устаревшая сводка КФ ЕГС — её цвета не учтены, и «все спокойны» не говорится', () => {
    const stale: VolcanoInput = { ...FRESH, kfegsDate: '2026-09-20' };
    const calm: VolcanoInput = { ...stale, kvert: FRESH.kvert!.filter((k) => k.acc === 'green') };
    const out = composeVolcanoReport(calm, undefined, NOW);
    expect(out).toContain('устарела');
    expect(out).not.toContain('Повышенной активности нет ни по одной шкале');
    expect(out).toContain('это не «все вулканы спокойны»');
  });

  it('источник не прочитан — сказано, какой', () => {
    const out = composeVolcanoReport({ ...FRESH, kvert: null }, undefined, NOW);
    expect(out).toContain('KVERT: не смог прочитать');
    expect(out).toContain('Не все источники проверены');
  });

  it('обе шкалы свежие и зелёные — только тогда «нет ни по одной»', () => {
    const calm: VolcanoInput = {
      vona: VONA,
      kvert: [FRESH.kvert![1]],
      kfegsDate: '2026-09-24',
      kfegs: [{ ...FRESH.kfegs![0], color: 'green' }],
    };
    expect(composeVolcanoReport(calm, undefined, NOW)).toContain('Повышенной активности нет ни по одной шкале');
  });
});

// #2315: «KVERT от 02.10» через шесть дней читался как «данные встали». Дата у
// вулкана — дата выпуска KVERT (код выпускается при изменении), а встал ли НАШ
// опрос, видно только по моменту записи строки синком.
describe('get_volcano_status: момент нашего опроса KVERT (#2315)', () => {
  const polled = (iso: string): VolcanoInput => ({
    ...FRESH,
    kvert: FRESH.kvert!.map((k) => ({ ...k, polled_at: iso })),
  });

  it('свежий опрос назван со временем по Камчатке, и старая дата кода объяснена', () => {
    // 05:17Z — 17:17 по Камчатке (UTC+12).
    const out = composeVolcanoReport(polled('2026-09-25T05:17:00Z'), undefined, NOW);
    expect(out).toContain('опрошен нами 25.09 17:17 по Камчатке');
    expect(out).toContain('KVERT выпускает код при изменении');
    expect(out).not.toContain('опрос KVERT встал');
  });

  it('опрос встал больше 18 часов — так и сказано, «все спокойны» не говорится', () => {
    const stale = polled('2026-09-24T08:00:00Z');
    const out = composeVolcanoReport(stale, undefined, NOW);
    expect(out).toContain('наш опрос KVERT встал — последний 24.09 20:00 по Камчатке');
    expect(out).toContain('Не все источники проверены');
    const calm: VolcanoInput = {
      kvert: [{ ...FRESH.kvert![1], polled_at: '2026-09-24T08:00:00Z' }],
      kfegsDate: '2026-09-24',
      kfegs: [{ ...FRESH.kfegs![0], color: 'green' }],
    };
    expect(composeVolcanoReport(calm, undefined, NOW)).not.toContain('Повышенной активности нет ни по одной шкале');
  });

  it('лента VONA: «код в силе» — только когда бюллетени прочитаны (#4541)', () => {
    const at = '2026-09-25T05:17:00Z';
    const say = (vona: VonaFeed | null | undefined) => composeVolcanoReport({ ...polled(at), vona }, undefined, NOW);
    expect(say(VONA)).toContain('последний бюллетень VONA на ленте KVERT — № 160 от 22.09.2026 (Шивелуч)');
    expect(say(VONA)).toContain('код всё ещё в силе');
    const bad: (VonaFeed | null | undefined)[] = [
      undefined, null,
      { ...VONA, latest: null, latestIssued: null, error: 'лента VONA не ответила' },
      { ...VONA, latestIssued: null, failed: [160] },
      { ...VONA, failed: [159] },
      { ...VONA, truncated: true },
    ];
    for (const b of bad) {
      expect(say(b)).not.toContain('всё ещё в силе');
      expect(say(b)).toContain('код мог смениться');
      expect(say(b)).toContain('Не все источники проверены');
    }
    expect(say(bad[4])).toContain('не прочитаны № 159');
    // Строки переписаны позже (ручной синк из админки) — итог не про них.
    expect(say({ ...VONA, readAt: '2026-09-25T04:00:00Z' })).not.toContain('всё ещё в силе');
  });

  it('момент опроса — по самой свежей строке: вулкан, выпавший из выпуска, его не старит', () => {
    const mixed: VolcanoInput = {
      ...FRESH,
      kvert: [
        { ...FRESH.kvert![0], polled_at: '2026-09-25T05:17:00Z' },
        { ...FRESH.kvert![2], polled_at: '2026-09-10T05:17:00Z' },
      ],
    };
    const out = composeVolcanoReport(mixed, undefined, NOW);
    expect(out).toContain('опрошен нами 25.09 17:17');
    expect(out).not.toContain('опрос KVERT встал');
  });

  it('запрос читает момент записи строки', () => {
    const src = readFileSync(join(process.cwd(), 'lib/kuzmich/volcano-tool.ts'), 'utf8');
    expect(src).toMatch(/vs\.updated_at::text AS polled_at/);
  });
});
