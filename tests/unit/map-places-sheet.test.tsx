// @vitest-environment jsdom
/**
 * Список мест карты на телефоне — с поиском и фильтрами в самой шторке (#4926,
 * слово владельца 31.12: «список на карте должен быть с поиском и фильтрами а
 * не списком»). Судит рендер настоящей страницы карты.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

// Карточка места грузится лениво: заглушка называет, какое место открыто.
vi.mock('next/dynamic', () => ({
  default: () => (p: { initialData?: { title: string } }) => (p.initialData ? <div data-testid="place-card">{p.initialData.title}</div> : null),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));


import MapPageClient from '@/app/map/_MapPageClient';

const place = (id: string, title: string, locationType: string, lat: number, extra: Record<string, unknown> = {}) => ({
  id, title, locationType, activityType: null, lat, lng: 158.6, description: '', onRoute: false, urlSlug: id, placeTours: 0, ...extra,
});
const PLACES = [
  place('avacha', 'Авачинский вулкан', 'volcano', 53.25, { placeTours: 3, onRoute: true }),
  place('kurilskoe', 'Курильское озеро', 'lake', 51.45, { placeTours: 1, parkClosure: 'Маршруты парка закрыты' }),
  place('mutnovsky', 'Мутновский вулкан', 'volcano', 52.45),
];

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (
    String(url).startsWith('/api/routes')
      ? new Response(JSON.stringify({ success: true, data: PLACES }))
      : new Response(JSON.stringify({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }))
  )));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'geolocation');
});

async function openSheet() {
  render(<MapPageClient mapPackBaseUrl={null} />);
  await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
  fireEvent.click(screen.getByTestId('mobile-list-pill'));
  return within(screen.getByTestId('mobile-places-sheet'));
}
type Sheet = Awaited<ReturnType<typeof openSheet>>;
const titles = (s: Sheet) => PLACES.map((p) => p.title).filter((t) => s.queryByRole('button', { name: new RegExp(`^${t}`) }));
const heading = (s: Sheet) => s.getByRole('heading').textContent;

describe('шторка списка мест', () => {
  it('поиск — в шторке и общий с картой; сказано, что ищем по всем местам; «Сбросить» возвращает список', async () => {
    const s = await openSheet();
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'мутнов' } });
    expect(titles(s)).toEqual(['Мутновский вулкан']);
    expect(heading(s)).toBe('Места на карте · 1');
    expect(s.getByRole('status').textContent).toBe('Поиск «мутнов» по всем местам');
    const top = screen.getAllByLabelText<HTMLInputElement>('Поиск места на карте').find((el) => el.placeholder === 'Поиск места или вулкана')!;
    expect(top.value).toBe('мутнов');
    // Второго поля поиска на экране нет, пока открыт список.
    expect(top.closest('[hidden]')).not.toBeNull();
    fireEvent.click(s.getByRole('button', { name: 'Сбросить' }));
    expect(titles(s)).toHaveLength(3);
    expect(s.queryByRole('button', { name: 'Сбросить' })).toBeNull();
  });

  it('категория и «С турами» складываются, счётчик равен числу строк', async () => {
    const s = await openSheet();
    fireEvent.click(s.getByRole('button', { name: 'С турами · 2' }));
    expect(titles(s)).toEqual(['Авачинский вулкан', 'Курильское озеро']);
    fireEvent.change(s.getByLabelText('Категория мест'), { target: { value: 'volcano' } });
    expect(titles(s)).toEqual(['Авачинский вулкан']);
    expect(heading(s)).toBe('Места на карте · 1');
    expect(s.getByRole('status').textContent).toBe('Вулканы · только с турами');
    fireEvent.click(s.getByRole('button', { name: 'Все · 3' }));
    expect(titles(s)).toHaveLength(3);
    expect(s.getByRole('button', { name: 'Все · 3' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('фильтр, нажатый при запросе, снимает запрос, а не остаётся без действия', async () => {
    const s = await openSheet();
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'мутнов' } });
    fireEvent.click(s.getByRole('button', { name: /^С маршрутом/ }));
    expect(s.getByRole<HTMLInputElement>('searchbox').value).toBe('');
    expect(titles(s)).toEqual(['Авачинский вулкан']);
  });

  it('ничего не нашлось — сказано словами', async () => {
    const s = await openSheet();
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'щщщ' } });
    expect(s.getByText(/^По запросу «щщщ» мест не найдено\. Искали по названиям/)).toBeTruthy();
  });

  it('в строке — туры и закрытие парка; нажатие открывает карточку места и не уводит со страницы', async () => {
    const s = await openSheet();
    expect(s.getByRole('button', { name: /^Авачинский вулкан/ }).textContent).toContain('3 тура');
    expect(s.getByRole('button', { name: /^Мутновский вулкан/ }).textContent).not.toContain('тур');
    const row = s.getByRole('button', { name: /^Курильское озеро/ });
    expect(row.textContent).toContain('Маршруты парка закрыты');
    expect(row.closest('a')).toBeNull();
    fireEvent.click(row);
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
    expect(screen.getByTestId('place-card').textContent).toBe('Курильское озеро');
  });

  it('своей точки нет — «Ближе ко мне» не предлагается; есть — список по расстоянию', async () => {
    const without = await openSheet();
    expect(without.queryByRole('button', { name: 'Ближе ко мне' })).toBeNull();
    cleanup();
    const position = { coords: { latitude: 51.4, longitude: 158.6, accuracy: 8 }, timestamp: Date.now() };
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (p: unknown) => void) => ok(position),
        watchPosition: (ok: (p: unknown) => void) => { ok(position); return 1; },
        clearWatch: () => undefined,
      },
    });
    render(<MapPageClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
    fireEvent.click(screen.getByRole('button', { name: /местоположение/i }));
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    const s = within(screen.getByTestId('mobile-places-sheet'));
    fireEvent.click(s.getByRole('button', { name: 'Ближе ко мне' }));
    const rows = s.getAllByRole('button', { name: /км/ }).map((b) => b.textContent ?? '');
    expect(rows[0]).toMatch(/^Курильское озеро.*5,6 км/);
    expect(rows[1]).toMatch(/^Мутновский/);
  });

  it('сводка о толчках не загрузилась — так и сказано, а не «на карте толчки»', async () => {
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      String(url).startsWith('/api/routes') ? base(url) : new Response('{}', { status: 500 }))));
    const s = await openSheet();
    fireEvent.change(s.getByLabelText('Категория мест'), { target: { value: 'quakes' } });
    expect(await s.findByText(/^Свежая сводка о толчках не загрузилась\. Чтобы вернуть список мест/)).toBeTruthy();
    expect(s.queryByText(/На карте сейчас толчки/)).toBeNull();
  });

  it('экран стал широким — шторка закрывается и отпускает прокрутку страницы', async () => {
    let wide = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() { return wide && query === '(min-width: 1024px)'; },
      addEventListener: (_: string, fn: () => void) => { listeners.add(fn); },
      removeEventListener: (_: string, fn: () => void) => { listeners.delete(fn); },
    }));
    await openSheet();
    expect(document.body.style.overflow).toBe('hidden');
    wide = true;
    act(() => { listeners.forEach((fn) => fn()); });
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('список разворачивается кнопкой и смахиванием, вниз — уменьшается и закрывается', async () => {
    const s = await openSheet();
    const sheet = screen.getByTestId('mobile-places-sheet');
    const swipe = (from: number, to: number) => {
      fireEvent.touchStart(s.getByRole('heading'), { touches: [{ clientY: from }] });
      fireEvent.touchEnd(s.getByRole('heading'), { changedTouches: [{ clientY: to }] });
    };
    swipe(400, 200);
    expect(sheet.dataset.size).toBe('full');
    swipe(200, 400);
    expect(sheet.dataset.size).toBe('half');
    fireEvent.click(s.getByRole('button', { name: 'Развернуть список' }));
    expect(sheet.dataset.size).toBe('full');
    swipe(200, 400);
    swipe(200, 400);
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
  });
});
