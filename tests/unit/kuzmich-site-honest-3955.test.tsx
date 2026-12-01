/**
 * #3955 (разбор 30.11), первая часть: Кузьмич на сайте и /request.
 *
 *  - Цена «от 18000.00 ₽»: PostgreSQL отдаёт NUMERIC строкой, а карточка чата
 *    звала `toLocaleString` у строки. Теперь цена приводится к числу там, где
 *    читается из базы (lib/ai/booking-intent), подпись одна
 *    (lib/tours/chat-price); нет цены — «цена по запросу», а не «от 0 ₽».
 *  - Обещания: «перезвонит в течение часа», «за 15 секунд», «3 лучших тура» —
 *    срока ответа и числа туров код не держит; заявку подбора получает
 *    менеджер Ведара (app/api/leads), туристу отвечает человек.
 *
 * Сторож судит рендер и ответ функции на подменённой базе (правило 13.10).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('next/image', () => ({
  default: (props: { alt?: string }) => <span role="img" aria-label={props.alt ?? ''} />,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/kuzmich',
  useSearchParams: () => new URLSearchParams(),
}));

import { chatTourPrice, priceNumber } from '@/lib/tours/chat-price';
import { findToursByIds, withPriceNumber } from '@/lib/ai/booking-intent';
import KuzmichClient from '@/app/kuzmich/_KuzmichClient';
import RequestClient from '@/app/request/_RequestClient';
import { metadata as requestMetadata } from '@/app/request/page';

afterEach(() => {
  cleanup();
  poolQuery.mockReset();
  vi.unstubAllGlobals();
});

const BROKEN_PROMISES = /в течение часа|15 секунд|3 лучших|тр[её]х лучших|квалифицир/i;

describe('цена тура в чате — числом, без «.00»', () => {
  it('строка из базы "18000.00" — число; NULL, ноль, мусор — null', () => {
    expect(priceNumber('18000.00')).toBe(18000);
    expect(priceNumber(25000)).toBe(25000);
    for (const v of [null, undefined, '', '0', 0, -5, 'abc', Number.NaN]) expect(priceNumber(v), String(v)).toBeNull();
  });

  it('подпись: «от 18 000 ₽» с единицей цены; цены нет — «цена по запросу», не «от 0 ₽»', () => {
    const text = chatTourPrice(18000, 'per_person').replace(/ /g, ' ');
    expect(text).toBe('от 18 000 ₽ за человека');
    expect(chatTourPrice(9000, 'per_tour').replace(/ /g, ' ')).toBe('от 9 000 ₽ за группу');
    expect(chatTourPrice(null, 'per_person')).toBe('цена по запросу');
    expect(chatTourPrice(0)).toBe('цена по запросу');
  });

  it('граница базы: туры по номерам отдают цену числом, NULL — null', async () => {
    poolQuery.mockResolvedValue({
      rows: [
        { id: 7, slug: 'a', title: 'Тур А', base_price: '18000.00', price_unit: 'per_person', operator_name: 'К' },
        { id: 8, slug: 'b', title: 'Тур Б', base_price: null, price_unit: 'per_person', operator_name: 'К' },
      ],
    });
    const got = await findToursByIds(['7', '8']);
    expect(got.map((t) => t.base_price)).toEqual([18000, null]);
    expect(withPriceNumber({ base_price: '41000.50' }).base_price).toBe(41000.5);
  });

  it('карточка тура в чате /kuzmich: «от 18 000 ₽ за человека», без «.00»; без цены — «цена по запросу»', async () => {
    const tours = [
      { id: 7, slug: 'vulkan', title: 'Вулкан Горелый', base_price: 18000, price_unit: 'per_person', tour_image: null, operator_name: 'Компания А', activity_type: null, location: null },
      { id: 8, slug: 'ryba', title: 'Рыбалка на Быстрой', base_price: null, price_unit: 'per_person', tour_image: null, operator_name: 'Компания Б', activity_type: null, location: null },
      // Строка, проскочившая мимо границы, тоже не даёт «.00».
      { id: 9, slug: 'more', title: 'Морская прогулка', base_price: '12500.00', price_unit: 'per_tour', tour_image: null, operator_name: 'Компания В', activity_type: null, location: null },
    ];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/ai/chat') && init?.method === 'POST') {
        return new Response(JSON.stringify({ data: { answer: 'Вот туры.', tours } }));
      }
      return new Response(JSON.stringify({ data: { messages: [] } }));
    }));
    Element.prototype.scrollIntoView = () => {};
    const { container } = render(<KuzmichClient />);
    const input = await screen.findByPlaceholderText(/Спросите про тур/);
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(input, { target: { value: 'туры на вулкан' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Вулкан Горелый');
    const text = (container.textContent ?? '').replace(/ /g, ' ');
    expect(text).toContain('от 18 000 ₽ за человека');
    expect(text).toContain('от 12 500 ₽ за группу');
    expect(text).toContain('цена по запросу');
    expect(text).not.toMatch(/\.00|от 0 ₽|NaN/);
  });
});

describe('обещания — только то, что делает код', () => {
  it('/request: нет «15 секунд», «3 лучших», «в течение часа»; названо, кто получает заявку', () => {
    const html = renderToStaticMarkup(<RequestClient />);
    expect(html).not.toMatch(BROKEN_PROMISES);
    expect(html).toContain('Заявку получает менеджер Ведара');
    expect(html).toContain('срок ответа мы не обещаем');
    expect(String(requestMetadata.description)).not.toMatch(BROKEN_PROMISES);
  });

  it('/kuzmich: строка под чатом без срока ответа', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { messages: [] } }))));
    Element.prototype.scrollIntoView = () => {};
    const { container } = render(<KuzmichClient />);
    expect(container.textContent ?? '').not.toMatch(BROKEN_PROMISES);
  });
});
