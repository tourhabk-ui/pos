/**
 * Фото первой карточки витрины /catalog грузится сразу, остальные — лениво
 * (14.10) — рендером витрины с настоящим next/image (правило 13.10).
 *
 * Прогон 9 переписи (Lighthouse, мобильный профиль): элемент LCP витрины на
 * телефоне — фото первой карточки тура, а next/image по умолчанию грузит его
 * лениво. LCP 3,6 с, из них 2,1 с — задержка загрузки: браузер ждал, пока
 * раскладка решит, видна ли картинка. Первая карточка получает `priority`
 * (сразу и с высоким приоритетом), прочие остаются ленивыми — иначе экономия
 * на первом экране обернулась бы загрузкой всей ленты разом.
 *
 * 04.12: вес самого фото. Вертикальный снимок 640×853 в рамке карточки 16:10
 * показывает меньше половины строк, а телефон качал весь файл (74 КБ у первой
 * карточки, LCP 5,1 с). Карточка берёт копию под рамку 4:3 — те же 640 по
 * ширине без срезаемых строк; кадр на экране тот же. Копия не загрузилась —
 * обычная копия 640. У заглушки по виду активности копия не берётся.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import plateCrops from '@/lib/images/plate-crops.json';
import { PLATE_HEIGHT, PLATE_WIDTH, plateCropBox, plateCropFocus } from '@/lib/images/plate-crop';
import { photoSrc } from '@/lib/images/variant';
import { photoFocusY } from '@/lib/tours/photo-focus';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));

import MarketplaceClient from '@/components/marketplace/MarketplaceClient';

afterEach(cleanup);

type Tour = NonNullable<React.ComponentProps<typeof MarketplaceClient>['initialTours']>[number];
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const tour = (over: Partial<Tour>): Tour => ({
  id: 1, slug: 'a', title: 'Тур', description: 'Полное описание тура', short_description: null,
  base_price: 25000, price_old: null, price_unit: 'per_person', activity_type: 'fishing', location_type: 'river',
  location_name: 'Река Быстрая', tour_image: '/images/activities/fishing.jpg', operator_name: 'Камчатская рыбалка',
  operator_id: 'p1', operator_verified: null, operator_slug: 'fishingkam', operator_public: true, bookings_count: 0,
  duration_hours: 10, duration_type: 'single_day', multi_day_count: null, difficulty: 'easy', included: null,
  season_start: iso(-30), season_end: iso(60), has_availability: false,
  ...over,
});
const TOURS: Tour[] = [
  tour({ id: 1, slug: 'a', title: 'Зимняя рыбалка: февраль — апрель' }),
  tour({ id: 2, slug: 'b', title: 'Сплав по Быстрой' }),
  tour({ id: 3, slug: 'c', title: 'Морская прогулка' }),
];
const KEY = JSON.stringify({ search: '', activityFilter: '', sort: 'recommended', difficulty: '', priceRange: '', durationType: '' });

function photo(title: string): HTMLImageElement {
  return screen.getByRole('img', { name: title }) as HTMLImageElement;
}

describe('витрина: фото первой карточки — первый экран', () => {
  it('первая карточка грузится сразу и с высоким приоритетом', () => {
    render(<MarketplaceClient initialTours={TOURS} initialTotal={TOURS.length} initialKey={KEY} summary={null} />);
    const first = photo('Зимняя рыбалка: февраль — апрель');
    expect(first.getAttribute('loading')).not.toBe('lazy');
    expect(first.getAttribute('fetchpriority')).toBe('high');
  });

  it('остальные карточки — лениво: лента не грузится разом', () => {
    render(<MarketplaceClient initialTours={TOURS} initialTotal={TOURS.length} initialKey={KEY} summary={null} />);
    for (const title of ['Сплав по Быстрой', 'Морская прогулка']) {
      const img = photo(title);
      expect(img.getAttribute('loading'), title).toBe('lazy');
      expect(img.getAttribute('fetchpriority'), title).not.toBe('high');
    }
  });
});

describe('витрина: вертикальный снимок едет копией без срезаемых строк', () => {
  /** Снимок первой карточки прода 04.12: 640×853, копия под рамку есть. */
  const PORTRAIT = '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg';
  const COPY = (plateCrops as Record<string, string>)[PORTRAIT];
  const fileOf = (src: string) => join(process.cwd(), 'media/s3', src.slice('/api/images/s3/'.length));
  /**
   * Адрес снимка, который выбрала карточка. На проде оптимизатор Next выключен
   * (`images.unoptimized`), и это сам `src`; в тесте конфиг не читается, и
   * next/image заворачивает адрес в `/_next/image?url=…`.
   */
  const srcOf = (title: string): string => {
    const raw = photo(title).getAttribute('src') ?? '';
    return new URL(raw, 'http://localhost').searchParams.get('url') ?? raw;
  };
  const show = (tours: Tour[]) =>
    render(<MarketplaceClient initialTours={tours} initialTotal={tours.length} initialKey={KEY} summary={null} />);

  it('у снимка с копией карточка берёт копию; точка кадра та же, что зашита в копию', () => {
    expect(COPY).toBeTruthy();
    show([tour({ id: 1, title: 'Зимняя рыбалка', tour_image: PORTRAIT })]);
    const img = photo('Зимняя рыбалка');
    expect(srcOf('Зимняя рыбалка')).toBe(COPY);
    const focus = plateCropFocus(COPY);
    expect(focus).toBe(photoFocusY(PORTRAIT) ?? 0);
    expect(img.getAttribute('style')).toContain(`object-position: 50% ${focus}%`);
    // Первый экран по-прежнему грузится сразу.
    expect(img.getAttribute('fetchpriority')).toBe('high');
  });

  it('копия легче обычной копии 640 того же снимка', () => {
    const plain = photoSrc(PORTRAIT, 640);
    expect(plain).toMatch(/\.640\.webp$/);
    expect(statSync(fileOf(COPY)).size).toBeLessThan(statSync(fileOf(plain)).size * 0.75);
  });

  it('копия не загрузилась — карточка берёт обычную копию 640, а не пустую рамку', () => {
    show([tour({ id: 1, title: 'Зимняя рыбалка', tour_image: PORTRAIT })]);
    fireEvent.error(photo('Зимняя рыбалка'));
    expect(srcOf('Зимняя рыбалка')).toBe(photoSrc(PORTRAIT, 640));
    // Второй отказ копию не возвращает.
    fireEvent.error(photo('Зимняя рыбалка'));
    expect(srcOf('Зимняя рыбалка')).toBe(photoSrc(PORTRAIT, 640));
  });

  it('перерисовка витрины не перезапрашивает фото: картинке не присваивается её же адрес (Bugbot #4116)', () => {
    // next/image с переданным `onError` при каждой перерисовке делает
    // `img.src = img.src` — браузер начинает загрузку заново. Сам React
    // присваивает адрес один раз, при появлении картинки; после этого любое
    // присваивание свойства `src` — повторный запрос.
    const proto = HTMLImageElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'src')!;
    let assigned = 0;
    Object.defineProperty(proto, 'src', {
      configurable: true,
      get: desc.get,
      set(value: string) { assigned += 1; desc.set!.call(this, value); },
    });
    try {
      const tours = [
        tour({ id: 1, title: 'Зимняя рыбалка', tour_image: PORTRAIT }),
        tour({ id: 2, slug: 'b', title: 'Сплав по Быстрой' }),
      ];
      const view = show(tours);
      // По одному присваиванию на картинку при появлении — это React.
      expect(assigned).toBeGreaterThan(0);
      assigned = 0;
      view.rerender(<MarketplaceClient initialTours={tours} initialTotal={tours.length} initialKey={KEY} summary={null} />);
      view.rerender(<MarketplaceClient initialTours={[...tours]} initialTotal={tours.length} initialKey={KEY} summary={null} />);
      expect(assigned).toBe(0);
      expect(srcOf('Зимняя рыбалка')).toBe(COPY);
    } finally {
      Object.defineProperty(proto, 'src', desc);
    }
  });

  it('у снимка без копии и у заглушки по виду активности адрес прежний', () => {
    show([
      tour({ id: 1, title: 'Свой снимок без копии', tour_image: '/images/activities/fishing.jpg' }),
      tour({ id: 2, slug: 'b', title: 'Без снимка', tour_image: null }),
    ]);
    expect(srcOf('Свой снимок без копии')).toBe(photoSrc('/images/activities/fishing.jpg', 640));
    expect(srcOf('Без снимка')).toBe(photoSrc('/images/activities/fishing.jpg', 640));
    for (const title of ['Свой снимок без копии', 'Без снимка']) {
      expect(srcOf(title), title).not.toMatch(/\.plate\d+\.webp$/);
    }
  });

  it('кадр на экране тот же: рамка 16:10 по копии видит те же строки, что по целому снимку', () => {
    // Рамка карточки 16:10 при ширине копии.
    const CARD_H = PLATE_WIDTH / (16 / 10);
    for (const [w, h] of [[640, 853], [960, 1280], [640, 960], [1280, 1920]] as const) {
      for (const focus of [0, 10, 20, 55, 100]) {
        const box = plateCropBox(w, h, focus);
        expect(box, `${w}x${h}`).not.toBeNull();
        const scale = PLATE_WIDTH / w;
        // Верх рамки по целому снимку, в пикселях копии 640.
        const direct = (h * scale - CARD_H) * (focus / 100);
        // Верх рамки по копии: её собственный отступ и та же точка внутри неё.
        const viaCopy = box!.top * scale + (PLATE_HEIGHT - CARD_H) * (focus / 100);
        expect(Math.abs(direct - viaCopy), `${w}x${h} @${focus}`).toBeLessThanOrEqual(1);
      }
    }
  });
});
