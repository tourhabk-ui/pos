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

const h = vi.hoisted(() => ({ poolQuery: vi.fn(), sendPdAlert: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.sendPdAlert }));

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

  it('чужой секрет — 401 и ночью', async () => {
    vi.setSystemTime(kamchatka(2));
    const { GET } = await import('@/app/api/cron/followups/route');
    const res = await GET(new NextRequest('https://vedarai.ru/api/cron/followups', { headers: { authorization: 'Bearer wrong' } }));
    expect(res.status).toBe(401);
  });
});
