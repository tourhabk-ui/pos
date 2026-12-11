/**
 * Временный noindex, follow у /catalog с query (07.12): сервер списка не
 * читает searchParams при рендере, поэтому фильтр по виду в первом HTML не
 * отличается от голого каталога. Robots ставит `generateMetadata` страницы
 * (не middleware — это зона §7); сам `CatalogPage` searchParams не ждёт.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_QUERY_ROBOTS, catalogQueryRobotsMeta, hasCatalogQuery } from '@/lib/seo/catalog-query-robots';

vi.mock('@/lib/tours/nearest-free-date', async (orig) => ({
  ...(await orig<typeof import('@/lib/tours/nearest-free-date')>()),
  loadOpenDateYears: async () => [2026, 2027],
}));
vi.mock('@/lib/search', () => ({
  queryMarketplaceToursForPage: async () => null,
  queryCatalogSummaryForPage: async () => null,
}));
vi.mock('@/lib/landings/tours', () => ({ loadPublicTours: async () => [] }));

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('catalogQueryRobotsMeta', () => {
  it('голый /catalog не меняет метаданные', () => {
    expect(catalogQueryRobotsMeta({})).toEqual({});
    expect(catalogQueryRobotsMeta(undefined)).toEqual({});
    expect(hasCatalogQuery({})).toBe(false);
  });

  it('любой query — noindex, follow (не только activity_type)', () => {
    for (const q of [{ activity_type: 'fishing' }, { sort: 'price' }, { utm_source: 'home' }, { x: '' }, { a: ['1', '2'] }]) {
      expect(catalogQueryRobotsMeta(q)).toEqual({ robots: CATALOG_QUERY_ROBOTS });
    }
    expect(CATALOG_QUERY_ROBOTS).toEqual({ index: false, follow: true });
  });
});

describe('generateMetadata страницы /catalog', () => {
  let generateMetadata: (a: { searchParams: Promise<Record<string, string | string[] | undefined>> }) => Promise<Record<string, any>>;
  beforeAll(async () => {
    generateMetadata = (await import('@/app/catalog/(list)/page')).generateMetadata as typeof generateMetadata;
  });

  it('голый /catalog: robots не задан (индексируется), title/description/canonical прежние', async () => {
    const m = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(m.robots).toBeUndefined();
    expect(m.title).toBe('Туры на Камчатку от местных операторов: даты и заявка');
    expect(m.description).toMatch(/^Туры на Камчатку от местных операторов: вулканы, рыбалка, медведи, источники\./);
    expect(m.alternates.canonical).toBe('https://vedarai.ru/catalog');
  });

  it('вызов без аргументов (другие тесты и код зовут generateMetadata() так) — как голый каталог', async () => {
    const m = await (generateMetadata as unknown as () => Promise<Record<string, any>>)();
    expect(m.robots).toBeUndefined();
    expect(m.title).toBe('Туры на Камчатку от местных операторов: даты и заявка');
  });

  it('/catalog?activity_type=fishing: noindex, follow; title, description и canonical те же', async () => {
    const bare = await generateMetadata({ searchParams: Promise.resolve({}) });
    const q = await generateMetadata({ searchParams: Promise.resolve({ activity_type: 'fishing' }) });
    expect(q.robots).toEqual({ index: false, follow: true });
    expect(q.title).toBe(bare.title);
    expect(q.description).toBe(bare.description);
    expect(q.alternates.canonical).toBe(bare.alternates.canonical);
  });
});

describe('рамки правки', () => {
  it('middleware не знает о /catalog (зона §7 не тронута)', () => {
    const mw = read('middleware.ts');
    expect(mw).not.toMatch(/catalog-query-robots|catalogQueryRobots/);
    expect(mw).not.toMatch(/X-Robots-Tag/);
  });
});
