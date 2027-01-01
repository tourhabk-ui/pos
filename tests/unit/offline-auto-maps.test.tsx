// @vitest-environment jsdom
/**
 * Карты последних маршрутов сохраняются сами — только по согласию (#5022).
 *
 * Держит поведением: без согласия ни одного запроса; экономия трафика и мобильная
 * связь — не качаем и говорим почему; вторая карта той же клетки докачивает только
 * недостающее; четвёртая вытесняет самую давнюю из сохранённых самими и никогда —
 * сохранённую кнопкой; неполная карта не выдаётся за готовую.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AUTO_MAPS_KEY, AUTO_MAPS_LIMIT_MB, autoMapsHold, autoMapsMb, autoSaveRouteMap, listAutoMaps, removeAutoMap, takeAutoMapNote, writeAutoMaps,
} from '@/lib/offline/auto-maps';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { parseSavedMap, savedMapKey, type SavedMapRecord } from '@/lib/offline/saved-map';
import { AUTO_MAP_DWELL_MS, RouteAutoMap } from '@/components/Offline/RouteAutoMap';
import { AutoMapsSection } from '@/components/Offline/AutoMapsSection';

vi.mock('@/lib/offline/db', () => ({ listRegions: async () => [], listFieldPackRecords: async () => [] }));

const PACKS = builtRegionPacks('/');
const abs = (u: string) => new URL(u, location.origin).toString();
/** Рамка внутри одной клетки 1°×1°. */
const box = (lat: number, lng: number) => ({ south: lat + 0.3, west: lng + 0.3, north: lat + 0.4, east: lng + 0.4 });
const ROUTES: Record<string, { bounds: ReturnType<typeof box>; title: string }> = {
  avacha: { bounds: box(53, 158), title: 'Авачинский' }, koryak: { bounds: box(53, 158), title: 'Корякский' },
  esso: { bounds: box(55, 158), title: 'Эссо' }, kluchi: { bounds: box(56, 160), title: 'Ключевской' }, uzon: { bounds: box(54, 159), title: 'Узон' },
};
let cached: Set<string>;
let gets: string[];
let broken: (u: string) => boolean;
let fileMb: number;

beforeEach(() => {
  localStorage.clear(); cached = new Set(); gets = []; broken = () => false; fileMb = 5;
  const cache = {
    put: async (u: string, r: Response) => { await r.arrayBuffer(); cached.add(abs(u)); },
    match: async (u: string | Request) => (cached.has(abs(typeof u === 'string' ? u : u.url)) ? new Response('x') : undefined),
    delete: async (u: string | Request) => cached.delete(abs(typeof u === 'string' ? u : u.url)),
    keys: async () => [...cached].map((url) => ({ url })),
  };
  vi.stubGlobal('caches', { open: async () => cache, match: cache.match });
  const Real = Request;
  vi.stubGlobal('Request', class extends Real { constructor(u: string) { super(abs(u)); } });
  vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
    const m = /\/api\/routes\/(\w+)\/offline-bundle/.exec(u);
    if (m) return new Response(JSON.stringify({ route_bounds: ROUTES[m[1]].bounds, route: { id: m[1], title: ROUTES[m[1]].title } }));
    if (init?.headers) return new Response('x', { status: 206, headers: { 'Content-Range': `bytes 0-0/${fileMb * 1e6}` } });
    if (broken(u)) return new Response('', { status: 502 });
    gets.push(u);
    return new Response('file', { status: 200, headers: { 'Content-Length': String(fileMb * 1e6) } });
  }));
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ active: {} }) } });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker'); Reflect.deleteProperty(navigator, 'connection');
});

const allow = () => localStorage.setItem(AUTO_MAPS_KEY, 'on');
const save = (id: string) => autoSaveRouteMap(id, PACKS);
const record = (id: string) => parseSavedMap(localStorage.getItem(savedMapKey(id)));
const cells = () => new Set([...cached].map((u) => /(cell-[^.]+)/.exec(u)?.[1]).filter(Boolean));
let clock = 0;
/** Маршруты открывают по очереди, а не в одну миллисекунду. */
async function saveLater(id: string) { vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000 + ++clock * 60_000); return save(id); }

describe('согласие и связь', () => {
  it('не включено — ни одного запроса', async () => {
    expect(await save('avacha')).toEqual({ state: 'off' });
    localStorage.setItem(AUTO_MAPS_KEY, 'off');
    expect(await save('avacha')).toEqual({ state: 'off' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('экономия трафика, мобильная связь, нет связи — причина словами и ни байта', async () => {
    expect(autoMapsHold({ onLine: true })).toBeNull();
    expect(autoMapsHold({ onLine: true, connection: { type: 'wifi' } })).toBeNull();
    expect(autoMapsHold({ onLine: false })).toMatch(/Нет связи/);
    allow();
    for (const [connection, words] of [[{ saveData: true }, /экономия трафика/], [{ type: 'cellular' }, /Мобильная связь/]] as const) {
      Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
      expect(await save('avacha')).toEqual({ state: 'held', note: expect.stringMatching(words) });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('карта тяжелее предела сама не качается', async () => {
    allow(); fileMb = AUTO_MAPS_LIMIT_MB;
    expect(await save('avacha')).toEqual({ state: 'held', note: expect.stringContaining('больше предела') });
    expect(gets).toEqual([]);
  });
});

describe('сохранение', () => {
  it('карта легла целиком, помечена «сама», название известно', async () => {
    allow();
    const r = await save('avacha');
    expect(r.state).toBe('saved');
    expect(record('avacha')).toMatchObject({ failedFiles: 0, auto: { title: 'Авачинский' } });
    expect([...cells()]).toEqual(['cell-53n158e']);
  });

  it('второй маршрут той же клетки не качает ничего заново, и вес не удваивается', async () => {
    allow(); await saveLater('avacha');
    const before = autoMapsMb(listAutoMaps()); gets = [];
    await saveLater('koryak');
    expect(gets).toEqual([]);
    expect(listAutoMaps().map((m) => m.routeId)).toEqual(['koryak', 'avacha']);
    expect(autoMapsMb(listAutoMaps())).toBe(before);
  });

  it('четвёртый вытесняет самый давний вместе с его клеткой', async () => {
    allow();
    for (const id of ['esso', 'kluchi', 'uzon']) await saveLater(id);
    await saveLater('esso'); // открыли снова — теперь самый давний kluchi
    await saveLater('avacha');
    expect(listAutoMaps().map((m) => m.routeId)).toEqual(['avacha', 'esso', 'uzon']);
    expect(record('kluchi')).toBeNull();
    expect(cells()).toEqual(new Set(['cell-53n158e', 'cell-55n158e', 'cell-54n159e']));
  });

  it('вместе не больше предела', async () => {
    allow(); fileMb = 20;
    for (const id of ['esso', 'kluchi', 'uzon']) await saveLater(id);
    expect(autoMapsMb(listAutoMaps())).toBeLessThanOrEqual(AUTO_MAPS_LIMIT_MB);
    expect(listAutoMaps().length).toBeLessThan(3);
    expect(listAutoMaps()[0].routeId).toBe('uzon');
  });

  it('сохранённую кнопкой не трогает: ни запись, ни файлы, ни вытеснением', async () => {
    allow(); await saveLater('esso');
    const manual = { ...record('esso')! } as SavedMapRecord; delete manual.auto;
    localStorage.setItem(savedMapKey('esso'), JSON.stringify(manual));
    vi.mocked(fetch).mockClear();
    expect(await saveLater('esso')).toEqual({ state: 'manual' });
    expect(fetch).not.toHaveBeenCalled();
    for (const id of ['avacha', 'kluchi', 'uzon', 'koryak']) await saveLater(id);
    await removeAutoMap('esso');
    expect(record('esso')).toEqual(manual);
    expect(cells().has('cell-55n158e')).toBe(true);
  });

  it('сохранили кнопкой, пока качалось само, — остаётся запись кнопки', async () => {
    allow();
    const manual = JSON.stringify({ at: 7, tiles: 3, sampleUrls: [] });
    broken = () => { localStorage.setItem(savedMapKey('avacha'), manual); return false; };
    expect(await save('avacha')).toEqual({ state: 'manual' });
    expect(localStorage.getItem(savedMapKey('avacha'))).toBe(manual);
  });

  it('удалили, пока качалось, — не возвращается, файлы не остаются', async () => {
    allow(); await saveLater('esso');
    let removed: Promise<void> | null = null;
    broken = () => { removed ??= removeAutoMap('avacha'); return false; };
    expect(await saveLater('avacha')).toEqual({ state: 'off' });
    await removed;
    expect(gets.filter((u) => u.includes('cell-53')).length).toBeLessThanOrEqual(1); // дальше не качали
    expect(record('avacha')).toBeNull();
    expect(cells()).toEqual(new Set(['cell-55n158e']));
  });

  it('выключили, пока качалось, — закачка встала, начатая карта убрана, прежние целы', async () => {
    allow(); await saveLater('esso'); gets = [];
    broken = () => { writeAutoMaps('off'); return false; };
    expect(await saveLater('avacha')).toEqual({ state: 'off' });
    expect(gets.length).toBe(1);
    expect(record('avacha')).toBeNull();
    expect(listAutoMaps().map((m) => m.routeId)).toEqual(['esso']);
    expect(cells()).toEqual(new Set(['cell-55n158e']));
  });

  it('выключили, пока докачивалась прежняя, — она остаётся и названа неполной', async () => {
    allow(); broken = (u) => !u.includes('places'); await saveLater('avacha');
    const lost = record('avacha')!.failedFiles; gets = [];
    broken = () => { writeAutoMaps('off'); return false; };
    await saveLater('avacha');
    expect(gets.length).toBe(1);
    expect(record('avacha')!.failedFiles).toBe(lost - 1);
  });

  it('файлы не стёрлись — запись на месте, «Удалить» можно повторить', async () => {
    allow(); await saveLater('esso');
    const cache = await caches.open('x');
    const del = vi.spyOn(cache, 'delete').mockRejectedValueOnce(new Error('занято'));
    await expect(removeAutoMap('esso')).rejects.toThrow('занято');
    expect(record('esso')).not.toBeNull();
    await removeAutoMap('esso');
    expect(del.mock.calls.length).toBeGreaterThan(1);
    expect(record('esso')).toBeNull();
    expect(cells()).toEqual(new Set());
  });

  it('открыли без связи — карта на месте, лишних слов нет, и вытеснят не её', async () => {
    allow();
    for (const id of ['esso', 'kluchi', 'uzon']) await saveLater(id);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect((await saveLater('esso')).state).toBe('saved');
    expect(takeAutoMapNote('esso')).toBeNull();
    online.mockReturnValue(true);
    await saveLater('avacha');
    expect(listAutoMaps().map((m) => m.routeId)).toEqual(['avacha', 'esso', 'uzon']);
  });

  it('часть файлов не легла — запись неполная; вернулись — докачано недостающее', async () => {
    allow(); broken = (u) => u.includes('terrain');
    await save('avacha');
    expect(record('avacha')!.failedFiles).toBeGreaterThan(0);
    broken = () => false; gets = [];
    await save('avacha');
    expect(record('avacha')!.failedFiles).toBe(0);
    expect(gets.every((u) => u.includes('terrain'))).toBe(true);
  });

  it('ничего не легло — причина словами, записи нет, прежние карты целы', async () => {
    allow(); await saveLater('esso'); broken = () => true;
    cached = new Set([...cached].filter((u) => u.includes('cell-')));
    expect(await saveLater('kluchi')).toEqual({ state: 'failed', note: expect.stringContaining('HTTP 502') });
    expect(record('kluchi')).toBeNull();
    expect(record('esso')).not.toBeNull();
  });
});

describe('экраны', () => {
  it('карточка предлагает один раз; «Не нужно» — больше не спрашивает и не качает', async () => {
    const v = render(<RouteAutoMap routeId="avacha" regionPacks={PACKS} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Не нужно' }));
    expect(screen.queryByTestId('auto-maps-offer')).toBeNull();
    v.unmount();
    render(<RouteAutoMap routeId="avacha" regionPacks={PACKS} />);
    expect(screen.queryByTestId('auto-maps-offer')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('включили — качает после 20 секунд на карточке, пролистнули раньше — нет', async () => {
    vi.useFakeTimers();
    const v = render(<RouteAutoMap routeId="avacha" regionPacks={PACKS} />);
    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_MAP_DWELL_MS - 1000); });
    expect(fetch).not.toHaveBeenCalled();
    v.unmount();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).not.toHaveBeenCalled();
    render(<RouteAutoMap routeId="avacha" regionPacks={PACKS} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_MAP_DWELL_MS + 100); });
    vi.useRealTimers();
    await waitFor(() => expect(record('avacha')?.failedFiles).toBe(0));
  });

  it('«Офлайн-карты»: список с весом, неполная названа неполной, «Удалить» освобождает место', async () => {
    allow(); await saveLater('esso'); broken = (u) => u.includes('terrain'); await saveLater('avacha');
    render(<AutoMapsSection />);
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/сохранена частично, не легло файлов: 1 из/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить карту: Эссо' }));
    await waitFor(() => expect(screen.queryByText('Эссо')).toBeNull());
    expect(cells()).toEqual(new Set(['cell-53n158e']));
  });
});
