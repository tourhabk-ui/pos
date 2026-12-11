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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Заявка — только после входа (слово владельца 11.12): в этих проверках человек вошёл.
// Правило само — tests/unit/lead-sign-in-required.test.ts и lead-sign-in-gate.test.tsx.
vi.mock('@/lib/leads/require-lead-sign-in', () => ({
  requireLeadSignIn: vi.fn(async () => ({ userId: 'u-test', email: 't@test', role: 'tourist' })),
}));
vi.mock('@/hooks/use-lead-sign-in', () => ({ useLeadSignIn: () => ({ state: 'signed_in', signedOut: () => {} }) }));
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
import { chatBookingForm, chatTourCards } from '@/lib/ai/chat-tour-cards';
import type { TourSuggestion } from '@/lib/ai/booking-intent';
import { BookingFormCard, TourMiniCard } from '@/app/kuzmich/_KuzmichClient';
import { BookingWidget, WidgetTourCard } from '@/components/kuzmich/KuzmichWidget';
import RequestClient from '@/app/request/_RequestClient';
import { TourCard as AssistantTourCard } from '@/app/ai-assistant/_AIAssistantClient';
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

  it('форма брони: цена из базы «18000.00» — число, цены нет — null, а не 0', () => {
    const priced = chatBookingForm(suggestion('18000.00', 'per_person'), { date: '2026-12-20', guests: 3 });
    expect(priced.tourPrice).toBe(18000);
    expect(priced).toMatchObject({ priceUnit: 'per_person', prefillDate: '2026-12-20', prefillGuests: 3 });
    const empty = chatBookingForm(suggestion(null, 'per_tour'), {});
    expect(empty.tourPrice).toBeNull();
    expect(empty).toMatchObject({ prefillDate: null, prefillGuests: null });
    // Та же форма — в карточку брони: цены нет — «цена у оператора», не «0 р.».
    render(<BookingFormCard data={empty as unknown as React.ComponentProps<typeof BookingFormCard>['data']} onConfirmed={vi.fn()} />);
    expect(flat(screen.getByText('Итого:').nextElementSibling?.textContent)).toBe(PRICE_AT_OPERATOR);
  });

  it('ответ чата собирает карточки и форму брони только общими сборками (запрет)', () => {
    // Запрет, не поиск присутствия: форма и карточки не собираются в роуте
    // руками — иначе цена снова уходит строкой или нулём мимо проверки выше.
    const src = readFileSync(join(process.cwd(), 'app/api/ai/chat/route.ts'), 'utf8');
    expect(src).not.toMatch(/tours:\s*\[?\.{0,3}tourSuggestions\b/);
    expect(src).not.toMatch(/\btourPrice\s*:/);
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

  it('цена пришла строкой «60000.00» (другой источник, старый сервер в окне выката) — та же сумма, не 0', () => {
    const data = { ...base, tourPrice: '60000.00' as unknown as number, priceUnit: 'per_person' };
    render(<BookingFormCard data={data} onConfirmed={vi.fn()} />);
    expect(flat(screen.getByText('Итого:').nextElementSibling?.textContent)).toBe('60 000 р.');
  });
});

describe('страница /ai-assistant — третий читатель того же ответа', () => {
  it('«18000.00» — «18 000 ₽ за человека», без «от»; цены нет — «цена у оператора», не «0 ₽»', () => {
    const [priced, empty] = chatTourCards([suggestion('18000.00', 'per_person'), suggestion(null, 'per_person')]);
    const a = render(<AssistantTourCard tour={priced} />);
    const text = flat(a.container.textContent);
    expect(text).toContain('18 000 ₽ за человека');
    expect(text).not.toMatch(/от \d/);
    cleanup();
    const b = render(<AssistantTourCard tour={empty} />);
    expect(flat(b.container.textContent)).toContain(PRICE_AT_OPERATOR);
    expect(flat(b.container.textContent)).not.toMatch(/(^|\s)0 ₽/);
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

/**
 * Обещания, которых код не держит (#3955). «Только когда возьмёт» — тоже:
 * добивка заявок без адресата шлёт имя и телефон в MAX оператору без взятия
 * (app/api/cron/leads-followup), и обещать скрытие до взятия нельзя.
 */
const BROKEN_PROMISES = [/в течение часа/i, /15 секунд/i, /3 лучших/i, /три лучших/i, /перезвон/i, /свяжется с вами скоро/i, /только когда возьм/i, /получить предложение/i];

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
    // Все три шага — дословно: обещание, которого код не держит, не вернётся.
    expect(text).toContain('Заявку видят администратор Ведара и компании на витрине');
    expect(text).toContain('ИИ подбирает к ней до трёх туров из каталога');
    expect(text).toContain('Ответ — по телефону, который вы оставили: от оператора или администратора');
    expect(text).toContain('Имя и телефон получат туроператоры — партнёры Ведара, для связи по заявке');
    expect(text).toContain('Срок ответа мы не обещаем');
  });

  it('экран после отправки не обещает звонок, срок и предложение письмом', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/api/leads')
      ? new Response(JSON.stringify({ success: true, id: 'lead-1' }), { status: 201, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } }))));
    const { container } = render(<RequestClient />);
    fireEvent.change(document.getElementById('request-name') as HTMLInputElement, { target: { value: 'Тест Тестов' } });
    fireEvent.change(document.getElementById('request-phone') as HTMLInputElement, { target: { value: '+79990000000' } });
    fireEvent.click(document.getElementById('pd-consent-request') as HTMLInputElement);
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(screen.getByText('Заявка принята!')).toBeTruthy());
    const text = flat(container.textContent);
    for (const re of BROKEN_PROMISES) expect(text).not.toMatch(re);
    expect(text).toContain('Ответят по телефону, который вы оставили');
  });
});
