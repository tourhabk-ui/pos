/**
 * Цена в чате Кузьмича и честные обещания страницы заявки (#3955, решение
 * Фло 30.11: «цена числом, „цена у оператора“ вместо „от 0 ₽“, честные
 * тексты обещаний»).
 *
 * Что было:
 *   - `operator_tours.base_price` — NUMERIC, node-postgres отдаёт его строкой
 *     «18000.00», а `toLocaleString` у строки возвращает её как есть: карточки
 *     чата на /kuzmich и в виджете писали «от 18000.00 ₽»; цены нет — падал
 *     `null.toLocaleString`, а сумма брони при пустой цене выходила «0 р.»;
 *   - виджет писал «₽/чел» у любой цены, хотя цена бывает за группу;
 *   - /kuzmich обещал «менеджер перезвонит в течение часа», /request —
 *     «за 15 секунд», «3 лучших тура» и звонок в течение часа. Ни срока, ни
 *     звонка, ни числа туров код не держит.
 *
 * Цена одного тура — одна строка на все поверхности (`priceWithUnitWords`,
 * #3487 17.11, без «от»). Судит рендер: что видит человек.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/image', () => ({
  default: (props: { alt?: string }) => <span role="img" aria-label={props.alt ?? ''} />,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/catalog',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { PRICE_AT_OPERATOR, priceNumber } from '@/lib/tours/price-label';
import { chatTourCards } from '@/lib/ai/chat-tour-cards';
import type { TourSuggestion } from '@/lib/ai/booking-intent';
import { BookingFormCard, TourMiniCard } from '@/app/kuzmich/_KuzmichClient';
import { BookingWidget, WidgetTourCard } from '@/components/kuzmich/KuzmichWidget';
import RequestClient from '@/app/request/_RequestClient';
import { metadata as requestMetadata } from '@/app/request/page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Пробелы тысяч у toLocaleString('ru-RU') — неразрывные; сравниваем обычные. */
const flat = (s: string | null | undefined) => (s ?? '').replace(/[  \s]+/g, ' ').trim();

/** Строка тура так, как её отдаёт читатель базы: NUMERIC — строкой. */
function suggestion(base_price: string | null, price_unit: string | null): TourSuggestion {
  return {
    id: 41,
    slug: null,
    title: 'Вулкан Плоский Толбачик',
    description: null,
    // Тип называет цену числом, а node-postgres кладёт строку — ровно этот
    // расход и чинится (#3955).
    base_price: base_price as unknown as number,
    price_unit,
    multi_day_count: 4,
    duration_hours: null,
    activity_type: 'trekking',
    location_type: null,
    location: 'Толбачик',
    tour_image: null,
    operator_name: 'Край Вулканов',
    operator_slug: null,
    operator_public: null,
  };
}

describe('цена тура числом на выходе сервера чата', () => {
  it('priceNumber: строка NUMERIC — число, пустое и ноль — null', () => {
    expect(priceNumber('18000.00')).toBe(18000);
    expect(priceNumber(60000)).toBe(60000);
    expect(priceNumber('0')).toBeNull();
    expect(priceNumber(0)).toBeNull();
    expect(priceNumber(-5)).toBeNull();
    expect(priceNumber(null)).toBeNull();
    expect(priceNumber(undefined)).toBeNull();
    expect(priceNumber('')).toBeNull();
    expect(priceNumber('цена')).toBeNull();
    expect(priceNumber(Number.NaN)).toBeNull();
    expect(priceNumber({})).toBeNull();
  });

  it('chatTourCards: строка из базы уходит числом, пустая цена — null, остальное как было', () => {
    const [priced, empty] = chatTourCards([suggestion('18000.00', 'per_person'), suggestion(null, 'per_tour')]);
    expect(priced.base_price).toBe(18000);
    expect(typeof priced.base_price).toBe('number');
    expect(priced.price_unit).toBe('per_person');
    expect(priced.title).toBe('Вулкан Плоский Толбачик');
    expect(empty.base_price).toBeNull();
    expect(empty.price_unit).toBe('per_tour');
  });

  it('ответ чата не отдаёт сырые строки читателя', () => {
    // Запрет, не поиск присутствия: прежние формы ответа не возвращаются.
    const src = readFileSync(join(process.cwd(), 'app/api/ai/chat/route.ts'), 'utf8');
    expect(src).not.toMatch(/tours:\s*tourSuggestions\b/);
    expect(src).not.toMatch(/tourPrice:\s*bookingFormTour\.base_price\b/);
  });
});

describe('карточка тура в чате /kuzmich', () => {
  it('цена из базы «18000.00» — «18 000 ₽ за человека», без копеек и без «от»', () => {
    const [card] = chatTourCards([suggestion('18000.00', 'per_person')]);
    const { container } = render(<TourMiniCard tour={card} />);
    const text = flat(container.textContent);
    expect(text).toContain('18 000 ₽ за человека');
    expect(text).not.toContain('.00');
    expect(text).not.toMatch(/от \d/);
  });

  it('цены нет — «цена у оператора», не «от 0 ₽» и не падение', () => {
    const [card] = chatTourCards([suggestion(null, 'per_person')]);
    const { container } = render(<TourMiniCard tour={card} />);
    const text = flat(container.textContent);
    expect(text).toContain(PRICE_AT_OPERATOR);
    expect(text).not.toMatch(/0 ₽/);
  });

  it('цена за группу названа за группу', () => {
    const [card] = chatTourCards([suggestion('165000.00', 'per_tour')]);
    const { container } = render(<TourMiniCard tour={card} />);
    expect(flat(container.textContent)).toContain('165 000 ₽ за группу');
  });
});

describe('карточка брони в чате /kuzmich: сумма', () => {
  const base = { tourId: 41, tourTitle: 'Вулкан Плоский Толбачик', tourImage: null, operatorName: 'Край Вулканов' };

  it('цены нет — «Итого: цена у оператора», не «0 р.»', () => {
    render(<BookingFormCard data={{ ...base, tourPrice: null, priceUnit: 'per_person' }} onConfirmed={vi.fn()} />);
    const total = screen.getByText('Итого:').nextElementSibling;
    expect(flat(total?.textContent)).toBe(PRICE_AT_OPERATOR);
  });

  it('цена есть — сумма по единице цены', () => {
    render(<BookingFormCard data={{ ...base, tourPrice: 60000, priceUnit: 'per_person' }} onConfirmed={vi.fn()} />);
    const total = screen.getByText('Итого:').nextElementSibling;
    expect(flat(total?.textContent)).toBe('60 000 р.');
  });
});

describe('виджет Кузьмича', () => {
  it('мини-карточка: «18000.00» — «18 000 ₽ за человека»; цены нет — «цена у оператора»', () => {
    const [priced, empty] = chatTourCards([suggestion('18000.00', 'per_person'), suggestion(null, null)]);
    const a = render(<WidgetTourCard t={priced} />);
    expect(flat(a.container.textContent)).toContain('18 000 ₽ за человека');
    expect(flat(a.container.textContent)).not.toContain('.00');
    cleanup();
    const b = render(<WidgetTourCard t={empty} />);
    expect(flat(b.container.textContent)).toContain(PRICE_AT_OPERATOR);
  });

  it('форма брони: цена за группу не подписана «/чел»', () => {
    const { container } = render(
      <BookingWidget data={{ tourId: 67, tourTitle: 'Вертолёт к нересту', tourPrice: 165000, priceUnit: 'per_tour', tourImage: null, operatorName: 'Местечко Камчатка' }} onDone={vi.fn()} />,
    );
    const text = flat(container.textContent);
    expect(text).toContain('165 000 ₽ за группу');
    expect(text).not.toContain('/чел');
  });

  it('форма брони: цены нет — «цена у оператора»', () => {
    const { container } = render(
      <BookingWidget data={{ tourId: 67, tourTitle: 'Вертолёт к нересту', tourPrice: null, tourImage: null, operatorName: 'Местечко Камчатка' }} onDone={vi.fn()} />,
    );
    expect(flat(container.textContent)).toContain(PRICE_AT_OPERATOR);
  });
});

/** Обещания, которых код не держит (#3955). */
const BROKEN_PROMISES = [/в течение часа/i, /15 секунд/i, /3 лучших/i, /три лучших/i, /перезвон/i, /свяжется с вами скоро/i];

describe('страница заявки /request', () => {
  it('не обещает срок, звонок и число туров', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })));
    const { container } = render(<RequestClient />);
    const text = flat(container.textContent);
    for (const re of BROKEN_PROMISES) expect(text).not.toMatch(re);
    expect(text).not.toMatch(/AI подберёт/);
    expect(flat(String(requestMetadata.description))).not.toMatch(/15 секунд|3 лучших/);
  });

  it('называет, что происходит с заявкой на деле', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })));
    const { container } = render(<RequestClient />);
    const text = flat(container.textContent);
    expect(text).toContain('Заявку видят администратор Ведара и компании на витрине');
    expect(text).toContain('Имя и телефон компания узнает, только когда возьмёт заявку');
    expect(text).toContain('Срок ответа мы не обещаем');
  });
});
