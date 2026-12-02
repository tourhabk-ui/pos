/**
 * Статичные дополнения карточек места и маршрута кэшируются; живые данные —
 * нет. Сторож по исходникам: так не забыть и не засунуть свободные даты
 * или тревоги МЧС внутрь unstable_cache.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS } from '@/lib/places/place-detail';
import { ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS } from '@/lib/routes/route-detail';

const ROOT = process.cwd();
const placeSrc = readFileSync(join(ROOT, 'lib/places/place-detail.ts'), 'utf-8');
const routeSrc = readFileSync(join(ROOT, 'lib/routes/route-detail.ts'), 'utf-8');
const cacheSrc = readFileSync(join(ROOT, 'lib/cache/static-extras.ts'), 'utf-8');

describe('кэш статичных частей медленных SEO-страниц', () => {
  it('обёртка зовёт unstable_cache с переданным сроком', () => {
    expect(cacheSrc).toMatch(/unstable_cache\(fn, keyParts, \{ revalidate \}\)/);
  });

  it('срок кэша — 10 минут, как у соседних catalog/related', () => {
    expect(PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS).toBe(600);
    expect(ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS).toBe(600);
  });

  it('место: рядом/отзывы/маршруты в unstable_cache, туры и реалтайм — снаружи', () => {
    expect(placeSrc).toMatch(/cacheStaticExtras\(\s*loadPlaceStaticExtrasUncached/);
    expect(placeSrc).toContain('PLACE_STATIC_EXTRAS_REVALIDATE_SECONDS');

    const extrasFn = placeSrc.slice(
      placeSrc.indexOf('async function loadPlaceStaticExtrasUncached'),
      placeSrc.indexOf('export function loadPlaceStaticExtras'),
    );
    expect(extrasFn).toContain('NEARBY_PLACES_SQL');
    expect(extrasFn).toContain('PLACE_ROUTES_SQL');
    expect(extrasFn).toContain('loadPlaceTourPhotos');
    expect(extrasFn).not.toContain('loadPlaceTours');
    expect(extrasFn).not.toContain('location_real_time_status');
    expect(extrasFn).not.toContain('volcano_status');
    expect(extrasFn).not.toContain('countView');
    expect(extrasFn).not.toContain('nearestFreeDate');

    // Живое остаётся в основном запросе и грузится на каждый запрос.
    expect(placeSrc).toContain('LEFT JOIN location_real_time_status rs');
    expect(placeSrc).toContain('LEFT JOIN volcano_status vs');
    expect(placeSrc).toMatch(/loadPlaceTours\(String\(r\.place_pk\)\)/);
    expect(placeSrc).toMatch(/Promise\.all\(\[\s*loadPlaceTours/);
  });

  it('маршрут: точки и отзывы в кэше, свободные даты и тревоги — снаружи', () => {
    expect(routeSrc).toMatch(/cacheStaticExtras\(\s*loadRouteStaticExtrasUncached/);
    expect(routeSrc).toContain('ROUTE_STATIC_EXTRAS_REVALIDATE_SECONDS');

    const extrasFn = routeSrc.slice(
      routeSrc.indexOf('async function loadRouteStaticExtrasUncached'),
      routeSrc.indexOf('export function loadRouteStaticExtras'),
    );
    expect(extrasFn).toContain('ROUTE_WAYPOINTS_SQL');
    expect(extrasFn).toContain('ROUTE_REVIEWS_SQL');
    expect(extrasFn).toContain('routePermitCaseFor');
    expect(extrasFn).not.toContain('loadNearestFreeDates');
    expect(extrasFn).not.toContain('location_real_time_status');
    expect(extrasFn).not.toContain('countView');
    expect(extrasFn).not.toContain('loadRouteOffers');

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
  });
});
