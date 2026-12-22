/**
 * P1c, блок 3: PDF-ваучер туристу в /m — вход и по сессии мини-приложения
 * (cookie vedar_miniapp, 4 часа), когда подпись initData протухла; строгий
 * IDOR: бронь ищется только по аккаунту вошедшего; безопасное имя файла.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: db.query }));
const pdf = vi.hoisted(() => ({ gen: vi.fn(async () => Buffer.from('%PDF-1.4 test')) }));
vi.mock('@/lib/pdf/booking-voucher', () => ({ generateBookingVoucherPDF: pdf.gen }));

import { NextRequest } from 'next/server';
import { POST as voucher, voucherDisposition } from '@/app/api/miniapp/voucher/route';
import { MINIAPP_USER_SQL, MINIAPP_VOUCHER_SQL } from '@/lib/miniapp/my-trip';
import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';

process.env.JWT_SECRET = 'x'.repeat(48);
const USER = '11111111-1111-4111-8111-111111111111';

function sessionCookie(userId: string | null = USER): string {
  const issued = issueMiniappSession({ platform: 'max', messengerId: 777, userId }, { env: { ...process.env, JWT_SECRET: 'x'.repeat(48) } as NodeJS.ProcessEnv });
  if (!issued) throw new Error('JWT_SECRET не задан для теста');
  return MINIAPP_SESSION_COOKIE + '=' + issued.token;
}

function post(headers: Record<string, string>, body: unknown) {
  return voucher(new NextRequest('https://vedarai.ru/api/miniapp/voucher', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
}

const ROW = { id: '101', date: '2099-01-10', participants: 3, total_price: '45000', status: 'confirmed', payment_status: null, tour_name: 'Тур', operator_name: 'Оп' };

beforeEach(() => {
  vi.clearAllMocks();
  db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql === MINIAPP_USER_SQL.max || sql === MINIAPP_USER_SQL.telegram) return { rows: [{ id: USER }] };
    if (sql === MINIAPP_VOUCHER_SQL) return { rows: params?.[1] === USER && params?.[0] === '101' ? [ROW] : [] };
    return { rows: [] };
  });
});

describe('P1c: ваучер по сессии мини-приложения', () => {
  it('без подписи и без сессии — 401, PDF не собирается', async () => {
    const res = await post({}, { ref: '101' });
    expect(res.status).toBe(401);
    expect(pdf.gen).not.toHaveBeenCalled();
  });

  it('подделанная cookie сессии — 401', async () => {
    const res = await post({ cookie: MINIAPP_SESSION_COOKIE + '=v1.abc.def' }, { ref: '101' });
    expect(res.status).toBe(401);
    expect(pdf.gen).not.toHaveBeenCalled();
  });

  it('без initData, но с живой сессией — своя подтверждённая бронь отдаётся PDF без кэша', async () => {
    const res = await post({ cookie: sessionCookie() }, { ref: '101' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="vedar-voucher-101.pdf"');
    const call = db.query.mock.calls.find((c) => c[0] === MINIAPP_VOUCHER_SQL)!;
    expect(call[1]![1]).toBe(USER);
  });

  it('IDOR: по сессии чужая бронь — 404, выборка ограничена аккаунтом сессии', async () => {
    const res = await post({ cookie: sessionCookie() }, { ref: '202' });
    expect(res.status).toBe(404);
    expect(pdf.gen).not.toHaveBeenCalled();
    const call = db.query.mock.calls.find((c) => c[0] === MINIAPP_VOUCHER_SQL)!;
    expect(call[1]).toEqual(['202', USER, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    expect(MINIAPP_VOUCHER_SQL).toMatch(/b\.user_id = \$2::uuid/);
  });

  it('протухшая initData + живая сессия — ваучер открывается', async () => {
    const res = await post({ cookie: sessionCookie(), 'x-vedar-platform': 'max', 'x-vedar-init-data': 'auth_date=1&hash=00' }, { ref: '101' });
    expect(res.status).toBe(200);
  });

  it('имя файла — только цифры', () => {
    expect(voucherDisposition('101"; x=\r\n')).toBe('inline; filename="vedar-voucher-101.pdf"');
    expect(voucherDisposition('abc')).toBe('inline; filename="vedar-voucher-booking.pdf"');
  });
});
