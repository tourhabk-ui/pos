/**
 * Замечания Bugbot по PR #4448 (21.12), клиентская часть:
 *   - клик по MAX до возврата id просмотра не теряется;
 *   - медленный ответ прежней вкладки журнала не перезаписывает выбранную;
 *   - скрытые на вкладке «ИИ-краулеры» фильтры не сужают её выдачу.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

let pathname = '/catalog/tours/lagexp-x';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/lib/embed/widget-frame', () => ({ isForeignSurface: () => false }));

import PageViewTracker from '@/components/shared/PageViewTracker';
import VisitLog from '@/app/hub/admin/traffic/_VisitLog';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const beacon = vi.fn(() => true);

beforeEach(() => {
  sessionStorage.clear();
  beacon.mockClear();
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true, writable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function beaconBodies(): Array<Record<string, unknown>> {
  return beacon.mock.calls.map((c) => JSON.parse(String((c as unknown[])[1] instanceof Blob ? '' : (c as unknown[])[1])));
}

async function blobJson(b: Blob): Promise<Record<string, unknown>> {
  return JSON.parse(await b.text()) as Record<string, unknown>;
}

describe('клик по MAX до возврата id просмотра', () => {
  it('ждёт id и уходит после ответа сервера', async () => {
    pathname = '/catalog/tours/lagexp-x';
    const hit = deferred<Response>();
    const fetchMock = vi.fn(() => hit.promise);
    vi.stubGlobal('fetch', fetchMock);

    render(
      <>
        <PageViewTracker />
        <a href="https://max.ru/id4101147649_bot">Кузьмич в MAX</a>
      </>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fireEvent.click(screen.getByText('Кузьмич в MAX'));
    expect(beacon).not.toHaveBeenCalled();

    await act(async () => {
      hit.resolve(new Response(JSON.stringify({ ok: true, id: '4242' }), { headers: { 'content-type': 'application/json' } }));
      await hit.promise;
    });
    await waitFor(() => expect(beacon).toHaveBeenCalledTimes(1));
    const body = await blobJson(beacon.mock.calls[0][1] as Blob);
    expect(body).toEqual({ path: '/catalog/tours/lagexp-x', maxClick: true, viewId: '4242' });
  });

  it('клик после ответа уходит сразу', async () => {
    pathname = '/kuzmich';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, id: '9' }))));
    render(
      <>
        <PageViewTracker />
        <a href="https://max.ru/id4101147649_biz">Канал</a>
      </>,
    );
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByText('Канал'));
    expect(beacon).toHaveBeenCalledTimes(1);
    const body = await blobJson(beacon.mock.calls[0][1] as Blob);
    expect(body).toMatchObject({ maxClick: true, viewId: '9', path: '/kuzmich' });
  });
});

function logResponse(tab: string, path: string) {
  return new Response(JSON.stringify({
    success: true,
    data: {
      tab, hours: 48, utm_columns: true,
      counts: { people: 1, suspected: 0, ai: 0, search: 0, self: 0 },
      rows: [{
        id: path, time_kamchatka: '21.12 10:00:00', path, is_not_found: false, device: 'desktop',
        referrer_host: null, from_path: null, dwell_ms: null, session_id: null, ua_family: null,
        utm_source: null, utm_medium: null, utm_campaign: null, target_step: null, visit_target: null, suspected_bot: false,
      }],
      ai_server: tab === 'ai' ? [] : null,
      ai_summary: null,
    },
  }), { headers: { 'content-type': 'application/json' } });
}

describe('журнал заходов в админке', () => {
  it('медленный ответ прежней вкладки не перезаписывает выбранную', async () => {
    const slowPeople = deferred<Response>();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      calls.push(url);
      const tab = new URL(url, 'http://localhost').searchParams.get('tab');
      if (tab === 'people') return slowPeople.promise;
      return Promise.resolve(logResponse('self', '/self-row'));
    }));
    render(<VisitLog />);
    await waitFor(() => expect(calls.length).toBe(1));
    fireEvent.click(screen.getByRole('tab', { name: /Свои|сво/i }));
    await waitFor(() => expect(screen.getAllByText('/self-row').length).toBeGreaterThan(0));

    await act(async () => {
      slowPeople.resolve(logResponse('people', '/people-row'));
      await slowPeople.promise;
    });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText('/people-row')).toBeNull();
    expect(screen.getAllByText('/self-row').length).toBeGreaterThan(0);
  });

  it('фильтр «Только с UTM» не уходит в запрос вкладки «ИИ-краулеры»', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const tab = new URL(url, 'http://localhost').searchParams.get('tab') ?? 'people';
      return logResponse(tab, `/${tab}-row`);
    }));
    render(<VisitLog />);
    await waitFor(() => expect(calls.length).toBe(1));
    fireEvent.click(screen.getByText('Только с UTM'));
    await waitFor(() => expect(calls.some((u) => u.includes('utm=1'))).toBe(true));
    const aiTab = screen.getAllByRole('tab').find((b) => /ИИ/.test(b.textContent ?? ''));
    expect(aiTab).toBeDefined();
    fireEvent.click(aiTab!);
    await waitFor(() => expect(calls.some((u) => u.includes('tab=ai'))).toBe(true));
    const aiCall = calls.find((u) => u.includes('tab=ai'))!;
    expect(aiCall).not.toContain('utm=1');
    expect(aiCall).not.toContain('nf=1');
  });

  it('показывает причину пометки автоматики у строки', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: {
        tab: 'people', hours: 48, utm_columns: true,
        counts: { people: 0, suspected: 1, ai: 0, search: 0, self: 0 },
        rows: [{
          id: 'row-series', time_kamchatka: '27.12 10:00:00', path: '/synthetic/place',
          is_not_found: false, device: 'desktop', referrer_host: null, from_path: null,
          dwell_ms: 8000, session_id: 's1', ua_family: null,
          utm_source: null, utm_medium: null, utm_campaign: null, target_step: null,
          visit_target: null, suspected_bot: true, suspected_reason: 'series',
        }],
        ai_server: null, ai_summary: null,
      },
    }), { headers: { 'content-type': 'application/json' } })));
    render(<VisitLog />);
    await waitFor(() => expect(screen.getAllByText('серия').length).toBeGreaterThan(0));
  });
});
