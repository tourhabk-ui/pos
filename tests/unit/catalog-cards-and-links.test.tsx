/**
 * #3989 (аудит сайта 01.12, пункт 2) и шаг 5 Эскиза (13.12): каталог на телефоне —
 * по 24 полные карточки на странице, остальные туры — на следующих страницах
 * пагинации /catalog?page=N.
 *
 * До 13.12 первые 24 тура шли карточками, остальные — строками «название,
 * компания» хвостом под ними (страница 24 348 px). Хвост снят: на странице
 * 24 карточки и одна строка ссылок «‹ 1 2 3 4 ›». Первый HTML каждой страницы
 * несёт её туры, у каждого тура ровно одно место (страница) и ссылка на его
 * карточку есть в HTML какой-то из страниц; робот поисковика «Показать ещё» не
 * нажимает, ссылки пагинации ходит (catalog-links-all-tours.test.ts — сервер
 * по-прежнему читает все туры до потолка роута).
 *
 * Сторож судит рендер витрины (правило 13.10). Подробно пагинацию держит
 * tours-step5-polish-1312.test.tsx.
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
  id: n, slug: 'tur-' + n, title: 'Тур номер ' + n, description: 'Полное описание тура', short_description: null,
  base_price: 25000, price_old: null, price_unit: 'per_person', activity_type: 'fishing', location_type: 'river',
  location_name: 'Река Быстрая', tour_image: '/images/activities/fishing.jpg', operator_name: 'Компания ' + (n % 7),
  operator_id: 'p' + (n % 7), operator_verified: null, operator_slug: 'op' + (n % 7), operator_public: true, bookings_count: 0,
  duration_hours: 10, duration_type: 'single_day', multi_day_count: null, difficulty: 'easy', included: null,
  season_start: iso(-30), season_end: iso(60), has_availability: false,
});
const tours = (count: number) => Array.from({ length: count }, (_, i) => tour(i + 1));
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });

function storefront(list: Tour[], total = list.length, initialPage = 1) {
  return render(<MarketplaceClient initialTours={list} initialTotal={total} initialKey={KEY} summary={null} initialPage={initialPage} />);
}
/** Туры полными карточками — по фото: у карточки фото с названием тура. */
const cardTitles = () => screen.queryAllByRole('img', { name: /^Тур номер \d+$/ }).map((img) => img.getAttribute('alt'));
const pagination = () => screen.queryByRole('navigation', { name: 'Страницы каталога' });
async function flush() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }

describe('каталог: 24 карточки на странице, остальные туры — на страницах пагинации', () => {
  it('держит число карточек 24', () => {
    expect(CATALOG_FULL_CARDS).toBe(24);
  });

  it('77 туров — 24 карточки на 1-й странице и пагинация из 4 страниц; хвоста строк-ссылок нет', () => {
    const all = tours(77);
    storefront(all);
    const titles = all.map((t) => t.title);
    expect(cardTitles()).toEqual(titles.slice(0, 24));
    expect(screen.queryByRole('list', { name: /в этой выдаче/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: /в этой выдаче/ })).toBeNull();
    expect(screen.getByText('Страница 1 из 4. Показано 24 из 77 туров')).toBeInTheDocument();
    const nav = pagination() as HTMLElement;
    expect(within(nav).getAllByRole('link').filter((a) => /^\d+$/.test(a.textContent ?? ''))).toHaveLength(4);
  });

  it('каждый тур стоит ровно на одной странице, в порядке выдачи; ссылка на его карточку есть в HTML этой страницы', () => {
    const all = tours(77);
    const seen: string[] = [];
    for (const page of [1, 2, 3, 4]) {
      const { container, unmount } = storefront(all, all.length, page);
      const here = cardTitles().map(String);
      seen.push(...here);
      const hrefs = new Set([...container.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')));
      const pageTours = all.slice((page - 1) * 24, page * 24);
      expect(pageTours.filter((t) => !hrefs.has(tourPath(t))).map((t) => t.title)).toEqual([]);
      unmount();
    }
    expect(seen).toEqual(all.map((t) => t.title));
  });

  it('10 туров — 10 карточек, без пагинации и кнопки', () => {
    storefront(tours(10));
    expect(cardTitles()).toHaveLength(10);
    expect(pagination()).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
    expect(screen.getByText('Показано 10 из 10 туров')).toBeInTheDocument();
  });

  it('сервер назвал всего меньше, чем прислал, — счёт по присланному, страницы по присланному', () => {
    storefront(tours(30), 20);
    expect(screen.getByText('Страница 1 из 2. Показано 24 из 30 туров')).toBeInTheDocument();
    expect(within(pagination() as HTMLElement).getByRole('link', { name: 'Страница 2' }).getAttribute('href')).toBe('/catalog?page=2');
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
  });

  it('ровно 24 тура — 24 карточки, без пагинации и кнопки', () => {
    storefront(tours(24));
    expect(cardTitles()).toHaveLength(24);
    expect(pagination()).toBeNull();
    expect(screen.queryByRole('button', { name: /Показать ещё/ })).toBeNull();
  });

  it('номер страницы больше последней — последняя страница, а не пустой экран', () => {
    storefront(tours(30), 30, 9);
    expect(cardTitles()).toEqual(tours(30).slice(24).map((t) => t.title));
  });

  it('смена фильтра — снова первая страница по новой выдаче', async () => {
    const all = tours(77);
    const reversed = [...all].reverse().map((t) => t.title);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ tours: [...all].reverse(), total: 77 }), { status: 200 }));
    storefront(all, 77, 3);
    expect(cardTitles()).toEqual(all.slice(48, 72).map((t) => t.title));

    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_asc' } });
    await flush();
    expect(cardTitles()).toEqual(reversed.slice(0, 24));
  });
});
