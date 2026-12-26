// @vitest-environment jsdom
/**
 * Сводка угроз на карте и пепел в зоне вулкана (#1428, решение владельца 30.09).
 *
 * 1. /map не отвечал на «что сейчас опасно в крае» — ответ жил на радаре
 *    /safety. Плашка берёт тот же safety-status, у неё три исхода, и
 *    «спокойно» из отсутствия данных она не рисует.
 * 2. Пепел оранжевого/красного вулкана знала только карточка вулкана; зона
 *    геофенса (карта и экран маршрута, офлайн) говорила «избегайте кратера».
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { mapThreatSummary, ageLabel } from '@/lib/safety/map-threat-summary';
import { ashfallZoneNote, ASHFALL_RULES } from '@/lib/safety/ashfall-guidance';

const read = (p: string) => readFileSync(p, 'utf-8');

// Страница /map рендером: сама карта (MapLibre/Leaflet) в jsdom не рисует —
// подменена узлом, остальное настоящее.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }), usePathname: () => '/map', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/session-state', () => ({ sessionState: () => Promise.resolve(false) }));
vi.mock('@/components/shared/LeafletMap', () => ({ default: () => React.createElement('div', { 'data-testid': 'map' }) }));
vi.mock('@/components/shared/VedarMap', () => ({ default: () => React.createElement('div', { 'data-testid': 'map' }) }));

const FEED = { hasAlert: true, activeCount: 3, topTitle: 'Паводок на р. Камчатка' };

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/api/public/safety-status')) return new Response(JSON.stringify({ success: true, data: FEED }));
    if (url.startsWith('/api/public/danger-summary')) return new Response(JSON.stringify({ ok: true, zones: [] }));
    return new Response(JSON.stringify({ success: true, data: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function showMap(props: { compact?: boolean; openSafety?: boolean } = {}) {
  const { default: MapPageClient } = await import('@/app/map/_MapPageClient');
  const result = render(React.createElement(MapPageClient, props));
  await screen.findByTestId('map', undefined, { timeout: 8000 });
  return result;
}

const fetchedSafetyStatus = () =>
  vi.mocked(fetch).mock.calls.some(([input]) => String(input).startsWith('/api/public/safety-status'));

describe('сводка угроз: три исхода', () => {
  it('тревоги есть — число и верхняя', () => {
    const s = mapThreatSummary({ hasAlert: true, activeCount: 3, topTitle: 'Паводок на р. Камчатка' });
    expect(s.state).toBe('alert');
    expect(s.label).toBe('3 тревоги в крае');
    expect(s.detail).toBe('Паводок на р. Камчатка');
  });

  it('склонение: 1 тревога, 5 тревог, 11 тревог, 21 тревога', () => {
    expect(mapThreatSummary({ activeCount: 1 }).label).toBe('1 тревога в крае');
    expect(mapThreatSummary({ activeCount: 5 }).label).toBe('5 тревог в крае');
    expect(mapThreatSummary({ activeCount: 11 }).label).toBe('11 тревог в крае');
    expect(mapThreatSummary({ activeCount: 21 }).label).toBe('21 тревога в крае');
  });

  it('источник ответил, тревог нет — спокойно', () => {
    expect(mapThreatSummary({ hasAlert: false, activeCount: 0 }).state).toBe('calm');
  });

  it('источник недоступен или ответа нет — «неизвестно», не «спокойно»', () => {
    expect(mapThreatSummary({ unavailable: true, hasAlert: false, activeCount: 0 }).state).toBe('unknown');
    expect(mapThreatSummary(null).state).toBe('unknown');
  });

  it('офлайн из кеша — возраст виден', () => {
    const s = mapThreatSummary({ hasAlert: false, activeCount: 0 }, 5 * 3_600_000);
    expect(s.state).toBe('calm');
    expect(s.detail).toBe('данные 5 ч назад');
    expect(ageLabel(30 * 60_000)).toBe('меньше часа назад');
    expect(ageLabel(50 * 3_600_000)).toBe('2 дн назад');
  });
});

describe('плашка на карте', () => {
  const chip = read('components/map/MapThreatChip.tsx');

  it('подключена на /map и берёт общий источник', async () => {
    // /map v2 (PR 1): сводка МЧС живёт в полосе безопасности 48 px под шапкой,
    // узкий вход /map/compact сохраняет прежнюю плашку. Рендером, не исходником.
    const expected = mapThreatSummary(FEED);
    expect(expected.label).toBe('3 тревоги в крае');

    // Обычная /map: полоса безопасности показывает сводку из общего источника.
    await showMap();
    const strip = screen.getByTestId('map-safety-strip');
    const toggle = await within(strip).findByTestId('mchs-summary-toggle');
    await vi.waitFor(() => { expect(toggle.textContent).toContain('Сводка МЧС · 3'); });
    expect(fetchedSafetyStatus()).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    cleanup();

    // Ссылка «обстановка» (openSafety) раскрывает сводку сразу.
    await showMap({ openSafety: true });
    expect(screen.getByTestId('mchs-summary-toggle').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('mchs-summary-dropdown')).toBeTruthy();
    cleanup();

    // Узкий вход /map/compact: прежняя строка плашки с той же сводкой;
    // полосы безопасности v2 там нет.
    const { container } = await showMap({ compact: true });
    const bar = await vi.waitFor(() => {
      const el = container.querySelector('[data-threat-bar] button');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(bar.textContent).toContain(expected.label);
    expect(bar.getAttribute('aria-label')).toContain(expected.detail!);
    expect(bar.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('map-safety-strip')).toBeNull();
    cleanup();

    const compactOpen = await showMap({ compact: true, openSafety: true });
    const openBar = await vi.waitFor(() => {
      const el = compactOpen.container.querySelector('[data-threat-bar] button');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(openBar.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('region', { name: 'Угрозы по районам' })).toBeTruthy();
  });

  // «Недоступный источник не затирает известный ответ в кеше» — с 10.11
  // рендером, а не строкой исходника: tests/unit/map-threat-panel.test.tsx.

  it('стекло по §2: тёмное, тревога — кромкой предупреждения', () => {
    // Плотное — с 14.10 (текст над светлой картой, Lighthouse прогон 14);
    // плотность держит рендер в lighthouse-run14-a11y.test.tsx.
    expect(chip).toMatch(/className="fx-glass(?:-dense)? /);
    // Не data-theme="dark": token-gate на /map считает переопределение
    // --accent/--danger на элементе нарушением (CI 30.09).
    expect(chip).not.toMatch(/^\s+data-theme=/m);
    expect(chip).toMatch(/var\(--glass-fg\)/);
    expect(chip).toMatch(/'alert' \? 'var\(--warning\)'/);
    expect(chip).not.toMatch(/bg-black\/40|backdrop-blur-md/);
  });
});

describe('пепел в зоне вулкана', () => {
  it('оранжевый/красный — строка о пепле, жёлтый/зелёный — нет', () => {
    expect(ashfallZoneNote('orange')).toMatch(/Выброс пепла вероятен/);
    expect(ashfallZoneNote('red')).toMatch(/Выброс пепла вероятен/);
    expect(ashfallZoneNote('yellow')).toBeNull();
    expect(ashfallZoneNote(null)).toBeNull();
  });

  it('строка не сочинена: опирается на правила справочника', () => {
    const note = ashfallZoneNote('red')!;
    expect(ASHFALL_RULES[0]).toMatch(/вдыхание пепла опасно для лёгких/);
    expect(note).toMatch(/вдыхание пепла опасно для лёгких/);
    expect(ASHFALL_RULES[1]).toMatch(/смоченную содовым раствором/);
    expect(note).toMatch(/смоченная содовым раствором/);
    expect(ASHFALL_RULES[4]).toMatch(/очках/);
  });

  it('роут геозон добавляет её к зоне вулкана', () => {
    const route = read('app/api/safety/geofence-zones/route.ts');
    expect(route).toMatch(/ashfallZoneNote\(row\.acc\)/);
  });
});
