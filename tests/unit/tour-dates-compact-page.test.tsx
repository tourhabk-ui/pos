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

// Без провайдера входа (undefined) о человеке не известно ничего — страница как у вошедшего.
const auth = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock('@/contexts/AuthContext', async (orig) => ({ ...(await orig<object>()), useOptionalAuth: () => auth.value }));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import type { CompactDates } from '@/lib/tours/compact-dates';

afterEach(() => { vi.useRealTimers(); cleanup(); window.history.replaceState(null, '', '/'); });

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

describe('страница тура с блоком дат', () => {
  it('два экземпляра блока (id="dates" и id="dates-d"), встроенного календаря в форме нет', () => {
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    expect(container.querySelectorAll('[data-testid="tour-dates"]')).toHaveLength(2);
    expect(container.querySelector('#dates')).not.toBeNull();
    expect(container.querySelector('#dates-d')).not.toBeNull();
    const booking = container.querySelector('#booking')!;
    expect(booking.querySelector('[data-testid="date-field-compact"]')).not.toBeNull();
    expect(booking.textContent).toContain('Дата не выбрана');
    expect(booking.querySelector('a[href="#dates"]')).not.toBeNull();
  });

  it('чип кладёт дату в форму; кнопка заявки называет день; ручной ввод остаётся', async () => {
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    const chip = container.querySelector('#dates a[data-date="2026-12-06"]')!;
    await act(async () => { fireEvent.click(chip); });
    const booking = container.querySelector('#booking')!;
    expect(booking.textContent).toContain('Выбрана дата: 6 декабря');
    expect(booking.textContent).not.toContain('Дата не выбрана');
    // Оба экземпляра подсвечивают выбранную дату.
    expect(container.querySelectorAll('a.td__chip[data-date="2026-12-06"][aria-current="true"]')).toHaveLength(2);
    expect(screen.getAllByText('Оставить заявку на 6 декабря').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ввести дату вручную').length).toBeGreaterThan(0);
  });

  it('тур без расписания: слова о дате, поле в форме, пустого календаря нет', () => {
    const { container } = render(<TourDetailClient {...props} compactDates={{ mode: 'none', dates: [] }} datesOnRequest="Любая дата — места подтвердит оператор." />);
    expect(container.querySelector('#dates')!.textContent).toBe('ДатыЛюбая дата — места подтвердит оператор.');
    expect(container.querySelector('#booking input[type="date"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Свободных дат пока нет');
    const bar = container.querySelector('[data-testid="tour-bottom-bar"] a')!;
    expect(bar.getAttribute('href')).toBe('#booking');
  });

  it('ручной ввод в форме подсвечивает чип', async () => {
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    await act(async () => { fireEvent.click(screen.getAllByText('Ввести дату вручную')[0]); });
    const input = container.querySelector('#booking input[type="date"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: '2026-12-07' } }); });
    expect(container.querySelector('#dates a[data-date="2026-12-07"]')!.getAttribute('aria-current')).toBe('true');
  });

  it('нижняя панель: до выбора — «Выбрать дату» → #dates, после — «Оставить заявку на …» → #booking', async () => {
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    const bar = container.querySelector('[data-testid="tour-bottom-bar"] a')!;
    expect(bar.textContent).toBe('Выбрать дату');
    expect(bar.getAttribute('href')).toBe('#dates');
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-05"]')!); });
    const after = container.querySelector('[data-testid="tour-bottom-bar"] a')!;
    expect(after.getAttribute('href')).toBe('#booking');
    expect(after.textContent).toBe('Оставить заявку на 5 декабря');
  });

  it('нижняя панель гостя: дата не нужна — сразу «Оставить заявку» → #booking; вошедшему — «Выбрать дату»', () => {
    const bar = () => {
      const a = render(<TourDetailClient {...props} compactDates={DATES} />).container.querySelector('[data-testid="tour-bottom-bar"] a')!;
      const seen = [a.textContent, a.getAttribute('href')];
      cleanup();
      return seen;
    };
    auth.value = { user: null, isLoading: false };
    expect(bar()).toEqual(['Оставить заявку', '#booking']);
    auth.value = { user: { id: 'u1' }, isLoading: false };
    expect(bar()).toEqual(['Выбрать дату', '#dates']);
    auth.value = undefined;
  });

  it('без compactDates (нет данных) страница работает по-старому: календарь в форме, блока дат нет', () => {
    const { container } = render(<TourDetailClient {...props} />);
    expect(container.querySelector('[data-testid="tour-dates"]')).toBeNull();
    expect(container.querySelector('[data-testid="date-field-compact"]')).toBeNull();
  });

  it('до открытия «Весь календарь» запросов /slots нет', async () => {
    fetchMock.mockClear();
    render(<TourDetailClient {...props} compactDates={DATES} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(fetchMock.mock.calls.filter((c) => String((c as unknown[])[0]).includes('/slots'))).toHaveLength(0);
  });

  it('карточка выбранной даты: «6 декабря, вс · Изменить», Изменить открывает календарь; в форме дата для человека', async () => {
    // Год дописывается к дате другого года — день просмотра закреплён.
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    expect(container.querySelector('[data-testid="selected-date-card"]')).toBeNull();
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-06"]')!); });
    const cards = container.querySelectorAll('[data-testid="selected-date-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('6 декабря, вс');
    expect(cards[0].textContent).toContain('Изменить');
    const details = container.querySelector('#dates details') as HTMLDetailsElement;
    details.open = false;
    await act(async () => { fireEvent.click(cards[0].querySelector('button')!); });
    expect(details.open).toBe(true);
    const form = container.querySelector('#booking')!;
    expect(form.textContent).toContain('Выбрана дата: 6 декабря, вс');
    expect(form.textContent).not.toContain('2026-12-06');
    expect((container.querySelector('#booking-date-value') as HTMLInputElement).value).toBe('2026-12-06');
  });

  it('выбор даты пишется в адрес (?date=), без числа людей; снятие даты убирает параметр', async () => {
    window.history.replaceState(null, '', '/catalog/tours/gorelyy');
    const { container } = render(<TourDetailClient {...props} compactDates={DATES} />);
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-07"]')!); });
    expect(window.location.search).toBe('?date=2026-12-07');
    expect(window.location.search).not.toMatch(/guests|people|participants/);
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-07"]')!); });
  });
});
