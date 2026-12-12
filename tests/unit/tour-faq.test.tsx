/**
 * Вопросы и ответы на карточке тура (слово владельца 17.11 «2 да но аккуратно»).
 *
 * «Аккуратно» держится тремя правилами (lib/tours/tour-faq):
 *  - ответ собирает та же функция, что раздел карточки, MCP и /api/tours:
 *    блок не может разойтись с разделом выше;
 *  - без ответа нет и вопроса;
 *  - группа называется только у тура «группа не ограничена» — как у агентов
 *    (число max_participants у части туров — заглушка).
 * Разметка FAQPage — из того же массива, что видимый блок.
 *
 * Здесь — вызовом правила и рендером самой карточки.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/62',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/database', () => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/BookingFormClient', () => ({ default: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import { tourFaq, tourPaymentLine, tourRequestNote, withoutFreeWord, type TourFaqInput } from '@/lib/tours/tour-faq';
import { cardDuration } from '@/lib/tours/card-facts';
import { tourSeasonWords } from '@/lib/tours/season-words';
import { pickupForCard } from '@/lib/tours/pickup';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { CANONICAL_BASE_URL } from '@/lib/config';
import { tourPath } from '@/lib/tours/tour-url';

afterEach(() => cleanup());

const FULL: TourFaqInput = {
  title: 'Вулкан Горелый',
  id: 62, slug: 'gorelyy-test',
  base_price: '15000', price_unit: 'per_person',
  duration_type: 'day', duration_hours: '10', multi_day_count: null,
  season_start: '2026-06-15', season_end: '2026-09-30',
  pickup_type: 'hotel_pickup', pickup_details: 'Из гостиниц Петропавловска', meeting_point: null,
  cancellation_policy: 'Бесплатная отмена за 3 дня до тура\nПозже удерживается 50%',
  operator_name: 'Край Вулканов',
};
const EMPTY: TourFaqInput = {
  title: 'Тур без записей', base_price: null, price_unit: null, duration_type: null, duration_hours: null,
  multi_day_count: null, season_start: null, season_end: null,
  pickup_type: null, pickup_details: null, meeting_point: null, cancellation_policy: null, safety_notes: null,
  operator_name: '',
};

const byQ = (items: ReturnType<typeof tourFaq>) => Object.fromEntries(items.map((i) => [i.question, i.answer]));

describe('правило: ответ — словами разделов карточки', () => {
  it('цена, длительность, сезон, подвоз, отмена, кто проводит — из общих функций', () => {
    const qa = byQ(tourFaq(FULL, { acceptsPayments: false }));
    const priceAnswer = qa['Сколько стоит тур «Вулкан Горелый»?'];
    expect(priceAnswer).toBe(`Актуальная цена — на странице этого тура: ${CANONICAL_BASE_URL}${tourPath(FULL)}.`);
    expect(priceAnswer).toMatch(/^Актуальная цена — на странице этого тура: https:\/\/vedarai\.ru\/catalog\/tours\/gorelyy-test\.$/);
    expect(priceAnswer).not.toMatch(/\d{2,}|₽|руб/);
    expect(qa['Сколько длится тур «Вулкан Горелый»?']).toBe(`${cardDuration(FULL)}.`);
    expect(qa['Когда проходит тур «Вулкан Горелый»?']).toBe(`Сезон: ${tourSeasonWords(FULL)}.`);
    const pickup = pickupForCard('hotel_pickup', 'Из гостиниц Петропавловска')!;
    expect(qa['Как попасть на тур «Вулкан Горелый»?']).toBe(`${pickup.title}. ${pickup.summary} Из гостиниц Петропавловска.`);
    expect(qa['Можно ли отменить тур «Вулкан Горелый»?'])
      .toBe('Отмена без удержания за 3 дня до тура. Позже удерживается 50%. Условия оператора.');
    expect(qa['Кто проводит тур «Вулкан Горелый»?']).toBe('Тур проводит «Край Вулканов».');
  });

  it('оплата — та же строка, что под ценой, по выключателю оплаты', () => {
    expect(byQ(tourFaq(FULL, { acceptsPayments: false }))['Как записаться на тур «Вулкан Горелый» и как его оплатить?'])
      .toBe(tourPaymentLine(false));
    expect(byQ(tourFaq(FULL, { acceptsPayments: true }))['Как записаться на тур «Вулкан Горелый» и как его оплатить?'])
      .toBe(tourPaymentLine(true));
    expect(tourPaymentLine(false)).toContain('Ведар платежи не принимает');
  });

  it('текста условий нет — вопроса про отмену нет, даже если о возврате сказано в правилах безопасности', () => {
    const qa = byQ(tourFaq({ ...EMPTY, title: 'Узон', safety_notes: ['При отмене из-за погоды деньги возвращаются в полном объёме'] }, { acceptsPayments: false }));
    expect(qa['Можно ли отменить тур «Узон»?']).toBeUndefined();
  });

  it('сезон не записан, но есть даты в календаре — сказано так', () => {
    const qa = byQ(tourFaq({ ...EMPTY, title: 'Т' }, { acceptsPayments: false, calendar: { first: '2026-12-01', last: '2027-03-31' } }));
    expect(qa['Когда проходит тур «Т»?']).toMatch(/^Сезон не записан; даты в календаре оператора: /);
  });
});

describe('правило: без ответа нет и вопроса', () => {
  it('ничего не записано — остаётся только оплата, которую знает платформа', () => {
    const items = tourFaq(EMPTY, { acceptsPayments: false });
    expect(items.map((i) => i.question)).toEqual(['Как записаться на тур «Тур без записей» и как его оплатить?']);
  });

  it('размера группы нет совсем: ни при «не ограничена», ни при числе (слово владельца 04.12)', () => {
    const withGroup = (extra: Record<string, unknown>) => ({ ...FULL, ...extra }) as TourFaqInput;
    for (const extra of [
      { group_size_unlimited: true, max_participants: 30 },
      { group_size_unlimited: false, max_participants: 15 },
      { group_size_unlimited: null, max_participants: 8, min_participants: 2 },
    ]) {
      const items = tourFaq(withGroup(extra), { acceptsPayments: false });
      expect(items.some((i) => /групп|человек в|до \d+ человек/i.test(i.question))).toBe(false);
      expect(items.some((i) => /Группа не ограничена|Группа до|одна заявка на сайте/i.test(i.answer))).toBe(false);
    }
  });

  it('в ответе «сколько стоит» нет цифр цены — только ссылка на карточку, и без единицы цены тоже', () => {
    const withUnit = byQ(tourFaq(FULL, { acceptsPayments: false }))['Сколько стоит тур «Вулкан Горелый»?'];
    const noUnit = byQ(tourFaq({ ...FULL, price_unit: null, base_price: '15000' }, { acceptsPayments: false }))['Сколько стоит тур «Вулкан Горелый»?'];
    expect(noUnit).toBe(withUnit);
    expect(noUnit).toContain(`${CANONICAL_BASE_URL}/catalog/tours/gorelyy-test`);
    expect(noUnit).not.toMatch(/\d{2,}|₽|руб|за человека/);
  });

  it('без id и slug вопроса про цену нет: ссылать некуда', () => {
    const { id: _id, slug: _slug, ...noRef } = FULL;
    const qa = byQ(tourFaq(noRef, { acceptsPayments: false }));
    expect(Object.keys(qa).some((q) => q.startsWith('Сколько стоит'))).toBe(false);
  });
});

describe('слово «бесплатная» в ответах FAQ (Связной 12.12)', () => {
  it('«Бесплатная отмена» в ответе об отмене становится «отмена без удержания»', () => {
    expect(withoutFreeWord('Бесплатная отмена за 3 дня')).toBe('Отмена без удержания за 3 дня');
    expect(withoutFreeWord('Возможна бесплатная отмена за 3 дня')).toBe('Возможна отмена без удержания за 3 дня');
    expect(withoutFreeWord('Отмена бесплатно за 2 дня')).toBe('Отмена без удержания за 2 дня');
    expect(withoutFreeWord('Позже удерживается 50%')).toBe('Позже удерживается 50%');
  });

  it('ни в вопросах, ни в ответах FAQ слова «бесплатн…» нет', () => {
    const items = tourFaq(FULL, { acceptsPayments: false });
    expect(items.length).toBeGreaterThan(3);
    for (const it of items) expect(`${it.question} ${it.answer}`).not.toMatch(/бесплатн/i);
  });
});

describe('карточка тура: блок и разметка из одного массива', () => {
  const TOUR = {
    id: 62, title: 'Вулкан Горелый', description: 'Подъём к кратеру.', short_description: null,
    base_price: '15000', price_old: null, price_unit: 'per_person', activity_type: 'trekking', location_type: 'volcano',
    location_name: 'Горелый', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
    pickup_details: null, cancellation_policy: 'Бесплатная отмена за 3 дня до тура', tour_image: null, photos: [],
    duration_hours: '10', duration_type: 'day', multi_day_count: null,
    difficulty: 'medium', included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
    seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Край Вулканов',
    operator_id: 'p-1', operator_contacts: null,
  };

  it('видимые вопросы и FAQPage совпадают; группы-заглушки нет', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const section = screen.getByTestId('faq-section');
    expect(within(section).getByRole('heading', { name: 'Вопросы и ответы' })).toBeTruthy();
    // Свёрнутый список на нативном <details>: вопрос — summary, ответ — абзац рядом.
    const visible = [...section.querySelectorAll('details')].map((d) => [
      d.querySelector('summary > span')?.textContent,
      d.querySelector('p')?.textContent,
    ]);
    const expected = tourFaq(TOUR, { acceptsPayments: platformAcceptsPayments() }).map((i) => [i.question, i.answer]);
    expect(visible).toEqual(expected);
    expect(visible.map(([q]) => q)).toContain('Сколько стоит тур «Вулкан Горелый»?');
    const priceVisible = visible.find(([q]) => String(q).startsWith('Сколько стоит'));
    expect(priceVisible?.[1]).toBe(`Актуальная цена — на странице этого тура: ${CANONICAL_BASE_URL}${tourPath(TOUR)}.`);
    expect(priceVisible?.[1]).not.toMatch(/₽|руб/);
    expect(priceVisible?.[1]).not.toMatch(/15\s*000|15000/);
    expect(visible.some(([q]) => String(q).startsWith('Сколько человек'))).toBe(false);

    const ld = [...container.querySelectorAll('script[type="application/ld+json"]')]
      .map((s) => JSON.parse(s.textContent ?? '{}') as { '@type'?: string; mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> })
      .find((j) => j['@type'] === 'FAQPage');
    expect(ld, 'разметки FAQPage нет').toBeDefined();
    expect(ld!.mainEntity!.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(visible);
  });

  it('строка под кнопкой заявки и ответ об оплате говорят одно: заявка не бронь, подтверждает оператор', () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const accepts = platformAcceptsPayments();
    // Ответ в FAQ — прежний, из tourPaymentLine; под кнопкой — короткая строка макета v2.
    expect(screen.getAllByText(tourPaymentLine(accepts)).length).toBeGreaterThanOrEqual(1);
    const note = screen.getByText(tourRequestNote(accepts));
    expect(note.textContent).toMatch(/Заявка — не бронь/);
    expect(note.textContent).toMatch(/оператор/);
    // Про оплату обе строки говорят одинаково: платежей Ведар не берёт, пока выключатель выключен.
    expect(/Ведар не берёт/.test(note.textContent ?? '')).toBe(!accepts);
    expect(/Ведар платежи не принимает/.test(tourPaymentLine(accepts))).toBe(!accepts);
  });

  it('карточка с подготовленными ответами: один FAQPage, а вопросы влиты в тот же список', () => {
    const curated = {
      duration: { question: 'Сколько длится тур «Вулкан Горелый»?', answer: 'Тур длится 10 часов.' },
      includes: { question: 'Что входит в стоимость тура «Вулкан Горелый»?', answer: 'В стоимость входит гид.' },
    };
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} curatedFaq={curated} />);
    const ld = [...container.querySelectorAll('script[type="application/ld+json"]')]
      .map((s) => JSON.parse(s.textContent ?? '{}') as { '@type'?: string; mainEntity?: Array<{ name: string }> })
      .filter((j) => j['@type'] === 'FAQPage');
    expect(ld).toHaveLength(1);
    const names = ld[0].mainEntity!.map((q) => q.name);
    expect(names.filter((n) => n.startsWith('Сколько длится'))).toHaveLength(1);
    expect(names).toContain('Что входит в стоимость тура «Вулкан Горелый»?');
  });
});
