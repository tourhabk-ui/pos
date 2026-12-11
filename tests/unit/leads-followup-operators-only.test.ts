// @vitest-environment node
/**
 * Сторож: заявка без адресата предлагается только ОПЕРАТОРУ (09.10).
 *
 * `leads-followup` предлагает заявку следующему оператору, если её никто не
 * взял. Запасной запрос («нет интересов или не нашли по ним») не знал
 * категории и мог выбрать любого публичного партнёра с каналом — владельца
 * жилья, прокат, гида, агента: им уходили имя и телефон туриста с кнопкой в
 * кабинет оператора. С 11.12 имени и телефона в сообщении нет, но кнопка в
 * кабинет оператора по-прежнему не для них. Держится: каждый запрос к
 * partners в кроне — с `p.category = 'operator'` (кого запрос отбирает на
 * деле, судит tests/integration/leads-followup.pg.test.ts), а адрес — по
 * правилу достижимости (reachFrom), не по зеркалу contacts JSONB.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
// Рассылка очереди выключена до подсчёта накопленных заявок (lib/leads/followup-switch);
// здесь судится работа включённой очереди. Выключенную держит tests/unit/leads-followup-switch.test.ts.
vi.mock('@/lib/leads/followup-switch', () => ({ LEADS_FOLLOWUP_SENDS: true }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ delivered: true, channel: 'max', reason: '' })) }));
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
vi.mock('@/lib/crm/events', () => ({ recordSourceEventQuietly: vi.fn() }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: async () => 'claimed', shouldRun: () => true, leaseSkipBody: () => ({ skipped: 'lease_held' }) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));

import { GET } from '@/app/api/cron/leads-followup/route';
import { FOLLOWUP_LEADS_SQL, TAKE_LEAD_INTO_WORK_SQL } from '@/lib/leads/followup-scope';

const SRC = readFileSync(join(process.cwd(), 'app/api/cron/leads-followup/route.ts'), 'utf8');
const LEAD = { id: 'l-1', name: 'Анна Обычная', phone: '+79990000003', source_data: {}, pd_consent_version: '2026-10-08' };
const savedSecret = process.env.CRON_SECRET;

/** Прогон крона с одним оператором, у которого адрес записан так, как задано. */
async function sentToOperator(address: { telegram_chat_id: string | null; user_telegram_id: string | null; max_chat_id: string | null }) {
  noticeMock.mockReset();
  noticeMock.mockResolvedValue('max');
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (sql === FOLLOWUP_LEADS_SQL) return { rows: [LEAD] };
    if (sql === TAKE_LEAD_INTO_WORK_SQL) return { rows: [{ source_data: LEAD.source_data }] };
    if (/COUNT\(\*\) AS total/.test(sql)) return { rows: [{ total: '1', with_telegram: '1', with_max: '1' }] };
    if (/FROM partners p/.test(sql)) return { rows: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Оператор', slug: 'op', ...address }] };
    return { rows: [], rowCount: 1 };
  });
  await GET(new NextRequest('https://vedarai.ru/api/cron/leads-followup', { headers: { authorization: 'Bearer test-secret' } }));
  return noticeMock.mock.calls.map((c) => c[0]);
}

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  // Полдень по Камчатке: ночью очередь никому не пишет.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});

describe('leads-followup: заявка без адресата — только оператору', () => {
  it('каждый запрос к partners ограничен категорией operator', () => {
    const sqls = [...SRC.matchAll(/`([^`]*\bFROM partners\b[^`]*)`/g)].map((m) => m[1]);
    expect(sqls.length, 'запросы к partners не найдены — сломан поиск').toBeGreaterThanOrEqual(3);
    for (const q of sqls) expect(q, q.slice(0, 120)).toMatch(/p\.category = 'operator'/);
  });

  it('адрес — по правилу достижимости, а не по зеркалу contacts JSONB', async () => {
    // Запрет — регуляркой: зеркало contacts крон не читает.
    expect(SRC).not.toMatch(/contacts->>'telegram_chat_id'/);
    // Правило — поведением. MAX и Telegram карточки уходят оба: канал выбирает отправитель.
    expect(await sentToOperator({ telegram_chat_id: '100', user_telegram_id: '200', max_chat_id: '555' }))
      .toEqual([{ maxChatId: '555', telegramChatId: '100' }]);
    // Telegram карточки старше Telegram аккаунта.
    expect(await sentToOperator({ telegram_chat_id: '100', user_telegram_id: '200', max_chat_id: null }))
      .toEqual([{ maxChatId: null, telegramChatId: '100' }]);
    // У карточки чата нет — берётся Telegram, привязанный входом (до 09.10 крон его не видел).
    expect(await sentToOperator({ telegram_chat_id: null, user_telegram_id: '200', max_chat_id: null }))
      .toEqual([{ maxChatId: null, telegramChatId: '200' }]);
  });
});
