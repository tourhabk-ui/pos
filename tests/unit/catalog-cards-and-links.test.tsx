/**
 * #3989 (аудит сайта 01.12, пункт 2): каталог на телефоне — 24 полные
 * карточки, остальные туры выдачи видимым списком ссылок.
 *
 * Первый HTML /catalog несёт всю выдачу (CATALOG_FIRST_PAGE, сторож 08.11 в
 * catalog-links-all-tours.test.ts): робот поисковика «Показать ещё» не
 * нажимает, и у трети туров не было ни одной ссылки из каталога. Но 77
 * карточек с фото, ценой и кнопками — длинная тяжёлая страница на телефоне.
 * Теперь карточек 24, остальные туры — строкой «название, компания» со
 * ссылкой на карточку тура. У каждого тура ровно одно место: карточка или
 * строка списка, и ссылка на его страницу есть в HTML.
 *
 * Сторож судит рендер витрины (правило 13.10).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, within, fireEvent, act } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient, { CATALOG_FULL_CARDS } from '@/components/marketplace/MarketplaceClient';
import { tourPath } from '@/lib/tours/tour-url';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Tour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const tour = (n: number): Tour => ({
  id: n, slug: `tur-${n}`, title: `Тур номер ${n}`, description: 'Полное описание тура', short_description: null,
  base_price: 25000, price_old: null, price_unit: 'per_person', activity_type: 'fishing', location_type: 'river',
  location_name: 'Река Быстрая', tour_image: '/images/activities/fishing.jpg', operator_name: `Компания ${n % 7}`,
  operator_id: `p${n % 7}`, operator_verified: null, operator_slug: `op${n % 7}`, operator_public: true, bookings_count: 0,
  duration_hours: 10, duration_type: 'single_day', multi_day_count: null, difficulty: 'easy', included: null,
  season_start: iso(-30), season_end: iso(60), has_availability: false,
});
const tours = (count: number) => Array.from({ length: count }, (_, i) => tour(i + 1));
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });

function storefront(list: Tour[], total = list.length) {
  return render(<MarketplaceClient initialTours={list} initialTotal={total} initialKey={KEY} summary={null} />);
}
/** Туры полными карточками — по фото: у карточки фото с названием тура, у строки списка фото нет. */
const cardTitles = () => screen.queryAllByRole('img', { name: /^Тур номер \d+$/ }).map((img) => img.getAttribute('alt'));
/** Лёгкий список под карточками. */
const moreList = () => screen.queryByRole('list', { name: /в этой выдаче/ });
const listTitles = () => {
  const ul = moreList();
  return ul ? within(ul).getAllByRole('link').map((a) => a.textContent) : [];
};
async function flush() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }

describe('каталог: 24 карточки, остальные туры — списком ссылок', () => {
  it('держит число карточек 24', () => {
    expect(CATALOG_FULL_CARDS).toBe(24);
  });

  it('77 туров — 24 карточки и 53 строки списка; каждый тур ровно в одном месте, в порядке выдачи', () => {
    const all = tours(77);
    storefront(all);
    const titles = all.map((t) => t.title);
    expect(cardTitles()).toEqual(titles.slice(0, 24));
    expect(listTitles()).toEqual(titles.slice(24));
    for (const t of all) {
      const n = cardTitles().filter((x) => x === t.title).length + listTitles().filter((x) => x === t.title).length;
      expect(n, t.title).toBe(1);
    }
    expect(screen.getByText('Показано 24 из 77 туров, ещё 53 — списком ниже')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ещё 53 тура в этой выдаче' })).toBeInTheDocument();
  });

  it('строка списка — название тура ссылкой на его карточку и компания; без фото и кнопок', () => {
    const all = tours(77);
    storefront(all);
    const ul = moreList() as HTMLElement;
    const rows = within(ul).getAllByRole('listitem');
    expect(rows).toHaveLength(53);
    const row = rows[0];
    const link = within(row).getByRole('link');
    expect(link.getAttribute('href')).toBe(tourPath(all[24]));
    expect(link.textContent).toBe('Тур номер 25');
    expect(row.textContent).toContain(all[24].operator_name);
    expect(within(row).queryByRole('img')).toBeNull();
    expect(within(row).queryByRole('button')).toBeNull();
    // Видимый текст страницы, а не скрытый блок: поисковик скрытое может не учесть.
    const section = ul.closest('section') as HTMLElement;
    expect(section.hidden).toBe(false);
    expect(section.className).not.toMatch(/\b(hidden|sr-only|invisible)\b/);
  });

  it('у каждого тура выдачи есть ссылка на его страницу в HTML каталога', () => {
    const all = tours(77);
    const { container } = storefront(all);
    const hrefs = new Set([...container.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
    const missing = all.filter((t) => !hrefs.has(tourPath(t))).map((t) => t.title);
    expect(missing).toEqual([]);
  });

  it('10 туров — 10 карточек, без списка и без кнопки', () => {
    storefront(tours(10));
    expect(cardTitles()).toHaveLength(10);
    expect(moreList()).toBeNull();
    expect(screen.queryByRole('heading', { name: /в этой выдаче/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
    expect(screen.getByText('Показано 10 из 10 туров')).toBeInTheDocument();
  });

  it('сервер назвал всего меньше, чем прислал, — счёт по присланному, кнопка открывает остальное', () => {
    storefront(tours(30), 20);
    expect(screen.getByText('Показано 24 из 30 туров, ещё 6 — списком ниже')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Показать ещё 6' })).toBeInTheDocument();
  });

  it('ровно 24 тура — 24 карточки, без списка и без кнопки', () => {
    storefront(tours(24));
    expect(cardTitles()).toHaveLength(24);
    expect(moreList()).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
  });

  it('«Показать ещё 24» открывает следующие карточки из загруженного — без запроса, в том же порядке, без повторов', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const all = tours(77);
    storefront(all);
    const titles = all.map((t) => t.title);

    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 24' }));
    await flush();
    expect(cardTitles()).toEqual(titles.slice(0, 48));
    expect(listTitles()).toEqual(titles.slice(48));

    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 24' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 5' }));
    await flush();
    expect(cardTitles()).toEqual(titles);
    expect(moreList()).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
    const catalogCalls = fetchSpy.mock.calls.filter((c) => String(c[0]).startsWith('/api/hub/marketplace/tours'));
    expect(catalogCalls).toEqual([]);
  });

  it('загруженное кончилось — дозапрос; ответ без новых туров — выдача перечитана с начала, и карточек прибавилось 24', async () => {
    const all = tours(75);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const sp = new URL(String(input), 'https://x').searchParams;
      // Страница 2 вернула только уже показанное (туры переехали между страницами).
      const page = sp.get('offset') === '50' ? all.slice(0, 25) : all.slice(0, Number(sp.get('limit')));
      return new Response(JSON.stringify({ tours: page, total: 75 }), { status: 200 });
    });
    storefront(all.slice(0, 50), 75);
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 24' }));
    await flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 24' }));
    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(cardTitles()).toEqual(all.slice(0, 72).map((t) => t.title));
    expect(listTitles()).toEqual(all.slice(72).map((t) => t.title));
  });

  it('смена фильтра — снова 24 карточки по новой выдаче', async () => {
    const all = tours(77);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ tours: [...all].reverse(), total: 77 }), { status: 200 }));
    storefront(all);
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё 24' }));
    await flush();
    expect(cardTitles()).toHaveLength(48);

    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_asc' } });
    await flush();
    expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes('sort=price_asc'))).toBe(true);
    const reversed = [...all].reverse().map((t) => t.title);
    expect(cardTitles()).toEqual(reversed.slice(0, 24));
    expect(listTitles()).toEqual(reversed.slice(24));
  });
});
