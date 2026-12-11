// @vitest-environment node
/**
 * П1 «Ни одна заявка не лежит молча» (разбор лидов 11.12): поведение крона
 * добивки и суточного дайджеста — вызовом обработчика, а не чтением исходника.
 *
 * Отбор по статусам и возрасту, эскалация без смены статуса и закрытые
 * `lead_followups` судятся на настоящем PostgreSQL —
 * tests/integration/leads-followup-p1.pg.test.ts. Здесь — то, что не требует базы:
 * разбор `dryRun`/`maxAgeDays`, аренда окна, отметка прогона (`recordCronRun`) и
 * окно/«уже отправлено» у дайджеста.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
vi.mock('@/lib/crm/events', () => ({ recordSourceEventQuietly: vi.fn() }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));
const claimMock = vi.fn();
vi.mock('@/lib/agents/cron-lease', () => ({
  claimCronWindow: (...a: unknown[]) => claimMock(...a),
  shouldRun: (o: string) => o !== 'held',
  leaseSkipBody: (agent: string, w: number) => ({ success: true, skipped: 'lease_held', agent_id: agent, window_min: w }),
}));
const heartbeatMock = vi.fn();
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => heartbeatMock(...a) }));
const runLogMock = vi.fn();
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (...a: unknown[]) => runLogMock(...a) }));
const aiMock = vi.fn();
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: (...a: unknown[]) => aiMock(...a) }));
vi.mock('@/lib/services/intelligence-monitor.service', () => ({ getLatestIntelligence: async () => '' }));
vi.mock('@/lib/ai/usage-context', () => ({ withSpendAgent: (_id: string, fn: () => unknown) => fn() }));

import { GET as followupGet } from '@/app/api/cron/leads-followup/route';
import { GET as digestGet } from '@/app/api/cron/digest/route';
import { FOLLOWUP_LEADS_SQL, LEAD_FOLLOWUP_MAX_AGE_DAYS, followupLeadsParams, followupMaxAgeDays } from '@/lib/leads/followup-scope';
import { isDailyDigestWindow } from '@/lib/leads/daily-digest';
import { EXTERNAL_SCHEDULE } from '@/lib/agents/cron-schedulers';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';

const PLAIN = { id: 'l-plain', name: 'Анна Обычная', phone: '+79990000003', source_data: { interests: ['volcano'] }, pd_consent_version: '2026-09-01' };
const QUALIFIED = { id: 'l-qualified', name: 'Борис Разобранный', phone: '+79990000008', source_data: {}, pd_consent_version: '2026-09-01' };
const OPERATOR = { id: '7f3b2c1a-0000-4000-8000-000000000001', name: 'Туроператор', slug: 'tour-op', telegram_chat_id: null, user_telegram_id: null, max_chat_id: '555' };

let selected: unknown[] = [];
let selectParams: unknown[] | undefined;
const savedSecret = process.env.CRON_SECRET;

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  selected = [PLAIN, QUALIFIED];
  selectParams = undefined;
  alertMock.mockReset();
  alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
  claimMock.mockReset();
  claimMock.mockResolvedValue('claimed');
  heartbeatMock.mockReset();
  runLogMock.mockReset();
  runLogMock.mockResolvedValue(true);
  aiMock.mockReset();
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql === FOLLOWUP_LEADS_SQL) { selectParams = params; return { rows: selected }; }
    if (/COUNT\(\*\) AS total/.test(sql)) return { rows: [{ total: '1', with_telegram: '0', with_max: '1' }] };
    if (/FROM partners p/.test(sql)) return { rows: [OPERATOR] };
    if (/SELECT TRUE AS ok FROM leads/.test(sql)) return { rows: [{ ok: true }] };
    return { rows: [], rowCount: 1 };
  });
});
afterEach(() => {
  vi.useRealTimers();
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});

const followup = (query = '') => followupGet(new NextRequest(`https://vedarai.ru/api/cron/leads-followup${query}`, {
  headers: { authorization: 'Bearer test-secret' },
}));
const writes = () => queryMock.mock.calls.filter(([sql]) => /^\s*(UPDATE|INSERT|DELETE)/i.test(String(sql)));

describe('потолок возраста и статусы без ответа человека', () => {
  it('по умолчанию 14 дней; не число, пустое и выход за границы — по умолчанию или по краю', () => {
    expect(LEAD_FOLLOWUP_MAX_AGE_DAYS).toBe(14);
    expect(followupMaxAgeDays(null)).toBe(14);
    expect(followupMaxAgeDays('')).toBe(14);
    expect(followupMaxAgeDays('abc')).toBe(14);
    expect(followupMaxAgeDays('3')).toBe(3);
    expect(followupMaxAgeDays('0')).toBe(1);
    expect(followupMaxAgeDays('-5')).toBe(1);
    expect(followupMaxAgeDays('9999')).toBe(60);
  });

  it('выборка спрашивается с потолком и ровно с UNATTENDED_LEAD_STATUSES (new, ai_processing, ai_qualified)', async () => {
    await followup();
    expect(selectParams?.[2]).toBe(14);
    expect(selectParams?.[3]).toEqual([...UNATTENDED_LEAD_STATUSES]);
    expect([...UNATTENDED_LEAD_STATUSES].sort()).toEqual(['ai_processing', 'ai_qualified', 'new']);
    expect(followupLeadsParams(5)[2]).toBe(5);

    queryMock.mockClear();
    await followup('?maxAgeDays=30');
    expect(selectParams?.[2]).toBe(30);
  });
});

describe('dryRun', () => {
  it.each(['?dryRun=1', '?dry_run=1'])('%s: кандидаты и число — без сообщений, записей, аренды и отметки прогона', async (q) => {
    const res = await followup(q);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, dryRun: true, candidates: 2, lead_ids: ['l-plain', 'l-qualified'], max_age_days: 14 });
    expect(JSON.stringify(body)).not.toMatch(/Анна|Борис|\+7999/);
    expect(alertMock).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
    expect(claimMock).not.toHaveBeenCalled();
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it('без dryRun тот же набор обрабатывается: сообщения уходят, записи есть', async () => {
    const res = await followup();
    expect((await res.json() as { processed: number }).processed).toBe(2);
    expect(alertMock).toHaveBeenCalledTimes(2);
    expect(writes().length).toBeGreaterThan(0);
  });
});

describe('аренда окна и отметка прогона — для панели «AI и автоматизации»', () => {
  it('agentId, под которым роуты пишут прогоны, объявлен в панели для внешних кронов', () => {
    expect(EXTERNAL_SCHEDULE['leads-followup']?.agentId).toBe('leads-followup');
    expect(EXTERNAL_SCHEDULE.digest?.agentId).toBe('digest');
  });

  it('leads-followup: занимает окно 30 мин и пишет success с числом обработанных', async () => {
    await followup();
    expect(claimMock).toHaveBeenCalledWith('leads-followup', 30, 'external');
    expect(heartbeatMock).toHaveBeenCalledTimes(1);
    const [agent, , status, opts] = heartbeatMock.mock.calls[0]!;
    expect(agent).toBe(EXTERNAL_SCHEDULE['leads-followup']!.agentId);
    expect(status).toBe('success');
    expect(opts).toMatchObject({ items: 2 });
  });

  it('окно занято другим планировщиком — ни выборки, ни сообщений, ни отметки', async () => {
    claimMock.mockResolvedValue('held');
    const res = await followup();
    expect(await res.json()).toMatchObject({ skipped: 'lease_held' });
    expect(queryMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it('пустая выборка — success с нулём; отказ базы — failed; недоставленное сообщение — partial', async () => {
    selected = [];
    await followup();
    expect(heartbeatMock.mock.calls.at(-1)).toMatchObject([ 'leads-followup', expect.any(Number), 'success', { items: 0 } ]);

    selected = [PLAIN];
    alertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'нет токена' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await followup();
    expect((await res.json() as { undelivered: number }).undelivered).toBe(1);
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('partial');

    queryMock.mockReset();
    queryMock.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '57P01' }));
    const failed = await followup();
    expect(failed.status).toBe(500);
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('failed');
    vi.restoreAllMocks();
  });
});

describe('суточный дайджест: окно 09:00–12:00 по Камчатке, раз за дату, отметка прогона', () => {
  const digest = (query = '') => digestGet(new NextRequest(`https://vedarai.ru/api/cron/digest${query}`, {
    headers: { authorization: 'Bearer test-secret' },
  }));
  /** 2026-12-11 в заданный час Камчатки (UTC+12). */
  const at = (kmtHour: number, min = 0) => new Date(Date.UTC(2026, 11, 10, kmtHour - 12 + 24, min));
  const savedFetch = globalThis.fetch;
  const prevTg = { token: process.env.TELEGRAM_BOT_TOKEN, chat: process.env.TELEGRAM_CHAT_ID };

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = 't';
    process.env.TELEGRAM_CHAT_ID = '1';
    aiMock.mockResolvedValue('Оценка дня: тест');
    globalThis.fetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;
    // Метрики: пустые счётчики; журнал отправок — «ещё не уходил».
    queryMock.mockImplementation(async (sql: string) => {
      if (/FROM agent_run_history/.test(sql)) return { rows: [] };
      if (/COUNT\(\*\)/.test(sql) || /SUM\(/.test(sql)) return { rows: [{ cnt: '0', total: '0' }] };
      return { rows: [] };
    });
  });
  afterEach(() => {
    globalThis.fetch = savedFetch;
    if (prevTg.token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = prevTg.token;
    if (prevTg.chat === undefined) delete process.env.TELEGRAM_CHAT_ID; else process.env.TELEGRAM_CHAT_ID = prevTg.chat;
  });

  it('окно: 08:59 — нет, 09:00 и 11:59 — да, 12:00 — нет', () => {
    expect(isDailyDigestWindow(at(8, 59))).toBe(false);
    expect(isDailyDigestWindow(at(9, 0))).toBe(true);
    expect(isDailyDigestWindow(at(11, 59))).toBe(true);
    expect(isDailyDigestWindow(at(12, 0))).toBe(false);
    expect(isDailyDigestWindow(at(21, 30))).toBe(false);
  });

  it('вне окна супервизор ничего не шлёт и не зовёт модель; отметка — пропуск', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(15));
    const res = await digest();
    expect(await res.json()).toMatchObject({ ok: true, skipped: 'outside_window' });
    expect(aiMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(heartbeatMock.mock.calls[0]).toMatchObject(['digest', expect.any(Number), 'success', { metadata: { skip_reason: 'outside_window' } }]);
  });

  it('в окне дайджест уходит один раз и оставляет отметку «отправлено» за камчатскую дату', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(9, 5));
    const res = await digest();
    expect(res.status).toBe(200);
    expect(claimMock).toHaveBeenCalledWith('digest', 30, 'external');
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(runLogMock).toHaveBeenCalledTimes(1);
    expect(runLogMock.mock.calls[0]![0]).toMatchObject({
      agent_id: EXTERNAL_SCHEDULE.digest!.agentId, status: 'success',
      metadata: { digest_date: '2026-12-11', delivered: true },
    });
  });

  it('уже отправлен за эту дату — второй раз не шлёт', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(10));
    queryMock.mockImplementation(async (sql: string) => (/FROM agent_run_history/.test(sql) ? { rows: [{ '?column?': 1 }] } : { rows: [] }));
    const res = await digest();
    expect(await res.json()).toMatchObject({ skipped: 'already_sent', digest_date: '2026-12-11' });
    expect(aiMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('Telegram не принял — 502, прогон failed и никакой отметки «отправлено» (повтор в следующем получасе)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(9, 35));
    globalThis.fetch = vi.fn(async () => new Response('{"ok":false}', { status: 400 })) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await digest();
    expect(res.status).toBe(502);
    expect(runLogMock).not.toHaveBeenCalled();
    expect(heartbeatMock.mock.calls.at(-1)).toMatchObject(['digest', expect.any(Number), 'failed', { metadata: { delivered: false } }]);
    vi.restoreAllMocks();
  });

  it('?force=1 — вручную вне окна, без аренды; «отправлено» за дату не отмечает', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(15));
    const res = await digest('?force=1');
    expect(res.status).toBe(200);
    expect(claimMock).not.toHaveBeenCalled();
    expect(runLogMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalled();
  });
});
