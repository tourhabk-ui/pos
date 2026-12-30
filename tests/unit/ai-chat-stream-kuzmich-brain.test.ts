/**
 * tests/unit/ai-chat-stream-kuzmich-brain.test.ts
 *
 * POST /api/ai/chat-stream — подключение SSE-чата к мозгу Кузьмича (core.ts).
 * Контракт: турист → aiChatAgentLoop с KUZMICH_SYSTEM, ответ уходит в SSE
 * по словам (token-события), OpenRouter-стрим НЕ открывается (нет двойной
 * генерации); loop вернул null → фолбэк на legacy one-shot с прежним
 * псевдостримом; не-tourist роль → loop не вызывается. SSE-контракт
 * (start/token/end + finalResponse) сохранён — его читают клиенты потока.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

vi.mock('@/lib/errors/sanitize', () => ({ safeMsg: (e: unknown) => String(e) }));
const queryMock = vi.fn().mockResolvedValue({ rows: [] });
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/ai/prompts', () => ({
  getSystemPrompt: vi.fn(() => 'LEGACY_PROMPT'),
  buildMessageHistory: vi.fn((sys: string, hist: unknown[]) => [{ role: 'system', content: sys }, ...hist]),
}));
vi.mock('@/lib/ai/rag-context', () => ({
  buildRAGContext: vi.fn().mockResolvedValue('\nRAG_CTX'),
  buildGeoContext: vi.fn().mockResolvedValue(''),
}));
const getOpenRouterKeyMock = vi.fn(() => null); // ленивый OR-стрим: без ключа → null
vi.mock('@/lib/ai/provider-config', () => ({ getOpenRouterKey: () => getOpenRouterKeyMock() }));
vi.mock('@/lib/rate-limit', () => ({
  createRateLimiter: () => ({ check: () => true }),
  getClientIp: () => '10.0.0.1',
}));
const getUserMock = vi.fn().mockResolvedValue(null);
vi.mock('@/lib/auth/jwt', () => ({ getUserFromRequest: (...a: unknown[]) => getUserMock(...a) }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => 'test-model' }));
const callAIWithModelDirectMock = vi.fn().mockResolvedValue('LEGACY_ANSWER');
vi.mock('@/lib/ai/providers', () => ({
  callAIWithModelDirect: (...a: unknown[]) => callAIWithModelDirectMock(...a),
}));
vi.mock('@/lib/ai/interest-extractor', () => ({ extractAndEncryptInterests: () => null }));
vi.mock('@/lib/ai/user-memory', () => ({
  loadUserMemory: vi.fn().mockResolvedValue(null),
  loadTripHistory: vi.fn().mockResolvedValue([]),
  extractMemoryFromMessage: () => ({}),
  buildMemoryContext: () => '',
  buildAgentInsightsForTourist: vi.fn().mockResolvedValue(''),
  upsertUserMemory: vi.fn(),
  synthesizeUserNotes: vi.fn(),
}));

const findToursByIdsMock = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/ai/booking-intent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/booking-intent')>()),
  findToursByIds: (...a: unknown[]) => findToursByIdsMock(...a),
}));

const aiChatAgentLoopMock = vi.fn();
const catalogMock = vi.fn().mockResolvedValue(null);
vi.mock('@/lib/kuzmich/core', async () => ({
  // Сборка данных хода — заглушкой: настоящую держит kuzmich-same-facts-all-surfaces.
  ...(await import('../helpers/kuzmich-turn-stub')).kuzmichTurnStub('KUZMICH_PERSONA', [{ id: 'p1', name: 'Верхне-Паратунские источники', url: 'https://vedarai.ru/places/verhne-paratunskie' }]),
  aiChatAgentLoop: (...a: unknown[]) => aiChatAgentLoopMock(...a),
  loadTourCatalogEntries: () => catalogMock(),
  KUZMICH_SYSTEM: 'KUZMICH_PERSONA',
}));

import { POST } from '@/app/api/ai/chat-stream/route';
import { SAVE_CHAT_SESSION_SQL } from '@/lib/kuzmich/chat-session-save';

function postReq(body: unknown): NextRequest {
  return new Request('http://localhost/api/ai/chat-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

/** Прочитать весь SSE-стрим и распарсить события */
async function readSSE(res: Response): Promise<Array<{ type: string; content?: string; finalResponse?: string }>> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map(evt => evt.replace(/^data: /, ''))
    .filter(Boolean)
    .map(payload => JSON.parse(payload));
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserMock.mockResolvedValue(null);
  queryMock.mockResolvedValue({ rows: [] });
  callAIWithModelDirectMock.mockResolvedValue('LEGACY_ANSWER');
});

// Проверка безопасности ИИ-части 26.11: длина реплик присланной истории не
// ограничивалась, и десять реплик по сорок тысяч знаков шли в модель на
// каждом ходе цикла. Теперь у реплики потолок, а в модель история идёт
// через trimHistory — те же потолки, что у гостя.
describe('POST /api/ai/chat-stream — история под потолками', () => {
  it('длинная история клиента доходит до цикла обрезанной, вопрос — последним', async () => {
    aiChatAgentLoopMock.mockResolvedValue('Ответ');
    const history = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `реплика ${i} ` + 'х'.repeat(15_000),
    }));
    const res = await POST(postReq({ message: 'А погода?', history }));
    await readSSE(res);
    const [, , sent] = aiChatAgentLoopMock.mock.calls[0] as [string, string, Array<{ role: string; content: string }>];
    expect(sent.length).toBeLessThanOrEqual(10);
    expect(sent.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(12_000);
    expect(sent[sent.length - 1]).toMatchObject({ role: 'user', content: 'А погода?' });
  });

  it('реплика истории длиннее 20 000 знаков — запрос отклоняется до модели', async () => {
    const res = await POST(postReq({ message: 'Привет', history: [{ role: 'user', content: 'х'.repeat(20_001) }] }));
    expect(res.status).toBe(400);
    expect(aiChatAgentLoopMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/ai/chat-stream — мозг Кузьмича', () => {
  it('турист → loop с KUZMICH_SYSTEM, ответ по словам, финал в end-событии', async () => {
    aiChatAgentLoopMock.mockResolvedValue('Мутновский сейчас в жёлтом статусе');

    const res = await POST(postReq({ message: 'Расскажи про Мутновский' }));
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');

    const events = await readSSE(res);
    expect(events[0]).toMatchObject({ type: 'start' });
    const tokens = events.filter(e => e.type === 'token').map(e => e.content).join('');
    expect(tokens).toBe('Мутновский сейчас в жёлтом статусе');
    const end = events.find(e => e.type === 'end');
    expect(end?.finalResponse).toBe('Мутновский сейчас в жёлтом статусе');

    const [, systemContent, history] = aiChatAgentLoopMock.mock.calls[0] as [string, string, Array<{ role: string; content: string }>];
    expect(systemContent.startsWith('KUZMICH_PERSONA')).toBe(true);
    expect(history[history.length - 1]).toMatchObject({ role: 'user', content: 'Расскажи про Мутновский' });
    // Мозг ответил — OpenRouter-стрим и legacy one-shot не трогались
    expect(getOpenRouterKeyMock).not.toHaveBeenCalled();
    expect(callAIWithModelDirectMock).not.toHaveBeenCalled();
  });

  it('loop вернул null → фолбэк на legacy one-shot, SSE-контракт сохранён', async () => {
    aiChatAgentLoopMock.mockResolvedValue(null);

    const res = await POST(postReq({ message: 'Привет' }));
    const events = await readSSE(res);

    const end = events.find(e => e.type === 'end');
    expect(end?.finalResponse).toBe('LEGACY_ANSWER');
    expect(callAIWithModelDirectMock).toHaveBeenCalledTimes(1);
  });

  // Ответ гостю 22.12: запасной вызов отвечал по старой инструкции и без ссылок.
  it('запасной вызов: тот же промпт, что у цикла; названный тур — ссылкой и в ответе цикла, и в запасном', async () => {
    const line = 'ID45: "Малкинские дикие горячие источники" — Малки тип:thermal 6 ч 9 000 ₽ за человека | Оп: Лагуна Экспедиция';
    catalogMock.mockResolvedValue({ text: line, entries: new Map([['45', { line, price: { amount: 9000, unit: 'per_person', each: null } }]]) });
    findToursByIdsMock.mockResolvedValue([{ id: 45, slug: 'malki', title: 'Малкинские дикие горячие источники', base_price: '9000.00' }]);
    const said = '**Есть** «Малкинские дикие горячие источники» — 9 000 ₽ за человека. Рядом Верхне-Паратунские источники.';
    const place = '[Верхне-Паратунские источники](/places/verhne-paratunskie)';
    const linked = '«[Малкинские дикие горячие источники](/catalog/tours/malki)» — 9 000 ₽ за человека.';

    aiChatAgentLoopMock.mockResolvedValue(null);
    callAIWithModelDirectMock.mockResolvedValue(said);
    const backup = (await readSSE(await POST(postReq({ message: 'Горячие источники на выходные' })))).find((e) => e.type === 'end');
    expect(backup?.finalResponse).toContain(`Есть ${linked}`);
    expect(backup?.finalResponse).toContain(place);
    const sent = callAIWithModelDirectMock.mock.calls[0]![0] as Array<{ content: string }>;
    expect(sent[0]!.content).toMatch(/^KUZMICH_PERSONA/);
    expect(sent[0]!.content).not.toContain('LEGACY_PROMPT');

    aiChatAgentLoopMock.mockImplementation(async (_t: string, _s: string, _h: unknown[], _e: unknown[], runs: unknown[]) => {
      runs.push({ name: 'get_tours', producedData: true, output: line });
      return said;
    });
    const loop = (await readSSE(await POST(postReq({ message: 'Горячие источники на выходные' })))).find((e) => e.type === 'end');
    expect(loop?.finalResponse).toContain(`Есть ${linked}`);
    expect(loop?.finalResponse).toContain(place);

    // В беде — блок 112 и слова ответа, без ссылок на места: ни циклом, ни запасным.
    const distress = 'Помогите, мы заблудились, друг сломал ногу';
    const stay = 'Оставайтесь на месте. Рядом Верхне-Паратунские источники.';
    callAIWithModelDirectMock.mockResolvedValue(stay);
    for (const answered of [stay, null]) {
      aiChatAgentLoopMock.mockResolvedValue(answered);
      const sos = (await readSSE(await POST(postReq({ message: distress })))).find((e) => e.type === 'end');
      expect(sos?.finalResponse).toContain('112');
      expect(sos?.finalResponse).toContain('Верхне-Паратунские источники');
      expect(sos?.finalResponse).not.toContain('](/places/');
    }

    // Инструмента цикл не звал: цена — того же тура из каталога, она остаётся.
    aiChatAgentLoopMock.mockResolvedValue(said);
    const noTool = (await readSSE(await POST(postReq({ message: 'Горячие источники на выходные' })))).find((e) => e.type === 'end');
    expect(noTool?.finalResponse).toContain(`Есть ${linked}`);
    catalogMock.mockResolvedValue(null);
  });

  it('не-tourist роль (operator), подтверждённая входом → loop не вызывается, legacy как раньше', async () => {
    getUserMock.mockResolvedValue({ userId: 'op-1', role: 'operator' });
    const res = await POST(postReq({ message: 'Привет', role: 'operator' }));
    const events = await readSSE(res);

    expect(aiChatAgentLoopMock).not.toHaveBeenCalled();
    const end = events.find(e => e.type === 'end');
    expect(end?.finalResponse).toBe('LEGACY_ANSWER');
  });
});

/**
 * Чужая сессия в стриме (аудит 15.10, 1.14 — найдено при сведении выходов).
 * /api/ai/chat чужую сессию не читал и не писал, стрим — читал и писал: зная
 * id сессии другого аккаунта, можно было получить его переписку в контекст
 * ответа и затереть её своей. Правило то же, что у сайта.
 */
describe('POST /api/ai/chat-stream — чужая сессия', () => {
  const OWNER = 'user-owner';
  function sessionOf(userId: string | null) {
    queryMock.mockImplementation(async (sql: string) => (/FROM chat_sessions/.test(sql)
      ? { rows: [{ messages: [{ role: 'user', content: 'ЧУЖАЯ ПЕРЕПИСКА: мой маршрут и даты' }], user_message_count: 1, interests_encrypted: null, user_id: userId }] }
      : { rows: [] }));
  }
  const historySent = () => JSON.stringify(aiChatAgentLoopMock.mock.calls[0]?.[2] ?? []);
  const savedSession = () => queryMock.mock.calls.some(([sql]) => /INSERT INTO chat_sessions/.test(String(sql)));

  it('сессия чужого аккаунта: переписка не уходит в модель, сессия не перезаписывается', async () => {
    sessionOf(OWNER);
    aiChatAgentLoopMock.mockResolvedValue('Ответ');
    await readSSE(await POST(postReq({ message: 'Что там у меня?', sessionId: 'sess-owner' })));
    expect(historySent()).not.toContain('ЧУЖАЯ ПЕРЕПИСКА');
    expect(savedSession()).toBe(false);
  });

  it('своя сессия: переписка в контексте, сессия сохраняется', async () => {
    sessionOf(OWNER);
    getUserMock.mockResolvedValue({ userId: OWNER, role: 'tourist' });
    aiChatAgentLoopMock.mockResolvedValue('Ответ');
    await readSSE(await POST(postReq({ message: 'Что там у меня?', sessionId: 'sess-owner' })));
    expect(historySent()).toContain('ЧУЖАЯ ПЕРЕПИСКА');
    expect(savedSession()).toBe(true);
  });

  it('анонимная сессия (без аккаунта) остаётся общей для того, кто знает id', async () => {
    sessionOf(null);
    aiChatAgentLoopMock.mockResolvedValue('Ответ');
    await readSSE(await POST(postReq({ message: 'Продолжим', sessionId: 'sess-anon' })));
    expect(historySent()).toContain('ЧУЖАЯ ПЕРЕПИСКА');
    expect(savedSession()).toBe(true);
  });

  it('ничья сессия, продолженная после входа: запись — общим запросом с хозяином, id вошедшего (#2327)', async () => {
    // Хозяина на конфликте записывает SAVE_CHAT_SESSION_SQL — это доказано на
    // настоящей базе (tourist-cabinet.pg.test.ts); здесь — что стрим пишет
    // именно им и передаёт вошедшего, а не свой запрос без хозяина.
    sessionOf(null);
    getUserMock.mockResolvedValue({ userId: 'user-new', role: 'tourist' });
    aiChatAgentLoopMock.mockResolvedValue('Ответ');
    await readSSE(await POST(postReq({ message: 'я Иван, +79991234567', sessionId: 'sess-anon' })));
    const save = queryMock.mock.calls.find(([sql]) => /INSERT INTO chat_sessions/.test(String(sql)));
    expect(save?.[0]).toBe(SAVE_CHAT_SESSION_SQL);
    expect((save?.[1] as unknown[])[0]).toBe('sess-anon');
    expect((save?.[1] as unknown[])[1]).toBe('user-new');
  });
});
