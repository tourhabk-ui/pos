/**
 * Маяк просмотра и возврат (#4945): ярлык уходит один раз за визит, с первым
 * просмотром; в теле нет дат и идентификатора.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor } from '@testing-library/react';
import { RETURN_STORAGE_KEY } from '@/lib/analytics/return-visit';

let pathname = '/flights';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/lib/embed/widget-frame', () => ({ isForeignSurface: () => false }));

import PageViewTracker from '@/components/shared/PageViewTracker';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, id: '1' }), { headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function hits(): Array<Record<string, unknown>> {
  return (fetchMock.mock.calls as unknown as Array<[string, RequestInit]>)
    .filter((c) => c[0] === '/api/analytics/hit')
    .map((c) => JSON.parse(String(c[1].body)) as Record<string, unknown>);
}

describe('ярлык возврата в маяке просмотра', () => {
  it('первый просмотр визита несёт ярлык и неделю, второй — нет', async () => {
    localStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify({ first: '2026-11-02', last: '2026-11-02' }));
    pathname = '/flights';
    const { rerender } = render(<PageViewTracker />);
    await waitFor(() => expect(hits()).toHaveLength(1));
    pathname = '/weather';
    rerender(<PageViewTracker />);
    await waitFor(() => expect(hits()).toHaveLength(2));
    const [first, second] = hits();
    expect(first.returnBucket).toBe('d30_plus');
    expect(first.cohortWeek).toBe('2026-W45');
    expect(second.returnBucket).toBeUndefined();
    expect(second.cohortWeek).toBeUndefined();
    expect(JSON.stringify(first)).not.toMatch(/2026-11-02/);
  });
});
