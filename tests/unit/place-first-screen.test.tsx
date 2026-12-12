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

import PlaceActionsRow from '@/components/places/PlaceActionsRow';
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
const BAR = read('components/places/PlaceActionsRow.tsx');
const DESC = read('components/places/PlaceDescription.tsx');

afterEach(cleanup);

const ESSENCE = 'Три скалы-кекура на входе в Авачинскую бухту — памятник природы.';
const BODY = 'По легенде, это были три брата.\nСкалы сложены осадочными туфами.';

describe('одна кнопка маршрута', () => {
  it('три кнопки первого экрана по 44 px: «Навигатор», «В закладки», «Поделиться»', () => {
    // Карточка v2 (макет Эскиза, 12.12): строка вместо липкой шапки действий.
    render(<PlaceActionsRow placeId="p" name="Скалы Три Брата" />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBe(3);
    expect(screen.getByRole('button', { name: 'Навигатор' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'В избранное' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Поделиться' })).toBeTruthy();
    for (const b of buttons) expect(b.className).toMatch(/\bh-11\b/);
    // Чужих навигаторов нет: кнопка — не ссылка наружу.
    expect(screen.queryAllByRole('link').length).toBe(0);
  });

  it('ссылка компаса на карточке одна, href прежний (карточка v2)', () => {
    expect((CLIENT.match(/href=\{trailLinkForPlace\(place\)\}/g) ?? []).length).toBe(1);
    // Липкой шапки действий с квадратом компаса на карточке v2 нет.
    expect(CLIENT).not.toContain('<PlaceActionBar');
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

  it('три кнопки первого экрана, затем свой путь и описание; дублей «Коротко» нет', () => {
    const actionsAt = CLIENT.indexOf('<PlaceActionsRow');
    const ownRouteAt = CLIENT.indexOf('<PlaceOwnRoute', actionsAt);
    const descriptionAt = CLIENT.indexOf('<PlaceDescription', actionsAt);
    expect(actionsAt).toBeGreaterThan(-1);
    expect(ownRouteAt).toBeGreaterThan(actionsAt);
    expect(descriptionAt).toBeGreaterThan(ownRouteAt);
    // Макет Эскиза v2: чипы «Коротко» и строка погоды дублировали опасности и факты.
    expect(CLIENT).not.toMatch(/<PlaceShortChips|<PlaceNowLine/);
    expect((CLIENT.match(/<PlaceDescription/g) ?? []).length, 'описание не должно дублироваться').toBe(1);
  });
});

describe('запреты', () => {
  it('без стекла и blur', () => {
    for (const src of [BAR, DESC, CLIENT]) {
      expect(src).not.toMatch(/backdrop-blur|backdrop-filter/);
    }
  });
});
