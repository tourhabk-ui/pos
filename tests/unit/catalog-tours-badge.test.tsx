// @vitest-environment jsdom
/**
 * Выделение карточек мест и маршрутов с турами (слово владельца 20.12):
 *  - склонение и форматирование широкой («3 тура · от 12 000 ₽») и компактной
 *    («Туры от 12 000 ₽») плашки; без «0 туров», без округления цен;
 *  - PlaceCatalogCard (/places), PlaceCard (/routes?kind=place), RoutePathCard (/routes):
 *    SSR <span>, хвойная кромка, приоритет статуса «Закрыто» (при isOpen === false
 *    плашка туров скрывается);
 *  - has_tours=1 в hasFilters (/places и /routes: canonical на раздел, noindex,follow,
 *    без Offer в JSON-LD);
 *  - SQL PLACE_TOUR_COUNTS_SQL, routeHasToursSql, routeTourPriceLateralSql и queryCatalog
 *    (withToursCount, has_tours=1, sort=with_tours, строго без Tripster);
 *  - чип «● С турами N» и лид «· для N есть туры» в _RoutesPageClient.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';

const queryMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/database', () => ({ query: queryMock }));
vi.mock('@/components/routes/useAnchor', () => ({
  useAnchor: () => ({ anchor: { lat: 53.0195, lng: 158.6505 }, label: 'от Петропавловска', requestGeo: () => {} }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/places',
}));

import PlaceCatalogCard from '@/components/routes/PlaceCatalogCard';
import PlaceCard from '@/components/routes/PlaceCard';
import RoutePathCard from '@/components/routes/RoutePathCard';
import type { RouteItem } from '@/components/routes/RouteCard';
import { formatWideToursBadge, formatCompactToursBadge } from '@/lib/places/place-tours-line';
import { PLACE_TOUR_COUNTS_SQL } from '@/lib/places/place-tours';
import { routeHasToursSql, routeTourPriceLateralSql } from '@/lib/routes/route-tour-price';
import { CatalogQuerySchema, queryCatalog } from '@/lib/routes/catalog-query';

afterEach(() => {
  cleanup();
  queryMock.mockReset();
});

const basePlace = (over: Partial<RouteItem> = {}): RouteItem => ({
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'place',
  urlSlug: 'vulkan-avachinskij',
  category: 'vulkani',
  locationType: 'volcano',
  title: 'Вулкан Авачинский',
  description: '',
  lat: 53.255,
  lng: 158.836,
  difficulty: null,
  durationDays: null,
  hasRealImage: false,
  ...over,
});

const baseRoute = (over: Partial<RouteItem> = {}): RouteItem => ({
  id: '22222222-2222-4222-8222-222222222222',
  kind: 'route',
  urlSlug: 'voshozhdenie-na-avachinskij-vulkan',
  category: 'trekking',
  activityType: 'trekking',
  title: 'Восхождение на Авачинский вулкан',
  description: '',
  lat: 53.255,
  lng: 158.836,
  difficulty: 'medium',
  durationDays: 1,
  hasRealImage: false,
  ...over,
});

describe('форматирование плашки туров (склонение + цена без округления)', () => {
  it('широкая карточка: правильное склонение + «от <цена> ₽» или без цены', () => {
    expect(formatWideToursBadge(1, 12000)).toBe('1 тур · от 12 000 ₽');
    expect(formatWideToursBadge(3, 12500)).toBe('3 тура · от 12 500 ₽');
    expect(formatWideToursBadge(5, 9990)).toBe('5 туров · от 9 990 ₽');
    expect(formatWideToursBadge(11, 15000)).toBe('11 туров · от 15 000 ₽');
    expect(formatWideToursBadge(21, 8000)).toBe('21 тур · от 8 000 ₽');
    expect(formatWideToursBadge(3, null)).toBe('3 тура');
    expect(formatWideToursBadge(1, 0)).toBe('1 тур');
  });

  it('компактная карточка: «Туры от <цена> ₽» или «N тура» без цены', () => {
    expect(formatCompactToursBadge(3, 12000)).toBe('Туры от 12 000 ₽');
    expect(formatCompactToursBadge(1, 7500)).toBe('Туры от 7 500 ₽');
    expect(formatCompactToursBadge(3, null)).toBe('3 тура');
    expect(formatCompactToursBadge(5, undefined)).toBe('5 туров');
  });

  it('0, отрицательные, NaN, null/undefined → null (никогда «0 туров»)', () => {
    for (const n of [0, -2, 1.5, Number.NaN, null, undefined]) {
      expect(formatWideToursBadge(n as number | null | undefined, 10000)).toBeNull();
      expect(formatCompactToursBadge(n as number | null | undefined, 10000)).toBeNull();
    }
  });
});

describe('карточки каталога: выделение, SSR <span>, приоритет закрытия', () => {
  it('PlaceCatalogCard: хвойная кромка, <span> с «3 тура · от 12 000 ₽», без старого серого хвоста', () => {
    const { container } = render(
      <PlaceCatalogCard route={basePlace({ tourCount: 3, placeTours: 3, minTourPrice: 12000 })} />,
    );
    const article = container.querySelector('article')!;
    expect(article.className).toContain('border-l-4');
    expect(article.className).toContain('var(--success)');
    expect(container.querySelector('article p')!.textContent).not.toMatch(/тур/);

    const badge = screen.getByTestId('place-card-tours-badge');
    expect(badge.tagName).toBe('SPAN');
    expect(badge.textContent).toBe('3 тура · от 12 000 ₽');
    expect(badge.textContent).not.toMatch(/Купить|Бронировать|Группа:/);
  });

  it('PlaceCatalogCard: при isOpen === false («Закрыто») плашка туров скрыта, статус закрытия главный', () => {
    const { container } = render(
      <PlaceCatalogCard route={basePlace({ isOpen: false, tourCount: 3, placeTours: 3, minTourPrice: 12000 })} />,
    );
    expect(screen.getByTestId('place-card-closed').textContent).toBe('Закрыто');
    expect(screen.queryByTestId('place-card-tours-badge')).toBeNull();
    expect(container.querySelector('article')!.className).not.toContain('border-l-4');
  });

  it('PlaceCard (/routes?kind=place): компактная плашка «Туры от 12 000 ₽» внизу тела, скрыта при закрытии', () => {
    render(<PlaceCard route={basePlace({ tourCount: 3, placeTours: 3, minTourPrice: 12000 })} />);
    const badge = screen.getByTestId('place-card-tours-badge');
    expect(badge.textContent).toBe('Туры от 12 000 ₽');
    expect(badge.querySelector('span')!.className).toContain('whitespace-nowrap');
    cleanup();

    render(<PlaceCard route={basePlace({ isOpen: false, tourCount: 3, placeTours: 3, minTourPrice: 12000 })} />);
    expect(screen.queryByTestId('place-card-tours-badge')).toBeNull();
  });

  it('RoutePathCard (/routes): компактная плашка «Туры от 15 000 ₽», без «0 туров», скрыта при закрытии', () => {
    const { container } = render(
      <RoutePathCard route={baseRoute({ tourCount: 2, minTourPrice: 15000 })} />,
    );
    const badge = screen.getByTestId('route-card-tours-badge');
    expect(badge.tagName).toBe('SPAN');
    expect(badge.className).toContain('whitespace-nowrap');
    expect(badge.textContent).toBe('Туры от 15 000 ₽');
    expect(container.querySelector('article')!.className).toContain('border-l-4');
    cleanup();

    render(<RoutePathCard route={baseRoute({ tourCount: 0, minTourPrice: null })} />);
    expect(screen.queryByTestId('route-card-tours-badge')).toBeNull();
    cleanup();

    render(<RoutePathCard route={baseRoute({ isOpen: false, tourCount: 2, minTourPrice: 15000 })} />);
    expect(screen.queryByTestId('route-card-tours-badge')).toBeNull();
  });
});

describe('SQL и queryCatalog: operator_tours (без Tripster), has_tours=1, withToursCount', () => {
  it('PLACE_TOUR_COUNTS_SQL считает tours и MIN(ot.base_price) по operator_tours без Tripster', () => {
    expect(PLACE_TOUR_COUNTS_SQL).toContain('COUNT(DISTINCT ot.id)::int AS tours');
    expect(PLACE_TOUR_COUNTS_SQL).toContain('MIN(ot.base_price) FILTER (WHERE ot.base_price > 0) AS min_price');
    expect(PLACE_TOUR_COUNTS_SQL.toLowerCase()).not.toContain('tripster');
  });

  it('routeHasToursSql и routeTourPriceLateralSql читают v_route_marketplace без Tripster', () => {
    const hasSql = routeHasToursSql('ark');
    expect(hasSql).toContain('v_route_marketplace');
    expect(hasSql.toLowerCase()).not.toContain('tripster');

    const latSql = routeTourPriceLateralSql('ark', 'tp');
    expect(latSql).toContain('COUNT(DISTINCT v.tour_id)::int AS all_tours');
    expect(latSql).toContain('MIN(v.tour_price_base) FILTER (WHERE v.tour_price_base > 0) AS any_price_from');
    expect(latSql.toLowerCase()).not.toContain('tripster');
  });

  it('CatalogQuerySchema принимает has_tours=1 и sort=with_tours', () => {
    expect(CatalogQuerySchema.parse({ kind: 'place', has_tours: '1' }).has_tours).toBe('1');
    expect(CatalogQuerySchema.parse({ kind: 'route', sort: 'with_tours' }).sort).toBe('with_tours');
  });

  it('queryCatalog отдаёт withToursCount и фильтрует по has_tours=1', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 386, with_tours: 23 }] });
    const res = await queryCatalog(CatalogQuerySchema.parse({ kind: 'place', sort: 'recommended' }));
    expect(res.meta.total).toBe(386);
    expect(res.meta.withToursCount).toBe(23);

    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 23, with_tours: 23 }] });
    const filtered = await queryCatalog(CatalogQuerySchema.parse({ kind: 'place', has_tours: '1', sort: 'with_tours' }));
    expect(filtered.meta.withToursCount).toBe(23);
    const dataSql = String(queryMock.mock.calls[0][0]);
    expect(dataSql).toContain('EXISTS (');
  });
});

describe('SEO-контракт has_tours=1 на /places и /routes', () => {
  it('has_tours включён в hasFilters (canonical на раздел, noindex,follow), без Offer в JSON-LD', () => {
    for (const file of ['app/places/page.tsx', 'app/routes/(list)/page.tsx']) {
      const src = readFileSync(file, 'utf-8');
      expect(src, file).toMatch(/hasFilters = \[[^\]]*'has_tours'/);
      expect(src, file).not.toContain("'@type': 'Offer'");
    }
    const placesSrc = readFileSync('app/places/page.tsx', 'utf-8');
    expect(placesSrc).toContain('robots: { index: false, follow: true }');
  });
});

describe('_RoutesPageClient: чип «● С турами N» и лид под H1', () => {
  it('показывает чип «С турами N» сразу после «Все места» и живое число в лиде', async () => {
    const { default: RoutesPageClient } = await import('@/app/routes/_RoutesPageClient');
    const initialKey = JSON.stringify({
      kind: 'place', q: '', activityType: '', locationType: '',
      page: 1, sort: 'recommended', difficulty: '', priceRange: '', radius: '', hasTours: false,
    });
    await act(async () => {
      render(
        <RoutesPageClient
          initialItems={[basePlace({ tourCount: 3, placeTours: 3, minTourPrice: 12000 })]}
          initialMeta={{ total: 386, pages: 17, withToursCount: 23 }}
          initialError={false}
          initialKey={initialKey}
          lockedKind="place"
        />,
      );
    });
    const chip = screen.getByTestId('filter-has-tours');
    expect(chip.textContent).toContain('С турами');
    expect(chip.textContent).toContain('23');
    expect(document.body.textContent).toContain('для 23 есть туры');
  });
});
