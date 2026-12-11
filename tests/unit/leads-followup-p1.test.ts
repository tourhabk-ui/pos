// @vitest-environment node
/**
 * П1 «Ни одна заявка не лежит молча» (разбор лидов 11.12): поведение крона
 * добивки и суточного дайджеста — вызовом обработчика, а не чтением исходника.
 *
 * Отбор по статусам и возрасту, эскалация без смены статуса и закрытые
 * `lead_followups` судятся на настоящем PostgreSQL —
 * tests/integration/leads-followup.pg.test.ts (сцены «П1»). Здесь — то, что не
 * требует базы: разбор `dryRun`/`maxAgeDays`, аренда окна, отметка прогона
 * (`recordCronRun`), окно/«уже отправлено» у дайджеста и правила самой очереди:
 * компании уходит заявка без имени и телефона, «получил» пишется только по
 * принятому сообщению, заявка без согласия идёт менеджеру, ночью — тишина.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
/** Сообщение менеджеру Ведара: с именем и телефоном, только через sendPdAlert. */
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
/** Сообщение компании: без персональных данных, в любой её чат. */
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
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
import { CONTACT_HIDDEN_NOTE } from '@/lib/leads/unclaimed-contact';
import { ESCALATION_EVENT_TITLE, adminEscalationAlert, operatorQueueNotice } from '@/lib/leads/followup-notice';
import { recordSourceEventQuietly } from '@/lib/crm/events';

/** События ленты заявки, которые записала очередь. */
const events = () => vi.mocked(recordSourceEventQuietly).mock.calls.map(([e]) => e);

const PLAIN = { id: 'l-plain', name: 'Анна Обычная', phone: '+79990000003', source_data: { interests: ['volcano'] }, pd_consent_version: '2026-09-01' };
const QUALIFIED = { id: 'l-qualified', name: 'Борис Разобранный', phone: '+79990000008', source_data: {}, pd_consent_version: '2026-09-01' };
const OPERATOR = { id: '7f3b2c1a-0000-4000-8000-000000000001', name: 'Туроператор', slug: 'tour-op', telegram_chat_id: null, user_telegram_id: null, max_chat_id: '555' };
const operatorNo = (n: number) => ({ ...OPERATOR, id: `7f3b2c1a-0000-4000-8000-00000000000${n}`, slug: `tour-op-${n}`, max_chat_id: `55${n}` });

/** Час по Камчатке (UTC+12) 11 декабря 2026 года. */
const kamchatka = (hour: number, min = 0) => new Date(Date.UTC(2026, 11, 10, hour - 12 + 24, min));

let selected: unknown[] = [];
let selectParams: unknown[] | undefined;
/** Операторы на витрине с подключённым чатом — кандидаты очереди. */
let operators: Array<typeof OPERATOR> = [];
const savedSecret = process.env.CRON_SECRET;

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  // Очередь ночью молчит: без закреплённых часов тест зависел бы от времени запуска.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(kamchatka(12));
  selected = [PLAIN, QUALIFIED];
  selectParams = undefined;
  operators = [OPERATOR];
  alertMock.mockReset();
  alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
  noticeMock.mockReset();
  noticeMock.mockResolvedValue('max');
  vi.mocked(recordSourceEventQuietly).mockClear();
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
    if (/FROM partners p/.test(sql)) {
      // Последний параметр обоих запросов — кому заявку уже предлагали.
      const excluded = (params?.at(-1) ?? []) as string[];
      return { rows: operators.filter((o) => !excluded.includes(o.slug)) };
    }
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
/** Что очередь записала в `source_data` заявки — по одной записи на UPDATE. */
const marks = (leadId: string): Array<Record<string, unknown>> => writes()
  .filter(([sql, params]) => /UPDATE leads/.test(String(sql)) && (params as unknown[]).includes(leadId))
  .map(([, params]) => JSON.parse(String((params as unknown[]).find((v) => typeof v === 'string' && v.startsWith('{')))) as Record<string, unknown>);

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
    expect(body).toMatchObject({
      ok: true, dryRun: true, candidates: 2, lead_ids: ['l-plain', 'l-qualified'], max_age_days: 14,
      without_consent: 0, quiet_hours_now: false,
    });
    expect(JSON.stringify(body)).not.toMatch(/Анна|Борис|\+7999/);
    expect(alertMock).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
    expect(claimMock).not.toHaveBeenCalled();
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it('без dryRun тот же набор обрабатывается: сообщения уходят, записи есть', async () => {
    const res = await followup();
    expect((await res.json() as { processed: number }).processed).toBe(2);
    expect(noticeMock).toHaveBeenCalledTimes(2);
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
    expect(noticeMock).not.toHaveBeenCalled();
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it('пустая выборка — success с нулём; отказ базы — failed; недоставленное сообщение — partial', async () => {
    selected = [];
    await followup();
    expect(heartbeatMock.mock.calls.at(-1)).toMatchObject([ 'leads-followup', expect.any(Number), 'success', { items: 0 } ]);

    selected = [PLAIN];
    noticeMock.mockResolvedValue(null);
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

describe('компании — заявка без имени и телефона (слово владельца 14.11 «скрывать до взятия»)', () => {
  it('сообщение уходит в чат компании без персональных данных и ведёт в кабинет, где заявку берут', async () => {
    selected = [PLAIN];
    await followup();
    expect(noticeMock).toHaveBeenCalledTimes(1);
    const [to, body, link] = noticeMock.mock.calls[0]! as [Record<string, unknown>, string, { text: string; url: string }];
    expect(to).toEqual({ maxChatId: '555', telegramChatId: null });
    expect(body).not.toMatch(/Анна|Обычная|\+7999|0000003/);
    expect(body).toContain('volcano');
    expect(body).toContain(CONTACT_HIDDEN_NOTE);
    expect(link).toEqual({ text: 'Открыть заявку', url: 'https://vedarai.ru/hub/operator/leads/l-plain' });
    // Имя и телефон компании не уходят никаким путём: sendPdAlert здесь — только менеджеру.
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('телефон, почта, ник и имя, вписанные человеком в свободный текст, в сообщение не попадают', async () => {
    selected = [{
      ...PLAIN,
      source_data: { interests: ['вулканы, звоните +7 999 000-00-03', 'пишите anna@example.com или @anna_tg', 'Анна Обычная просит рыбалку'] },
    }];
    await followup();
    const body = String(noticeMock.mock.calls[0]![1]);
    expect(body).toContain('вулканы');
    expect(body).toContain('рыбалку');
    expect(body).not.toMatch(/999 000|000-00-03|anna@example\.com|@anna_tg|Анна|Обычная/);
  });

  it('разметка из заявки в сообщении обезврежена', async () => {
    selected = [{ ...PLAIN, source_data: { interests: ['<b>вулканы</b> & <a href="https://evil.example">ссылка</a>'] } }];
    await followup();
    const body = String(noticeMock.mock.calls[0]![1]);
    expect(body).not.toContain('<a href');
    expect(body).toContain('&lt;b&gt;вулканы&lt;/b&gt; &amp;');
  });
});

describe('«получил» — только по принятому сообщению', () => {
  it('чат первой компании не принял — в том же прогоне заявка уходит следующей; первая не числится получившей', async () => {
    selected = [PLAIN];
    operators = [operatorNo(1), operatorNo(2)];
    const sentTo: string[] = [];
    noticeMock.mockImplementation(async (to: { maxChatId: string }) => {
      sentTo.push(to.maxChatId);
      return sentTo.length === 1 ? null : 'max';
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await followup();
    expect(sentTo).toHaveLength(2);
    expect(new Set(sentTo).size).toBe(2);
    const failedSlug = operators.find((o) => o.max_chat_id === sentTo[0])!.slug;
    const reachedSlug = operators.find((o) => o.max_chat_id === sentTo[1])!.slug;
    expect(marks('l-plain')).toEqual([expect.objectContaining({
      notified_operators: [reachedSlug], undelivered_operators: [failedSlug], followup_count: 1, last_followup: expect.any(String),
    })]);
    expect(await res.json()).toMatchObject({ processed: 1, undelivered: 1, escalated_to_admin: 0 });
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('partial');
    expect(alertMock).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('не дошло трём компаниям подряд — прогон останавливается: отметки «получил» и срока нет, заявка вернётся следующим прогоном', async () => {
    selected = [PLAIN];
    operators = [operatorNo(1), operatorNo(2), operatorNo(3), operatorNo(4)];
    noticeMock.mockResolvedValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await followup();
    expect(noticeMock).toHaveBeenCalledTimes(3);
    const [mark] = marks('l-plain');
    expect(marks('l-plain')).toHaveLength(1);
    expect(Object.keys(mark!)).toEqual(['undelivered_operators']);
    expect((mark!.undelivered_operators as string[]).length).toBe(3);
    // Четвёртой компании ещё не писали: менеджеру заявка пока не уходит.
    expect(alertMock).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ undelivered: 3, escalated_to_admin: 0 });
    vi.restoreAllMocks();
  });

  it('компании, чей чат не принял сообщение в прошлый раз, второй раз не пишем', async () => {
    selected = [{ ...PLAIN, source_data: { interests: ['volcano'], undelivered_operators: ['tour-op-1'] } }];
    operators = [operatorNo(1), operatorNo(2)];
    await followup();
    expect(noticeMock).toHaveBeenCalledTimes(1);
    expect((noticeMock.mock.calls[0]![0] as { maxChatId: string }).maxChatId).toBe('552');
    expect(marks('l-plain')[0]).toMatchObject({ notified_operators: ['tour-op-2'], undelivered_operators: ['tour-op-1'] });
  });
});

describe('менеджеру Ведара', () => {
  it('компаний больше нет — заявка уходит менеджеру целиком, метка ставится, статус не трогается', async () => {
    selected = [{ ...PLAIN, source_data: { interests: ['volcano'], notified_operators: ['tour-op'], followup_count: 1 } }];
    const res = await followup();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledTimes(1);
    const alert = alertMock.mock.calls[0]![0] as { text: string; stub: string; to?: unknown };
    expect(alert.to).toBeUndefined();
    expect(alert.text).toContain('Анна Обычная');
    expect(alert.text).toContain('+79990000003');
    expect(alert.text).toContain('Сообщение о заявке получили компаний: 1. Её никто не взял.');
    expect(alert.stub).not.toMatch(/Анна|\+7999/);
    expect(marks('l-plain')).toEqual([expect.objectContaining({ escalated_to_admin: true, escalated_reason: 'no_operators', escalated_at: expect.any(String) })]);
    // Заявке, которой всё доходило, пустой список «не дошло» не пишется.
    expect(marks('l-plain')[0]).not.toHaveProperty('undelivered_operators');
    expect(writes().some(([sql]) => /status\s*=/.test(String(sql).split(/WHERE/i)[0]!))).toBe(false);
    // В ленту заявки — событие с причиной, а не «смена статуса».
    expect(events()).toEqual([expect.objectContaining({
      kind: 'change', sourceKind: 'lead', sourceId: 'l-plain', title: ESCALATION_EVENT_TITLE.no_operators,
    })]);
    expect(await res.json()).toMatchObject({ escalated_to_admin: 1, no_operator_found: 1, no_consent: 0 });
  });

  it('сообщение менеджеру не ушло никуда — метки нет, прогон partial: заявка вернётся следующим прогоном', async () => {
    selected = [{ ...PLAIN, source_data: { notified_operators: ['tour-op'] } }];
    alertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'нет токена' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await followup();
    expect(marks('l-plain')).toEqual([]);
    expect(events()).toEqual([]);
    expect(await res.json()).toMatchObject({ escalated_to_admin: 0, undelivered: 1 });
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('partial');
    vi.restoreAllMocks();
  });

  it('MAX недоступен, ушла заглушка в Telegram — менеджер извещён, метка ставится', async () => {
    selected = [{ ...PLAIN, source_data: { notified_operators: ['tour-op'] } }];
    alertMock.mockResolvedValue({ delivered: false, channel: 'telegram-stub', reason: 'MAX не настроен' });
    const res = await followup();
    expect(marks('l-plain')[0]).toMatchObject({ escalated_to_admin: true });
    expect(await res.json()).toMatchObject({ escalated_to_admin: 1, undelivered: 0 });
  });

  it('не дошло ни одной компании и больше предлагать некому — менеджеру сказано, скольким не дошло', async () => {
    selected = [PLAIN];
    noticeMock.mockResolvedValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await followup();
    const alert = alertMock.mock.calls[0]![0] as { text: string };
    expect(alert.text).toContain('Не дошло компаниям: 1');
    expect(alert.text).not.toContain('получили компаний');
    expect(marks('l-plain').at(-1)).toMatchObject({ escalated_to_admin: true, undelivered_operators: ['tour-op'] });
    vi.restoreAllMocks();
  });
});

describe('слова сообщений очереди — вызовом', () => {
  const LEAD = {
    id: 'l-words', name: 'Анна Обычная', phone: '+79990000003',
    source_data: { interests: ['вулканы, звоните +7 999 000-00-03', 'пишите anna@example.com'] },
  };
  const CABINET = 'https://vedarai.ru/hub/operator/leads/l-words';

  it('шапка называет причину: компаний не осталось — «нужна ручная обработка», согласия нет — «ответьте сами»', () => {
    const none = adminEscalationAlert(LEAD, 'no_operators', { notified: 1, undelivered: 0 }, CABINET);
    const consent = adminEscalationAlert(LEAD, 'no_consent', { notified: 0, undelivered: 0 }, CABINET);
    for (const body of [none.text, none.stub]) expect(body.split('\n')[0]).toBe('<b>Заявка без ответа — нужна ручная обработка</b>');
    for (const body of [consent.text, consent.stub]) expect(body.split('\n')[0]).toBe('<b>Заявка без согласия на передачу — ответьте сами</b>');
  });

  it('менеджеру в MAX — заявка как написана; в Telegram — её номер и текст сквозь чистку; кнопка ведёт в заявку', () => {
    const alert = adminEscalationAlert(LEAD, 'no_operators', { notified: 0, undelivered: 0 }, CABINET);
    // В MAX менеджер читает то, что человек написал: по этому тексту он и звонит.
    expect(alert.text).toContain('<b>Интересы:</b> вулканы, звоните +7 999 000-00-03, пишите anna@example.com');
    expect(alert.text).toContain('<code>l-words</code>');
    // В Telegram — те же строки заявки, но без телефона и почты из свободного текста.
    expect(alert.stub).toContain('Заявка <code>l-words</code>.');
    expect(alert.stub).toContain('вулканы');
    expect(alert.stub).not.toMatch(/999 000|000-00-03|anna@example\.com|Анна|Обычная|\+7999/);
    expect(alert.buttons).toEqual([{ text: 'Открыть заявку', url: CABINET }]);
  });

  it('«компаний с чатом не нашлось» — только когда заявку не получал и не пропускал никто', () => {
    const NO_CHAT = 'Компаний с подключённым чатом для этой заявки не нашлось.';
    const words = (notified: number, undelivered: number) => adminEscalationAlert(LEAD, 'no_operators', { notified, undelivered }, CABINET);
    for (const body of [words(0, 0).text, words(0, 0).stub]) expect(body).toContain(NO_CHAT);
    expect(words(1, 0).text).not.toContain(NO_CHAT);
    expect(words(0, 1).text).not.toContain(NO_CHAT);
    // «Получили» при нуле получивших не говорится.
    expect(words(0, 1).text).not.toContain('получили компаний');
    expect(words(2, 0).text).toContain('Сообщение о заявке получили компаний: 2. Её никто не взял.');
  });

  it('большая группа после отказа исполнителя: компании названы число людей и дата, без имени отказавшего', () => {
    const group = { ...LEAD, source_data: { interests: ['volcano'], group_over_seats: true, participants: 14, date: '2027-01-10', declined_by: 'first-op' } };
    const body = operatorQueueNotice(group);
    expect(body).toContain('<b>Группа:</b> 14 чел., 2027-01-10 — исполнитель выбранного тура не смог взять всю группу');
    expect(body).not.toContain('first-op');
    // Без отметки о группе строки нет: обычная заявка «группой после отказа» не называется.
    expect(operatorQueueNotice({ ...LEAD, source_data: { interests: ['volcano'], participants: 14, date: '2027-01-10' } })).not.toContain('Группа');
    // Число людей не записано — так и сказано, а не выдумано.
    expect(operatorQueueNotice({ ...LEAD, source_data: { group_over_seats: true } })).toContain('<b>Группа:</b> ? чел. — исполнитель');
  });
});

describe('заявка без записанного согласия на передачу данных', () => {
  it('компаниям не предлагается — сразу менеджеру, с названной причиной', async () => {
    selected = [{ ...PLAIN, pd_consent_version: null }, QUALIFIED];
    const res = await followup();
    // Компании получили только заявку с согласием.
    expect(noticeMock).toHaveBeenCalledTimes(1);
    expect(String(noticeMock.mock.calls[0]![2] && (noticeMock.mock.calls[0]![2] as { url: string }).url)).toContain('l-qualified');
    expect(alertMock).toHaveBeenCalledTimes(1);
    const alert = alertMock.mock.calls[0]![0] as { text: string; stub: string };
    expect(alert.text).toContain('Согласия на передачу данных компаниям у заявки нет');
    expect(alert.text).toContain('Анна Обычная');
    expect(alert.stub).toContain('Согласия на передачу данных компаниям у заявки нет');
    expect(alert.stub).not.toMatch(/Анна|\+7999/);
    expect(marks('l-plain')).toEqual([expect.objectContaining({ escalated_to_admin: true, escalated_reason: 'no_consent' })]);
    expect(marks('l-plain')[0]).not.toHaveProperty('notified_operators');
    expect(events()).toEqual([expect.objectContaining({ sourceId: 'l-plain', title: ESCALATION_EVENT_TITLE.no_consent })]);
    expect(await res.json()).toMatchObject({ processed: 2, escalated_to_admin: 1, no_consent: 1, no_operator_found: 0 });
  });

  it('заявка без согласия, которую компании уже получали до 11.12, — менеджеру сказано, скольким она ушла', async () => {
    selected = [{ ...PLAIN, pd_consent_version: null, source_data: { notified_operators: ['a', 'b'], followup_count: 2 } }];
    await followup();
    expect(noticeMock).not.toHaveBeenCalled();
    const alert = alertMock.mock.calls[0]![0] as { text: string; stub: string };
    for (const body of [alert.text, alert.stub]) {
      expect(body).toContain('очередь её компаниям не предлагает');
      expect(body).toContain('До этого сообщение о ней получили компаний: 2.');
    }
  });

  it('заявка без согласия, которую никто не получал, — строки «до этого» нет', async () => {
    selected = [{ ...PLAIN, pd_consent_version: null }];
    await followup();
    expect((alertMock.mock.calls[0]![0] as { text: string }).text).not.toContain('До этого');
  });

  it('пробный прогон называет, сколько кандидатов без согласия', async () => {
    selected = [{ ...PLAIN, pd_consent_version: null }, QUALIFIED];
    expect(await (await followup('?dryRun=1')).json()).toMatchObject({ candidates: 2, without_consent: 1 });
  });
});

describe('тихие часы: с 22:00 до 08:00 по Камчатке очередь никому не пишет', () => {
  it.each([[22, 0], [23, 30], [3, 0], [7, 59]])('в %i:%i — ни выборки, ни сообщений; прогон отмечен, чтобы панель видела живую очередь', async (h, m) => {
    vi.setSystemTime(kamchatka(h, m));
    const res = await followup();
    expect(await res.json()).toMatchObject({ ok: true, processed: 0, quiet_hours: true });
    expect(queryMock).not.toHaveBeenCalled();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(heartbeatMock.mock.calls).toEqual([['leads-followup', expect.any(Number), 'success', { items: 0, metadata: { quiet_hours: true } }]]);
    // Окно занимается и ночью: второй планировщик в том же получасе отметку не дублирует.
    expect(claimMock.mock.calls).toEqual([['leads-followup', 30, 'external']]);
  });

  it('ночью окно уже занято другим планировщиком — второй отметки прогона нет', async () => {
    vi.setSystemTime(kamchatka(2));
    claimMock.mockResolvedValue('held');
    expect(await (await followup()).json()).toMatchObject({ skipped: 'lease_held' });
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it.each([[8, 0], [21, 59]])('в %i:%i — очередь работает', async (h, m) => {
    vi.setSystemTime(kamchatka(h, m));
    const res = await followup();
    expect(await res.json()).toMatchObject({ processed: 2 });
    expect(noticeMock).toHaveBeenCalledTimes(2);
  });

  it('пробный прогон ночью показывает кандидатов и говорит, что боевой сейчас промолчал бы', async () => {
    vi.setSystemTime(kamchatka(2));
    expect(await (await followup('?dryRun=1')).json()).toMatchObject({ dryRun: true, candidates: 2, quiet_hours_now: true });
    expect(heartbeatMock).not.toHaveBeenCalled();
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
