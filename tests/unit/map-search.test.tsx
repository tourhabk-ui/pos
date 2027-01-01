// @vitest-environment jsdom
/**
 * Поиск на /map (снимок владельца 27.12: «неработает поиск»): «музей лосося»
 * при включённом фильтре давал «Список · 0», а под строкой ничего не
 * появлялось. Рендер настоящего MapPageClient, карта — заглушка с пропами.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ sheet: [] as Array<{ initialData: { title: string } }>, vedar: [] as Array<Record<string, unknown>>, centerOn: vi.fn() }));

vi.mock('next/dynamic', () => ({
  default: () => function DynamicStub(props: Record<string, unknown>) {
    React.useEffect(() => {
      if ('placesVisible' in props) (props.onControls as (c: unknown) => void)?.({ zoomIn() {}, zoomOut() {}, centerOn: h.centerOn });
    }, [props.onControls]); // eslint-disable-line react-hooks/exhaustive-deps
    if ('placesVisible' in props) h.vedar.push(props);
    if ('initialData' in props) h.sheet.push(props as never);
    return null;
  },
}));
vi.mock('@/components/map/IdleMount', () => ({ IdleMount: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/shared/VedarMap', () => ({ default: () => null }));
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
import { findMapPlaces, matchedParts, searchMapPlaces } from '@/lib/map/place-search';
import { mapCategoryLabel } from '@/lib/map/v2-helpers';

const place = (id: string, title: string, locationType: string, onRoute = false) =>
  ({ id, title, locationType, activityType: null, lat: 53.02, lng: 158.64, description: '', onRoute, urlSlug: id });
const PLACES = [
  place('avacha', 'Авачинский вулкан', 'volcano', true),
  place('ozero', 'Зелёное озеро', 'lake'),
  place('lososya', 'Музей Лосося', 'museum'),
  place('gorelyj', 'Горелый', 'volcano'),
];
let routes: { ok: boolean; body: unknown };

beforeEach(() => {
  h.sheet = []; h.vedar = []; h.centerOn.mockReset();
  localStorage.clear();
  routes = { ok: true, body: { success: true, data: PLACES } };
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/api/routes')
    ? { ok: routes.ok, status: routes.ok ? 200 : 500, json: async () => routes.body }
    : { ok: true, status: 200, json: async () => ({ success: true, data: { hasAlert: false, activeCount: 0, alerts: [] }, zones: [] }) }) as Response));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function showMap() {
  render(<MapPageClient mapPackBaseUrl="https://packs.example" />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const field = () => screen.getAllByLabelText('Поиск места на карте')
  .find((el) => el.getAttribute('placeholder') === 'Место или вулкан') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const filterOnRoute = () => {
  fireEvent.click(screen.getByTestId('mobile-filters-toggle'));
  fireEvent.click(within(screen.getByTestId('mobile-filters-panel')).getByRole('button', { name: /^С маршрутом/ }));
};

describe('список мест по алфавиту (#4936)', () => {
  it('порядок — по собственному имени, родовое слово не в счёт', async () => {
    routes.body = { success: true, data: ['Асача', 'Воямпольский', 'Вулкан Авачинский', 'Вулкан Горелый'].map((t) => place(t, t, 'volcano')) };
    await showMap();
    fireEvent.click(screen.getByTestId('mobile-list-pill'));
    const text = screen.getByTestId('mobile-places-sheet').textContent ?? '';
    const at = ['Вулкан Авачинский', 'Асача', 'Воямпольский', 'Вулкан Горелый'].map((t) => text.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe('поиск на мобильной карте', () => {
  it('находит место, которое спрятал фильтр, и нажатие ведёт карту к нему', async () => {
    await showMap();
    filterOnRoute();
    await waitFor(() => expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 1'));
    expect(h.vedar.at(-1)?.placesFilter).toBe('on_route');

    type('музей лосося');
    const results = screen.getByTestId('map-search-results');
    expect(screen.getByTestId('mobile-list-pill').textContent).toContain('Список · 1');
    // Запрос фильтром не считается.
    expect(screen.getByTestId('mobile-filters-toggle').textContent).toContain('Фильтры (1)');

    fireEvent.click(within(results).getByRole('button', { name: (n) => /Музей Лосося/.test(n) && !n.startsWith('Хочу сюда') }));
    expect(h.centerOn).toHaveBeenCalledWith(53.02, 158.64, expect.any(Number));
    expect(h.sheet.at(-1)?.initialData.title).toBe('Музей Лосося');
    // Фильтр, в котором места нет, снят: маркер виден на карте.
    expect(h.vedar.at(-1)?.placesFilter).toBeNull();
    expect(screen.queryByTestId('map-search-results')).toBeNull();
  });

  it('Enter открывает первую находку, а во время набора иероглифа — нет', async () => {
    await showMap();
    type('горелый');
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(h.centerOn).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(h.centerOn).toHaveBeenCalledTimes(1);
    expect(h.sheet.at(-1)?.initialData.title).toBe('Горелый');
  });

  it('находка внутри фильтра его не снимает', async () => {
    await showMap();
    filterOnRoute();
    type('авачинский');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(h.vedar.at(-1)?.placesFilter).toBe('on_route');
  });

  it('нажатие мимо поиска и Escape закрывают список, запрос остаётся, нажатие в строку возвращает список', async () => {
    await showMap();
    const list = () => screen.queryByTestId('map-search-results');
    field().focus();
    type('музей');
    fireEvent.pointerDown(field());
    expect(list()).toBeTruthy();

    field().blur();
    fireEvent.pointerDown(screen.getByTestId('map-v2-shell'));
    expect(list()).toBeNull();
    expect(field().value).toBe('музей');
    // Фокус в строку не возвращается: иначе на телефоне снова выедет клавиатура.
    expect(document.activeElement).not.toBe(field());

    fireEvent.click(field());
    expect(list()).toBeTruthy();
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(list()).toBeNull();
    expect(field().value).toBe('музей');

    fireEvent.click(field());
    const found = within(list()!).getByRole('button', { name: (n) => /Музей Лосося/.test(n) && !n.startsWith('Хочу сюда') });
    found.focus();
    fireEvent.keyDown(found, { key: 'Escape' });
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(field());
    // Клавиатура: закрытый список возвращает стрелка вниз, без правки запроса.
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(list()).toBeTruthy();
  });

  it('«не нашлось» и «список не загрузился» — разные слова', async () => {
    await showMap();
    type('эйфелева башня');
    expect(screen.getByTestId('map-search-results').textContent).toContain('По запросу «эйфелева башня» мест не найдено.');
    cleanup();
    routes = { ok: false, body: {} };
    await showMap();
    type('музей');
    expect(screen.getByTestId('map-search-results').textContent).toContain('Список мест не загрузился');
  });
});

describe('запрос не той раскладкой, с опечаткой, латиницей и другим именем (#4932)', () => {
  const LIVE = [
    place('most', 'Мост через Авачу', 'other'),
    { ...place('avacha', 'Вулкан Авачинский', 'volcano'), aliases: ['Авачинская сопка'] },
    place('mutn', 'Вулкан Мутновский', 'volcano'),
    place('zhup', 'Жупановский', 'volcano'),
    place('vid', 'Вид на гейзер Большой (Долина гейзеров)', 'viewpoint'),
    place('dol', 'Долина гейзеров', 'geyser'),
  ];
  const run = (q: string, asTyped = false) => findMapPlaces(LIVE, q, mapCategoryLabel, asTyped);

  it.each([
    ['fdfx', 'avacha', { kind: 'layout', typed: 'en', text: 'авач' }],
    ['фмфсрф', 'avacha', { kind: 'layout', typed: 'ru', text: 'avacha' }],
    ['zhupanovsky', 'zhup', { kind: 'translit', text: 'жупановский' }],
    ['мутновкий', 'mutn', { kind: 'typo', text: 'Вулкан Мутновский' }],
    ['долина гезеров', 'dol', { kind: 'typo', text: 'Долина гейзеров' }],
    ['vennjdcrbq', 'mutn', { kind: 'typo', text: 'Вулкан Мутновский' }],
    ['mutnovkiy', 'mutn', { kind: 'typo', text: 'Вулкан Мутновский' }],
    ['Avachinsky', 'avacha', null],
    ['Авача', 'avacha', null],
  ])('«%s» → %s, и сказано, как прочитано', (q, id, reading) => {
    const r = run(q);
    expect(r.hits[0]?.place.id).toBe(id);
    expect(r.reading).toEqual(reading);
  });

  it('другое имя находит место и называет себя; своё название — нет', () => {
    expect(run('авачинская сопка').hits[0]).toMatchObject({ place: { id: 'avacha' }, alias: 'Авачинская сопка' });
    expect(run('авачинская сопка').reading).toBeNull();
    expect(run('авачинский').hits[0]).toMatchObject({ place: { id: 'avacha' }, alias: null });
  });

  it('«искать как набрано» и бессмыслица не находят ничего', () => {
    expect(run('fdfx', true)).toEqual({ hits: [], reading: null });
    expect(run('щщщ')).toEqual({ hits: [], reading: null });
    // Короче четырёх букв опечаток не прощаем: «вит» — не «Вид на гейзер».
    expect(run('вит').hits).toEqual([]);
  });

  it('выделяется начало слова, совпавшее с запросом, а не пара общих букв', () => {
    expect(matchedParts('Вулкан Авачинский', 'авач')).toEqual([
      { text: 'Вулкан ', hit: false }, { text: 'Авач', hit: true }, { text: 'инский', hit: false },
    ]);
    expect(matchedParts('Авачинский', 'автобус')).toEqual([{ text: 'Авачинский', hit: false }]);
  });

  it('на карте: строка о раскладке, другое имя в строке, «Искать «fdfx»» выключает замену', async () => {
    routes = { ok: true, body: { success: true, data: LIVE } };
    await showMap();
    const list = () => screen.getByTestId('map-search-results');
    type('авачинская сопка');
    expect(within(list()).getByRole('button', { name: /также Авачинская сопка/ })).toBeTruthy();
    type('fdfx');
    expect(within(list()).getByRole('status').textContent).toBe('Набрано в английской раскладке. Ищу «авач».');
    expect(within(list()).getAllByText('Авач')).toHaveLength(2);
    fireEvent.click(within(list()).getByRole('button', { name: 'Искать «fdfx»' }));
    expect(list().textContent).toContain('По запросу «fdfx» мест не найдено. Искали как набрано');
    expect(within(list()).getByRole('link', { name: 'Спросить Кузьмича: «fdfx»' }).getAttribute('href')).toContain('/ai-assistant?q=');
    // Новый запрос снова читается с заменой.
    type('venyjdcrbq');
    expect(within(list()).getByRole('button', { name: /^Вулкан Мутновский/ })).toBeTruthy();
  });
});

describe('searchMapPlaces', () => {
  const find = (q: string) => searchMapPlaces(PLACES, q, mapCategoryLabel).map((p) => p.id);
  it.each([
    ['музей лосося', ['lososya']],
    ['МУЗЕЙ ЛОСОСЬ', ['lososya']],
    ['лосось музей', ['lososya']],
    ['зеленое озеро', ['ozero']],
    ['вулкан горелый', ['gorelyj']],
    ['лосо', ['lososya']],
    ['музей вулкан', []],
  ])('«%s»', (q, ids) => { expect(find(q)).toEqual(ids); });

  // 31.12 (#4917): «Мутновский» давал вулкан третьим, после двух водопадов.
  describe('названное место — первым', () => {
    const LIVE = [
      place('w1', 'Водопад Опасный (Мутновский)', 'waterfall'), place('w2', 'Водопад у Мутновского (вид 1)', 'waterfall'),
      place('mutn', 'Вулкан Мутновский', 'volcano'), place('bay', 'Авачинская бухта', 'bay'), place('pass', 'Авачинский перевал', 'pass'),
      place('avach', 'Вулкан Авачинский', 'volcano'), place('caves', 'Лавовые пещеры вулкана Горелый', 'cave'), place('gor', 'Вулкан Горелый', 'volcano'),
      place('caldera', 'Кальдера Курильское озеро', 'volcano'), place('kur', 'Курильское озеро', 'lake'),
    ];
    it.each([
      ['Мутновский', 'mutn'], ['мутновский вулкан', 'mutn'], ['авачинский', 'avach'], ['авачинский перевал', 'pass'], ['перевал авачинский', 'pass'],
      ['авачинская', 'bay'], ['горелый', 'gor'], ['курильское озеро', 'kur'], ['курильское', 'kur'],
    ])('«%s» → %s', (q, id) => { expect(searchMapPlaces(LIVE, q, mapCategoryLabel)[0]?.id).toBe(id); });

    it('остальные совпадения остаются в списке', () => {
      expect(searchMapPlaces(LIVE, 'мутновский', mapCategoryLabel).map((p) => p.id)).toEqual(['mutn', 'w1', 'w2']);
    });
  });

  it('пустой запрос отдаёт все места, найденное по названию стоит раньше найденного по роду', () => {
    expect(find('  ')).toHaveLength(4);
    expect(find('вулкан')).toEqual(['avacha', 'gorelyj']);
    expect(searchMapPlaces([PLACES[3]!, PLACES[0]!], 'вулкан', mapCategoryLabel).map((p) => p.id)).toEqual(['avacha', 'gorelyj']);
  });

  it('знаки регулярок в запросе не роняют поиск', () => {
    expect(find('(((')).toEqual([]);
    expect(find('лосося [')).toEqual(['lososya']);
  });
});
