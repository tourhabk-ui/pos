import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/booking/TourPaymentModal', () => ({ default: () => null }));

import CalendarClient from '@/app/calendar/_CalendarClient';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('календарь: карточка тура', () => {
  it('одна подпись о наличии мест рядом с длительностью, оператор слева, оценка справа', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T12:00:00'));
    const levels = ['many', 'available', 'low', 'none'];
    const tours = levels.map((availabilityLevel, i) => ({
      tourId: i + 1, title: 'Тур ' + (i + 1), description: null, activityType: 'fishing', activityLabel: 'Рыбалка',
      locationName: null, price: 3500, priceUnit: 'per_person', durationHours: 24, durationType: null,
      availabilityLevel, freeSlots: 87, maxParticipants: 93, weatherStatus: 'ok',
      operator: {
        id: 'p1', name: 'Очень длинное название туристической компании на Камчатке',
        verified: true, rating: 5, reviewCount: 2, slug: null, isPublic: null,
      },
    }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true, status: 200,
      json: async () => url.startsWith('/api/availability/day')
        ? { success: true, tours }
        : { success: true, days: [{ date: '2027-01-02', tourCount: 4, priceFrom: 3500, activities: ['fishing'], operators: 1 }], activities: [] },
    })));
    render(<CalendarClient />);
    await screen.findByText('Тур 1');
    levels.forEach((level, i) => {
      const card = screen.getByText('Тур ' + (i + 1)).closest('.ds-card') as HTMLElement;
      const meta = card.querySelector('[data-calendar-meta]') as HTMLElement;
      expect(meta.textContent).toBe(level === 'none' ? '24 чНет мест' : '24 чЕсть места');
      expect(meta.className).toContain('flex-nowrap');
      expect(meta.className).toContain('whitespace-nowrap');
      expect(card.textContent).not.toMatch(/Много мест|Мало мест|87|93/);
      const row = card.querySelector('[data-calendar-operator]') as HTMLElement;
      expect(row.firstElementChild?.textContent).toBe(tours[i].operator.name);
      const rating = row.querySelector('[data-calendar-rating]') as HTMLElement;
      expect(rating.textContent).toBe('5.0· 2 отзыва');
      expect(rating.style.whiteSpace).toBe('nowrap');
      expect(row.textContent).not.toContain('мест');
      expect(row.querySelector('.lucide-check-circle, .lucide-circle-check')).toBeNull();
      expect(row.querySelectorAll('svg')).toHaveLength(1);
    });
  });
});
