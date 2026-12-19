// @vitest-environment node
/**
 * Раздел «Живые данные» в /llms.txt и /llms-en.txt (Сыщик, 05.12).
 *
 * Два сторожа: (1) раздел на месте в обоих файлах и называет все живые
 * страницы, MCP и инструменты; (2) каждая названная цифра расписания всё ещё
 * совпадает с кодом — поменяется период в коде, и тест напомнит поправить
 * текст, а не оставит ИИ-агентам устаревшее обещание.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } }));

import { GET } from '@/app/llms-full.txt/route';
import { GET as GET_EN } from '@/app/llms-en.txt/route';
import { llmsLiveDataEn, llmsLiveDataRu } from '@/lib/mcp/llms-live-data';
import { TOOL_ANNOTATIONS } from '@/lib/mcp/public-tools';

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const BASE = 'https://vedarai.ru';
const LIVE_PATHS = ['/safety', '/safety/incidents', '/svodka', '/weather', '/flights', '/catalog/tours/'];

describe('/llms.txt: раздел «Живые данные»', () => {
  it('на месте, раньше основной навигации, называет страницы, MCP и инструменты', async () => {
    const text = await (await GET()).text();
    const at = text.indexOf('## Живые данные');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(text.indexOf('## Основные страницы'));
    const end = text.indexOf('\n## ', at + 5);
    const section = text.slice(at, end);
    for (const p of LIVE_PATHS) expect(section, p).toContain(`${BASE}${p}`);
    expect(section).toContain('https://vedarai.ru/api/mcp');
    for (const t of ['safety_status', 'get_volcano_status', 'get_weather']) expect(section).toContain(t);
    expect(section).toContain('Статус мест');
  });

  it('без цен, размера группы и обещаний «до секунды»', () => {
    for (const s of [llmsLiveDataRu(BASE), llmsLiveDataEn(BASE)]) {
      expect(s).not.toMatch(/₽|руб|\$|размер групп|group size|до секунды|real[- ]time to the second/i);
    }
  });

  it('говорит, что расписание — не гарантия, и что отказ источника не равен «всё спокойно»', () => {
    const ru = llmsLiveDataRu(BASE);
    expect(ru).toContain('не гарантия');
    expect(ru).toContain('не удалось получить');
    expect(ru).toContain('а не «всё спокойно»');
  });
});

describe('/llms-en.txt: Live data section', () => {
  it('present, names the live pages, MCP and tools', async () => {
    const text = await (await GET_EN()).text();
    const at = text.indexOf('## Live data');
    expect(at).toBeGreaterThan(0);
    const end = text.indexOf('\n## ', at + 5);
    const section = text.slice(at, end);
    for (const p of ['/safety', '/safety/incidents', '/svodka', '/weather', '/flights', '/catalog/tours/']) {
      expect(section, p).toContain(`${BASE}${p}`);
    }
    expect(section).toContain('https://vedarai.ru/api/mcp');
    for (const t of ['safety_status', 'get_volcano_status', 'get_weather']) expect(section).toContain(t);
  });
});

describe('цифры раздела совпадают с кодом', () => {
  it('приём обстановки — раз в 5 минут (workflow и супервизор)', () => {
    expect(src('.github/workflows/cron-safety-ingest.yml')).toContain("cron: '*/5 * * * *'");
    expect(src('start.js')).toMatch(/path: '\/api\/cron\/safety-ingest',\s+everyMin: 5,/);
    expect(src('app/api/cron/safety-ingest/route.ts')).toContain('updateRealTimeStatus()');
    expect(llmsLiveDataRu(BASE)).toContain('раз в 5 минут');
  });

  it('KVERT — раз в 6 часов', () => {
    expect(src('app/api/cron/kvert-acc/route.ts')).toContain('const WINDOW_MIN = 360;');
    expect(src('start.js')).toMatch(/path: '\/api\/cron\/kvert-acc',\s+everyMin: 360,/);
    expect(llmsLiveDataRu(BASE)).toContain('раз в 6 часов');
  });

  it('прогноз Open-Meteo помнится 3 часа', () => {
    expect(src('lib/planner/intelligence.ts')).toContain('const FORECAST_TTL = 3 * 60 * 60 * 1000;');
    expect(llmsLiveDataRu(BASE)).toContain('3 часа');
  });

  it('табло — снимок до 3 минут, METAR — 5 минут, УГМС — раз в час', () => {
    expect(src('lib/flights/pkc-board.ts')).toContain('const BOARD_TTL_MS = 3 * 60 * 1000;');
    expect(src('lib/flights/metar.ts')).toContain('const METAR_TTL_MS = 5 * 60 * 1000;');
    expect(src('start.js')).toMatch(/path: '\/api\/cron\/ugms-forecast',\s+everyMin: 60,/);
    const ru = llmsLiveDataRu(BASE);
    expect(ru).toContain('до 3 минут');
    expect(ru).toContain('METAR аэродрома UHPP (память 5 минут)');
    expect(ru).toContain('опрос раз в час');
  });

  it('USGS — память 5 минут', () => {
    expect(src('lib/services/safety/seismic-feed.ts')).toContain('const USGS_TTL = 5 * 60 * 1000;');
    expect(llmsLiveDataRu(BASE)).toContain('живой запрос USGS (память 5 минут)');
    expect(llmsLiveDataEn(BASE)).toContain('live USGS request (5-minute memory)');
  });

  it('прогноз погоды — на 7 дней', () => {
    expect(src('lib/weather/weather-page.ts')).toContain('export const WEATHER_PAGE_DAYS = 7;');
    expect(llmsLiveDataRu(BASE)).toContain('прогноз Open-Meteo на 7 дней');
    expect(llmsLiveDataEn(BASE)).toContain('Open-Meteo 7-day forecast');
  });

  it('сводка — погода по четырём точкам', () => {
    expect(src('lib/svodka/svodka.ts')).toContain(
      "export const SVODKA_WEATHER_PLACES = ['Авачинский', 'Мутновский', 'Эссо'] as const;",
    );
    expect(src('lib/svodka/svodka.ts')).toContain("{ name: 'Петропавловск-Камчатский'");
    expect(llmsLiveDataRu(BASE)).toContain('по четырём точкам');
    expect(llmsLiveDataEn(BASE)).toContain('Open-Meteo weather for four points');
  });

  it('страницы, названные живыми, рендерятся на запрос', () => {
    for (const p of [
      'app/safety/page.tsx', 'app/svodka/page.tsx', 'app/weather/(list)/page.tsx',
      'app/flights/page.tsx', 'app/safety/incidents/page.tsx', 'app/page.tsx',
    ]) expect(src(p), p).toMatch(/export const dynamic = 'force-dynamic';?/);
  });

  it('названные инструменты MCP существуют', () => {
    for (const t of ['safety_status', 'get_volcano_status', 'get_weather']) {
      expect(Object.keys(TOOL_ANNOTATIONS), t).toContain(t);
    }
  });
});
