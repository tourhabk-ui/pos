// @vitest-environment jsdom
/**
 * Чистый каталог /places (макет Эскиза v2 «03-places-stalo», слово владельца
 * 12.12.2026) и SEO-требования Сыщика. Судится рендером клиента каталога с
 * lockedKind="place":
 *  - плоская шапка (Header flat), короткий <h1>, ровно четыре фильтра по 44 px;
 *  - карточка — одна ссылка на место: вложенных <a> нет, сердечка и красного
 *    ярлыка типа нет, «N тур» (без хвоста «к месту», 13.12) — текстом;
 *  - «Закрыто» — только на карточке места с isOpen === false; у остальных и
 *    у isOpen === true (умолчание «никто не закрыл») — ничего;
 *  - под списком SSR-ссылка <a href="/routes">, <main> на месте — и в первом
 *    серверном HTML тоже.
 * /routes рисуется прежним (вкладки, поиск, сортировка) — страница маршрутов
 * этим PR не меняется.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/components/layout/Header', () => ({
  Header: ({ flat }: { flat?: boolean }) => <header data-testid="hdr" data-flat={flat ? '1' : '0'} />,
}));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, busy: false, localOnly: false, error: null, toggle: () => {} }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
vi.mock('@/components/routes/useAnchor', () => ({
  useAnchor: () => ({ anchor: { lat: 53.0195, lng: 158.6505 }, label: 'от Петропавловска', requestGeo: () => {} }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import RoutesPageClient from '@/app/routes/_RoutesPageClient';
import type { RouteItem } from '@/components/routes/RouteCard';

const place = (over: Partial<RouteItem>): RouteItem => ({
  id: '11111111-1111-4111-8111-111111111111', kind: 'place', urlSlug: 'vulkan-avachinskij', category: 'vulkani',
  locationType: 'volcano', title: 'Вулкан Авачинский', description: '', lat: 53.25, lng: 158.83,
  difficulty: null, durationDays: null, hasRealImage: false, ...over,
});

const items: RouteItem[] = [
  place({ imageUrl: '/api/images/x', placeTours: 1, photoCredit: { name: 'Иван', href: '/partners/ivan', kind: 'partner' } as RouteItem['photoCredit'] }),
  place({ id: '22222222-2222-4222-8222-222222222222', urlSlug: 'vulkan-krasheninnikova', title: 'Вулкан Крашенинникова', isOpen: false }),
  place({ id: '33333333-3333-4333-8333-333333333333', urlSlug: 'ozero-nachikinskoe', title: 'Озеро Начикинское', locationType: 'lake', isOpen: true }),
];

const props = {
  initialItems: items, initialMeta: { total: 386, pages: 1 }, initialError: false, initialKey: '',
  initialParks: null, initialCategories: null,
};

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: items, meta: { total: 3, page: 1, pages: 1 } }),
    { headers: { 'content-type': 'application/json' } })));
});
afterEach(cleanup);

async function show(kind: 'place' | 'route') {
  let out!: ReturnType<typeof render>;
  await act(async () => { out = render(<RoutesPageClient {...props} lockedKind={kind} />); });
  return out.container;
}

describe('/places — чистый каталог', () => {
  it('плоская шапка, короткий <h1>, <main> на месте', async () => {
    const c = await show('place');
    expect(c.querySelector('[data-testid="hdr"]')?.getAttribute('data-flat')).toBe('1');
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(c.querySelector('h1')?.textContent).toBe('Места Камчатки');
    expect(c.querySelectorAll('main')).toHaveLength(1);
    expect(c.textContent).toContain('386 мест');
  });

  it('четыре фильтра, каждый 44 px; тип — честные значения location_type', async () => {
    const c = await show('place');
    const pills = [...c.querySelectorAll('[aria-label="Тип места"] button')];
    expect(pills.map((b) => b.textContent)).toEqual(['Все места', 'Вулканы', 'Озёра', 'Термальные']);
    for (const b of pills) expect(b.className).toContain('h-11');
    expect(pills[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('лента фильтров под мягким fade правого края: pointer-events-none, группа сохранила роль и подпись', async () => {
    const c = await show('place');
    const group = c.querySelector('[role="group"][aria-label="Тип места"]')!;
    const fade = group.parentElement!.querySelector('[data-testid="scroll-fade"]')!;
    expect(fade).not.toBeNull();
    expect(fade.className).toContain('pointer-events-none');
    expect(group.className).toContain('overflow-x-auto');
  });

  it('карточка — одна ссылка: вложенных <a> нет; ни сердечка, ни ярлыка типа', async () => {
    const c = await show('place');
    const cards = c.querySelectorAll('[data-place-card]');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card.querySelectorAll('a')).toHaveLength(1);
      expect(card.querySelectorAll('a a')).toHaveLength(0);
      expect(card.querySelectorAll('button')).toHaveLength(0);
      expect(card.querySelector('a')?.getAttribute('href')).toMatch(/^\/places\/./);
    }
    expect(c.querySelectorAll('a a')).toHaveLength(0);
    expect(c.querySelector('[aria-label*="избранное" i]')).toBeNull();
    const first = cards[0];
    expect(first.querySelector('[data-testid="place-card-tours-badge"]')?.textContent).toBe('Туры · 1');
    expect(first.textContent).not.toContain('к месту');
    expect(first.textContent).toContain('Вулкан');
    expect(first.querySelector('[data-testid="place-card-photo-credit"]')?.textContent).toBe('Фото: Иван');
  });

  it('«Закрыто» — только у места с isOpen === false', async () => {
    const c = await show('place');
    const closed = [...c.querySelectorAll('[data-place-card]')].map((n) => !!n.querySelector('[data-testid="place-card-closed"]'));
    expect(closed).toEqual([false, true, false]);
    expect(c.querySelectorAll('[data-testid="place-card-closed"]')).toHaveLength(1);
    // Глобального баннера чужих ограничений нет.
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('под списком — ссылка <a href="/routes">; вкладок и панели поиска нет', async () => {
    const c = await show('place');
    const link = c.querySelector('[data-testid="places-routes-link"] a');
    expect(link?.getAttribute('href')).toBe('/routes');
    expect(link?.textContent).toBe('Маршруты Камчатки');
    const lastCard = [...c.querySelectorAll('[data-place-card]')].pop()!;
    expect(lastCard.compareDocumentPosition(link!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(c.querySelector('[data-testid="routes-toolbar"]')).toBeNull();
    expect(c.querySelector('nav[aria-label="Раздел каталога"]')).toBeNull();
  });

  it('первый серверный HTML содержит <main>, <h1> и ссылку на /routes', () => {
    const html = renderToStaticMarkup(<RoutesPageClient {...props} lockedKind="place" />);
    expect(html).toContain('<main');
    expect(html).toContain('<h1');
    expect(html).toMatch(/<a [^>]*href="\/routes"[^>]*>Маршруты Камчатки<\/a>/);
    expect(html).toContain('href="/places/vulkan-avachinskij"');
  });
});

describe('/routes — чистый верх (13.12, tests/unit/routes-catalog-polish.test.tsx)', () => {
  it('плоская шапка, панель поиска и сортировки на месте, чистых карточек мест нет', async () => {
    const c = await show('route');
    expect(c.querySelector('[data-testid="hdr"]')?.getAttribute('data-flat')).toBe('1');
    expect(c.querySelector('[data-testid="routes-toolbar"]')).not.toBeNull();
    expect(c.querySelector('nav[aria-label="Раздел каталога"]')).toBeNull();
    expect(c.querySelector('[data-testid="places-routes-link"]')).toBeNull();
  });
});
