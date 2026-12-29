// @vitest-environment node
/**
 * Дайджест владельцу говорит только то, что знает (слово владельца 29.12).
 *
 * 29.12 он назвал «критическим сбоем конверсии» 7459 открытий страниц, роботов
 * вместе с людьми, показал нули за «сегодня», которое началось в минуту
 * отправки, и объяснил ноль заявок «техническим характером» потерь — причиной,
 * которой в данных нет. Судится вызовом роута: что ушло в Telegram и модели.
 * Сами запросы — на PostgreSQL, tests/integration/leads-followup.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const aiMock = vi.fn();
vi.mock('@/lib/ai/providers', () => ({
  callAIWithModelDirect: (...a: unknown[]) => aiMock(...a),
  isWaterfallErrorResponse: () => false,
}));
vi.mock('@/lib/services/intelligence-monitor.service', () => ({ getLatestIntelligence: async () => '' }));
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: async () => 'claimed', shouldRun: () => true, leaseSkipBody: () => ({}) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));
const runLogMock = vi.fn(async (_run: Record<string, unknown>) => true);
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (r: Record<string, unknown>) => runLogMock(r) }));

import { GET } from '@/app/api/cron/digest/route';
import { digestPeriod, dropUnsupportedCauses } from '@/lib/leads/daily-digest';

const VISITS = { people: 23, readers: 9, robot_views: 1793, own_views: 201 };
/** Запрос, который «упал», — по отрезку SQL. */
let broken: RegExp | null = null;
let tours: { total: number; rows: Array<Record<string, unknown>> } = { total: 0, rows: [] };
const savedFetch = globalThis.fetch;
const savedEnv = { ...process.env };

async function run(): Promise<{ message: string; prompt: string }> {
  const res = await GET(new NextRequest('https://vedarai.ru/api/cron/digest', { headers: { authorization: 'Bearer s' } }));
  expect(res.status).toBe(200);
  const [, init] = vi.mocked(globalThis.fetch).mock.calls[0]!;
  return {
    message: (JSON.parse(String((init as RequestInit).body)) as { text: string }).text,
    prompt: (aiMock.mock.calls[0]![0] as Array<{ content: string }>).map((m) => m.content).join('\n'),
  };
}

beforeEach(() => {
  Object.assign(process.env, { CRON_SECRET: 's', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' });
  vi.useFakeTimers({ toFake: ['Date'] });
  // 29.12, 09:05 по Камчатке — минуты после полуночи по Москве.
  vi.setSystemTime(new Date('2026-12-28T21:05:00Z'));
  broken = null;
  tours = { total: 0, rows: [] };
  runLogMock.mockClear();
  aiMock.mockReset();
  aiMock.mockResolvedValue('Заявок нет. Людей 23.');
  globalThis.fetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (broken?.test(sql)) throw Object.assign(new Error('relation is locked'), { code: '55P03' });
    if (/AS robot_views/.test(sql)) return { rows: [VISITS] };
    if (/AS operator_name/.test(sql)) return { rows: tours.rows.map((t) => ({ ...t, total: tours.total })) };
    if (/AS cnt/.test(sql)) return { rows: [{ cnt: '0' }] };
    return { rows: [] };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  globalThis.fetch = savedFetch;
  process.env = { ...savedEnv };
});

describe('период', () => {
  it('утром 29.12 дайджест отчитывается за полные сутки 28.12 по Камчатке', async () => {
    const p = digestPeriod(new Date());
    expect([p.dayFrom, p.to, p.weekFrom].map((d) => d.toISOString()))
      .toEqual(['2026-12-27T12:00:00.000Z', '2026-12-28T12:00:00.000Z', '2026-12-21T12:00:00.000Z']);
    const { message } = await run();
    expect(message).toContain('Сутки — 28.12, неделя — 22.12–28.12, по Камчатке');
    expect(message).not.toMatch(/сегодня/i);
    const day = queryMock.mock.calls.find(([sql]) => /FROM operator_bookings WHERE created_at/.test(sql as string))!;
    expect(day[1]).toEqual([p.dayFrom, p.to]);
  });
});

describe('люди отдельно от роботов', () => {
  it('роботы и свои заходы названы своими числами, общего «трафика» нет', async () => {
    const { message, prompt } = await run();
    for (const text of [message, prompt]) {
      expect(text).toContain('23, из них дольше 10 секунд на странице — 9');
      expect(text).toMatch(/просмотров — 1.793; ваши и сотрудников — 201/);
      expect(text).not.toContain('2017');
    }
    expect(prompt).toContain('Роботы — не посетители');
  });
});

describe('не прочитано — не ноль', () => {
  it.each([
    ['заявки', /FROM leads WHERE is_self/, 'Лиды: не прочитано за сутки / не прочитано за неделю', 'заявки за сутки'],
    ['посещения', /AS robot_views/, 'Люди за сутки: не прочитано', 'посещения за сутки'],
    ['список заявок', /LEFT\(route_title/, '<b>Необработанные лиды:</b> не прочитано', 'список необработанных заявок'],
    ['туры', /AS operator_name/, 'Туры в сезоне без свободных дат: не прочитано', 'туры без дат'],
  ])('%s: отказ базы назван в сообщении, логе и журнале', async (_name, sql, words, unread) => {
    broken = sql;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { message, prompt } = await run();
    expect(message).toContain(words);
    expect(message).toContain('Брони: 0 за сутки');
    expect(prompt).toContain('не считай его нулём');
    expect(errors.mock.calls.flat()).toContain(`[digest] не прочитано: ${unread}, sqlstate=55P03`);
    expect(runLogMock.mock.calls[0]![0]).toMatchObject({ status: 'partial', error_msg: expect.stringContaining(unread) });
  });

  it('пустой ответ счёта — тоже не ноль', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = queryMock.getMockImplementation()!;
    queryMock.mockImplementation(async (sql: string) => (/FROM users$/.test(sql) ? { rows: [] } : base(sql)));
    expect((await run()).prompt).toContain('Всего: не прочитано');
  });
});

describe('туры без дат', () => {
  it('названо, сколько их всего и чьи они: пять имён — не «пять туров»', async () => {
    tours = { total: 7, rows: ['Мыс Маячный', 'Тур 2', 'Тур 3', 'Тур 4', 'Тур 5'].map((title, i) => ({ id: String(i), title, operator_name: 'Компания' })) };
    const { message } = await run();
    expect(message).toContain('В сезоне, но без свободных дат на 30 дней — 7: Мыс Маячный (Компания),');
    expect(message).toContain(' и ещё 2');
  });
});

describe('причин дайджест не называет', () => {
  it('разбор 29.12: фразы о поломке убраны, цифры и дела остались, об этом сказано', async () => {
    aiMock.mockResolvedValue([
      'Критический сбой конверсии: площадка фактически не работает как канал продаж. Заявок за неделю нет.',
      '1. Восстановить воронку. Потеря лидов носит технический характер.',
      '2. Связаться с 1 лидом в работе.',
      '3. Проверить, не сломаны ли кнопки.',
    ].join('\n'));
    const { message } = await run();
    expect(message).not.toMatch(/сбой|техническ|не работает|сломан/i);
    expect(message).toContain('Заявок за неделю нет.\n1. Восстановить воронку.\n2. Связаться с 1 лидом в работе.');
    expect(message).toContain('Из разбора убрано фраз о поломке: 3. Проверок сайта среди данных дайджеста нет.');
  });

  it('обычный разбор не тронут и пометки нет', async () => {
    const text = 'Людей 23, заявок нет.\n\n1. Ответить на 2 заявки: сборы, багаж, сборная группа.';
    expect(dropUnsupportedCauses(text)).toEqual({ text, dropped: 0 });
    expect((await run()).message).not.toContain('Из разбора убрано');
  });

  it.each(['Возможны баги формы.', 'Сбои в оплате!', 'Форма не работает', 'Есть технические проблемы.', 'Поломка сайта.'])('«%s» — фраза о поломке', (t) => {
    expect(dropUnsupportedCauses(t)).toEqual({ text: '', dropped: 1 });
  });
});
