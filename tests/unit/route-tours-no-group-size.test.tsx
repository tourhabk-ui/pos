// @vitest-environment jsdom
/**
 * Список туров на странице маршрута не показывает размер группы и число мест.
 * В публичные данные (SSR, API, офлайн-кэш) эти числа тоже не попадают.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

const modal = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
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
vi.mock('@/components/booking/TourPaymentModal', () => ({
  default: (p: Record<string, unknown>) => { modal.props.push(p); return null; },
}));

import RouteDetailClient, { type RouteDetail } from '@/app/routes/[id]/_RouteDetailClient';
import { publicRouteDetail } from '@/lib/routes/public-route-detail';
import { sortRouteOffers } from '@/lib/routes/route-offer-sort';

const offer = (tourId: number, over: Record<string, unknown>) => ({
  tourId, tourSlug: null, tourName: `Тур ${tourId}`, shortDesc: null, priceBase: 9000, priceOld: null, priceUnit: 'per_person',
  durationHours: 8, durationType: 'single_day', multiDayCount: null, difficulty: null, maxGroupSize: 10, minGroupSize: 1,
  groupSizeUnlimited: false, rating: null, reviewCount: null, included: [], seasonStart: null, seasonEnd: null,
  operator: { id: `p${tourId}`, name: `Компания ${tourId}`, slug: null, isPublic: null, rating: null, reviewCount: null, verified: false },
  tourImage: null, operatorHeroImage: null, nextDeparture: '2027-07-18', nextSlots: null, nextVedarSeats: null, datesState: 'ok',
  ...over,
});
const route = (offers: unknown[]): RouteDetail => ({
  id: 'r1', category: 'trekking', locationType: null, activityType: 'boat', title: 'Бухты', description: '',
  lat: null, lng: null, sourceUrl: null, sourceName: null, priceFrom: null, season: null, difficulty: null,
  durationDays: null, bestMonths: null, altitude: null, groupSizeMax: null, dangerLevel: null, equipment: null,
  kuzmichReview: null, photos: null, offers, hasRealImage: false, waypointPhotos: null, mchsRequired: false,
  mchsPhone: null, parkName: null, parkSlug: null, parkApprovalUrl: null, hazards: null, distanceKm: null,
  distanceNote: null, elevationGainM: null, elevationLossM: null, elevationMinM: null, elevationMaxM: null,
  surfaceTypes: null, durationHours: null, pdfUrl: null, officialPassportUrl: null, passportAgency: null,
} as unknown as RouteDetail);

const offers = () => [
  offer(1, { maxGroupSize: 8, minGroupSize: 1, nextSlots: 2 }),
  offer(2, { maxGroupSize: 15, minGroupSize: 1, nextSlots: 9 }),
  offer(3, { maxGroupSize: 12, minGroupSize: 5, nextSlots: 9 }),
];

function legacy(): RouteDetail {
  return { ...route(offers()), groupSizeMax: 20 };
}

beforeEach(() => {
  modal.props = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function checkCards(htmlOrCards: Element[]) {
  expect(htmlOrCards.length).toBeGreaterThanOrEqual(3);
  const text = htmlOrCards.map((c) => c.textContent ?? '').join(' | ');
  for (const name of ['Тур 1', 'Тур 2', 'Тур 3']) expect(text).toContain(name);
  for (const c of htmlOrCards) {
    const t = c.textContent ?? '';
    expect(t).not.toMatch(/до\s*\d+/i);
    expect(t).not.toMatch(/5\s*[–-]\s*12/);
    expect(t).not.toMatch(/\d+\s*мест/i);
    expect(t).not.toContain('не ограничена');
    expect(t).toMatch(/9\s*000\s*₽/);
  }
}

describe('список туров маршрута без размера группы', () => {
  it('в браузере нет «до N», диапазонов группы и числа мест; цена и кнопка заявки остаются', () => {
    const { container } = render(<RouteDetailClient id="r1" initialRoute={legacy()} initialRelated={[]} />);
    checkCards(Array.from(container.querySelectorAll('[data-offer-card]')));
    fireEvent.click(screen.getAllByRole('button', { name: 'Отправить заявку' })[0]!);
    expect(modal.props.length).toBeGreaterThan(0);
    expect(modal.props.at(-1)).not.toHaveProperty('maxGroupSize');
    expect(modal.props.at(-1)).not.toHaveProperty('groupSizeUnlimited');
  });

  it('серверная разметка тоже не содержит размера группы', () => {
    const html = renderToString(<RouteDetailClient id="r1" initialRoute={publicRouteDetail(legacy())} initialRelated={[]} />);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    checkCards(Array.from(doc.querySelectorAll('[data-offer-card]')));
    expect(doc.body.textContent).toContain('мало мест');
  });

  it('неограниченная группа тоже не подписывается на карточке', () => {
    const data = route([offer(1, { maxGroupSize: 12, groupSizeUnlimited: true })]);
    const { container } = render(<RouteDetailClient id="r1" initialRoute={data} initialRelated={[]} />);
    const cards = Array.from(container.querySelectorAll('[data-offer-card]'));
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) expect(c.textContent).not.toContain('не ограничена');
  });

  it('публичные данные не содержат чисел, сохраняют сортировку и не меняют серверный объект', () => {
    const source = legacy();
    const before = JSON.stringify(source);
    const pub = publicRouteDetail(source);
    const json = JSON.stringify(pub);
    for (const key of ['maxGroupSize', 'minGroupSize', 'groupSizeUnlimited', 'groupSizeMax', 'nextSlots']) {
      expect(json).not.toContain('"' + key + '"');
    }
    expect(JSON.stringify(source)).toBe(before);
    expect(sortRouteOffers(pub.offers, 'slots').map((o) => o.tourId)).toEqual([2, 3, 1]);
    expect(pub.offers.map((o) => o.lowAvailability)).toEqual([true, false, false]);
    expect(publicRouteDetail(pub)).toEqual(pub);
  });
});
