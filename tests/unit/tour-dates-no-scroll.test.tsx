/**
 * Блок «Ближайшие даты» на странице тура целиком: два экземпляра (телефон /
 * колонка), одна выбранная дата, форма заявки без встроенного календаря.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/62',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
const fetchMock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
vi.stubGlobal('fetch', fetchMock);

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import type { CompactDates } from '@/lib/tours/compact-dates';

afterEach(() => cleanup());

const TOUR = {
  id: 62, slug: 'gorelyy', title: 'Вулкан Горелый', description: 'Подъём к кратеру.', short_description: 'Короткое описание.',
  base_price: '15000', price_old: null, price_unit: 'per_person', activity_type: 'trekking', location_type: 'volcano',
  location_name: 'Горелый', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [],
  duration_hours: '10', duration_type: 'day', multi_day_count: null,
  difficulty: 'medium', included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Край Вулканов',
  operator_id: 'p-1', operator_contacts: null,
};
const DATES: CompactDates = { mode: 'near', dates: ['2026-12-05', '2026-12-06', '2026-12-07'] };
const props = { tour: TOUR, reviews: [], newsChannel: { href: 'https://t.me/x', label: 'Telegram' } as never };

describe('страница тура: выбор даты не двигает страницу', () => {
  it('выбор даты не прокручивает страницу и не закрывает календарь (аудит бронирования 05.12)', async () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    window.scrollTo = spy as never;
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    const details = container.querySelector('#dates details') as HTMLDetailsElement;
    details.open = true;
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-06"]')!); await new Promise((r) => setTimeout(r, 120)); });
    expect(spy).not.toHaveBeenCalled();
    expect(details.open).toBe(true);
    expect(container.querySelector('#booking [data-booking-date]')!.getAttribute('data-booking-date')).toBe('2026-12-06');
  });
});
