/**
 * Избранное на даты поездки (#5034): какой из сохранённых туров идёт в эти дни.
 * Правило дат и SQL — tests/unit/catalog-trip-dates.test.tsx и
 * tests/integration/public-tour-gate.pg.test.ts; здесь — экран, рендером.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: async () => false }));
vi.mock('@/components/auth/Protected', () => ({ Protected: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import WishlistClient from '@/app/hub/tourist/wishlist/_WishlistClient';
import MarketplaceClient from '@/components/marketplace/MarketplaceClient';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { rememberedTrip, rememberTrip } from '@/lib/tours/trip-memory';
import { tripLabel } from '@/lib/tours/trip-window';

const today = kamchatkaDate(new Date());
const from = shiftDate(today, 30);
const out = shiftDate(today, 33);
/** Свои даты каждому тесту: ответ на прошлые экран помнит пять минут. */
let n = 40;
const nextTo = () => shiftDate(today, n++);

const row = (id: string, item_type: string, item_id: string) =>
  ({ id, item_type, item_id, priority: 'medium', notes: null, created_at: '2027-01-01T00:00:00Z' });
const NAMES: Record<string, string> = { 1: 'Не идёт', 2: 'По заявке', 3: 'С выездом' };
const SAVED = [row('a', 'place', 'p1'), row('b', 'tour', '1'), row('c', 'tour', '2'), row('d', 'tour', '3')];

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
function serve(saved: unknown[], trip: () => Promise<unknown>) {
  fetchMock.mockImplementation((url: unknown) => {
    const u = String(url);
    if (u.includes('/tours/trip')) return trip();
    if (u.startsWith('/api/tourist/wishlist')) return reply({ success: true, data: saved });
    const id = u.split('/').pop() ?? '';
    return reply({ success: true, data: { name: NAMES[id], images: [], price: 1000, difficulty: 'easy', category: 'volcano' } });
  });
}
const asked = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/tours/trip')).map(([u]) => String(u));
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const lines = () => screen.queryAllByTestId('wishlist-tour-trip').map((p) => p.textContent);
const choose = (a: string, b: string, apply: string) => {
  fireEvent.click(screen.getByTestId('trip-dates-button'));
  fireEvent.change(screen.getByLabelText('Приезд'), { target: { value: a } });
  fireEvent.change(screen.getByLabelText('Отъезд'), { target: { value: b } });
  fireEvent.click(screen.getByRole('button', { name: apply }));
};

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('избранное на даты поездки', () => {
  it('без дат — прежний порядок, ни строк о датах, ни запроса', async () => {
    serve(SAVED, () => reply({ tours: {} }));
    render(<WishlistClient />);
    await waitFor(() => expect(titles().slice(1)).toEqual(['Не идёт', 'По заявке', 'С выездом']));
    expect(lines()).toEqual([]);
    expect(screen.queryByTestId('wishlist-trip')).toBeNull();
    expect(asked()).toEqual([]);
  });

  it('три исхода словами, с выездом — первым; ссылка несёт дату; чисел мест нет', async () => {
    const to = nextTo();
    serve(SAVED, () => reply({ tours: { 2: null, 3: out, 99: out } }));
    render(<WishlistClient />);
    await screen.findByText('С выездом');
    choose(from, to, 'Проверить');
    await waitFor(() => expect(lines()).toEqual([
      `Выезд ${tripLabel({ from: out, to: out })} — в дни вашей поездки`,
      'Дату в эти дни подтвердит оператор',
      'На эти даты выезда не нашли',
    ]));
    expect(titles().slice(0, 3)).toEqual(['С выездом', 'По заявке', 'Не идёт']);
    expect(titles()).toHaveLength(4);
    // Тур 99 не сохранён — в счёт не идёт.
    const summary = screen.getByTestId('wishlist-trip');
    expect(summary.textContent).toContain(tripLabel({ from, to }));
    expect([...summary.querySelectorAll('li')].map((li) => li.textContent))
      .toEqual(['1 тур с выездом в эти дни', '1 тур — дату подтвердит оператор']);
    const hrefs = screen.getAllByRole('link', { name: 'Открыть' }).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([`/catalog/tours/3?date=${out}`, '/catalog/tours/2', '/catalog/tours/1', '/places/p1']);
    expect(asked()).toEqual([`/api/hub/marketplace/tours/trip?from=${from}&to=${to}`]);
    fireEvent.click(screen.getByTestId('trip-dates-button'));
    fireEvent.click(screen.getByRole('button', { name: 'Убрать даты' }));
    await waitFor(() => expect(titles().slice(1)).toEqual(['Не идёт', 'По заявке', 'С выездом']));
    expect(rememberedTrip(today)).toBeNull();
  });

  it('ни один не идёт — так и сказано, и есть путь к турам на эти даты', async () => {
    const to = nextTo();
    rememberTrip({ from, to });
    serve(SAVED, () => reply({ tours: { 99: out } }));
    render(<WishlistClient />);
    expect((await screen.findByRole('link', { name: 'Другие туры на эти даты' })).getAttribute('href')).toBe(`/catalog?trip=${from}_${to}`);
    const summary = screen.getByTestId('wishlist-trip');
    expect(summary.textContent).toContain('У сохранённых туров выезда в эти дни нет.');
    // Ссылка стоит своей строкой, а не внутри фразы.
    expect(screen.getByRole('link', { name: 'Другие туры на эти даты' }).closest('p')).toBeNull();
  });

  it('сбой проверки — не «выезда нет»: строк у туров нет, есть «Повторить»', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rememberTrip({ from, to: nextTo() });
    let broken = true;
    serve(SAVED, () => (broken ? reply({}, 503) : reply({ tours: { 3: out } })));
    render(<WishlistClient />);
    const again = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.getByTestId('wishlist-trip').textContent).toContain('Даты туров не проверились');
    expect(lines()).toEqual([]);
    broken = false;
    fireEvent.click(again);
    await waitFor(() => expect(lines()).toHaveLength(3));
    log.mockRestore();
  });

  it('в избранном нет туров — нет и «Дат»; запись с чужим адресом не названа «без выезда»', async () => {
    rememberTrip({ from, to: nextTo() });
    serve([row('a', 'place', 'p1'), row('b', 'tour', 'old-slug')], () => reply({ tours: {} }));
    render(<WishlistClient />);
    await waitFor(() => expect(titles()).toHaveLength(2));
    expect(screen.queryByTestId('trip-dates-button')).toBeNull();
    expect(lines()).toEqual([]);
    expect(asked()).toEqual([]);
  });
});

describe('даты из каталога переходят в избранное', () => {
  it('выбрал в каталоге — избранное проверяет на них само; снял в каталоге — забыты', async () => {
    const to = nextTo();
    serve(SAVED, () => reply({ tours: { 3: out } }));
    const catalog = () => render(<MarketplaceClient initialTours={[]} initialTotal={0} initialKey="" summary={null} />);
    catalog();
    choose(from, to, 'Показать туры');
    await waitFor(() => expect(rememberedTrip(today)).toEqual({ from, to }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    cleanup();
    render(<WishlistClient />);
    await waitFor(() => expect(lines()[0]).toContain('в дни вашей поездки'));
    cleanup();
    window.history.replaceState(null, '', `/catalog?trip=${from}_${to}`);
    catalog();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`${tripLabel({ from, to })}`) }));
    await waitFor(() => expect(rememberedTrip(today)).toBeNull());
  });

  it('сброс фильтров забывает даты, только если они среди этих фильтров', async () => {
    const to = nextTo();
    serve(SAVED, () => reply({ tours: { 3: out } }));
    const reset = async (query: string) => {
      window.history.replaceState(null, '', `/catalog?${query}`);
      render(<MarketplaceClient initialTours={[]} initialTotal={0} initialKey="" summary={null} />);
      fireEvent.click((await screen.findAllByRole('button', { name: /^Сбросить/ }))[0]);
      cleanup();
    };
    rememberTrip({ from, to });
    await reset('search=вулкан');
    expect(rememberedTrip(today)).toEqual({ from, to });
    await reset(`trip=${from}_${to}`);
    expect(rememberedTrip(today)).toBeNull();
  });

  it('прошедшие и испорченные даты не подставляются', () => {
    window.localStorage.setItem('vedar_trip_dates', '2026-07-10_2026-07-20');
    expect(rememberedTrip(today)).toBeNull();
    window.localStorage.setItem('vedar_trip_dates', 'x');
    expect(rememberedTrip(today)).toBeNull();
  });
});
