// @vitest-environment node
/**
 * Выход и стойки вылета по раскрытию карточки (владелец, 05.12.2026).
 *
 * Карточка pkc.aero — фикстура-выдержка с живой страницы dep-hz-2726630
 * (HZ-5685, 05.12.2026). В тестах на живой сайт никто не ходит: fetch подменён.
 * Проверяется: строгий разбор шаблона (несовпадение — отказ, не догадка), окно
 * вылета, кэш и single-flight, потолки, таймаут, выключатель, маршрут
 * (id только из снимка, заголовки, коды ответов).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import {
  parseGateCard, gateEligible, createGateService, gateService,
  GATE_AIRPORT_PER_MIN, GATE_CLIENT_PER_MIN, GATE_BREAKER_MS, GATE_TTL_MS, PKC_CARD_BASE,
} from '@/lib/flights/pkc-gate';
import {
  parsePkcBoard, resetPkcBoardCache, kamchatkaClock, type BoardFlight,
} from '@/lib/flights/pkc-board';
import { GET } from '@/app/api/flights/gate/route';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';

const CARD = readFileSync(join(process.cwd(), 'tests/fixtures/pkc-card/dep-hz-2726630.html'), 'utf8');
const ID = 'dep-hz-2726630';

function card(location: string, o: { numId?: string; type?: string } = {}): string {
  return `<div class="flight-info-rw flight-info-rw--bot">
<div class="flight-info-cl"><div class="flight-item-unit">
<div class="flight-item-subtitle">Расположение</div>
<div class="flight-item-text">${location}</div></div></div></div>
<input type="hidden" name="NUM" value="HZ-5685">
<input type="hidden" name="NUM_ID" value="${o.numId ?? 'HZ-2726630'}">
<input type="hidden" name="TYPE" value="${o.type ?? 'dep'}">`;
}

describe('parseGateCard', () => {
  it('живая карточка: выход 5, стойки 3, 4, 5', () => {
    expect(parseGateCard(CARD, ID)).toEqual({ kind: 'ok', info: { gate: '5', counters: '3, 4, 5' } });
  });

  it('пустое «Расположение» — табло ещё не назвало, это не сбой', () => {
    expect(parseGateCard(card('\n\t\t\t'), ID)).toEqual({ kind: 'ok', info: { gate: null, counters: null } });
  });

  it('только выход или только стойки; диапазон стоек', () => {
    expect(parseGateCard(card('Выход на посадку 12<br>'), ID)).toEqual({ kind: 'ok', info: { gate: '12', counters: null } });
    expect(parseGateCard(card('Стойки регистрации 3-5<br>'), ID)).toEqual({ kind: 'ok', info: { gate: null, counters: '3–5' } });
    expect(parseGateCard(card('Выход на посадку&nbsp;5<br>Стойки&nbsp;регистрации 7<br>'), ID)).toEqual({ kind: 'ok', info: { gate: '5', counters: '7' } });
  });

  it('шаблон не тот — отказ, а не догадка', () => {
    expect(parseGateCard('<html><body>Технические работы</body></html>', ID).kind).toBe('mismatch');
    expect(parseGateCard(CARD.replace('Расположение', 'Размещение'), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход 5<br>'), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход на посадку 5<br>Терминал B<br>'), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход на посадку 5 <b>x</b><br>'), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход на посадку 5<br>Выход на посадку 6<br>'), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход на посадку <br>'), ID).kind).toBe('mismatch');
  });

  it('карточка чужого рейса или прилёта — отказ', () => {
    expect(parseGateCard(card('Выход на посадку 5<br>', { numId: 'HZ-1' }), ID).kind).toBe('mismatch');
    expect(parseGateCard(card('Выход на посадку 5<br>', { type: 'arr' }), ID).kind).toBe('mismatch');
    expect(parseGateCard(CARD, 'dep-hz-999').kind).toBe('mismatch');
  });
});

const NOW = new Date('2026-12-05T04:00:00Z'); // 16:00 по Камчатке
const base: BoardFlight = {
  direction: 'dep', flight: 'HZ-5685', airline: 'Аврора', city: 'Хабаровск', cityCode: 'KHV',
  status: null, statusKind: 'other', scheduledAt: '2026-12-05T04:45:00.000Z', expectedAt: null,
  lateMinutes: null, note: null, cardId: ID,
};
const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

describe('gateEligible: только вылет в ближайшие 4 часа', () => {
  it('вылет в окне — да', () => {
    expect(gateEligible(base, NOW)).toBe(true);
    expect(gateEligible({ ...base, scheduledAt: at(239) }, NOW)).toBe(true);
    expect(gateEligible({ ...base, scheduledAt: at(-10) }, NOW)).toBe(true);
  });
  it('прилёт, отмена, далёкий и давний рейс, нет карточки — нет', () => {
    expect(gateEligible({ ...base, direction: 'arr', cardId: 'arr-ptk-1' }, NOW)).toBe(false);
    expect(gateEligible({ ...base, statusKind: 'cancelled' }, NOW)).toBe(false);
    expect(gateEligible({ ...base, scheduledAt: at(241) }, NOW)).toBe(false);
    expect(gateEligible({ ...base, scheduledAt: at(-16) }, NOW)).toBe(false);
    expect(gateEligible({ ...base, cardId: null }, NOW)).toBe(false);
    expect(gateEligible({ ...base, cardId: undefined }, NOW)).toBe(false);
    expect(gateEligible({ ...base, cardId: 'dep-../x' }, NOW)).toBe(false);
  });
  it('задержка двигает рейс по ожидаемому времени', () => {
    expect(gateEligible({ ...base, scheduledAt: at(30), expectedAt: at(300) }, NOW)).toBe(false);
    expect(gateEligible({ ...base, scheduledAt: at(-120), expectedAt: at(60) }, NOW)).toBe(true);
  });
});

const ROW = (o: { id: string; time: string; date: string; flight: string }) => `
<a href="/board/${o.id}/" class="table-flex__row table-flex__row--link">
<div class="table-flex__td table-flex__td--type1"><span class="board__text">${o.time}</span><span class="board__text-extra">${o.date} </span></div>
<div class="table-flex__td table-flex__td--type2"><span>${o.flight}</span></div>
<div class="table-flex__td table-flex__td--type3"><div class="table-aircompany-logo-alt">Аврора</div></div>
<div class="table-flex__td table-flex__td--type4"><span class="board__text">Хабаровск</span><span class="board__text-extra">KHV</span></div>
<div class="table-flex__td table-flex__td--type5"></div>
<div class="table-flex__td table-flex__td--type6"></div>
<div class="table-flex__td table-flex__td--type7"></div>
</a>`;
const HEAD = '<div class="table-flex__th table-flex__th--type1"></div>';

describe('снимок табло хранит id карточки', () => {
  it('cardId — из ссылки, необычный вид — null', () => {
    const html = `${HEAD}${ROW({ id: 'dep-hz-2726630', time: '16:45', date: '05.12', flight: 'HZ-5685' })}${ROW({ id: 'dep-HZ 1', time: '17:45', date: '05.12', flight: 'HZ-1' })}`;
    const r = parsePkcBoard(html, 'dep', NOW);
    if (r.kind !== 'ok') throw new Error('ожидался разбор');
    expect(r.flights.map((f) => f.cardId)).toEqual(['dep-hz-2726630', null]);
  });
});

function svc(fetchImpl: typeof fetch, extra: { timeoutMs?: number } = {}) {
  let t = 1_000_000;
  const s = createGateService({ fetchImpl, now: () => t, ...extra });
  return { s, tick: (ms: number) => { t += ms; }, clock: () => t };
}
const okFetch = () => vi.fn(async () => new Response(CARD, { status: 200 })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe('сервис выхода: кэш, single-flight, потолки', () => {
  afterEach(() => vi.restoreAllMocks());

  it('карточка по адресу из id, свой агент; кэш 2,5 мин, потом снова', async () => {
    const f = okFetch();
    const { s, tick } = svc(f);
    const a = await s.read(ID);
    expect(a).toMatchObject({ kind: 'ok', gate: '5', counters: '3, 4, 5' });
    const [url, init] = (f as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${PKC_CARD_BASE}${ID}/`);
    expect((init.headers as Record<string, string>)['user-agent']).toMatch(/VedarBot/);
    tick(GATE_TTL_MS - 1000);
    expect(await s.read(ID)).toBe(a);
    expect(f).toHaveBeenCalledTimes(1);
    tick(2000);
    await s.read(ID);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('fetchedAt — момент получения данных, а не запроса клиента', async () => {
    const { s, tick, clock } = svc(okFetch());
    const a = await s.read(ID);
    const got = clock();
    tick(60_000);
    const b = await s.read(ID);
    expect(b).toMatchObject({ kind: 'ok', fetchedAt: new Date(got).toISOString() });
    expect(a).toBe(b);
  });

  it('одновременные раскрытия одного рейса — один запрос', async () => {
    let release: (r: Response) => void = () => {};
    const f = vi.fn(() => new Promise<Response>((r) => { release = r; })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const { s } = svc(f);
    const a = s.read(ID); const b = s.read(ID); const c = s.read(ID);
    release(new Response(CARD, { status: 200 }));
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(ra).toBe(rb); expect(rb).toBe(rc);
  });

  it(`потолок на аэропорт: ${GATE_AIRPORT_PER_MIN} запросов в минуту, дальше без запроса; через минуту снова`, async () => {
    const f = vi.fn(async (url: string) => {
      const id = String(url).split('/board/')[1].replace(/\/$/, '');
      return new Response(card('Выход на посадку 5<br>', { numId: id.replace(/^dep-/, '').toUpperCase() }), { status: 200 });
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const { s, tick } = svc(f);
    for (let i = 0; i < GATE_AIRPORT_PER_MIN; i++) {
      expect((await s.read(`dep-x-${i}`)).kind).toBe('ok');
    }
    expect(f).toHaveBeenCalledTimes(GATE_AIRPORT_PER_MIN);
    expect(await s.read('dep-x-over')).toEqual({ kind: 'unavailable', reason: 'airport_limit' });
    expect(f).toHaveBeenCalledTimes(GATE_AIRPORT_PER_MIN);
    tick(60_001);
    expect((await s.read('dep-x-over')).kind).toBe('ok');
    expect(f).toHaveBeenCalledTimes(GATE_AIRPORT_PER_MIN + 1);
  });

  it('попадание в кэш потолок аэропорта не тратит', async () => {
    const f = okFetch();
    const { s } = svc(f);
    for (let i = 0; i < 50; i++) await s.read(ID);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it(`потолок на клиента: ${GATE_CLIENT_PER_MIN} в минуту, клиенты не мешают друг другу`, () => {
    const { s, tick } = svc(okFetch());
    for (let i = 0; i < GATE_CLIENT_PER_MIN; i++) expect(s.allowClient('1.1.1.1')).toBe(true);
    expect(s.allowClient('1.1.1.1')).toBe(false);
    expect(s.allowClient('2.2.2.2')).toBe(true);
    tick(60_001);
    expect(s.allowClient('1.1.1.1')).toBe(true);
  });
});

describe('сервис выхода: сбои и выключатель', () => {
  afterEach(() => vi.restoreAllMocks());

  it('таймаут — «недоступно», запрос оборван', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
      init.signal!.addEventListener('abort', () => rej(init.signal!.reason));
    })) as unknown as typeof fetch;
    const { s } = svc(f, { timeoutMs: 20 });
    expect(await s.read(ID)).toEqual({ kind: 'unavailable', reason: 'upstream' });
  });

  it('HTTP 503 и несовпадение шаблона — «недоступно» и не кэшируется', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f503 = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const a = svc(f503);
    expect(await a.s.read(ID)).toEqual({ kind: 'unavailable', reason: 'upstream' });
    await a.s.read(ID);
    expect(f503).toHaveBeenCalledTimes(2);

    const fBad = vi.fn(async () => new Response('<html>new layout</html>', { status: 200 })) as unknown as typeof fetch;
    const b = svc(fBad);
    expect(await b.s.read(ID)).toEqual({ kind: 'unavailable', reason: 'mismatch' });
  });

  it(`три сбоя подряд — выключатель на ${GATE_BREAKER_MS / 60_000} мин; после паузы одна неудачная проба снова размыкает`, async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const { s, tick } = svc(f);
    await s.read('dep-a-1'); await s.read('dep-a-2'); await s.read('dep-a-3');
    expect(f).toHaveBeenCalledTimes(3);
    expect(await s.read('dep-a-4')).toEqual({ kind: 'unavailable', reason: 'breaker' });
    expect(f).toHaveBeenCalledTimes(3);
    tick(GATE_BREAKER_MS - 1000);
    expect((await s.read('dep-a-5')).kind).toBe('unavailable');
    expect(f).toHaveBeenCalledTimes(3);
    tick(2000);
    expect(await s.read('dep-a-6')).toEqual({ kind: 'unavailable', reason: 'upstream' });
    expect(f).toHaveBeenCalledTimes(4);
    expect(await s.read('dep-a-7')).toEqual({ kind: 'unavailable', reason: 'breaker' });
    expect(f).toHaveBeenCalledTimes(4);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('серия сбоев')).length).toBe(2);
  });

  it('удача между сбоями счёт обнуляет; кэш отдаётся и при открытом выключателе', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let n = 0;
    const f = vi.fn(async () => (++n % 3 === 0 ? new Response(CARD, { status: 200 }) : new Response('', { status: 500 }))) as unknown as typeof fetch;
    const { s } = svc(f);
    await s.read('dep-b-1'); await s.read('dep-b-2');
    expect((await s.read(ID)).kind).toBe('ok');
    await s.read('dep-b-3'); await s.read('dep-b-4');
    expect((await s.read('dep-b-5')).kind).toBe('unavailable');
    // два сбоя подряд после удачи — выключатель ещё не открыт, а кэш удачной карточки жив
    expect((await s.read(ID)).kind).toBe('ok');
  });
});

describe('маршрут /api/flights/gate', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    resetPkcBoardCache();
    gateService.reset();
    vi.restoreAllMocks();
  });

  function stubSite(opts: { inMin?: number; flight?: string; id?: string; cardStatus?: number; board503?: boolean } = {}) {
    const t = kamchatkaClock(new Date(Date.now() + (opts.inMin ?? 45) * 60_000).toISOString());
    const dep = `${HEAD}${ROW({ id: opts.id ?? ID, time: t.time, date: t.date, flight: opts.flight ?? 'HZ-5685' })}`;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith('https://pkc.aero/board/?type=arr')) return new Response(HEAD, { status: 200 });
      if (url === 'https://pkc.aero/board/') return opts.board503 ? new Response('', { status: 503 }) : new Response(dep, { status: 200 });
      if (url.startsWith(`${PKC_CARD_BASE}dep-`)) return new Response(opts.cardStatus && opts.cardStatus !== 200 ? '' : CARD, { status: opts.cardStatus ?? 200 });
      throw new Error(`непредвиденный адрес в тесте: ${url}`);
    }) as typeof fetch;
    return urls;
  }
  const req = (id: string, ip = '9.9.9.9') => new NextRequest(`http://localhost/api/flights/gate?id=${encodeURIComponent(id)}`, { headers: { 'x-real-ip': ip } });

  it('вылет в окне: 200, выход и стойки, время получения, noindex, короткий кэш', async () => {
    stubSite();
    const res = await GET(req(ID));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j).toMatchObject({ gate: '5', counters: '3, 4, 5' });
    expect(Number.isNaN(Date.parse(j.fetchedAt))).toBe(false);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('cache-control')).toBe('private, max-age=30');
  });

  it('адрес карточки — из снимка; id вне снимка не приводит ни к одному запросу карточки', async () => {
    const urls = stubSite();
    for (const bad of ['dep-hz-9999999', '../../etc/passwd', 'https://evil.example/x', 'dep-hz-2726630/../x', 'arr-ptk-1', '', 'DEP-HZ-2726630']) {
      const res = await GET(req(bad));
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(urls.filter((u) => u.startsWith(`${PKC_CARD_BASE}dep-`))).toEqual([]);
    expect(urls.every((u) => u.startsWith('https://pkc.aero/board/'))).toBe(true);
  });

  it('вылет вне окна 4 часов — 404 и без запроса карточки', async () => {
    const urls = stubSite({ inMin: 300 });
    expect((await GET(req(ID))).status).toBe(404);
    expect(urls.filter((u) => u.startsWith(`${PKC_CARD_BASE}dep-`))).toEqual([]);
  });

  it('табло не прочиталось — 503; карточка не ответила — 503 без кэша', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubSite({ board503: true });
    const a = await GET(req(ID));
    expect(a.status).toBe(503);
    resetPkcBoardCache();
    stubSite({ cardStatus: 500 });
    const b = await GET(req(ID));
    expect(b.status).toBe(503);
    expect(b.headers.get('cache-control')).toBe('no-store');
    expect(b.headers.get('retry-after')).toBe('60');
  });

  it('лимит клиента — 429 с Retry-After; другой клиент проходит', async () => {
    stubSite();
    for (let i = 0; i < GATE_CLIENT_PER_MIN; i++) expect((await GET(req(ID, '7.7.7.7'))).status).toBe(200);
    const over = await GET(req(ID, '7.7.7.7'));
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toBe('30');
    expect((await GET(req(ID, '8.8.8.8'))).status).toBe(200);
  });

  it('маршрут в реестре публичных (GET), но не в openapi — robots его не открывает', () => {
    expect(isPublicApiPath('/api/flights/gate', 'GET')).toBe(true);
    expect(isPublicApiPath('/api/flights/gate', 'POST')).toBe(false);
    const openapi = readFileSync(join(process.cwd(), 'lib/api/openapi.ts'), 'utf8');
    expect(openapi).not.toMatch(/flights\/gate/);
  });

  it('sw.js этот маршрут не кэширует: любой /api/, кроме отдельно названных, уходит в сеть', () => {
    const sw = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8');
    expect(sw).toMatch(/if \(url\.pathname\.startsWith\('\/api\/'\)\) return;/);
    expect(sw).not.toMatch(/flights\/gate/);
  });

  it('noindex на весь /api в next.config.js — маршрут под правилом', () => {
    const cfg = readFileSync(join(process.cwd(), 'next.config.js'), 'utf8');
    const m = /source: '\/api\/:path\(\(\?!([^']*?)\)\.\*\)'/.exec(cfg);
    expect(m).toBeTruthy();
    const re = new RegExp(`^/api/(?!${m![1]}).*$`);
    expect(re.test('/api/flights/gate')).toBe(true);
    expect(re.test('/api/mcp')).toBe(false);
  });
});
