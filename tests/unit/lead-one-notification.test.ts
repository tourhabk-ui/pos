/**
 * Одна заявка — одно сообщение в рабочий чат (разбор 11.12).
 *
 * На одну заявку с /contact приходили три сообщения: карточка админа
 * («Лид — Человек · 50/100»), следом дубль «Новая заявка» и итог AI
 * («29/100» и случайный тур). Судится вызовом POST /api/leads с настоящим
 * createLead: заявке без адресата — только карточка админа; «Новая заявка» —
 * только если карточка не ушла (низкая заполненность) или заявка адресована
 * оператору. Пустой AI-разбор отдельного сообщения не шлёт. Два балла
 * подписаны по-разному.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  notifyAdmin: vi.fn(async () => undefined),
  notifyOperator: vi.fn(async () => ({ channel: 'max', delivered: true, reason: '' })),
  sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: '' })),
  process: vi.fn(),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.poolQuery } }));
vi.mock('@/lib/notifications/telegram', () => ({ telegramService: { sendMessage: vi.fn(async () => null) } }));
vi.mock('@/lib/notifications/telegram-channel', () => ({ notifyAdminNewLead: h.notifyAdmin }));
vi.mock('@/lib/notifications/lead-notify', () => ({
  notifyOperatorNewLead: h.notifyOperator,
  notifyPartnerNewLeadPersonally: vi.fn(async () => ({ state: 'no_channel' })),
}));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.sendPdAlert }));
vi.mock('@/lib/crm/contacts', () => ({ linkContactQuietly: vi.fn(async () => undefined) }));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({ leadProcessor: { process: h.process } }));
vi.mock('@/lib/mcp/handoff', () => ({ attachMcpAttribution: vi.fn(async () => null), MCP_ATTRIBUTION: { cookieName: 'mcp_h' } }));

import { aiFoundSubstance, AI_SCORE_LABEL, FORM_SCORE_LABEL, NO_TOUR_MATCHED } from '@/lib/leads/ai-notice';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


let ipSeq = 0;
async function post(body: Record<string, unknown>) {
  ipSeq += 1;
  const { POST } = await import('@/app/api/leads/route');
  const res = await POST(new NextRequest('https://vedarai.ru/api/leads', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${ipSeq}` },
    body: JSON.stringify({ pd_consent: true, ...body }),
  }));
  // Уведомления уходят после ответа (fire-and-forget) — дождаться их.
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  return res;
}

const EMPTY_INTENT = {
  activity_types: [], group_size: null, budget_rub: null, desired_dates: null,
  duration_days: null, interests: [], urgency: 'low', qualification_notes: 'нет конкретики',
};

beforeEach(() => {
  h.poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM partners WHERE slug/.test(sql)) return { rows: [{ id: 'op-1', name: 'Оператор', widget_domains: null }] };
    if (/INSERT INTO leads/.test(sql)) return { rows: [{ id: 'lead-1' }] };
    return { rows: [] };
  });
  h.notifyAdmin.mockClear();
  h.notifyOperator.mockClear();
  h.sendPdAlert.mockClear();
  h.process.mockReset().mockRejectedValue(new Error('не нужен'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('заявка без адресата — одно сообщение', () => {
  it('карточка админа ушла — дубля «Новая заявка» нет', async () => {
    const res = await post({ name: 'Иван Иванов', phone: '+79202740651', comment: 'напишите мне в Ватсапп' });
    expect(res.status).toBe(201);
    expect(h.notifyAdmin).toHaveBeenCalledTimes(1);
    expect(h.notifyOperator).not.toHaveBeenCalled();
  });

  it('низкая заполненность (карточка админа не шлётся) — «Новая заявка» остаётся, заявка не без сигнала', async () => {
    const res = await post({ name: 'Ив', phone: '+79202740651' });
    expect(res.status).toBe(201);
    expect(h.notifyAdmin).not.toHaveBeenCalled();
    expect(h.notifyOperator).toHaveBeenCalledTimes(1);
  });

  it('заявка оператору — «Новая заявка» с исходом личной доставки ему остаётся', async () => {
    await post({ name: 'Иван Иванов', phone: '+79202740651', comment: 'Хотим на вулкан', partner_slug: 'kam' });
    expect(h.notifyOperator).toHaveBeenCalledTimes(1);
    expect((h.notifyOperator.mock.calls[0] as unknown as [{ forPartner?: unknown }])[0].forPartner).toBeTruthy();
  });
});

describe('телефон заявки (14.12, lib/leads/lead-phone)', () => {
  it.each(['0000000', '+7 000 000-00-00', '1234567', 'позвоню сам'])('мусор «%s» — 422, заявки нет, сообщений нет', async (phone) => {
    const res = await post({ name: 'Иван Иванов', phone });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/^Проверьте телефон/);
    expect(h.poolQuery.mock.calls.some(([sql]) => /INSERT INTO leads/.test(String(sql)))).toBe(false);
    expect(h.notifyAdmin).not.toHaveBeenCalled();
    expect(h.notifyOperator).not.toHaveBeenCalled();
  });

  it('номер с пробелами и восьмёркой записывается в виде +7…; ник Telegram — как есть', async () => {
    for (const [raw, stored] of [['8 (920) 274-06-51', '+79202740651'], ['@ivan_kam', '@ivan_kam']] as const) {
      h.poolQuery.mockClear();
      expect((await post({ name: 'Иван Иванов', phone: raw })).status).toBe(201);
      const insert = h.poolQuery.mock.calls.find(([sql]) => /INSERT INTO leads/.test(String(sql)));
      expect(insert?.[1], raw).toContain(stored);
      expect(insert?.[1], raw).not.toContain(raw === stored ? '__never__' : raw);
    }
  });
});

describe('итог AI-разбора', () => {
  it('пустой разбор (ни дат, ни интересов, ни тура) — отдельного сообщения нет', async () => {
    h.process.mockResolvedValue({ ai_score: 29, intent: EMPTY_INTENT, primary_tour: null, alt_tours: [], headline: 'h' });
    await post({ name: 'Иван Иванов', phone: '+79202740651', comment: 'напишите мне в Ватсапп' });
    expect(h.process).toHaveBeenCalled();
    expect(h.sendPdAlert).not.toHaveBeenCalled();
  });

  it('разбор с конкретикой — одно сообщение, подписанное «AI-оценка», без тура — «Тур не подобран»', async () => {
    h.process.mockResolvedValue({
      ai_score: 64, headline: 'h', primary_tour: null, alt_tours: [],
      intent: { ...EMPTY_INTENT, desired_dates: 'июль' },
    });
    await post({ name: 'Иван Иванов', phone: '+79202740651', comment: 'Вулканы в июле' });
    expect(h.sendPdAlert).toHaveBeenCalledTimes(1);
    const { text, stub } = (h.sendPdAlert.mock.calls[0] as unknown as [{ text: string; stub: string }])[0];
    for (const t of [text, stub]) {
      expect(t).toContain(`${AI_SCORE_LABEL}:`);
      expect(t).toContain(NO_TOUR_MATCHED);
      expect(t).not.toMatch(/Скор:/);
    }
  });

  it('aiFoundSubstance: пусто — нет; любой факт или тур — да', () => {
    expect(aiFoundSubstance({ intent: EMPTY_INTENT, primary_tour: null })).toBe(false);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, group_size: 1 }, primary_tour: null })).toBe(false);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, desired_dates: '  ' }, primary_tour: null })).toBe(false);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, activity_types: ['volcano'] }, primary_tour: null })).toBe(true);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, interests: ['медведи'] }, primary_tour: null })).toBe(true);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, budget_rub: 100000 }, primary_tour: null })).toBe(true);
    expect(aiFoundSubstance({ intent: { ...EMPTY_INTENT, group_size: 3 }, primary_tour: null })).toBe(true);
    expect(aiFoundSubstance({ intent: EMPTY_INTENT, primary_tour: { id: '1' } })).toBe(true);
  });
});

describe('подписи баллов', () => {
  it('карточка админа подписывает балл «заполненность формы», напоминание — «AI-оценка»', () => {
    const card = readFileSync(join(process.cwd(), 'lib/notifications/telegram-channel.ts'), 'utf8');
    expect(card).toMatch(/FORM_SCORE_LABEL\.toLowerCase\(\)\} \$\{lead\.score\}\/100/);
    const cron = readFileSync(join(process.cwd(), 'app/api/cron/followups/route.ts'), 'utf8');
    expect(cron).not.toMatch(/Скор:/);
    expect(cron).toMatch(/\$\{AI_SCORE_LABEL\}: \$\{scoreBar\}/);
    expect(FORM_SCORE_LABEL).toBe('Заполненность формы');
    expect(AI_SCORE_LABEL).toBe('AI-оценка');
  });
});
