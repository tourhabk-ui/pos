/**
 * Разбор /catalog и /routes на 390×844 (11.12), PR #4277:
 *   - поиск каталога: плейсхолдер «Поиск по названию» обрезался до
 *     «Поиск по назва» — теперь «Поиск тура»;
 *   - чипы направлений: только значок и число («19», «10») — теперь у каждого
 *     чипа короткое слово вида, текст не мельче 12 px, ряд прокручивается
 *     внутри себя и не делает страницу шире экрана;
 *   - строка «Показано 4 из 76 туров» рядом с «76 туров» в шапке читалась так,
 *     будто остальные туры скрыты, — на экране её больше нет;
 *   - сердечко избранного на карточке маршрута — цель 44×44, как в каталоге.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, within } from '@testing-library/react';
import React from 'react';
import { activityLabel } from '@/lib/tours/labels';

vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string }) => React.createElement('img', { src: p.src, alt: p.alt }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, busy: false, localOnly: false, toggle: () => {} }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));

import MarketplaceClient, { nearestDateDayMonth } from '@/components/marketplace/MarketplaceClient';
import RoutePathCard from '@/components/routes/RoutePathCard';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const tour = (id: number, activity: string) => ({
  id, slug: `t${id}`, title: `Тур ${id}`, description: 'Описание', short_description: 'Коротко',
  base_price: 10000, price_old: null, price_unit: 'per_person', activity_type: activity, location_type: 'volcano',
  location_name: 'Камчатка', tour_image: null, operator_name: 'Оператор', operator_id: 'p' + id, operator_verified: true,
  operator_slug: 'op', operator_public: true, bookings_count: 0, duration_hours: 8, duration_type: 'single_day',
  multi_day_count: null, difficulty: 'easy', included: [], season_start: null, season_end: null, has_availability: true,
});
const TOURS = [tour(1, 'jeep_safari'), tour(2, 'bears'), tour(3, 'helicopter'), tour(4, 'fishing')];
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });
const SUMMARY = {
  total: 76, minPrice: 4500,
  byActivity: [
    { activity_type: 'jeep_safari', count: 19 }, { activity_type: 'bears', count: 10 },
    { activity_type: 'helicopter', count: 8 }, { activity_type: 'volcano', count: 8 }, { activity_type: 'fishing', count: 7 },
  ],
};

function catalog() {
  return render(
    <MarketplaceClient initialTours={TOURS as never} initialTotal={76} initialKey={KEY} summary={SUMMARY as never} />,
  );
}

function visible(el: Element): string {
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll('.sr-only').forEach((n) => n.remove());
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('/catalog: разбор 390×844 (11.12)', () => {
  it('плейсхолдер поиска короткий и помещается: «Поиск тура»', () => {
    catalog();
    const input = screen.getByLabelText('Поиск тура по названию') as HTMLInputElement;
    expect(input.placeholder).toBe('Поиск тура');
  });

  it('каждый чип направления — значок, короткое слово вида и число', () => {
    catalog();
    const chips = within(screen.getByRole('group', { name: 'Направления' })).getAllByRole('button');
    expect(chips.slice(1).map(visible)).toEqual(
      SUMMARY.byActivity.map((a) => `${activityLabel(a.activity_type, true)} ${a.count}`),
    );
    // Ни одного чипа, где видно только число.
    for (const c of chips.slice(1)) expect(visible(c)).toMatch(/\p{L}/u);
  });

  it('чипы не мельче 12 px, ряд прокручивается вбок внутри себя', () => {
    catalog();
    const group = screen.getByRole('group', { name: 'Направления' });
    expect(group.className).toMatch(/\boverflow-x-auto\b/);
    expect(group.className).toMatch(/\bmax-w-full\b/);
    // Запятые-разделители sr-only — absolute; без relative у ряда они
    // позиционировались от страницы и растягивали её до ~608 px (11.12).
    expect(group.className).toMatch(/\brelative\b/);
    for (const b of within(group).getAllByRole('button')) {
      expect(b.className).toMatch(/\btext-(sm|base)\b/);
      expect(b.className).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
    }
  });

  it('видимой строки «Показано N из M туров» нет; счёт остаётся для читалки', () => {
    const { container } = catalog();
    const shown = [...container.querySelectorAll('p')].filter((p) => /Показано \d+ из/.test(p.textContent ?? ''));
    for (const p of shown) expect(p.className).toMatch(/\bsr-only\b/);
    expect(screen.queryByText(/Показано 4 из 76 туров/, { selector: 'p:not(.sr-only)' })).toBeNull();
  });
});

describe('/routes: сердечко избранного 44×44 (11.12)', () => {
  it('кнопка избранного на карточке маршрута — w-11 h-11, как в каталоге', () => {
    const route = {
      id: '11111111-1111-4111-8111-111111111111', kind: 'route' as const, urlSlug: 'ganalskie-vostryaki',
      category: 'trekking', title: 'Ганальские востряки', description: '', lat: null, lng: null, durationDays: 3,
    };
    render(<RoutePathCard route={route as never} />);
    const heart = screen.getByRole('button', { name: 'В избранное' });
    expect(heart.className).toMatch(/\bw-11\b/);
    expect(heart.className).toMatch(/\bh-11\b/);
    expect(heart.className).not.toMatch(/\bw-8\b/);
  });

  it('маршрут без фото — нейтральная заглушка, чужого кадра нет', () => {
    const route = {
      id: '11111111-1111-4111-8111-111111111111', kind: 'route' as const, urlSlug: 'ganalskie-vostryaki',
      category: 'trekking', title: 'Ганальские востряки', description: '', lat: null, lng: null, durationDays: 3,
    };
    const { container } = render(<RoutePathCard route={route as never} />);
    expect(container.querySelector('[data-testid="route-card-nophoto"]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });
});

/**
 * Строка «Ближайшая дата: ДД.ММ» на карточке /catalog (владелец 11.12 «да»,
 * ответ Связному): одна серая строка сразу под «длительность · оператор»,
 * только если у тура есть настоящая будущая дата (`nearest_free_date`);
 * нет даты или дата прошла — строки нет, без «Сезон» и «По запросу».
 */
describe('/catalog: «Ближайшая дата: ДД.ММ» на карточке (владелец 11.12)', () => {
  // 11.12.2026 12:00 по Камчатке.
  const NOW = new Date('2026-12-11T00:00:00Z');
  const dated = (id: number, title: string, nearest: unknown, extra: Record<string, unknown> = {}) => ({
    ...tour(id, 'jeep_safari'), title, nearest_free_date: nearest, ...extra,
  });
  function renderDated(tours: unknown[]) {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    return render(
      <MarketplaceClient initialTours={tours as never} initialTotal={tours.length} initialKey={KEY} summary={SUMMARY as never} />,
    );
  }
  const cardOf = (title: string) => screen.getByRole('heading', { name: title }).closest('div.group') as HTMLElement;

  afterEach(() => { vi.useRealTimers(); });

  it('будущая дата — строка «Ближайшая дата: ДД.ММ» сразу под «длительность · оператор»', () => {
    renderDated([dated(1, 'Тур с датой', '2027-06-18')]);
    const card = cardOf('Тур с датой');
    const line = within(card).getByTestId('tour-nearest-date');
    expect(line.textContent).toBe('Ближайшая дата: 18.06');
    const meta = within(card).getByTestId('tour-card-meta');
    expect(meta.nextElementSibling).toBe(line);
    // Серый текст тем же токеном, что строка выше; без бейджа и чипа.
    expect(line.className).toMatch(/text-\[var\(--text-secondary\)\]/);
    expect(line.className).not.toMatch(/rounded|bg-|border/);
    expect(line.children.length).toBe(0);
  });

  it('сегодняшняя дата по Камчатке — тоже показывается', () => {
    renderDated([dated(1, 'Тур сегодня', '2026-12-11')]);
    expect(within(cardOf('Тур сегодня')).getByTestId('tour-nearest-date').textContent).toBe('Ближайшая дата: 11.12');
  });

  it('даты нет (null или поле не пришло) — строки нет, без «Сезон» и «По запросу» вместо неё', () => {
    renderDated([
      dated(1, 'Тур без даты', null),
      { ...tour(2, 'bears'), title: 'Тур без поля даты' },
    ]);
    for (const title of ['Тур без даты', 'Тур без поля даты']) {
      const card = cardOf(title);
      expect(within(card).queryByTestId('tour-nearest-date')).toBeNull();
      expect(card.textContent).not.toMatch(/Ближайшая дата/);
    }
  });

  it('прошедшая дата из устаревшей выдачи — строки нет', () => {
    renderDated([dated(1, 'Тур с прошедшей датой', '2026-12-10')]);
    const card = cardOf('Тур с прошедшей датой');
    expect(within(card).queryByTestId('tour-nearest-date')).toBeNull();
    expect(card.textContent).not.toMatch(/Ближайшая дата/);
  });

  it('nearestDateDayMonth: формат ДД.ММ, граница «сегодня», мусор — null', () => {
    expect(nearestDateDayMonth('2027-05-01', '2026-12-11')).toBe('01.05');
    expect(nearestDateDayMonth('2026-12-11', '2026-12-11')).toBe('11.12');
    expect(nearestDateDayMonth('2026-12-10', '2026-12-11')).toBeNull();
    expect(nearestDateDayMonth(null, '2026-12-11')).toBeNull();
    expect(nearestDateDayMonth(undefined, '2026-12-11')).toBeNull();
    expect(nearestDateDayMonth('2027-02-30', '2026-12-11')).toBeNull();
    expect(nearestDateDayMonth('2027-06-18T00:00:00.000Z', '2026-12-11')).toBeNull();
    expect(nearestDateDayMonth(20270618, '2026-12-11')).toBeNull();
  });
});
