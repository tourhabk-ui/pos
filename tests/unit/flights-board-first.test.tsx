// @vitest-environment node
/**
 * /flights: табло уходит гостю, не дожидаясь погоды (01.01.2027:
 * сервис сводок медлил, и страница молчала 3,5–8 с). Судим настоящим потоком
 * ответа: сначала табло с «Загружаем сводку», потом та же страница с погодой.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { resetMetarCache } from '@/lib/flights/metar';

vi.mock('@/lib/flights/pkc-board', async (orig) => ({
  ...(await orig<object>()),
  loadPkcBoard: async () => ({
    departures: { kind: 'failed', reason: 'сайт аэропорта не ответил' },
    arrivals: { kind: 'failed', reason: 'сайт аэропорта не ответил' },
    fetchedAt: new Date().toISOString(),
  }),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));

import FlightsPage from '@/app/flights/page';

afterEach(() => { resetMetarCache(); vi.unstubAllGlobals(); });

describe('/flights не ждёт погоду', () => {
  it('табло приходит сразу, сводка досылается в ту же страницу', async () => {
    let answer: (r: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    const page = await FlightsPage();
    let html = '';
    const out = new PassThrough();
    out.on('data', (c: Buffer) => { html += c.toString(); });
    const ended = new Promise((r) => { out.on('end', r); });
    await new Promise<void>((ready, fail) => {
      const { pipe } = renderToPipeableStream(page, { onShellReady: () => { pipe(out); ready(); }, onShellError: fail });
    });
    await vi.waitFor(() => expect(html).toContain('Табло аэропорта Елизово'));
    expect(html).toContain('Загружаем сводку погоды');
    const d = new Date(Date.now() - 20 * 60_000);
    const stamp = [d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()].map((n) => String(n).padStart(2, '0')).join('');
    answer(new Response(`UHPP ${stamp}Z 32006MPS 9999 BKN030 M10/M14 Q1011 NOSIG\n`, { status: 200 }));
    await ended;
    expect(html).toMatch(/10.{0,3}°C/);
    expect(html).toContain('ветер');
  });
});
