// @vitest-environment jsdom
/**
 * /map без связи показывает скачанную карту (01.01.2027).
 *
 * До этого дня экран всегда просил чужие тайлы: человек скачивал регион,
 * уходил из сети и видел пустой фон. Судится рендером экрана и настоящим
 * списком файлов региона в кэше.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  own: [] as Array<Record<string, unknown>>,
  spare: 0,
  peers: new Map<string, unknown>(),
  routes: [] as unknown[],
}));

vi.mock('next/dynamic', () => ({
  default: (load: () => unknown) => {
    const map = /LeafletMap|VedarMap/.exec(String(load))?.[0];
    return (props: Record<string, unknown>) => {
      if (map === 'VedarMap') h.own.push(props);
      if (map === 'LeafletMap') h.spare++;
      return map ? <div data-testid={map} /> : null;
    };
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/map',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: h.peers }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ MAP_QUAKE_HOURS: 24, useMapQuakes: () => ({ quakes: [], state: 'ok' }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => h.routes }));

import MapPageClient from '@/app/map/_MapPageClient';
import { REGIONS } from '@/lib/geo/regions';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { planPackFiles } from '@/lib/offline/pack-files';

const STORE = 'https://s3.example/bucket';
/** Файлы, которые кладёт «Скачать» — со своего домена, а страница знает адрес хранилища. */
const regionFiles = (lat: number, lng: number) => {
  const region = Object.values(REGIONS).find(({ bbox: b }) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east)!;
  return planPackFiles(region.bbox, builtRegionPacks('/'))!.files.map((f) => new URL(f.url, 'https://vedarai.ru').href);
};
const AVACHA = regionFiles(53.05, 158.65);

const phoneHas = (urls: string[] | Error) => vi.stubGlobal('caches', {
  open: async () => ({
    keys: async () => { if (urls instanceof Error) throw urls; return urls.map((url) => ({ url })); },
  }),
});
const open = async () => {
  render(<MapPageClient mapPackBaseUrl={STORE} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

beforeEach(() => {
  h.own.length = 0; h.spare = 0; h.peers = new Map(); h.routes = [];
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/map без связи', () => {
  it('регион скачан — своя карта, и просит она только скачанное', async () => {
    phoneHas(AVACHA);
    await open();
    await waitFor(() => expect(screen.getByTestId('VedarMap')).toBeTruthy());
    expect(h.spare, 'запасная не мелькает').toBe(0);
    const packs = h.own.at(-1)!.packs as Array<{ region: string }>;
    expect(packs.length).toBeGreaterThan(1);
    for (const p of packs) expect(AVACHA.some((u) => u.includes(`/${p.region}.`)), p.region).toBe(true);
    expect(document.body.textContent).toContain('карта сохранена');
    expect(document.body.textContent, 'точки на карте есть').not.toMatch(/не скачано|Все\s*0/);
  });

  it('не скачано ничего — запасная карта и «не скачано»', async () => {
    phoneHas([]);
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
    expect(h.own).toHaveLength(0);
    expect(document.body.textContent).toContain('не скачано');
  });

  it('кэш не ответил — запасная карта, а не пустой экран', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    phoneHas(new Error('закрыт'));
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
    expect(log.mock.calls.flat().join(' ')).toContain('сохранённая карта не прочитана');
  });

  it('клетка легла не целиком — её карта не просит', async () => {
    const broken = AVACHA.find((u) => /cell-.*\.vector\./.test(u))!;
    phoneHas(AVACHA.filter((u) => u !== broken));
    await open();
    await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
    const cell = /map-packs\/([^.]+)/.exec(broken)![1];
    expect((h.own.at(-1)!.packs as Array<{ region: string }>).map((p) => p.region)).not.toContain(cell);
  });

  it('рядом участники группы — запасная карта: своя их не рисует', async () => {
    phoneHas(AVACHA);
    h.peers = new Map([['a', { deviceId: 'a', lastSeen: Date.now(), position: { lat: 53, lng: 158 } }]]);
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
  });
});
