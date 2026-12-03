/**
 * Поведенческий сторож кэша статичных дополнений: гоняем РЕЗУЛЬТАТ
 * настоящего загрузчика (подменённые query/pool) через JSON-круг — так
 * ловится Set/Date в возвращаемом значении и полное имя автора в кэше.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const poolQuery = vi.fn();
vi.mock('@/lib/database', () => ({
  query: (...a: unknown[]) => queryMock(...a),
}));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...a: unknown[]) => poolQuery(...a) },
}));

const loadFeedAuthorSlugs = vi.fn();
vi.mock('@/lib/media/author-feed', async (orig) => ({
  ...(await orig<typeof import('@/lib/media/author-feed')>()),
  loadFeedAuthorSlugs: (...a: unknown[]) => loadFeedAuthorSlugs(...a),
}));

vi.mock('@/lib/parks/route-permit', async (orig) => ({
  ...(await orig<typeof import('@/lib/parks/route-permit')>()),
  routePermitCaseFor: vi.fn(async () => ({ kind: 'none' as const })),
}));

import { authorFeedSlug } from '@/lib/media/author-credit';
import { attributionWithFeed, rightsWithFeed } from '@/lib/places/photo-feed-links';
import { loadPlaceStaticExtrasUncached } from '@/lib/places/place-detail';
import { loadRouteStaticExtrasUncached } from '@/lib/routes/route-detail';

const ALINA = 'Алина Гусакова';
const SLUG = authorFeedSlug(ALINA)!;
const PLACE_FULL = 'Мария Иванова';
const ROUTE_FULL = 'Пётр Сидоров';

/** Set/Map/Date и экземпляры классов в результате загрузчика — в кэш нельзя. */
function jsonUnsafePaths(value: unknown, path = ''): string[] {
  const out: string[] = [];
  if (value instanceof Set) out.push(`${path || '/'}: Set`);
  else if (value instanceof Map) out.push(`${path || '/'}: Map`);
  else if (value instanceof Date) out.push(`${path || '/'}: Date`);
  else if (typeof value === 'function') out.push(`${path || '/'}: function`);
  else if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto && proto !== Object.prototype && proto !== Array.prototype) {
      out.push(`${path || '/'}: class ${value.constructor?.name ?? 'unknown'}`);
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => out.push(...jsonUnsafePaths(v, `${path}[${i}]`)));
    } else {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === undefined) out.push(`${path ? `${path}.` : ''}${k}: undefined`);
        else out.push(...jsonUnsafePaths(v, path ? `${path}.${k}` : k));
      }
    }
  }
  return out;
}

beforeEach(() => {
  queryMock.mockReset();
  poolQuery.mockReset();
  loadFeedAuthorSlugs.mockReset();
  loadFeedAuthorSlugs.mockResolvedValue(new Set([SLUG]));
});

describe('реальный загрузчик места — JSON-круг', () => {
  it('результат без Set/Map/Date; после круга has() работает; полной фамилии нет', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 1, avg: 5 }] };
      if (sql.includes('FROM reviews')) {
        return {
          rows: [{
            id: 'r1',
            rating: 5,
            comment: 'ок',
            created_at: new Date('2026-03-01T00:00:00.000Z'),
            author_name: PLACE_FULL,
          }],
        };
      }
      return { rows: [] };
    });

    const result = await loadPlaceStaticExtrasUncached('pk', 'ark', 53.2, 158.6, true);
    expect(jsonUnsafePaths(result)).toEqual([]);
    expect(Array.isArray(result.feedSlugList)).toBe(true);
    expect(result.feedSlugList).toEqual([SLUG]);
    expect(result.reviews[0]?.authorName).toBe('Мария И.');
    expect(JSON.stringify(result)).not.toContain('Иванова');
    expect(typeof result.reviews[0]?.createdAt).toBe('string');

    const cached = JSON.parse(JSON.stringify(result)) as typeof result;
    expect(jsonUnsafePaths(cached)).toEqual([]);
    const feedSlugs = new Set(cached.feedSlugList);
    expect(feedSlugs.has(SLUG)).toBe(true);
    const hero = { author: ALINA, license: null, licenseUrl: null, sourceUrl: null };
    expect(attributionWithFeed(hero, feedSlugs)?.sourceUrl).toBe('/foto/alina-gusakova');
    expect(rightsWithFeed({ '/x.jpg': ALINA }, {}, feedSlugs)['/x.jpg']?.sourceUrl).toBe('/foto/alina-gusakova');
  });
});

describe('реальный загрузчик маршрута — JSON-круг', () => {
  it('в результате нет полной фамилии и нет Set/Date', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM reviews')) {
        return {
          rows: [{
            id: 'r2',
            rating: 4,
            comment: 'да',
            created_at: new Date('2026-03-02T00:00:00.000Z'),
            author_full_name: ROUTE_FULL,
            author_own_name: null,
          }],
        };
      }
      return { rows: [] };
    });

    const result = await loadRouteStaticExtrasUncached('db', 'id', true, 'Восхождение', 'Парк', 'ark');
    expect(jsonUnsafePaths(result)).toEqual([]);
    expect(result.reviews[0]?.authorName).toBe('Пётр С.');
    expect(JSON.stringify(result)).not.toContain('Сидоров');
    const cached = JSON.parse(JSON.stringify(result)) as typeof result;
    expect(cached.reviews[0]?.authorName).toBe('Пётр С.');
  });
});
