// @vitest-environment node
/**
 * Панель «AI и автоматизации» (П1, 11.12): внешние кроны, которые сами пишут прогоны
 * (`leads-followup`, `digest`), показываются с последним прогоном; расписание у них
 * по-прежнему снаружи, поэтому `liveness` остаётся «unverifiable», а не выдуманным зелёным.
 */
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ id: 'admin' }) }));

import { GET } from '@/app/api/admin/agents/liveness/route';

describe('liveness: внешние кроны с телеметрией', () => {
  it('leads-followup и digest отдают last_run из agent_run_history, остальные внешние — без него', async () => {
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    queryMock.mockImplementation(async (_sql: string, params: string[][]) => {
      // Запрошены и ключи реестра, и два внешних агента.
      expect(params[0]).toEqual(expect.arrayContaining(['leads-followup', 'digest']));
      return { rows: [
        { agent_id: 'leads-followup', status: 'success', started_at: ago(12) },
        { agent_id: 'digest', status: 'failed', started_at: ago(600) },
      ] };
    });
    const res = await GET(new NextRequest('http://localhost/api/admin/agents/liveness'));
    const body = await res.json() as { outside: { external: Array<Record<string, unknown>> } };
    const byEndpoint = new Map(body.outside.external.map((e) => [e.endpoint, e]));

    expect(byEndpoint.get('/api/cron/leads-followup')).toMatchObject({
      liveness: 'unverifiable', agent_id: 'leads-followup', last_status: 'success', minutes_since: 12, expected_every_min: 30,
    });
    expect(byEndpoint.get('/api/cron/digest')).toMatchObject({ liveness: 'unverifiable', agent_id: 'digest', last_status: 'failed' });
    const payouts = byEndpoint.get('/api/cron/payouts')!;
    expect(payouts.liveness).toBe('unverifiable');
    expect(payouts).not.toHaveProperty('last_run');
  });
});
