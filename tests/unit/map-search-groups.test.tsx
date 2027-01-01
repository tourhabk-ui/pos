// @vitest-environment jsdom
/**
 * Поиск на карте в телефоне (#4932): туры и маршруты рядом с местами, пустое
 * поле и микрофон. Рендер настоящей страницы карты, карта — заглушка.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor, within } from '@testing-library/react';

/** Строка места, не сердечко «Хочу сюда: …» в той же строке. */
function placeRow(root: { getByRole: (role: 'button', opts: { name: (n: string) => boolean }) => HTMLElement }, name: RegExp | string) {
  const match = typeof name === 'string'
    ? (n: string) => n === name
    : (n: string) => name.test(n) && !n.includes('Убрать из недавних');
  return root.getByRole('button', { name: (n) => match(n) && !n.startsWith('Хочу сюда') });
}

const { maps } = vi.hoisted(() => ({ maps: [] as Array<Record<string, unknown>> }));
vi.mock('next/dynamic', () => ({
  default: () => function MapStub(props: Record<string, unknown>) { if ('keepView' in props) maps.push(props); return null; },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: () => null }));
vi.mock('@/components/shared/VedarMap', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => React.createElement('a', { href, ...rest }, children),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: () => {} }) }));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: [] }) }));
vi.mock('@/hooks/useGeofence', () => ({ useGeofence: () => ({ breach: null, zonesAgeHours: null }) }));
vi.mock('@/hooks/usePlaceProximity', () => ({ usePlaceProximity: () => ({ nearbyPlace: null, dismiss: () => {} }) }));
vi.mock('@/lib/offline/db', () => ({
  getAllOfflineRoutes: async () => [{ id: 'avacha', title: 'Вулкан Авачинский', locationType: 'volcano', lat: 53.2, lng: 158.8, aliases: ['Авачинская сопка'] }],
}));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/EmergencyAction', () => ({ default: () => null }));
vi.mock('@/components/shared/AssistantButton', () => ({ AssistantButton: () => null }));
vi.mock('@/components/shared/Logo', () => ({ default: () => null }));

import MapPageClient from '@/app/map/_MapPageClient';
import { CATALOG_SEARCH_DELAY_MS } from '@/hooks/use-map-catalog-search';

const place = (id: string, title: string, locationType: string, extra = {}) =>
  ({ id, title, locationType, activityType: null, lat: 53.02, lng: 158.64, description: '', onRoute: null, urlSlug: id, ...extra });
const PLACES = [
  place('avacha', 'Вулкан Авачинский', 'volcano', { onRoute: true, placeTours: 5, parkClosure: 'Маршруты парка закрыты' }),
  place('mutn', 'Вулкан Мутновский', 'volcano'),
  place('ozero', 'Зелёное озеро', 'lake'),
];
const FOUND = [
  { id: 'tour-7', type: 'tour', title: 'Восхождение на Авачинский', subtitle: '13 000 ₽', href: '/catalog/tours/7' },
  { id: 'route-9', type: 'route', title: 'Тропа на Авачинский', subtitle: 'Маршрут', href: '/routes/9' },
  { id: 'place-avacha', type: 'place', title: 'Вулкан Авачинский', subtitle: 'Вулкан', href: '/places/avacha' },
];
let online: boolean;
let answer: () => { ok: boolean; body: unknown };
let asked: string[];

beforeEach(() => {
  localStorage.clear();
  online = true;
  asked = [];
  answer = () => ({ ok: true, body: { success: true, data: FOUND } });
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    if (url.startsWith('/api/search')) {
      asked.push(decodeURIComponent(url));
      const a = answer();
      return { ok: a.ok, status: a.ok ? 200 : 500, json: async () => a.body } as Response;
    }
    if (url.startsWith('/api/routes')) return new Response(JSON.stringify({ success: true, data: PLACES }));
    return new Response(JSON.stringify({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }));
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'SpeechRecognition');
});

async function showMap() {
  render(<MapPageClient mapPackBaseUrl={null} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const field = () => screen.getAllByLabelText('Поиск места на карте')
  .find((el) => el.getAttribute('placeholder') === 'Место или вулкан') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const list = () => within(screen.getByTestId('map-search-results'));

describe('туры и маршруты к запросу', () => {
  it('идут после мест своими группами, тур ведёт на страницу тура; у места — его факты', async () => {
    await showMap();
    type('авач');
    expect(list().getByText('Ищу туры и маршруты…')).toBeTruthy();
    const tours = within(await list().findByRole('region', { name: 'Туры' }));
    expect(tours.getByRole('link').getAttribute('href')).toBe('/catalog/tours/7');
    expect(within(list().getByRole('region', { name: 'Маршруты' })).getByRole('link').getAttribute('href')).toBe('/routes/9');
    const row = placeRow(list(), /Вулкан Авачинский/);
    expect(row.textContent).toContain('Вулкан · есть маршрут · 5 туров');
    expect(row.textContent).toContain('Маршруты парка закрыты');
    expect(row.compareDocumentPosition(tours.getByRole('link')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('спрашивает прочитанное слово, а «искать как набрано» — набранное', async () => {
    await showMap();
    type('fdfx');
    await waitFor(() => expect(asked).toEqual(['/api/search?q=авач&limit=10']));
    fireEvent.click(list().getByRole('button', { name: 'Искать «fdfx»' }));
    await waitFor(() => expect(asked[1]).toBe('/api/search?q=fdfx&limit=10&as_typed=1'));
  });

  it('сбой, частичный сбой, «нет» и «без интернета» — разные слова; места находятся во всех', async () => {
    answer = () => ({ ok: false, body: { success: false } });
    await showMap();
    type('авач');
    expect(await list().findByText('Туры и маршруты сейчас не искались: поиск сайта не ответил.')).toBeTruthy();
    expect(placeRow(list(), /Вулкан Авачинский/)).toBeTruthy();
    answer = () => ({ ok: true, body: { success: true, data: [FOUND[1]], unavailable: ['tours'] } });
    type('авачи');
    expect(await list().findByText('Туры сейчас не искались: это сбой, а не пустой ответ.')).toBeTruthy();
    answer = () => ({ ok: true, body: { success: true, data: [] } });
    type('авачин');
    expect(await list().findByText('Туров и маршрутов по этому запросу нет.')).toBeTruthy();
  });

  it('без интернета: место находится и по другому имени, сервер не спрашивают', async () => {
    online = false;
    await showMap();
    fireEvent.click(await screen.findByRole('button', { name: 'Найти место' }));
    const s = within(screen.getByTestId('mobile-places-sheet'));
    // Маршруты в скачанном пакете не записаны: «С маршрутом · 0» было бы неправдой.
    expect(s.queryByRole('button', { name: /С маршрутом|Топ-16/ })).toBeNull();
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'авачинская сопка' } });
    expect(placeRow(s, /также Авачинская сопка/)).toBeTruthy();
    expect(s.getByText(/^Без интернета ищу по сохранённым местам/)).toBeTruthy();
    // Дольше задержки набора: запрос, если бы он был, уже ушёл бы.
    await act(async () => { await new Promise((r) => setTimeout(r, CATALOG_SEARCH_DELAY_MS + 50)); });
    expect(asked).toEqual([]);
    fireEvent.click(placeRow(s, /также Авачинская сопка/));
    expect(screen.queryByTestId('mobile-places-sheet')).toBeNull();
    expect(maps.at(-1)).toMatchObject({ center: [53.2, 158.8], keepView: true });
  });

  it('без интернета список открыт и на широком экране, а «искали по другим именам» сказано, только если они есть', async () => {
    online = false;
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {} }));
    await showMap();
    const open = await screen.findByRole('button', { name: 'Найти место' });
    expect(open.className).not.toContain('lg:hidden');
    fireEvent.click(open);
    const sheet = screen.getByTestId('mobile-places-sheet');
    expect(sheet.className).not.toContain('lg:hidden');
    fireEvent.change(within(sheet).getByRole('searchbox'), { target: { value: 'щщщ' } });
    expect(sheet.textContent).toContain('Искали по названиям, другим именам и описаниям');
    cleanup();

    online = true;
    vi.stubGlobal('matchMedia', undefined);
    await showMap();
    type('щщщ');
    expect(list().getByText(/Искали по названиям и описаниям мест карты/)).toBeTruthy();
  });

  it('в шторке: туры не теряются под длинным списком и видны при нуле мест', async () => {
    await showMap();
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    const s = within(screen.getByTestId('mobile-places-sheet'));
    fireEvent.change(s.getByRole('searchbox'), { target: { value: 'вертолёт' } });
    expect(s.getByText(/мест не найдено/)).toBeTruthy();
    expect(await s.findByRole('region', { name: 'Туры' })).toBeTruthy();
  });
});

describe('пустое поле', () => {
  it('виды с числами; без своей точки «Рядом» нет; вид открывает список, место запоминается и убирается', async () => {
    await showMap();
    fireEvent.click(field());
    const start = () => within(screen.getByTestId('map-search-start'));
    expect(start().queryByRole('region', { name: 'Рядом с вами' })).toBeNull();
    expect(start().queryByRole('region', { name: 'Недавние места' })).toBeNull();
    expect(within(start().getByRole('region', { name: 'Виды мест' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Вулканы · 2', 'Озёра · 1']);
    fireEvent.click(start().getByRole('button', { name: 'Озёра · 1' }));
    expect(within(screen.getByTestId('mobile-places-sheet')).getByRole('heading').textContent).toBe('Озёра · 1 место');
    fireEvent.click(screen.getByLabelText('Закрыть список мест'));

    type('мутновский');
    fireEvent.click(placeRow(list(), /Вулкан Мутновский/));
    type('');
    expect(placeRow(start(), 'Вулкан Мутновский')).toBeTruthy();
    fireEvent.click(start().getByRole('button', { name: 'Убрать из недавних: Вулкан Мутновский' }));
    expect(start().queryByRole('region', { name: 'Недавние места' })).toBeNull();
    expect(localStorage.getItem('vedar_map_recent_places')).toBe('[]');
  });

  it('место, которого на карте больше нет, в недавних не стоит', async () => {
    localStorage.setItem('vedar_map_recent_places', JSON.stringify([{ id: 'gone', title: 'Слитое место' }, { id: 'ozero', title: 'Старое имя' }]));
    await showMap();
    fireEvent.click(field());
    const recent = within(within(screen.getByTestId('map-search-start')).getByRole('region', { name: 'Недавние места' }));
    expect(recent.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Зелёное озеро']);
  });

  it('в шторке курсор в поле показывает то же, фильтр возвращает список', async () => {
    await showMap();
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    const s = within(screen.getByTestId('mobile-places-sheet'));
    fireEvent.focus(s.getByRole('searchbox'));
    expect(s.getByTestId('map-search-start')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Все · 3' }));
    expect(s.queryByTestId('map-search-start')).toBeNull();
    expect(placeRow(s, /Зелёное озеро/)).toBeTruthy();
  });
});

describe('голос', () => {
  it('браузер не умеет — кнопки нет', async () => {
    await showMap();
    expect(screen.queryByRole('button', { name: 'Сказать, что ищем' })).toBeNull();
  });

  it('сказанное становится запросом', async () => {
    let rec: { onresult?: (e: unknown) => void } = {};
    Object.assign(window, { SpeechRecognition: class { onresult?: (e: unknown) => void; start() { rec = this; } stop() {} } });
    await showMap();
    fireEvent.click(screen.getAllByRole('button', { name: 'Сказать, что ищем' })[0]!);
    act(() => { rec.onresult?.({ results: [[{ transcript: 'мутновский' }]] }); });
    expect(field().value).toBe('мутновский');
    expect(placeRow(list(), /Вулкан Мутновский/)).toBeTruthy();
  });
});
