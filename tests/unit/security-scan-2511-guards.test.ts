/**
 * Сторожа скана безопасности 25.11 (PR #3831), которых не было у находок 1 и 2
 * и у фильтра видимости в поиске Кузьмича.
 *
 * 1. /api/upload-design писал файл с именем из запроса через path.join —
 *    запись вне public/design. Роут и его страница удалены; вернуть их можно
 *    только вместе с этим тестом.
 * 2. Брони и туры «Камчатской рыбалки» идут к партнёру с ключом платформы без
 *    фильтра по вызывающему, а роль оператора любой берёт при регистрации.
 *    Оператору — 403, пускается только admin.
 * 4. Скрытый совет Telegram-группы (до модерации) не уходит в RAG-контекст и
 *    семантический кэш Кузьмича.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

const state = vi.hoisted(() => ({ role: 'operator' as string }));

vi.mock('@/lib/auth/middleware', () => ({
  requireRole: async (_req: unknown, roles: string[]) =>
    roles.includes(state.role)
      ? { userId: 'u1', role: state.role }
      : NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
}));

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');

describe('находка 1: запись файлов через /api/upload-design', () => {
  it('роута и его страницы нет', () => {
    expect(existsSync(join(ROOT, 'app/api/upload-design/route.ts'))).toBe(false);
    expect(existsSync(join(ROOT, 'public/upload.html'))).toBe(false);
  });
});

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

describe('находка 4: скрытые строки не уходят в поиск Кузьмича', () => {
  it('RAG-контекст: текстовый и «рядом» поиск берут только видимые', () => {
    const src = read('lib/ai/rag-context.ts');
    const queries = src.match(/FROM agent_route_knowledge\s+WHERE[^`]*/g) ?? [];
    expect(queries.length).toBeGreaterThanOrEqual(2);
    for (const q of queries) expect(q).toMatch(/is_visible = TRUE/);
  });
  it('семантический кэш берёт только видимые', () => {
    const src = read('lib/ai/embeddings.ts');
    const q = src.match(/FROM agent_route_knowledge\s+WHERE[^`]*/)?.[0] ?? '';
    expect(q).toMatch(/is_visible = TRUE/);
  });
});
