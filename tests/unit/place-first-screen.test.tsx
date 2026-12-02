/**
 * Первый экран карточки места (владелец 02.12, замечания к #4038):
 * одно действие маршрута, вводный абзац виден под названием.
 *
 * «Проложить путь» в шапке и «Пройти сюда с компасом и GPS» текстом сразу
 * под ней читались как дубль — оба из СТАРОЙ страницы, не из PR 1 с галереей.
 * Описание жило в разделе «О месте» ниже «Сейчас» и на 390×844 не попадало
 * в первый экран. Здесь: компас рядом с главной кнопкой (на телефоне),
 * текстовая ссылка — только на широком экране; вводный абзац — под шапкой
 * действий, «Читать полностью» раскрывает продолжение.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';

import { PlaceActionBar } from '@/components/places/PlaceActionBar';
import PlaceDescription from '@/components/places/PlaceDescription';

vi.mock('next/link', () => ({
  default: (p: { href: string; children: React.ReactNode; className?: string; 'aria-label'?: string }) =>
    React.createElement('a', { href: p.href, className: p.className, 'aria-label': p['aria-label'] }, p.children),
}));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, toggle: () => {}, localOnly: false }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
vi.mock('@/components/shared/WeatherNowChip', () => ({ default: () => null }));
vi.mock('@/lib/share', () => ({ shareLink: async () => 'copied', shareOutcomeMessage: () => null }));

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const CLIENT = read('app/places/[id]/_PlaceDetailClient.tsx');
const BAR = read('components/places/PlaceActionBar.tsx');
const DESC = read('components/places/PlaceDescription.tsx');

afterEach(cleanup);

const ESSENCE = 'Три скалы-кекура на входе в Авачинскую бухту — памятник природы.';
const BODY = 'По легенде, это были три брата.\nСкалы сложены осадочными туфами.';

describe('одна кнопка маршрута', () => {
  it('в шапке действий — «Проложить путь» и компас с тем же смыслом, без второго текста', () => {
    render(<PlaceActionBar lat={52.8} lng={158.6} placeId="p" name="Скалы Три Брата" trailHref="/planning?mode=trail" />);
    expect(screen.getByRole('button', { name: 'Проложить путь' })).toBeTruthy();
    const compass = screen.getByRole('link', { name: 'Пройти сюда с компасом и GPS' });
    expect(compass.getAttribute('href')).toBe('/planning?mode=trail');
    expect(compass.className).toMatch(/\blg:hidden\b/);
    expect(screen.queryByText('Пройти сюда с компасом и GPS')).toBeNull();
  });

  it('акцентная кнопка по-прежнему одна', () => {
    expect((BAR.match(/background:\s*'var\(--accent\)'/g) ?? []).length).toBe(1);
  });

  it('текстовая ссылка компаса на карточке скрыта до lg, href прежний', () => {
    expect(CLIENT).toContain('href={trailLinkForPlace(place)}');
    expect(CLIENT).toMatch(/className="hidden[^"]*lg:flex/);
    expect(CLIENT).toContain('trailHref={trailLinkForPlace(place)}');
  });
});

describe('вводный абзац на первом экране', () => {
  it('свёрнуто — только вводный абзац и «Читать полностью», не продолжение', () => {
    render(<PlaceDescription name="Скалы Три Брата" essence={ESSENCE} description={BODY} placeId="p" />);
    expect(screen.getByText(ESSENCE)).toBeTruthy();
    expect(screen.queryByText('По легенде, это были три брата.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Читать полностью' }));
    expect(screen.getByText('По легенде, это были три брата.')).toBeTruthy();
    expect(screen.getByText('Скалы сложены осадочными туфами.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть' }));
    expect(screen.queryByText('По легенде, это были три брата.')).toBeNull();
  });

  it('без essence вводным становится первый абзац описания', () => {
    render(<PlaceDescription name="X" essence={null} description={'Первый абзац.\nВторой абзац.'} placeId="p" />);
    expect(screen.getByText('Первый абзац.')).toBeTruthy();
    expect(screen.queryByText('Второй абзац.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Читать полностью' }));
    expect(screen.getByText('Второй абзац.')).toBeTruthy();
  });

  it('короткий текст без продолжения — без кнопки', () => {
    render(<PlaceDescription name="X" essence={null} description="Один абзац." placeId="p" />);
    expect(screen.getByText('Один абзац.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Читать полностью' })).toBeNull();
  });

  it('в исходнике PlaceOwnRoute выше описания, на телефоне описание визуально выше (order-1)', () => {
    const actionBarAt = CLIENT.indexOf('<PlaceActionBar');
    const ownRouteAt = CLIENT.indexOf('<PlaceOwnRoute', actionBarAt);
    const descriptionAt = CLIENT.indexOf('<PlaceDescription', actionBarAt);
    expect(ownRouteAt).toBeGreaterThan(actionBarAt);
    expect(descriptionAt).toBeGreaterThan(ownRouteAt);
    expect(CLIENT).toMatch(/order-1[^"]*lg:col-start-1/);
    expect(CLIENT).toContain('<PlaceShortChips');
    expect(CLIENT).toContain('<PlaceNowLine');
    const shortAt = CLIENT.indexOf('<PlaceShortChips', actionBarAt);
    const nowAt = CLIENT.indexOf('<PlaceNowLine', actionBarAt);
    expect(shortAt).toBeGreaterThan(actionBarAt);
    expect(nowAt).toBeGreaterThan(shortAt);
    expect(descriptionAt).toBeGreaterThan(nowAt);
    expect(CLIENT).toMatch(/aside className="order-2/);
    expect((CLIENT.match(/<PlaceDescription/g) ?? []).length, 'описание не должно дублироваться').toBe(1);
  });
});

describe('запреты', () => {
  it('без стекла и blur', () => {
    const short = read('components/places/PlaceShortChips.tsx');
    const now = read('components/places/PlaceNowLine.tsx');
    for (const src of [BAR, DESC, CLIENT, short, now]) {
      expect(src).not.toMatch(/backdrop-blur|backdrop-filter/);
    }
  });
});
