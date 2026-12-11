/**
 * Telegram: вход по ссылке тура (05.12) — через настоящий вебхук и мозг
 * Кузьмича; подменены база, транспорт, модель и резолвер тура.
 *
 *  - /start tour_<N> в личном чате: одно сообщение о туре, кнопки — форма тура
 *    и Кузьмич в MAX с тем же туром; одна строка истории — ассистент, id
 *    человека, без имени; ни лида, ни модели;
 *  - начатый сценарий /start lead снимается: следующий вопрос — не лид;
 *  - группа, консоль владельца и чужие параметры — прежнее поведение;
 *  - привязку чата прочитать не удалось — «не смог проверить», без записи.
 * Шапка подмен — та же, что у telegram-webhook-kuzmich-brain.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetEntryLimits } from '@/lib/kuzmich/start-context-entry';
import { NextRequest } from 'next/server';
import { createInboundTable } from '../helpers/inbound-table';
import { RENTAL_SITE_PAUSE } from '@/lib/rental/site-pause';
import { leadConsentYesPayload } from '@/lib/telegram/lead-consent';

const m = vi.hoisted(() => ({
  resolve: vi.fn(),
  partnerLookupFails: false,
  pool: vi.fn(),
  db: vi.fn(),
  tools: vi.fn(),
  fallback: vi.fn(),
  direct: vi.fn(),
  tgSend: vi.fn(),
  createLead: vi.fn(),
  leadProcess: vi.fn(),
  createTicket: vi.fn(),
  openTickets: vi.fn(),
  addTicketMessage: vi.fn(),
  dispatch: vi.fn(),
  classify: vi.fn(),
  /** История разговора в tg_conversations — по возрастанию времени. */
  history: [] as Array<{ role: string; content: string }>,
  historyRows: [] as Array<{ userId: unknown; userName: unknown }>,
  /** Строка users по telegram_id: есть — турист привязан к аккаунту. */
  linkedUser: null as null | { id: string; name: string; role: string; email: string },
}));

vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => m.pool(...a) } }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.db(...a) }));
vi.mock('@/lib/ai/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/providers')>()),
  callToolsWaterfall: (...a: unknown[]) => m.tools(...a),
  callAIWaterfallDetailed: (...a: unknown[]) => m.fallback(...a),
  callAIWithModelDirect: (...a: unknown[]) => m.direct(...a),
  callAIFast: vi.fn().mockResolvedValue('нет'),
}));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => 'test-model' }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/services/safety/zone-weather', () => ({ getZoneWeatherForText: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/ai/route-knowledge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/route-knowledge')>()),
  searchRoutes: vi.fn().mockResolvedValue(''),
}));
vi.mock('@/lib/services/ingest/legislation-importer', () => ({ searchLegislation: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/telegram/operator-availability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/telegram/operator-availability')>()),
  searchOperatorAvailability: vi.fn().mockResolvedValue(''),
}));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: vi.fn().mockResolvedValue(undefined),
}));

// ── Транспорт и соседи роута ───────────────────────────────────────────────
vi.mock('@/lib/notifications/telegram', () => ({
  telegramService: {
    sendMessage: (...a: unknown[]) => m.tgSend(...a),
    answerCallback: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/lib/telegram/webhook-secret', () => ({ verifyWebhookSecret: () => 'ok', refuseUnconfiguredWebhook: vi.fn() }));
vi.mock('@/lib/telegram/bot-username', () => ({ resolveTelegramBotUsername: vi.fn().mockResolvedValue({ name: 'kuzmichai_bot' }) }));
vi.mock('@/lib/telegram/group-monitor', () => ({ groupMonitor: { processMessage: vi.fn() } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn().mockResolvedValue({ delivered: true }) }));
vi.mock('@/lib/planner/interests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/planner/interests')>()),
  findRoutesByInterests: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/leads/create', () => ({ createLead: (...a: unknown[]) => m.createLead(...a) }));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({
  leadProcessor: { process: (...a: unknown[]) => m.leadProcess(...a) },
}));
vi.mock('@/lib/support/ticket.service', () => ({
  createTicket: (...a: unknown[]) => m.createTicket(...a),
  getUserOpenTickets: (...a: unknown[]) => m.openTickets(...a),
  addTicketMessage: (...a: unknown[]) => m.addTicketMessage(...a),
}));
vi.mock('@/lib/agents/platform-agent', () => ({ PlatformAgent: { dispatch: (...a: unknown[]) => m.dispatch(...a) } }));
vi.mock('@/lib/kuzmich/tour-availability-tool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/kuzmich/tour-availability-tool')>()),
  resolveTourChoice: (...a: unknown[]) => m.resolve(...a),
}));
vi.mock('@/lib/agents/intent-classifier', () => ({ classifyIntentByKeywords: (...a: unknown[]) => m.classify(...a) }));

const telegram = await import('@/app/api/telegram/webhook/route');

const PHONE = '+7 914 123-45-67';
const SOS_HEAD = 'ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ';
const TOURIST = 4242;
const ADMIN = 777;

// Свой update_id на каждый апдейт: вебхук пропускает повтор того же id.
let nextUpdateId = 9001;

import { ROUTE_SAFETY_LINE } from '@/lib/kuzmich/route-safety';
import { resetMessengerChatGuardForTests, takeMessengerSlot, MESSENGER_PER_MINUTE, MESSENGER_MINUTE_LIMIT_TEXT } from '@/lib/kuzmich/messenger-chat-guard';

function post(text: string, opts: { chat?: number; type?: string; from?: number; updateId?: number } = {}): Promise<Response> {
  const chat = opts.chat ?? TOURIST;
  return telegram.POST(new NextRequest('http://localhost/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      update_id: opts.updateId ?? nextUpdateId++,
      message: {
        message_id: 1,
        from: { id: opts.from ?? chat, first_name: 'Анна' },
        chat: { id: chat, type: opts.type ?? 'private' },
        text,
      },
    }),
  }));
}

/** Всё, что ушло в модели: цикл инструментов, запасной водопад, одиночный вызов. */
function modelInput(): string {
  const msgs = [
    ...m.tools.mock.calls.map((c) => c[0]),
    ...m.fallback.mock.calls.map((c) => c[0]),
    ...m.direct.mock.calls.map((c) => c[0]),
  ] as Array<Array<{ content: string | null }>>;
  return msgs.flat().map((x) => x.content ?? '').join('\n');
}

/** Что получил человек: тексты всех отправленных сообщений. */
function sent(): string[] {
  return m.tgSend.mock.calls.map((c) => String((c[0] as { text: string }).text));
}

/**
 * Метка хода — ровно 12 шестнадцатеричных знаков (lib/ai/untrusted.ts).
 * В ней может случайно оказаться «914» из проверочного телефона, и проверка
 * «номер не ушёл в модель» краснеет, хотя номер стёрт. Так упал CI на main
 * 23.11: метка be914e7cdc48. Номер в метку не прячется: он с пробелами
 * и дефисами, а не сплошные 12 hex.
 */
function withoutTurnMark(text: string): string {
  return text.replace(/[0-9a-f]{12}/g, '');
}

beforeEach(() => {
  vi.clearAllMocks();
  // Все тесты файла пишут из одного чата: предел чата (PT-7) у каждого свой.
  resetMessengerChatGuardForTests();
  m.history = [];
  m.historyRows = [];
  m.partnerLookupFails = false;
  resetEntryLimits();
  m.resolve.mockResolvedValue({ kind: 'one', tour: TOUR });
  m.linkedUser = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubEnv('TAVILY_API_KEY', '');
  vi.stubEnv('BRAVE_SEARCH_API_KEY', '');
  vi.stubEnv('TELEGRAM_CHAT_ID', String(ADMIN));
  // Наружу из теста ничего не ходит: подменён и сам fetch.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тестах закрыта')));
  m.pool.mockImplementation(async (sql: unknown, params?: unknown[]) => {
    const q = String(sql);
    if (m.partnerLookupFails && q.includes('FROM partners') && q.includes('WHERE telegram_chat_id')) {
      throw Object.assign(new Error('down'), { code: '57P01' });
    }
    if (q.includes('INSERT INTO tg_conversations')) {
      m.history.push({ role: String(params?.[2] ?? ''), content: String(params?.[3] ?? '') });
      m.historyRows.push({ userId: params?.[4], userName: params?.[5] });
      return { rows: [] };
    }
    if (q.includes('FROM tg_conversations') && q.includes("role = 'assistant'")) {
      const last = [...m.history].reverse().find((h) => h.role === 'assistant');
      return { rows: last ? [{ content: last.content }] : [] };
    }
    if (q.includes('FROM tg_conversations') && q.includes('SELECT role, content')) {
      // Запрос истории — по убыванию времени, код разворачивает сам.
      return { rows: [...m.history].reverse() };
    }
    return { rows: [] };
  });
  m.db.mockImplementation(async (sql: unknown) => {
    const q = String(sql);
    if (q.includes('FROM users WHERE telegram_id')) return { rows: m.linkedUser ? [m.linkedUser] : [] };
    return { rows: [] };
  });
  m.tgSend.mockResolvedValue({ success: true });
  m.tools.mockResolvedValue({ content: 'Ответ Кузьмича по делу.', provider: 'deepseek' });
  m.fallback.mockResolvedValue({ text: 'ЗАПАСНОЙ ОТВЕТ', provider: 'fallback', tier: 1, failed: false });
  m.createLead.mockResolvedValue('lead-1');
  m.createTicket.mockResolvedValue({ id: 'ticket-0001-abcd', category: 'other' });
  m.openTickets.mockResolvedValue([]);
  m.classify.mockReturnValue('unknown');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });


const TOUR = {
  id: 88, slug: 'dikie-istochniki', title: 'Дикие термальные источники', base_price: 9500, price_unit: 'per_person',
  operator_name: 'Лагуна', main_place_id: null, place: null, nearest_free_date: null, any_day_open: null,
};
const markups = () => m.tgSend.mock.calls.map((c) => JSON.stringify((c[0] as { replyMarkup?: unknown }).replyMarkup ?? null));

describe('Telegram: вход по ссылке тура', () => {
  it('одно сообщение о туре; кнопки — форма тура и MAX с тем же туром; одна строка истории без имени; ни лида, ни модели', async () => {
    await post('/start tour_88');
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain('Вы открыли чат по ссылке тура.');
    expect(sent()[0]).toContain('<a href="https://vedarai.ru/catalog/tours/dikie-istochniki">Дикие термальные источники</a>');
    expect(sent()[0]).toContain('Имя и телефон в этот чат не пишите');
    expect(markups()[0]).toContain('https://max.ru/id4101147649_bot?start=tour_88');
    expect(markups()[0]).toContain('https://vedarai.ru/catalog/tours/dikie-istochniki');
    expect(m.resolve).toHaveBeenCalledWith('88');
    expect(m.history).toEqual([{ role: 'assistant', content: expect.stringMatching(/^Вы открыли чат по ссылке тура\./) }]);
    expect(m.historyRows).toEqual([{ userId: TOURIST, userName: null }]);
    expect(m.createLead).not.toHaveBeenCalled();
    expect(m.tools).not.toHaveBeenCalled();
  });

  it('вход снимает и черновик заявки этого чата (его ведёт второй вход бота)', async () => {
    await post('/start tour_88');
    const deletes = m.pool.mock.calls.filter((c) => String(c[0]).includes('DELETE FROM tg_booking_flow'));
    expect(deletes.map((c) => c[1])).toContainEqual([TOURIST, 'tourist']);
  });

  it('после /start lead вход с контекстом снимает сценарий лида: следующий вопрос — не лид', async () => {
    await post('/start lead');
    // Сценарий лида открывает «Согласен» под текстом согласия (06.12).
    await telegram.POST(new NextRequest('http://localhost/api/telegram/webhook', {
      method: 'POST',
      body: JSON.stringify({
        update_id: nextUpdateId++,
        callback_query: {
          id: 'cq-lead', from: { id: TOURIST, first_name: 'Анна' },
          message: { message_id: 5, chat: { id: TOURIST, type: 'private' } },
          data: leadConsentYesPayload(),
        },
      }),
    }));
    await post('/start tour_88');
    await post('Сколько стоит?');
    expect(m.createLead).not.toHaveBeenCalled();
    expect(sent().at(-1)).toContain('В прошлом списке это');
  });

  it('группа — не вход с контекстом: резолвер тура не зовётся, истории о туре нет', async () => {
    await post('/start tour_88', { chat: -100500, type: 'supergroup', from: TOURIST });
    expect(m.resolve).not.toHaveBeenCalled();
    expect(m.history.filter((h) => h.content.includes('по ссылке тура'))).toEqual([]);
  });

  it('консоль владельца — не вход с контекстом', async () => {
    await post('/start tour_88', { chat: ADMIN, from: ADMIN });
    expect(m.resolve).not.toHaveBeenCalled();
  });

  it('чужие параметры (route_12, tour_0) — прежнее приветствие, резолвер тура не зовётся', async () => {
    await post('/start route_12');
    await post('/start tour_0');
    expect(m.resolve).not.toHaveBeenCalled();
    expect(sent().some((t) => t.includes('по ссылке тура'))).toBe(false);
  });

  it('привязку чата прочитать не удалось — «не смог проверить», без записи и без резолвера', async () => {
    m.partnerLookupFails = true;
    await post('/start tour_88');
    expect(sent().at(-1)).toBe('Не смог проверить каталог — попробуйте позже.');
    expect(m.resolve).not.toHaveBeenCalled();
    expect(m.history).toEqual([]);
  });
});
