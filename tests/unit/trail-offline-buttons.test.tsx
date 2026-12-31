// @vitest-environment jsdom
/**
 * Экран «На маршруте» без связи и выход из режима «Карта» (владелец 24.12:
 * «кнопки карта, условия и остальные не работают… это одна из функций PWA
 * без связи»; маршрут «Скалы Три Брата»).
 *
 * Замер на живом сайте: крестик режима «Карта» лежал под полосой вкладок, и
 * нажатие в него попадало в логотип — человека уносило на главную. А без связи
 * экран писал «Карта не сохранена — офлайн не откроется» при целой карте:
 * запись о ней читалась только после ответа сервера.
 *
 * Держит рендером: запись о карте видна без сети; кнопки действий открывают
 * своё; кнопки режима «Карта» стоят ниже полосы вкладок, выход из него
 * возвращает к приборам.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { savedMapKey } from '@/lib/offline/saved-map';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
// Карта не рисуется, но нажатие в неё нужно: заглушка держит последний обработчик.
const map = vi.hoisted(() => ({ click: null as null | ((p: { lat: number; lng: number }) => void) }));
vi.mock('next/dynamic', () => ({
  default: () => (p: { onMapClick?: typeof map.click }) => { if (p.onMapClick) map.click = p.onMapClick; return null; },
}));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const ROUTE = 'e265d0f0-8187-4d7a-b0e4-fe9be5a2d9e0';
const TAB_BAR_BOTTOM = 71;
const realRect = Element.prototype.getBoundingClientRect;

beforeEach(() => {
  localStorage.setItem('active_trail_route_id', ROUTE);
  localStorage.setItem('field_sheet_open_v1', '1');
  localStorage.setItem(`trail_route_wps_v2_${ROUTE}`, JSON.stringify({
    title: 'Скалы Три Брата', waypoints: [{ lat: 52.89, lng: 158.69, name: 'Скалы Три Брата' }],
  }));
  // Связи нет: любой запрос падает так, как падает в поле.
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  // Полоса вкладок сдвинута вниз строкой «Офлайн»: высота 47, низ 71.
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.classList.contains('sticky') && this.classList.contains('z-40')) return new DOMRect(0, 24, 412, 47);
    return realRect.call(this);
  };
  window.history.replaceState(null, '', '/planning?mode=trail');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  Element.prototype.getBoundingClientRect = realRect;
  Reflect.deleteProperty(navigator, 'geolocation');
  window.history.replaceState(null, '', '/');
});

const saveRecord = () => localStorage.setItem(savedMapKey(ROUTE), JSON.stringify({
  at: Date.now(), tiles: 13, mb: 62, zooms: [4, 13], droppedZooms: [], coverage: 'packs',
  bufferKm: null, persisted: true, sampleUrls: [],
}));
async function open(mapPackBaseUrl: string | null = null) {
  const { PlanningClient } = await import('@/app/planning/_PlanningClient');
  render(<PlanningClient mapPackBaseUrl={mapPackBaseUrl} />);
  await waitFor(() => expect(screen.getAllByText('Скалы Три Брата').length).toBeGreaterThan(0), { timeout: 10_000 });
}

describe('сохранённая карта без связи', () => {
  it('запись есть — экран не говорит «не сохранена»', { timeout: 30_000 }, async () => {
    saveRecord();
    await open();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/Карта не сохранена/)).toBeNull());
  });

  it('записи нет — сказано, что карта не сохранена', { timeout: 30_000 }, async () => {
    await open();
    await waitFor(() => expect(screen.getAllByText(/Карта не сохранена/).length).toBeGreaterThan(0));
  });
});

describe('кнопки действий', () => {
  it('«Карта»: выход стоит ниже полосы вкладок и возвращает к приборам', { timeout: 30_000 }, async () => {
    saveRecord();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'КАРТА' }));
    const exit = await screen.findByRole('button', { name: /К приборам/ });
    const layer = exit.closest<HTMLElement>('[data-field-map-mode]');
    expect(layer).not.toBeNull();
    expect(layer!.style.top).toBe(`${TAB_BAR_BOTTOM}px`);
    fireEvent.click(exit);
    await waitFor(() => expect(screen.queryByRole('button', { name: /К приборам/ })).toBeNull());
    expect(window.location.pathname).toBe('/planning');
  });

  it('своя карта: масштаб в режиме «Карта» — в том же слое под полосой вкладок', { timeout: 30_000 }, async () => {
    await open('/map-packs');
    fireEvent.click(screen.getByRole('button', { name: 'КАРТА' }));
    const layer = (await screen.findByRole('button', { name: /К приборам/ })).closest<HTMLElement>('[data-field-map-mode]')!;
    expect(within(layer).getByRole('button', { name: 'Приблизить' })).toBeTruthy();
    expect(within(layer).getByRole('button', { name: 'Отдалить' })).toBeTruthy();
  });

  it('«Карта», «Условия» и «Группа» стоят в листе раньше главной цифры', { timeout: 30_000 }, async () => {
    await open();
    const change = screen.getByRole('button', { name: 'Сменить цель' });
    for (const name of ['КАРТА', 'УСЛОВИЯ', 'ГРУППА']) {
      const b = screen.getByRole('button', { name });
      expect(b.compareDocumentPosition(change) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

const point = { lat: 53.2, lon: 158.7, distanceM: 10 };
const CAR_FOUND = { status: 'found', options: [{
  id: 'car', title: 'На машине: Козельский', distanceKm: 30, lineGrade: null, difficulty: null, elevationGainM: null, waypointNames: [],
  calculated: {
    kind: 'calculated_car', geometry: { type: 'LineString', coordinates: [[158.65, 53.02], [158.7, 53.2]] }, distanceM: 30_000, durationS: 3_000,
    originSnapped: point, destinationSnapped: point, provider: 'тест', builtAt: '2026-12-31T00:00:00.000Z', traffic: false,
    mayDisplay: true, mayNavigate: false, mayPersist: false, travelMode: 'car',
  },
}] };
function allowGeo() {
  const position = {
    coords: { latitude: 53.02, longitude: 158.65, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp: Date.now(),
  };
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true, value: {
      getCurrentPosition: (ok: (p: unknown) => void) => { setTimeout(() => ok(position), 0); },
      watchPosition: (ok: (p: unknown) => void) => { setTimeout(() => ok(position), 0); return 1; },
      clearWatch: () => undefined,
    },
  });
}

/** Слово владельца 31.12 (#4927): «а как выбрать другое место из навигатора?» */
describe('сменить цель можно с первого взгляда', () => {
  it('свёрнутый лист: кнопка «Сменить цель» и название цели наверху открывают один выбор', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '0');
    await open();
    const button = screen.getByRole('button', { name: 'Сменить цель' });
    for (const opener of [button, screen.getByRole('button', { name: 'Цель: Скалы Три Брата. Сменить цель' })]) {
      expect(screen.queryByRole('heading', { name: 'Куда хотите пойти?' })).toBeNull();
      fireEvent.click(opener);
      const title = screen.getByRole('heading', { name: 'Куда хотите пойти?' });
      fireEvent.click(within(title.parentElement!).getByRole('button'));
    }
  });

  it('путь на машине уже построен — «Сменить цель» открывает поиск, а не сводку прежней цели', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '0');
    allowGeo();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.startsWith('/api/routes/search')) return new Response(JSON.stringify({ routes: [{
        id: 'r1', title: 'Подход к вулкану', waypoint_names: ['Вулкан Козельский'], waypoint_ids: ['901'], waypoint_lats: ['53.2'], waypoint_lngs: ['158.7'],
      }] }));
      if (u === '/api/routes/build') return new Response(JSON.stringify({ success: true, result: CAR_FOUND }));
      throw new TypeError('Failed to fetch');
    }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    fireEvent.change(screen.getByPlaceholderText(/^Название места/), { target: { value: 'Козельский' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Вулкан Козельский/ }, { timeout: 10_000 }));
    if (screen.queryByText('Откуда начинаем?')) fireEvent.click(await screen.findByRole('button', { name: /Текущая позиция/ }, { timeout: 10_000 }));
    fireEvent.click(await screen.findByRole('button', { name: /На машине: Козельский/ }, { timeout: 10_000 }));
    expect(await screen.findByText(/^Построил тест/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('heading', { name: 'Куда хотите пойти?' }).parentElement!).getByRole('button'));

    fireEvent.click(screen.getByRole('button', { name: 'Цель: На машине: Козельский. Сменить цель' }));
    expect(screen.getByPlaceholderText(/^Название места/)).toBeTruthy();
    expect(screen.queryByText(/^Построил тест/)).toBeNull();
  });

  it('превью из списка, пришедшее после «Сменить цель», не встаёт поверх поиска', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '0');
    let answer: (r: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const u = String(url);
      if (u.startsWith('/api/routes?')) return Promise.resolve(new Response(JSON.stringify({ success: true, data: [{ id: 'r1', title: 'Подход к вулкану' }] })));
      if (u === '/api/routes/r1') return new Promise<Response>((ok) => { answer = ok; });
      return Promise.reject(new TypeError('Failed to fetch'));
    }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Подход к вулкану/ }, { timeout: 10_000 }));
    fireEvent.click(within(screen.getByRole('heading', { name: 'Куда хотите пойти?' }).parentElement!).getByRole('button'));
    fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    await act(async () => {
      answer(new Response(JSON.stringify({ success: true, data: { waypoints: [{ lat: 53.2, lng: 158.7, position: 0, placeName: 'Вулкан' }] } })));
      await new Promise((ok) => { setTimeout(ok, 20); });
    });
    expect(screen.getByPlaceholderText(/^Название места/)).toBeTruthy();
  });

  it('пока один маршрут грузится, открыли другой, уже загруженный, — первый не остаётся «загружается»', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '0');
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const u = String(url);
      if (u.startsWith('/api/routes?')) return Promise.resolve(new Response(JSON.stringify({ success: true, data: [{ id: 'r1', title: 'Первый' }, { id: 'r2', title: 'Второй' }] })));
      if (u === '/api/routes/r2') return Promise.resolve(new Response(JSON.stringify({ success: true, data: { waypoints: [{ lat: 53.2, lng: 158.7, position: 0, placeName: 'Вулкан' }] } })));
      if (u === '/api/routes/r1') return new Promise<Response>(() => undefined);
      return Promise.reject(new TypeError('Failed to fetch'));
    }));
    await open();
    const row = (name: RegExp) => screen.findByRole('button', { name }, { timeout: 10_000 });
    const reopen = () => {
      fireEvent.click(within(screen.getByRole('heading', { name: 'Куда хотите пойти?' }).parentElement!).getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    };
    fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    fireEvent.click(await row(/^Второй/));
    await waitFor(() => expect(screen.queryByPlaceholderText(/^Название места/)).toBeNull());
    reopen();
    fireEvent.click(await row(/^Первый/));
    expect((await row(/^Первый/)).textContent).toContain('…');
    fireEvent.click(await row(/^Второй/));
    fireEvent.click(await screen.findByRole('button', { name: 'К вариантам' }));
    expect((await row(/^Первый/)).textContent).toContain('На карте');
  });

  it('расчёт с карточки точки, пришедший после «Сменить цель», не встаёт поверх поиска', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '0');
    allowGeo();
    let answer: ((r: Response) => void) | null = null;
    vi.stubGlobal('fetch', vi.fn((url: string) => (
      String(url) === '/api/routes/build' ? new Promise<Response>((ok) => { answer = ok; }) : Promise.reject(new TypeError('Failed to fetch'))
    )));
    await open('/map-packs');
    await waitFor(() => expect(map.click).not.toBeNull());
    act(() => map.click!({ lat: 53.2, lng: 158.7 }));
    const drive = await screen.findByRole<HTMLButtonElement>('button', { name: 'Проложить сюда на машине' });
    await waitFor(() => expect(drive.disabled).toBe(false));
    fireEvent.click(drive);
    await waitFor(() => expect(answer).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Сменить цель' }));
    await act(async () => {
      answer!(new Response(JSON.stringify({ success: true, result: CAR_FOUND })));
      await new Promise((ok) => { setTimeout(ok, 20); });
    });
    expect(screen.getByPlaceholderText(/^Название места/)).toBeTruthy();
    expect(screen.queryByText(/^Построил тест/)).toBeNull();
  });
});

/**
 * SOS в полосе вкладок (25.12): на узком телефоне вкладки не сжимались и
 * выталкивали кнопку за правый край. Ширину jsdom не считает, поэтому здесь
 * держится правило сжатия: место уступают вкладки, а SOS — никогда.
 */
describe('SOS в полосе вкладок не выталкивается за край', () => {
  it('вкладки сжимаются и обрезают подпись, SOS — нет', { timeout: 30_000 }, async () => {
    await open();
    const bar = screen.getByRole('tablist', { name: /Режимы/ });
    const sos = within(bar).getByRole('link', { name: /SOS/ });
    expect(sos.getAttribute('href')).toBe('/sos');
    expect(sos.style.flexShrink).toBe('0');
    expect(sos.parentElement?.className).toMatch(/\bshrink-0\b/);
    for (const t of within(bar).getAllByRole('tab')) {
      expect(t.className).toMatch(/\bmin-w-0\b/);
      expect(within(t).getByText(/Планирование|На маршруте/).className).toMatch(/\btruncate\b/);
    }
  });
});
