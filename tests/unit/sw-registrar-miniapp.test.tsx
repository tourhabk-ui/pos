/**
 * Регистрация воркера на /m (11.12, вариант «б»): после события load окна, без
 * просьбы о прекэше сайта; на остальном сайте — как раньше, сразу и с просьбой.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render } from '@testing-library/react';

const shell = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('@/lib/offline/shell-refresh', () => ({ askShellRefresh: shell.ask }));
vi.mock('@/lib/offline/pending-queue', () => ({ installSOSFlush: vi.fn() }));
vi.mock('@/lib/offline/field-queues', () => ({ installFieldQueuesFlush: vi.fn() }));
vi.mock('@/lib/offline/sw-status', () => ({ reportSwRegistration: vi.fn() }));

const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

import { ServiceWorkerRegistrar, isMiniappHome } from '@/components/PWA/ServiceWorkerRegistrar';

const register = vi.fn(async () => ({}));
const postMessage = vi.fn();
const ready = Promise.resolve({ active: { postMessage } });

function at(path: string, readyState: 'loading' | 'complete') {
  window.history.replaceState({}, '', path);
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState });
}

beforeEach(() => {
  vi.useFakeTimers();
  register.mockClear();
  postMessage.mockClear();
  shell.ask.mockClear();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register, ready, controller: null } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('воркер на /m', () => {
  it('узнаёт /m и вложенные, но не /map и не /mx', () => {
    expect(isMiniappHome('/m')).toBe(true);
    expect(isMiniappHome('/m/trip')).toBe(true);
    for (const p of ['/map', '/map/compact', '/mx', '/', '/sos']) expect(isMiniappHome(p), p).toBe(false);
  });

  it('пока окно грузится — не регистрируется; после load — регистрируется один раз', async () => {
    at('/m', 'loading');
    render(<ServiceWorkerRegistrar />);
    expect(register).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('окно уже загружено — регистрируется сразу', async () => {
    at('/m/sos', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('просьбы о прекэше сайта на /m нет — ни сразу, ни через 4 с', async () => {
    at('/m', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shell.ask).not.toHaveBeenCalled();
  });

  it('закрыли экран до load — регистрации не будет', async () => {
    at('/m', 'loading');
    const { unmount } = render(<ServiceWorkerRegistrar />);
    unmount();
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(register).not.toHaveBeenCalled();
  });

  it('первая сессия: сразу после register() на /m воркер получает WARM_MINI_SHELL с путём текущей страницы', async () => {
    at('/m/trip', 'loading');
    render(<ServiceWorkerRegistrar />);
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'WARM_MINI_SHELL', path: '/m/trip' });
    expect(register.mock.invocationCallOrder[0]).toBeLessThan(postMessage.mock.invocationCallOrder[0]);
  });

  it('окно /m уже загружено — прогрев тоже сразу после register()', async () => {
    at('/m', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).toHaveBeenCalledWith({ type: 'WARM_MINI_SHELL', path: '/m' });
  });

  it('прогрев /m ждёт активного воркера: пока ready не разрешился, сообщения нет', async () => {
    let activate: (r: unknown) => void = () => undefined;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register, ready: new Promise((r) => { activate = r; }), controller: null },
    });
    at('/m', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();
    activate({ active: { postMessage } });
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('регистрация на /m не удалась — прогрева нет', async () => {
    register.mockRejectedValueOnce(new Error('нет'));
    at('/m', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('остальной сайт: прогрева /m нет', async () => {
    at('/catalog', 'complete');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(postMessage.mock.calls.map(([m]) => m.type)).toEqual(['WARM_PAGES']);
  });

  it('первый визит на сайт (#5121): открытое до воркера уходит ему одним сообщением, когда он встал', async () => {
    let activate: (r: unknown) => void = () => undefined;
    const sw = { register, ready: new Promise((r) => { activate = r; }), controller: null as unknown };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
    const shown = ['https://x.org/a.jpg', `${window.location.origin}/api/images/7`, `${window.location.origin}/api/auth/me`];
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(shown.map((name) => ({ name }) as PerformanceEntry));
    at('/places/avacha?ysclid=m1#foto', 'complete');
    nav.path = '/places/avacha';
    const view = render(<ServiceWorkerRegistrar />);
    at('/routes/gorelyj', 'complete');
    nav.path = '/routes/gorelyj';
    view.rerender(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).not.toHaveBeenCalled();
    activate({ active: { postMessage } });
    await vi.advanceTimersByTimeAsync(0);
    const o = window.location.origin;
    expect(postMessage.mock.calls).toEqual([[{ type: 'WARM_PAGES', pages: [`${o}/places/avacha?ysclid=m1`, `${o}/routes/gorelyj`], assets: [`${o}/api/images/7`] }]]);

    // Воркер встал и управляет страницей — дальше сохраняет сам.
    sw.controller = {};
    at('/weather', 'complete');
    nav.path = '/weather';
    view.rerender(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('остальной сайт без перемен: регистрация сразу, просьба о прекэше через 4 с', async () => {
    at('/catalog', 'loading');
    render(<ServiceWorkerRegistrar />);
    await vi.advanceTimersByTimeAsync(0);
    expect(register).toHaveBeenCalledTimes(1);
    expect(shell.ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4000);
    expect(shell.ask).toHaveBeenCalledTimes(1);
  });
});
