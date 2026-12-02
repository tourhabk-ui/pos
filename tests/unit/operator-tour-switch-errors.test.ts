// @vitest-environment node
/**
 * Показ и снятие тура оператором: номер тура и отказ базы (проверка пишущих
 * маршрутов 02.12).
 *
 * Номер тура в обоих роутах уходил в SQL как есть: не число база не читала
 * (22P02), и человеку возвращалось 500 с текстом ошибки базы по-английски
 * («Failed to publish tour» и сообщение драйвера). Теперь не число — «тур не
 * найден» без похода в базу, а сбой — русские слова, причина с кодом в логе.
 *
 * Судится вызовом роутов; база, вход и профиль оператора подменены.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: mocks.query, transaction: mocks.transaction }));
vi.mock('@/lib/auth/middleware', () => ({
  requireOperator: async () => ({ userId: 'user-1', role: 'operator', email: 'op@example.test' }),
}));
vi.mock('@/lib/auth/operator-helpers', () => ({ getOperatorPartnerId: async () => 'partner-1' }));

import { POST as deactivate } from '@/app/api/operator/tours/[id]/deactivate/route';
import { POST as publish } from '@/app/api/operator/tours/[id]/publish/route';

const ROUTES = [
  ['снятие с показа', deactivate, 'deactivate'],
  ['показ', publish, 'publish'],
] as const;

function call(route: typeof deactivate, verb: string, id: string) {
  return route(
    new NextRequest(`http://localhost/api/operator/tours/${encodeURIComponent(id)}/${verb}`, { method: 'POST' }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  mocks.query.mockReset();
  mocks.transaction.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe.each(ROUTES)('%s тура', (_name, route, verb) => {
  it('номер не число — 404 «Тур не найден», база не спрашивается', async () => {
    for (const bad of ['abc', '007', '1.5', '-3', '1e3', ' 12', "12' OR 1=1", '9'.repeat(19), '']) {
      const res = await call(route, verb, bad);
      expect(res.status, bad).toBe(404);
      expect((await res.json() as { error: string }).error, bad).toBe('Тур не найден');
    }
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('база отказала — 500 русскими словами, без текста ошибки базы; причина с кодом в логе', async () => {
    mocks.query.mockRejectedValue(Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' }));
    const res = await call(route, verb, '42');
    expect(res.status).toBe(500);
    const body = await res.json() as Record<string, unknown>;
    expect(body.success).toBe(false);
    expect(String(body.error)).toMatch(/^Не удалось .+\. Попробуйте ещё раз\.$/);
    expect(JSON.stringify(body)).not.toMatch(/connection|terminated|Failed|Unknown/);
    expect(body.message).toBeUndefined();
    const logged = vi.mocked(console.error).mock.calls.map((c) => JSON.stringify(c)).join('\n');
    expect(logged).toContain('57P01');
  });

  it('номер числом доходит до базы как есть', async () => {
    mocks.query.mockResolvedValue({ rows: [] });
    const res = await call(route, verb, '42');
    expect(res.status).toBe(404);
    expect(mocks.query.mock.calls[0]![1]).toEqual(['42']);
  });
});
