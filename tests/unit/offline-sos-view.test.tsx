/**
 * Экран SOS, который открыл сервис-воркер без сети, в журнале отличим от
 * открытия человеком (#4944).
 *
 * С 28.12 public/sw.js при сбое навигации без сети переадресует на
 * /sos#from=<адрес>. Фрагмент на сервер не уходит, поэтому маяк просмотра
 * сообщает факт сам — без адреса, с которого шли.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor } from '@testing-library/react';

let pathname = '/sos';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/lib/embed/widget-frame', () => ({ isForeignSurface: () => false }));

import PageViewTracker from '@/components/shared/PageViewTracker';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function sentBody(path: string, hash: string): Promise<Record<string, unknown>> {
  pathname = path;
  window.history.replaceState(null, '', `${path}${hash}`);
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, id: '1' }), { headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  render(<PageViewTracker />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
  const hit = calls.find((c) => c[0] === '/api/analytics/hit');
  if (!hit) throw new Error('просмотр не отправлен');
  return JSON.parse(String(hit[1].body)) as Record<string, unknown>;
}

describe('маяк просмотра и экран SOS без сети', () => {
  it('SOS вместо страницы без сети — метка есть, адреса, с которого шли, нет', async () => {
    const body = await sentBody('/sos', '#from=%2Fkamchatka-s-detmi');
    expect(body.offlineSos).toBe(true);
    expect(JSON.stringify(body)).not.toContain('kamchatka-s-detmi');
  });

  it('SOS, открытый человеком, — без метки', async () => {
    const body = await sentBody('/sos', '');
    expect(body.offlineSos).toBeUndefined();
  });

  it('фрагмент from на другой странице метку не ставит', async () => {
    const body = await sentBody('/map', '#from=%2Froutes');
    expect(body.offlineSos).toBeUndefined();
  });
});
