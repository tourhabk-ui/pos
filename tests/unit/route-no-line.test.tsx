/**
 * Маршрут без линии: на месте кнопок «GPX» и «Скачать для похода» сказано, почему их нет (#4797).
 * Три исхода (§4.0): линия есть, линии нет, про линию не спрашивали (карточка из старого кэша).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/routes/r1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/dynamic', () => ({ default: () => function Stub() { return null; } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null, EmergencyAction: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/hooks/useSourceTracker', () => ({ useSourceTracker: () => undefined }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/routes' }));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';

const TRACK: [number, number][] = [
  [53.10, 157.50], [53.15, 157.50], [53.20, 157.50], [53.25, 157.50], [53.30, 157.50],
];

function route(over: Partial<RouteDetail>): RouteDetail {
  return {
    id: 'r1', category: 'trekking', locationType: null, activityType: 'hiking',
    title: 'Вулкан Дыгерен — Оленгендэ: зимний', description: '',
    lat: 53.30, lng: 157.50, sourceUrl: null, sourceName: null,
    priceFrom: null, season: null, difficulty: null, durationDays: null, bestMonths: null,
    altitude: null, groupSizeMax: null, dangerLevel: null, equipment: null, kuzmichReview: null,
    photos: null, offers: [], hasRealImage: false, waypointPhotos: null,
    mchsRequired: false, mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null,
    hazards: null, distanceKm: 22.77, elevationGainM: null, elevationLossM: null,
    elevationMinM: null, elevationMaxM: null, surfaceTypes: null, durationHours: null,
    pdfUrl: null, officialPassportUrl: null, passportAgency: null,
    track: TRACK, geometrySource: 'external',
    ...over,
  } as RouteDetail;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (over: Partial<RouteDetail>) =>
  render(<RouteDetailClient id="r1" initialRoute={route(over)} initialRelated={[]} />);
const point = (order: number, lat: number | null, lng: number | null) => ({
  order, placeId: `p${order}`, placeSlug: `mesto-${order}`, placeName: `Точка ${order}`, description: null,
  lat, lng, locationType: null, linkKind: 'waypoint', isPath: true,
}) as unknown as NonNullable<RouteDetail['waypoints']>[number];

describe('маршрут без линии', () => {
  it('линии нет — сказано словами, кнопок навигации нет, блок виден и на телефоне', () => {
    show({ track: null, geometrySource: null, lat: null, lng: null, waypoints: [] });
    const block = screen.getByTestId('route-no-line');
    expect(block.textContent).toContain('Линии этого маршрута на Ведаре нет. Поэтому нет GPX, навигации и карты для похода без связи.');
    expect(block.querySelector('a')).toBeNull();
    expect(block.closest('.hidden')).toBeNull();
    expect(screen.queryByText('Скачать для похода')).toBeNull();
    expect(document.querySelector('a[href*="format=gpx"]')).toBeNull();
  });

  it('точка пути записана — ссылка ведёт к разделу точек на этой же странице', () => {
    show({ track: null, geometrySource: null, waypoints: [point(1, null, null)] });
    expect(screen.getByTestId('route-no-line').querySelector('a')?.getAttribute('href')).toBe('#route-points');
    expect(document.getElementById('route-points')?.textContent).toContain('Точка 1');
  });

  it('линия есть или собрана по двум точкам — кнопки на месте, слов об отсутствии нет', () => {
    show({});
    expect(screen.queryByTestId('route-no-line')).toBeNull();
    expect(screen.getByText('Скачать для похода')).toBeTruthy();
    cleanup();
    show({ track: null, geometrySource: null, waypoints: [point(1, 53.1, 157.5), point(2, 53.2, 157.5)] });
    expect(screen.queryByTestId('route-no-line')).toBeNull();
    expect(screen.getByText('Скачать для похода')).toBeTruthy();
  });

  it('про линию не спрашивали — об отсутствии не говорим', () => {
    show({ track: undefined, geometrySource: undefined, waypoints: [] });
    expect(screen.queryByTestId('route-no-line')).toBeNull();
    expect(screen.queryByText('Скачать для похода')).toBeNull();
  });
});
