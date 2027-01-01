// @vitest-environment jsdom
/**
 * Разделы сайта в поиске шапки (01.01). «Трансфер из аэропорта», «где жить» и
 * «погода» отвечали «Ничего не найдено» при живых разделах. Проверяется то, что
 * видит человек: раздел первым, сразу, и при сбое сервера; пустой ответ — с
 * выходом к Кузьмичу.
 */
import { existsSync, readdirSync } from 'node:fs';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { GlobalSearchModal } from '@/components/search/GlobalSearchModal';
import { SITE_SECTIONS, sectionsForQuery } from '@/lib/search/section-search';

/** Страница раздела — в его каталоге или в группе маршрутов `(list)`. */
const hasPage = (href: string) => existsSync(`app${href}`)
  && ['.', ...readdirSync(`app${href}`).filter((d) => d.startsWith('('))].some((d) => existsSync(`app${href}/${d}/page.tsx`));

const hrefs = (q: string) => sectionsForQuery(q).first.map((s) => s.href);

async function type(q: string): Promise<HTMLElement> {
  render(<GlobalSearchModal />);
  act(() => { window.dispatchEvent(new Event('open-search')); });
  const input = await screen.findByLabelText('Что ищем');
  fireEvent.change(input, { target: { value: q } });
  return input;
}

const answer = (data: unknown[]) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
  ok: true, status: 200, json: () => Promise.resolve({ success: true, data }),
}));

beforeEach(() => { push.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('раздел по запросу', () => {
  it.each([
    ['трансфер из аэропорта', '/transfers'],
    ['такси', '/transfers'],
    ['рейсы', '/flights'],
    ['где жить', '/accommodations'],
    ['жильё в Эссо', '/accommodations'],
    ['аренда авто', '/car-rental'],
    ['прокат палатки', '/gear'],
    ['погода на Авачинском', '/weather'],
    ['заблудились', '/sos'],
    ['регистрация МЧС', '/register'],
    ['сколько стоит', '/skolko-stoit-poezdka-na-kamchatku'],
    ['сколько стоит поездка на Камчатку', '/skolko-stoit-poezdka-na-kamchatku'],
    ['когда лучше ехать на Камчатку', '/kogda-ehat-na-kamchatku'],
    ['что взять с собой', '/prepare'],
    ['машина с водителем', '/transfers'],
    ['машина под заказ', '/transfers'],
    ['аренда авто с водителем', '/transfers'],
    ['машина без водителя', '/car-rental'],
    ['регистрация группы', '/register'],
    ['регистрация аккаунта', '/auth/login'],
    ['гостиница у аэропорта', '/accommodations'],
    ['погода в аэропорту', '/weather'],
    ['аэропорт Елизово', '/transfers'],
    ['из аэропорта в гостиницу', '/transfers'],
    ['задержки в аэропорту', '/flights'],
    ['когда ехать в июле', '/kogda-ehat-na-kamchatku'],
    ['когда лучше приехать', '/kogda-ehat-na-kamchatku'],
    ['аренда машин', '/car-rental'],
    ['прокат палаток', '/gear'],
    ['аренда одежды', '/gear'],
    ['машину в аэропорт под заказ', '/transfers'],
    ['машины под заказ', '/transfers'],
    ['вход в кабинет', '/auth/login'],
    ['гостиница близ аэропорта', '/accommodations'],
    ['когда приедем', '/kogda-ehat-na-kamchatku'],
    ['прокат курток', '/gear'],
    ['прокат в городе на сутки', '/car-rental'],
  ])('«%s» → %s', (q, href) => {
    expect(hrefs(q)[0]).toBe(href);
  });

  it.each(['вулкан горелый', 'медведи', 'рыбалка зимой', 'гидротермальный', 'Халактырский пляж', 'Карымский', '',
    'водительские права', 'сколько стоит тур на вулкан', 'когда идёт лосось', 'сезон рыбалки', 'взять тур', 'прокат снегоходов', 'вход в кальдеру'])(
    '«%s» — о местах и турах: раздела нет', (q) => expect(hrefs(q)).toEqual([]),
  );

  it('общее слово рядом с другим предметом раздел не прячет, а ставит под найденным', () => {
    const after = (q: string) => sectionsForQuery(q).after.map((s) => s.href);
    expect(after('сколько стоит тур на вулкан')).toEqual(['/skolko-stoit-poezdka-na-kamchatku']);
    expect(after('прокат снегоходов')).toContain('/car-rental');
    expect(after('вулкан горелый')).toEqual([]);
  });

  it('не больше двух разделов, и у каждого есть страница', () => {
    expect(hrefs('прокат аренда рейс погода гид карта').length).toBe(2);
    for (const s of SITE_SECTIONS) expect(hasPage(s.href), s.href).toBe(true);
  });
});

describe('поиск в шапке', () => {
  it('раздел стоит раньше туров, Enter открывает его, не дожидаясь сервера', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const input = await type('трансфер из аэропорта');
    expect(screen.getByText('Трансфер')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/transfers');
  });

  it('найденные туры остаются ниже раздела', async () => {
    answer([{ id: 't1', type: 'tour', title: 'Тур с трансфером', href: '/catalog/tours/t1' }]);
    await type('трансфер');
    const tour = await screen.findByText('Тур с трансфером');
    expect(screen.getByText('Трансфер').compareDocumentPosition(tour) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/Ничего не найдено/)).toBeNull();
  });

  it('раздел по общему слову — под турами, и Enter открывает тур', async () => {
    answer([{ id: 't1', type: 'tour', title: 'Восхождение на Горелый', href: '/catalog/tours/t1' }]);
    const input = await type('сколько стоит тур на вулкан');
    const section = await screen.findByText('Сколько стоит поездка');
    const tour = screen.getByText('Восхождение на Горелый');
    expect(tour.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/catalog/tours/t1');
  });

  it('раздел, который сервер тоже нашёл, показан один раз', async () => {
    answer([{ id: 'p', type: 'page', title: 'Карта Камчатки', href: '/map' }, { id: 't1', type: 'tour', title: 'Тур', href: '/catalog/tours/t1' }]);
    await type('карта');
    await screen.findByText('Тур', { selector: 'p' });
    expect(screen.getAllByText('Карта Камчатки')).toHaveLength(1);
  });

  it('сервер не ответил — раздел всё равно виден', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сети нет')));
    await type('погода');
    expect(await screen.findByText('Поиск сейчас не работает')).toBeTruthy();
    expect(screen.getByText('Погода на Камчатке')).toBeTruthy();
  });

  it('ничего нет — ссылка к Кузьмичу с тем же вопросом', async () => {
    answer([]);
    await type('абракадабра');
    const link = await screen.findByRole('link', { name: /Спросить Кузьмича/ });
    expect(link.getAttribute('href')).toBe(`/ai-assistant?q=${encodeURIComponent('абракадабра')}`);
  });
});
