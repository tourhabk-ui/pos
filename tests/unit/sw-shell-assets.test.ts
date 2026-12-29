/**
 * Прекэш поднимается без сети целиком: HTML вместе со своими файлами.
 *
 * Жалоба владельца 10.11: «PWA ломается без сети». Прекэш клал в память только
 * HTML (`/sos`, `/offline`, главную…), а его стили и скрипты
 * (`/_next/static/<хеш>`) — нет; и обновлялся он лишь при смене sw.js, тогда
 * как сборка меняется на каждом пуше. Без сети страница находилась, а её
 * файлы — нет: без стилей, без кнопок, «Application error» на белом фоне.
 *
 * Сторож судит поведение: sw.js исполняется в песочнице vm с настоящими
 * Response, сеть то отвечает, то обрывается, и проверяется, что отдал воркер.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import sharp from 'sharp';
import { buildMarkFromScripts, shouldAskShellRefresh } from '@/lib/offline/shell-refresh';

const SW = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf-8');
const ORIGIN = 'https://vedarai.ru';
const abs = (u: string) => new URL(u, ORIGIN).href;

type Key = string | { url: string };
const keyUrl = (k: Key) => abs(typeof k === 'string' ? k : k.url);

/** HTML страницы Next: стиль и скрипты тегами, ленивый чанк — в данных RSC. */
function page(build: string, name: string): string {
  return `<!DOCTYPE html><html><head>
<link rel="stylesheet" href="/_next/static/css/app-${build}.css" data-precedence="next"/>
<link rel="preload" href="/_next/static/media/font-${build}.woff2" as="font"/>
</head><body><main>${name}</main>
<script src="/_next/static/chunks/webpack-${build}.js" async=""></script>
<script src="/_next/static/chunks/app/${name}/page-${build}.js" async=""></script>
<script>self.__next_f.push([1,"5:I[\\"123\\",[\\"static/chunks/lazy-${build}.js\\"],\\"Map\\"]"])</script>
<a href="/catalog">каталог</a></body></html>`;
}

interface World {
  online: boolean;
  build: string;
  /** Адреса, которые сеть отвергает 404 при живой связи. */
  broken: Set<string>;
  fetched: string[];
  /** Часы воркера; без них — настоящие. */
  now?: number;
  /** Снимки: отвечать непрозрачно, как переадресация на хранилище. */
  opaquePhotos?: boolean;
  /** Сеть отвечает не сразу: сколько запросов идёт одновременно (19.11). */
  slowMs?: number;
  active?: number;
  maxActive?: number;
  /** Адреса открытых вкладок на момент установки (clients.matchAll); без поля — вкладок нет. */
  windows?: string[];
  /** Таймеры воркера не срабатывают: сеть «не висит», решает только ответ или обрыв. */
  noTimers?: boolean;
}

function net(world: World) {
  const answer = answerOf(world);
  return async (key: Key) => {
    if (!world.slowMs) return answer(key);
    world.active = (world.active ?? 0) + 1;
    world.maxActive = Math.max(world.maxActive ?? 0, world.active);
    try {
      await new Promise((r) => setTimeout(r, world.slowMs));
      return await answer(key);
    } finally {
      world.active -= 1;
    }
  };
}

function answerOf(world: World) {
  return async (key: Key) => {
    const url = keyUrl(key);
    world.fetched.push(url);
    if (!world.online) throw new TypeError('Failed to fetch');
    const path = new URL(url).pathname;
    if (world.broken.has(path)) return new Response('nope', { status: 404 });
    if (path.startsWith('/api/images/')) {
      if (world.opaquePhotos) {
        // Непрозрачный ответ: статус 0, тело не читается.
        const r = new Response(null, { status: 200 });
        Object.defineProperty(r, 'type', { value: 'opaque' });
        Object.defineProperty(r, 'ok', { value: false });
        Object.defineProperty(r, 'status', { value: 0 });
        return r;
      }
      return new Response(`jpeg ${path} ${world.build}`, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (path.startsWith('/_next/static/')) {
      return new Response(`/* ${path} */`, { status: 200, headers: { 'Content-Type': 'application/javascript' } });
    }
    if (path === '/offline-assets.json') {
      return Response.json({ files: [`/_next/static/chunks/map-${world.build}.js`, `/_next/static/css/map-${world.build}.css`, 'https://chuzhoy.example/x.js'] });
    }
    if (/\.[a-z0-9]+$/i.test(path)) return new Response('asset', { status: 200 });
    const name = path === '/' ? 'home' : path.slice(1).replace(/\//g, '-');
    return new Response(page(world.build, name), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  };
}

function loadWorker(world: World) {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const stores = new Map<string, Map<string, Response>>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      match: async (k: Key) => store.get(keyUrl(k))?.clone(),
      put: async (k: Key, res: Response) => { store.delete(keyUrl(k)); store.set(keyUrl(k), res); },
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (k: Key) => store.delete(keyUrl(k)),
    };
  };
  const matchAll = async (k: Key) => {
    for (const store of stores.values()) {
      const hit = store.get(keyUrl(k));
      if (hit) return hit.clone();
    }
    return undefined;
  };
  const posted: unknown[] = [];
  const context = vm.createContext({
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
      location: { origin: ORIGIN },
      registration: { showNotification: async () => undefined },
      clients: { claim: async () => undefined, matchAll: async () => (world.windows ?? []).map((url) => ({ url })), openWindow: async () => undefined },
      skipWaiting: async () => undefined,
    },
    caches: {
      match: matchAll,
      open: async (name: string) => open(name),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetch: (k: Key) => net(world)(k),
    // Повторы ждут 400–800 мс — в тесте ждать незачем.
    setTimeout: (fn: () => void) => { if (!world.noTimers) queueMicrotask(fn); return 0; },
    clearTimeout: () => undefined,
    Response, Headers, URL, atob, Uint8Array, Promise, console, Set, Map,
    Date: { now: () => world.now ?? Date.now() },
  });
  vm.runInContext(SW, context, { filename: 'public/sw.js' });

  const fire = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get(type) ?? []) {
      fn({ ...event, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    }
    await Promise.all(waits);
  };

  return {
    stores,
    posted,
    has: (name: string, path: string) => Boolean(stores.get(name)?.has(abs(path))),
    install: () => fire('install', {}),
    activate: () => fire('activate', {}),
    warmMini: (path: unknown, origin: string = ORIGIN) => fire('message', {
      data: { type: 'WARM_MINI_SHELL', path },
      origin,
      source: { postMessage: (m: unknown) => posted.push(m) },
    }),
    refresh: (build: string) => fire('message', {
      data: { type: 'REFRESH_SHELL', build },
      origin: ORIGIN,
      source: { postMessage: (m: unknown) => posted.push(m) },
    }),
    /** Запрос страницы; ответ — то, что воркер отдал в respondWith. */
    async request(path: string, init: { mode?: string; destination?: string } = {}): Promise<Response | undefined> {
      let answer: Promise<Response> | undefined;
      const waits: Promise<unknown>[] = [];
      const request = {
        method: 'GET', url: abs(path), mode: init.mode ?? 'no-cors', destination: init.destination ?? 'script',
        cache: 'default', headers: new Headers(),
      };
      for (const fn of listeners.get('fetch') ?? []) {
        fn({
          request,
          respondWith: (v: Promise<Response>) => { answer = Promise.resolve(v); },
          waitUntil: (p: Promise<unknown>) => { waits.push(p); },
        });
      }
      const res = answer ? await answer.catch(() => undefined) : undefined;
      // Запись в кэш идёт после ответа (waitUntil) — дождаться её, как браузер.
      while (waits.length) await waits.shift();
      return res;
    },
  };
}

/** Дождаться фоновой записи (cacheIfOk не ждёт её в respondWith). */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('прекэш кладёт страницу вместе с её файлами', () => {
  it('после установки /sos и /offline поднимаются без сети: HTML, стиль, скрипты, ленивый чанк', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    await sw.activate();

    world.online = false;
    for (const name of ['sos', 'offline']) {
      const doc = await sw.request(`/${name}`, { mode: 'navigate', destination: 'document' });
      expect(doc?.status, `/${name} без сети`).toBe(200);
      expect(await doc!.text()).toContain(`<main>${name}</main>`);
      for (const file of [
        '/_next/static/css/app-b1.css',
        '/_next/static/chunks/webpack-b1.js',
        `/_next/static/chunks/app/${name}/page-b1.js`,
        '/_next/static/chunks/lazy-b1.js',
        '/_next/static/media/font-b1.woff2',
      ]) {
        const res = await sw.request(file);
        expect(res?.status, `${file} для /${name} без сети`).toBe(200);
      }
    }
  });

  it('файлы прекэша живут в отдельном кэше и переживают активацию нового воркера', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    await sw.activate();
    expect(sw.has('kh-shell-v1', '/_next/static/chunks/app/sos/page-b1.js')).toBe(true);
    // Посторонний кэш активация убирает, кэш файлов прекэша — нет.
    sw.stores.set('kamchatour-v1', new Map());
    await sw.activate();
    expect(sw.stores.has('kamchatour-v1')).toBe(false);
    expect(sw.stores.has('kh-shell-v1')).toBe(true);
  });

  it('файл не лёг — прежняя целая копия страницы не заменяется полуготовой', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    world.build = 'b2';
    world.broken.add('/_next/static/chunks/app/sos/page-b2.js');
    await sw.refresh('/_next/static/chunks/webpack-b2.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'partial' });

    world.online = false;
    const doc = await sw.request('/sos', { mode: 'navigate', destination: 'document' });
    const html = await doc!.text();
    expect(html, 'в памяти осталась целая страница сборки b1').toContain('page-b1.js');
    expect((await sw.request('/_next/static/chunks/app/sos/page-b1.js'))?.status).toBe(200);
  });
});

it('куска карты в памяти нет — заглушка прозрачна, а не закрашивает карту', async () => {
  const world: World = { online: false, build: 'b1', broken: new Set(), fetched: [] };
  const sw = loadWorker(world);
  const tile = await sw.request('https://tile.openstreetmap.org/8/239/82.png', { destination: 'image' });
  const { data, info } = await sharp(Buffer.from(await tile!.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += info.channels) expect(data[i], 'непрозрачность пикселя').toBe(0);
});

describe('файлы карты, которых нет в HTML', () => {
  const map = (b: string) => [`/_next/static/chunks/map-${b}.js`, `/_next/static/css/map-${b}.css`];

  it('лежат в памяти сразу после установки, хотя карту никто не открывал', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    world.online = false;
    for (const f of map('b1')) expect((await sw.request(f))?.status, f).toBe(200);
    expect(world.fetched.some((u) => u.includes('chuzhoy')), 'чужой адрес из списка не просится').toBe(false);
  });

  it('новая сборка: новые легли и уборку пережили, прежние убраны', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    world.build = 'b2';
    await sw.refresh('/_next/static/chunks/webpack-b2.js');
    for (const f of map('b2')) expect(sw.has('kh-shell-v1', f), f).toBe(true);
    for (const f of map('b1')) expect(sw.has('kh-shell-v1', f), f).toBe(false);
  });

  it('файл карты не лёг — обновление не окончено, прежние на месте', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    world.build = 'b2';
    world.broken.add(map('b2')[0]);
    await sw.refresh('/_next/static/chunks/webpack-b2.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'partial' });
    for (const f of map('b1')) expect(sw.has('kh-shell-v1', f), f).toBe(true);
  });

  it('списка нет посреди выката — страницы легли, а карта докачивается следующим заходом', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(['/offline-assets.json']), fetched: [] };
    const sw = loadWorker(world);
    await sw.refresh('/_next/static/chunks/webpack-b1.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'partial' });
    expect(sw.has('kh-shell-v1', '/_next/static/chunks/app/sos/page-b1.js')).toBe(true);
    world.broken.clear();
    await sw.refresh('/_next/static/chunks/webpack-b1.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'refreshed' });
    for (const f of map('b1')) expect(sw.has('kh-shell-v1', f), f).toBe(true);
  });
});

describe('прекэш не отнимает сеть у открытой страницы (жалоба 19.11)', () => {
  // Восемь «Loading chunk … failed (timeout)» за трое суток, все не с
  // телефона: после выкатки прекэш качал сотни файлов разом, и чанки
  // открытой страницы не дожидались сети.
  const shared = ['/_next/static/css/app-b2.css', '/_next/static/media/font-b2.woff2', '/_next/static/chunks/webpack-b2.js', '/_next/static/chunks/lazy-b2.js'];

  it('установка: не больше трёх запросов разом, общий файл качается один раз', async () => {
    const world: World = { online: true, build: 'b2', broken: new Set(), fetched: [], slowMs: 2 };
    const sw = loadWorker(world);
    await sw.install();
    expect(world.maxActive, 'одновременно в сети').toBeLessThanOrEqual(3);
    expect(world.maxActive, 'очередь не выродилась в одну закачку').toBeGreaterThan(1);
    for (const f of shared) expect(world.fetched.filter((u) => u === abs(f)).length, f).toBe(1);
    // Ничего не потеряно: все страницы и их файлы на месте.
    for (const name of ['sos', 'offline']) {
      expect(sw.has('kh-shell-v1', `/_next/static/chunks/app/${name}/page-b2.js`), name).toBe(true);
    }
    for (const f of shared) expect(sw.has('kh-shell-v1', f), f).toBe(true);
  });

  it('обновление после выкатки — та же очередь; запрос самой страницы её не ждёт', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    await sw.activate();
    world.build = 'b2';
    world.slowMs = 2;
    world.fetched.length = 0;
    const refreshing = sw.refresh('/_next/static/chunks/webpack-b2.js');
    // Чанк открытой страницы просится, пока прекэш перекладывается.
    const own = await sw.request('/_next/static/chunks/own-page-b2.js');
    expect(own?.status).toBe(200);
    const ownAt = world.fetched.indexOf(abs('/_next/static/chunks/own-page-b2.js'));
    expect(ownAt, 'запрос страницы ушёл в сеть, не дожидаясь прекэша').toBeGreaterThanOrEqual(0);
    expect(ownAt, 'и не стоял за сотней фоновых').toBeLessThan(6);
    await refreshing;
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'refreshed' });
    expect(world.maxActive).toBeLessThanOrEqual(4);
    for (const f of shared) expect(world.fetched.filter((u) => u === abs(f)).length, f).toBe(1);
  });
});

describe('прекэш догоняет новую сборку', () => {
  it('новая метка — свежий HTML и файлы, файлы прошлой сборки убраны; та же метка — сеть не трогается', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    await sw.activate();

    world.build = 'b2';
    await sw.refresh('/_next/static/chunks/webpack-b2.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'refreshed' });
    expect(sw.has('kh-shell-v1', '/_next/static/chunks/app/sos/page-b2.js')).toBe(true);
    expect(sw.has('kh-shell-v1', '/_next/static/chunks/app/sos/page-b1.js'), 'файл прошлой сборки').toBe(false);

    world.fetched.length = 0;
    await sw.refresh('/_next/static/chunks/webpack-b2.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'same' });
    expect(world.fetched, 'та же сборка — без сети').toEqual([]);

    world.online = false;
    const doc = await sw.request('/offline', { mode: 'navigate', destination: 'document' });
    expect(await doc!.text()).toContain('page-b2.js');
    expect((await sw.request('/_next/static/chunks/app/offline/page-b2.js'))?.status).toBe(200);
  });

  it('без метки просьба ничего не делает', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.refresh('');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'no-mark' });
    expect(world.fetched).toEqual([]);
  });
});

describe('открытая онлайн карточка сохраняется с ленивыми файлами', () => {
  it('карточка места: чанк карты, который браузер ещё не просил, ложится в память', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    const res = await sw.request('/places/kurilskoe-ozero', { mode: 'navigate', destination: 'document' });
    expect(res?.status).toBe(200);
    await settle();

    world.online = false;
    const doc = await sw.request('/places/kurilskoe-ozero', { mode: 'navigate', destination: 'document' });
    expect(await doc!.text()).toContain('<main>places-kurilskoe-ozero</main>');
    expect((await sw.request('/_next/static/chunks/lazy-b1.js'))?.status, 'ленивый чанк без сети').toBe(200);
    expect((await sw.request('/_next/static/chunks/app/places-kurilskoe-ozero/page-b1.js'))?.status).toBe(200);
  });
});

describe('запасной экран «Связи нет» прекэшируется с повторами', () => {
  it('/offline ложится, даже если первая попытка оборвалась', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    let first = true;
    const realNet = net(world);
    // Первый запрос /offline обрывается, следующие — проходят.
    const wrapped = async (k: Key) => {
      if (first && new URL(keyUrl(k)).pathname === '/offline') { first = false; throw new TypeError('blink'); }
      return realNet(k);
    };
    // Подменить сеть внутри песочницы нельзя после загрузки, поэтому
    // проверяем на отдельном воркере с оборванной первой попыткой.
    const listeners = new Map<string, Array<(e: unknown) => void>>();
    const store = new Map<string, Response>();
    const cacheApi = {
      match: async (k: Key) => store.get(keyUrl(k))?.clone(),
      put: async (k: Key, r: Response) => { store.set(keyUrl(k), r); },
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (k: Key) => store.delete(keyUrl(k)),
    };
    const ctx = vm.createContext({
      self: {
        addEventListener: (t: string, fn: (e: unknown) => void) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
        location: { origin: ORIGIN }, registration: {}, clients: { claim: async () => undefined },
        skipWaiting: async () => undefined,
      },
      caches: { match: cacheApi.match, open: async () => cacheApi, keys: async () => [], delete: async () => true },
      fetch: wrapped,
      setTimeout: (fn: () => void) => { queueMicrotask(fn); return 0; },
      clearTimeout: () => undefined,
      Response, Headers, URL, atob, Uint8Array, Promise, console, Set, Map,
    });
    vm.runInContext(SW, ctx);
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners.get('install') ?? []) fn({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(first).toBe(false);
    expect(store.has(abs('/offline')), '/offline после обрыва первой попытки').toBe(true);
  });
});

describe('метка сборки страницы', () => {
  it('берётся из адреса webpack-рантайма', () => {
    expect(buildMarkFromScripts([
      'https://vedarai.ru/_next/static/chunks/main-app-1a2b.js',
      'https://vedarai.ru/_next/static/chunks/webpack-9f8e7d.js',
    ])).toBe('/_next/static/chunks/webpack-9f8e7d.js');
    expect(buildMarkFromScripts(['/_next/static/chunks/main-app-1a2b.js'])).toBeNull();
    expect(buildMarkFromScripts([])).toBeNull();
  });

  it('без связи и в режиме экономии трафика просьбы нет', () => {
    expect(shouldAskShellRefresh({ onLine: true })).toBe(true);
    expect(shouldAskShellRefresh({ onLine: false })).toBe(false);
    expect(shouldAskShellRefresh({ onLine: true, connection: { saveData: true } })).toBe(false);
  });
});

describe('снимки открытых карточек лежат офлайн', () => {
  const photo = (n: number) => `/api/images/route/place-${n}?card=1`;
  const img = { destination: 'image' };

  it('снимок, показанный онлайн, отдаётся без сети', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    expect((await sw.request(photo(1), img))?.status).toBe(200);
    world.online = false;
    const res = await sw.request(photo(1), img);
    expect(res?.status, 'снимок без сети').toBe(200);
    expect(await res!.text()).toContain('place-1');
  });

  it('переадресация на хранилище (непрозрачный ответ) тоже кладётся', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], opaquePhotos: true };
    const sw = loadWorker(world);
    await sw.request(photo(2), img);
    world.online = false;
    const res = await sw.request(photo(2), img);
    expect(sw.stores.get('kh-photos-v1')?.has(abs(photo(2))), 'непрозрачный снимок в кэше').toBe(true);
    expect(res, 'непрозрачный снимок без сети').toBeDefined();
  });

  it('ошибка сервера не кладётся', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(['/api/images/route/place-3']), fetched: [] };
    const sw = loadWorker(world);
    await sw.request(photo(3), img);
    expect(sw.stores.get('kh-photos-v1')?.has(abs(photo(3))) ?? false).toBe(false);
  });

  it('лимит числом: сверх 80 уходят старейшие', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], now: 1_000 };
    const sw = loadWorker(world);
    for (let i = 0; i < 85; i++) { world.now = 1_000 + i; await sw.request(photo(100 + i), img); }
    const kept = [...(sw.stores.get('kh-photos-v1')?.keys() ?? [])].filter((u) => u.includes('/api/images/'));
    expect(kept.length).toBe(80);
    expect(kept.some((u) => u.includes('place-100?'))).toBe(false);
    expect(kept.some((u) => u.includes('place-184?'))).toBe(true);
  });

  it('лимит сроком: копия старше 30 дней убирается при следующей записи', async () => {
    const day = 24 * 60 * 60 * 1000;
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], now: 0 };
    const sw = loadWorker(world);
    await sw.request(photo(5), img);
    world.now = 31 * day;
    await sw.request(photo(6), img);
    const store = sw.stores.get('kh-photos-v1')!;
    expect(store.has(abs(photo(5))), 'просроченный снимок').toBe(false);
    expect(store.has(abs(photo(6)))).toBe(true);
  });

  it('свежая копия не ходит в сеть; без сети старая копия лучше пустой рамки', async () => {
    const day = 24 * 60 * 60 * 1000;
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], now: 0 };
    const sw = loadWorker(world);
    await sw.request(photo(7), img);
    world.fetched.length = 0;
    world.now = day;
    await sw.request(photo(7), img);
    expect(world.fetched, 'свежая копия').toEqual([]);
    world.now = 40 * day;
    world.online = false;
    expect((await sw.request(photo(7), img))?.status, 'старая копия без сети').toBe(200);
  });

  it('снимки переживают активацию нового воркера', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.request(photo(8), img);
    await sw.activate();
    expect(sw.stores.get('kh-photos-v1')?.has(abs(photo(8)))).toBe(true);
  });
});


describe('мини-приложение /m: вариант «б» — без прекэша, /m в кэше на ходу', () => {
  const nav = { mode: 'navigate', destination: 'document' };
  const MINI = `${ORIGIN}/m`;

  it('первый заход на /m: прекэш сайта не качается (ни страниц, ни статики), SOS сайта не трогается', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [`${MINI}`], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    await sw.activate();
    expect(world.fetched, 'установка на /m не делает ни одного запроса').toEqual([]);
    expect(sw.stores.has('kh-shell-v1')).toBe(false);
    for (const path of ['/sos', '/emergency', '/offline', '/']) expect(sw.has('kamchatour-v36', path), path).toBe(false);
  });

  it('вкладки на /m/…: тоже без прекэша; хоть одна вкладка вне /m — прекэш как раньше', async () => {
    const onlyMini: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [`${MINI}/trip`, `${MINI}/sos`] };
    await loadWorker(onlyMini).install();
    expect(onlyMini.fetched).toEqual([]);

    const mixed: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [`${MINI}`, `${ORIGIN}/catalog`] };
    const sw = loadWorker(mixed);
    await sw.install();
    expect(sw.has('kamchatour-v36', '/sos')).toBe(true);
    expect(sw.has('kamchatour-v36', '/offline')).toBe(true);
  });

  it('вкладок нет (как у обычной установки сайта) — прекэш прежний', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [] };
    const sw = loadWorker(world);
    await sw.install();
    expect(sw.has('kamchatour-v36', '/sos')).toBe(true);
    expect(sw.has('kamchatour-v36', '/emergency')).toBe(true);
    expect(sw.has('kh-shell-v1', '/_next/static/chunks/app/sos/page-b1.js')).toBe(true);
  });

  it('после /m-установки заход на страницу сайта догоняет прекэш (метки сборки ещё нет)', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI] };
    const sw = loadWorker(world);
    await sw.install();
    expect(sw.has('kamchatour-v36', '/sos')).toBe(false);
    await sw.refresh('/_next/static/chunks/webpack-b1.js');
    expect(sw.posted).toContainEqual({ type: 'SHELL_REFRESHED', status: 'refreshed' });
    expect(sw.has('kamchatour-v36', '/sos')).toBe(true);
    expect(sw.has('kamchatour-v36', '/offline')).toBe(true);
  });

  it('/m онлайн — сеть первой, свежая страница ложится в кэш, туда же экран «Нет связи» и SOS /m', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    const res = await sw.request('/m', nav);
    expect(res?.status).toBe(200);
    expect(await res!.text()).toContain('<main>m</main>');
    await settle();
    expect(sw.has('kamchatour-v36', '/m')).toBe(true);
    expect(sw.has('kamchatour-v36', '/m/offline')).toBe(true);
    expect(sw.has('kamchatour-v36', '/m/sos')).toBe(true);
    // Из сайта докладывается только простой экран SOS /emergency (разбор Эскиза 11.12).
    expect(sw.has('kamchatour-v36', '/emergency')).toBe(true);
    const siteFetched = world.fetched.filter((u) => !new URL(u).pathname.startsWith('/m') && !new URL(u).pathname.startsWith('/_next/static/'));
    expect([...new Set(siteFetched.map((u) => new URL(u).pathname))]).toEqual(['/emergency']);
  });

  it('сеть первой: свежий /m побеждает копию прошлой сборки', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    await sw.request('/m', nav);
    await settle();
    world.build = 'b2';
    const fresh = await sw.request('/m', nav);
    expect(await fresh!.text()).toContain('page-b2.js');
    await settle();
    // и в кэше теперь свежая
    world.online = false;
    const offline = await sw.request('/m', nav);
    expect(await offline!.text()).toContain('page-b2.js');
  });

  it('/m без сети: копия страницы; страницы без копии — экран «Нет связи» /m, а не пустота', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    await sw.request('/m', nav);
    await settle();
    world.online = false;
    const own = await sw.request('/m', nav);
    expect(own?.status).toBe(200);
    expect(await own!.text()).toContain('<main>m</main>');
    const noCopy = await sw.request('/m/solo', nav);
    expect(noCopy?.status).toBe(200);
    expect(await noCopy!.text()).toContain('<main>m-offline</main>');
  });

  it('/m без сети и без единой копии — запасной «Связи нет» сайта или честный 503, не ошибка воркера', async () => {
    const world: World = { online: false, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    const res = await sw.request('/m', nav);
    expect(res).toBeDefined();
    expect(res!.status).toBe(503);
  });

  it('ваучер и кабинеты не кладутся в кэш; ошибка сервера и редирект тоже', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(['/m/solo']), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    for (const path of ['/m/voucher', '/m/cabinet', '/m/route/55cb0779-4e54-4a2b-9f8d-d84828274a0f', '/m/solo']) {
      await sw.request(path, nav);
    }
    await settle();
    for (const path of ['/m/voucher', '/m/cabinet', '/m/route/55cb0779-4e54-4a2b-9f8d-d84828274a0f', '/m/solo']) {
      expect(sw.has('kamchatour-v36', path), path).toBe(false);
    }
  });

  it('остальной сайт этой веткой не обслуживается: /mapx и /sos идут прежним путём', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    world.online = false;
    const sos = await sw.request('/sos', nav);
    expect(await sos!.text()).toContain('<main>sos</main>');
    const other = await sw.request('/mapx', nav);
    // без копии — экран SOS сайта (28.12), а не /m/offline
    expect(other!.headers.get('Location')).toBe('https://vedarai.ru/sos#from=%2Fmapx');
  });

  it('список прогрева /m: «Нет связи», SOS /m и /emergency — без ваучера, кабинетов и /m/route', () => {
    const list = SW.match(/const MINI_WARM_PAGES = \[([^\]]*)\]/);
    expect(list).not.toBeNull();
    const pages = [...list![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(pages).toEqual(['/m/offline', '/m/sos', '/emergency']);
  });

  it('первая сессия: WARM_MINI_SHELL после register кладёт текущий экран, /m/offline, /m/sos и /emergency — без сети они открываются', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    await sw.warmMini('/m/trip');
    await settle();
    for (const path of ['/m/trip', '/m/offline', '/m/sos', '/emergency']) {
      expect(sw.has('kamchatour-v36', path), path).toBe(true);
    }
    // файлы страницы тоже легли
    expect(sw.has('kamchatour-v36', '/_next/static/css/app-b1.css')).toBe(true);
    world.online = false;
    expect(await (await sw.request('/m/trip', nav))!.text()).toContain('<main>m-trip</main>');
    expect(await (await sw.request('/m/sos', nav))!.text()).toContain('<main>m-sos</main>');
    const em = await sw.request('/emergency', nav);
    expect(em!.status).toBe(200);
    expect(await em!.text()).toContain('<main>emergency</main>');
  });

  it('WARM_MINI_SHELL не кладёт ваучер, кабинеты, /m/route и чужие пути — только экраны-оболочки и список прогрева', async () => {
    const world: World = { online: true, build: 'b1', broken: new Set(), fetched: [], windows: [MINI], noTimers: true };
    const sw = loadWorker(world);
    await sw.install();
    for (const path of ['/m/voucher', '/m/cabinet', '/m/route/55cb0779-4e54-4a2b-9f8d-d84828274a0f', '/hub/operator', '/api/miniapp/my-trip', 42, null]) {
      await sw.warmMini(path);
    }
    await sw.warmMini('/m', 'https://evil.example');
    await settle();
    const cached = [...(sw.stores.get('kamchatour-v36')?.keys() ?? [])].map((u) => new URL(u).pathname);
    for (const path of ['/m/voucher', '/m/cabinet', '/m/route/55cb0779-4e54-4a2b-9f8d-d84828274a0f', '/hub/operator', '/api/miniapp/my-trip', '/m']) {
      expect(cached, path).not.toContain(path);
    }
    expect(cached.filter((p) => !p.startsWith('/_next/static/')).sort()).toEqual(['/emergency', '/m/offline', '/m/sos']);
  });

  it('в install прекэш пропускается только по вкладкам /m — другого условия нет', () => {
    const install = SW.slice(SW.indexOf("addEventListener('install'"), SW.indexOf('function isMiniappPath'));
    expect(install).toMatch(/openedOnlyInMiniapp\(\)/);
    expect(install).toMatch(/if \(!\(await openedOnlyInMiniapp\(\)\)\) await precacheShell\(\);/);
    // SOS-прекэш сайта по-прежнему в списках CRITICAL_URLS
    expect(SW).toMatch(/CRITICAL_URLS = \[\s*'\/emergency'/);
  });
});
