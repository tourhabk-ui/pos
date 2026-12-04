// @vitest-environment jsdom
/**
 * «Загрузка...» у кнопки push на /safety висела бесконечно (05.12):
 * navigator.serviceWorker.ready не завершается без активного воркера.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { PushSubscribeButton, PUSH_STATUS_TIMEOUT_MS } from '@/components/PWA/PushSubscribeButton';

function stubEnv(ready: Promise<unknown>, fetchImpl: (...a: never[]) => Promise<unknown>) {
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready }, configurable: true });
  Object.defineProperty(window, 'PushManager', { value: function PushManager() {}, configurable: true });
  vi.stubGlobal('Notification', { permission: 'default' });
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('кнопка push не висит в «Загрузке»', () => {
  it('воркер так и не готов — после предела «Загрузка...» уходит', async () => {
    stubEnv(new Promise(() => {}), async () => ({ ok: true, json: async () => ({ key: 'BKey' }) }));
    render(<PushSubscribeButton />);
    expect(screen.getByText('Загрузка...')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(PUSH_STATUS_TIMEOUT_MS + 100); });
    expect(screen.queryByText('Загрузка...')).toBeNull();
    expect(screen.getByText('Включить уведомления')).toBeTruthy();
  });

  it('данные пришли — «Загрузка...» уходит сразу', async () => {
    const reg = { pushManager: { getSubscription: async () => null } };
    stubEnv(Promise.resolve(reg), async () => ({ ok: true, json: async () => ({ key: 'BKey' }) }));
    render(<PushSubscribeButton />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.queryByText('Загрузка...')).toBeNull();
    expect(screen.getByText('Включить уведомления')).toBeTruthy();
  });

  it('ошибка загрузки ключа — не висит', async () => {
    stubEnv(new Promise(() => {}), async () => { throw new Error('network'); });
    render(<PushSubscribeButton />);
    await act(async () => { await vi.advanceTimersByTimeAsync(PUSH_STATUS_TIMEOUT_MS + 100); });
    expect(screen.queryByText('Загрузка...')).toBeNull();
  });

  it('ключ не отвечает вовсе — не висит', async () => {
    stubEnv(new Promise(() => {}), ((_u: string, init?: { signal?: AbortSignal }) =>
      new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as () => Promise<unknown>);
    render(<PushSubscribeButton />);
    await act(async () => { await vi.advanceTimersByTimeAsync(PUSH_STATUS_TIMEOUT_MS * 2 + 100); });
    expect(screen.queryByText('Загрузка...')).toBeNull();
  });
});
