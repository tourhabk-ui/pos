// @vitest-environment node
/**
 * Срок ответа хозяина жилья (#4479) — вид заявки, слова и отправка, вызовом.
 * Захват заявки и сам срок — на настоящем PostgreSQL:
 * tests/integration/request-chat.pg.test.ts (сцена «хозяин не ответил в срок»).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { buildRequestView, type StatusRow } from '@/lib/mcp/request-status';
import { ownerStayAnswerText } from '@/lib/stay/owner-answer';
import { requestSteps } from '@/lib/requests/request-steps';
import { MARK_SILENT_STAY_SQL, STILL_SILENT_STAY_SQL, runStayOwnerSilence } from '@/lib/stay/owner-silence-notice';

const DEADLINE = '2027-07-03T00:00:00.000Z';
const AFTER = Date.parse('2027-07-03T00:00:01Z');
const row = (over: Partial<StatusRow> = {}) => ({
  tool_name: 'stay-request-form', stay_request_id: 's1', stay_accommodation_id: 'a1', stay_name: 'Кутха',
  stay_check_in: '2027-07-20', stay_check_out: '2027-07-22', stay_guests: 2, stay_owner_channel: 'max', stay_platform_channel: 'max',
  stay_delivery_recorded_at: '2027-07-01T00:00:00Z', stay_answer_deadline: DEADLINE, opens_chat: true, chat_partner_replies: 0,
  ...over,
} as unknown as StatusRow);

describe('вид заявки после срока', () => {
  it('до срока — «передана» и назван срок; после — «ответа нет», и это не отказ', () => {
    expect(buildRequestView(row(), Date.parse('2027-07-02T00:00:00Z'))).toMatchObject({ state: 'delivered', deadline: DEADLINE });
    const v = buildRequestView(row(), AFTER);
    expect(v.state).toBe('no_answer');
    expect(v.next).toContain('Это не отказ');
    expect(v.next).toContain('other_stays');
  });

  it('хозяину не дошла — сказано это, а не «получил»; не дошла никому или не записано — не молчание хозяина', () => {
    expect(buildRequestView(row(), AFTER).human).toContain('Владелец получил заявку');
    expect(buildRequestView(row({ stay_owner_channel: 'no_address' }), AFTER).human).toContain('не смог передать заявку владельцу');
    expect(buildRequestView(row({ stay_owner_channel: 'none', stay_platform_channel: 'none' }), AFTER).state).toBe('failed');
    expect(buildRequestView(row({ stay_delivery_recorded_at: null }), AFTER).state).toBe('unknown');
  });

  it('ответ кнопкой или сообщением главнее срока', () => {
    expect(buildRequestView(row({ stay_owner_answer: 'free' }), AFTER)).toMatchObject({ state: 'in_progress', deadline: null });
    expect(buildRequestView(row({ chat_partner_replies: 1 }), AFTER)).toMatchObject({ state: 'delivered', deadline: null });
  });
});

it('шаги страницы: у жилья ответ ещё может прийти, у тура срок окончателен', () => {
  expect(requestSteps('no_answer', 'stay')?.at(-1)).toMatchObject({ label: 'Ответа пока нет', mark: 'current' });
  expect(requestSteps('no_answer', 'operator')?.at(-1)).toMatchObject({ label: 'Нет ответа в срок', mark: 'done' });
});

describe('отправка', () => {
  const NOON = Date.parse('2027-07-03T01:00:00Z');
  const claimed = { id: 'r1', accommodation_id: 'a1', accommodation_name: 'Дом <1>', check_in: '2027-07-20', check_out: '2027-07-22', guests: 2, guest_chat: '77', owner_got_it: true };
  const run = async (over: Parameters<typeof runStayOwnerSilence>[0] = {}, answeredMeanwhile = false) => {
    const marks: unknown[] = [];
    let left = [claimed];
    const texts: string[] = [];
    const manager: string[] = [];
    const report = await runStayOwnerSilence({
      now: () => NOON,
      query: async (sql, params) => {
        if (sql === MARK_SILENT_STAY_SQL) { marks.push(params); return { rows: [] }; }
        if (sql === STILL_SILENT_STAY_SQL) return { rows: answeredMeanwhile ? [] : [{}] };
        const rows = left; left = []; return { rows };
      },
      load: async () => ({ state: 'none' }),
      sendMax: async (_c, t) => { texts.push(t); return { ok: true }; },
      notifyManager: async (t) => { manager.push(t); return { ok: true }; },
      ...over,
    });
    return { report, marks, texts, manager };
  };

  it('другого жилья нет или оно не прочиталось — сообщение всё равно уходит, без пустого блока', async () => {
    for (const load of [async () => ({ state: 'none' as const }), async () => ({ state: 'failed' as const }), async () => { throw new Error('db'); }]) {
      const r = await run({ load });
      expect(r.marks).toEqual([['r1', 'max']]);
      expect(r.texts[0]).toContain('Дом &lt;1&gt;');
      expect(r.texts[0]).toContain('/accommodations/a1');
      expect(r.texts[0]).not.toContain('Другое жильё');
    }
  });

  it('хозяин ответил, пока готовилось сообщение, — ни гостю, ни менеджеру «ответа нет» не уходит', async () => {
    const r = await run({}, true);
    expect([r.texts, r.manager, r.marks]).toEqual([[], [], []]);
    expect(r.report).toMatchObject({ picked: 1, answered: 1, told_max: 0, told_page: 0 });
  });

  it('MAX не принял — записано «на странице», менеджеру сказано позвонить; отказ менеджеру назван в отчёте', async () => {
    const r = await run({ sendMax: async () => ({ ok: false }), notifyManager: async () => { throw new Error('tg'); } });
    expect(r.marks).toEqual([['r1', 'page']]);
    expect(r.report).toMatchObject({ told_max: 0, told_page: 1, manager_failed: 1 });
    expect((await run({ sendMax: async () => ({ ok: false }) })).manager[0]).toContain('Позвоните ему');
  });
});

it('хозяин ответил после срока — сказано, что гость уже знает; ответил вовремя — нет', () => {
  const tell = { kind: 'answered', answer: 'free', guestTold: true } as const;
  expect(ownerStayAnswerText({ ...tell, late: true })).toContain('Срок ответа вышел раньше');
  expect(ownerStayAnswerText(tell)).not.toContain('Срок ответа');
});
