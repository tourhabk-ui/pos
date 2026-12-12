// @vitest-environment node
/**
 * Бот MAX: вход по ссылке тура (05.12) — сцены через настоящий вебхук и
 * настоящий мозг Кузьмича; подменены база, транспорт MAX, модель и резолвер
 * тура. Судится то, что получает человек, и что пишется в базу.
 *
 *  - заверенный bot_started tour_<N>: приветствие о туре, кнопка заявки с его
 *    номером, одна строка истории (ассистент, id человека, без имени);
 *  - неотправленная заявка на другой тур снимается при входе: следующее «да»
 *    её не отправляет;
 *  - кнопка «Оформить заявку» начинает заявку на тур из кнопки — тем же
 *    путём, что выбор номера из списка; тура на витрине нет — так и сказано;
 *  - чужие параметры запуска ведут себя как прежде (обычное приветствие).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  maxSend: vi.fn(),
  maxSendUser: vi.fn(),
  answerCb: vi.fn(),
  maxFetch: vi.fn(),
  pool: vi.fn(),
  tools: vi.fn(),
  resolve: vi.fn(),
  submit: vi.fn(),
  history: [] as Array<{ role: string; content: string; userId: unknown; userName: unknown; mode: unknown }>,
  flow: null as null | Record<string, unknown>,
}));

vi.mock('@/lib/max/max-fetch', () => ({
  maxBot: () => ({ api: { sendMessageToChat: m.maxSend, sendMessageToUser: m.maxSendUser, answerOnCallback: m.answerCb } }),
  maxFetch: (...a: unknown[]) => m.maxFetch(...a),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => m.pool(...a) } }));
vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callToolsWaterfall: (...a: unknown[]) => m.tools(...a),
}));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/kuzmich/watch-flow', () => ({
  handleWatchMessage: vi.fn().mockResolvedValue(false),
  deleteWatchDraft: vi.fn().mockResolvedValue(undefined),
  telegramWatchRedirect: () => null,
}));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/kuzmich/tour-availability-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/tour-availability-tool')>()),
  resolveTourChoice: (...a: unknown[]) => m.resolve(...a),
}));
vi.mock('@/lib/kuzmich/chat-request-submit', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/chat-request-submit')>()),
  submitChatRequest: (...a: unknown[]) => m.submit(...a),
}));

import { holdChatRequest, hasPendingChatRequest } from '@/lib/kuzmich/pending-request';
import { resetEntryLimits } from '@/lib/kuzmich/start-context-entry';
import { resetMessengerChatGuardForTests } from '@/lib/kuzmich/messenger-chat-guard';

const KEY = 'test-webhook-key-05-12';
const VERIFIED = `http://localhost/api/max/kuzmich?s=${KEY}`;
const CHAT = 77;
let nextSeq = 1;

const TOUR = {
  id: 88, slug: 'dikie-istochniki', title: 'Дикие термальные источники', base_price: 9500, price_unit: 'per_person',
  operator_name: 'Лагуна', main_place_id: null, place: null, nearest_free_date: null, any_day_open: null,
};

const started = (payload: string | null, user: Record<string, unknown> | null = { user_id: CHAT, name: 'Анна' }) => ({
  update_type: 'bot_started', timestamp: 1, chat_id: CHAT, payload, ...(user ? { user } : {}),
});
const message = (text: string) => ({
  update_type: 'message_created', timestamp: nextSeq,
  message: {
    sender: { user_id: CHAT, name: 'Анна' },
    recipient: { chat_id: CHAT, chat_type: 'dialog' },
    body: { mid: `m-${nextSeq}`, seq: nextSeq++, text },
  },
});
const press = (payload: string) => ({
  update_type: 'message_callback', timestamp: 1,
  callback: { timestamp: 1, callback_id: `cb-${nextSeq++}`, payload, user: { user_id: CHAT, name: 'Анна' } },
  message: { recipient: { chat_id: CHAT, chat_type: 'dialog' }, body: { mid: 'm-menu', seq: 1, text: 'меню' } },
});

async function send(update: unknown, url = VERIFIED): Promise<void> {
  const { POST } = await import('@/app/api/max/kuzmich/route');
  await POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(update) }));
}

const replies = () => m.maxSend.mock.calls.filter((c) => c[0] === CHAT).map((c) => String(c[1]));
const buttonsOf = (i: number) => JSON.stringify(m.maxSend.mock.calls.filter((c) => c[0] === CHAT)[i]?.[2] ?? null);

beforeEach(() => {
  for (const f of [m.maxSend, m.maxSendUser, m.answerCb, m.maxFetch, m.pool, m.tools, m.resolve, m.submit]) f.mockReset();
  m.history = [];
  m.flow = null;
  resetEntryLimits();
  resetMessengerChatGuardForTests();
  m.maxSend.mockResolvedValue({});
  m.answerCb.mockResolvedValue({});
  m.tools.mockResolvedValue({ content: 'ОТВЕТ МОДЕЛИ', provider: 'test' });
  m.resolve.mockResolvedValue({ kind: 'one', tour: TOUR });
  m.submit.mockResolvedValue({ text: 'ЗАЯВКА ОТПРАВЛЕНА' });
  m.pool.mockImplementation(async (sql: unknown, params?: unknown[]) => {
    const q = String(sql);
    if (q.includes('INSERT INTO tg_conversations')) {
      m.history.push({ mode: params?.[1], role: String(params?.[2]), content: String(params?.[3]), userId: params?.[4], userName: params?.[5] });
      return { rows: [] };
    }
    if (q.includes('FROM tg_conversations') && q.includes("role = 'assistant'")) {
      const last = [...m.history].reverse().find((h) => h.role === 'assistant');
      return { rows: last ? [{ content: last.content }] : [] };
    }
    if (q.includes('FROM tg_conversations')) return { rows: [...m.history].reverse() };
    if (q.includes('INSERT INTO tg_booking_flow')) { m.flow = JSON.parse(String(params?.[2])); return { rows: [] }; }
    if (q.includes('DELETE FROM tg_booking_flow')) { m.flow = null; return { rows: [] }; }
    if (q.includes('FROM tg_booking_flow')) return { rows: m.flow ? [{ state: m.flow }] : [] };
    return { rows: [] };
  });
  vi.stubEnv('MAX_BOT_TOKEN', 'test-token');
  vi.stubEnv('MAX_WEBHOOK_SECRET', KEY);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('MAX: вход по ссылке тура', () => {
  it('приветствие о туре, кнопка заявки с его номером; одна строка истории — ассистент, id человека, без имени', async () => {
    await send(started('tour_88'));
    const texts = replies();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('Вы открыли чат по ссылке тура.');
    expect(texts[0]).toContain('- Дикие термальные источники — Лагуна — ');
    expect(buttonsOf(0)).toContain('"payload":"book_tour:88"');
    expect(m.resolve).toHaveBeenCalledWith('88');
    expect(m.tools).not.toHaveBeenCalled();
    expect(m.history).toHaveLength(1);
    expect(m.history[0]).toMatchObject({ mode: 'max', role: 'assistant', userId: CHAT, userName: null });
    expect(m.history[0].content.startsWith('Вы открыли чат по ссылке тура.')).toBe(true);
  });

  it('сверх предела записи — вместо приветствия отказ, и «сколько стоит?» не отвечает о другом туре', async () => {
    const tours = [88, 89, 90, 91];
    m.resolve.mockImplementation(async (id: string) => ({ kind: 'one', tour: { ...TOUR, id: Number(id), title: `Тур ${id}`, slug: `t-${id}` } }));
    for (const id of tours) await send(started(`tour_${id}`));
    expect(m.history).toHaveLength(3);
    expect(replies().at(-1)).toBe('Слишком много переходов по ссылкам за короткое время. Подождите минуту и откройте ссылку снова.');
    expect(replies().at(-1)).not.toContain('Тур 91');
  });

  it('повторный «Старт» по той же ссылке — второе приветствие, но не вторая строка истории', async () => {
    await send(started('tour_88'));
    await send(started('tour_88'));
    expect(replies()).toHaveLength(2);
    expect(m.history).toHaveLength(1);
  });

  it('в апдейте нет человека — приветствие обычное, истории нет', async () => {
    await send(started('tour_88', null));
    expect(replies()[0]).not.toContain('по ссылке тура');
    expect(m.history.filter((h) => h.content.includes('по ссылке тура'))).toHaveLength(0);
  });

  it('тура нет на витрине — так и сказано, истории нет', async () => {
    m.resolve.mockResolvedValue({ kind: 'none' });
    await send(started('tour_88'));
    expect(replies()[0]).toContain('Тура с таким номером на витрине нет.');
    expect(m.history).toHaveLength(0);
  });

  it('чужой параметр (lead, tour_0) — прежнее приветствие, резолвер тура не зовётся', async () => {
    await send(started('lead'));
    await send(started('tour_0'));
    expect(replies().filter((t) => t.includes('Я Кузьмич'))).toHaveLength(2);
    expect(m.resolve).not.toHaveBeenCalled();
  });

  it('после приветствия «Сколько стоит?» — цена строки приветствия кодом, модель не зовётся', async () => {
    await send(started('tour_88'));
    await send(message('Сколько стоит?'));
    const answer = replies().find((t) => t.includes('В прошлом списке это')) ?? '';
    expect(answer).toContain('В прошлом списке это «Дикие термальные источники»');
    expect(m.tools).not.toHaveBeenCalled();
  });
});

describe('MAX: неотправленная заявка на другой тур снимается при входе', () => {
  it('черновик на шаге подтверждения → вход tour_88 → «да»: старая заявка не уходит, человеку сказано, что снято', async () => {
    m.flow = {
      step: 'confirm', started_at: Date.now(), name: 'Иван', phone: '+79140000000', date: '2026-12-20', participants: 2,
      tour: { id: 5, title: 'Тур Y', base_price: 1000, price_unit: null, multi_day_count: null, operator_name: 'Y', slug: null },
    };
    await send(started('tour_88'));
    expect(replies()[0]).toContain('Неотправленную заявку на «Тур Y» снял: ничего не ушло.');
    expect(m.flow).toBeNull();
    await send(message('да'));
    expect(m.submit).not.toHaveBeenCalled();
    expect(replies().join('\n')).not.toContain('ЗАЯВКА ОТПРАВЛЕНА');
  });

  it('отложенная сводка заявки одной репликой снимается и при отказе базы', async () => {
    holdChatRequest(`max:${CHAT}`, { tourId: 5 } as never, 'Тур Z');
    m.resolve.mockRejectedValue(Object.assign(new Error('down'), { code: '57P01' }));
    await send(started('tour_88'));
    expect(hasPendingChatRequest(`max:${CHAT}`)).toBe(false);
    expect(replies()[0]).toContain('Неотправленную заявку на «Тур Z» снял');
    expect(replies()[0]).toContain('Не смог проверить каталог — попробуйте позже.');
    expect(m.history).toHaveLength(0);
  });
});

describe('MAX: кнопка «Оформить заявку» под приветствием', () => {
  it('начинает заявку на тур из кнопки: первое сообщение называет тур и продавца, черновик — на шаге имени', async () => {
    await send(press('book_tour:88'));
    expect(m.resolve).toHaveBeenCalledWith('88');
    const last = replies().at(-1) ?? '';
    expect(last).toContain('Заявка оператору: <b>Дикие термальные источники</b> — <b>Лагуна</b>');
    expect(last).toContain('Как вас зовут?');
    expect(m.flow).toMatchObject({ step: 'name', tour: { id: 88 } });
  });

  it('тура на витрине больше нет — сказано, черновика нет (и прежний снят)', async () => {
    m.flow = { step: 'name', started_at: Date.now(), tour: { id: 5, title: 'Тур Y' } };
    m.resolve.mockResolvedValue({ kind: 'none' });
    await send(press('book_tour:88'));
    expect(replies().at(-1)).toContain('Тура с таким номером на витрине нет.');
    expect(m.flow).toBeNull();
  });

  it('база не ответила — «не смог проверить», черновика нет (и прежний снят: «да» его не отправит)', async () => {
    m.flow = {
      step: 'confirm', started_at: Date.now(), name: 'Иван', phone: '+79140000000', date: '2026-12-20', participants: 2,
      tour: { id: 5, title: 'Тур Y', base_price: 1000, price_unit: null, multi_day_count: null, operator_name: 'Y', slug: null },
    };
    m.resolve.mockRejectedValue(new Error('down'));
    await send(press('book_tour:88'));
    expect(replies().at(-1)).toBe('Не смог проверить туры — попробуйте позже.');
    expect(m.flow).toBeNull();
  });

  it('нажатие снимает отложенную сводку: «да» после него не отправит старую заявку', async () => {
    holdChatRequest(`max:${CHAT}`, { tourId: 5 } as never, 'Тур Z');
    await send(press('book_tour:88'));
    expect(hasPendingChatRequest(`max:${CHAT}`)).toBe(false);
  });
});
