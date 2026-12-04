/**
 * Скан безопасности 25.11, находка 2: брони и туры «Камчатской рыбалки» идут к
 * партнёру с ключом платформы без фильтра по вызывающему, а роль оператора
 * любой берёт при регистрации. Оператору — 403, пускается только admin.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const state = vi.hoisted(() => ({ role: 'operator' as string }));

vi.mock('@/lib/auth/middleware', () => ({
  requireRole: async (_req: unknown, roles: string[]) =>
    roles.includes(state.role)
      ? { userId: 'u1', role: state.role }
      : NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
}));

describe('находка 2: «Камчатская рыбалка» — только admin', () => {
  beforeEach(() => {
    delete process.env.KAMCHATKA_FISHING_API_KEY;
    delete process.env.KAMCHATKA_FISHING_API_SECRET;
  });

  const req = (path: string, init?: RequestInit) =>
    new NextRequest(new URL(path, 'http://localhost'), init as never);

  it('оператор получает 403 на брони (GET и POST) и туры', async () => {
    state.role = 'operator';
    const bookings = await import('@/app/api/partners/kamchatka-fishing/bookings/route');
    const tours = await import('@/app/api/partners/kamchatka-fishing/tours/route');
    expect((await bookings.GET(req('/api/partners/kamchatka-fishing/bookings'))).status).toBe(403);
    expect(
      (await bookings.POST(req('/api/partners/kamchatka-fishing/bookings', { method: 'POST', body: '{}' }))).status,
    ).toBe(403);
    expect((await tours.GET(req('/api/partners/kamchatka-fishing/tours'))).status).toBe(403);
  });

  it('администратор проходит проверку роли', async () => {
    state.role = 'admin';
    const bookings = await import('@/app/api/partners/kamchatka-fishing/bookings/route');
    const tours = await import('@/app/api/partners/kamchatka-fishing/tours/route');
    expect((await bookings.GET(req('/api/partners/kamchatka-fishing/bookings'))).status).not.toBe(403);
    expect((await tours.GET(req('/api/partners/kamchatka-fishing/tours'))).status).not.toBe(403);
  });
});

