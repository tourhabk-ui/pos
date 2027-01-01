/**
 * Файл карты узнаётся по имени, а не по хосту, под которым сохранён (01.01.2027):
 * карта, сохранённая с адреса хранилища, не отставшая и не качается второй раз,
 * а удаление стирает обе копии. Правило то же, что у matchPack в public/sw.js.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeCoverage } from '@/lib/offline/coverage';
import { deletePackUrls, packTail, savedInPhone } from '@/lib/offline/pack-cache';

const OWN = 'https://vedarai.ru/map-packs/cell-53n158e.terrain.pmtiles?e=1';
const S3 = 'https://s3.example/bucket/map-packs/cell-53n158e.terrain.pmtiles?e=1';
const TILE = 'https://tile.example/9/1/2.png';

function phone(saved: string[], keys?: () => Promise<never>) {
  const have = new Set(saved);
  const cache = {
    match: async (r: Request) => (have.has(r.url) ? new Response('x') : undefined),
    keys: keys ?? (async () => [...have].map((url) => ({ url }))),
    delete: async (k: { url: string }) => have.delete(k.url),
  };
  return { have, api: { match: cache.match, open: async () => cache } as unknown as CacheStorage };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('файл карты в телефоне', () => {
  it('имя и версия — ключ; хост и префикс папки — нет; чужой адрес — не файл карты', () => {
    expect(packTail(S3)).toBe(packTail(OWN));
    expect(packTail('/map-packs/cell-53n158e.terrain.pmtiles?e=1')).toBe(packTail(OWN));
    expect(packTail(OWN)).not.toBe(packTail(OWN.replace('e=1', 'e=2')));
    expect(packTail('/map-packs/glyphs/Noto Sans/0-255.pbf')).toBe(packTail('https://s3.example/b/map-packs/glyphs/Noto%20Sans/0-255.pbf'));
    expect(packTail(TILE)).toBeNull();
  });

  it('лежит под адресом хранилища — найден по своему адресу и наоборот; другая версия — нет', async () => {
    expect(await savedInPhone([OWN, TILE], phone([S3]).api)).toEqual([true, false]);
    expect(await savedInPhone([S3], phone([OWN]).api)).toEqual([true]);
    expect(await savedInPhone([OWN.replace('e=1', 'e=2')], phone([S3]).api)).toEqual([false]);
  });

  it('список файлов не прочитался — «не знаю», а не «нет»; найденное по точному адресу остаётся', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await savedInPhone([OWN, S3, TILE], phone([S3], async () => { throw new Error('занято'); }).api)).toEqual([null, true, false]);
  });

  it('проба карты маршрута: прежний адрес — «на месте», а не «удалена системой»', async () => {
    vi.stubGlobal('caches', phone([S3]).api);
    expect((await probeCoverage([OWN])).state).toBe('covered');
  });

  it('часть файлов проверить не вышло — не «карта на месте», а «проверить не удалось»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const other = OWN.replace('53n158e', '55n158e');
    vi.stubGlobal('caches', phone([OWN], async () => { throw new Error('занято'); }).api);
    expect(await probeCoverage([OWN, other])).toMatchObject({ state: 'cannot_check', ratio: null });
    expect((await probeCoverage([OWN])).state).toBe('covered');
    vi.stubGlobal('caches', phone([OWN]).api);
    expect((await probeCoverage([OWN, other])).state).toBe('partial');
  });

  it('удаление стирает обе копии и не трогает соседа', async () => {
    const other = OWN.replace('53n158e', '55n158e');
    const p = phone([OWN, S3, other, TILE]);
    expect(await deletePackUrls([OWN, TILE], p.api)).toBe(2);
    expect([...p.have]).toEqual([other, TILE]);
  });
});
