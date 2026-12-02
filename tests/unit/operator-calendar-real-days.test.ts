// @vitest-environment node
/**
 * Закрытие дат тура оператором: только настоящие дни календаря (проверка
 * пишущих маршрутов 02.12).
 *
 * «2026-02-31» проходил проверку формы, а разбор даты переносил его на март:
 * для продажи закрывались не те дни, о которых просил оператор. Теперь такой
 * день — отказ словами, и до базы запрос не доходит. Судится вызовом роута;
 * вход, база и закрытие дат подменены.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ query: vi.fn(), close: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.query } }));
vi.mock('@/lib/operators/team-access', () => ({
  requireOperatorTeam: async () => ({ partnerId: 'partner-1', userId: 'user-1' }),
}));
vi.mock('@/lib/tours/availability-close', () => ({ closeTourDates: mocks.close }));

import { POST, DELETE } from '@/app/api/operator/calendar/block/route';

const send = (method: 'POST' | 'DELETE', body: unknown) => {
  const req = new NextRequest('http://localhost/api/operator/calendar/block', {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return method === 'POST' ? POST(req) : DELETE(req);
};

beforeEach(() => {
  mocks.query.mockReset();
  mocks.close.mockReset();
});

describe.each(['POST', 'DELETE'] as const)('%s /api/operator/calendar/block', (method) => {
  it('дня, которого нет в календаре, — 400 словами, ни база, ни закрытие дат не зовутся', async () => {
    for (const [startDate, endDate, word] of [
      ['2026-02-30', '2026-03-05', 'Дата начала'],
      ['2026-04-01', '2026-04-31', 'Дата конца'],
      ['2026-13-01', '2026-13-02', 'Дата начала'],
    ] as const) {
      const res = await send(method, { tourId: 7, startDate, endDate });
      expect(res.status, `${startDate}..${endDate}`).toBe(400);
      expect((await res.json() as { error: string }).error).toBe(`${word}: такого дня нет в календаре`);
    }
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it('настоящий високосный день проходит проверку формы и идёт дальше — к проверке владения туром', async () => {
    mocks.query.mockResolvedValue({ rows: [] });
    const res = await send(method, { tourId: 7, startDate: '2028-02-28', endDate: '2028-02-29' });
    expect(res.status).toBe(404);
    expect(mocks.query).toHaveBeenCalled();
  });
});
