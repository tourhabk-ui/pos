/**
 * Приём просмотра и две метки строки (#4944, #4945): SOS без сети и ярлык
 * возврата пишутся UPDATE той же строки, а негодная метка не роняет просмотр.
 * Судится исполнением роута с подставной базой.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: (...a: unknown[]) => query(...a),
    connect: async () => ({ query: (...a: unknown[]) => query(...a), release: () => undefined }),
  },
}));

import { POST } from '@/app/api/analytics/hit/route';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let n = 0;

async function post(body: Record<string, unknown>) {
  n += 1;
  const res = await POST(new NextRequest('http://localhost/api/analytics/hit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': CHROME, 'x-forwarded-for': `10.6.0.${n}` },
    body: JSON.stringify({ beacon: true, webdriver: false, ...body }),
  }));
  return { status: res.status, json: await res.json() as { ok: boolean; id?: string | null } };
}

const updates = () => query.mock.calls.filter((c) => /^UPDATE page_views SET (via_offline_sos|return_bucket)/.test(String(c[0])));

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) => (String(sql).startsWith('INSERT INTO page_views') ? { rows: [{ id: '77' }] } : { rows: [] }));
});

describe('метки строки просмотра', () => {
  it('ярлык возврата пишется в ту же строку', async () => {
    const r = await post({ path: '/flights', returnBucket: 'd1_7', cohortWeek: '2026-W53' });
    expect(r.json.id).toBe('77');
    expect(updates().map((c) => c[1])).toEqual([['77', 'd1_7', '2026-W53']]);
  });

  it('SOS без сети — только для /sos', async () => {
    await post({ path: '/sos', offlineSos: true });
    await post({ path: '/map', offlineSos: true });
    const sos = updates().filter((c) => String(c[0]).includes('via_offline_sos'));
    expect(sos.map((c) => c[1])).toEqual([['77']]);
  });

  it('негодный ярлык или неделя не роняют просмотр и не пишутся', async () => {
    const r = await post({ path: '/', returnBucket: 'вернулся', cohortWeek: '2026-12-31' });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(query.mock.calls.some((c) => String(c[0]).startsWith('INSERT INTO page_views'))).toBe(true);
    expect(updates()).toEqual([]);
  });

  it('без ярлыка — без UPDATE', async () => {
    await post({ path: '/weather' });
    expect(updates()).toEqual([]);
  });
});
