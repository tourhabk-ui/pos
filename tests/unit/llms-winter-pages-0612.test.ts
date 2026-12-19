// @vitest-environment node
/**
 * llms.txt: зимние посадочные в «Основных страницах» (ночной аудит 06.12)
 * и число туров в тексте из того же массива, что и ссылки каталога.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(process.cwd(), 'lib/mcp/llms-full.ts'), 'utf8');

const WINTER_PAGES = [
  '/novyj-god-na-kamchatke',
  '/gornolyzhnye-bazy-kamchatki',
  '/kamchatka-v-yanvare',
] as const;

function navBlock(): string {
  const start = SRC.indexOf('## Основные страницы');
  const end = SRC.indexOf('## AI-ассистент Кузьмич', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return SRC.slice(start, end);
}

describe('llms.txt: зимние посадочные', () => {
  it('в «Основных страницах» есть три зимние посадочные', () => {
    const nav = navBlock();
    expect(nav).toContain('[Новый год на Камчатке](${BASE}/novyj-god-na-kamchatke)');
    expect(nav).toContain('[Горнолыжные базы Камчатки](${BASE}/gornolyzhnye-bazy-kamchatki)');
    expect(nav).toContain('[Камчатка в январе](${BASE}/kamchatka-v-yanvare)');
  });

  it('английский llms-en.txt другой структуры — зимние посадочные туда не дублируем', () => {
    const en = readFileSync(join(process.cwd(), 'lib/mcp/en-layer.ts'), 'utf8');
    for (const path of WINTER_PAGES) {
      expect(en).not.toContain(path);
    }
  });
});

describe('llms.txt: число туров совпадает со ссылками каталога', () => {
  it('в тексте столько же туров, сколько ссылок /catalog/tours/ из той же выборки', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    const rows = [
      {
        id: '1', slug: 'tour-one', title: 'Тур один', base_price: '10000',
        price_unit: 'per_person', season_start: '2026-11-01', season_end: '2026-04-30',
        activity_type: 'snowmobile', operator_name: 'Тест', operator_verified: true,
        nearest_free_date: null, any_day_open: true,
      },
      {
        id: '2', slug: 'tour-two', title: 'Тур два', base_price: '20000',
        price_unit: 'per_person', season_start: '2026-12-01', season_end: '2026-03-31',
        activity_type: 'sightseeing', operator_name: 'Тест', operator_verified: true,
        nearest_free_date: '2026-12-20', any_day_open: false,
      },
    ];
    vi.doMock('@/lib/db-pool', () => ({
      pool: {
        query: vi.fn(async (sql: string) => {
          if (String(sql).includes('FROM operator_tours')) return { rows };
          return { rows: [] };
        }),
      },
    }));
    const { GET } = await import('@/app/llms-full.txt/route');
    const text = await (await GET()).text();
    const links = [...text.matchAll(/https:\/\/vedarai\.ru\/catalog\/tours\/[a-z0-9-]+/g)].map((m) => m[0]);
    const unique = new Set(links);
    expect(unique.size).toBe(rows.length);
    expect(text).toContain('— 2 тура местных операторов');
    expect(text).toContain('В каталоге 2 тура местных операторов');
    expect(text).toContain('https://vedarai.ru/catalog/tours/tour-one');
    expect(text).toContain('https://vedarai.ru/catalog/tours/tour-two');
    for (const path of WINTER_PAGES) {
      expect(text).toContain(`https://vedarai.ru${path}`);
    }
  });
});
