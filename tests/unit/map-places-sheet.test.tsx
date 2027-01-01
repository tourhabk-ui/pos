// @vitest-environment jsdom
/**
 * Список мест карты на телефоне — с поиском и фильтрами в самой шторке (#4926,
 * слово владельца 31.12: «список на карте должен быть с поиском и фильтрами а
 * не списком»). Судит рендер настоящей страницы карты. С #4938 карта под
 * шторкой живая, высот три, в строке — снимок места, виды мест — кнопками.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

// Карточка места грузится лениво: заглушка называет, какое место открыто.
// Запасная карта — кнопкой: нажатие на точку.
vi.mock('next/dynamic', () => ({
  default: () => (p: { initialData?: { title: string }; onMarkerClick?: (id: string) => void }) => (
    p.initialData ? <div data-testid="place-card">{p.initialData.title}</div>
      : p.onMarkerClick ? <button type="button" onClick={() => p.onMarkerClick!('kurilskoe')}>точка на карте</button> : null
  ),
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
import { straightLineFromPetropavlovsk } from '@/lib/places/distance-to-city';

const place = (id: string, title: string, locationType: string, lat: number, extra: Record<string, unknown> = {}) => ({
  id, title, locationType, activityType: null, lat, lng: 158.6, description: '', onRoute: false, urlSlug: id, placeTours: 0, ...extra,
});
const PLACES = [
  place('avacha', 'Авачинский вулкан', 'volcano', 53.25, { placeTours: 3, onRoute: true, imageUrl: '/api/images/route/5428e795-f9d3-44cd-9b12-b7787386d0ba?size=card' }),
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
    expect(heading(s)).toBe('Поиск «мутнов» по всем местам · 1 место');
    const top = screen.getAllByLabelText<HTMLInputElement>('Поиск места на карте').find((el) => el.placeholder === 'Место или вулкан')!;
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
    fireEvent.click(s.getByRole('button', { name: 'Вулканы · 2' }));
    expect(titles(s)).toEqual(['Авачинский вулкан']);
    expect(heading(s)).toBe('Вулканы · только с турами · 1 место');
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
    expect(s.queryByRole('button', { name: 'Ближе к аэропорту Елизово' })).toBeNull();
    fireEvent.click(s.getByRole('button', { name: 'Ближе ко мне' }));
    const rows = s.getAllByRole('button', { name: /км/ }).map((b) => b.textContent ?? '');
    expect(rows[0]).toMatch(/^Курильское озеро.*5,6 км/);
    expect(rows[1]).toMatch(/^Мутновский/);
    // Своя точка — расстояние от туриста, не подпись города.
    expect(rows[0]).not.toContain('от Петропавловска');
  });

  it('без геолокации строка — по прямой от Петропавловска, и порядок к городу по возрастанию', async () => {
    const s = await openSheet();
    expect(s.queryByRole('button', { name: 'Ближе ко мне' })).toBeNull();
    expect(s.getByRole('button', { name: 'Ближе к Петропавловску' })).toBeTruthy();
    expect(s.getByRole('button', { name: 'Ближе к аэропорту Елизово' })).toBeTruthy();

    const avacha = s.getByRole('button', { name: /^Авачинский вулкан/ });
    const sameAsPlacePage = straightLineFromPetropavlovsk(53.25, 158.6);
    expect(sameAsPlacePage).toContain('по прямой от Петропавловска');
    expect(avacha.textContent).toContain(sameAsPlacePage);

    fireEvent.click(s.getByRole('button', { name: 'Ближе к Петропавловску' }));
    const rows = s.getAllByRole('button', { name: /по прямой от Петропавловска/ }).map((b) => b.textContent ?? '');
    expect(rows[0]).toMatch(/^Авачинский вулкан/);
    expect(rows[1]).toMatch(/^Мутновский вулкан/);
    expect(rows[2]).toMatch(/^Курильское озеро/);
    expect(s.getByText('Ближе к Петропавловску по прямой — первыми. Место в списке не продаётся.')).toBeTruthy();
    expect(s.getByRole('button', { name: 'Ближе к Петропавловску' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(s.getByRole('button', { name: 'Ближе к аэропорту Елизово' }));
    const byAirport = s.getAllByRole('button', { name: /по прямой от аэропорта Елизово/ }).map((b) => b.textContent ?? '');
    expect(byAirport[0]).toMatch(/^Авачинский вулкан/);
    expect(byAirport[2]).toMatch(/^Курильское озеро/);
    expect(s.getByText('Ближе к аэропорту Елизово по прямой — первыми. Место в списке не продаётся.')).toBeTruthy();
    expect(s.queryByRole('button', { name: 'Ближе ко мне' })).toBeNull();
  });

  it('подсказка поиска без своей точки называет ту же прямую от Петропавловска', async () => {
    render(<MapPageClient mapPackBaseUrl={null} />);
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
    const field = screen.getAllByLabelText<HTMLInputElement>('Поиск места на карте')
      .find((el) => el.placeholder === 'Место или вулкан')!;
    fireEvent.change(field, { target: { value: 'авач' } });
    const row = within(screen.getByTestId('map-search-results')).getByRole('button', { name: /Авачинский/ });
    expect(row.textContent).toContain(straightLineFromPetropavlovsk(53.25, 158.6));
  });

  it('сводка о толчках не загрузилась — так и сказано, а не «на карте толчки»', async () => {
    const base = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      String(url).startsWith('/api/routes') ? base(url) : new Response('{}', { status: 500 }))));
    const s = await openSheet();
    fireEvent.click(s.getByRole('button', { name: 'Ещё' }));
    fireEvent.click(await s.findByRole('button', { name: 'Землетрясения за сутки · не прочитаны' }));
    expect(await s.findByText(/^Свежая сводка о толчках не загрузилась\. Чтобы вернуть список мест/)).toBeTruthy();
    expect(s.queryByText(/На карте сейчас толчки/)).toBeNull();
  });

  it('экран стал широким — шторка закрывается', async () => {
    let wide = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() { return wide && query === '(min-width: 1024px)'; },
      addEventListener: (_: string, fn: () => void) => { listeners.add(fn); },
      removeEventListener: (_: string, fn: () => void) => { listeners.delete(fn); },
    }));
    await openSheet();
    wide = true;
    act(() => { listeners.forEach((fn) => fn()); });
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
  });

  it('список разворачивается кнопкой и смахиванием, вниз — уменьшается до низкой и закрывается с неё', async () => {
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
    // С половины список не закрывается: остаются поиск, фильтры и счётчик.
    expect(sheet.dataset.size).toBe('low');
    expect(titles(s)).toEqual([]);
    expect(heading(s)).toBe('3 места');
    expect(s.getByRole('searchbox')).toBeTruthy();
    swipe(200, 400);
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
  });

  it('карта под списком живая: затемнения, ловушки фокуса и замка прокрутки нет; Escape закрывает', async () => {
    await openSheet();
    const sheet = screen.getByTestId('mobile-places-sheet');
    expect(sheet.getAttribute('aria-modal')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    // Затемнение — слой во весь экран рядом со шторкой.
    expect([...sheet.parentElement!.children].filter((el) => el !== sheet && /\binset-0\b/.test(el.className))).toEqual([]);
    expect(document.activeElement).toBe(sheet);
    // Tab с последнего элемента не возвращается в начало шторки: ловушки нет.
    const last = [...sheet.querySelectorAll<HTMLElement>('a, button')].at(-1)!;
    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    fireEvent.keyDown(last, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
  });

  it('«Назад» закрывает список и оставляет на карте; закрыли крестиком — своей записи в истории не остаётся', async () => {
    const s = await openSheet();
    await waitFor(() => expect(window.history.state?.mapPlacesSheet).toBe(true));
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByTestId('mobile-places-sheet')).toBeNull());
    expect(s).toBeTruthy();
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    await waitFor(() => expect(window.history.state?.mapPlacesSheet).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть список мест' }));
    await waitFor(() => expect(window.history.state?.mapPlacesSheet).toBeUndefined());
  });

  it('в строке — уменьшенный снимок; нет его, не загрузился или пропала сеть — значок вида', async () => {
    const s = await openSheet();
    const thumb = (title: RegExp) => s.getByRole('button', { name: title }).querySelector('img')!;
    const photo = thumb(/^Авачинский/);
    expect(photo.getAttribute('src')).toBe('/api/images/route/5428e795-f9d3-44cd-9b12-b7787386d0ba?w=320');
    expect(thumb(/^Мутновский/).dataset.thumb).toBe('kind');
    expect(thumb(/^Мутновский/).getAttribute('src')).toMatch(/^data:image\/svg/);
    // Вулкан и озеро — разные значки.
    expect(thumb(/^Мутновский/).getAttribute('src')).not.toBe(thumb(/^Курильское/).getAttribute('src'));
    fireEvent.error(photo);
    expect(thumb(/^Авачинский/).dataset.thumb).toBe('kind');
  });

  it('пропала сеть — вместо снимка значок вида', async () => {
    await openSheet();
    act(() => { window.dispatchEvent(new Event('offline')); });
    const row = within(screen.getByTestId('mobile-places-sheet')).getByRole('button', { name: /^Авачинский/ });
    expect(row.querySelector('img')!.dataset.thumb).toBe('kind');
  });

  it('обрыв сети при открытом списке: список остаётся, запись «Назад» одна и та же', async () => {
    await openSheet();
    await waitFor(() => expect(window.history.state?.mapPlacesSheet).toBe(true));
    const push = vi.spyOn(window.history, 'pushState');
    const back = vi.spyOn(window.history, 'back');
    act(() => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(screen.getByTestId('mobile-places-sheet')).toBeTruthy();
    expect([push.mock.calls.length, back.mock.calls.length]).toEqual([0, 0]);
    expect(window.history.state?.mapPlacesSheet).toBe(true);
  });

  it('нажали точку на живой карте — вместо списка её карточка; открыли список — карточки нет', async () => {
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'точка на карте' }));
    expect(screen.getByTestId('place-card').textContent).toBe('Курильское озеро');
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
    await waitFor(() => expect(window.history.state?.mapPlacesSheet).toBeUndefined());
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    expect(screen.getByTestId('mobile-places-sheet')).toBeTruthy();
    expect(screen.queryByTestId('place-card')).toBeNull();
  });

  it('спрятанная сводка МЧС Escape не перехватывает: закрывается список', async () => {
    const s = await openSheet();
    fireEvent.click(screen.getByTestId('mchs-summary-toggle'));
    expect(screen.getByTestId('mchs-summary-dropdown')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Развернуть список' }));
    expect(screen.queryByTestId('mchs-summary-dropdown')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
  });

  it('порядок: сначала с маршрутом или турами, и это сказано; ссылки «Все N мест списком» нет', async () => {
    PLACES.unshift(place('asacha', 'Асача', 'volcano', 52.3));
    try {
      render(<MapPageClient mapPackBaseUrl={null} />);
      await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 4'));
      fireEvent.click(screen.getByTestId('mobile-list-pill'));
      const sheet = screen.getByTestId('mobile-places-sheet');
      const at = ['Авачинский вулкан', 'Курильское озеро', 'Асача', 'Мутновский вулкан'].map((t) => sheet.textContent!.indexOf(t));
      expect(at.every((i) => i >= 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(within(sheet).getByText('Сначала с маршрутом или турами, внутри — по алфавиту')).toBeTruthy();
      expect(sheet.textContent).not.toMatch(/мест списком/);
      // У Топ-16 — порядок отчёта МЧС, а не наш.
      fireEvent.click(within(sheet).getByRole('button', { name: /^Топ-16 МЧС · популярные маршруты/ }));
      expect(within(sheet).getByRole('heading').textContent).toContain('популярные маршруты Камчатки по данным МЧС за 2026 год');
    } finally { PLACES.shift(); }
  });

  it('виды мест — кнопками, выпадающего списка нет; второе нажатие снимает вид', async () => {
    const s = await openSheet();
    expect(s.queryByRole('combobox')).toBeNull();
    const volcano = s.getByRole('button', { name: 'Вулканы · 2' });
    fireEvent.click(volcano);
    expect(volcano.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(volcano);
    expect(titles(s)).toHaveLength(3);
  });

  it('сводка МЧС и «Я вернулся» — плашками над картой, на почти полном экране их нет; закрыли — полоса прежняя', async () => {
    const s = await openSheet();
    const strip = screen.getByTestId('map-safety-strip');
    expect(strip.dataset.overMap).toBe('float');
    fireEvent.click(s.getByRole('button', { name: 'Развернуть список' }));
    expect(strip.dataset.overMap).toBe('hidden');
    fireEvent.click(s.getByRole('button', { name: 'Закрыть список мест' }));
    expect(strip.dataset.overMap).toBeUndefined();
  });
});
