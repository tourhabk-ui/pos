/**
 * Предел на один чат Telegram / MAX и стоп расходов в мессенджерах
 * (защита Ведара 02.12, PT-7, дыра 2 отчёта).
 *
 * Два слоя: сам предел (`takeMessengerSlot`, настоящий createRateLimiter с
 * поддельными часами) и вход `aiChat`, куда ходят оба мессенджера: модель и
 * запись в историю подменены, чтобы видеть, звали ли их. Логика стопа расходов
 * (`daily-spend-gate`) не подменяется — меняется только чтение суммы через
 * штатный `configureDailySpendGateForTests`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { dbQuery, toolsWaterfall, textWaterfall, directCall } = vi.hoisted(() => ({
  dbQuery: vi.fn(),
  toolsWaterfall: vi.fn(),
  textWaterfall: vi.fn(),
  directCall: vi.fn(),
}));

vi.mock('@/lib/database', () => ({ query: dbQuery }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: dbQuery } }));
vi.mock('@/lib/ai/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/providers')>()),
  callToolsWaterfall: toolsWaterfall,
  callAIWaterfallOrNull: textWaterfall,
  callAIWithModelDirect: directCall,
}));
vi.mock('@/lib/ai/provider-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/provider-config')>()),
  getOpenRouterKey: () => null,
}));
vi.mock('@/lib/ai/rag-context', () => ({
  buildRAGContext: vi.fn().mockResolvedValue(''),
  buildGeoContext: vi.fn().mockResolvedValue(''),
}));
vi.mock('@/lib/kuzmich/engagement', () => ({ recordEngagementSignal: vi.fn() }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/kuzmich/answer-timing', () => ({ recordKuzmichAnswer: vi.fn() }));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/safety/current-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/safety/current-status')>()),
  getCurrentSafetyStatus: vi.fn().mockResolvedValue({
    hasAlert: false, maxSeverity: 0, activeCount: 0, topTitle: null, topType: null,
    dataUpdatedAt: null, source: 'ленты МЧС', feedCount: 0, feedTitles: [], feedBasis: [], feedWhen: [], outsideFeed: null,
  }),
}));
// Запись закрытия стопа в ядро — не предмет этого теста: ни БД, ни Telegram.
vi.mock('@/lib/agents/kernel/llm-budget', () => ({
  recordBudgetStop: vi.fn(async () => ({ first: false, throttled: true, taskId: null, spentUsd: null, dayKey: null })),
  ensureBudgetAlert: vi.fn(async () => ({ status: 'skipped' })),
  recordAgentBudgetDenial: vi.fn(async () => 'written'),
}));

import { aiChat } from '@/lib/kuzmich/core';
import { configureDailySpendGateForTests, KUZMICH_DAILY_REST_TEXT } from '@/lib/ai/daily-spend-gate';
import {
  takeMessengerSlot,
  messengerRestText,
  resetMessengerChatGuardForTests,
  MESSENGER_PER_MINUTE,
  MESSENGER_PER_DAY,
  MESSENGER_MINUTE_LIMIT_TEXT,
  MESSENGER_DAY_LIMIT_TEXT,
} from '@/lib/kuzmich/messenger-chat-guard';

const SOS_HEAD = 'ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ:';
const SOS_LINK = 'vedarai.ru/sos';
const CALM = 'Какие туры на Авачинский вулкан есть?';
const PLAIN = 'Что взять с собой в поход на день?';
const DISTRESS = 'Мы заблудились у вулкана, помогите';

function model(): number {
  return toolsWaterfall.mock.calls.length + textWaterfall.mock.calls.length + directCall.mock.calls.length;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
  vi.clearAllMocks();
  dbQuery.mockResolvedValue({ rows: [] });
  toolsWaterfall.mockResolvedValue({ content: 'Ответ модели.', provider: 'test' });
  textWaterfall.mockResolvedValue('Ответ модели.');
  directCall.mockResolvedValue('Ответ модели.');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  resetMessengerChatGuardForTests();
  configureDailySpendGateForTests({ readSpendToday: async () => 0, budgetUsd: () => 5 });
});

afterEach(() => {
  configureDailySpendGateForTests(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('предел на чат: takeMessengerSlot', () => {
  it(`${MESSENGER_PER_MINUTE} сообщений в минуту проходят, следующее — отказ с 112 и SOS`, () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) {
      expect(takeMessengerSlot('tg', 1001, CALM)).toEqual({ allowed: true });
    }
    const over = takeMessengerSlot('tg', 1001, CALM);
    expect(over.allowed).toBe(false);
    if (!over.allowed) {
      expect(over.text).toBe(MESSENGER_MINUTE_LIMIT_TEXT);
      expect(over.text).toMatch(/(?<!\d)112(?!\d)/);
      expect(over.text).toContain(SOS_LINK);
      // Обычный вопрос не получает блок беды.
      expect(over.text).not.toContain(SOS_HEAD);
    }
  });

  it('окно минуты открывается заново, суточное считает дальше', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot('tg', 1002, CALM);
    expect(takeMessengerSlot('tg', 1002, CALM).allowed).toBe(false);
    vi.setSystemTime(new Date('2026-12-02T10:01:01Z'));
    expect(takeMessengerSlot('tg', 1002, CALM).allowed).toBe(true);
  });

  it(`после ${MESSENGER_PER_DAY} сообщений за сутки — отказ суточным текстом; через сутки снова можно`, () => {
    let sent = 0;
    while (sent < MESSENGER_PER_DAY) {
      // Раз в минуту по одному — минутный предел не мешает суточному.
      vi.setSystemTime(new Date(Date.parse('2026-12-02T10:00:00Z') + sent * 61_000 % (23 * 3_600_000)));
      expect(takeMessengerSlot('max', 2002, CALM).allowed).toBe(true);
      sent += 1;
    }
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z').getTime() + 23 * 3_600_000 + 5_000);
    const over = takeMessengerSlot('max', 2002, CALM);
    expect(over).toEqual({ allowed: false, text: MESSENGER_DAY_LIMIT_TEXT });
    vi.setSystemTime(new Date('2026-12-03T10:00:01Z'));
    expect(takeMessengerSlot('max', 2002, CALM).allowed).toBe(true);
  });

  it('лимит одного чата не задевает другой чат и другую платформу с тем же номером', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE + 3; i++) takeMessengerSlot('tg', 3003, CALM);
    expect(takeMessengerSlot('tg', 3003, CALM).allowed).toBe(false);
    expect(takeMessengerSlot('tg', 3004, CALM).allowed).toBe(true);
    expect(takeMessengerSlot('max', 3003, CALM).allowed).toBe(true);
  });

  it('апдейт MAX без ключа считается отдельно: подделка не выжигает предел настоящего чата', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE + 3; i++) takeMessengerSlot('max', 4004, CALM, false);
    expect(takeMessengerSlot('max', 4004, CALM, false).allowed).toBe(false);
    expect(takeMessengerSlot('max', 4004, CALM, true).allowed).toBe(true);
  });
});

describe('беда над пределом: обход, без модели и без задержки', () => {
  it('сообщение с признаком беды над минутным пределом получает блок 112, советы и SOS, а не отказ', () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot('tg', 5005, CALM);
    const out = takeMessengerSlot('tg', 5005, DISTRESS);
    expect(out.allowed).toBe(false);
    if (!out.allowed) {
      expect(out.text.startsWith(SOS_HEAD)).toBe(true);
      expect(out.text).toMatch(/Звоните 112/);
      expect(out.text).toContain(SOS_LINK);
      expect(out.text).toContain('Оставайтесь на месте');
      expect(out.text).toContain(MESSENGER_MINUTE_LIMIT_TEXT);
    }
  });

  it('то же над суточным пределом', () => {
    for (let i = 0; i < MESSENGER_PER_DAY; i++) {
      vi.setSystemTime(new Date(Date.parse('2026-12-02T10:00:00Z') + i * 61_000 % (23 * 3_600_000)));
      takeMessengerSlot('max', 5006, CALM);
    }
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z').getTime() + 23 * 3_600_000 + 5_000);
    const out = takeMessengerSlot('max', 5006, 'SOS, медведь рядом');
    expect(out.allowed).toBe(false);
    if (!out.allowed) {
      expect(out.text.startsWith(SOS_HEAD)).toBe(true);
      expect(out.text).toContain(SOS_LINK);
      expect(out.text).toContain('Не бегите');
    }
  });

  for (const platform of ['tg', 'max'] as const) {
    it(`${platform}: aiChat над пределом отвечает на беду сразу, модель и база не зовутся`, async () => {
      for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot(platform, 6006, CALM);
      const reply = vi.fn();
      await aiChat({ chatId: 6006, text: DISTRESS, mode: 'kuzmich', reply, platform });
      expect(reply).toHaveBeenCalledTimes(1);
      const text = reply.mock.calls[0]![1] as string;
      expect(text.startsWith(SOS_HEAD)).toBe(true);
      expect(text).toContain(SOS_LINK);
      expect(model()).toBe(0);
      expect(dbQuery).not.toHaveBeenCalled();
    });
  }
});

describe('aiChat: предел чата до модели', () => {
  for (const platform of ['tg', 'max'] as const) {
    it(`${platform}: над пределом обычный вопрос — короткий отказ, модель не зовётся; afterReply получает тот же текст`, async () => {
      for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot(platform, 7007, CALM);
      const reply = vi.fn();
      const afterReply = vi.fn();
      await aiChat({ chatId: 7007, text: CALM, mode: 'kuzmich', reply, platform, afterReply });
      expect(reply).toHaveBeenCalledWith(7007, MESSENGER_MINUTE_LIMIT_TEXT);
      expect(afterReply).toHaveBeenCalledWith(7007, MESSENGER_MINUTE_LIMIT_TEXT);
      expect(model()).toBe(0);
    });
  }

  it('в пределах предела вопрос доходит до модели, а чужой чат при этом не страдает', async () => {
    for (let i = 0; i < MESSENGER_PER_MINUTE; i++) takeMessengerSlot('tg', 8008, CALM);
    const other = vi.fn();
    await aiChat({ chatId: 8009, text: PLAIN, mode: 'kuzmich', reply: other, platform: 'tg' });
    expect(model()).toBeGreaterThan(0);
    expect(other).toHaveBeenCalled();
    expect(String(other.mock.calls.at(-1)?.[1])).toContain('Ответ модели.');
  });

  it('платформа без `platform` (WhatsApp, Meta) этим пределом не затронута', async () => {
    const reply = vi.fn();
    for (let i = 0; i < MESSENGER_PER_MINUTE + 2; i++) {
      await aiChat({ chatId: 9009, text: CALM, mode: 'kuzmich', reply });
    }
    expect(reply.mock.calls.every((c) => !String(c[1]).includes('Слишком много сообщений подряд'))).toBe(true);
  });
});

describe('стоп расходов в мессенджерах: сразу 112 и SOS, без модели', () => {
  beforeEach(() => {
    configureDailySpendGateForTests({ readSpendToday: async () => 5.01, budgetUsd: () => 5 });
  });

  for (const platform of ['tg', 'max'] as const) {
    it(`${platform}: обычный вопрос — строка «отдыхает» + 112 + SOS, модель не зовётся`, async () => {
      const reply = vi.fn();
      await aiChat({ chatId: 1100, text: CALM, mode: 'kuzmich', reply, platform });
      expect(reply).toHaveBeenCalledTimes(1);
      const text = reply.mock.calls[0]![1] as string;
      expect(text).toContain(KUZMICH_DAILY_REST_TEXT);
      expect(text).toContain(SOS_LINK);
      expect(text).not.toContain(SOS_HEAD);
      expect(model()).toBe(0);
      expect(dbQuery).not.toHaveBeenCalled();
    });

    it(`${platform}: беда на стопе — блок 112 с советами и SOS вместо одной строки, модель не зовётся`, async () => {
      const reply = vi.fn();
      await aiChat({ chatId: 1101, text: DISTRESS, mode: 'kuzmich', reply, platform });
      const text = reply.mock.calls[0]![1] as string;
      expect(text.startsWith(SOS_HEAD)).toBe(true);
      expect(text).toContain(SOS_LINK);
      expect(text).toContain('Оставайтесь на месте');
      expect(text).toContain(KUZMICH_DAILY_REST_TEXT);
      expect(model()).toBe(0);
    });
  }

  it('messengerRestText: беда получает блок, обычный вопрос — нет', () => {
    expect(messengerRestText(DISTRESS).startsWith(SOS_HEAD)).toBe(true);
    expect(messengerRestText(CALM).startsWith(SOS_HEAD)).toBe(false);
    expect(messengerRestText(CALM)).toContain(SOS_LINK);
  });

  it('вне мессенджеров (без platform) текст стопа прежний', async () => {
    const reply = vi.fn();
    await aiChat({ chatId: 1102, text: CALM, mode: 'kuzmich', reply });
    expect(reply).toHaveBeenCalledWith(1102, KUZMICH_DAILY_REST_TEXT);
  });
});
