// @vitest-environment jsdom
/**
 * PR #4326, замечания Cursor Bugbot к пагинации /catalog:
 *  - страница отфильтрованной выдачи (?sort=price_asc&page=2) переживает
 *    перезагрузку и попадает в адрес при выборе страницы;
 *  - переход за последнюю страницу сохраняет остальные параметры адреса;
 *  - страницы за потолком одного запроса (100 туров) не уводят назад;
 *  - hreflang страницы N называет её же адрес, как canonical.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, cleanup, screen, within, fireEvent, act, waitFor } from '@testing-library/react';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  nav.replace.mockClear();
  window.history.replaceState(null, '', '/catalog');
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
const all77 = tours(77);
const cardTitles = () => screen.queryAllByRole('img', { name: /^Тур номер \d+$/ }).map((img) => img.getAttribute('alt'));
const src = (p: string) => readFileSync(p, 'utf8');
const lastUrl = () => String(nav.replace.mock.calls.at(-1)?.[0] ?? '');

describe('отфильтрованная выдача: страница в адресе', () => {
  it('открытие /catalog?sort=price_asc&page=2 показывает вторую страницу, адрес сохраняет page', async () => {
    window.history.replaceState(null, '', '/catalog?sort=price_asc&page=2');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ tours: all77, total: 77 }), { status: 200 }));
    render(<MarketplaceClient initialTours={all77} initialTotal={77} initialKey={KEY} summary={null} initialPage={2} />);
    await waitFor(() => expect(cardTitles()).toEqual(all77.slice(24, 48).map((t) => t.title)));
    await waitFor(() => expect(lastUrl()).toBe('/catalog?sort=price_asc&page=2'));
    const navEl = screen.getByRole('navigation', { name: 'Страницы каталога' });
    expect(navEl.querySelector('[aria-current="page"]')?.textContent).toBe('2');
  });

  it('выбор страницы в отфильтрованной выдаче пишет page в адрес, смена фильтра убирает его', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ tours: all77, total: 77 }), { status: 200 }));
    render(<MarketplaceClient initialTours={all77} initialTotal={77} initialKey={KEY} summary={null} initialPage={1} />);
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_asc' } });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const navEl = screen.getByRole('navigation', { name: 'Страницы каталога' });
    fireEvent.click(within(navEl).getByRole('link', { name: 'Страница 2' }));
    await waitFor(() => expect(lastUrl()).toBe('/catalog?sort=price_asc&page=2'));
    expect(cardTitles()).toEqual(all77.slice(24, 48).map((t) => t.title));
    fireEvent.change(screen.getByLabelText('Сортировка'), { target: { value: 'price_desc' } });
    await waitFor(() => expect(lastUrl()).toBe('/catalog?sort=price_desc'));
    expect(cardTitles()).toEqual(all77.slice(0, 24).map((t) => t.title));
  });

  it('отфильтрованная выдача больше 50: перезагрузка ?sort=price_asc&page=3 держит третью страницу', async () => {
    window.history.replaceState(null, '', '/catalog?sort=price_asc&page=3');
    const all70 = tours(70);
    const calls: string[] = [];
    // Роут без limit отдаёт 50 по умолчанию, потолок limit — 100.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = new URL(String(input), 'http://localhost');
      calls.push(u.search);
      const limit = Math.min(parseInt(u.searchParams.get('limit') ?? '50', 10), 100);
      const offset = parseInt(u.searchParams.get('offset') ?? '0', 10);
      return new Response(JSON.stringify({ tours: all70.slice(offset, offset + limit), total: 70 }), { status: 200 });
    });
    render(<MarketplaceClient initialTours={all77} initialTotal={77} initialKey={KEY} summary={null} initialPage={3} />);
    await waitFor(() => expect(cardTitles()).toEqual(all70.slice(48, 70).map((t) => t.title)));
    await waitFor(() => expect(lastUrl()).toBe('/catalog?sort=price_asc&page=3'));
    expect(calls.some((q) => q.includes('limit=100'))).toBe(true);
  });

  it('без фильтров /catalog?page=3 остаётся третьей страницей', async () => {
    window.history.replaceState(null, '', '/catalog?page=3');
    render(<MarketplaceClient initialTours={all77} initialTotal={77} initialKey={KEY} summary={null} initialPage={3} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(cardTitles()).toEqual(all77.slice(48, 72).map((t) => t.title));
  });
});

describe('сервер /catalog: адрес перехода, потолок запроса и hreflang', () => {
  const page = () => src('app/catalog/(list)/page.tsx');

  it('переход за последнюю страницу сохраняет остальные параметры адреса', () => {
    const s = page();
    expect(s).toMatch(/redirect\(catalogPageHref\(sp, pages\)\)/);
    expect(s).not.toMatch(/redirect\(pages > 1 \? '\/catalog\?page='/);
    expect(s).toMatch(/if \(k === 'page' \|\| v === undefined\) continue;/);
  });

  it('число страниц считается по всему каталогу, список за потолком 100 дочитывается', () => {
    const s = page();
    expect(s).toMatch(/Math\.max\(initial\.tours\.length, initial\.total\)/);
    expect(s).toMatch(/initial\.tours\.length < initial\.total/);
    expect(s).toMatch(/limit: initial\.total, offset: 0/);
  });

  it('hreflang страницы N: ru и x-default на адрес этой страницы', () => {
    const s = page();
    expect(s).toMatch(/ru: pagedUrl, 'x-default': pagedUrl/);
    // Китайской пары у страницы N нет: /zh/catalog ссылается на /catalog, связка была бы невзаимной.
    expect(s).toMatch(/pagedUrl\s*\?\s*\{ ru: pagedUrl, 'x-default': pagedUrl \}/);
    expect(s).toMatch(/languages,\n/);
  });
});
