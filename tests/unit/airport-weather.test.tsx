// @vitest-environment jsdom
/**
 * «Погода в аэропорту» на /flights: загрузка сводки METAR Елизово и блок —
 * вызовом и рендером.
 *
 * Три исхода (§4.0): сводка есть — словами, с чьим наблюдением и откуда;
 * сводок нет — «нет»; сервис не ответил или ответил не сводкой — «не
 * загрузилась». Старая сводка не выдаётся за «сейчас».
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import {
  airportMetarInTime, METAR_COLD_PATIENCE_MS, METAR_PATIENCE_MS,
  loadAirportMetar, resetMetarCache, parseMetar, AWC_METAR_URL, type MetarRead,
} from '@/lib/flights/metar';
import { AirportWeather, METAR_ATTRIBUTION } from '@/components/flights/AirportWeather';

const NOW = new Date('2026-10-29T02:10:00Z'); // 14:10 по Камчатке
const OLDER = 'UHPP 290100Z 31004MPS 9999 BKN020 M02/M05 Q1012 NOSIG';
const NEWER = 'UHPP 290130Z 32006G11MPS 4000 -SHSN BKN012 M03/M05 Q1011 R16L/290050 NOSIG';

function textResponse(body: string, status = 200) {
  return vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('loadAirportMetar', () => {
  beforeEach(() => resetMetarCache());
  afterEach(() => vi.restoreAllMocks());

  it('берёт самую свежую сводку аэродрома, спрашивает своим агентом', async () => {
    const f = textResponse(`${OLDER}\n${NEWER}\n`);
    const read = await loadAirportMetar(NOW, f);
    expect(read.kind).toBe('ok');
    expect(read.kind === 'ok' && read.metar.observedAt).toBe('2026-10-29T01:30:00.000Z');
    expect(read.kind === 'ok' && read.stale).toBe(false);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(AWC_METAR_URL);
    expect((init.headers as Record<string, string>)['user-agent']).toMatch(/VedarBot/);
  });

  it('сводка старше полутора часов — помечена старой', async () => {
    const read = await loadAirportMetar(new Date('2026-10-29T04:00:00Z'), textResponse(NEWER));
    expect(read.kind === 'ok' && read.stale).toBe(true);
  });

  it('пустой ответ — «сводок нет», страница ошибки — отказ, HTTP 503 — отказ', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await loadAirportMetar(NOW, textResponse(''))).kind).toBe('none');
    resetMetarCache();
    expect((await loadAirportMetar(NOW, textResponse('<html>Service Unavailable</html>'))).kind).toBe('failed');
    resetMetarCache();
    const r = await loadAirportMetar(NOW, textResponse('', 503));
    expect(r).toEqual({ kind: 'failed', reason: 'сервис сводок ответил HTTP 503' });
  });

  it('одновременные заходы ждут один запрос, а не шлют каждый свой', async () => {
    let release: (r: Response) => void = () => {};
    const f = vi.fn(() => new Promise<Response>((r) => { release = r; })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const a = loadAirportMetar(NOW, f);
    const b = loadAirportMetar(NOW, f);
    release(new Response(NEWER, { status: 200 }));
    const [ra, rb] = await Promise.all([a, b]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(ra).toBe(rb);
  });

  it('все сводки за три часа пустые (NIL) — «пустыми», а не погода', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = await loadAirportMetar(NOW, textResponse('METAR UHPP 290130Z NIL\nMETAR UHPP 290100Z NIL\n'));
    expect(read).toEqual({ kind: 'none', reason: 'сводки аэродрома за три часа пришли пустыми (NIL)' });
  });

  it('удачная сводка помнится 5 минут, отказ — минуту', async () => {
    const f = textResponse(NEWER);
    await loadAirportMetar(NOW, f);
    await loadAirportMetar(new Date(NOW.getTime() + 4 * 60_000), f);
    expect(f).toHaveBeenCalledTimes(1);
    await loadAirportMetar(new Date(NOW.getTime() + 6 * 60_000), f);
    expect(f).toHaveBeenCalledTimes(2);

    resetMetarCache();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = vi.fn(async () => { throw new Error('timeout'); }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    await loadAirportMetar(NOW, bad);
    await loadAirportMetar(new Date(NOW.getTime() + 2 * 60_000), bad);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it('после удачной сводки сбой загрузки — последняя сводка и refreshFailed, а не пустой отказ', async () => {
    const f = textResponse(NEWER);
    const ok = await loadAirportMetar(NOW, f);
    expect(ok.kind).toBe('ok');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = vi.fn(async () => { throw new Error('timeout'); }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const again = await loadAirportMetar(new Date(NOW.getTime() + 6 * 60_000), bad);
    expect(again.kind).toBe('ok');
    if (again.kind !== 'ok') throw new Error('ожидалась последняя сводка');
    expect(again.refreshFailed).toBe(true);
    expect(again.stale).toBe(true);
    expect(again.metar.raw).toContain('UHPP 290130Z');
  });

  it('последняя сводка старше 3 часов при сбое — не отдаём её, tooOld', async () => {
    const f = textResponse(NEWER);
    expect((await loadAirportMetar(NOW, f)).kind).toBe('ok');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = vi.fn(async () => { throw new Error('timeout'); }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const later = new Date(NOW.getTime() + 4 * 60 * 60_000);
    const gone = await loadAirportMetar(later, bad);
    expect(gone).toMatchObject({ kind: 'none', tooOld: true });
    if (gone.kind !== 'none') throw new Error('ожидался отказ от слишком старой сводки');
    expect(gone.reason).toMatch(/старше 3 часов/);
  });
});

/** 01.01.2027: /flights отвечал 8 с — страницу держал медленный сервис сводок. */
describe('airportMetarInTime — погода страницу не держит', () => {
  beforeEach(() => { resetMetarCache(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
  function slowFetch() {
    let release: (r: Response) => void = () => {};
    const f = vi.fn(() => new Promise<Response>((r) => { release = r; })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    return { f, answer: (text: string) => release(new Response(text, { status: 200 })) };
  }

  it('медлит — прошлая сводка со своим временем, новая достаётся следующему без второго запроса', async () => {
    await loadAirportMetar(NOW, textResponse(OLDER));
    const { f, answer } = slowFetch();
    const first = airportMetarInTime(at(10), f);
    await vi.advanceTimersByTimeAsync(METAR_PATIENCE_MS);
    expect(await first).toMatchObject({ kind: 'ok', stale: false, metar: { observedAt: '2026-10-29T01:00:00.000Z' } });
    answer(NEWER);
    await vi.advanceTimersByTimeAsync(0);
    expect(await airportMetarInTime(at(11), f)).toMatchObject({ kind: 'ok', metar: { observedAt: '2026-10-29T01:30:00.000Z' } });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('показать нечего или прошлая сводка уже стара — «отвечает медленно», а не старая под видом новой', async () => {
    const cold = airportMetarInTime(NOW, slowFetch().f);
    await vi.advanceTimersByTimeAsync(METAR_COLD_PATIENCE_MS);
    expect(await cold).toEqual({ kind: 'failed', reason: 'сервис сводок отвечает медленно' });
    resetMetarCache();
    await loadAirportMetar(NOW, textResponse(NEWER));
    const old = airportMetarInTime(at(100), slowFetch().f);
    await vi.advanceTimersByTimeAsync(METAR_COLD_PATIENCE_MS);
    expect((await old).kind).toBe('failed');
  });
});

describe('<AirportWeather>', () => {
  afterEach(cleanup);
  const ok = (stale: boolean): MetarRead => ({ kind: 'ok', metar: parseMetar(NEWER, NOW)!, stale });

  it('сводка словами, время по Камчатке, чьё наблюдение и что не для полётов', () => {
    render(<AirportWeather read={ok(false)} />);
    expect(screen.getByText('13:30 по Камчатке')).toBeTruthy();
    expect(screen.getByText(/6\s*м\/с СЗ, порывы 11/)).toBeTruthy();
    expect(screen.getByText('4000 м')).toBeTruthy();
    expect(screen.getByText(/слабый ливневый снег/)).toBeTruthy();
    expect(screen.getByText('Метеостанция Елизово (Росгидромет)')).toBeTruthy();
    expect(screen.getByText(METAR_ATTRIBUTION)).toBeTruthy();
    expect(METAR_ATTRIBUTION).toMatch(/Росгидромет/);
    expect(METAR_ATTRIBUTION).toMatch(/Не для планирования полётов/);
    expect(screen.getByText(NEWER)).toBeTruthy();
  });

  it('старая сводка — сказано, что старая, с датой', () => {
    render(<AirportWeather read={ok(true)} />);
    expect(screen.getByText(/13:30 29\.10 по Камчатке — старше 90 минут, новой нет/)).toBeTruthy();
  });


  it('сбой обновления — последняя сводка на месте и строка «не обновилась»', () => {
    const { container } = render(<AirportWeather read={{ ...ok(false), stale: true, refreshFailed: true }} />);
    expect(screen.getByText(/Сводка за 13:30 29\.10 по Камчатке не обновилась/)).toBeTruthy();
    expect(screen.getByText(/6\s*м\/с СЗ, порывы 11/)).toBeTruthy();
    expect(container.textContent).toMatch(/Показана последняя полученная сводка/);
  });

  it('последняя сводка старше 3 часов — не показывается, сказано что данных нет', () => {
    const { container } = render(<AirportWeather read={{ kind: 'none', reason: 'последняя полученная сводка старше 3 часов', tooOld: true }} />);
    expect(screen.getByText('Данных о погоде сейчас нет.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/северо-западный|видимость|°C|не обновилась/);
  });
  it('не загрузилась — причина словами, погоды не выдумано', () => {
    const { container } = render(<AirportWeather read={{ kind: 'failed', reason: 'сервис сводок не ответил (timeout)' }} />);
    expect(screen.getByText(/Сводка погоды аэропорта не загрузилась: сервис сводок не ответил/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/ветер|видимость|°C/);
  });

  it('сводок нет — «нет», а не «ясно»', () => {
    render(<AirportWeather read={{ kind: 'none', reason: 'за три часа сводок аэродрома нет' }} />);
    expect(screen.getByText('За три часа сводок погоды аэродрома нет.')).toBeTruthy();
  });
});


  it('CAVOK — три цифры, короткая фраза, без янтарной плашки и без «рейсам не мешает»', () => {
    const metar = parseMetar('UHPP 290130Z 33005MPS CAVOK M07/M18 Q1012 NOSIG', NOW)!;
    const { container } = render(<AirportWeather read={{ kind: 'ok', metar, stale: false }} />);
    expect(container.querySelector('.wx-verdict')).toBeNull();
    const t = container.textContent ?? '';
    expect(t).toMatch(/−7\s*°C/);
    expect(t).toMatch(/5\s*м\/с СЗ/);
    expect(t).toMatch(/10\s*км\+/);
    expect(t).toMatch(/Без осадков, облаков ниже 1500/);
    expect(t).not.toMatch(/рейсам не мешает|всё спокойно|ничего не мешает/);
    expect(t).toContain('Метеостанция Елизово (Росгидромет)');
    expect(t).toMatch(/Точка росы −18/);
    expect(t).toMatch(/Давление 1012/);
    expect(container.querySelector('details code')!.textContent).toContain('CAVOK');
  });

  it('угроза из сводки — янтарная плашка со словом парсера, не красная; явление не теряется', () => {
    const metar = parseMetar('UHPP 290130Z 31012G20MPS 0400 +SN BLSN VV002 M04/M05 Q0990 WS R34L R/SNOCLO NOSIG', NOW)!;
    const { container } = render(<AirportWeather read={{ kind: 'ok', metar, stale: false }} />);
    const v = container.querySelector('.wx-verdict')!;
    expect(v).toBeTruthy();
    expect(v.textContent).toMatch(/аэродром закрыт из-за снега/);
    expect(v.textContent).toMatch(/метель/);
    expect(v.textContent).toMatch(/небо не видно/);
    expect(v.textContent).toMatch(/сдвиг ветра/);
    expect(container.textContent).toMatch(/сильный снег/);
    expect(v.className).toBe('wx-verdict');
    expect(v.className).not.toMatch(/red|danger|error/);
  });

describe('Кузьмич: погода аэропорта рядом с табло', () => {
  it('строка сводки — с чьим наблюдением и «не для полётов»; причиной задержки погода не названа', async () => {
    const { metarLine } = await import('@/lib/kuzmich/flight-tool');
    const line = metarLine({ kind: 'ok', metar: parseMetar(NEWER, NOW)!, stale: false });
    expect(line).toContain('сводка за 13:30');
    expect(line).toContain('слабый ливневый снег');
    expect(line).toMatch(/метеостанции аэропорта/);
    expect(line).toMatch(/не для планирования полётов/);
    expect(line).not.toMatch(/из-за|причин/);
    expect(metarLine({ kind: 'ok', metar: parseMetar(NEWER, NOW)!, stale: true })).toContain('старая сводка, за 13:30 29.10');
    expect(metarLine({ kind: 'failed', reason: 'сервис сводок ответил HTTP 503' })).toBe('Сводка погоды аэропорта не загрузилась: сервис сводок ответил HTTP 503.');
  });

  it('табло не прочиталось — погода всё равно сказана, «задержек нет» — нет', async () => {
    const { flightBoardText } = await import('@/lib/kuzmich/flight-tool');
    const failed = { kind: 'failed' as const, reason: 'сайт аэропорта не ответил' };
    const text = flightBoardText(
      { departures: failed, arrivals: failed, fetchedAt: NOW.toISOString() },
      {},
      { kind: 'ok', metar: parseMetar(NEWER, NOW)!, stale: false },
    );
    expect(text).toContain('Погода в аэропорту');
    expect(text).toContain('Это не значит, что задержек нет');
  });
});
