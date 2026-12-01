// @vitest-environment node
/**
 * Кто доходит до снятых входов регистрации партнёра (#3958, ревью #4030).
 *
 * Счётчик `retired_route_hits` видит только вызов, который Edge пропустил.
 * Тест ИСПОЛНЯЕТ middleware настоящими запросами (как edge-images-head):
 *  - `/api/auth/register-operator` под `/api/auth` открыт гостю — его вызов
 *    дойдёт до 410 и будет посчитан;
 *  - `/api/partners/register` гостю закрыт, как и до снятия: реестр публичных
 *    адресов (зона §7) пускает анонима под `/api/partners` только с GET.
 *    Докстрока роута говорит именно это; откроют адрес гостю — тест
 *    покраснеет, и докстроку надо будет поправить вместе с реестром.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret-at-least-32-bytes-long-000';
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

async function run(path: string, method: string) {
  const { middleware } = await import('../../middleware');
  return middleware(new NextRequest(`https://vedarai.ru${path}`, { method }));
}

const passed = (res: Response) => res.headers.get('x-middleware-next') === '1';

describe('снятые входы регистрации: что видит счётчик', () => {
  it('гость с POST /api/auth/register-operator доходит до роута — вызов будет посчитан', async () => {
    expect(passed(await run('/api/auth/register-operator', 'POST'))).toBe(true);
  });

  it('гость с POST /api/partners/register останавливается на Edge с 401, как и до снятия', async () => {
    const res = await run('/api/partners/register', 'POST');
    expect(passed(res)).toBe(false);
    expect(res.status).toBe(401);
  });
});
