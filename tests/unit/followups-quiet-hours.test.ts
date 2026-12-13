/**
 * Напоминания day1/day2/day5 (cron /api/cron/followups) ночью не уходят —
 * слово владельца 11.12: «SLA-таймеры и напоминания — пауза 21:00–09:00 по
 * Камчатке» (до 14.12 тихие часы были 22:00–08:00, а этот крон их не знал
 * вовсе и будил менеджера в три часа ночи).
 *
 * Судится вызовом с часами, поставленными на нужный камчатский час: ночью —
 * ни выборки, ни отправки, ни отметок (напоминание остаётся pending и уходит
 * утром); на границах 20:59 и 09:00 — обычный прогон.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ poolQuery: vi.fn(), sendPdAlert: vi.fn(), lease: 'claimed' as 'claimed' | 'held' | 'unknown' }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.sendPdAlert }));
vi.mock('@/lib/agents/cron-lease', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/cron-lease')>()),
  claimCronWindow: async () => h.lease,
}));

import { QUIET_FROM_HOUR, QUIET_TO_HOUR } from '@/lib/crm/reminder-schedule';

const ROW = {
  id: 'f-1', lead_id: 'lead-1', followup_type: 'day1', message_text: 'Первый follow-up',
  lead_name: 'Иван', lead_phone: '+79140000000', ai_score: 50, lead_status: 'ai_qualified',
};

/** 2026-12-14 в заданный час и минуту по Камчатке (UTC+12). */
const kamchatka = (hour: number, min = 0) => new Date(Date.UTC(2026, 11, 13, hour + 12, min));

async function run() {
  const { GET } = await import('@/app/api/cron/followups/route');
  return GET(new NextRequest('https://vedarai.ru/api/cron/followups', { headers: { authorization: 'Bearer test-cron' } }));
}

beforeEach(() => {
  process.env.CRON_SECRET = 'test-cron';
  vi.useFakeTimers({ toFake: ['Date'] });
  h.poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM lead_followups f/.test(sql)) return { rows: [{ ...ROW }] };
    return { rows: [] };
  });
  h.sendPdAlert.mockReset().mockResolvedValue({ channel: 'max', delivered: true });
  h.lease = 'claimed';
});
afterEach(() => { vi.useRealTimers(); });

describe('тихие часы cron /api/cron/followups', () => {
  it('часы — 21:00–09:00 по Камчатке', () => {
    expect([QUIET_FROM_HOUR, QUIET_TO_HOUR]).toEqual([21, 9]);
  });

  it.each([[21, 0], [23, 30], [3, 0], [8, 0], [8, 59]])('в %i:%i — ни выборки, ни сообщений, очередь не тронута', async (hh, mm) => {
    vi.setSystemTime(kamchatka(hh, mm));
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: 0, quiet_hours: true });
    expect(h.poolQuery).not.toHaveBeenCalled();
    expect(h.sendPdAlert).not.toHaveBeenCalled();
  });

  it.each([[9, 0], [14, 0], [20, 59]])('в %i:%i — напоминание уходит как обычно', async (hh, mm) => {
    vi.setSystemTime(kamchatka(hh, mm));
    const res = await run();
    expect(await res.json()).toMatchObject({ ok: true, processed: 1, sent: 1 });
    expect(h.sendPdAlert).toHaveBeenCalledTimes(1);
  });

  it('окно уже занято другим вызовом — ни выборки, ни отправки, пропуск назван', async () => {
    vi.setSystemTime(kamchatka(14));
    h.lease = 'held';
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ skipped: 'lease_held', agent_id: 'lead-followups' });
    expect(h.poolQuery).not.toHaveBeenCalled();
    expect(h.sendPdAlert).not.toHaveBeenCalled();
  });

  it('отказ базы при захвате окна — работаем (напоминание важнее дубля)', async () => {
    vi.setSystemTime(kamchatka(14));
    h.lease = 'unknown';
    expect(await (await run()).json()).toMatchObject({ sent: 1 });
  });

  it('напоминание не ушло никуда — 502, а не «200 с ok: false»', async () => {
    vi.setSystemTime(kamchatka(14));
    h.sendPdAlert.mockResolvedValue({ channel: 'none', delivered: false, reason: 'нет каналов' });
    const res = await run();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, failed: 1 });
    // Окно отпущено: повтор в том же получасе доставит, а не ответит «занято».
    expect(h.poolQuery.mock.calls.some(([sql]) => /DELETE FROM cron_leases/.test(String(sql)))).toBe(true);
  });

  it('всё доставлено — окно держится (повтор не дублирует)', async () => {
    vi.setSystemTime(kamchatka(14));
    await run();
    expect(h.poolQuery.mock.calls.some(([sql]) => /DELETE FROM cron_leases/.test(String(sql)))).toBe(false);
  });

  it('чужой секрет — 401 и ночью', async () => {
    vi.setSystemTime(kamchatka(2));
    const { GET } = await import('@/app/api/cron/followups/route');
    const res = await GET(new NextRequest('https://vedarai.ru/api/cron/followups', { headers: { authorization: 'Bearer wrong' } }));
    expect(res.status).toBe(401);
  });
});
