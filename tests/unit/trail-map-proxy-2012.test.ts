/**
 * Скрин владельца 20.12.2026, /planning?mode=trail, «Японский мост»:
 * «Своя карта не отрисовалась … нет ответа за 10.0 с» у обоих файлов пакета
 * с s3.twcstorage.ru, обрезанная строка диагностики над GPS и верхушки
 * главной цифры над кнопками нижней шторки.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { MAP_PACK_BASE_URL_ENV, MAP_PACK_PROXY_BASE, resolvePackSource, BUILT_PACK_REGIONS } from '@/lib/map/pack-source';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

describe('пакеты карты через свой домен (20.12)', () => {
  it('страница навигатора отдаёт клиенту базу /api, пока хранилище настроено', () => {
    const page = read('app/planning/page.tsx');
    expect(page).toContain('process.env[MAP_PACK_BASE_URL_ENV] ? MAP_PACK_PROXY_BASE : null');
    expect(MAP_PACK_PROXY_BASE).toBe('/api');
  });

  it('адреса пакета с базой /api ведут на /api/map-packs/<файл>', () => {
    const region = BUILT_PACK_REGIONS.find((r) => r === 'mutnovsky-gorely') ?? BUILT_PACK_REGIONS[0];
    const src = resolvePackSource(region, BUILT_PACK_REGIONS, MAP_PACK_PROXY_BASE);
    expect(src.state).toBe('ready');
    if (src.state !== 'ready') return;
    expect(src.terrainUrl.startsWith(`pmtiles:///api/map-packs/${region}.terrain.pmtiles`)).toBe(true);
    expect(src.contoursUrl.startsWith(`/api/map-packs/${region}.contours.geojson`)).toBe(true);
    if (src.glyphsUrl) expect(src.glyphsUrl.startsWith('/api/map-packs/glyphs/')).toBe(true);
  });

  describe('посредник /api/map-packs/[...path]', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete process.env[MAP_PACK_BASE_URL_ENV];
    });

    it('передаёт Range и возвращает 206 с Content-Range', async () => {
      process.env[MAP_PACK_BASE_URL_ENV] = 'https://s3.example/bucket/';
      const calls: Array<{ url: string; range: string | null }> = [];
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), range: new Headers(init.headers).get('range') });
        return new Response(new Uint8Array(16), {
          status: 206,
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': 'bytes 0-15/100', 'Content-Length': '16' },
        });
      });
      const { GET } = await import('@/app/api/map-packs/[...path]/route');
      const res = await GET(
        new Request('https://vedarai.ru/api/map-packs/mutnovsky-gorely.terrain.pmtiles?e=20260924', { headers: { range: 'bytes=0-15' } }),
        { params: Promise.resolve({ path: ['mutnovsky-gorely.terrain.pmtiles'] }) },
      );
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe('bytes 0-15/100');
      expect(calls).toEqual([{ url: 'https://s3.example/bucket/map-packs/mutnovsky-gorely.terrain.pmtiles?e=20260924', range: 'bytes=0-15' }]);
    });

    it('не выпускает наружу map-packs: «..» и чужие символы — 400, без запроса в хранилище', async () => {
      process.env[MAP_PACK_BASE_URL_ENV] = 'https://s3.example/bucket';
      const spy = vi.fn();
      vi.stubGlobal('fetch', spy);
      const { GET } = await import('@/app/api/map-packs/[...path]/route');
      const bad = await GET(new Request('https://vedarai.ru/api/map-packs/x'), { params: Promise.resolve({ path: ['..', 'secret'] }) });
      expect(bad.status).toBe(400);
      const bad2 = await GET(new Request('https://vedarai.ru/api/map-packs/x'), { params: Promise.resolve({ path: ['a?b'] }) });
      expect(bad2.status).toBe(400);
      expect(spy).not.toHaveBeenCalled();
    });

    it('глифы с пробелом в имени шрифта доходят до хранилища', async () => {
      process.env[MAP_PACK_BASE_URL_ENV] = 'https://s3.example/bucket';
      let seen = '';
      vi.stubGlobal('fetch', async (url: string) => { seen = String(url); return new Response('x', { status: 200 }); });
      const { GET } = await import('@/app/api/map-packs/[...path]/route');
      const res = await GET(new Request('https://vedarai.ru/api/map-packs/glyphs'), {
        params: Promise.resolve({ path: ['glyphs', 'Noto Sans Regular', '0-255.pbf'] }),
      });
      expect(res.status).toBe(200);
      expect(seen).toBe('https://s3.example/bucket/map-packs/glyphs/Noto%20Sans%20Regular/0-255.pbf');
    });
  });

  it('service worker обслуживает /api/map-packs/ как пакет и находит копию, сохранённую по адресу хранилища', async () => {
    const sw = read('public/sw.js');
    const ctx: Record<string, unknown> = {
      self: { location: { origin: 'https://vedarai.ru' }, addEventListener: () => {}, location__: null },
      URL, Response, Headers, Blob, caches: {}, console, setTimeout, clearTimeout, fetch: async () => new Response(''),
    };
    (ctx.self as { addEventListener: unknown }).addEventListener = () => {};
    vm.createContext(ctx);
    vm.runInContext(sw + '\n;this.__isPackRequest = isPackRequest; this.__matchPack = matchPack;', ctx);
    const isPack = ctx.__isPackRequest as (u: URL) => boolean;
    expect(isPack(new URL('https://vedarai.ru/api/map-packs/mutnovsky-gorely.terrain.pmtiles?e=1'))).toBe(true);
    expect(isPack(new URL('https://vedarai.ru/api/places/1'))).toBe(false);
    expect(isPack(new URL('https://s3.twcstorage.ru/b/map-packs/a.terrain.pmtiles'))).toBe(true);

    const stored = 'https://s3.twcstorage.ru/bucket/map-packs/mutnovsky-gorely.terrain.pmtiles?e=20260924';
    const cache = {
      match: async (k: string | { url: string }) => (typeof k === 'string' ? k : k.url) === stored ? new Response('saved') : undefined,
      keys: async () => [{ url: stored }],
    };
    const matchPack = ctx.__matchPack as (c: typeof cache, u: string) => Promise<Response | undefined>;
    const hit = await matchPack(cache, 'https://vedarai.ru/api/map-packs/mutnovsky-gorely.terrain.pmtiles?e=20260924');
    expect(hit && (await hit.text())).toBe('saved');
    const miss = await matchPack(cache, 'https://vedarai.ru/api/map-packs/other.terrain.pmtiles?e=20260924');
    expect(miss).toBeUndefined();
  });
});

describe('вёрстка «На маршруте» по скрину владельца 20.12', () => {
  it('VedarMap не рисует свою плашку диагностики, когда сообщение забирает onDiagnostic', () => {
    expect(read('components/shared/VedarMap.tsx')).toContain('{(mapError || diag) && !onDiagnostic && (');
  });

  it('развёрнутый лист с маршрутом не ниже минимума, где видны цифра и кнопки', () => {
    const c = read('app/planning/_PlanningClient.tsx');
    expect(c).toContain('sheetOpen && hasRoute ? { minHeight: `min(${SHEET_OPEN_MIN_PX}px, 92dvh)` }');
    const m = c.match(/const SHEET_OPEN_MIN_PX = (\d+);/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(320);
  });
});
