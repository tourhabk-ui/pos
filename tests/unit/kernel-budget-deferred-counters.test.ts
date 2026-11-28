/**
 * Отложенные суточным стопом LLM инициативы (PR 1b серии «ядро») видны в
 * итогах обоих потребителей sweep: ручка администратора execute-all считает
 * их и называет владельцу одним числом, крон kernel-worker кладёт число в
 * журнал прогона и от них не краснеет. Вызовом ручек на подменённом sweep.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  sweep: vi.fn(),
  drain: vi.fn(),
  logAgentRun: vi.fn(),
}));

vi.mock('@/lib/agents/kernel/adapters/initiative-tasks', () => ({
  sweepApprovedInitiatives: h.sweep,
  drainInitiativeQueue: h.drain,
}));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 1, role: 'admin' }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: h.logAgentRun }));
vi.mock('@/lib/agents/cron-lease', () => ({
  claimCronWindow: async () => ({ claimed: true }),
  shouldRun: () => true,
  leaseSkipBody: () => ({ skipped: true }),
}));
vi.mock('@/lib/agents/kernel/kernel', () => ({ reapExpiredLeases: async () => [] }));

import { POST as executeAll } from '@/app/api/admin/execute-all/route';
import { GET as kernelWorker } from '@/app/api/cron/kernel-worker/route';

const OUTCOMES = [
  { outcome: 'enqueued', taskId: 't1' },
  { outcome: 'deferred_budget', reason: 'дневной бюджет LLM сайта исчерпан' },
  { outcome: 'deferred_budget', reason: 'дневной бюджет LLM сайта исчерпан' },
  { outcome: 'rejected', taskId: 't2', reason: 'запрещено' },
];

let sentTexts: string[] = [];
let savedGha: string | undefined;

beforeEach(() => {
  // На раннере CI GITHUB_ACTIONS задана; снимаем, как во всех тестах серии.
  savedGha = process.env.GITHUB_ACTIONS;
  delete process.env.GITHUB_ACTIONS;
  sentTexts = [];
  h.sweep.mockReset();
  h.sweep.mockResolvedValue({ scanned: OUTCOMES.length, outcomes: OUTCOMES });
  h.drain.mockReset();
  h.drain.mockResolvedValue([]);
  h.logAgentRun.mockReset();
  h.logAgentRun.mockResolvedValue(true);
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
  vi.stubEnv('TELEGRAM_OWNER_ID', '42');
  vi.stubEnv('CRON_SECRET', 'test-cron-secret');
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    sentTexts.push(String((JSON.parse(String(init?.body)) as { text: string }).text));
    return new Response(JSON.stringify({ ok: true }));
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (savedGha === undefined) delete process.env.GITHUB_ACTIONS;
  else process.env.GITHUB_ACTIONS = savedGha;
});

describe('execute-all: отложенные по бюджету — отдельным числом', () => {
  it('в ответе, в журнале и в сообщении владельцу; без причин по каждой', async () => {
    const res = await executeAll(new NextRequest('http://localhost/api/admin/execute-all', { method: 'POST' }));
    const body = await res.json() as { deferred_budget: number; enqueued: number; rejected: number; log: string[] };
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ deferred_budget: 2, enqueued: 1, rejected: 1 });
    expect(body.log.join('\n')).toContain('deferred_budget 2');
    expect(sentTexts).toHaveLength(1);
    expect(sentTexts[0]).toContain('Отложено до открытия стопа: 2');
    expect(sentTexts[0]).not.toContain('дневной бюджет LLM');
  });

  it('нет отложенных — строки про стоп в сообщении нет', async () => {
    h.sweep.mockResolvedValue({ scanned: 1, outcomes: [OUTCOMES[0]] });
    await executeAll(new NextRequest('http://localhost/api/admin/execute-all', { method: 'POST' }));
    expect(sentTexts[0]).not.toContain('Отложено до открытия стопа');
  });
});

describe('kernel-worker: отложенные — в журнале прогона, прогон не краснеет', () => {
  it('metadata.deferred_budget = 2, статус success', async () => {
    const res = await kernelWorker(new NextRequest('http://localhost/api/cron/kernel-worker', {
      headers: { authorization: 'Bearer test-cron-secret' },
    }));
    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; status: string };
    expect(body).toMatchObject({ success: true, status: 'completed' });
    expect(h.logAgentRun).toHaveBeenCalledTimes(1);
    const run = h.logAgentRun.mock.calls[0][0] as { status: string; metadata: Record<string, unknown> };
    expect(run.status).toBe('success');
    expect(run.metadata).toMatchObject({ deferred_budget: 2, enqueued: 1, rejected: 1 });
  });
});
