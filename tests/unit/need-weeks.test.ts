// @vitest-environment node
/**
 * «Нужен ли Ведар» в понедельничном дайджесте (#4949): слова блока на
 * граничных данных и отправка — вызовом роута. Счёт недели на настоящей базе —
 * tests/integration/source-quality.pg.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: async () => 'Заявок нет.', isWaterfallErrorResponse: () => false }));
vi.mock('@/lib/services/intelligence-monitor.service', () => ({ getLatestIntelligence: async () => '' }));
vi.mock('@/lib/agents/cron-lease', () => ({ claimCronWindow: async () => 'claimed', shouldRun: () => true, leaseSkipBody: () => ({}) }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: vi.fn() }));
const runLog = vi.fn(async (_r: Record<string, unknown>) => true);
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (r: Record<string, unknown>) => runLog(r) }));

import { GET } from '@/app/api/cron/digest/route';
import { isNeedDay, needLines, weekStart, type NeedWeek } from '@/lib/analytics/need-weeks';
import type { AgentClientsReport } from '@/lib/mcp/agent-clients';

/** Понедельник 18.01.2027, 09:05 по Камчатке. */
const MONDAY = new Date('2027-01-17T21:05:00Z');
const week = (week_start: string, over: Partial<NeedWeek> = {}): NeedWeek => ({
  week_start, people: 200, useful: 50, visits: 180, back_1_7: 12, back_8_30: 4, back_later: 2, back_unknown: 0,
  sources: [
    { group: 'search', visits: 120, useful: 30, returned: 12 },
    { group: 'ai', visits: 20, useful: 8, returned: 5 },
    { group: 'messenger', visits: 4, useful: 4, returned: 4 },
  ],
  ...over,
});
const agents = { days_counted: 30, named: 14, returned: 6, bridge: { links: 40, links_opened: 9 } } as unknown as AgentClientsReport;
const text = (weeks: NeedWeek[] | null, a: AgentClientsReport | null = agents) => needLines(weeks, a, MONDAY).join('\n');

describe('слова блока', () => {
  it('каждая доля — с числом, знаменателем и прошлой неделей', () => {
    const t = text([week('2027-01-11'), week('2027-01-04', { people: 160, useful: 32, visits: 100, back_1_7: 5, back_8_30: 0, back_later: 0 })]);
    expect(t).toContain('неделя 11.01–17.01');
    expect(t).toContain('Живые люди: 200, неделей раньше 160');
    expect(t).toContain('50 из 200 — 25 % (неделей раньше 20 %)');
    expect(t).toContain('18 из 180 — 10 % (неделей раньше 5 %); через 1–7 дней 12, 8–30 — 4, позже — 2');
    expect(t).toContain('ИИ-программы за 30 дней: 14, вернулись 6; их ссылок открыли люди 9 из 40');
    expect(t).toContain('нижняя оценка');
  });
  it('лучший источник — по доле и только там, где посещений хватает', () => {
    expect(text([week('2027-01-11')])).toContain('Чаще возвращаются из: Нейросети — 5 из 20, 25 %');
    const few = [{ group: 'ai' as const, visits: 3, useful: 3, returned: 3 }];
    expect(text([week('2027-01-11', { sources: few })])).toContain('рано судить');
    expect(text([week('2027-01-11', { sources: [{ group: 'search', visits: 50, useful: 9, returned: 0 }] })])).toContain('вернувшихся пока нет');
  });
  it('отметок ещё не было — «не посчитано», а не 0 %', () => {
    const before = week('2027-01-04', { useful: null, visits: null, back_1_7: null, back_8_30: null, back_later: null, back_unknown: null });
    const t = text([week('2027-01-11'), before]);
    expect(t).toContain('50 из 200 — 25 % (неделей раньше не посчитано)');
    expect(t).not.toContain(' 0 %');
  });
  it('неделя не посчитана, таблица не прочиталась, программы не прочитались — три разных слова', () => {
    expect(text([week('2027-01-04')])).toBe('Нужен ли Ведар: неделя 11.01–17.01 не посчитано');
    expect(text(null)).toBe('Нужен ли Ведар: не прочитано');
    expect(text([week('2027-01-11')], null)).toContain('ИИ-программы за 30 дней: не прочитано');
  });
  it('ход по неделям — от старой к новой', () => {
    expect(text([week('2027-01-11', { people: 3 }), week('2027-01-04', { people: 2 }), week('2026-12-28', { people: 1 })]))
      .toContain('Люди по неделям: 1 → 2 → 3');
    // Неделя не посчиталась — она названа, а не склеена.
    expect(text([week('2027-01-11', { people: 3 }), week('2026-12-28', { people: 1 })]))
      .toContain('Люди по неделям: 1 → не посчитано → 3');
  });
  it('окно ИИ-программ неполное — сказано, сколько суток посчитано', () => {
    expect(text([week('2027-01-11')], { ...agents, days_counted: 12 })).toContain('за 30 дней (посчитано суток: 12, числа неполные): 14');
    expect(text([week('2027-01-11')])).not.toContain('неполные');
  });
});

it('неделя начинается в понедельник по Камчатке', () => {
  expect(weekStart(MONDAY)).toBe('2027-01-18');
  expect(isNeedDay(MONDAY)).toBe(true);
  // Воскресенье 23:59 по Камчатке — ещё прошлая неделя.
  expect(weekStart(new Date('2027-01-17T11:59:00Z'))).toBe('2027-01-11');
});

describe('дайджест', () => {
  const savedFetch = globalThis.fetch;
  const savedEnv = { ...process.env };
  let refuse: RegExp | null = null;
  beforeEach(() => {
    Object.assign(process.env, { CRON_SECRET: 's', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MONDAY);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    refuse = null;
    runLog.mockClear();
    globalThis.fetch = vi.fn(async (_u: unknown, init?: RequestInit) =>
      new Response('{}', { status: refuse?.test(String(init?.body)) ? 400 : 200 })) as unknown as typeof fetch;
    queryMock.mockReset();
    queryMock.mockImplementation(async (sql: string) => {
      if (/AS robot_views/.test(sql)) return { rows: [{ people: 1, readers: 1, robot_views: 0, own_views: 0 }] };
      if (/AS cnt/.test(sql)) return { rows: [{ cnt: '0' }] };
      if (/AS links/.test(sql)) return { rows: [{ links: 0, links_opened: 0, links_acted: 0, drafts: 0, drafts_opened: 0, drafts_sent: 0 }] };
      if (/people, useful, visits.*FROM need_weeks/s.test(sql)) return { rows: [week('2027-01-11'), week('2027-01-04')] };
      return { rows: [] };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.fetch = savedFetch;
    process.env = { ...savedEnv };
  });
  const run = async () => {
    const res = await GET(new NextRequest('https://vedarai.ru/api/cron/digest', { headers: { authorization: 'Bearer s' } }));
    expect(res.status).toBe(200);
    return vi.mocked(globalThis.fetch).mock.calls.map(([, i]) => (JSON.parse(String((i as RequestInit).body)) as { text: string }).text);
  };

  it('понедельник — вторым сообщением; вторник — блока нет', async () => {
    const sent = await run();
    expect(sent[0]).toContain('Дайджест TourHab');
    expect(sent[0]).not.toContain('Нужен ли Ведар');
    expect(sent[1]).toContain('<b>Нужен ли Ведар — неделя 11.01–17.01</b>');
    vi.mocked(globalThis.fetch).mockClear();
    vi.setSystemTime(new Date(MONDAY.getTime() + 86_400_000));
    expect((await run()).join()).not.toContain('Нужен ли Ведар');
  });
  it('блок не ушёл — прогон неполный, с причиной', async () => {
    refuse = /Нужен ли Ведар/;
    await run();
    expect(runLog.mock.calls[0]![0]).toMatchObject({ status: 'partial', error_msg: expect.stringContaining('Нужен ли Ведар') });
  });
});
