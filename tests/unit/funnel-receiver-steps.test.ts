/**
 * Приёмник маяка /api/funnel (#3951): шаги начала заявки (lead_start,
 * stay_request_start) пишет, а серверные шаги — заявка записана и черновик
 * агента — с витрины принять нельзя: их пишет только сервер, иначе число
 * заявок накручивается одним запросом. Судим исполнением роута, не текстом.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import { POST } from '@/app/api/funnel/route';
import { SERVER_FUNNEL_STEPS } from '@/lib/funnel/steps';

let n = 0;
function post(step: string): Promise<Response> {
  n += 1;
  return POST(new NextRequest('http://localhost/api/funnel', {
    method: 'POST',
    // Свой адрес на каждый запрос — лимит частоты не мешает проверке.
    headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0', 'x-forwarded-for': `10.9.0.${n}` },
    body: JSON.stringify({ step, entity_id: 'x' }),
  }));
}

beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [], rowCount: 1 }); });

describe('приёмник маяка и шаги заявки (#3951)', () => {
  it.each(['lead_start', 'stay_request_start'])('шаг начала «%s» записывается', async (step) => {
    const res = await post(step);
    expect(res.status).toBe(204);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![1]![0]).toBe(step);
  });

  it.each([...SERVER_FUNNEL_STEPS])('серверный шаг «%s» с витрины не принимается и не пишется', async (step) => {
    const res = await post(step);
    expect(res.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});
