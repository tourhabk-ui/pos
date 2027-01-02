/**
 * Приложение без сети: разделы открываются из памяти, а обрыв — не «Связи нет».
 *
 * Слово владельца 28.12: «pwa должно работать без сети». Перепись того дня на
 * живом сайте: каталог, места, маршруты, сводка, погода, статьи без сети
 * показывали «Связи нет», даже открытые минуту назад; тот же экран человек
 * видел при живом 4G, когда запрос оборвался.
 *
 * sw.js исполняется в песочнице vm: судится, что получил respondWith, что легло
 * в кэш и сколько раз воркер ходил в сеть.
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { pageBehindSos } from '@/lib/offline/page-behind-sos';

const ROOT = process.cwd();
const SW = readFileSync(join(ROOT, 'public/sw.js'), 'utf-8');
const ORIGIN = 'https://vedarai.ru';
const abs = (u: string) => new URL(u, ORIGIN).href;

type Key = string | { url: string };
const keyUrl = (k: Key) => abs(typeof k === 'string' ? k : k.url);

interface World {
  /** Ответ сети на адрес; бросает — обрыв. */
  net: (path: string, attempt: number) => Response | Promise<Response>;
  onLine?: boolean;
  saveData?: boolean;
  stored?: Record<string, Response>;
}

const html = (text: string, headers: Record<string, string> = {}) =>
  new Response(`<!DOCTYPE html><html><body>${text}</body></html>`, { status: 200, headers: { 'Content-Type': 'text/html', ...headers } });
const drop = (): never => { throw new TypeError('Failed to fetch'); };
const hang = () => new Promise<Response>(() => undefined);

function loadWorker(world: World) {
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const stored = new Map(Object.entries(world.stored ?? {}).map(([k, v]) => [abs(k), v]));
  const fetched: string[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const cache = {
    match: async (k: Key) => stored.get(keyUrl(k))?.clone(),
    put: async (k: Key, res: Response) => { stored.delete(keyUrl(k)); stored.set(keyUrl(k), res); },
    keys: async () => [...stored.keys()].map((url) => ({ url })),
    delete: async (k: Key) => stored.delete(keyUrl(k)),
  };
  const siteImages = new Map<string, Response>();
  const imageCache = {
    put: async (k: Key, res: Response) => { siteImages.delete(keyUrl(k)); siteImages.set(keyUrl(k), res); },
    keys: async () => [...siteImages.keys()].map((url) => ({ url })),
    delete: async (k: Key) => siteImages.delete(keyUrl(k)),
  };
  const context = vm.createContext({
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, [...(listeners.get(type) ?? []), fn]);
      },
      location: { origin: ORIGIN },
      navigator: world.onLine === undefined ? undefined : { get onLine() { return world.onLine; }, connection: { saveData: world.saveData ?? false } },
      clients: { matchAll: async () => [] },
    },
    caches: {
      match: async (k: Key) => (await cache.match(k)) ?? siteImages.get(keyUrl(k))?.clone(),
      open: async (name: string) => (name.startsWith('kh-site-images') ? imageCache : cache),
      keys: async () => [], delete: async () => true,
    },
    fetch: async (k: Key) => {
      const path = keyUrl(k).slice(ORIGIN.length);
      fetched.push(path);
      return world.net(path, fetched.filter((p) => p === path).length);
    },
    setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => undefined,
    Response, Request, Headers, URL, atob, Uint8Array, Promise, console, Set, Map, Date,
  });
  vm.runInContext(SW, context, { filename: 'public/sw.js' });

  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
  /** Сработать таймерам не длиннее срока. */
  const passTime = async (ms: number) => {
    for (const t of timers.splice(0)) { if (t.ms <= ms) t.fn(); else timers.push(t); }
    await settle();
  };
  const ask = (path: string, init: { mode: string; destination: string; headers?: Record<string, string>; clientId?: string }) => {
    const state: { value?: Response } = {};
    const waits: Promise<unknown>[] = [];
    const request = { method: 'GET', url: abs(path), mode: init.mode, destination: init.destination, cache: 'default', headers: new Headers(init.headers) };
    for (const fn of listeners.get('fetch') ?? []) {
      fn({
        request,
        resultingClientId: init.clientId ?? '',
        respondWith: (v: Promise<Response>) => { void Promise.resolve(v).then((r) => { state.value = r; }, () => undefined); },
        waitUntil: (p: Promise<unknown>) => { waits.push(p); },
      });
    }
    return { state, waits };
  };
  return {
    stored, siteImages, fetched, settle, passTime,
    has: (path: string) => stored.has(abs(path)),
    /** Переход документом. */
    open: async (path: string, clientId?: string) => {
      const { state } = ask(path, { mode: 'navigate', destination: 'document', clientId });
      await settle();
      return state;
    },
    goOffline: () => { world.onLine = false; },
    /** Страница во вставке (iframe). */
    embed: async (path: string) => {
      const { state } = ask(path, { mode: 'navigate', destination: 'iframe' });
      await settle();
      return state;
    },
    /** Переход внутри приложения: роутер Next просит данные, а не документ. */
    softNavigate: async (path: string, headers: Record<string, string> = {}) => {
      const { state, waits } = ask(`${path}${path.includes('?') ? '&' : '?'}_rsc=1a2b`, { mode: 'cors', destination: '', headers: { RSC: '1', ...headers } });
      await settle();
      await Promise.all(waits);
      return state;
    },
    /** Страница называет воркеру то, что открыли до него. */
    openedBefore: async (pages: unknown, assets: unknown = []) => {
      const waits: Promise<unknown>[] = [];
      for (const fn of listeners.get('message') ?? []) {
        fn({ data: { type: 'WARM_PAGES', pages, assets }, origin: ORIGIN, source: null, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
      }
      await Promise.all(waits);
    },
    image: async (path: string) => {
      const { state } = ask(path, { mode: 'no-cors', destination: 'image' });
      await settle();
      return state;
    },
    pageCopyAsk: (clientId: string) => {
      const answers: unknown[] = [];
      for (const fn of listeners.get('message') ?? []) {
        fn({ data: { type: 'PAGE_COPY_ASK' }, origin: ORIGIN, source: { id: clientId, postMessage: () => undefined }, ports: [{ postMessage: (m: unknown) => answers.push(m) }] });
      }
      return answers[0];
    },
  };
}

const body = async (state: { value?: Response }) => {
  expect(state.value, 'воркер ещё не ответил').toBeInstanceOf(Response);
  return state.value!.clone().text();
};

/** Страницы, которые открывают из меню и нижней навигации, и образцы карточек. */
const PUBLIC = [
  '/catalog', '/kuzmich', '/places', '/routes', '/safety', '/svodka', '/weather', '/register', '/fish',
  '/articles', '/articles/zhivotnye', '/kamchatka-v-noyabre', '/weather/elizovo', '/transfers', '/car-rental',
  '/operators', '/accommodations/kutkha',
];

/** Личное, формы и адреса с ключом: в память телефона не кладутся. */
const PRIVATE = [
  '/profile', '/planner', '/hub/operator', '/wishlist', '/request-status?key=abc', '/partner-consent?token=abc',
  '/confirm?token=abc', '/booking-success/1', '/briefing/abc', '/auth/login', '/operators/join', '/transfers/some/review',
  '/trip-request/1', '/seat-request/answer/1',
];

describe('«Поделиться» без связи (#5023)', () => {
  it('пост с текстом в адресе открывает копию /share, а не экран SOS, и в память с текстом не ложится', async () => {
    const off = loadWorker({ net: drop, onLine: false, stored: { '/share': html('передаю'), '/emergency': html('sos') } });
    const { value } = await off.open('/share?title=&text=%D0%9F%D0%BE%D1%81%D1%82');
    expect(await value!.text()).toContain('передаю');
    const on = loadWorker({ net: () => html('свежая'), onLine: true });
    await on.open('/share?title=&text=%D0%9F%D0%BE%D1%81%D1%82');
    expect([...on.stored.keys()].filter((u) => u.includes('text='))).toEqual([]);
  });
});

describe('открытое при связи открывается без сети', () => {
  for (const path of PUBLIC) {
    it(`${path}: копия ложится в память и отдаётся без сети`, async () => {
      let online = true;
      const worker = loadWorker({ net: () => (online ? html('страница') : drop()), onLine: false });
      await worker.open(path);
      expect(worker.has(path)).toBe(true);
      online = false;
      expect(await body(await worker.open(path))).toContain('страница');
    });
  }

  it('полевая форма обновляется в памяти при каждом заходе, а чужой хост воркер не трогает', async () => {
    const worker = loadWorker({ net: () => html('новая форма'), onLine: true, stored: { '/field-check': html('старая') } });
    await worker.open('/field-check');
    expect(await worker.stored.get(abs('/field-check'))!.text()).toContain('новая форма');
    expect((await worker.open('https://s3.example.org/file.pmtiles')).value).toBeUndefined();
  });

  /** Файлы страниц, как их называет сборка Next: папки-группы, параметры, вложенность. */
  const chunkOf = (page: string) => `/_next/static/chunks/${page.replace(/\/page\.tsx$/, '/page-abc123.js')}`;
  const pageFiles = readdirSync(join(ROOT, 'app'), { recursive: true })
    .map((f) => `app/${String(f)}`).filter((f) => f.endsWith('/page.tsx') && !/^app\/(hub|zh|en)\//.test(f));

  it('файл самой страницы сохраняется вместе с ней, в какой бы папке он ни лежал', async () => {
    expect(pageFiles.some((f) => f.includes('(list)')), 'в app/ не осталось папок-групп').toBe(true);
    for (const file of pageFiles) {
      const src = chunkOf(file);
      const worker = loadWorker({ net: (p) => (p.startsWith('/_next/') ? new Response('js') : html(`<script src="${src}"></script>`)), onLine: true });
      await worker.softNavigate('/catalog');
      expect(worker.has(src), `${src}: без сети страница поднимется без своего кода`).toBe(true);
    }
  });

  for (const path of PRIVATE) {
    it(`${path}: не сохраняется ни переходом документом, ни внутри приложения`, async () => {
      const worker = loadWorker({ net: () => html('личное'), onLine: true });
      await worker.open(path);
      await worker.softNavigate(path);
      expect([...worker.stored.keys()]).toEqual([]);
    });
  }

  it('сохранённых страниц не больше сорока; вкладки прекэша уборка не трогает', async () => {
    const stored: Record<string, Response> = { '/catalog': html('каталог') };
    for (let i = 0; i < 40; i++) stored[`/articles/a-${i}`] = html(String(i));
    const worker = loadWorker({ net: () => html('новая'), stored, onLine: true });
    await worker.open('/articles/novaya');
    expect(worker.has('/articles/novaya')).toBe(true);
    expect(worker.has('/articles/a-0')).toBe(false);
    expect(worker.has('/articles/a-1')).toBe(true);
    expect(worker.has('/catalog')).toBe(true);
  });
});

describe('переход внутри приложения тоже оставляет копию', () => {
  for (const path of ['/catalog', '/places/kurilskoe-ozero', '/catalog/tours/122', '/routes/visitkamchatka-death-valley', '/articles/zhivotnye']) {
    it(`${path}: роутер просил данные — документ доложен в память`, async () => {
      const worker = loadWorker({ net: () => html('страница'), onLine: true });
      await worker.softNavigate(path);
      expect(worker.has(path)).toBe(true);
      expect([...worker.stored.keys()].some((k) => k.includes('_rsc'))).toBe(false);
    });
  }

  it('предзагрузка ссылок на экране — не переход: ничего не качается', async () => {
    const worker = loadWorker({ net: () => html('страница'), onLine: true });
    await worker.softNavigate('/places/kurilskoe-ozero', { 'next-router-prefetch': '1' });
    expect(worker.stored.size).toBe(0);
    expect(worker.fetched).toHaveLength(1);
  });

  it('в режиме экономии трафика второй раз не качаем', async () => {
    const worker = loadWorker({ net: () => html('страница'), onLine: true, saveData: true });
    await worker.softNavigate('/catalog');
    expect(worker.fetched).toHaveLength(1);
  });

  it('свежая копия не перекачивается, вчерашняя — обновляется', async () => {
    const ago = (ms: number) => ({ Date: new Date(Date.now() - ms).toUTCString() });
    const fresh = loadWorker({ net: () => html('новая'), onLine: true, stored: { '/catalog': html('копия', ago(60_000)) } });
    await fresh.softNavigate('/catalog');
    expect(await fresh.stored.get(abs('/catalog'))!.text()).toContain('копия');
    const old = loadWorker({ net: () => html('новая'), onLine: true, stored: { '/catalog': html('копия', ago(24 * 3600_000)) } });
    await old.softNavigate('/catalog');
    expect(await old.stored.get(abs('/catalog'))!.text()).toContain('новая');
  });

  it('ответ с переадресацией не кладётся: браузер не примет его на переход', async () => {
    const redirected = () => { const r = html('чужая'); Object.defineProperty(r, 'redirected', { value: true }); return r; };
    const worker = loadWorker({ net: redirected, onLine: true });
    await worker.softNavigate('/tours/korotkaya-ssylka');
    expect(worker.stored.size).toBe(0);
  });
});

describe('первый визит: открытое, пока воркер ставился, тоже остаётся в памяти (#5121)', () => {
  for (const path of ['/places/kurilskoe-ozero', '/routes/visitkamchatka-death-valley', '/weather', '/catalog/tours/122']) {
    it(`${path}: копия легла вместе с файлами страницы и открывается без сети`, async () => {
      let online = true;
      const js = '/_next/static/chunks/app/page-abc.js';
      const worker = loadWorker({ net: (p) => (online ? (p === js ? new Response('js') : html(`страница<script src="${js}"></script>`)) : drop()), onLine: false });
      await worker.openedBefore([abs(path)]);
      expect(worker.has(js)).toBe(true);
      online = false;
      expect(await body(await worker.open(path))).toContain('страница');
    });
  }

  it('пришли из поиска с меткой: копия лежит без неё и открывается по обоим адресам', async () => {
    let online = true;
    const worker = loadWorker({ net: () => (online ? html('страница') : drop()), onLine: false });
    await worker.openedBefore([abs('/svodka?ysclid=m1&utm_source=ya')]);
    expect([...worker.stored.keys()]).toEqual([abs('/svodka')]);
    online = false;
    for (const url of ['/svodka', '/svodka?ysclid=m1&utm_source=ya']) expect(await body(await worker.open(url)), url).toContain('страница');
  });

  it('фильтр меткой не считается: копия без него за отфильтрованную не выдаётся', async () => {
    const worker = loadWorker({ net: drop, onLine: false, stored: { '/routes': html('копия маршрутов'), '/offline': html('Связи нет') } });
    expect(await body(await worker.open('/routes?difficulty=easy&utm_source=ya'))).toContain('Связи нет');
  });

  it('личное, чужое и мусор не сохраняются и не запрашиваются', async () => {
    const worker = loadWorker({ net: () => html('личное'), onLine: true });
    await worker.openedBefore([...PRIVATE.map(abs), 'https://example.org/places/x', 'http://[', 5, null], [abs('/images/a.webp')]);
    await worker.openedBefore('не список');
    expect(worker.fetched).toEqual([]);
    expect(worker.stored.size + worker.siteImages.size).toBe(0);
  });

  it('снимки и данные карточки ложатся рядом; чужие и прочие адреса — нет', async () => {
    const worker = loadWorker({ net: (p) => (p.startsWith('/places/') ? html('страница') : new Response('байты')), onLine: true });
    await worker.openedBefore([abs('/places/kurilskoe-ozero')], [
      abs('/images/a.webp'), abs('/api/images/7'), abs('/api/places/kurilskoe-ozero'), abs('/api/auth/me'), 'https://example.org/x.jpg',
    ]);
    expect(worker.siteImages.has(abs('/images/a.webp'))).toBe(true);
    expect(worker.has('/api/images/7')).toBe(true);
    expect(worker.has('/api/places/kurilskoe-ozero')).toBe(true);
    expect(worker.fetched.some((p) => p.includes('/api/auth/') || p.includes('x.jpg'))).toBe(false);
  });

  it('одна страница не пришла — другая всё равно сохранена; экономия трафика — ничего не качаем', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const worker = loadWorker({ net: (p) => (p === '/places/a' ? drop() : html('страница')), onLine: true });
    await worker.openedBefore([abs('/places/a'), abs('/places/b')]);
    expect([worker.has('/places/a'), worker.has('/places/b')]).toEqual([false, true]);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
    const thrifty = loadWorker({ net: () => html('страница'), onLine: true, saveData: true });
    await thrifty.openedBefore([abs('/places/b')], [abs('/images/a.webp')]);
    expect(thrifty.fetched).toEqual([]);
  });
});

it('каталог с фильтром в адресе открывается из копии каталога; «Маршруты» с фильтром — нет: их считает сервер', async () => {
  const stored = { '/catalog': html('копия каталога'), '/routes': html('копия маршрутов'), '/offline': html('Связи нет') };
  const worker = loadWorker({ net: drop, onLine: false, stored });
  expect(await body(await worker.open('/catalog?activity=fishing'))).toContain('копия каталога');
  expect(await body(await worker.open('/routes?difficulty=easy'))).toContain('Связи нет');
});

it('снимок и значок с сохранённой страницы видны без сети; html вместо картинки не отдаётся', async () => {
  let online = true;
  const worker = loadWorker({ net: () => (online ? new Response('webp') : drop()), onLine: false, stored: { '/images/brand/bear-64.webp': new Response('медведь'), '/offline': html('Связи нет') } });
  await worker.image('/images/activities/fishing.webp');
  online = false;
  expect(await body(await worker.image('/images/activities/fishing.webp'))).toBe('webp');
  expect(await body(await worker.image('/images/brand/bear-64.webp'))).toBe('медведь');
  expect((await worker.image('/images/ne-videl.webp')).value).toBeUndefined();
});

it('снимков сайта не больше восьмидесяти, и снимки мест они не вытесняют', async () => {
  const worker = loadWorker({ net: () => new Response('webp'), onLine: true });
  for (let i = 0; i < 82; i++) await worker.image(`/images/tours/t-${i}.webp`);
  expect(worker.siteImages.size).toBe(80);
  expect(worker.siteImages.has(abs('/images/tours/t-0.webp'))).toBe(false);
  expect(worker.stored.size, 'снимок сайта лёг в чужой кэш').toBe(0);
});

it('перебор фильтров памяти не занимает: адрес с параметрами не сохраняется', async () => {
  const worker = loadWorker({ net: () => html('страница'), onLine: true });
  await worker.open('/catalog?activity=fishing');
  await worker.softNavigate('/routes?difficulty=easy');
  await worker.softNavigate('/catalog?q=a');
  expect([...worker.stored.keys()]).toEqual([]);
});

describe('запрос оборвался', () => {
  const screens = () => ({ '/offline': html('Связи нет'), '/offline/not-loaded': html('Страница не загрузилась') });

  it('сеть на устройстве есть: повтор, и страница открылась', async () => {
    const worker = loadWorker({ net: (_p, attempt) => (attempt === 1 ? drop() : html('каталог')), onLine: true, stored: screens() });
    const state = await worker.open('/catalog');
    expect(state.value, 'ответ отдан до повтора').toBeUndefined();
    await worker.passTime(1000);
    expect(await body(state)).toContain('каталог');
    expect(worker.fetched).toEqual(['/catalog', '/catalog']);
    expect(worker.has('/catalog'), 'страница, пришедшая со второго раза, не сохранена').toBe(true);
  });

  it('не вышло и второй раз — «Страница не загрузилась», а не «Связи нет»', async () => {
    const worker = loadWorker({ net: drop, onLine: true, stored: screens() });
    const state = await worker.open('/profile');
    await worker.passTime(1000);
    expect(await body(state)).toContain('Страница не загрузилась');
    expect(worker.fetched).toEqual(['/profile', '/profile']);
  });

  it('сети на устройстве нет, экрана SOS в памяти нет — «Связи нет» сразу, без повтора', async () => {
    const worker = loadWorker({ net: drop, onLine: false, stored: screens() });
    expect(await body(await worker.open('/profile'))).toContain('Связи нет');
    expect(worker.fetched).toHaveLength(1);
  });

  it('сети нет, экран SOS в памяти — открывается он и помнит, куда человек шёл', async () => {
    const worker = loadWorker({ net: drop, onLine: false, stored: { ...screens(), '/sos': html('Экстренная помощь') } });
    const to = (await worker.open('/hub/operator?tab=1')).value!;
    expect(to.status).toBe(302);
    const target = new URL(to.headers.get('Location')!);
    expect(target.origin + target.pathname + target.search, 'адрес страницы ушёл бы на сервер').toBe(`${ORIGIN}/sos`);
    expect(pageBehindSos(target.hash)).toBe('/hub/operator?tab=1');
    expect(await body(await worker.open('/sos'))).toContain('Экстренная помощь');
  });

  it('сеть пропала за время повтора — тоже экран SOS', async () => {
    const world: World = { net: drop, onLine: true, stored: { ...screens(), '/sos': html('Экстренная помощь') } };
    const worker = loadWorker(world);
    const state = await worker.open('/profile');
    worker.goOffline();
    await worker.passTime(1000);
    expect(state.value?.headers.get('Location')).toBe(`${ORIGIN}/sos#from=%2Fprofile`);
  });

  it('на экран SOS не переводят: своя копия страницы, эстафета SOS, вставка в чужую страницу, данные роутера', async () => {
    const stored = { ...screens(), '/sos': html('Экстренная помощь'), '/catalog': html('копия каталога') };
    const worker = loadWorker({ net: drop, onLine: false, stored });
    expect(await body(await worker.open('/catalog'))).toContain('копия каталога');
    expect(await body(await worker.open('/sos/relay'))).toContain('Связи нет');
    expect(await body(await worker.embed('/profile'))).toContain('Связи нет');
    expect((await worker.softNavigate('/profile')).value?.status).toBe(503);
  });

  it('есть копия — она отдаётся сразу, повтора не ждут', async () => {
    const worker = loadWorker({ net: drop, onLine: true, stored: { ...screens(), '/catalog': html('копия каталога') } });
    expect(await body(await worker.open('/catalog'))).toContain('копия каталога');
    expect(worker.fetched).toHaveLength(1);
  });

  it('экрана «не загрузилась» в памяти нет — отдаётся «Связи нет» с номерами, а не пустота', async () => {
    const worker = loadWorker({ net: drop, onLine: true, stored: { '/offline': html('Связи нет') } });
    const state = await worker.open('/profile');
    await worker.passTime(1000);
    expect(await body(state)).toContain('Связи нет');
  });
});

describe('SOS при обрыве', () => {
  it('кнопка SOS: данные перехода оборвались — отказ сразу, документ — из копии сразу', async () => {
    const worker = loadWorker({ net: drop, onLine: true, stored: { '/sos': html('Экстренная помощь') } });
    expect((await worker.softNavigate('/sos')).value?.status).toBe(503);
    expect(await body(await worker.open('/sos'))).toContain('Экстренная помощь');
  });

  it('своей копии нет — простой экран SOS, а не «Страница не загрузилась»', async () => {
    const worker = loadWorker({ net: drop, onLine: true, stored: { '/emergency': html('112 и координаты'), '/offline/not-loaded': html('Страница не загрузилась') } });
    expect(await body(await worker.open('/sos'))).toContain('112 и координаты');
  });

  it('сеть висит — SOS открывается из копии за полторы секунды, каталог ждёт четыре', async () => {
    const stored = { '/sos': html('Экстренная помощь'), '/catalog': html('копия каталога') };
    const worker = loadWorker({ net: hang, onLine: true, stored });
    const sos = await worker.open('/sos');
    const catalog = await worker.open('/catalog');
    await worker.passTime(1500);
    expect(await body(sos)).toContain('Экстренная помощь');
    expect(catalog.value).toBeUndefined();
    await worker.passTime(4000);
    expect(await body(catalog)).toContain('копия каталога');
  });
});

describe('страница узнаёт, что она из памяти', () => {
  const Date1 = 'Mon, 28 Dec 2026 02:00:00 GMT';

  it('копия — с датой сохранения; свежая страница и чужое окно — «не копия»', async () => {
    const worker = loadWorker({ net: (p) => (p === '/svodka' ? drop() : html('свежая')), onLine: true, stored: { '/svodka': html('сводка', { Date: Date1 }) } });
    await worker.open('/svodka', 'w1');
    await worker.open('/weather', 'w2');
    expect(worker.pageCopyAsk('w1')).toEqual({ copy: true, savedAt: Date1 });
    expect(worker.pageCopyAsk('w2')).toEqual({ copy: false });
    expect(worker.pageCopyAsk('w3')).toEqual({ copy: false });
  });

  it('экран «Связи нет» копией страницы не называется', async () => {
    const worker = loadWorker({ net: drop, onLine: false, stored: { '/offline': html('Связи нет', { Date: Date1 }) } });
    await worker.open('/svodka', 'w1');
    expect(worker.pageCopyAsk('w1')).toEqual({ copy: false });
  });
});

/**
 * Страницы верхнего уровня, которые в память не кладутся, и почему. Новая
 * страница краснеет, пока её не внесли сюда или в списки public/sw.js.
 */
const NOT_SAVED: Record<string, string> = {
  '/planner': 'после входа: личное', '/profile': 'личное', '/wishlist': 'личное', '/return': 'контроль возвращения: личное',
  '/confirm': 'ключ в адресе', '/checkin-ok': 'ключ в адресе', '/request-status': 'ключ в адресе', '/request-resume': 'ключ в адресе',
  '/partner-consent': 'ключ в адресе', '/tp-verify': 'служебная', '/mcp': 'для разработчиков агентов', '/partner': 'вход партнёра',
  '/request': 'форма заявки', '/seat-request': 'форма заявки', '/trip-group': 'группа людей: личное', '/watch': 'контроль выхода: живые данные',
  '/share': 'принимает присланный пост; копию кладёт прекэш', '/menu': 'пункты меню по входу', '/tools': 'инструменты считают на сервере',
};
/** Свои ветки воркера: прекэш, карта, мини-приложение. */
const OWN_BRANCH = ['/ai-assistant', '/field-check', '/m', '/map', '/offline', '/planning', '/sos'];

function topLevelPages(): string[] {
  const out: string[] = [];
  const hasPage = (dir: string) => existsSync(join(dir, 'page.tsx'))
    || readdirSync(dir).some((d) => /^\(.+\)$/.test(d) && existsSync(join(dir, d, 'page.tsx')));
  for (const name of readdirSync(join(ROOT, 'app'))) {
    const dir = join(ROOT, 'app', name);
    if (/^[a-z0-9-]+$/.test(name) && statSync(dir).isDirectory() && hasPage(dir)) out.push(`/${name}`);
  }
  return out;
}

describe('у каждой страницы верхнего уровня решено, сохранять ли её', () => {
  const pages = topLevelPages();

  it('страницы найдены — сторож не сторожит пустоту', () => {
    expect(pages.length).toBeGreaterThan(80);
  });

  for (const path of topLevelPages().filter((p) => !OWN_BRANCH.includes(p) && !['/hub', '/zh', '/en'].includes(p))) {
    it(path, async () => {
      const worker = loadWorker({ net: () => html('страница'), onLine: true });
      await worker.open(path);
      expect(worker.has(path), `${path}: внесите в PUBLIC_PAGES (public/sw.js) или в NOT_SAVED с причиной`).toBe(!(path in NOT_SAVED));
    });
  }

  it('список отказов не устарел', () => {
    for (const path of Object.keys(NOT_SAVED)) expect(pages, path).toContain(path);
  });
});
