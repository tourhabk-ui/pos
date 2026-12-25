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
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { savedMapKey } from '@/lib/offline/saved-map';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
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
    const change = screen.getByRole('button', { name: /Сменить маршрут/ });
    for (const name of ['КАРТА', 'УСЛОВИЯ', 'ГРУППА']) {
      const b = screen.getByRole('button', { name });
      expect(b.compareDocumentPosition(change) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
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
