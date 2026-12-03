/**
 * Статичные дополнения карточек места и маршрута кэшируются; живые данные —
 * нет. Сторож по исходникам: так не забыть и не засунуть свободные даты,
 * тревоги МЧС или статус парка (открыт/закрыт) внутрь unstable_cache.
 * Отдельно — JSON-круг: так ловится Set в кэше, из-за которого карточка
 * места падала бы на .has после попадания в кэш.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { authorFeedSlug } from '@/lib/media/author-credit';
import { asCachedJson } from '@/lib/cache/static-extras';
import { approvedRouteLines, type ApprovedRouteCase } from '@/lib/parks/approved-routes-words';
import { attributionWithFeed, rightsWithFeed } from '@/lib/places/photo-feed-links';
import { PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS } from '@/lib/places/place-detail';
import { ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS } from '@/lib/routes/route-detail';

const ROOT = process.cwd();
const placeSrc = readFileSync(join(ROOT, 'lib/places/place-detail.ts'), 'utf-8');
const routeSrc = readFileSync(join(ROOT, 'lib/routes/route-detail.ts'), 'utf-8');
const cacheSrc = readFileSync(join(ROOT, 'lib/cache/static-extras.ts'), 'utf-8');

const ALINA = 'Алина Гусакова';

/** Пути, которые JSON-круг не переживёт в исходном виде. Date допустим: после круга это строка, потребители читают её как строку. */
function jsonUnsafePaths(value: unknown, path = ''): string[] {
  const out: string[] = [];
  if (value instanceof Set) out.push(`${path || '/'}: Set`);
  else if (value instanceof Map) out.push(`${path || '/'}: Map`);
  else if (typeof value === 'function') out.push(`${path || '/'}: function`);
  else if (value !== null && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value)) {
    const proto = Object.getPrototypeOf(value);
    if (proto && proto !== Object.prototype) {
      out.push(`${path || '/'}: class ${value.constructor?.name ?? 'unknown'}`);
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) out.push(`${path ? `${path}.` : ''}${k}: undefined`);
      else out.push(...jsonUnsafePaths(v, path ? `${path}.${k}` : k));
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => out.push(...jsonUnsafePaths(v, `${path}[${i}]`)));
  }
  return out;
}

describe('кэш статичных частей медленных SEO-страниц', () => {
  it('обёртка зовёт unstable_cache с переданным сроком и JSON-кругом', () => {
    expect(cacheSrc).toContain('export function asCachedJson');
    expect(cacheSrc).toMatch(/unstable_cache\(run, keyParts, \{ revalidate \}\)/);
    expect(cacheSrc).toContain('asCachedJson(await fn(...args))');
  });

  it('срок кэша — 10 минут, как у соседних catalog/related', () => {
    expect(PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS).toBe(600);
    expect(ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS).toBe(600);
  });

  it('место: рядом/отзывы/маршруты в unstable_cache, туры и реалтайм — снаружи', () => {
    expect(placeSrc).toMatch(/cacheStaticExtras\(\s*loadPlaceStaticExtrasUncached/);
    expect(placeSrc).toContain('PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS');
    expect(placeSrc).toContain('place-static-extras-v3');

    const extrasFn = placeSrc.slice(
      placeSrc.indexOf('async function loadPlaceStaticExtrasUncached'),
      placeSrc.indexOf('export function loadPlaceStaticExtras'),
    );
    expect(extrasFn).toContain('NEARBY_PLACES_SQL');
    expect(extrasFn).toContain('PLACE_ROUTES_SQL');
    expect(extrasFn).toContain('loadPlaceTourPhotos');
    expect(extrasFn).toContain('feedSlugList');
    expect(extrasFn).toContain('publicReviewerName');
    expect(extrasFn).not.toMatch(/new\s+Set\s*[<(]/);
    expect(extrasFn).not.toContain('loadPlaceTours');
    expect(extrasFn).not.toContain('location_real_time_status');
    expect(extrasFn).not.toContain('volcano_status');
    expect(extrasFn).not.toContain('countView');
    expect(extrasFn).not.toContain('nearestFreeDate');

    expect(placeSrc).toContain('LEFT JOIN location_real_time_status rs');
    expect(placeSrc).toContain('LEFT JOIN volcano_status vs');
    expect(placeSrc).toMatch(/loadPlaceTours\(String\(r\.place_pk\)\)/);
    expect(placeSrc).toMatch(/Promise\.all\(\[\s*loadPlaceTours/);
    expect(placeSrc).toContain('const feedSlugs = new Set(feedSlugList)');
    const afterCacheFn = placeSrc.slice(placeSrc.indexOf('export function loadPlaceStaticExtras'));
    expect(afterCacheFn).toContain('const feedSlugs = new Set(feedSlugList)');
  });

  it('маршрут: точки, отзывы и permit в кэше; даты, тревоги и статус парка — снаружи', () => {
    expect(routeSrc).toMatch(/cacheStaticExtras\(\s*loadRouteStaticExtrasUncached/);
    expect(routeSrc).toContain('ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS');
    expect(routeSrc).toContain('route-static-extras-v3');

    const extrasFn = routeSrc.slice(
      routeSrc.indexOf('async function loadRouteStaticExtrasUncached'),
      routeSrc.indexOf('export function loadRouteStaticExtras'),
    );
    expect(extrasFn).toContain('ROUTE_WAYPOINTS_SQL');
    expect(extrasFn).toContain('ROUTE_REVIEWS_SQL');
    expect(extrasFn).toContain('routePermitCaseFor');
    expect(extrasFn).toContain('publicReviewerName');
    expect(extrasFn).not.toMatch(/new\s+Set\s*[<(]/);
    expect(extrasFn).not.toContain('loadNearestFreeDates');
    expect(extrasFn).not.toContain('location_real_time_status');
    expect(extrasFn).not.toContain('countView');
    expect(extrasFn).not.toContain('loadRouteOffers');
    expect(extrasFn).not.toContain('approvedRouteCaseFor');
    expect(extrasFn).not.toContain('park_route_status');
    expect(extrasFn).not.toMatch(/\bstatus_read_on\b/);
    expect(extrasFn).not.toMatch(/status:\s*r\.status/);

    const offersFn = routeSrc.slice(
      routeSrc.indexOf('async function loadRouteOffers'),
      routeSrc.indexOf('async function loadRouteOperational'),
    );
    expect(offersFn).toContain('loadNearestFreeDates');
    expect(offersFn).not.toContain('unstable_cache');

    const liveFn = routeSrc.slice(
      routeSrc.indexOf('async function loadRouteOperational'),
      routeSrc.indexOf('async function loadRouteStaticExtrasUncached'),
    );
    expect(liveFn).toContain('location_real_time_status');
    expect(liveFn).not.toContain('unstable_cache');

    expect(routeSrc).toMatch(/Promise\.all\(\[\s*loadRouteOffers/);
    expect(routeSrc).toMatch(/approvedRouteCaseFor\(\s*routeDbId/);
    const allBlock = routeSrc.slice(routeSrc.indexOf('const [offers, operational, extras, approvedRoute]'));
    expect(allBlock).toContain('approvedRouteCaseFor');
    expect(allBlock.indexOf('approvedRouteCaseFor')).toBeGreaterThan(-1);
  });
});

describe('JSON-круг кэшируемых дополнений — как при попадании в кэш', () => {
  it('слаги ленты хранятся массивом: после круга attributionWithFeed и rightsWithFeed не падают на .has', () => {
    const slug = authorFeedSlug(ALINA)!;
    const stored = asCachedJson({
      feedSlugList: [...new Set([slug])],
      reviews: [{ id: '1', rating: 5, comment: 'ok', createdAt: '2026-01-01T00:00:00.000Z', authorName: 'Анна Б.' }],
      tourShots: [{ url: '/img/a.jpg', author: ALINA }],
    });
    expect(jsonUnsafePaths({ feedSlugList: [...new Set([slug])] })).toEqual([]);
    expect(stored.feedSlugList).toEqual([slug]);
    expect(Array.isArray(stored.feedSlugList)).toBe(true);
    expect(stored.reviews[0].authorName).toBe('Анна Б.');

    const feedSlugs = new Set(stored.feedSlugList);
    const hero = { author: ALINA, license: null, licenseUrl: null, sourceUrl: null };
    expect(() => attributionWithFeed(hero, feedSlugs)).not.toThrow();
    expect(attributionWithFeed(hero, feedSlugs)?.sourceUrl).toBe('/foto/alina-gusakova');
    expect(() => rightsWithFeed({ '/img/a.jpg': ALINA }, {}, feedSlugs)).not.toThrow();
    expect(rightsWithFeed({ '/img/a.jpg': ALINA }, {}, feedSlugs)['/img/a.jpg']?.sourceUrl).toBe('/foto/alina-gusakova');
  });

  it('если в кэш положить Set, после круга это {} и .has падает — сторож формы', () => {
    const bad = asCachedJson({ feedSlugs: new Set([authorFeedSlug(ALINA)!]) });
    expect(bad.feedSlugs).toEqual({});
    const hero = { author: ALINA, license: null, licenseUrl: null, sourceUrl: null };
    expect(() => attributionWithFeed(hero, bad.feedSlugs as unknown as Set<string>)).toThrow();
  });

  it('кэшируемые значения места/маршрута (форма загрузчика) без Set/Map/классов', () => {
    const placeExtras = asCachedJson({
      nearby: [{ id: 'p', slug: 'x', name: 'Сопка', location_type: null, lat: '53.1', lng: '158.6', distance_km: 1.2, thumb_url: null, photo_url: null }],
      reviews: [{ id: '1', rating: 5, comment: null, createdAt: '2026-01-02T00:00:00.000Z', authorName: 'Иван П.' }],
      reviewsSummary: { total: 1, avg: 5 },
      routes: [],
      feedSlugList: ['alina-gusakova'],
      tourShots: [],
    });
    const routeExtras = asCachedJson({
      permitCase: { kind: 'none' },
      waypoints: [],
      waypointPhotos: null,
      tourPhotos: [],
      reviews: [{ id: '2', rating: 4, comment: 'да', createdAt: '2026-01-03T00:00:00.000Z', authorName: 'Мария И.' }],
    });
    expect(jsonUnsafePaths(placeExtras)).toEqual([]);
    expect(jsonUnsafePaths(routeExtras)).toEqual([]);
    expect('approvedRoute' in routeExtras).toBe(false);
    expect(placeExtras.feedSlugList).toEqual(['alina-gusakova']);
    expect(placeExtras.reviews[0].authorName).toBe('Иван П.');
  });

  it('статус парка не из кэша: после круга без статуса строки не утверждают «закрыт»', () => {
    const live: ApprovedRouteCase = {
      kind: 'linked',
      variants: [{
        parkName: 'Вилючинский', title: 'Восхождение', season: 'summer', period: 'июнь-октябрь',
        movement: 'пешком', passportUrls: [], trackUrl: null, sourceUrl: 'https://example.com',
        readOn: '2026-11-20', status: 'closed', statusReadOn: '2026-11-21',
      }],
    };
    const cached = asCachedJson({ permitCase: { kind: 'none' }, waypoints: [] });
    expect('status' in cached).toBe(false);
    const lines = approvedRouteLines(live);
    expect(lines.join(' ')).toMatch(/закрыт/);
    // Если бы статус закэшировали, устаревшее «закрыт» пережило бы JSON-круг —
    // поэтому живой статус сюда не кладём.
    expect(JSON.stringify(cached)).not.toMatch(/"status"\s*:\s*"closed"/);
  });
});
