// @vitest-environment jsdom
/**
 * Сигнал схода с маршрута (слово владельца 31.12: «делай сигнал схода с
 * маршрута»). Телефон в кармане молчал: о сходе говорила одна карточка в
 * развёрнутом листе.
 *
 * Держит вызовом и рендером: сигналит только сошедший с проверенной линии;
 * скачок и грубый фикс — не сход; повтор ограничен; «иду намеренно» и
 * выключатель глушат звук; на непроверенной линии экран говорит, что сигнала
 * нет; звук, который не прозвучал, не выдаётся за прозвучавший.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import {
  SIGNAL_IDLE, SIGNAL_REPEAT_MS, SIGNAL_MAX_PER_DEPARTURE, lineCanCallBack, signalGap, stepSignal, type SignalState,
} from '@/lib/on-route/off-route-signal';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/lib/offline/useOfflineRegion', () => ({
  useOfflineRegion: () => ({ status: 'idle', progress: null, regionMeta: null, error: null, download: vi.fn(), remove: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/planning',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

/** Прогон правила по фиксам [секунда, метров от линии, точность]; ответ — секунды сигналов. */
function walk(fixes: Array<[number, number, number?]>): { at: number[]; state: SignalState } {
  let state = SIGNAL_IDLE;
  const at: number[] = [];
  for (const [sec, offM, acc] of fixes) {
    const r = stepSignal(state, { offM, accuracyM: acc ?? 8, t: sec * 1000, ageMs: 0 });
    state = r.state;
    if (r.signal) at.push(sec);
  }
  return { at, state };
}

describe('правило схода', () => {
  it('ушёл с линии и держится в стороне — один сигнал', () => {
    expect(walk([[0, 5], [10, 60], [15, 70], [20, 80], [25, 90]]).at).toEqual([20]);
  });
  it('кто на линии не был, с неё не сошёл: дорога к началу молчит', () => {
    expect(walk([[0, 9000], [60, 4000], [120, 900], [180, 200]]).at).toEqual([]);
  });
  it('скачок GPS на один фикс — не сход', () => {
    expect(walk([[0, 5], [10, 400], [15, 8], [20, 300], [25, 9]]).at).toEqual([]);
  });
  it('ближе 50 м не сигналит, даже когда фикс точный', () => {
    expect(walk([[0, 5], [10, 45], [30, 48], [60, 49]]).at).toEqual([]);
  });
  it('грубый фикс не считается ни сходом, ни возвращением', () => {
    expect(walk([[0, 5], [10, 300, 90], [30, 300, 90]]).at).toEqual([]);
    expect(walk([[0, 5], [10, 90], [25, 90], [30, 10, 90]]).state.departed).toBe(true);
    // Точность не названа — судить не по чему.
    expect(stepSignal(SIGNAL_IDLE, { offM: 1, accuracyM: null, t: 1, ageMs: 0 }).state).toBe(SIGNAL_IDLE);
  });
  it('при точности ±40 м порог шире: 70 м — ещё не сход', () => {
    expect(walk([[0, 5], [10, 70, 40], [30, 70, 40]]).at).toEqual([]);
  });
  it('повтор — раз в три минуты и не больше трёх', () => {
    const fixes: Array<[number, number]> = [[0, 5]];
    for (let s = 10; s <= 1800; s += 10) fixes.push([s, 200]);
    const { at } = walk(fixes);
    expect(at).toHaveLength(SIGNAL_MAX_PER_DEPARTURE);
    expect(at[1] - at[0]).toBe(SIGNAL_REPEAT_MS / 1000);
  });
  it('вернулся и сошёл снова — новый сигнал', () => {
    expect(walk([[0, 5], [10, 90], [20, 90], [30, 5], [40, 90], [50, 90]]).at).toEqual([20, 50]);
  });
  it('старая точка на линии — не «был на линии»', () => {
    const seed = stepSignal(SIGNAL_IDLE, { offM: 2, accuracyM: 8, t: 1_000, ageMs: 86_400_000 });
    expect(seed.state).toBe(SIGNAL_IDLE);
    expect(seed.onLine).toBeUndefined();
  });
  it('тот же фикс дважды и фикс из прошлого ничего не меняют', () => {
    const { state } = walk([[0, 5], [10, 90]]);
    expect(stepSignal(state, { offM: 90, accuracyM: 8, t: 10_000, ageMs: 0 }).state).toBe(state);
    expect(stepSignal(state, { offM: 90, accuracyM: 8, t: 1_000, ageMs: 0 }).state).toBe(state);
  });
  it('звать можно на снятую линию и на ту, по которой платформа разрешила вести', () => {
    expect(lineCanCallBack('surveyed', 'orientation_only')).toBe(true);
    expect(lineCanCallBack('surveyed', null)).toBe(true);
    expect(lineCanCallBack('unknown', 'navigable')).toBe(true);
    expect(lineCanCallBack('unknown', 'orientation_only')).toBe(false);
    expect(lineCanCallBack('sketch', null)).toBe(false);
    // Облёт: с курса вертолёта не сходят.
    expect(lineCanCallBack('surveyed', 'not_on_foot')).toBe(false);
    expect(lineCanCallBack('surveyed', 'not_a_route')).toBe(false);
  });
  it('почему сигнала нет — своя причина у каждого случая', () => {
    expect(signalGap('surveyed', null, false)).toBeNull();
    // Расхождение данных гасит сигнал и на снятой линии; связь его не вылечит.
    expect(signalGap('surveyed', null, true)).toBe('conflict');
    expect(signalGap('surveyed', 'not_a_route', false)).toBe('not_a_path');
    expect(signalGap('unknown', 'orientation_only', false)).toBe('unverified');
    expect(signalGap('unknown', null, false)).toBe('unknown');
  });
});

/** Web Audio: просыпается от resume(), если `wakes`. */
function audio(wakes: boolean) {
  const started: number[] = [];
  class Ctx {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    resume() { if (wakes) { this.state = 'running'; return Promise.resolve(); } return new Promise<void>(() => undefined); }
    createOscillator() { return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n, start: (t: number) => { started.push(t); }, stop: () => undefined }; }
    createGain() { return { gain: { value: 0 }, connect: (n: unknown) => n }; }
  }
  vi.stubGlobal('AudioContext', Ctx);
  return started;
}
const vibrate = vi.fn(() => true);

describe('звук говорит правду о себе', () => {
  beforeEach(() => { vi.resetModules(); vibrate.mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'vibrate'); });

  it('готов — три тона и вибрация', async () => {
    const started = audio(true);
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    const { playSignal, soundState } = await import('@/lib/on-route/signal-sound');
    expect(soundState()).toBe('locked');
    expect(await playSignal()).toEqual({ sounded: true, vibrated: true });
    expect(started).toHaveLength(3);
    expect(soundState()).toBe('ready');
  });
  it('браузер не разбудил звук — «не прозвучал», а не вечное ожидание', async () => {
    const started = audio(false);
    const { playSignal, soundState } = await import('@/lib/on-route/signal-sound');
    expect(await playSignal()).toEqual({ sounded: false, vibrated: false });
    expect(started).toHaveLength(0);
    expect(soundState()).toBe('locked');
  });
  it('звука в браузере нет', async () => {
    vi.stubGlobal('AudioContext', undefined);
    const { soundState } = await import('@/lib/on-route/signal-sound');
    expect(soundState()).toBe('none');
  });
});

const ROUTE = '33333333-3333-4333-8333-333333333333';
/** Линия вдоль меридиана: градус долготы на 53° — около 67 км. */
const LNG = 158.6;
const east = (m: number) => LNG + m / 67_000;

describe('экран «На маршруте»', () => {
  let emit: (offM: number) => void = () => undefined;
  let started: number[] = [];

  async function open(opts: { source?: string; verdict?: string; startM?: number } = {}) {
    vi.resetModules();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    started = audio(true);
    localStorage.setItem('active_trail_route_id', ROUTE);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u === `/api/routes/${ROUTE}`) {
        return new Response(JSON.stringify({ success: true, data: {
          title: 'Тропа', track: [[53.0, LNG], [53.01, LNG], [53.02, LNG]], geometrySource: opts.source ?? 'osm',
          navigability: { verdict: opts.verdict ?? 'orientation_only', canLead: false, reasons: [] },
          waypoints: [{ lat: 53.02, lng: LNG, position: 1, placeName: 'Вершина', linkKind: 'waypoint' }],
        } }));
      }
      return new Response('{}', { status: 404 });
    }));
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition: () => undefined,
      watchPosition: (ok: (p: unknown) => void) => {
        emit = (offM) => ok({ timestamp: Date.now(), coords: { latitude: 53.01, longitude: east(offM), accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed: null } });
        return 1;
      },
      clearWatch: () => undefined,
    } });
    const { PlanningClient } = await import('@/app/planning/_PlanningClient');
    render(<PlanningClient />);
    await screen.findAllByText('Тропа', {}, { timeout: 10_000 });
    await go(opts.startM ?? 3);
  }
  async function go(offM: number, sec = 6) {
    await act(async () => { emit(offM); await vi.advanceTimersByTimeAsync(sec * 1000); });
  }
  const strip = () => document.querySelector('[data-field-off-route]');

  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/planning?mode=trail');
    vibrate.mockClear();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'geolocation');
    Reflect.deleteProperty(navigator, 'vibrate');
    window.history.replaceState(null, '', '/');
  });

  it('сошёл — звук, вибрация и строка наверху; вернулся — строки нет', { timeout: 30_000 }, async () => {
    await open();
    expect(strip()).toBeNull();
    await go(120); await go(120); await go(120);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(started).toHaveLength(3);
    expect(strip()?.textContent).toContain('Вы сошли с маршрута: до линии 120 м');
    await go(2);
    expect(strip()).toBeNull();
  });

  it('«иду намеренно» глушит этот сход, но не следующий', { timeout: 30_000 }, async () => {
    await open();
    await go(120); await go(120); await go(120);
    fireEvent.click(screen.getByRole('button', { name: 'Иду в стороне намеренно, не сигналить' }));
    expect(strip()).toBeNull();
    for (let i = 0; i < 20; i += 1) await go(150, 12);
    expect(vibrate).toHaveBeenCalledTimes(1);
    await go(2);
    await go(120); await go(120); await go(120);
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(strip()).not.toBeNull();
  });

  it('«намеренно», нажатое по дороге к линии, не глушит будущий сход', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open({ startM: 800 });
    fireEvent.click(await screen.findByRole('button', { name: 'Продолжить намеренно' }));
    await go(3);
    await go(120); await go(120); await go(120);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(strip()).not.toBeNull();
  });

  it('возврат на экран перечитал ту же линию — сход не забыт', { timeout: 30_000 }, async () => {
    await open();
    await go(120); await go(120);
    const calls = vi.mocked(fetch).mock.calls.length;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(500); });
    expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(calls);
    await go(120);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(strip()).not.toBeNull();
  });

  it('отметки о линии нет — «узнаем при связи», а не «не проверена»', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open({ source: 'external', verdict: 'слово, которого нет' });
    expect(screen.getByText(/проверена ли линия, станет известно при связи/)).toBeTruthy();
    expect(screen.queryByText(/его линия не проверена/)).toBeNull();
  });

  it('выключенный сигнал молчит, строка остаётся; выбор переживает перезагрузку', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open();
    const sw = screen.getByRole('switch', { name: /Сигнал схода с маршрута/ });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    cleanup();
    localStorage.setItem('field_sheet_open_v1', '0');
    await open();
    await go(120); await go(120); await go(120);
    expect(vibrate).not.toHaveBeenCalled();
    expect(started).toHaveLength(0);
    expect(strip()).not.toBeNull();
  });

  it('линия не проверена — экран говорит, что сигнала нет, и не сигналит', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open({ source: 'external' });
    expect(screen.getByText(/Сигнала схода на этом маршруте нет: его линия не проверена/)).toBeTruthy();
    expect(screen.queryByRole('switch', { name: /Сигнал схода/ })).toBeNull();
    await go(120); await go(120); await go(120);
    expect(vibrate).not.toHaveBeenCalled();
    expect(screen.getByText(/не подтверждена как пеший путь/)).toBeTruthy();
    expect(screen.queryByText(/прямыми между точками/)).toBeNull();
  });

  it('снятая запись, которая не маршрут, — молчат и сигнал, и карточка', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open({ verdict: 'not_a_route' });
    expect(screen.getByText(/его линия — не пеший путь/)).toBeTruthy();
    await go(120); await go(120); await go(120);
    expect(vibrate).not.toHaveBeenCalled();
    expect(screen.getByText(/Подтверждённой линии рядом нет/)).toBeTruthy();
    expect(screen.queryByText(/Вернитесь к отмеченной линии/)).toBeNull();
  });

  it('платформа разрешила вести — сигнал есть, и карточка зовёт на ту же линию', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open({ source: 'external', verdict: 'navigable' });
    await go(120); await go(120); await go(120);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Вернитесь к отмеченной линии/)).toBeTruthy();
    // Карточка в листе ниже приборов — строка наверху нужна и при нём.
    expect(strip()?.textContent).toContain('120 м');
    expect(JSON.parse(localStorage.getItem(`trail_route_wps_v2_${ROUTE}`) ?? '{}').navVerdict).toBe('navigable');
  });

  it('без сети открылся другой маршрут — на прежнюю линию не зовём', { timeout: 30_000 }, async () => {
    await open();
    const other = '44444444-4444-4444-8444-444444444444';
    localStorage.setItem(`trail_route_wps_v2_${other}`, JSON.stringify({
      title: 'Другая тропа', navVerdict: 'navigable', waypoints: [{ lat: 53.02, lng: LNG, name: 'Озеро' }],
    }));
    localStorage.setItem('active_trail_route_id', other);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('нет сети'); }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(500); });
    expect(screen.getAllByText('Другая тропа').length).toBeGreaterThan(0);
    await go(3); await go(120); await go(120); await go(120);
    expect(vibrate).not.toHaveBeenCalled();
    expect(strip()).toBeNull();
  });

  it('без сети маршрут открылся из пакета — название и точки его же, не прежние', { timeout: 30_000 }, async () => {
    const other = '55555555-5555-4555-8555-555555555555';
    vi.doMock('@/lib/offline/field-pack', async (load) => ({
      ...(await load<typeof import('@/lib/offline/field-pack')>()),
      loadFieldPack: async (id: string) => (id !== other ? null : {
        routeId: other, routeVersion: 1, title: 'Тропа из пакета', createdAt: 1, updatedAt: 1,
        route: { track: [[53.0, LNG], [53.02, LNG]], trackDm: null, geometrySource: 'external' },
        waypoints: [{ lat: 53.02, lng: LNG, name: 'Озеро' }], tiles: null, safety: null, storage: { persistent: false },
      }),
    }));
    try {
      await open({ source: 'external', verdict: 'navigable' });
      localStorage.setItem('active_trail_route_id', other);
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('нет сети'); }));
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(500); });
      expect(screen.getAllByText('Тропа из пакета').length).toBeGreaterThan(0);
      expect(screen.queryByText('Тропа')).toBeNull();
      await go(3); await go(120); await go(120); await go(120);
      expect(vibrate).not.toHaveBeenCalled();
    } finally { vi.doUnmock('@/lib/offline/field-pack'); }
  });

  it('«Проверить» подаёт сигнал сразу', { timeout: 30_000 }, async () => {
    localStorage.setItem('field_sheet_open_v1', '1');
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Проверить' })); await vi.advanceTimersByTimeAsync(600); });
    expect(started).toHaveLength(3);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Звук и вибрация, если вы уйдёте от линии/)).toBeTruthy();
  });
});
