// @vitest-environment node
/**
 * Роут чтения статусов парка: секрет, 502 на отказ чтения, «partial» с мерой
 * в журнале (сторож agent-runs-measured). Правила — park-route-status.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const run = vi.fn();
const logAgentRun = vi.fn();
vi.mock('@/lib/parks/park-route-status-run', () => ({ runParkStatusRead: (...a: unknown[]) => run(...a) }));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (...a: unknown[]) => logAgentRun(...a) }));
const bind = vi.fn();
vi.mock('@/lib/parks/approved-route-places', () => ({ bindApprovedRoutePlaces: (...a: unknown[]) => bind(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

describe('роут /api/cron/park-route-status', () => {
  const SECRET = 'park-status-secret';
  const req = (auth?: string) => new Request('https://vedarai.ru/api/cron/park-route-status',
    { headers: auth ? { authorization: `Bearer ${auth}` } : {} });

  beforeEach(() => {
    vi.clearAllMocks(); process.env.CRON_SECRET = SECRET;
    bind.mockResolvedValue({ routes: 50, changed: 0, bound: [], unbound: [] });
  });

  it('без секрета — 401, чтения нет', async () => {
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    expect((await GET(req() as never)).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });
  it('страница не прочиталась — 502 и запись «failed» в журнале', async () => {
    run.mockResolvedValue({ outcome: 'fetch_failed', error: 'HTTP 503' });
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    const res = await GET(req(SECRET) as never);
    expect(res.status).toBe(502);
    expect(logAgentRun).toHaveBeenCalledWith(expect.objectContaining({ agent_id: 'park-route-status', status: 'failed', items_processed: 0 }));
  });
  it('прочитано с несовпавшими — 200 и «partial» с мерой', async () => {
    run.mockResolvedValue({ outcome: 'read', parsed: 50, written: 49, open: [], not_in_table: ['x'], not_on_page: [], problems: [] });
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    const res = await GET(req(SECRET) as never);
    expect(res.status).toBe(200);
    expect(logAgentRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'partial', items_processed: 49, errors_count: 1 }));
  });

  // #4566: связь маршрутов парка с местами пишется при любом исходе чтения.
  it('связь с местами пишется и когда страница не прочиталась; её итог — в ответе', async () => {
    run.mockResolvedValue({ outcome: 'fetch_failed', error: 'HTTP 503' });
    bind.mockResolvedValue({ routes: 50, changed: 2, bound: ['bystrinskiy · Озеро Галямаки → Озеро Галямаки'], unbound: [] });
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    const res = await GET(req(SECRET) as never);
    expect(res.status).toBe(502);
    expect(bind).toHaveBeenCalledTimes(1);
    expect((await res.json()).places).toMatchObject({ outcome: 'bound', changed: 2 });
  });
  it('связь с местами не записалась — чтение статуса идёт, прогон «partial», отказ назван в ответе', async () => {
    run.mockResolvedValue({ outcome: 'read', parsed: 50, written: 50, open: [], not_in_table: [], not_on_page: [], problems: [] });
    bind.mockRejectedValue(Object.assign(new Error('нет колонки'), { code: '42703' }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    const res = await GET(req(SECRET) as never);
    expect(res.status).toBe(200);
    expect((await res.json()).places).toEqual({ outcome: 'failed', sqlstate: '42703' });
    expect(logAgentRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'partial', items_processed: 50, errors_count: 1 }));
    expect(errors.mock.calls.flat().join(' ')).toMatch(/SQLSTATE 42703/);
    errors.mockRestore();
  });
  it('всё прочитано и связь записана — «success»', async () => {
    run.mockResolvedValue({ outcome: 'read', parsed: 50, written: 50, open: [], not_in_table: [], not_on_page: [], problems: [] });
    const { GET } = await import('@/app/api/cron/park-route-status/route');
    await GET(req(SECRET) as never);
    expect(logAgentRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'success', errors_count: 0 }));
  });
});
