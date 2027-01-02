// @vitest-environment jsdom
/**
 * «Показать места здесь» (#5020): список следует за картой по кнопке, а не сам.
 * Судит рендер настоящей страницы; карта подменена ручкой, которая отвечает,
 * какие места на экране, — правило экрана проверено отдельно, на числах.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { handMark, onHandGesture, placesInPart, placesOnScreen, visiblePart, type MapAreaSource } from '@/lib/map/places-in-view';

const seen = vi.hoisted(() => ({ report: null as ((h: unknown) => void) | null, markers: 0, builtInZoom: false }));
vi.mock('next/dynamic', () => ({
  default: () => function Stub(p: Record<string, unknown>) {
    const report = (p.onControls ?? p.onZoomHandle) as ((h: unknown) => void) | undefined;
    if (report) seen.report = report;
    if ('markers' in p) { seen.markers = (p.markers as unknown[]).length; seen.builtInZoom = p.builtInZoom === true; }
    return null;
  },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: (p: { children: React.ReactNode }) => <>{p.children}</>, default: (p: { children: React.ReactNode }) => <>{p.children}</> }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ MAP_QUAKE_HOURS: 24, useMapQuakes: () => ({ quakes: [], state: 'ok' }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => OFFLINE }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';

const place = (id: string, title: string, locationType: string, extra: Record<string, unknown> = {}) => ({
  id, placeId: `pl-${id}`, title, locationType, activityType: null, lat: 53.1, lng: 158.6, description: '', onRoute: false, urlSlug: id, placeTours: 0, ...extra,
});
const PLACES = [
  place('avacha', 'Авачинский вулкан', 'volcano', { placeTours: 3 }),
  place('klyuchi', 'Ключевской вулкан', 'volcano'),
  place('kurilskoe', 'Курильское озеро', 'lake', { placeTours: 1 }),
];
const OFFLINE = PLACES.map((p) => ({ ...p, activeAlerts: [] }));
let online = true;
beforeEach(() => {
  localStorage.clear();
  seen.report = null;
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).startsWith('/api/routes') ? { success: true, data: PLACES } : { success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] },
  ))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Карта отдала ручку; `drag` — человек сдвинул её, и на экране остались эти места. */
function giveMap() {
  let moved: () => void = () => {};
  let ids: string[] = [];
  const handle: MapAreaSource & { centerOn: () => void } = {
    onHandMove: (cb) => { moved = cb; return () => { moved = () => {}; }; },
    placesInView: () => new Set(ids),
    centerOn: () => {},
  };
  act(() => seen.report!(handle));
  return (...on: string[]) => act(() => { ids = on; moved(); });
}
async function open(base: string | null = 'https://packs.test') {
  render(<MapPageClient mapPackBaseUrl={base} />);
  await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
  return giveMap();
}
const openSheet = () => { fireEvent.click(screen.getByTestId('mobile-list-pill')); return within(screen.getByTestId('mobile-places-sheet')); };
const click = (w: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(w.getByRole('button', { name }));
const title = (w: ReturnType<typeof within>) => w.getByRole('heading').textContent;

describe('список по видимой части карты', () => {
  for (const [name, base] of [['своя карта', 'https://packs.test'], ['запасная', null]] as const) {
    it(`${name}: сдвиг сам список не меняет; кнопка сужает, «Все» возвращает край; точки на карте все`, async () => {
      const drag = await open(base);
      const s = openSheet();
      expect(s.queryByRole('button', { name: /Показать места здесь/ })).toBeNull();
      drag('klyuchi', 'kurilskoe');
      expect(title(s)).toBe('3 места');
      click(s, 'Показать места здесь · 2');
      expect(title(s)).toBe('В выбранной части карты · 2 места');
      expect(s.queryByRole('button', { name: /Показать места здесь/ })).toBeNull();
      if (base === null) expect(seen.markers).toBe(3);
      click(s, 'Все · 3');
      expect(title(s)).toBe('3 места');
    });
  }

  it('складывается с видом места; поиск идёт по всему краю, а не по части карты', async () => {
    const drag = await open();
    const s = openSheet();
    drag('klyuchi', 'kurilskoe');
    click(s, /Показать места здесь/);
    click(s, 'Вулканы · 2');
    expect(title(s)).toBe('Вулканы · в выбранной части карты · 1 место');
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'авачинский' } });
    expect(s.getAllByRole('button', { name: (n) => /Авачинский/.test(n) && !n.startsWith('Хочу сюда') })).toHaveLength(1);
    fireEvent.change(s.getByRole('searchbox'), { target: { value: '' } });
    click(s, 'Часть карты');
    expect(title(s)).toBe('Вулканы · 2 места');
  });

  it('карту сдвинули раньше, чем пришли места, — «Здесь таких мест нет» не остаётся', async () => {
    let answer: () => void = () => {};
    const wait = new Promise<void>((r) => { answer = r; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/routes')) await wait;
      return new Response(JSON.stringify(String(url).startsWith('/api/routes') ? { success: true, data: PLACES } : { success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }));
    }));
    render(<MapPageClient mapPackBaseUrl="https://packs.test" />);
    await waitFor(() => expect(seen.report).not.toBeNull());
    let moved: () => void = () => {};
    act(() => seen.report!({
      onHandMove: (cb: () => void) => { moved = cb; return () => {}; },
      placesInView: (all: readonly { id: string }[]) => new Set(all.map((p) => p.id)),
      centerOn: () => {},
    }));
    act(() => moved());
    answer();
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('3'));
    expect(openSheet().getByRole('button', { name: 'Показать места здесь · 3' })).toBeTruthy();
  });

  it('там, куда сдвинули, таких мест нет — сказано, а кнопки нет; в выбранной части пусто — с выходом', async () => {
    const drag = await open();
    const s = openSheet();
    drag();
    expect(s.getByText('Здесь таких мест нет')).toBeTruthy();
    drag('avacha');
    click(s, 'Показать места здесь · 1');
    click(s, 'Озёра · 1');
    expect(s.getByText(/В выбранной части карты таких мест нет\. Отдалите карту или нажмите «Все»/)).toBeTruthy();
  });

  it('левая панель — то же самое', async () => {
    const drag = await open(null);
    const p = within(screen.getByTestId('map-desktop-panel'));
    const rows = () => within(screen.getByTestId('map-desktop-places-list')).queryAllByRole('link').map((l) => l.getAttribute('href'));
    drag('kurilskoe');
    expect(rows()).toHaveLength(3);
    click(p, 'Показать места здесь · 1');
    expect(rows()).toEqual(['/places/kurilskoe']);
    expect(p.getByText('В выбранной части карты: 1')).toBeTruthy();
    click(p, 'Часть карты');
    expect(rows()).toHaveLength(3);
  });

  it('без связи работает так же, встроенные кнопки масштаба остаются', async () => {
    online = false;
    render(<MapPageClient mapPackBaseUrl={null} />);
    const find = await screen.findByRole('button', { name: 'Найти место' });
    // Ручку просит именно карта без связи, а не та, что стояла до неё.
    seen.report = null;
    fireEvent.click(find);
    expect(seen.builtInZoom).toBe(true);
    const drag = giveMap();
    const s = within(screen.getByTestId('mobile-places-sheet'));
    drag('avacha');
    click(s, 'Показать места здесь · 1');
    expect(title(s)).toBe('В выбранной части карты · 1 место');
  });
});

describe('карту двинул человек', () => {
  it('колесо, двойное нажатие, два пальца и кнопка масштаба — да; один палец и нажатие на карту — нет', () => {
    const box = document.createElement('div');
    box.innerHTML = '<div class="leaflet-control-zoom"><a></a></div><i></i>';
    const mark = vi.fn();
    const stop = onHandGesture(box, mark);
    const count = (fire: () => void) => { mark.mockClear(); fire(); return mark.mock.calls.length; };
    const finger = { clientX: 1, clientY: 1 };
    expect(count(() => fireEvent.wheel(box))).toBe(1);
    expect(count(() => fireEvent.doubleClick(box))).toBe(1);
    expect(count(() => fireEvent.touchMove(box, { touches: [finger, finger] }))).toBe(1);
    expect(count(() => fireEvent.click(box.querySelector('a')!))).toBe(1);
    expect(count(() => fireEvent.touchMove(box, { touches: [finger] }))).toBe(0);
    expect(count(() => fireEvent.click(box.querySelector('i')!))).toBe(0);
    stop();
    expect(count(() => fireEvent.wheel(box))).toBe(0);
  });

  it('жест, не сдвинувший карту, не отмечает следующий сдвиг; жест перед началом или по ходу — отмечает', () => {
    let t = 0;
    const h = handMark(() => t);
    const move = (from: number, to: number) => { t = from; h.started(); t = to; return h.ended(); };
    h.mark();
    expect(move(40, 300)).toBe(true);
    expect(move(1000, 1300)).toBe(false);
    expect(handMark(() => 0).ended(), 'руки не было вовсе').toBe(false);
    t = 1900; h.mark();
    expect(move(1950, 1960), 'первая остановка колеса').toBe(true);
    expect(move(1990, 2200), 'и его продолжение').toBe(true);
    t = 2300; h.mark();
    expect(move(3000, 3300)).toBe(false);
    t = 4000; h.started(); t = 4100; h.mark(); t = 5000;
    expect(h.ended()).toBe(true);
    t = 6000; h.mark(); h.drop();
    expect(move(6010, 6300)).toBe(false);
  });
});

describe('что на экране', () => {
  const screenBox = { width: 390, height: 844 };
  const map = { left: 0, top: 100, right: 390, bottom: 900 };
  it('на широком экране закрыто только то, что под колонкой: над ней и справа видно', () => {
    const box = document.createElement('div');
    box.getBoundingClientRect = () => ({ left: 0, top: 50, right: 1000, bottom: 700 }) as DOMRect;
    const spots = { над: [100, 100], под: [100, 400], справа: [600, 400], 'за экраном': [100, 5000] } as const;
    const places = Object.entries(spots).map(([id, [x, y]]) => ({ id, lng: x, lat: y }));
    const on = placesOnScreen(places, (lat, lng) => ({ x: lng, y: lat }), box, { left: 16, top: 350, right: 436, bottom: 700 });
    expect([...on]).toEqual(['над', 'справа']);
  });
  it('то, что ниже экрана, — не видно', () => {
    expect(visiblePart(map, screenBox)).toEqual({ left: 0, top: 0, right: 390, bottom: 744 });
    expect(visiblePart({ ...map, top: 900, bottom: 1700 }, screenBox)).toBeNull();
  });
  it('место под списком и за краем в список не входит', () => {
    const at = (id: string, x: number, y: number) => ({ id, lng: x, lat: y });
    const project = (lat: number, lng: number) => ({ x: lng, y: lat });
    const places = [at('виден', 100, 100), at('под списком', 100, 350), at('за краем', -5, 100)];
    expect([...placesInPart(places, project, visiblePart(map, screenBox), { left: 0, top: 300, right: 390, bottom: 744 })]).toEqual(['виден']);
    expect(placesInPart(places, project, null).size).toBe(0);
  });
});
