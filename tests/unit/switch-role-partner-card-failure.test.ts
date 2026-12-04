/**
 * Смена роли, у которой не завелась карточка партнёра (#3961, пункт 4).
 *
 * До 03.12 отказ ensurePartnerForRole глушился `.catch(() => null)`: роль
 * менялась, кабинет оставался пустым, и в логе не было ни строки. Теперь смена
 * роли проходит (кабинет оператора доведёт карточку сам, getOperatorPartnerId),
 * но отказ пишется в лог с ролью и SQLSTATE.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const calls = vi.hoisted(() => ({ sql: [] as string[] }));

vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: async (sql: string) => {
      calls.sql.push(sql);
      if (/SELECT id, email, name, role, preferences FROM users/.test(sql)) {
        return {
          rows: [{ id: '00000000-0000-4000-8000-000000000001', email: 'x@test', name: 'Тест', role: 'tourist', preferences: { roles: ['tourist', 'operator'] } }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
  },
}));

vi.mock('@/lib/auth/middleware', () => ({
  requireAuth: async () => ({ userId: '00000000-0000-4000-8000-000000000001', email: 'x@test', role: 'tourist' }),
}));

vi.mock('@/lib/auth/jwt', () => ({ createToken: async () => 'test-token' }));

const ensure = vi.hoisted(() => ({ fail: true }));
vi.mock('@/lib/auth/partner-profile', () => ({
  ensurePartnerForRole: async () => {
    if (ensure.fail) throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    return 'p-1';
  },
}));

function req(): NextRequest {
  return new NextRequest('http://localhost/api/auth/switch-role', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.1.1' },
    body: JSON.stringify({ role: 'operator' }),
  });
}

describe('смена роли без карточки партнёра', () => {
  beforeEach(() => {
    calls.sql = [];
    vi.restoreAllMocks();
  });

  it('отказ заведения карточки виден в логе с ролью и SQLSTATE, смена роли проходит', async () => {
    ensure.fail = true;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await import('@/app/api/auth/switch-role/route');
    const res = await POST(req());
    expect(res).toBeInstanceOf(NextResponse);
    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; data: { role: string } };
    expect(body.success).toBe(true);
    expect(body.data.role).toBe('operator');
    const lines = errors.mock.calls.map((c) => c.map(String).join(' '));
    expect(lines.some((l) => l.includes('карточка партнёра для роли operator не заведена') && l.includes('57014'))).toBe(true);
    // Строка сессии записана: токен рабочий.
    expect(calls.sql.some((s) => s.includes('INSERT INTO user_sessions'))).toBe(true);
  });

  it('карточка заведена — строки об отказе нет', async () => {
    ensure.fail = false;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await import('@/app/api/auth/switch-role/route');
    const res = await POST(req());
    expect(res.status).toBe(200);
    const lines = errors.mock.calls.map((c) => c.map(String).join(' '));
    expect(lines.some((l) => l.includes('не заведена'))).toBe(false);
  });
});
