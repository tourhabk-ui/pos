/**
 * Срок поездки у тура с ценой «за день» выбирает турист (владелец 24.12: «в
 * календаре нельзя выбрать несколько дат»). Судит вызовом правило и рендером —
 * календарь, поле «Сколько дней», сумму и тело заявки.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import { bookingDates, canPickDays, chosenDuration, daysInclusive, daysWord, tripDatesLabel } from '@/lib/tours/trip-days';
import { addDays } from '@/lib/bookings/duration';

const perDay = { price_unit: 'per_day_per_person', multi_day_count: null, duration_hours: null };

describe('правило срока', () => {
  it('срок выбирают только при цене за день и без длины от оператора', () => {
    expect(canPickDays(perDay)).toBe(true);
    expect(canPickDays({ ...perDay, price_unit: 'per_person' })).toBe(false);
    expect(canPickDays({ ...perDay, multi_day_count: 5 })).toBe(false);
  });
  it('чужой срок не принимается и не теряется молча', () => {
    expect(chosenDuration(perDay, 4)).toEqual({ multi_day_count: 4, duration_hours: null });
    expect(chosenDuration(perDay, 1)).toEqual({ multi_day_count: null, duration_hours: null });
    expect(chosenDuration({ ...perDay, price_unit: 'per_person' }, 4)).toBeNull();
    expect(chosenDuration(perDay, 31)).toBeNull();
  });
  it('даты словами', () => {
    expect(tripDatesLabel('2027-01-15', 4)).toBe('15–18 января 2027, 4\u00a0дня');
    expect(tripDatesLabel('2027-01-30', 5)).toBe('30 января — 3 февраля 2027, 5\u00a0дней');
    expect(tripDatesLabel('2026-12-30', 4)).toBe('30 декабря 2026 — 2 января 2027, 4\u00a0дня');
    expect(tripDatesLabel('2027-01-15', 1)).toBe('15 января 2027');
    expect(daysInclusive('2027-01-15', '2027-01-18')).toBe(4);
    expect([1, 2, 5, 11, 21, 22].map(daysWord)).toEqual(['1\u00a0день', '2\u00a0дня', '5\u00a0дней', '11\u00a0дней', '21\u00a0день', '22\u00a0дня']);
    expect(bookingDates({ booking_date: '2027-01-15T00:00:00.000Z', duration_days: 4 })).toBe('15–18 января 2027, 4\u00a0дня');
    expect(bookingDates({ booking_date: '2027-01-15', duration_days: 1 })).toBeNull();
  });
});

// Пять дней подряд внутри одного месяца, потом дыра.
const next = new Date();
const first = new Date(Date.UTC(next.getFullYear(), next.getMonth() + 1, 10)).toISOString().slice(0, 10);
const slots = [0, 1, 2, 3, 4, 7].map((n) => ({ date: addDays(first, n), available: true }));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) => {
    const u = String(url);
    if (u.includes('/slots')) return json({ success: true, slots });
    if (u.includes('/price')) {
      const q = new URL(u, 'http://x').searchParams;
      const total = 22000 * Number(q.get('guests')) * Number(q.get('days') ?? 1);
      return json({ success: true, total, baseTotal: total, label: null });
    }
    if (u.includes('/form-token')) return json({ success: true, token: 't' });
    if (u.includes('/bookings/create')) return json({ booking_id: 5, access_token: 'k' });
    return Promise.reject(new Error('лишний запрос: ' + u));
  });
});

const OFFERS = [{ tourId: 7, tourName: 'Рыбалка', nextDeparture: null, nextSlots: null }];
const named = (n: number) => ({ name: new RegExp(`^${10 + n} \\S+, дата по запросу$`) });
const day = (n: number) => screen.getByRole('button', named(n));

describe('календарь', () => {
  it('второе нажатие назначает последний день, через закрытый день срок не тянется', async () => {
    const range = vi.fn();
    const pick = vi.fn();
    const { rerender } = render(<AvailabilityCalendar offers={OFFERS} value={first} days={1} onDateSelect={pick} onRangeSelect={range} />);
    fireEvent.click(await screen.findByRole('button', named(3)));
    expect(range).toHaveBeenCalledWith(first, 4);
    fireEvent.click(day(7));
    expect(range).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledWith(addDays(first, 7), 7);

    rerender(<AvailabilityCalendar offers={OFFERS} value={first} days={4} onDateSelect={pick} onRangeSelect={range} />);
    expect([0, 1, 2, 3, 4].map((n) => day(n).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true', 'true', 'false']);
    expect(screen.getByText(tripDatesLabel(first, 4), { normalizer: (t) => t })).toBeInTheDocument();
  });
  it('обычный тур: одна дата, второе нажатие меняет её', async () => {
    const pick = vi.fn();
    render(<AvailabilityCalendar offers={OFFERS} value={first} onDateSelect={pick} />);
    fireEvent.click(await screen.findByRole('button', named(3)));
    expect(pick).toHaveBeenCalledWith(addDays(first, 3), 7);
    expect(document.querySelector('[data-range-hint]')).toBeNull();
  });
});

describe('форма заявки', () => {
  it('сумма и тело заявки — за все дни', async () => {
    render(<BookingFormClient tourId={7} basePrice={22000} priceUnit="per_day_per_person" tourTitle="Рыбалка" initialDate={first} initialGuests={2} maxParticipants={8} />);
    fireEvent.change(screen.getByLabelText(/Сколько дней/), { target: { value: '4' } });
    const total = screen.getByTestId('booking-total');
    expect(total.textContent).toMatch(/×\s2\sчел\.\s×\s4\sдн\./);
    expect(total.textContent).toMatch(/176\s000/);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => /price\?.*guests=2&days=4/.test(String(u)))).toBe(true));

    fireEvent.change(screen.getByLabelText(/Имя/), { target: { value: 'Проба' } });
    fireEvent.change(screen.getByLabelText(/Телефон/), { target: { value: '+7 900 000 00 00' } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'proba@example.com' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /обработку персональных данных/i }));
    fireEvent.click(screen.getByRole('button', { name: /Оставить заявку/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/bookings/create'))).toBe(true));
    const body = JSON.parse(String(fetchMock.mock.calls.find(([u]) => String(u).includes('/bookings/create'))![1].body));
    expect(body).toMatchObject({ booking_date: first, days: 4, participants_count: 2 });
  });
  it('календарь внутри формы: второй день назначает срок, новый первый день срок сбрасывает', async () => {
    render(<BookingFormClient tourId={7} basePrice={22000} priceUnit="per_day_per_person" maxParticipants={8} />);
    fireEvent.click(await screen.findByRole('button', named(0)));
    fireEvent.click(day(3));
    const days = screen.getByLabelText(/Сколько дней/) as HTMLSelectElement;
    expect(days.value).toBe('4');
    expect(screen.getByTestId('booking-date-value')).toHaveValue(first);
    fireEvent.click(day(1));
    expect(days.value).toBe('1');
    expect(screen.getByTestId('booking-date-value')).toHaveValue(addDays(first, 1));
  });
  it('у тура «за человека» выбора дней нет', async () => {
    render(<BookingFormClient tourId={7} basePrice={5000} priceUnit="per_person" initialDate={first} maxParticipants={8} />);
    await screen.findByRole('group', { name: 'Доступные даты' });
    expect(screen.queryByLabelText(/Сколько дней/)).toBeNull();
  });
});
