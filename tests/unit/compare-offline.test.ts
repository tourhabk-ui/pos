/**
 * Сравнение туров без сети (Эскиз, 01.01.2027): /catalog/compare не уводит на
 * SOS, а открывает запасную страницу, которая собирает таблицу из снимков,
 * сохранённых на устройстве. SOS при этом остаётся доступен.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const SW = readFileSync(join(ROOT, 'public/sw.js'), 'utf-8');
const FALLBACK = readFileSync(join(ROOT, 'public/compare-offline.html'), 'utf-8');
const ORIGIN = 'https://vedarai.ru';
const abs = (u: string) => new URL(u, ORIGIN).href;
type Key = string | { url: string };
const keyUrl = (k: Key) => abs(typeof k === 'string' ? k : k.url);
const html = (text: string) => new Response(`<!DOCTYPE html><html><body>${text}</body></html>`, { status: 200, headers: { 'Content-Type': 'text/html' } });
const drop = (): never => { throw new TypeError('Failed to fetch'); };

function loadWorker(net: (path: string) => Response, stored: Record<string, Response> = {}) {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const store = new Map(Object.entries(stored).map(([k, v]) => [abs(k), v]));
  const cache = {
    match: async (k: Key) => store.get(keyUrl(k))?.clone(),
    put: async (k: Key, res: Response) => { store.set(keyUrl(k), res); },
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (k: Key) => store.delete(keyUrl(k)),
  };
  const context = vm.createContext({
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
      location: { origin: ORIGIN },
      navigator: { onLine: false },
      clients: { matchAll: async () => [] },
    },
    caches: { match: cache.match, open: async () => cache, keys: async () => [], delete: async () => true },
    fetch: async (k: Key) => net(keyUrl(k).slice(ORIGIN.length)),
    setTimeout: () => 0, clearTimeout: () => undefined,
    Response, Headers, URL, atob, Uint8Array, Promise, console, Set, Map, Date,
  });
  vm.runInContext(SW, context, { filename: 'public/sw.js' });
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
  const open = async (path: string) => {
    const state: { value?: Response } = {};
    const request = { method: 'GET', url: abs(path), mode: 'navigate', destination: 'document', cache: 'default', headers: new Headers() };
    for (const fn of listeners.get('fetch') ?? []) {
      fn({ request, resultingClientId: '', respondWith: (v: Promise<Response>) => { void Promise.resolve(v).then((r) => { state.value = r; }, () => undefined); }, waitUntil: () => undefined });
    }
    await settle();
    return state.value;
  };
  return { open };
}

const fallbackResponse = () => new Response(FALLBACK, { status: 200, headers: { 'Content-Type': 'text/html' } });

describe('сравнение туров без сети', () => {
  it('сети нет, запасная страница в памяти — открывается она, а не SOS', async () => {
    const w = loadWorker(drop, { '/compare-offline.html': fallbackResponse(), '/sos': html('Экстренная помощь') });
    const res = await w.open('/catalog/compare?ids=107,88,87');
    expect(res?.status).toBe(200);
    expect(res?.headers.get('Location')).toBeNull();
    const text = await res!.text();
    expect(text).toContain('Нет сети · показаны данные, сохранённые на телефоне');
    expect(text).toContain('vedar_compare_snapshots');
  });

  it('при связи страница сравнения идёт из сети как есть', async () => {
    const w = loadWorker(() => html('Сравнение туров'));
    const res = await w.open('/catalog/compare?ids=61,70');
    expect(await res!.text()).toContain('Сравнение туров');
  });

  it('SOS без сети по-прежнему открывается', async () => {
    const w = loadWorker(drop, { '/sos': html('Экстренная помощь'), '/compare-offline.html': fallbackResponse() });
    expect(await (await w.open('/sos'))!.text()).toContain('Экстренная помощь');
  });

  it('запасная страница в прекэше и не показывает размер группы и реквизиты', () => {
    expect(SW).toMatch(/OPTIONAL_URLS = \[[\s\S]*?'\/compare-offline\.html'/);
    expect(FALLBACK).not.toMatch(/Сколько вас|мест хватит|проверен платформой|ИНН/);
    expect(FALLBACK).toContain('SOS · 112');
  });
});
