// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { firstUncheckedPlanningItem } from '@/app/planning/PlanningNextStep';
import { MCHS_ONLINE_FORM_URL } from '@/lib/safety/mchs-registration';

const state = vi.hoisted(() => ({
  cached: false,
  coverage: 'covered',
  download: vi.fn(),
}));

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({
    status: state.cached ? 'cached' : 'idle',
    progress: { done: 0, failed: 0, total: 0, percent: 0 },
    regionMeta: state.cached ? { sizeBytes: 10 * 1024 * 1024 } : null,
    error: null,
    download: state.download,
    remove: vi.fn(),
  }),
}));
vi.mock('@/lib/offline/coverage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/offline/coverage')>()),
  probeCoverage: vi.fn(async () => ({
    state: state.coverage, ratio: state.coverage === 'covered' ? 1 : 0,
    need: 1, checked: 1, present: state.coverage === 'covered' ? 1 : 0,
    sampled: false, reason: null,
  })),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const originalScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
const scroll = vi.fn();

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/planning');
  state.cached = false;
  state.coverage = 'covered';
  state.download.mockClear();
  scroll.mockClear();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scroll });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }))));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalScroll) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScroll);
  else delete (Element.prototype as Partial<Element>).scrollIntoView;
  localStorage.clear();
  window.history.replaceState({}, '', '/planning');
});

async function open() {
  const { PlanningClient } = await import('@/app/planning/_PlanningClient');
  return render(<PlanningClient />);
}

function next() {
  return screen.queryByRole('button', { name: /^Дальше:/ });
}
function mchs() { return screen.getByRole('checkbox', { name: 'МЧС регистрация оформлена' }); }
function emergency() { return screen.getByRole('checkbox', { name: 'Контакты экстренных служб' }); }

function saveManual(mchsDone: boolean, emergencyDone: boolean) {
  localStorage.setItem('trip_checklist', JSON.stringify([
    { id: 'maps', label: 'Карты региона скачаны', done: false },
    { id: 'mchs', label: 'МЧС регистрация оформлена', done: mchsDone },
    { id: 'offline', label: 'Маршрут сохранён офлайн', done: false },
    { id: 'emergency', label: 'Контакты экстренных служб', done: emergencyDone },
    { id: 'gear', label: 'Проверка снаряжения', done: false },
  ]));
}

function saveRoute() {
  localStorage.setItem('active_trail_route_id', 'r1');
  localStorage.setItem('trail_map_saved_r1', JSON.stringify({
    at: Date.now(), tiles: 1, sampleUrls: ['https://vedarai.ru/tile'],
  }));
}

function saveGear() {
  localStorage.setItem('gear_checked', JSON.stringify(["map","compass","boots","rain","thermo","fleece","firstaid","bear","whistle","headlamp","poles","backpack","tent","water","filter","food","phone","powerbank"]));
}

describe('выбор следующего пункта', () => {
  it('берёт первый неотмеченный сверху, независимо от порядка отметок', () => {
    const a = { id: 'a', done: false };
    const b = { id: 'b', done: false };
    const c = { id: 'c', done: true };
    expect(firstUncheckedPlanningItem([a, b, c])).toBe(a);
    expect(firstUncheckedPlanningItem([{ ...a, done: true }, b, c])).toBe(b);
    expect(firstUncheckedPlanningItem([{ ...a, done: true }, { ...b, done: true }])).toBeUndefined();
    expect(firstUncheckedPlanningItem([])).toBeUndefined();
  });

  it('при первом открытии ничего не отмечает и показывает пропущенный пункт после изменений', async () => {
    await open();
    expect(screen.getByText('Выполнено 0 из 5')).toBeTruthy();
    expect(next()?.textContent).toBe('Дальше: Карты региона скачаны');
    expect(mchs().getAttribute('aria-checked')).toBe('false');
    expect(emergency().getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem('trip_checklist')).toBeNull();
    cleanup();

    state.cached = true;
    saveManual(false, true);
    await open();
    await waitFor(() => expect(next()?.textContent).toBe('Дальше: МЧС регистрация оформлена'));
    fireEvent.click(mchs());
    expect(next()?.textContent).toBe('Дальше: Маршрут сохранён офлайн');
    cleanup();

    saveManual(true, false);
    saveRoute();
    state.coverage = 'none';
    await open();
    await waitFor(() => expect(next()?.textContent).toBe('Дальше: Карта маршрута удалена системой — сохраните заново'));
  });

  it('скрывает подсказку, когда всё выполнено, и возвращает её после снятия отметки', async () => {
    state.cached = true;
    saveManual(true, true);
    saveRoute();
    saveGear();
    await open();
    await screen.findByText('Всё готово! Удачного похода.');
    expect(next()).toBeNull();
    fireEvent.click(emergency());
    expect(next()?.textContent).toBe('Дальше: Контакты экстренных служб');
  });
});

describe('нажатие на подсказку', () => {
  it.each([false, true])('только прокручивает к пункту и ставит фокус; prefers-reduced-motion=%s', async (reduced) => {
    const originalMatch = window.matchMedia;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const openWindow = vi.spyOn(window, 'open').mockImplementation(() => null);
      const targets: string[] = [];
      scroll.mockImplementation(function (this: Element) { targets.push(this.id); });

      for (const id of ['maps', 'mchs', 'emergency']) {
        cleanup();
        localStorage.clear();
        state.cached = id !== 'maps';
        saveManual(id === 'emergency', false);
        if (id === 'emergency') saveRoute();
        await open();
        if (id === 'emergency') {
          await waitFor(() => expect(next()?.textContent).toBe('Дальше: Контакты экстренных служб'));
        }
        const before = localStorage.getItem('trip_checklist');
        const button = next()!;
        expect(button.getAttribute('type')).toBe('button');
        fireEvent.click(button);
        const target = document.getElementById('planning-check-' + id)!;
        expect(button.getAttribute('aria-controls')).toBe(target.id);
        expect(targets[targets.length - 1]).toBe(target.id);
        expect(scroll).toHaveBeenLastCalledWith({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
        expect(document.activeElement).toBe(target);
        expect(localStorage.getItem('trip_checklist')).toBe(before);
      }
      expect(state.download).not.toHaveBeenCalled();
      expect(openWindow).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: 'Проверка снаряжения' })).toBeNull();
    } finally {
      vi.stubGlobal('matchMedia', originalMatch);
      scroll.mockReset();
    }
  });
});

describe('ручные отметки', () => {
  it.each([
    ['mchs', mchs],
    ['emergency', emergency],
  ] as const)('%s отмечается и снимается явным нажатием, состояние сохраняется', async (id, getItem) => {
    state.cached = true;
    saveRoute();
    await open();
    await screen.findByText('Выполнено 2 из 5');
    const openWindow = vi.spyOn(window, 'open').mockImplementation(() => null);

    fireEvent.click(getItem());
    expect(getItem().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Выполнено 3 из 5')).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('trip_checklist')!) as { id: string; done: boolean }[];
    expect(saved.find(i => i.id === id)?.done).toBe(true);
    expect(openWindow).not.toHaveBeenCalled();
    expect(scroll).not.toHaveBeenCalled();

    cleanup();
    await open();
    await waitFor(() => expect(getItem().getAttribute('aria-checked')).toBe('true'));

    fireEvent.click(getItem());
    expect(getItem().getAttribute('aria-checked')).toBe('false');
    const after = JSON.parse(localStorage.getItem('trip_checklist')!) as { id: string; done: boolean }[];
    expect(after.find(i => i.id === id)?.done).toBe(false);
  });

  it('переходы к форме МЧС и экстренной связи работают отдельно и ничего не отмечают', async () => {
    await open();
    for (const completed of [false, true]) {
      if (completed) {
        fireEvent.click(mchs());
        fireEvent.click(emergency());
      }
      const link = screen.getByRole('link', { name: /Открыть форму регистрации МЧС/ });
      expect(link.getAttribute('href')).toBe(MCHS_ONLINE_FORM_URL);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      link.addEventListener('click', e => e.preventDefault(), { once: true });
      fireEvent.click(link);

      let scrolled: Element | null = null;
      scroll.mockImplementation(function (this: Element) { scrolled = this; });
      fireEvent.click(screen.getByRole('button', { name: 'Перейти к блоку «Экстренная связь»' }));
      expect(scrolled).toBe(screen.getByText('Экстренная связь').closest('div')?.parentElement);
      expect(mchs().getAttribute('aria-checked')).toBe(String(completed));
      expect(emergency().getAttribute('aria-checked')).toBe(String(completed));
      scroll.mockReset();
    }
  });

  it('в режиме маршрута новая подсказка не появляется', async () => {
    window.history.replaceState({}, '', '/planning?mode=trail');
    await open();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Готовность к походу' })).toBeNull());
    expect(next()).toBeNull();
  });
});
