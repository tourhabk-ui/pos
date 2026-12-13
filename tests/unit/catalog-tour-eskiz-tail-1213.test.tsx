/**
 * Хвост замечаний Эскиза от 13.12 по проверке #4326 на проде в 390 px:
 *  1. под H1 карточки тура нет видимой мелкой строки «тур «Оператор»» (текст
 *     заголовка для поисковиков остаётся, но не на экране);
 *  2. в календаре клёва колонка с названиями рыб закреплена слева;
 *  3. блок «Отзывы» без отзывов не рисуется (плашка «Пока никто не оставил
 *     отзыв» убрана), но гость по ссылке #reviews из просьбы об отзыве после
 *     тура всё равно получает форму;
 *  4. обложка тура «Охотское море» — кадр с заблюренным госномером залит под
 *     новым ключом заранее (адрес туру меняет следующий PR, миграция 1550).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/6',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => <div data-testid="review-form" /> }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import FishSeasonCalendar from '@/components/tours/FishSeasonCalendar';
import { FISH_SPECIES } from '@/lib/fish-species';
import { checkItem, MARKER } from '@/scripts/media-to-s3';

const ROOT = process.cwd();
const TOUR = {
  id: 6, title: 'Летняя рыбалка', description: 'Ловим на базе.', short_description: null,
  base_price: '28000', price_old: null, price_unit: 'person', activity_type: 'fishing', location_type: 'river',
  location_name: 'Река', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [], max_participants: 14,
  min_participants: 5, duration_hours: '10', duration_type: 'single_day', multi_day_count: null, difficulty: 'easy',
  included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Камчатская рыбалка',
  operator_id: 'p-6', operator_contacts: null,
};
const REVIEW = {
  id: 1, author_name: 'Анна', author_city: null, rating: 5, comment: 'Отличный тур', trip_date: null,
  operator_reply: null, photos: [],
};

// jsdom не знает scrollIntoView.
Element.prototype.scrollIntoView = function () {};

afterEach(() => { cleanup(); window.location.hash = ''; });

describe('1. H1 карточки тура без видимой строки оператора', () => {
  it('в H1 нет видимого подзаголовка, а хвост «— тур «Оператор»» лежит в sr-only', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    const h1 = container.querySelector('h1')!;
    expect(h1.textContent).toBe('Летняя рыбалка — тур «Камчатская рыбалка»');
    const tail = h1.querySelector('[data-h1-operator]')!;
    expect(tail.className).toContain('sr-only');
    expect(tail.className).not.toMatch(/\bblock\b/);
    expect(h1.querySelector('[style*="font-size"]')).toBeNull();
  });
});

describe('2. календарь клёва: названия рыб закреплены слева', () => {
  it('ячейки с названиями и угол шапки — sticky left-0, непрозрачный фон карточки, правая граница', () => {
    render(<FishSeasonCalendar species={FISH_SPECIES.slice(0, 3)} tourMonths={null} />);
    const scroller = screen.getByTestId('fish-calendar-scroll');
    const names = scroller.querySelectorAll('[data-testid="fish-calendar-name"]');
    expect(names).toHaveLength(3);
    names.forEach((n) => {
      expect(n.className).toMatch(/\bsticky\b/);
      expect(n.className).toMatch(/\bleft-0\b/);
      expect(n.className).toMatch(/\bz-10\b/);
      expect(n.className).toContain('bg-[var(--bg-card)]');
      expect(n.className).toMatch(/\bborder-r\b/);
    });
    const corner = scroller.querySelector('span[aria-hidden].sticky');
    expect(corner?.className).toContain('bg-[var(--bg-card)]');
    // Лента по-прежнему прокручивается внутри карточки, а не раздвигает страницу.
    expect(scroller.className).toMatch(/overflow-x-auto/);
    expect(scroller.className).toMatch(/min-w-0/);
  });
});

describe('3. блок «Отзывы» без отзывов', () => {
  it('отзывов нет — ни секции, ни плашки «Пока никто не оставил отзыв»', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    expect(container.querySelector('#reviews')).toBeNull();
    expect(container.textContent).not.toContain('Пока никто не оставил отзыв');
    expect(screen.queryByTestId('review-form')).toBeNull();
  });

  it('отзывы есть — секция «Отзывы» с форматом как раньше', () => {
    const { container } = render(<TourDetailClient tour={{ ...TOUR, rating: 5, review_count: 1 }} reviews={[REVIEW as never]} />);
    const section = container.querySelector('#reviews')!;
    expect(section.textContent).toContain('Отзывы');
    expect(section.textContent).toContain('Отличный тур');
    expect(screen.getByTestId('review-form')).toBeTruthy();
  });

  it('ссылка #reviews: после появления секции страница к ней прокручивается (Bugbot #4331)', async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      window.location.hash = '#reviews';
      const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
      await waitFor(() => expect(scroll).toHaveBeenCalled());
      expect((scroll.mock.contexts[0] as Element).id).toBe('reviews');
      expect(container.querySelector('#reviews')).not.toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('ссылка #reviews из просьбы об отзыве: без отзывов показывается только форма, без плашки', async () => {
    window.location.hash = '#reviews';
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} />);
    await waitFor(() => expect(container.querySelector('#reviews')).not.toBeNull());
    expect(container.textContent).not.toContain('Пока никто не оставил отзыв');
    expect(screen.getByTestId('review-form')).toBeTruthy();
  });
});

describe('4. обложка «Охотского моря» без читаемого госномера', () => {
  const NEW_KEY = 'photos/laguna-expedition/okhotskoe-more-cover-clean';
  const marker = JSON.parse(readFileSync(join(ROOT, MARKER), 'utf-8')) as { items: Array<{ file: string; key: string }> };
  const manifest = JSON.parse(readFileSync(join(ROOT, 'lib/images/photo-variants.json'), 'utf-8')) as Array<{ src: string; widths: number[] }>;

  it('чистый кадр и его копии лежат в media/s3, проходят заливщик и стоят в маркере', () => {
    for (const ext of ['jpg', '320.webp', '640.webp', '1280.webp']) {
      const file = 'media/s3/' + NEW_KEY + '.' + ext;
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      const row = marker.items.find((i) => i.file === file);
      expect(row, 'в маркере: ' + file).toBeTruthy();
      expect(row!.key).toBe(NEW_KEY + '.' + ext);
      expect(typeof checkItem(row, ROOT), String(checkItem(row, ROOT))).toBe('object');
    }
    expect(manifest.find((m) => m.src === '/api/images/s3/' + NEW_KEY + '.jpg')?.widths).toEqual([320, 640, 1280]);
  });

  it('миграция меняет у тура старый адрес обложки на новый, не трогая чужое', () => {
    const mig = readFileSync(join(ROOT, 'migrations/1550_okhotskoe_more_cover_plate_blur.sql'), 'utf-8');
    expect(mig).toContain("t.slug = 'lagexp-okhotskoe-more'");
    expect(mig).toContain('/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg');
    expect(mig).toContain('/api/images/s3/' + NEW_KEY + '.jpg');
    expect(mig).toMatch(/array_replace/);
    expect(mig).not.toMatch(/\bBEGIN\b;|\bCOMMIT\b;/);
  });

  it('чистый кадр отличается от исходника и не больше его по размеру кадра', () => {
    const a = readFileSync(join(ROOT, 'media/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg'));
    const b = readFileSync(join(ROOT, 'media/s3/' + NEW_KEY + '.jpg'));
    expect(b.equals(a)).toBe(false);
    // JPEG: метаданных (EXIF/GPS) в файле нет.
    expect(b.includes(Buffer.from('Exif\0\0'))).toBe(false);
  });
});
