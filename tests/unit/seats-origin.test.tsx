/**
 * «Число мест назвал Ведар» на странице тура (план броней, пункт 0.8; решение
 * владельца 06.12, вопрос 3, вариант 1; метка 1543).
 *
 * Судится поведением: слова собирает сервер (`vedarSeatsFor`,
 * `loadCompactDates`), блок «Ближайшие даты» и форма заявки говорят их
 * рендером — о туре и о выбранной дате — и не называют числа мест. Дата без
 * метки слов не получает. Метку и её чтение на настоящей базе держит
 * tests/integration/tour-dates-open.pg.test.ts (сцена «миграция 1543»).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react';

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
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

const slots = vi.hoisted(() => ({
  rows: [] as Array<{ date: string; available_slots: number; booked_slots: number; free_slots: number; vedar_seats: boolean }>,
}));
vi.mock('@/lib/tours/tour-slots', () => ({
  loadTourOpenSlots: vi.fn(async () => ({ status: 'ok', slots: slots.rows })),
}));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import { loadCompactDates } from '@/lib/tours/compact-dates-load';
import { VEDAR_SEATS_DATE_TEXT, vedarSeatsFor } from '@/lib/tours/seats-origin';

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });

const NOW = Date.parse('2026-12-05T00:00:00Z');
const SOME = 'Часть дат этого тура открыл Ведар, а не оператор: число мест на них оператор не подтверждал. '
  + 'Если выбранная дата — одна из них, об этом сказано рядом с ней.';
/** Цифры в ответе, кроме дат `YYYY-MM-DD`: число мест под любым именем ключа видно здесь. */
const digitsBesideDates = (v: unknown) => JSON.stringify(v).replace(/\d{4}-\d{2}-\d{2}/g, '').match(/\d+/g) ?? [];
const row = (date: string, vedar: boolean, free = 12) => ({ date, available_slots: 12, booked_slots: 12 - free, free_slots: free, vedar_seats: vedar });

describe('слова сервера: vedarSeatsFor', () => {
  it('меток нет — слов нет', () => {
    expect(vedarSeatsFor(['2026-12-06', '2026-12-07'], [])).toBeNull();
  });

  it('все открытые даты с меткой — «Даты этого тура», часть — «Часть дат» и отсылка к выбранной дате', () => {
    const all = vedarSeatsFor(['2026-12-07', '2026-12-06'], ['2026-12-06', '2026-12-07']);
    expect(all).toEqual({
      tourNote: 'Даты этого тура открыл Ведар, а не оператор: число мест на них оператор не подтверждал.',
      dateNote: VEDAR_SEATS_DATE_TEXT,
      dates: ['2026-12-06', '2026-12-07'],
    });
    const some = vedarSeatsFor(['2026-12-06', '2026-12-07', '2026-12-08'], ['2026-12-08', '2026-12-06']);
    expect(some?.tourNote).toBe('Часть дат этого тура открыл Ведар, а не оператор: число мест на них оператор не подтверждал. '
      + 'Если выбранная дата — одна из них, об этом сказано рядом с ней.');
    expect(some?.dates).toEqual(['2026-12-06', '2026-12-08']);
  });

  it('метка на дате, которой нет среди открытых (прошла, закрыта, без мест), слов не даёт', () => {
    expect(vedarSeatsFor(['2026-12-06'], ['2026-12-04', 'не дата'])).toBeNull();
  });

  it('в словах нет числа мест', () => {
    const v = vedarSeatsFor(['2026-12-06', '2026-12-07'], ['2026-12-06'])!;
    expect(`${v.tourNote} ${v.dateNote}`).not.toMatch(/\d/);
  });
});

describe('чтение страницы тура: loadCompactDates', () => {
  it('без меток — прежний ответ, поля vedar нет', async () => {
    slots.rows = [row('2026-12-06', false), row('2026-12-07', false)];
    expect(await loadCompactDates(62, NOW)).toEqual({ mode: 'near', dates: ['2026-12-06', '2026-12-07'] });
  });

  it('с метками — даты и слова, без чисел', async () => {
    slots.rows = [row('2026-12-06', true, 3), row('2026-12-07', false), row('2027-03-01', true)];
    const r = await loadCompactDates(62, NOW);
    // Ответ целиком: даты, режим и строки сервера — других полей нет.
    expect(r).toEqual({
      mode: 'near',
      dates: ['2026-12-06', '2026-12-07', '2027-03-01'],
      vedar: { tourNote: SOME, dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2026-12-06', '2027-03-01'] },
    });
    expect(digitsBesideDates(r)).toEqual([]);
  });

  it('день базы отстаёт от дня Камчатки: дата, которую показывает полный календарь, тоже получает слова', async () => {
    // 13:00 UTC 5 декабря — на Камчатке уже 6-е, а чтение (и календарь /slots) идёт с 5-го: день базы.
    const AFTER_NOON_UTC = Date.parse('2026-12-05T13:00:00Z');
    slots.rows = [row('2026-12-05', false), row('2026-12-06', true), row('2026-12-07', true)];
    const gapUnmarked = await loadCompactDates(62, AFTER_NOON_UTC);
    expect(gapUnmarked.dates).toEqual(['2026-12-06', '2026-12-07']);
    // В календаре есть 5-е без метки — «Даты этого тура» сказать нельзя.
    expect(gapUnmarked.vedar).toEqual({ tourNote: SOME, dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2026-12-06', '2026-12-07'] });
    slots.rows = [row('2026-12-05', true), row('2026-12-06', false)];
    const gapMarked = await loadCompactDates(62, AFTER_NOON_UTC);
    // Помеченное 5-е можно выбрать в календаре — слова о нём есть.
    expect(gapMarked.vedar?.dates).toEqual(['2026-12-05']);
  });

  it('метка дальше пяти дат-кнопок: даты из полного календаря названы, «часть» считается по всем открытым датам', async () => {
    // Восемь открытых дат; кнопок пять. Помечены только шестая и восьмая.
    const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    slots.rows = days.map((d, i) => row(d, i === 5 || i === 7));
    const late = await loadCompactDates(62, NOW);
    expect(late.dates).toEqual(days.slice(0, 5));
    expect(late.vedar).toEqual({ tourNote: SOME, dateNote: VEDAR_SEATS_DATE_TEXT, dates: ['2026-12-11', '2026-12-13'] });
    // Помечены первые пять из восьми: все кнопки с меткой, но о туре — «часть дат», не «даты этого тура».
    slots.rows = days.map((d, i) => row(d, i < 5));
    const first = await loadCompactDates(62, NOW);
    expect(first.vedar?.tourNote).toBe(SOME);
    expect(first.vedar?.dates).toEqual(days.slice(0, 5));
  });
});

const TOUR = {
  id: 62, slug: 'gorelyy', title: 'Вулкан Горелый', description: 'Подъём к кратеру.', short_description: 'Короткое описание.',
  base_price: '15000', price_old: null, price_unit: 'per_person', activity_type: 'trekking', location_type: 'volcano',
  location_name: 'Горелый', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [],
  duration_hours: '10', duration_type: 'day', multi_day_count: null,
  difficulty: 'medium', included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Лагуна',
  operator_id: 'p-1', operator_contacts: null,
};
const props = { tour: TOUR, reviews: [], newsChannel: { href: 'https://t.me/x', label: 'Telegram' } as never };

describe('страница тура: блок дат и форма говорят слова сервера', () => {
  it('тур с помеченными датами: оба экземпляра блока называют их; выбранная помеченная дата — слова в блоке и в форме; непомеченная — нет', async () => {
    slots.rows = [row('2026-12-06', true), row('2026-12-07', false)];
    const compact = await loadCompactDates(62, NOW);
    const { container } = render(<TourDetailClient {...props} compactDates={compact} />);
    const tourNotes = [...container.querySelectorAll('[data-vedar-seats]')].map((n) => n.textContent);
    expect(tourNotes).toEqual([compact.vedar!.tourNote, compact.vedar!.tourNote]);
    expect(container.querySelector('[data-vedar-seats-date]')).toBeNull();

    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-06"]')!); });
    const booking = container.querySelector('#booking')!;
    expect(booking.querySelector('[data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);
    expect(container.querySelector('#dates [data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);

    // Мультивыбор (25.12): пока помеченная 2026-12-06 в списке вместе с 2026-12-07, слова остаются;
    // снимаем помеченную дату повторным кликом — остаётся только непомеченная, слов нет.
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-07"]')!); });
    expect(container.querySelector('#dates [data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-06"]')!); });
    expect(container.querySelector('[data-vedar-seats-date]')).toBeNull();
    // Число мест на странице не появляется: 12 мест помеченной даты нигде не названо.
    expect(container.textContent).not.toMatch(/12 мест|мест: 12|свободно 12/);
  });

  it('помеченная дата дальше дат-кнопок, введённая вручную: слова в форме и у выбранной даты', async () => {
    const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
    slots.rows = days.map((d) => row(d, d === '2026-12-12'));
    const compact = await loadCompactDates(62, NOW);
    const { container } = render(<TourDetailClient {...props} compactDates={compact} />);
    expect(container.querySelector('#dates a[data-date="2026-12-12"]')).toBeNull();
    await act(async () => { fireEvent.click(screen.getAllByText('Ввести дату вручную')[0]); });
    const input = container.querySelector('#booking input[type="date"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: '2026-12-12' } }); });
    expect(container.querySelector('#booking [data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);
    expect(container.querySelector('#dates [data-vedar-seats-date]')?.textContent).toBe(VEDAR_SEATS_DATE_TEXT);
    await act(async () => { fireEvent.change(input, { target: { value: '2026-12-11' } }); });
    expect(container.querySelector('[data-vedar-seats-date]')).toBeNull();
  });

  it('тур без помеченных дат: слов о Ведаре нет ни в блоке, ни в форме', async () => {
    slots.rows = [row('2026-12-06', false), row('2026-12-07', false)];
    const compact = await loadCompactDates(62, NOW);
    const { container } = render(<TourDetailClient {...props} compactDates={compact} />);
    await act(async () => { fireEvent.click(container.querySelector('#dates a[data-date="2026-12-06"]')!); });
    expect(container.querySelector('[data-vedar-seats], [data-vedar-seats-date]')).toBeNull();
    expect(container.textContent).not.toContain('открыл Ведар');
  });
});
