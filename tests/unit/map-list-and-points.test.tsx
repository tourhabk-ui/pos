// @vitest-environment jsdom
/**
 * Список и точки карты говорят одно (#4941). До 01.01 «С турами» и «Топ-16
 * МЧС» сужали только список: в шторке 54 места, а на карте над ней — все 364.
 * Судит рендер настоящей страницы: что получили своя карта и запасная, — и
 * вычисление выражения слоя самой MapLibre.
 *
 * Номер места в слое (`places.id`) и в выдаче (`places.ark_id`) — разные:
 * отбор по номеру из выдачи оставил бы карту пустой.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { featureFilter } from '@maplibre/maplibre-gl-style-spec';

interface VedarProps {
  placesFilter: string | null; placesOnly: string[] | null; highlightPlaceId: string | null;
  onPlaceClick: (h: { id: string; name: string; kind: string; lat: number; lng: number }) => void;
  onPlaceHover: (id: string | null) => void;
}
const seen = vi.hoisted(() => ({ vedar: null as unknown, leaflet: null as unknown, sheet: null as unknown }));
vi.mock('next/dynamic', () => ({
  default: () => function Stub(p: Record<string, unknown>) {
    if ('placesFilter' in p) seen.vedar = p;
    if ('markers' in p) seen.leaflet = p;
    if ('initialData' in p) seen.sheet = p.initialData;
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
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => [] }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));
vi.mock('@/components/safety/GeofenceAlert', () => ({ GeofenceAlert: () => null }));
vi.mock('@/components/safety/SafetyReportPrompt', () => ({ SafetyReportPrompt: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';
import { placeLayerFilterExpr } from '@/lib/map/place-filter';
import { filterPlaceCollection, type PlaceCollection } from '@/lib/map/place-clusters';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';
import { MCHS_TOP16_PLACES } from '@/lib/mchs-top16';

const place = (id: string, title: string, locationType: string, extra: Record<string, unknown> = {}) => ({
  id: `ark-${id}`, placeId: `pl-${id}`, title, locationType, activityType: null, lat: 53.1, lng: 158.6, description: `О месте ${title}`,
  onRoute: false, urlSlug: id, placeTours: 0, ...extra,
});
const PLACES = [
  place('avacha', 'Авачинский вулкан', 'volcano', { placeTours: 3, onRoute: true }),
  place('kurilskoe', 'Курильское озеро', 'lake', { placeTours: 1, parkClosure: 'Маршруты парка закрыты' }),
  place(MCHS_TOP16_PLACES[0].slug, 'Мутновский вулкан', 'volcano'),
];
let answer: unknown[] = PLACES;

beforeEach(() => {
  localStorage.clear();
  seen.vedar = seen.leaflet = seen.sheet = null;
  answer = PLACES;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).startsWith('/api/routes') ? { success: true, data: answer } : { success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] },
  ))));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const vedar = () => seen.vedar as VedarProps;
const points = () => (seen.leaflet as { markers: { title: string }[] }).markers.map((m) => m.title);
async function open(base: string | null) {
  render(<MapPageClient mapPackBaseUrl={base} />);
  await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 3'));
}
const panel = () => within(screen.getByTestId('map-desktop-panel'));
const openSheet = () => { fireEvent.click(screen.getByTestId('mobile-list-pill')); return within(screen.getByTestId('mobile-places-sheet')); };

describe('«С турами» — и список, и точки', () => {
  it('своя карта получает места с турами по номерам слоя; выключено — все', async () => {
    await open('https://packs.test');
    expect(vedar().placesOnly).toBeNull();
    const s = openSheet();
    fireEvent.click(s.getByRole('button', { name: 'С турами · 2' }));
    expect(s.getByRole('heading').textContent).toBe('Только места с турами · 2 места');
    expect(vedar().placesOnly).toEqual(['pl-avacha', 'pl-kurilskoe']);
    fireEvent.click(s.getByRole('button', { name: 'С турами · 2' }));
    expect(vedar().placesOnly).toBeNull();
  });

  it('складывается с видом места; «Все» снимает оба', async () => {
    await open('https://packs.test');
    const s = openSheet();
    fireEvent.click(s.getByRole('button', { name: 'С турами · 2' }));
    fireEvent.click(s.getByRole('button', { name: 'Вулканы · 2' }));
    expect([vedar().placesFilter, vedar().placesOnly]).toEqual(['volcano', ['pl-avacha']]);
    fireEvent.click(s.getByRole('button', { name: 'Все · 3' }));
    expect([vedar().placesFilter, vedar().placesOnly]).toEqual([null, null]);
  });

  it('запасная карта рисует столько же точек, сколько строк; шторка закрыта — отбор и счётчик остаются', async () => {
    await open(null);
    const s = openSheet();
    fireEvent.click(s.getByRole('button', { name: 'С турами · 2' }));
    expect(points()).toEqual(['Авачинский вулкан', 'Курильское озеро']);
    fireEvent.click(s.getByRole('button', { name: 'Закрыть список мест' }));
    expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 2');
    expect(screen.getByTestId('mobile-filters-toggle').textContent).toBe('Фильтры (1)');
    fireEvent.click(screen.getByTestId('mobile-filters-toggle'));
    fireEvent.click(within(screen.getByTestId('mobile-filters-panel')).getByRole('button', { name: 'С турами · 2' }));
    expect(points()).toHaveLength(3);
  });

  it('левая панель: кнопка сужает и список, и точки; поиск находит и место без туров', async () => {
    await open(null);
    const rows = () => within(screen.getByTestId('map-desktop-places-list')).getAllByRole('link').map((l) => l.getAttribute('href'));
    fireEvent.click(panel().getByRole('button', { name: 'С турами · 2' }));
    expect(panel().getByRole('button', { name: 'С турами · 2' }).getAttribute('aria-pressed')).toBe('true');
    expect(rows()).toEqual(['/places/avacha', '/places/kurilskoe']);
    expect(points()).toHaveLength(2);
    fireEvent.change(panel().getByRole('searchbox'), { target: { value: 'мутнов' } });
    expect(rows()).toEqual([`/places/${MCHS_TOP16_PLACES[0].slug}`]);
    // Выбрали его — отбор снят, иначе на карте его точки нет.
    fireEvent.click(panel().getByRole('button', { name: 'Показать на карте: Мутновский вулкан' }));
    expect(points()).toHaveLength(3);
  });

  it('числа туров не прочитались — кнопки нет, на карте все места', async () => {
    answer = PLACES.map((p) => ({ ...p, placeTours: null }));
    await open(null);
    expect(screen.queryByRole('button', { name: /^С турами/ })).toBeNull();
    expect(points()).toHaveLength(3);
  });

  it('отбор включён, а список перечитался без чисел — на карте снова все места, а не пусто', async () => {
    await open(null);
    fireEvent.click(panel().getByRole('button', { name: 'С турами · 2' }));
    expect(points()).toHaveLength(2);
    answer = PLACES.map((p) => ({ ...p, placeTours: null }));
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(points()).toHaveLength(3));
  });
});

it('«Топ-16 МЧС»: на карте — те же места, что в списке', async () => {
  await open('https://packs.test');
  fireEvent.click(panel().getByTestId('map-mchs-top16-toggle'));
  expect([vedar().placesFilter, vedar().placesOnly]).toEqual([null, [`pl-${MCHS_TOP16_PLACES[0].slug}`]]);
});

it('«Топ-16 МЧС» нажат, а список не пришёл — карта показывает всё, а не пусто', async () => {
  answer = [];
  render(<MapPageClient mapPackBaseUrl="https://packs.test" />);
  await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 0'));
  fireEvent.click(panel().getByTestId('map-mchs-top16-toggle'));
  expect(vedar().placesOnly).toBeNull();
});

it('вид места уходит карте, «все» — без отбора', async () => {
  await open('https://packs.test');
  fireEvent.change(panel().getByLabelText('Категория мест'), { target: { value: 'lake' } });
  expect([vedar().placesFilter, vedar().placesOnly]).toEqual(['lake', null]);
});

it('«С маршрутом» уходит карте, пока о маршрутах что-то известно; не известно — все места, а не пустая карта', async () => {
  await open('https://packs.test');
  fireEvent.click(panel().getByRole('button', { name: /^С маршрутом/ }));
  expect(vedar().placesFilter).toBe(ON_ROUTE_FILTER);
  cleanup();
  answer = PLACES.map((p) => ({ ...p, onRoute: null }));
  await open('https://packs.test');
  fireEvent.click(panel().getByRole('button', { name: /^С маршрутом/ }));
  expect([vedar().placesFilter, vedar().placesOnly]).toEqual([null, null]);
});

describe('номер места: слой и список', () => {
  it('точки нет в списке — карточка открывается из самого нажатия', async () => {
    await open('https://packs.test');
    act(() => vedar().onPlaceClick({ id: 'pl-new', name: 'Новое место', kind: 'lake', lat: 51.4, lng: 157.1 }));
    expect(seen.sheet).toMatchObject({ id: 'pl-new', title: 'Новое место', lat: 51.4 });
  });

  it('нажали точку — карточка знает описание и закрытие из списка', async () => {
    await open('https://packs.test');
    act(() => vedar().onPlaceClick({ id: 'pl-kurilskoe', name: 'Курильское озеро', kind: 'lake', lat: 51.4, lng: 157.1 }));
    expect(seen.sheet).toMatchObject({ id: 'ark-kurilskoe', urlSlug: 'kurilskoe', parkClosure: 'Маршруты парка закрыты' });
  });

  it('навели на строку — подсвечена точка; навели на точку — подсвечена строка', async () => {
    await open('https://packs.test');
    const row = panel().getByText('Курильское озеро').closest('div.flex.items-stretch') as HTMLElement;
    fireEvent.mouseEnter(row);
    expect(vedar().highlightPlaceId).toBe('pl-kurilskoe');
    fireEvent.mouseLeave(row);
    expect(row.getAttribute('data-hovered')).toBeNull();
    act(() => vedar().onPlaceHover('pl-kurilskoe'));
    expect(row.getAttribute('data-hovered')).toBe('true');
  });
});

describe('выражение слоя', () => {
  const FEATURES = [
    { id: 'a', kind: 'volcano', on_route: true }, { id: 'b', kind: 'volcano', on_route: false }, { id: 'c', kind: 'lake', on_route: true },
  ];
  const data = { type: 'FeatureCollection', features: FEATURES.map((properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [158, 53] }, properties })) } as PlaceCollection;
  const byLayer = (kind: string | null, only: string[] | null) => {
    const expr = placeLayerFilterExpr(kind, only);
    if (!expr) return FEATURES.map((f) => f.id);
    const f = featureFilter(expr as never, 'layers[0].filter');
    return FEATURES.filter((p) => f.filter({ zoom: 10 } as never, { type: 1, properties: p } as never)).map((p) => p.id);
  };
  it.each<[string | null, string[] | null, string[]]>([
    [null, null, ['a', 'b', 'c']], ['volcano', null, ['a', 'b']], [null, ['b', 'c'], ['b', 'c']],
    ['volcano', ['b', 'c'], ['b']], [ON_ROUTE_FILTER, ['b', 'c'], ['c']], [null, [], []],
  ])('вид %s, список %j → %j: слой и группы точек отбирают одно и то же', (kind, only, want) => {
    expect(byLayer(kind, only)).toEqual(want);
    expect(filterPlaceCollection(data, kind, only).features.map((f) => f.properties?.id)).toEqual(want);
  });
});
