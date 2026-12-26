/**
 * Экран списка туров: оператор видит число туров без маршрута и ссылку
 * на привязку (#4678). «Не смогли проверить» не рисуется как «нет маршрута».
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, act, within } from '@testing-library/react';
import React from 'react';
import { TourMapReadinessSummary } from '@/components/operator/TourMapReadiness';
import type { TourMapReadinessReport } from '@/lib/routes/route-card-status';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/hub/operator/tours',
  useParams: () => ({}),
}));

import ToursManagementClient from '@/app/hub/operator/tours/_ToursManagementClient';

afterEach(cleanup);

const report = (over: Partial<TourMapReadinessReport>): TourMapReadinessReport => ({
  on_map: 0,
  route_without_line: 0,
  no_route: 0,
  unknown: 0,
  checked: true,
  problems: [],
  ...over,
});

describe('сводка готовности к карте', () => {
  it('называет число туров без маршрута', () => {
    render(<TourMapReadinessSummary report={report({ no_route: 72, route_without_line: 4, on_map: 1 })} />);
    const summary = screen.getByTestId('map-readiness-summary');
    expect(summary).toHaveTextContent('Без маршрута: 72 из 77');
    expect(summary).toHaveTextContent('Маршрут без линии: 4');
  });

  it('отказ проверки не называется «нет маршрута»', () => {
    render(<TourMapReadinessSummary report={report({ checked: false, unknown: 77 })} />);
    const summary = screen.getByTestId('map-readiness-summary');
    expect(summary).toHaveTextContent('Не смогли проверить');
    expect(summary).not.toHaveTextContent('Без маршрута');
    expect(summary).not.toHaveTextContent('Нет маршрута');
  });
});

describe('список туров кабинета', () => {
  it('у тура без маршрута — причина и ссылка на привязку', async () => {
    const tours = [{
      id: '41',
      title: 'Сплав без линии',
      activity_type: 'rafting',
      location_name: null,
      base_price: '9000',
      max_participants: 8,
      duration_hours: 6,
      difficulty: 'easy',
      is_active: true,
      is_published: true,
      on_storefront: true,
      map_readiness: 'no_route' as const,
      tour_image: null,
      photos: null,
      rating: null,
      review_count: 0,
      total_bookings: '0',
      total_revenue: '0',
      created_at: '2026-12-01T00:00:00Z',
      available_slots: null,
      next_available_date: null,
    }];
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      success: true,
      data: tours,
      pagination: { total: 77 },
      map_readiness: report({ no_route: 72, route_without_line: 4, on_map: 1 }),
    }), { status: 200 }))) as unknown as typeof fetch;

    render(<ToursManagementClient />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(screen.getByTestId('map-readiness-summary')).toHaveTextContent('Без маршрута: 72 из 77');
    const card = screen.getByRole('article', { name: 'Сплав без линии' });
    expect(within(card).getByText('Нет маршрута')).toHaveClass('ds-badge');
    const link = within(card).getByRole('link', { name: 'Привязать маршрут' });
    expect(link).toHaveAttribute('href', '/hub/operator/tours/41#route');
  });

  it('unknown на карточке — «не смогли проверить», не «нет маршрута»', async () => {
    const tours = [{
      id: '7',
      title: 'Тур без ответа базы',
      activity_type: null,
      location_name: null,
      base_price: '1000',
      max_participants: null,
      duration_hours: null,
      difficulty: null,
      is_active: true,
      is_published: false,
      on_storefront: false,
      map_readiness: 'unknown' as const,
      tour_image: null,
      photos: null,
      rating: null,
      review_count: 0,
      total_bookings: '0',
      total_revenue: '0',
      created_at: '2026-12-01T00:00:00Z',
      available_slots: null,
      next_available_date: null,
    }];
    globalThis.fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      success: true,
      data: tours,
      pagination: { total: 1 },
      map_readiness: report({ checked: false, unknown: 1 }),
    }), { status: 200 }))) as unknown as typeof fetch;

    render(<ToursManagementClient />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    const card = screen.getByRole('article', { name: 'Тур без ответа базы' });
    expect(within(card).getByText('Не смогли проверить')).toBeTruthy();
    expect(within(card).queryByText('Нет маршрута')).toBeNull();
    expect(screen.getByTestId('map-readiness-summary')).not.toHaveTextContent('Без маршрута');
  });
});
