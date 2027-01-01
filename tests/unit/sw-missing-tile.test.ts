/**
 * Непришедший тайл карты — ошибка, а не пустая картинка (01.01.2027).
 *
 * Service worker отдавал на него прозрачный PNG, и Leaflet считал подложку
 * загруженной: на живом сайте без связи карта была пустой и об этом молчала.
 * Закрасить карту ошибка не может: тайл с отказом Leaflet оставляет
 * невидимым (класс `leaflet-tile-loaded` он не получает).
 * Здесь настоящий `public/sw.js` получает запрос тайла.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const TILE = 'https://tile.openstreetmap.org/8/240/83.png';

function tileAnswer(net: () => Promise<Response>, saved?: Response): Promise<Response> {
  const onFetch: Array<(e: unknown) => void> = [];
  const cache = { match: async () => saved, put: async () => undefined };
  vm.runInContext(readFileSync(join(process.cwd(), 'public/sw.js'), 'utf-8'), vm.createContext({
    self: {
      addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'fetch') onFetch.push(fn); },
      location: { origin: 'https://vedarai.ru' },
      clients: { matchAll: async () => [] },
    },
    caches: { open: async () => cache, match: async () => saved, keys: async () => [], delete: async () => true },
    fetch: net, setTimeout, clearTimeout, Response, Headers, URL, atob, Uint8Array, Promise, console, Set, Map, Date,
  }));
  return new Promise((resolve, reject) => {
    for (const fn of onFetch) {
      fn({
        request: { method: 'GET', url: TILE, mode: 'no-cors', destination: 'image', headers: new Headers() },
        respondWith: (v: Promise<Response>) => { Promise.resolve(v).then(resolve, reject); },
        waitUntil: () => undefined,
      });
    }
  });
}

const noNet = () => Promise.reject(new TypeError('Failed to fetch'));

describe('тайл карты без связи', () => {
  it('не сохранён — ошибка: карта узнаёт, что подложки нет', async () => {
    expect((await tileAnswer(noNet)).type).toBe('error');
  });

  it('сохранён — отдаётся сохранённый', async () => {
    expect(await (await tileAnswer(noNet, new Response('тайл'))).text()).toBe('тайл');
  });
});
