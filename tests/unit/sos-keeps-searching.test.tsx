// @vitest-environment jsdom
/**
 * SOS не перестаёт искать место и знает последнюю точку телефона (29.12).
 *
 * Снимок владельца с экрана в машине: «Спутники не найдены за отведённое
 * время» — и вопрос «почему на маршруте координаты сразу находятся, а на SOS
 * нет». Причин было три: через 30 секунд SOS снимал слежение (точка на 40-й
 * секунде терялась); место, найденное экраном «На маршруте», до SOS не
 * доходило — это отдельный документ; сохранённая точка показывалась только
 * без сети. Слово владельца 29.12 «1» — исправить все три.
 *
 * Держит вызовом и рендером обоих экстренных экранов, что:
 *   - после названной причины поиск идёт, поздняя точка встаёт на место;
 *   - точка с «На маршруте» видна с возрастом и словами «не текущее место»;
 *   - в сигнал дежурным и в SMS она не попадает.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { writeLastFix, readLastFix, LAST_FIX_KEY, type LastFix } from '@/lib/offline/last-fix';

vi.mock('@/components/safety/SosQrScanner', () => ({ SosQrScanner: () => null }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => null }));
vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => null }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

type Place = { lat: number; lng: number; acc: number | null; t: number; ageLabel: string };
type State = { phase: string; coords?: { lat: number }; error?: { reason: string; hint: string; searching?: boolean } };
interface Geo {
  LAST_FIX_KEY: string;
  LAST_POS_KEY: string;
  HARD_TIMEOUT_MS: number;
  readLastPlace: (now?: number) => Place | null;
  readLastKnown: (now?: number) => Place | null;
  createLocator: (o: { onState: (s: State) => void }) => { start: () => void; stop: () => void };
}
const VedarGeo = createRequire(import.meta.url)(join(process.cwd(), 'public/safety/geo-degradation.js')) as Geo;

const MIN = 60_000;
const save = (fix: LastFix) => { expect(writeLastFix(window.localStorage, fix)).toBe(true); };
const point = (lat: number, accuracy: number, timestamp = Date.now()) =>
  ({ coords: { latitude: lat, longitude: 158.6, accuracy, altitude: null, heading: null, speed: null }, timestamp });

/** GPS без ответа: слежение держим в руках, разовые запросы отказывают. */
function silentGps() {
  const gps: { watch: ((p: unknown) => void) | null; watchErr: ((e: unknown) => void) | null } = { watch: null, watchErr: null };
  Object.defineProperty(globalThis.navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (_ok: unknown, err: (e: unknown) => void) => { setTimeout(() => err({ code: 3 }), 0); },
      watchPosition: (ok: (p: unknown) => void, err: (e: unknown) => void) => { gps.watch = ok; gps.watchErr = err; return 1; },
      clearWatch: () => { gps.watch = null; },
    },
  });
  return gps;
}
function online(value: boolean) {
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value });
}

beforeEach(() => { window.localStorage.clear(); online(true); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as { VedarGeo?: unknown }).VedarGeo;
});

describe('поиск не кончается на 30-й секунде', () => {
  it('причина названа, слежение живо, точка на 40-й секунде принята', () => {
    vi.useFakeTimers();
    const gps = silentGps();
    const states: State[] = [];
    const loc = VedarGeo.createLocator({ onState: (s) => states.push(s) });
    loc.start();
    vi.advanceTimersByTime(VedarGeo.HARD_TIMEOUT_MS + 1);
    const failed = states[states.length - 1];
    expect(failed.phase).toBe('error');
    expect(failed.error?.searching).toBe(true);
    expect(failed.error?.hint).toMatch(/Продолжаем искать/);
    vi.advanceTimersByTime(10_000);
    expect(gps.watch, 'слежение снято — позднюю точку никто не услышит').not.toBeNull();
    gps.watch!(point(53.1, 8));
    const last = states[states.length - 1];
    expect(last.phase).toBe('found');
    expect(last.coords?.lat).toBe(53.1);
    expect(gps.watch, 'точная точка есть — слежение снимается').toBeNull();
  });

  it('слежения у браузера нет — «продолжаем искать» не обещается', () => {
    vi.useFakeTimers();
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: () => {}, watchPosition: () => { throw new Error('нет'); }, clearWatch: () => {} },
    });
    const states: State[] = [];
    VedarGeo.createLocator({ onState: (s) => states.push(s) }).start();
    vi.advanceTimersByTime(VedarGeo.HARD_TIMEOUT_MS + 1);
    const last = states[states.length - 1];
    expect(last.phase).toBe('error');
    expect(last.error?.searching).toBeUndefined();
    expect(last.error?.hint).not.toMatch(/Продолжаем искать/);
  });

  it('разрешение отозвали после 30 секунд — причина меняется, поиск прекращён', () => {
    vi.useFakeTimers();
    const gps = silentGps();
    const states: State[] = [];
    VedarGeo.createLocator({ onState: (s) => states.push(s) }).start();
    vi.advanceTimersByTime(VedarGeo.HARD_TIMEOUT_MS + 1);
    gps.watchErr!({ code: 1 });
    expect(states[states.length - 1].error?.reason).toBe('Нет разрешения на геолокацию');
    expect(gps.watch).toBeNull();
  });
});

describe('последнее место: пишет «На маршруте», читает SOS', () => {
  const now = 1_800_000_000_000;
  const online = (lat: number, t: number) =>
    window.localStorage.setItem(VedarGeo.LAST_POS_KEY, JSON.stringify({ lat, lng: 158, acc: 900, t }));

  it('записанное читается обратно с возрастом; ключ у обеих сторон один', () => {
    expect(LAST_FIX_KEY).toBe(VedarGeo.LAST_FIX_KEY);
    save({ lat: 53.1, lng: 158.6, acc: 11.6, t: now - 2 * MIN });
    expect(VedarGeo.readLastPlace(now)).toMatchObject({ lat: 53.1, lng: 158.6, acc: 12, ageLabel: '2 мин назад' });
    expect(readLastFix(window.localStorage, now)).toEqual({ lat: 53.1, lng: 158.6, t: now - 2 * MIN, acc: 12 });
  });

  it('запись прежней версии, без точности, — тоже место', () => {
    window.localStorage.setItem(LAST_FIX_KEY, JSON.stringify([53.1, 158.6, now - MIN]));
    expect(VedarGeo.readLastPlace(now)).toMatchObject({ lat: 53.1, acc: null });
  });

  it('из двух сохранённых точек берётся свежая, «где была связь» остаётся своей', () => {
    online(53.9, now - 60 * MIN);
    expect(VedarGeo.readLastPlace(now)?.lat).toBe(53.9);
    save({ lat: 53.1, lng: 158.6, acc: 9, t: now - 5 * MIN });
    expect(VedarGeo.readLastPlace(now)?.lat).toBe(53.1);
    expect(VedarGeo.readLastKnown(now)?.lat, 'место связи подменять нельзя: туда идут за сетью').toBe(53.9);
    online(54.4, now - MIN);
    expect(VedarGeo.readLastPlace(now)?.lat).toBe(54.4);
  });

  it('старше суток, из будущего, мусор — места нет', () => {
    save({ lat: 53.1, lng: 158.6, t: now - 25 * 60 * MIN });
    expect(VedarGeo.readLastPlace(now)).toBeNull();
    save({ lat: 53.1, lng: 158.6, t: now + MIN });
    expect(VedarGeo.readLastPlace(now)).toBeNull();
    for (const raw of ['[]', '[53.1]', '["a","b","c"]', '[200,158,' + now + ']', '{', 'null']) {
      window.localStorage.setItem(LAST_FIX_KEY, raw);
      expect(VedarGeo.readLastPlace(now), raw).toBeNull();
    }
  });
});

describe('экран «На маршруте» запоминает место', () => {
  async function openTrail(accuracy: number, timestamp = Date.now()) {
    const gps = silentGps();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ routes: [] }))));
    window.history.replaceState(null, '', '/planning?mode=trail');
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    render(<PlanningClient />);
    await waitFor(() => expect(gps.watch).not.toBeNull(), { timeout: 10_000 });
    act(() => { gps.watch!(point(53.0167, accuracy, timestamp)); });
  }

  it('точка слежения доходит до SOS', { timeout: 30_000 }, async () => {
    await openTrail(9);
    expect(VedarGeo.readLastPlace()).toMatchObject({ lat: 53.0167, acc: 9, ageLabel: 'только что' });
  });

  it('часы спутника спешат на секунды — точка не теряется', { timeout: 30_000 }, async () => {
    await openTrail(9, Date.now() + 4000);
    expect(VedarGeo.readLastPlace()?.lat).toBe(53.0167);
  });

  it('сетевая догадка в десятки километров местом не считается', { timeout: 30_000 }, async () => {
    await openTrail(64_000);
    expect(VedarGeo.readLastPlace()).toBeNull();
  });
});

describe('/sos', () => {
  async function openSos(geoModule: unknown = VedarGeo) {
    (window as { VedarGeo?: unknown }).VedarGeo = geoModule;
    const { default: SosPage } = await import('@/app/sos/page');
    return render(<SosPage />);
  }

  it('с сетью и без координат показывает последнее место; сигнал и SMS его не несут', async () => {
    save({ lat: 53.0167, lng: 158.65, acc: 12, t: Date.now() - 2 * MIN });
    silentGps();
    const sent: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) === '/api/safety/sos') sent.push(String(init?.body));
      return new Response(JSON.stringify({ success: true }));
    }));
    const { container } = await openSos();
    const place = await screen.findByTestId('sos-last-place');
    expect(place.textContent).toContain('53.01670, 158.65000');
    expect(place.textContent).toContain('2 мин назад · ±12 м — не текущее место');
    expect(container.querySelector('a[href^="sms:112"]')!.getAttribute('href')).not.toMatch(/53[.,]0/);

    fireEvent.click(screen.getByRole('button', { name: 'Отправить координаты в Telegram' }));
    await waitFor(() => expect(sent.length).toBe(1), { timeout: 5000 });
    expect(JSON.parse(sent[0])).toMatchObject({ lat: null, lng: null });
    expect(sent[0]).not.toContain('53.01');
  });

  it('место нашлось — старая точка уходит, текущая встаёт', async () => {
    save({ lat: 53.0167, lng: 158.65, acc: 12, t: Date.now() - 2 * MIN });
    const gps = silentGps();
    await openSos();
    await screen.findByTestId('sos-last-place');
    act(() => { gps.watch!(point(53.2, 8)); });
    expect(screen.queryByTestId('sos-last-place')).toBeNull();
    expect(screen.getByText('53.20000°N, 158.60000°E')).toBeTruthy();
  });

  it('сохранённого места нет — строки о нём нет', async () => {
    silentGps();
    await openSos();
    await screen.findByText('Ваши координаты');
    expect(screen.queryByTestId('sos-last-place')).toBeNull();
  });

  it('модуль из кеша прежней версии: подсказки нет, а поиск координат идёт', async () => {
    const { readLastPlace: _p, ...old } = VedarGeo;
    save({ lat: 53.0167, lng: 158.65, acc: 12, t: Date.now() });
    const gps = silentGps();
    await openSos(old);
    await waitFor(() => expect(gps.watch).not.toBeNull());
    act(() => { gps.watch!(point(53.2, 8)); });
    expect(screen.getByText('53.20000°N, 158.60000°E')).toBeTruthy();
  });
});

describe('/emergency — то же поведение', () => {
  function openEmergency(geoModule: unknown = VedarGeo) {
    const html = readFileSync(join(process.cwd(), 'public/emergency.html'), 'utf-8');
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      url: 'https://vedarai.ru/emergency',
      beforeParse(w) { (w as unknown as { VedarGeo: unknown }).VedarGeo = geoModule; },
    });
    const el = (id: string) => dom.window.document.getElementById(id)!;
    return { dom, el };
  }

  it('последнее место видно до координат и уходит, когда они пришли', () => {
    save({ lat: 53.0167, lng: 158.65, acc: 12, t: Date.now() - 2 * MIN });
    const gps = silentGps();
    const { dom, el } = openEmergency();
    expect(el('last-place-box').style.display).toBe('block');
    expect(el('last-place-coords').textContent).toBe('53.01670, 158.65000');
    expect(el('last-place-meta').textContent).toBe('2 мин назад · ±12 м — не текущее место');
    gps.watch!(point(53.2, 8));
    expect(el('last-place-box').style.display).toBe('none');
    expect(el('coords-value').textContent).toContain('53.20000');
    dom.window.close();
  });

  it('модуль прежней версии — поиск всё равно запущен', () => {
    const { readLastPlace: _p, ...old } = VedarGeo;
    const gps = silentGps();
    const { dom, el } = openEmergency(old);
    expect(el('last-place-box').style.display).toBe('none');
    expect(gps.watch).not.toBeNull();
    dom.window.close();
  });
});
