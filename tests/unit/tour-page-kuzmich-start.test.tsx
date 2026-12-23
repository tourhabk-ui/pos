/**
 * Страница тура ведёт в мессенджеры с номером этого тура (05.12).
 *
 * Блок «Спросить Кузьмича» проверен отдельно
 * (tests/unit/kuzmich-start-context-links.test.tsx). Здесь — связка: настоящая
 * карточка тура ставит этот блок и передаёт ему СВОЙ номер. Без этой проверки
 * блок мог бы остаться в файле импортом, а на странице — нет, и сторож по
 * тексту исходника этого бы не заметил (CLAUDE.md §4: судим рендером).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/7',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string }) => React.createElement('img', { src: p.src, alt: p.alt }),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/BookingFormClient', () => ({ default: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));

const { default: TourDetailClient } = await import('@/app/catalog/tours/[id]/_TourDetailClient');

function tour(id: number): React.ComponentProps<typeof TourDetailClient>['tour'] {
  return {
    id, title: 'Восхождение на вулкан Горелый', description: null, short_description: null,
    base_price: '12000', price_old: null, price_unit: 'per_person',
    activity_type: 'hiking', location_type: 'volcano', location_name: null,
    latitude: null, longitude: null, meeting_point: null, pickup_type: null, pickup_details: null,
    cancellation_policy: null, tour_image: null, photos: [],
    max_participants: 10, min_participants: null, duration_hours: '11', duration_type: null,
    multi_day_count: null, difficulty: null, included: null, not_included: null, what_to_bring: null,
    season_start: null, season_end: null, seasonal_only: null, weather_dependent: null,
    rating: null, review_count: 0, operator_name: 'Андрей Запорожец', operator_id: 'p-1',
    operator_contacts: null, operator_photo_credits: null,
  };
}

const startOf = (name: 'Telegram' | 'MAX'): string | null =>
  new URL(screen.getByRole('link', { name }).getAttribute('href') ?? '').searchParams.get('start');

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('карточка тура: мессенджеры Кузьмича открываются с этим туром', () => {
  it.each([7, 88])('тур %d — параметр запуска tour_%d у Telegram и MAX', (id) => {
    render(<TourDetailClient tour={tour(id)} />);
    expect(startOf('Telegram')).toBe(`tour_${id}`);
    expect(startOf('MAX')).toBe(`tour_${id}`);
    // Чат на сайте остаётся главной дорогой блока.
    expect(screen.getByRole('link', { name: 'Чат: спросить Кузьмича' }).getAttribute('href')).toContain('/kuzmich');
  });
});
