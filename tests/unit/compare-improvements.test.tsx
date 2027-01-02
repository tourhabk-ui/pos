// @vitest-environment jsdom
/** Улучшения сравнения и «Недавно смотрели» (Эскиз, 01.01.2027). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { COMPARE_MAX_TOURS } from '@/lib/tours/compare-input';
import { COMPARE_FOLDED_LINES, COMPARE_PAGE_LINES } from '@/lib/tours/compare-page';
import { TourActionRow } from '@/components/tours/TourActionRow';
import { RecentViews } from '@/components/recent/RecentViews';
import { RECENT_VIEWS_KEY, RECENT_VIEWS_MAX, addRecentView, readRecentViews } from '@/lib/recent/recent-views';
import { clearCompareTours } from '@/lib/tours/compare-selection';

const ROOT = process.cwd();
afterEach(() => { cleanup(); window.localStorage.clear(); });
beforeEach(() => clearCompareTours());

describe('сравнение: улучшения', () => {
  it('рядом не больше трёх туров', () => {
    expect(COMPARE_MAX_TOURS).toBe(3);
  });

  it('порядок строк по макету, остальное под раскрытием', () => {
    expect(COMPARE_PAGE_LINES.slice(0, 8)).toEqual(['price', 'duration', 'nearest_date', 'difficulty', 'season', 'included', 'not_included', 'operator']);
    expect([...COMPARE_FOLDED_LINES]).toEqual(['pickup', 'program', 'cancellation']);
  });

  it('ряд под ценой: «Сравнить · В избранное · Поделиться», нажатие добавляет тур', () => {
    render(<TourActionRow tourId={61} wishlisted={false} wishlistLoading={false} onWishlist={() => undefined} onShare={() => undefined} />);
    const labels = screen.getAllByRole('button').map((b) => b.textContent);
    expect(labels).toEqual(['Сравнить', 'В избранное', 'Поделиться']);
    fireEvent.click(screen.getByRole('button', { name: 'Сравнить' }));
    expect(screen.getByRole('button', { name: 'В сравнении' }).getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('vedar_compare_tours')).toBe('61');
  });

  it('на странице тура нижнего дубля «Добавить к сравнению» нет, ряд стоит под ценой', () => {
    const src = readFileSync(join(ROOT, 'app/catalog/tours/[id]/_TourDetailClient.tsx'), 'utf-8');
    expect(src).not.toContain('<CompareToggle');
    expect(src.match(/<TourActionRow/g)?.length).toBe(2);
  });
});

describe('«Недавно смотрели»', () => {
  const tour = (id: number) => ({ kind: 'tour' as const, id: String(id), tourId: id, href: `/catalog/tours/${id}`, title: `Тур ${id}`, photo: null, meta: '7 ч · 15 000 ₽' });
  const place = { kind: 'place' as const, id: 'halaktyrskij-plyazh', href: '/places/halaktyrskij-plyazh', title: 'Халактырский пляж', photo: null, meta: '14 км от Петропавловска' };

  it('новое сверху, без повторов, не больше десяти', () => {
    for (let i = 1; i <= 12; i++) addRecentView(tour(i));
    addRecentView(place);
    addRecentView(tour(5));
    const list = readRecentViews();
    expect(list.length).toBe(RECENT_VIEWS_MAX);
    expect(list[0].title).toBe('Тур 5');
    expect(list[1].title).toBe('Халактырский пляж');
    expect(list.filter((v) => v.title === 'Тур 5').length).toBe(1);
  });

  it('пусто — блока нет; есть записи — лента в обратном порядке, «×» и «Очистить» работают', async () => {
    const { container } = render(<RecentViews />);
    await waitFor(() => expect(container.querySelector('[data-testid="recent-views"]')).toBeNull());
    cleanup();
    addRecentView(tour(1));
    addRecentView(place);
    addRecentView(tour(2));
    render(<RecentViews />);
    const feed = await screen.findByTestId('recent-views');
    const titles = [...feed.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(titles[0]).toContain('Тур 2');
    expect(titles[1]).toContain('Халактырский пляж');
    expect(titles[2]).toContain('Тур 1');
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из недавно просмотренных: Халактырский пляж' }));
    await waitFor(() => expect(screen.queryByText('Халактырский пляж')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Очистить' }));
    await waitFor(() => expect(screen.queryByTestId('recent-views')).toBeNull());
    expect(window.localStorage.getItem(RECENT_VIEWS_KEY)).toBeNull();
  });

  it('под фото ленты указан его автор; без автора фото не показывается', async () => {
    addRecentView({ ...tour(1), photo: '/api/images/s3/photos/test/one.jpg', photoAuthor: 'Лагуна Экспедиция' });
    addRecentView({ ...tour(2), photo: '/api/images/s3/photos/test/two.jpg' });
    render(<RecentViews />);
    const feed = await screen.findByTestId('recent-views');
    const cards = feed.querySelectorAll('li');
    expect(cards[0]?.querySelector('img')).toBeNull();
    expect(cards[0]?.querySelector('[data-testid="recent-photo-placeholder"]')).not.toBeNull();
    expect(cards[0]?.textContent).not.toContain('Фото:');
    const credit = screen.getByTestId('recent-photo-credit');
    expect(credit.textContent).toBe('Фото: Лагуна Экспедиция');
    expect(cards[1]?.querySelector('img')).not.toBeNull();
    expect(credit.style.fontSize).toBe('12px');
    expect(credit.style.color).toBe('rgb(90, 107, 114)');
    expect(credit.style.textOverflow).toBe('ellipsis');
    expect(credit.style.whiteSpace).toBe('nowrap');

    fireEvent.click(screen.getAllByRole('button', { name: 'Добавить к сравнению' })[0]!);
    const remove = await screen.findByRole('button', { name: 'Убрать из сравнения' });
    expect(remove.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(remove);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Добавить к сравнению' })).toHaveLength(2));
  });

  it('без сети недоступное фото заменяется подписью по центру', async () => {
    addRecentView({ ...place, photo: '/api/images/s3/photos/test/place.jpg', photoAuthor: 'Андрей Запорожец' });
    render(<RecentViews />);
    const feed = await screen.findByTestId('recent-views');
    fireEvent(window, new Event('offline'));
    fireEvent.error(feed.querySelector('img')!);
    const caption = await screen.findByText('Фото без сети недоступно');
    expect(caption.className).toContain('text-[13px]');
    expect(caption.parentElement?.className).toContain('justify-center');
    expect(caption.parentElement?.className).toContain('text-center');
    expect(feed.querySelector('img')).toBeNull();
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(feed.querySelector('img')).not.toBeNull());
  });

  it('лента стоит в каталоге под быстрыми фильтрами, в местах под поиском и на пустом сравнении, но не на главной', () => {
    const catalog = readFileSync(join(ROOT, 'components/marketplace/MarketplaceClient.tsx'), 'utf-8');
    expect(catalog.indexOf('<RecentViews />')).toBeGreaterThan(catalog.indexOf('presets={CATALOG_QUICK_PRESETS}'));
    const places = readFileSync(join(ROOT, 'app/places/_PlacesPageClient.tsx'), 'utf-8');
    expect(places.indexOf('<RecentViews />')).toBeGreaterThan(places.indexOf('placeholder="Название или район"'));
    expect(places.indexOf('<RecentViews />')).toBeLessThan(places.indexOf('{/* Быстрые пресеты */}'));
    expect(readFileSync(join(ROOT, 'app/page.tsx'), 'utf-8')).not.toContain('RecentViews');
  });
});
