// @vitest-environment node
/**
 * Адресат молчит сутки рабочего времени — заявка уходит другим компаниям
 * (правило 2 владельца 11.12: «если лид, адресованный одной компании, без
 * ответа 24 часа — передавать другим компаниям автоматически»; «да» 14.12).
 *
 * Здесь — обработчик крона на подменённом пуле: что он делает с заявкой,
 * которую отбор отдал как «адресат молчит», и что — когда адресат ответил за
 * время прогона. Сам отбор, счёт рабочих часов и запись в журнал на настоящем
 * PostgreSQL судит tests/integration/leads-followup.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
vi.mock('@/lib/crm/events', () => ({ recordSourceEventQuietly: vi.fn(), statusChangeTitle: () => 'смена статуса' }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: async () => 'claimed', shouldRun: () => true, leaseSkipBody: () => ({ skipped: 'lease_held' }) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));

import { GET } from '@/app/api/cron/leads-followup/route';
import { recordSourceEventQuietly } from '@/lib/crm/events';
import {
  ADDRESSEE_REPLY_WORKING_HOURS, ADDRESSEE_SILENT_LEAD_SQL, ADDRESSEE_SILENT_REASON, FOLLOWUP_LEADS_SQL,
  HAND_OFF_SILENT_ADDRESSEE_SQL, TAKE_LEAD_INTO_WORK_SQL, handOffSilentParams, kamchatkaWorkingTimeSql, takeLeadParams,
} from '@/lib/leads/followup-scope';
import { QUIET_FROM_HOUR, QUIET_TO_HOUR } from '@/lib/crm/reminder-schedule';
import { queueStateOf } from '@/lib/leads/followup-state';

const SILENT = {
  id: 'l-silent', name: 'Мария Тишина', phone: '+79990000021', source_data: { interests: ['volcano'] },
  pd_consent_version: '2026-09-01', addressee_slug: 'first-op', addressee_silent: true,
};
const OPERATOR = { id: '7f3b2c1a-0000-4000-8000-000000000002', name: 'Туроператор', slug: 'tour-op', telegram_chat_id: null, user_telegram_id: null, max_chat_id: '555' };

/** Адресат ответил между взятием в работу и снятием — запись снятия строки не вернёт. */
let answeredMeanwhile = false;
const savedSecret = process.env.CRON_SECRET;

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  // Полдень по Камчатке: в тихие часы очередь никому не пишет.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
  answeredMeanwhile = false;
  vi.mocked(recordSourceEventQuietly).mockClear();
  alertMock.mockReset();
  alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
  noticeMock.mockReset();
  noticeMock.mockResolvedValue('max');
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (sql === FOLLOWUP_LEADS_SQL) return { rows: [SILENT] };
    if (sql === TAKE_LEAD_INTO_WORK_SQL) return { rows: [{ source_data: SILENT.source_data }] };
    if (sql === HAND_OFF_SILENT_ADDRESSEE_SQL) return answeredMeanwhile ? { rows: [], rowCount: 0 } : { rows: [{ lead_id: SILENT.id }], rowCount: 1 };
    if (/COUNT\(\*\) AS total/.test(sql)) return { rows: [{ total: '1', with_telegram: '0', with_max: '1' }] };
    if (/FROM partners p/.test(sql)) return { rows: [OPERATOR] };
    return { rows: [], rowCount: 1 };
  });
});
afterEach(() => {
  vi.useRealTimers();
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});

const call = () => GET(new NextRequest('https://vedarai.ru/api/cron/leads-followup', { headers: { authorization: 'Bearer test-secret' } }));
const callsOf = (sql: string) => queryMock.mock.calls.filter(([s]) => s === sql).map(([, p]) => p as unknown[]);

describe('адресат молчит сутки рабочего времени', () => {
  it('сутки — рабочие: тихие часы 21:00–09:00 по Камчатке в счёт не идут', () => {
    expect(ADDRESSEE_REPLY_WORKING_HOURS).toBe(24);
    const sql = kamchatkaWorkingTimeSql('a', 'b');
    expect(sql).toContain(`make_interval(hours => ${QUIET_FROM_HOUR})`);
    expect(sql).toContain(`make_interval(hours => ${QUIET_TO_HOUR})`);
    expect(sql).toContain("AT TIME ZONE 'Asia/Kamchatka'");
    expect(ADDRESSEE_SILENT_LEAD_SQL).toContain(`make_interval(hours => ${ADDRESSEE_REPLY_WORKING_HOURS})`);
  });

  it('молчанием считается только «ничего»: ответ кнопкой, сообщение в переписке и бронь — ответ', () => {
    expect(ADDRESSEE_SILENT_LEAD_SQL).toMatch(/NOT EXISTS \(SELECT 1 FROM operator_bookings/);
    expect(ADDRESSEE_SILENT_LEAD_SQL).toMatch(/partner_incoming_answers pa_s[\s\S]*pa_s\.partner_id = leads\.operator_id/);
    expect(ADDRESSEE_SILENT_LEAD_SQL).toMatch(/request_messages rm_s[\s\S]*rm_s\.author = 'owner'/);
    // Без записанного согласия заявку другим компаниям не отдают и по этой ветке.
    expect(ADDRESSEE_SILENT_LEAD_SQL).toContain("COALESCE(pd_consent_version, '') <> ''");
    // Отбор, взятие и снятие проверяют одно и то же выражение.
    expect(FOLLOWUP_LEADS_SQL).toContain(ADDRESSEE_SILENT_LEAD_SQL);
    expect(TAKE_LEAD_INTO_WORK_SQL).toContain(ADDRESSEE_SILENT_LEAD_SQL);
    expect(HAND_OFF_SILENT_ADDRESSEE_SQL).toContain(ADDRESSEE_SILENT_LEAD_SQL);
    // Роды «только одному партнёру» не уходят и по этой ветке: общие замки отбора.
    expect(FOLLOWUP_LEADS_SQL).toMatch(/COALESCE\(source_data->>'kind', ''\) <> 'charter'/);
  });

  it('взятая в кабинете и та, которую вела очередь, по ветке молчания не уходят', () => {
    expect(ADDRESSEE_SILENT_LEAD_SQL).toContain("COALESCE(source_data->>'claimed_at', '') = ''");
    expect(ADDRESSEE_SILENT_LEAD_SQL).toContain("COALESCE(source_data->>'last_followup', '') = ''");
    expect(ADDRESSEE_SILENT_LEAD_SQL).toContain("COALESCE(jsonb_typeof(source_data->'notified_operators'), '') <> 'array'");
  });

  it('молчавший адресат в списке уведомлённых — не предложение очереди', () => {
    expect(queueStateOf({ notified_operators: ['first-op'], handed_off_from: 'first-op' }).offered).toBe(0);
    expect(queueStateOf({ notified_operators: ['first-op', 'tour-op'], handed_off_from: 'first-op' }).offered).toBe(1);
  });

  it('взятие в работу: статусы без ответа человека, адресат допускается, молчание перепроверяется', () => {
    expect(takeLeadParams('l-x', false, true)).toEqual(['l-x', ['new', 'ai_processing', 'ai_qualified'], true, 15, true]);
    expect(takeLeadParams('l-x', true)).toEqual(['l-x', ['new', 'ai_qualified', 'lost'], true, 15, false]);
  });

  it('крон снимает заявку с молчащего адресата с записью в журнал и предлагает её другой компании', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json() as { processed: number }).processed).toBe(1);
    expect(callsOf(TAKE_LEAD_INTO_WORK_SQL)).toEqual([takeLeadParams('l-silent', false, true)]);
    expect(callsOf(HAND_OFF_SILENT_ADDRESSEE_SQL)).toEqual([handOffSilentParams('l-silent', 'first-op', ['first-op'])]);
    // Запись «ничейная» ветки отказа группы не идёт: у молчания своя.
    expect(queryMock.mock.calls.some(([s]) => /status = 'new'/.test(String(s)) && /operator_id = NULL/.test(String(s)))).toBe(false);
    // Событие в ленту заявки — адресат и причина, без имени и телефона.
    expect(recordSourceEventQuietly).toHaveBeenCalledWith(expect.objectContaining({
      sourceKind: 'lead', sourceId: 'l-silent',
      payload: { handed_off_from: 'first-op', handed_off_reason: ADDRESSEE_SILENT_REASON },
    }));
    // Компании — без имени и телефона, ссылкой в кабинет.
    expect(noticeMock).toHaveBeenCalledTimes(1);
    expect(noticeMock.mock.calls[0]![2]).toMatchObject({ url: 'https://vedarai.ru/hub/operator/leads/l-silent' });
    expect(JSON.stringify(noticeMock.mock.calls)).not.toMatch(/Мария Тишина|\+79990000021/);
    // Молчащему адресату второй раз её не предлагают: он в списке уведомлённых.
    const offered = queryMock.mock.calls.find(([s, p]) => /UPDATE leads/.test(String(s)) && (p as unknown[])[1] === 'l-silent');
    expect(JSON.parse(String((offered![1] as unknown[])[0])).notified_operators).toEqual(['first-op', 'tour-op']);
  });

  it('адресат ответил, пока прогон шёл: заявка остаётся у него — никому не уходит и событий нет', async () => {
    answeredMeanwhile = true;
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json() as { processed: number }).processed).toBe(0);
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();
    expect(recordSourceEventQuietly).not.toHaveBeenCalled();
  });
});
