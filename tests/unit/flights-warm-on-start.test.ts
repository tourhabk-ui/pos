/**
 * Табло рейсов читается при запуске сервера (01.01.2027: первый гость после
 * выкладки ждал 8 с). Прогрев собран отдельно от страниц, поэтому сторож берёт
 * свежие копии модулей, как это делает сборка, и требует общей памяти.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(async () => {
  (await import('@/lib/flights/pkc-board')).resetPkcBoardCache();
  (await import('@/lib/flights/metar')).resetMetarCache();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('прогрев табло при старте', () => {
  it('сайты не ответили — причина сказана по-русски, техническая — в логе', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const down = vi.fn(async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); });
    const { departures } = await (await import('@/lib/flights/pkc-board')).loadPkcBoard(new Date(), down);
    const metar = await (await import('@/lib/flights/metar')).loadAirportMetar(new Date(), down);
    expect(departures).toEqual({ kind: 'failed', reason: 'сайт аэропорта не ответил' });
    expect(metar).toEqual({ kind: 'failed', reason: 'сервис сводок не ответил' });
    expect(log.mock.calls.flat().filter((x) => String(x).includes('aborted')).length).toBe(3);
  });

  it('прочитанное при старте страница берёт из памяти: своих запросов у неё нет', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const net = vi.fn(async (_url: string) => new Response('нет', { status: 503 }));
    vi.stubGlobal('fetch', net);
    await (await import('@/lib/flights/warm-on-start')).warmFlightsOnStart();
    expect(net.mock.calls.map(([u]) => new URL(u).hostname).sort()).toEqual(['aviationweather.gov', 'pkc.aero', 'pkc.aero']);
    vi.resetModules();
    const board = await import('@/lib/flights/pkc-board');
    const metar = await import('@/lib/flights/metar');
    await Promise.all([board.loadPkcBoard(), metar.airportMetarInTime()]);
    expect(net).toHaveBeenCalledTimes(3);
  });

  it('register() прогревает табло в боевой сборке и не трогает сайт аэропорта вне её', async () => {
    const warm = vi.fn(async () => undefined);
    vi.doMock('@/lib/flights/warm-on-start', () => ({ warmFlightsOnStart: warm }));
    vi.doMock('@/lib/config', () => ({ validateConfig: () => ({ warnings: [], fatal: [] }) }));
    vi.doMock('@/lib/chat/recover-on-start', () => ({ scheduleTelegramRecovery: () => 'skipped' }));
    vi.doMock('@/lib/notifications/telegram-channels-guard', () => ({ installTelegramChannelsFetchGuard: () => undefined }));
    vi.spyOn(process, 'on').mockReturnValue(process);
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('MAX_BOT_TOKEN', '');
    const { register } = await import('@/instrumentation');
    vi.stubEnv('NODE_ENV', 'test');
    await register();
    await new Promise((r) => setTimeout(r, 20));
    expect(warm).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'production');
    await register();
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(1));
  });
});
