// @vitest-environment jsdom
/**
 * Гость отметил место и вошёл: вход страницу не перезагружает, и кнопки,
 * показанные в ту же минуту, досылку пропускают. Отметка доезжает сама —
 * одним повтором, когда минута вышла (ревью #5151).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

beforeEach(() => { localStorage.clear(); vi.resetModules(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const answer = (status: number) => new Response(JSON.stringify({ success: status === 200 }), { status });

describe('отметка гостя после входа', () => {
  it('десять кнопок в ту же минуту — ни одного запроса, через минуту — один, и долг снят', async () => {
    const api = vi.fn(async () => answer(401));
    vi.stubGlobal('fetch', api);
    const { setWishlisted, flushPendingWishlist, waitingReason } = await import('@/lib/wishlist/client');
    expect(await setWishlisted('place', 'p1', true)).toMatchObject({ localOnly: 'guest' });
    expect(waitingReason('place')).toBe('guest');

    api.mockClear();
    api.mockImplementation(async () => answer(200));
    for (let i = 0; i < 10; i += 1) void flushPendingWishlist();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(api).toHaveBeenCalledTimes(1);
    expect(waitingReason('place')).toBeNull();
  });
});
