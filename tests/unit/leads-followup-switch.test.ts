// @vitest-environment node
/**
 * Выключатель очереди заявок без адресата (lib/leads/followup-switch) —
 * вызовом обработчика.
 *
 * Решение 11.12 по PR #4303: заявки, накопленные до выката, сначала
 * считаются на проде, потом рассылаются. Пока выключатель стоит, прогон по
 * расписанию никому не пишет, базу не трогает и оставляет отметку пропуска, по
 * которой панель видит очередь живой. Пробный прогон считает.
 *
 * Включена 11.12 после подсчёта (ноль заявок за 14 дней, слово владельца
 * «да»). Положение выключателя судит первый тест по настоящему модулю; работу
 * выключенной очереди — остальные, с подменой: механизм остаётся на случай,
 * когда очередь снова понадобится остановить.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/leads/followup-switch', () => ({ LEADS_FOLLOWUP_SENDS: false }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
const leaseMock = vi.fn(async () => 'claimed');
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: () => leaseMock(), shouldRun: () => true, leaseSkipBody: () => ({ skipped: 'lease_held' }) }));
const runMock = vi.fn();
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => runMock(...a) }));

import { GET } from '@/app/api/cron/leads-followup/route';
import { PAUSED_SKIP_REASON, RUN_ALIVE_SKIP_REASONS } from '@/lib/agents/run-skip-reasons';
import { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_COUNT_SQL } from '@/lib/leads/followup-scope';

const savedSecret = process.env.CRON_SECRET;
const req = (qs = '') => new NextRequest(`https://vedarai.ru/api/cron/leads-followup${qs}`, { headers: { authorization: 'Bearer test-secret' } });

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  // Полдень по Камчатке: выключатель судится не тихими часами.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (sql === FOLLOWUP_LEADS_COUNT_SQL) return { rows: [{ total: 37, without_consent: 4 }] };
    if (sql === FOLLOWUP_LEADS_SQL) return { rows: [{ id: 'l-1', name: 'Анна', phone: '+79990000001', source_data: {} }] };
    return { rows: [] };
  });
  alertMock.mockReset(); noticeMock.mockReset(); leaseMock.mockClear(); runMock.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  if (savedSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = savedSecret;
});

describe('выключатель очереди заявок', () => {
  it('очередь включена (11.12, после подсчёта накопленных заявок)', async () => {
    const real = await vi.importActual<typeof import('@/lib/leads/followup-switch')>('@/lib/leads/followup-switch');
    expect(real.LEADS_FOLLOWUP_SENDS).toBe(true);
  });
});

describe('выключенная очередь', () => {

  it('прогон по расписанию никому не пишет, базу не читает и не меняет, окно не занимает', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: 0, paused: true });
    expect(queryMock).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(leaseMock).not.toHaveBeenCalled();
  });

  it('прогон оставляет отметку пропуска, по которой панель видит очередь живой', async () => {
    await GET(req());
    expect(runMock).toHaveBeenCalledTimes(1);
    expect(runMock.mock.calls[0]![0]).toBe('leads-followup');
    expect(runMock.mock.calls[0]![2]).toBe('success');
    expect(runMock.mock.calls[0]![3]).toMatchObject({ items: 0, metadata: { skip_reason: PAUSED_SKIP_REASON } });
    expect(RUN_ALIVE_SKIP_REASONS).toContain(PAUSED_SKIP_REASON);
  });

  it('пробный прогон считает заявки и по-прежнему ничего не отправляет', async () => {
    const res = await GET(req('?dryRun=1&maxAgeDays=2'));
    expect(await res.json()).toMatchObject({ ok: true, dryRun: true, max_age_days: 2, candidates: 37, without_consent: 4, lead_ids: ['l-1'] });
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(runMock).not.toHaveBeenCalled();
  });

  it('без секрета выключатель не отвечает ничем, кроме отказа', async () => {
    const res = await GET(new NextRequest('https://vedarai.ru/api/cron/leads-followup'));
    expect(res.status).toBe(401);
    expect(runMock).not.toHaveBeenCalled();
  });
});
