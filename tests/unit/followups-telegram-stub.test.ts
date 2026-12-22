/**
 * Напоминание по заявке не зацикливается, пока MAX недоступен (разбор 11.12).
 *
 * sendPdAlert при недоступном MAX шлёт в Telegram заглушку без ПД и отвечает
 * delivered: false. Cron /api/cron/followups читал это как «не дошло» и через
 * 30 минут слал ту же заглушку снова. Заглушка — доставленный сигнал:
 * напоминание закрывается. Не ушло никуда — остаётся в очереди (§4.0).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ poolQuery: vi.fn(), sendPdAlert: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.sendPdAlert }));
// Замок окна (14.12) судит tests/unit/followups-quiet-hours.test.ts; здесь окно свободно.
vi.mock('@/lib/agents/cron-lease', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/cron-lease')>()),
  claimCronWindow: async () => 'claimed',
}));

// Тихие часы (14.12, 21:00–09:00 по Камчатке) судит tests/unit/followups-quiet-hours.test.ts;
// здесь прогон — днём, в какой бы час ни шёл CI.
vi.mock('@/lib/crm/reminders', async (orig) => ({
  ...(await orig<typeof import('@/lib/crm/reminders')>()),
  isQuietHour: () => false,
}));

import { followupDeliveryOutcome } from '@/lib/leads/followup-delivery';

const ROW = {
  id: 'f-1', lead_id: 'lead-1', followup_type: 'day1', message_text: 'Первый follow-up',
  lead_name: 'Иван', lead_phone: '+79202740651', ai_score: 29, lead_status: 'ai_qualified',
};

function updates(): string[] {
  return h.poolQuery.mock.calls.map((c) => String(c[0])).filter((s) => /UPDATE lead_followups/.test(s));
}

async function run() {
  const { GET } = await import('@/app/api/cron/followups/route');
  return GET(new NextRequest('https://vedarai.ru/api/cron/followups', { headers: { authorization: 'Bearer test-cron' } }));
}

beforeEach(() => {
  process.env.CRON_SECRET = 'test-cron';
  h.poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM lead_followups f/.test(sql)) return { rows: [{ ...ROW }] };
    return { rows: [] };
  });
  h.sendPdAlert.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('followupDeliveryOutcome', () => {
  it('три исхода: MAX — sent, заглушка — stub, никуда — failed', () => {
    expect(followupDeliveryOutcome({ channel: 'max', delivered: true })).toBe('sent');
    expect(followupDeliveryOutcome({ channel: 'telegram-stub', delivered: false })).toBe('stub');
    expect(followupDeliveryOutcome({ channel: 'none', delivered: false })).toBe('failed');
  });
});

describe('cron /api/cron/followups', () => {
  it('имя с переносом не вписывает свою строку телефона — ни в поле, ни в готовом тексте напоминания', async () => {
    const name = 'Иван\nТелефон: +7999';
    h.poolQuery.mockImplementation(async (sql: string) => (/FROM lead_followups f/.test(sql)
      ? { rows: [{ ...ROW, lead_name: name, message_text: `Первый follow-up: ${name} оставил заявку вчера.` }] } : { rows: [] }));
    h.sendPdAlert.mockResolvedValue({ channel: 'max', delivered: true, reason: '' });
    await run();
    const text = String((h.sendPdAlert.mock.calls[0]![0] as { text: string }).text).replace(/<[^>]+>/g, '');
    expect(text.split('\n').filter((l) => l.startsWith('Телефон:'))).toEqual(['Телефон: +79202740651']);
    expect(text).toContain('Иван Телефон: +7999 оставил заявку');
  });

  it('ушла заглушка в Telegram — напоминание закрыто (status sent), повтора не будет', async () => {
    h.sendPdAlert.mockResolvedValue({ channel: 'telegram-stub', delivered: false, reason: 'MAX недоступен' });
    const res = await run();
    const body = await res.json() as { ok: boolean; sent: number; failed: number; stubbed: number };
    expect(body).toMatchObject({ ok: true, sent: 1, failed: 0, stubbed: 1 });
    expect(updates().some((s) => /status = 'sent'/.test(s))).toBe(true);
  });

  it('не ушло никуда — напоминание остаётся в очереди, прогон красный', async () => {
    h.sendPdAlert.mockResolvedValue({ channel: 'none', delivered: false, reason: 'нет каналов' });
    const body = await (await run()).json() as { ok: boolean; failed: number };
    expect(body).toMatchObject({ ok: false, failed: 1 });
    expect(updates()).toEqual([]);
  });

  it('подпись балла — «AI-оценка», не «Скор»', async () => {
    h.sendPdAlert.mockResolvedValue({ channel: 'max', delivered: true, reason: '' });
    await run();
    const { text, stub } = h.sendPdAlert.mock.calls[0]![0] as { text: string; stub: string };
    expect(text).toContain('AI-оценка:');
    expect(stub).toContain('AI-оценка:');
    expect(text).not.toContain('Скор:');
  });
});
