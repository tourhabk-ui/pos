/**
 * Тревоги на узкой карте мини-приложения — строкой над картой (#4467, слово
 * владельца 22.12: «предупреждение закрывает карту»). Рендером:
 *  - `/map/compact`: строка тревог стоит ДО карты в документе, внутри рамки
 *    карты плашки нет, нижнее меню и кнопка Кузьмича не появились;
 *  - `/map`: прежняя плашка поверх карты, строки над картой нет;
 *  - сама строка: место занято до ответа, панель раскрывается в потоке,
 *    без стекла (под ней фон страницы, а не карта).
 *
 * Сама карта подменена: MapLibre и Leaflet в jsdom не рисуют. Размеры и
 * отсутствие наложений сняты в Chromium на 360 и 390 px (PR).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }), usePathname: () => '/map', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));
const mapStub = vi.hoisted(() => () => ({ default: (p: { height?: string }) => <div data-testid="map" data-height={p.height} /> }));
vi.mock('@/components/shared/LeafletMap', () => mapStub());
vi.mock('@/components/shared/VedarMap', () => mapStub());

import MapPageClient from '@/app/map/_MapPageClient';
import { MapThreatChip } from '@/components/map/MapThreatChip';

const FEED = {
  hasAlert: true, activeCount: 2, maxSeverity: 2, topTitle: 'Штормовое предупреждение: ветер до 25 м/с',
  feedCount: 1, feedTitles: ['Штормовое предупреждение: ветер до 25 м/с'], feedZones: [['eastern']],
};
let safety: () => Promise<Response>;

beforeEach(() => {
  localStorage.clear();
  safety = async () => new Response(JSON.stringify({ success: true, data: FEED }));
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/public/safety-status')) return safety();
    if (url.startsWith('/api/public/danger-summary')) return new Response(JSON.stringify({ ok: true, zones: [] }));
    return new Response(JSON.stringify({ success: true, data: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('экран карты', () => {
  it('узкий вход: строка тревог над картой, поверх карты плашки нет', async () => {
    const { container } = render(<MapPageClient compact />);
    const map = await screen.findByTestId('map', undefined, { timeout: 8000 });
    const chips = await screen.findAllByRole('button', { name: /угрозы по районам/ });
    expect(chips).toHaveLength(1);
    const bar = container.querySelector('[data-threat-bar]')!;
    expect(bar.contains(chips[0]!)).toBe(true);
    expect(before(bar, map)).toBe(true);
    expect(map.parentElement!.closest('.overflow-hidden')!.contains(chips[0]!)).toBe(false);
    // Высота считает строку: карта целиком на экране, но не ниже 320 px.
    expect(map.dataset.height).toMatch(/^max\(320px, calc\(100vh - \d{3}px\)\)$/);
  });

  it('обычная /map: плашка по-прежнему поверх карты, строки над картой нет', async () => {
    const { container } = render(<MapPageClient />);
    const map = await screen.findByTestId('map', undefined, { timeout: 8000 });
    const chips = await screen.findAllByRole('button', { name: /угрозы по районам/ });
    expect(chips).toHaveLength(1);
    expect(container.querySelector('[data-threat-bar]')).toBeNull();
    expect(map.parentElement!.closest('.overflow-hidden')!.contains(chips[0]!)).toBe(true);
    expect(map.dataset.height).toMatch(/^calc\(100vh - 180px/);
  });
});

describe('строка тревог', () => {
  it('до ответа место занято словами, после — одна строка с заголовком и подробностью', async () => {
    let answer: (r: Response) => void = () => undefined;
    safety = () => new Promise((r) => { answer = r; });
    const { container } = render(<MapThreatChip bar />);
    const wait = screen.getByRole('status');
    expect(wait.textContent).toMatch(/загружается/);
    expect(wait.className).toContain('min-h-[44px]');

    await act(async () => { answer(new Response(JSON.stringify({ success: true, data: FEED }))); });
    const button = await screen.findByRole('button');
    expect(screen.queryByRole('status')).toBeNull();
    expect(button.textContent).toContain('ветер до 25 м/с');
    expect(button.className).toContain('min-h-[44px]');
    expect(button.querySelector('.truncate')).not.toBeNull();
    expect(button.style.borderColor).toBe('var(--warning)');
    expect(container.innerHTML).not.toMatch(/fx-glass|--glass-fg/);
  });

  it('панель районов раскрывается под строкой, без стекла, с радаром и 112', async () => {
    const { container } = render(<MapThreatChip bar />);
    const button = await screen.findByRole('button');
    await act(async () => { button.click(); });
    const panel = screen.getByRole('region', { name: 'Угрозы по районам' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(before(button, panel)).toBe(true);
    expect(within(panel).getByRole('link').getAttribute('href')).toBe('/safety#radar');
    expect(panel.textContent).toContain('112');
    expect(container.innerHTML).not.toMatch(/fx-glass|--glass-fg/);
  });

  it('сети и копии нет — «неизвестно», а не спокойно', async () => {
    safety = async () => { throw new Error('нет сети'); };
    render(<MapThreatChip bar />);
    const button = await screen.findByRole('button');
    expect(button.textContent).toMatch(/неизвестн/i);
    expect(button.textContent).not.toMatch(/тревог нет/i);
  });

  it('плашка поверх карты осталась на стекле', async () => {
    const { container } = render(<MapThreatChip />);
    await screen.findByRole('button');
    expect(container.querySelector('.fx-glass-dense')).not.toBeNull();
    expect(container.querySelector('[data-threat-bar]')).toBeNull();
  });
});
