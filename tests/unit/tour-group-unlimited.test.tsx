/**
 * «Группа не ограничена» на карточке тура (слово владельца 29.10: «да,
 * сделай «группа не ограничена» на карточке»).
 *
 * У Курильского озера гида Запорожца карточка писала «Группа: до 12», хотя
 * гид сказал «количество человек не ограничено … можно нанять еще машины»:
 * 12 — потолок одной заявки в форме, а не предел тура. Признак
 * operator_tours.group_size_unlimited (1342) меняет слова, не ёмкость.
 * Сторож судит рендером: что видит турист в полосе фактов, в строке группы и
 * под счётчиком участников формы — при TRUE и при FALSE.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/77',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import TourPaymentModal from '@/components/booking/TourPaymentModal';
import { groupZh, zhFactDescription } from '@/lib/zh/entry';

const TOUR = {
  id: 77, title: 'Курильское озеро на внедорожнике, 3 дня', description: 'Медведи и нерка.', short_description: null,
  base_price: '95000', price_old: null, price_unit: 'person', activity_type: 'jeep', location_type: 'lake',
  location_name: 'Курильское озеро', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [], max_participants: 12,
  min_participants: 1, duration_hours: '72', duration_type: 'multi_day', multi_day_count: 3, difficulty: 'easy',
  included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Андрей Запорожец',
  operator_id: 'p-77', operator_contacts: null,
};

describe('карточка тура: размера группы нет (слово владельца 04.12, страница тура)', () => {
  // Страница вырезает поля группы на сервере (page.tsx): клиент их не получает.
  // Поэтому и в «старой», и в «новой» форме данных карточка не называет группу.
  it('ни полосы «Группа», ни строки «до N чел.», ни «не ограничена», ни числа в форме', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    expect(within(container).queryByText('Группа')).toBeNull();
    expect(container.textContent).not.toMatch(/Группа:|Группа не ограничена|одна заявка на сайте|до \d+ чел/);
    expect(container.textContent).not.toContain('Больше 12 человек');
    // Счётчик формы — общий потолок для всех туров, а не предел этого тура.
    const select = container.querySelector('#booking-participants') as HTMLSelectElement;
    expect(select.options).toHaveLength(12);
    expect(container.textContent).toContain('Нужно больше мест, чем в списке, — напишите об этом в пожеланиях, оператор ответит.');
  });

  it('даже если поля группы попали в пропсы, они не печатаются', () => {
    const leaked = { ...TOUR, max_participants: 7, min_participants: 3, group_size_unlimited: true } as unknown as typeof TOUR;
    const { container } = render(<TourDetailClient tour={leaked} reviews={[]} />);
    expect(container.textContent).not.toMatch(/не ограничена|3–7|до 7/);
    expect((container.querySelector('#booking-participants') as HTMLSelectElement).options).toHaveLength(12);
  });

  it('надпись «Проверен платформой» с карточки снята — даже у проверенного оператора', () => {
    const { container } = render(<TourDetailClient tour={{ ...TOUR, operator_verified: true }} reviews={[]} />);
    expect(container.textContent).not.toMatch(/Проверен платформой/i);
  });
});

describe('форма брони: потолок заявки прежний, подсказка только при TRUE', () => {
  it('TRUE: в счётчике по-прежнему не больше 12, под ним — как заявить группу больше', () => {
    render(<BookingFormClient tourId={77} basePrice={95000} maxParticipants={20} groupSizeUnlimited tourTitle="Курильское" />);
    const select = screen.getByLabelText(/Количество участников/) as HTMLSelectElement;
    expect(select.options).toHaveLength(12);
    expect(screen.getByText('Группа не ограничена. Больше 12 человек — напишите в пожеланиях, оператор соберёт группу.')).toBeInTheDocument();
  });

  it('TRUE с числом тура меньше потолка формы — называется число тура', () => {
    render(<BookingFormClient tourId={78} basePrice={14000} maxParticipants={10} groupSizeUnlimited tourTitle="Бухта Русская" />);
    expect((screen.getByLabelText(/Количество участников/) as HTMLSelectElement).options).toHaveLength(10);
    expect(screen.getByText(/Больше 10 человек — напишите в пожеланиях/)).toBeInTheDocument();
  });

  it('тур без переданного предела (страница тура, 04.12): общий потолок 12 и нейтральная подсказка без числа', () => {
    render(<BookingFormClient tourId={80} basePrice={14000} tourTitle="Горелый" />);
    expect((screen.getByLabelText(/Количество участников/) as HTMLSelectElement).options).toHaveLength(12);
    expect(screen.getByText(/Нужно больше мест, чем в списке/)).toBeInTheDocument();
    expect(screen.queryByText(/Группа не ограничена/)).toBeNull();
  });

  it('FALSE: подсказки нет', () => {
    render(<BookingFormClient tourId={79} basePrice={14000} maxParticipants={12} tourTitle="Горелый" />);
    expect(screen.queryByText(/напишите в пожеланиях/)).toBeNull();
    expect(screen.getByLabelText(/Количество участников/).getAttribute('aria-describedby')).toBeNull();
  });

  it('скринридер слышит подсказку на фокусе счётчика: она связана с ним aria-describedby', () => {
    render(<BookingFormClient tourId={77} basePrice={95000} maxParticipants={12} groupSizeUnlimited tourTitle="Курильское" />);
    const select = screen.getByLabelText(/Количество участников/);
    const ids = (select.getAttribute('aria-describedby') ?? '').split(' ');
    const hint = ids.map((id) => document.getElementById(id)).find((el) => el?.textContent?.includes('напишите в пожеланиях'));
    expect(hint).toBeTruthy();
  });
});

describe('тур без календаря: запрос мест у оператора (askSeatsFirst)', () => {
  it('TRUE: поле «Человек» не шире потолка тура, рядом — как заявить группу больше', () => {
    render(<BookingFormClient tourId={78} basePrice={14000} maxParticipants={10} groupSizeUnlimited askSeatsFirst tourTitle="Бухта Русская" />);
    fireEvent.click(screen.getByRole('button', { name: 'Спросить места у оператора' }));
    const people = screen.getByLabelText('Человек') as HTMLInputElement;
    // Больше потолка сервер не примет (group_too_large): бронь после «Есть
    // места» упёрлась бы в max_participants (assertDaysOpen).
    expect(people.max).toBe('10');
    const hint = document.getElementById(people.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toContain('одним запросом — до 10 человек');
    expect(hint?.textContent).toContain('напишите о группе в пожеланиях');
  });

  it('15 человек при потолке 10 — отказ формы до отправки, сервер не спрашивается', () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<BookingFormClient tourId={78} basePrice={14000} maxParticipants={10} groupSizeUnlimited askSeatsFirst tourTitle="Бухта Русская" />);
    fireEvent.click(screen.getByRole('button', { name: 'Спросить места у оператора' }));
    fireEvent.change(screen.getByLabelText('Человек'), { target: { value: '15' } });
    fireEvent.submit(screen.getByRole('button', { name: /Отправить запрос оператору/ }).closest('form')!);
    expect(screen.getByRole('alert').textContent).toContain('от 1 до 10');
    expect(fetchMock.mock.calls.some((c: unknown[]) => String(c[0]).includes('/api/seat-requests'))).toBe(false);
  });

  it('FALSE: подсказки о большой группе нет', () => {
    render(<BookingFormClient tourId={79} basePrice={14000} maxParticipants={10} askSeatsFirst tourTitle="Горелый" />);
    fireEvent.click(screen.getByRole('button', { name: 'Спросить места у оператора' }));
    expect(screen.queryByText(/Группа не ограничена/)).toBeNull();
  });
});

describe('модалка брони на /calendar и /routes/[id] — та же подсказка', () => {
  const props = {
    open: true, onClose: () => {}, tourId: 77, tourName: 'Курильское озеро, 3 дня', operatorName: 'Андрей Запорожец',
    priceBase: 95000, maxGroupSize: 12, nextDeparture: '2027-07-19',
  };
  it('TRUE — подсказка под счётчиком; FALSE — нет', async () => {
    const { unmount } = render(<TourPaymentModal {...props} groupSizeUnlimited />);
    expect(await screen.findByText(/Больше 12 человек — напишите в пожеланиях/)).toBeInTheDocument();
    unmount();
    render(<TourPaymentModal {...props} />);
    await screen.findByTestId('booking-date-value');
    expect(screen.queryByText(/напишите в пожеланиях/)).toBeNull();
  });
});

describe('/zh: переводной конспект называет группу тем же правилом', () => {
  it('TRUE — «人数不限» и потолок одной заявки; FALSE — «最多 N 人»', () => {
    expect(groupZh(12, true)).toBe('人数不限（网站单次申请最多 12 人）');
    expect(groupZh(12, false)).toBe('最多 12 人');
    expect(groupZh(12)).toBe('最多 12 人');
    expect(zhFactDescription({ base_price: null, price_unit: null, duration_hours: null, max_participants: 10, group_size_unlimited: true }))
      .toContain('人数不限（网站单次申请最多 10 人）');
    expect(zhFactDescription({ base_price: null, price_unit: null, duration_hours: null, max_participants: 10 }))
      .toContain('最多 10 人');
  });
});
