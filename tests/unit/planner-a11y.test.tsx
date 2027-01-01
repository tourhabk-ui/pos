/**
 * Доступность экрана планировщика (разбор планера 14.11, экран-14): день
 * открывается с клавиатуры, окно «Операторы» — диалог с названной кнопкой
 * «Закрыть» и закрывается Escape. Рендером настоящего экрана (подмена — как
 * в planner-estimate-live).
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planner',
}));
vi.mock('next/dynamic', () => ({ default: () => function DynamicStub() { return null; } }));
vi.mock('@/hooks/useMyReferralCode', () => ({ useMyReferralCode: () => null }));
vi.mock('@/lib/funnel/beacon', () => ({ funnelBeacon: vi.fn() }));

import { PlannerClient } from '@/app/planner/_PlannerClient';
import { loadDayDragKit } from '@/components/planner/day-drag-kit';

// Перетаскивание дней грузится отдельно (planner-lazy-weight): здесь — заранее.
beforeAll(async () => { await loadDayDragKit(); });

const day = (n: number, type: string, extra: Record<string, unknown> = {}) => ({
  day: n, type, zone: 'avachinsky', title: `День ${n}`, description: '', activityType: 'volcano',
  priceFrom: 0, priceTo: 0, coords: [53, 158], defaultTransport: 'walking', allowedTransports: ['walking'],
  difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [], ...extra,
});

// Двое, местные (ни ночей дома, ни трансфера аэропорта): в смете только туры.
const RECOMMENDATION = {
  zones: [], warnings: [], itinerary: '',
  days: [
    day(1, 'activity', { title: 'Авачинский вулкан', realPrice: 10000,
      realTour: { tourId: 't-1', priceUnit: 'per_person', maxParticipants: 10, lodgingIncluded: null } }),
    day(2, 'activity', { title: 'Мутновский вулкан', realPrice: 30000,
      realTour: { tourId: 't-2', priceUnit: 'per_tour', maxParticipants: 4, lodgingIncluded: null } }),
    day(3, 'activity', { title: 'Прогулка у океана' }),
  ],
  priceBreakdown: { activities: [0, 0], accommodation: [0, 0], transport: [0, 0], perPersonTotal: [0, 0] },
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const json = String(url).startsWith('/api/planner/recommend')
      ? { success: true, data: RECOMMENDATION }
      : { success: true, data: [], tours: [] };
    return { ok: true, json: async () => json } as Response;
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const next = () => fireEvent.click(screen.getByRole('button', { name: /Дальше/ }));
/** Текст без неразрывных пробелов: toLocaleString('ru-RU') делит тысячи U+00A0. */
const text = (el: Element) => (el.textContent ?? '').replace(/\u00a0/g, ' ');

/** Кнопка «Удалить день» в карточке дня с этим заголовком. */
function deleteButtonOf(title: string): HTMLElement {
  for (const btn of screen.getAllByTitle('Удалить день')) {
    let el: HTMLElement | null = btn;
    while (el && !(el.textContent ?? '').includes(title)) el = el.parentElement;
    if (el && (el.textContent ?? '').split('Удалить').length <= 2) return btn;
    if (el && !(el.textContent ?? '').includes('Авачинский вулкан')) return btn;
  }
  throw new Error(`кнопка удаления дня «${title}» не найдена`);
}

async function buildPlan() {
  render(<PlannerClient />);
  // Местный: без дней на самолёт, ночей дома и трансфера аэропорта.
  fireEvent.click(screen.getByRole('radio', { name: /Живу на Камчатке/ }));
  fireEvent.change(screen.getByLabelText('Первый день поездки'), { target: { value: '2030-08-03' } });
  fireEvent.change(screen.getByLabelText('Последний день поездки'), { target: { value: '2030-08-05' } });
  next(); next(); next();
  fireEvent.click(screen.getByRole('button', { name: /Вулканы/ }));
  fireEvent.click(screen.getByRole('button', { name: /Собрать маршрут/ }));
  return screen.findByTestId('price-estimate');
}

describe('доступность экрана', () => {
  it('день открывается с клавиатуры: Enter на строке дня — правка', async () => {
    await buildPlan();
    const row = await screen.findByRole('button', { name: /^День 2: Мутновский вулкан — открыть правку$/ });
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /^День 2: Мутновский вулкан — закрыть правку$/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('«Операторы» — диалог с названием, кнопка «Закрыть», Escape закрывает', async () => {
    await buildPlan();
    fireEvent.click(screen.getAllByTitle('Операторы')[0]!);
    const dialog = screen.getByRole('dialog', { name: /^Операторы: / });
    // Крестик в шапке назван (был без имени); внизу — прежняя кнопка «Закрыть».
    expect(within(dialog).getAllByRole('button', { name: 'Закрыть' }).some((b) => b.getAttribute('aria-label') === 'Закрыть')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
