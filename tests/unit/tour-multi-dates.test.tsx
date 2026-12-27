/**
 * Выбор нескольких дат в календаре на странице тура (слово владельца 25.12:
 * «в календаре до сих пор нельзя выбрать несколько дат»,
 * «Оба варианта: «за чел./день» суммирует дни, остальные — на выбор оператора»).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/lib/bookings/form-token-client', () => ({
  bookingFormToken: vi.fn(async () => 'tok-test'),
}));

import {
  MAX_SELECTED_DATES,
  toggleDateInList,
  formatDatesSummary,
  requestCtaLabel,
  computeMultiDateTotal,
  appendDatesToSpecialRequests,
} from '@/lib/tours/multi-dates';
import { TourDateProvider, useTourDate } from '@/components/tours/TourDateContext';
import TourDatesCompact from '@/components/tours/TourDatesCompact';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';
import type { CompactDates } from '@/lib/tours/compact-dates';

const NOW_2026 = Date.parse('2026-12-25T10:00:00Z');
const NEAR: CompactDates = {
  mode: 'near',
  dates: ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'],
};

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/slots')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          slots: [
            { date: '2027-07-10', available: true, confirmed: true },
            { date: '2027-07-11', available: true },
            { date: '2027-07-12', available: true },
          ],
        }),
      };
    }
    if (String(url).includes('/price')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, total: 10000, baseTotal: 10000, label: null }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ booking_id: 999, access_token: 'abc' }),
    };
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('lib/tours/multi-dates: toggle, сортировка и лимит', () => {
  it('добавляет даты по возрастанию и снимает повторным кликом', () => {
    let list: string[] = [];
    list = toggleDateInList(list, '2026-12-29');
    expect(list).toEqual(['2026-12-29']);
    list = toggleDateInList(list, '2026-12-26');
    expect(list).toEqual(['2026-12-26', '2026-12-29']);
    list = toggleDateInList(list, '2026-12-27');
    expect(list).toEqual(['2026-12-26', '2026-12-27', '2026-12-29']);
    list = toggleDateInList(list, '2026-12-27');
    expect(list).toEqual(['2026-12-26', '2026-12-29']);
  });

  it('не превышает лимит MAX_SELECTED_DATES, но позволяет снимать уже выбранные', () => {
    let list: string[] = [];
    for (let d = 1; d <= MAX_SELECTED_DATES + 3; d++) {
      const iso = `2027-07-${String(d).padStart(2, '0')}`;
      list = toggleDateInList(list, iso);
    }
    expect(list).toHaveLength(MAX_SELECTED_DATES);
    list = toggleDateInList(list, '2027-07-01');
    expect(list).toHaveLength(MAX_SELECTED_DATES - 1);
  });

  it('форматирует 1 дату как раньше, подряд как диапазон, вразброс как список', () => {
    expect(formatDatesSummary([], NOW_2026)).toBe('');
    expect(formatDatesSummary(['2026-12-27'], NOW_2026)).toBe('27 декабря, вс');
    expect(formatDatesSummary(['2026-12-27', '2026-12-28', '2026-12-29'], NOW_2026, true))
      .toBe('27–29 декабря (3 дня)');
    expect(formatDatesSummary(['2026-12-26', '2026-12-27', '2026-12-29'], NOW_2026, false))
      .toBe('26, 27, 29 декабря (3 даты)');
    expect(formatDatesSummary(['2026-12-30', '2026-12-31', '2027-01-01'], NOW_2026, true))
      .toBe('30 декабря – 1 января 2027 (3 дня)');
  });

  it('подписи кнопки CTA для 0, 1 и нескольких дат в обоих режимах', () => {
    expect(requestCtaLabel([], 'per_person')).toBe('Оставить заявку');
    expect(requestCtaLabel(['2026-12-27'], 'per_person')).toBe('Оставить заявку на 27 декабря');
    expect(requestCtaLabel(['2026-12-27'], 'per_day_per_person')).toBe('Оставить заявку на 27 декабря');
    expect(requestCtaLabel(['2026-12-27', '2026-12-28', '2026-12-29'], 'per_day_per_person'))
      .toBe('Оставить заявку на 3 дня');
    expect(requestCtaLabel(['2026-12-27', '2026-12-28', '2026-12-29'], 'per_person'))
      .toBe('Оставить заявку (3 даты)');
  });
});

describe('computeMultiDateTotal: расчёт цены в обоих режимах', () => {
  it('per_day_per_person: 1 день vs 3 выбранных дня (базовая и со скидкой)', () => {
    const one = computeMultiDateTotal({
      basePrice: 12000,
      priceUnit: 'per_day_per_person',
      participants: 2,
      selectedDatesCount: 1,
    });
    expect(one).toEqual({ total: 24000, struckTotal: null, effectiveDays: 1 });

    const three = computeMultiDateTotal({
      basePrice: 12000,
      priceUnit: 'per_day_per_person',
      participants: 2,
      selectedDatesCount: 3,
    });
    expect(three).toEqual({ total: 72000, struckTotal: null, effectiveDays: 3 });

    const threeDiscount = computeMultiDateTotal({
      basePrice: 12000,
      priceUnit: 'per_day_per_person',
      participants: 2,
      selectedDatesCount: 3,
      priced: { status: 'checked', total: 20000, baseTotal: 24000 },
    });
    expect(threeDiscount).toEqual({ total: 60000, struckTotal: 72000, effectiveDays: 3 });
  });

  it('per_person и per_tour: несколько альтернативных дат НЕ умножают цену', () => {
    const perPerson = computeMultiDateTotal({
      basePrice: 15000,
      priceUnit: 'per_person',
      participants: 2,
      selectedDatesCount: 3,
    });
    expect(perPerson).toEqual({ total: 30000, struckTotal: null, effectiveDays: 1 });

    const perTour = computeMultiDateTotal({
      basePrice: 48000,
      priceUnit: 'per_tour',
      participants: 4,
      selectedDatesCount: 4,
    });
    expect(perTour).toEqual({ total: 48000, struckTotal: null, effectiveDays: 1 });
  });
});

describe('appendDatesToSpecialRequests: передача дат оператору без дублей', () => {
  it('для 0 и 1 даты текст пожеланий не меняется', () => {
    expect(appendDatesToSpecialRequests('Без рыбы', [], 'per_person')).toBe('Без рыбы');
    expect(appendDatesToSpecialRequests('Без рыбы', ['2026-12-27'], 'per_day_per_person')).toBe('Без рыбы');
  });

  it('для 2+ дат добавляет понятную пометку и не дублирует при повторном вызове', () => {
    const perDayOnce = appendDatesToSpecialRequests(
      'Нужен трансфер',
      ['2026-12-28', '2026-12-27'],
      'per_day_per_person',
    );
    expect(perDayOnce).toBe('Выбранные дни (2 дн.): 27 декабря 2026, 28 декабря 2026\nНужен трансфер');
    const perDayTwice = appendDatesToSpecialRequests(
      perDayOnce,
      ['2026-12-27', '2026-12-28'],
      'per_day_per_person',
    );
    expect(perDayTwice).toBe(perDayOnce);

    const alt = appendDatesToSpecialRequests(
      '',
      ['2026-12-27', '2026-12-29'],
      'per_person',
    );
    expect(alt).toBe('Подходящие даты на выбор (2 даты): 27 декабря 2026, 29 декабря 2026');
  });
});

function ContextProbe() {
  const ctx = useTourDate();
  return <output data-testid="ctx">{ctx ? `${ctx.date}|${ctx.dates.join(',')}` : 'none'}</output>;
}

describe('UI: мультивыбор чипов, календаря и пересчёт в форме заявки', () => {
  it('SSR-ссылки ?date=…#booking не сломаны и чисел мест в HTML нет', () => {
    const html = renderToStaticMarkup(
      <TourDatesCompact data={NEAR} basePath="/catalog/tours/test" tourId={7} tourTitle="Тест" variant="m" priceUnit="per_day_per_person" basePrice={10000} />,
    );
    expect(html).toContain('/catalog/tours/test?date=2026-12-26#booking');
    expect(html).not.toMatch(/осталось|мест[ао]?\b|свободн\w+ мест|группы|человек/i);
  });

  it('клик по нескольким чипам выделяет все выбранные, «Сбросить» очищает', () => {
    render(
      <TourDateProvider>
        <TourDatesCompact data={NEAR} basePath="/x" tourId={7} tourTitle="Рыбалка" variant="m" priceUnit="per_day_per_person" basePrice={10000} />
        <ContextProbe />
      </TourDateProvider>,
    );

    const c1 = screen.getByLabelText('27 декабря 2026, воскресенье');
    const c2 = screen.getByLabelText('28 декабря 2026, понедельник');
    const c3 = screen.getByLabelText('29 декабря 2026, вторник');

    fireEvent.click(c1);
    fireEvent.click(c3);
    fireEvent.click(c2);

    expect(c1.getAttribute('aria-current')).toBe('true');
    expect(c2.getAttribute('aria-current')).toBe('true');
    expect(c3.getAttribute('aria-current')).toBe('true');
    expect(screen.getByTestId('ctx').textContent).toBe('2026-12-27|2026-12-27,2026-12-28,2026-12-29');
    expect(screen.getByTestId('selected-date-card').textContent).toContain('Выбранные даты');
    expect(screen.getByTestId('multi-date-hint').textContent).toContain('30');

    // Повторный клик снимает одну дату
    fireEvent.click(c2);
    expect(c2.getAttribute('aria-current')).toBeNull();
    expect(screen.getByTestId('ctx').textContent).toBe('2026-12-27|2026-12-27,2026-12-29');

    // Сбросить очищает все даты
    fireEvent.click(screen.getByText('Сбросить'));
    expect(screen.getByTestId('ctx').textContent).toBe('|');
  });

  it('AvailabilityCalendar в режиме мультивыбора (values + onDateToggle) подсвечивает несколько дней', async () => {
    const toggled: string[] = [];
    const offers = [{ tourId: 7, tourName: 'Тест', nextDeparture: null, nextSlots: null }];
    render(
      <AvailabilityCalendar
        offers={offers}
        values={['2027-07-10', '2027-07-12']}
        onDateToggle={(d) => toggled.push(d)}
        perDay={false}
      />,
    );
    const b10 = await screen.findByRole('button', { name: /10 июля/i }, { timeout: 3000 });
    const b11 = screen.getByRole('button', { name: /11 июля/i });
    const b12 = screen.getByRole('button', { name: /12 июля/i });
    expect(b10.getAttribute('aria-pressed')).toBe('true');
    expect(b11.getAttribute('aria-pressed')).toBe('false');
    expect(b12.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(b11);
    expect(toggled).toEqual(['2027-07-11']);
  });

  it('BookingFormClient суммирует дни для per_day_per_person и шлёт первую дату + список в special_requests', async () => {
    render(
      <TourDateProvider>
        <TourDatesCompact data={NEAR} basePath="/x" tourId={7} tourTitle="Рыбалка" variant="m" priceUnit="per_day_per_person" basePrice={10000} />
        <BookingFormClient datesAbove tourId={7} basePrice={10000} priceUnit="per_day_per_person" tourTitle="Рыбалка" />
      </TourDateProvider>,
    );

    fireEvent.click(screen.getByLabelText('27 декабря 2026, воскресенье'));
    fireEvent.click(screen.getByLabelText('28 декабря 2026, понедельник'));
    fireEvent.click(screen.getByLabelText('29 декабря 2026, вторник'));

    await act(async () => { await Promise.resolve(); });

    const totalEl = screen.getByTestId('booking-total');
    expect(totalEl.textContent).toContain('30');
    expect(totalEl.textContent).toContain('3 дн.');
    expect(screen.getByTestId('booking-multi-dates-note').textContent).toContain('3 дня');

    // Убираем одну дату прямо в форме
    fireEvent.click(screen.getByLabelText('Убрать дату 28 декабря 2026'));
    expect(screen.getByTestId('booking-total').textContent).toContain('20');
  });

  it('BookingFormClient для per_person не умножает цену на число выбранных дат', async () => {
    render(
      <TourDateProvider>
        <TourDatesCompact data={NEAR} basePath="/x" tourId={8} tourTitle="Горелый" variant="m" priceUnit="per_person" basePrice={15000} />
        <BookingFormClient datesAbove tourId={8} basePrice={15000} priceUnit="per_person" tourTitle="Горелый" />
      </TourDateProvider>,
    );

    fireEvent.click(screen.getByLabelText('27 декабря 2026, воскресенье'));
    fireEvent.click(screen.getByLabelText('29 декабря 2026, вторник'));

    await act(async () => { await Promise.resolve(); });

    expect(screen.getByTestId('multi-date-hint').textContent).toContain('оператор подтвердит одну подходящую');
    expect(screen.getByTestId('booking-multi-dates-note').textContent).toContain('одну подходящую дату из 2');
    // Цена не умножилась на 2 (fetch mock /price вернул 10000 за 1 тур, базовая 15000 — не 30000)
    expect(screen.getByTestId('booking-total').textContent).not.toContain('30');
  });
});
