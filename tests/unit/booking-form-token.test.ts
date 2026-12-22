/**
 * Токен формы брони (#4477): выдача, гашение и то, как его берёт форма.
 *
 * Срок, чужой аккаунт, чужой тур и повтор решает один UPDATE — его судит
 * настоящая база (tests/integration/booking-writers.pg.test.ts). Здесь то, что
 * до базы не доходит, исходы «не смогли» и сам роут выдачи.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

const { queryMock, sessionMock, checkMock } = vi.hoisted(() => ({ queryMock: vi.fn(), sessionMock: vi.fn(), checkMock: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/leads/lead-session', () => ({ requireLeadSession: (...a: unknown[]) => sessionMock(...a) }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: () => ({ check: (ip: string) => checkMock(ip) }), getTrustedClientIp: () => '203.0.113.9' }));

import { BOOKING_FORM_TOKEN_TTL_MIN, claimBookingFormToken, issueBookingFormToken } from '@/lib/bookings/form-token';
import { BOOKING_TOKEN_FAILED_TEXT, bookingFormToken } from '@/lib/bookings/form-token-client';
import { POST } from '@/app/api/hub/bookings/form-token/route';

const USER = '11111111-2222-3333-4444-555555555555';
const TOKEN = 'T'.repeat(32);
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const inserted = () => queryMock.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO booking_form_tokens'))?.[1] as unknown[] | undefined;

beforeEach(() => {
  vi.unstubAllGlobals();
  queryMock.mockReset().mockResolvedValue({ rows: [] });
  sessionMock.mockReset().mockResolvedValue({ user: { userId: USER }, messenger: null });
  checkMock.mockReset().mockReturnValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('выдача', () => {
  it('токен случайный, живёт два часа, в базу уходит только его sha256', async () => {
    const a = await issueBookingFormToken(USER, 79);
    const params = inserted();
    const b = await issueBookingFormToken(USER, 79);
    if (a.kind !== 'ok' || b.kind !== 'ok') throw new Error('токен не выдан');
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(b.token).not.toBe(a.token);
    expect(params).toEqual([sha(a.token), USER, 79, BOOKING_FORM_TOKEN_TTL_MIN]);
    expect(BOOKING_FORM_TOKEN_TTL_MIN).toBe(120);
    expect(JSON.stringify(queryMock.mock.calls)).not.toContain(a.token);
  });

  it('тура нет — «no_tour»; прочий отказ базы — «failed» с SQLSTATE в логе', async () => {
    const insertFails = (err: object) => queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT')) throw Object.assign(new Error('отказ базы'), err);
      return { rows: [] };
    });
    insertFails({ code: '23503', constraint: 'booking_form_tokens_tour_id_fkey' });
    expect(await issueBookingFormToken(USER, 79)).toEqual({ kind: 'no_tour' });
    // Нет аккаунта — не «нет тура».
    insertFails({ code: '23503', constraint: 'booking_form_tokens_user_id_fkey' });
    expect(await issueBookingFormToken(USER, 79)).toEqual({ kind: 'failed' });
    insertFails({ code: '57P01' });
    expect(await issueBookingFormToken(USER, 79)).toEqual({ kind: 'failed' });
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('sqlstate=57P01');
  });
});

describe('гашение', () => {
  it('не токен — отказ, базу не спрашиваем', async () => {
    for (const t of [undefined, null, '', 'короткий', `${TOKEN}x`, `${TOKEN.slice(1)};`]) {
      expect(await claimBookingFormToken(t, USER, 79), String(t)).toBe('refused');
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('погашена одна строка — «ok», ни одной — «refused», база не ответила — «failed», а не отказ (§4.0)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: '1' }] });
    expect(await claimBookingFormToken(TOKEN, USER, 79)).toBe('ok');
    expect(queryMock.mock.calls[0]![1]).toEqual([sha(TOKEN), USER, 79]);
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await claimBookingFormToken(TOKEN, USER, 79)).toBe('refused');
    queryMock.mockRejectedValueOnce(Object.assign(new Error('обрыв'), { code: '57P01' }));
    expect(await claimBookingFormToken(TOKEN, USER, 79)).toBe('failed');
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('sqlstate=57P01');
  });
});

describe('роут выдачи', () => {
  const ask = (body: unknown = { tour_id: 79 }) => POST(new NextRequest('https://vedarai.ru/api/hub/bookings/form-token', { method: 'POST', body: JSON.stringify(body) }));

  it('токен — аккаунту сессии на названный тур, ответ не кэшируется', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token } = await res.json() as { token: string };
    expect(inserted()?.slice(0, 3)).toEqual([sha(token), USER, 79]);
  });

  it('без входа — тот же 401, что у двери брони; ничего не записано', async () => {
    sessionMock.mockResolvedValue(NextResponse.json({ code: 'login_required' }, { status: 401 }));
    expect((await ask()).status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('частые запросы — 429, тур не назван — 400, тура нет — 404, база не ответила — 503', async () => {
    checkMock.mockReturnValueOnce(false);
    expect((await ask()).status).toBe(429);
    expect((await ask({})).status).toBe(400);
    expect((await ask({ tour_id: 'тур' })).status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
    queryMock.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(Object.assign(new Error('fk'), { code: '23503', constraint: 'booking_form_tokens_tour_id_fkey' }));
    const gone = await ask();
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: 'Тур не найден или снят с витрины.' });
    queryMock.mockRejectedValue(new Error('обрыв'));
    expect((await ask()).status).toBe(503);
  });
});

describe('форма берёт токен перед отправкой', () => {
  const server = (r: Response | Error) => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => { if (r instanceof Error) throw r; return r; });
    vi.stubGlobal('fetch', f);
    return f;
  };

  it('ответ сервера — токен; спрошен названный тур', async () => {
    const f = server(new Response(JSON.stringify({ token: TOKEN })));
    expect(await bookingFormToken(79)).toBe(TOKEN);
    expect(f.mock.calls[0]![0]).toBe('/api/hub/bookings/form-token');
    expect(JSON.parse(String(f.mock.calls[0]![1]?.body))).toEqual({ tour_id: 79 });
  });

  it('вход просрочен — токена нет без ошибки: дверь брони ответит 401, и форма уведёт на вход', async () => {
    server(new Response('{}', { status: 401 }));
    expect(await bookingFormToken(79)).toBeUndefined();
  });

  it('прочий отказ — слова человеку, а не бронь без токена', async () => {
    server(new Response(JSON.stringify({ error: 'Тур не найден или снят с витрины.' }), { status: 404 }));
    await expect(bookingFormToken(79)).rejects.toThrow('Тур не найден или снят с витрины.');
    server(new Response('<html>', { status: 502 }));
    await expect(bookingFormToken(79)).rejects.toThrow(BOOKING_TOKEN_FAILED_TEXT);
    server(new Response('{}', { status: 200 }));
    await expect(bookingFormToken(79)).rejects.toThrow(BOOKING_TOKEN_FAILED_TEXT);
    server(new TypeError('Failed to fetch'));
    await expect(bookingFormToken(79)).rejects.toThrow(BOOKING_TOKEN_FAILED_TEXT);
  });
});
