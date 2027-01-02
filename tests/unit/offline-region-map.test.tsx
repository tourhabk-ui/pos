// @vitest-environment jsdom
/**
 * «Офлайн-карты»: регион скачивается на деле (01.01.2027).
 *
 * С 28.08 кнопка «Скачать» у всех десяти регионов кончалась отказом: она просила
 * растровые тайлы OSM, чья массовая закачка выключена. Держит поведением: нажал —
 * файлы своей карты лежат в кэше и регион «Скачан»; прервалось — «не полностью» и
 * докачивается только недостающее; удаление не отнимает карту у соседа.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RegionMeta } from '@/lib/offline/db';
import { REGIONS, REGIONS_LIST } from '@/lib/geo/regions';
import { regionMapFiles } from '@/lib/offline/region-map-save';
import { packOfUrl, packSample, releasablePackUrls } from '@/lib/offline/pack-ownership';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { planPackFiles } from '@/lib/offline/pack-files';
import { savedMapKey, SAVED_PROBE_SIZE } from '@/lib/offline/saved-map';

const db = vi.hoisted(() => ({ regions: new Map<string, unknown>(), routes: 0, packs: [] as unknown[] }));
vi.mock('@/lib/offline/db', () => ({
  saveRegion: async (m: { id: string }) => { db.regions.set(m.id, m); },
  getRegion: async (id: string) => db.regions.get(id),
  deleteRegion: async (id: string) => { db.regions.delete(id); },
  listRegions: async () => [...db.regions.values()],
  listFieldPackRecords: async () => db.packs,
  saveRoutes: async (r: unknown[]) => { db.routes = r.length; },
  getRoutesByRegion: async () => Array.from({ length: db.routes }),
}));

const ID = 'avacha-group' as const;
const abs = (u: string) => new URL(u, location.origin).toString();
let cached: Map<string, Response>;
let gets: string[];
let broken: (url: string) => boolean;
const urlOf = (r: RequestInfo | URL) => abs(typeof r === 'string' ? r : r instanceof URL ? r.toString() : r.url);

beforeEach(() => {
  db.regions.clear(); db.routes = 0; db.packs = []; localStorage.clear();
  cached = new Map(); gets = []; broken = () => false;
  const cache = {
    put: async (u: string, r: Response) => { await r.arrayBuffer(); cached.set(abs(u), new Response('x')); },
    match: async (u: RequestInfo) => cached.get(urlOf(u)),
    delete: async (u: RequestInfo) => cached.delete(urlOf(u)),
    keys: async () => [...cached.keys()].map((url) => ({ url })),
  };
  vi.stubGlobal('caches', { open: async () => cache, match: cache.match });
  const RealRequest = Request;
  vi.stubGlobal('Request', class extends RealRequest { constructor(u: string) { super(abs(u)); } });
  vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
    if (u.startsWith('/api/routes/by-region')) return new Response(JSON.stringify({ routes: [{ id: 'r1' }, { id: 'r2' }] }));
    if (broken(u)) return new Response('', { status: 502 });
    if (init?.headers) return new Response('x', { status: 206, headers: { 'Content-Range': 'bytes 0-0/5000000' } });
    gets.push(abs(u));
    return new Response('file', { status: 200, headers: { 'Content-Length': '5000000' } });
  }));
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true, value: { ready: Promise.resolve({ active: { postMessage: vi.fn() } }), addEventListener: vi.fn(), removeEventListener: vi.fn() },
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

async function card(id: keyof typeof REGIONS = ID) {
  const { default: RegionCard } = await import('@/components/Offline/RegionCard');
  return render(<RegionCard region={REGIONS[id]} />);
}
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const files = (id: keyof typeof REGIONS) => regionMapFiles(id).map((f) => abs(f.url));

describe('регион скачивается', () => {
  it('нажал «Скачать» — все файлы карты в кэше, регион скачан, вес настоящий', async () => {
    await card();
    expect(screen.getByText(/карта ~235 МБ/)).toBeTruthy();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText('Скачан')).toBeTruthy());
    expect([...cached.keys()].sort()).toEqual(files(ID).sort());
    const meta = db.regions.get(ID) as RegionMeta;
    expect(meta).toMatchObject({ tilesFailed: 0, routesCount: 2, sizeBytes: files(ID).length * 5_000_000 });
    expect(screen.getByText(`карта ${files(ID).length * 5} МБ`, { exact: false })).toBeTruthy();
  });

  it('часть файлов не легла — «не полностью»; «Обновить» качает только недостающее', async () => {
    broken = (u) => u.includes('cell-53n158e.terrain') && gets.length > 0;
    await card();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText('Скачан не полностью')).toBeTruthy());
    broken = () => false; gets = [];
    press(/Обновить/);
    await waitFor(() => expect(screen.getByText('Скачан')).toBeTruthy());
    expect(gets).toHaveLength(1);
    expect(gets[0]).toContain('cell-53n158e.terrain');
  });

  it('закрыли страницу на середине — в записи долг, после возврата «не полностью»', async () => {
    const urls = files(ID);
    db.regions.set(ID, { id: ID, downloadedAt: 1, version: 2, tilesCount: urls.length, routesCount: 0, sizeBytes: 0, tilesFailed: 20, fileUrls: urls });
    cached.set(urls[0], new Response('x'));
    await card();
    await waitFor(() => expect(screen.getByText('Скачан не полностью')).toBeTruthy());
  });

  it('долг записан до первого файла', async () => {
    let atFirst: unknown = null;
    const real = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => {
      if (!i?.headers && u.startsWith('/map-packs') && !atFirst) atFirst = db.regions.get(ID) ?? 'нет записи';
      return real(u, i);
    }));
    await card();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText('Скачан')).toBeTruthy());
    expect(atFirst).toMatchObject({ tilesFailed: files(ID).length });
  });

  it('запись до 28.08 (растровые тайлы) — не готовность', async () => {
    db.regions.set(ID, { id: ID, downloadedAt: 1, version: 1, tilesCount: 300, routesCount: 0, sizeBytes: 0 });
    await card();
    await waitFor(() => expect(screen.getByText('Скачан не полностью')).toBeTruthy());
  });

  it('ничего не легло — ошибка словами, одна кнопка повтора, региона в телефоне нет', async () => {
    broken = (u) => u.startsWith('/map-packs');
    await card();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText(/Карта не сохранилась: HTTP 502/)).toBeTruthy());
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(db.regions.size).toBe(0);
  });

  it('места мало — отказ до закачки', async () => {
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ quota: 50e6, usage: 0 }) } });
    await card();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText(/Не хватит места/)).toBeTruthy());
    expect(gets).toEqual([]);
    Reflect.deleteProperty(navigator, 'storage');
  });
});

describe('удаление не отнимает карту у соседа', () => {
  const NEIGHBOUR = 'nalychevo' as const;
  async function removeWith(hold: () => void) {
    const urls = files(ID);
    for (const u of [...urls, ...files(NEIGHBOUR)]) cached.set(u, new Response('x'));
    db.regions.set(ID, { id: ID, downloadedAt: 1, version: 2, tilesCount: urls.length, routesCount: 0, sizeBytes: 1, tilesFailed: 0, fileUrls: urls });
    hold();
    await card();
    await waitFor(() => screen.getByRole('button', { name: /Удалить/ }));
    press(/Удалить/);
    await waitFor(() => expect(db.regions.has(ID)).toBe(false));
  }

  it('соседний регион остаётся целым, свои клетки освобождаются', async () => {
    await removeWith(() => db.regions.set(NEIGHBOUR, { id: NEIGHBOUR, fileUrls: files(NEIGHBOUR), routesCount: 0 }));
    for (const u of files(NEIGHBOUR)) expect(cached.has(u), u).toBe(true);
    const own = new Set(files(ID).map(packOfUrl).filter((p) => !files(NEIGHBOUR).map(packOfUrl).includes(p)));
    expect(own.size).toBeGreaterThan(0);
    expect([...cached.keys()].filter((u) => own.has(packOfUrl(u)))).toEqual([]);
  });

  it('карту маршрута держит её проба, даже если в пробе не все файлы', async () => {
    await removeWith(() => localStorage.setItem(savedMapKey('r1'), JSON.stringify({ at: 1, tiles: 9, sampleUrls: [files(NEIGHBOUR)[0], files(NEIGHBOUR).find((u) => u.includes('cell-53n158e'))] })));
    expect([...cached.keys()].some((u) => u.includes('cell-53n158e.terrain'))).toBe(true);
    expect([...cached.keys()].some((u) => u.includes('cell-52n158e.terrain'))).toBe(false);
  });

  it('проба записи называет каждую клетку — хоть всего края', () => {
    const krai = planPackFiles({ south: 50, west: 155, north: 65, east: 175 }, builtRegionPacks('/'))!;
    const urls = krai.files.map((f) => f.url);
    expect(krai.packs.length).toBeGreaterThan(SAVED_PROBE_SIZE);
    expect(new Set(packSample(urls, SAVED_PROBE_SIZE).map(packOfUrl))).toEqual(new Set(urls.map(packOfUrl)));
  });

  it('пока регион качается, его не удалить: закачка положила бы файлы обратно', async () => {
    let go = () => {};
    const gate = new Promise<void>((r) => { go = r; });
    const real = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { if (!i?.headers && u.startsWith('/map-packs')) await gate; return real(u, i); }));
    const first = await card();
    press(/Скачать/);
    await waitFor(() => expect(db.regions.has(ID)).toBe(true));
    first.unmount();
    await card();
    await waitFor(() => screen.getByRole('button', { name: /Удалить/ }));
    press(/Удалить/);
    await waitFor(() => expect(screen.getByText(/Регион ещё скачивается/)).toBeTruthy());
    expect(db.regions.has(ID)).toBe(true);
    go();
    await waitFor(() => expect((db.regions.get(ID) as RegionMeta).tilesFailed).toBe(0));
  });

  it('общую клетку удалили, пока качалось остальное, — «не полностью», а не «готово»', async () => {
    const shared = files(ID).find((u) => u.includes('cell-53n158e.vector'))!;
    cached.set(shared, new Response('x'));
    const real = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { if (!i?.headers) cached.delete(shared); return real(u, i); }));
    await card();
    press(/Скачать/);
    await waitFor(() => expect(screen.getByText('Скачан не полностью')).toBeTruthy());
    expect((db.regions.get(ID) as RegionMeta).tilesFailed).toBe(1);
  });

  it('чужой адрес не стирается', () => {
    expect(releasablePackUrls(['https://x.example/a.js', '/map-packs/cell-1.vector.pmtiles?e=1'], [])).toEqual(['/map-packs/cell-1.vector.pmtiles?e=1']);
  });
});

it('у каждого региона есть собранная карта, и вес на карточке — не прежние «5-15 МБ»', () => {
  for (const r of REGIONS_LIST) {
    expect(regionMapFiles(r.id).filter((f) => f.pack.startsWith('cell-')).length, r.id).toBeGreaterThan(0);
    expect(r.mapMb, r.id).toBeGreaterThan(20);
  }
});
