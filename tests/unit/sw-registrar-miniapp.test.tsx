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

import { ServiceWorkerRegistrar, isMiniappHome } from '@/components/PWA/ServiceWorkerRegistrar';

const register = vi.fn(async () => ({}));

function at(path: string, readyState: 'loading' | 'complete') {
  window.history.replaceState({}, '', path);
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => readyState });
}

beforeEach(() => {
  vi.useFakeTimers();
  register.mockClear();
  shell.ask.mockClear();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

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
