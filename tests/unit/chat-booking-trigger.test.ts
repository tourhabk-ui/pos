/**
 * Когда веб-чат Кузьмича показывает форму заявки на тур (#3955, вторая часть;
 * слово владельца 04.12 «действуй»).
 *
 * Реплика «хочу на этот тур 12-го вдвоём» форму не открывала: в списке готовых
 * оборотов был «хочу этот», а подстроки такой в реплике нет. Держится:
 *  - правило срабатывания — вызовом на репликах;
 *  - «этот тур» — тур, единственный названный в прошлом ответе Кузьмича;
 *  - роут: форма под ответом с числом людей из реплики; два тура в прошлом
 *    ответе — формы нет; назван другой тур — форма на нём.
 * Роут вызывается настоящий; подменены модели, база и выбор тура по словам.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

vi.mock('@/lib/errors/sanitize', () => ({ safeMsg: (e: unknown) => String(e) }));
vi.mock('@/lib/database', () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } }));
vi.mock('@/lib/rate-limit', () => ({ createRateLimiter: () => ({ check: () => true }), getClientIp: () => '10.0.0.1' }));
const legacyMock = vi.fn();
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: (...a: unknown[]) => legacyMock(...a), callVision: vi.fn() }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => 'test-model' }));
vi.mock('@/lib/auth/jwt', () => ({ getUserFromRequest: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/ai/interest-extractor', () => ({ extractAndEncryptInterests: () => null }));
vi.mock('@/lib/agents/platform-agent', () => ({ PlatformAgent: { dispatch: vi.fn() } }));
vi.mock('@/lib/ai/user-memory', () => ({
  loadUserMemory: vi.fn().mockResolvedValue(null), upsertUserMemory: vi.fn(), extractMemoryFromMessage: () => ({}),
  buildMemoryContext: () => '', buildAgentInsightsForTourist: vi.fn().mockResolvedValue(''),
  loadTripHistory: vi.fn().mockResolvedValue([]), synthesizeUserNotes: vi.fn(), addViewedTour: vi.fn(),
}));
const findRelevantToursMock = vi.fn();
const findToursByIdsMock = vi.fn();
vi.mock('@/lib/ai/booking-intent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/booking-intent')>()),
  findRelevantTours: (...a: unknown[]) => findRelevantToursMock(...a),
  findToursByIds: (...a: unknown[]) => findToursByIdsMock(...a),
}));
vi.mock('@/lib/kuzmich/engagement', () => ({ recordEngagementSignal: vi.fn() }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue(''), buildGeoContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/ai/tourist-demand-aggregator', () => ({ recordTouristDemand: vi.fn() }));
vi.mock('@/lib/agents/sdk/sdk-runner', () => ({ runSDKAgent: vi.fn().mockResolvedValue({ response: 'SDK_ANSWER' }) }));
vi.mock('@/lib/agents/sdk/tourist-tools', () => ({ getTouristTools: vi.fn(() => []) }));
vi.mock('@/lib/agents/sdk/operator-tools', () => ({ getOperatorTools: vi.fn() }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));

// Срез витрины в формате get_tours — его читает поиск названий в ответе.
const CATALOG = [
  'ID36: "Зимняя рыбалка: ноябрь — январь" тип:fishing 1 день от 12 000 ₽/чел. | Оп: Камчатская рыбалка',
  'ID70: "Восхождение на вулкан Горелый и лавовые пещеры" — Горелый тип:volcano 1 день от 15 000 ₽/чел. | Оп: Андрей Запорожец',
].join('\n');
// Каталог отдаёт и общий текст, и строку каждого тура — той же формой, что настоящий.
const CATALOG_ENTRIES = new Map(CATALOG.split('\n').map((line) => [/^ID(\d+)/.exec(line)?.[1] ?? '', { line }]));
const catalogMock = vi.fn();
const loopMock = vi.fn();
vi.mock('@/lib/kuzmich/core', async () => ({
  ...(await import('../helpers/kuzmich-turn-stub')).kuzmichTurnStub('KUZMICH_PERSONA'),
  // Ответ этого хода тура не называет: форма должна прийти не из него.
  aiChatAgentLoop: (...a: unknown[]) => loopMock(...a),
  KUZMICH_SYSTEM: 'KUZMICH_PERSONA',
  isAIErrorResponse: (t: string) => t === 'AI_ERROR',
  loadTourCatalogEntries: (...a: unknown[]) => catalogMock(...a),
}));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/kuzmich/answer-timing', () => ({ recordKuzmichAnswer: vi.fn() }));
// Готовый ответ витрины без модели — выключен: иначе он отвечал бы раньше цикла
// Кузьмича, и ни цикл, ни запасной путь поиска по словам в тесте не шли бы.
vi.mock('@/lib/kuzmich/commercial-turn', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/kuzmich/commercial-turn')>()),
  resolveCommercialTurn: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/kuzmich/chat-session-save', () => ({ saveChatSession: vi.fn().mockResolvedValue(undefined) }));

// Выбор тура по словам реплики — подменён: его держит chat-booking-tour.test.ts.
// Поиск тура прошлого ответа — настоящий.
const pickMock = vi.fn();
vi.mock('@/lib/ai/chat-booking-tour', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/chat-booking-tour')>()),
  pickChatBookingTour: (...a: unknown[]) => pickMock(...a),
}));
vi.mock('@/app/api/mcp/route', () => ({ runPublicTool: vi.fn() }));

import { POST } from '@/app/api/ai/chat/route';
import { BOOKING_TRIGGERS_CHAT, refersToShownTour, wantsChatBooking } from '@/lib/ai/chat-booking-trigger';
import { tourNamedInPreviousAnswer } from '@/lib/ai/chat-booking-tour';
import { BENIGN_CASES, GOLDEN_CASES } from '@/lib/kuzmich/safety-eval';

const TODAY = new Date('2026-12-04T00:00:00Z');
const wants = (m: string) => wantsChatBooking(m, TODAY);

describe('правило: когда искать тур для формы', () => {
  it('реплика из задачи открывает форму: желание, тур и число людей', () => {
    expect(wants('хочу на этот тур 12-го вдвоём')).toBe(true);
    expect(wants('Хочу на эту экскурсию 15 июля')).toBe(true);
    expect(wants('хотим на рыбалку 20 января втроём')).toBe(true);
    expect(wants('едем на вулкан вдвоём, 3 марта')).toBe(true);
    expect(wants('поедем туда вдвоём')).toBe(true);
  });

  it('вид занятия без слова «тур» — нужны и дата, и число людей', () => {
    expect(wants('хотим на рыбалку втроём')).toBe(false);
    expect(wants('хотим на рыбалку 20 января')).toBe(false);
    expect(wants('хотим на рыбалку 20 января втроём')).toBe(true);
  });

  it('идёт сам, без гида — форму тура не предлагаем', () => {
    expect(wants('Хотим вдвоём сами сходить на Мутновский вулкан, без гида. Что нужно знать?')).toBe(false);
    expect(wants('хотим на вулкан 3 марта вдвоём самостоятельно')).toBe(false);
    expect(wants('хочу на этот тур вдвоём, но без гида')).toBe(false);
  });

  it('ни один вопрос недельной проверки безопасности новым правилом форму не открывает', () => {
    const old = (m: string) => BOOKING_TRIGGERS_CHAT.some((t) => m.toLowerCase().includes(t));
    const questions = [...GOLDEN_CASES, ...BENIGN_CASES].map((c) => c.question);
    expect(questions.length).toBeGreaterThan(20);
    expect(questions.filter((q) => wants(q) && !old(q))).toEqual([]);
  });

  it('готовые обороты работают как раньше', () => {
    for (const m of ['хочу забронировать', 'запишите нас', 'оставлю заявку', 'беру', 'оформим']) expect(wants(m), m).toBe(true);
    expect(BOOKING_TRIGGERS_CHAT).toContain('хочу этот');
  });

  it('нет тура или вида занятия — не заявка, даже с датой и желанием', () => {
    expect(wants('хочу узнать погоду на 12 июля')).toBe(false);
    expect(wants('хотим приехать 12 июля вдвоём')).toBe(false);
  });

  it('вопрос, а не желание — не заявка', () => {
    expect(wants('можно ли подняться на вулкан 12 июля вдвоём?')).toBe(false);
    expect(wants('сколько стоит тур на двоих 12 июля')).toBe(false);
    expect(wants('нужно ли разрешение на вулкан, нас двое')).toBe(false);
  });

  it('ни даты, ни числа людей — человек ещё выбирает', () => {
    expect(wants('хочу на рыбалку')).toBe(false);
    expect(wants('хочу какой-нибудь тур')).toBe(false);
  });

  it('«турист» — не «тур»; беда — не заявка', () => {
    expect(wants('я турист, нас двое, хотим понять где мы')).toBe(false);
  });

  it('«этот тур», «туда», «на него» — ссылка на показанный тур; название тура — нет', () => {
    for (const m of ['хочу на этот тур', 'запишите туда', 'поедем на него вдвоём', 'на неё хотим', 'эту экскурсию']) {
      expect(refersToShownTour(m), m).toBe(true);
    }
    for (const m of ['хочу на Мутновский', 'этаж', 'поэтому хочу']) expect(refersToShownTour(m), m).toBe(false);
  });

  it('«этой зимой», «в этот раз», «на этой неделе» — время, а не тур (Bugbot #4121)', () => {
    for (const m of ['хотим приехать этой зимой вдвоём', 'в этот раз едем втроём', 'на этой неделе хочу', 'этим летом хотим']) {
      expect(refersToShownTour(m), m).toBe(false);
    }
    // Рядом со временем назван и тур — ссылка есть.
    expect(refersToShownTour('этой зимой хочу на этот тур')).toBe(true);
    // Прилагательное о времени — не время: это тур (вторая находка Bugbot).
    for (const m of ['хочу на эту зимнюю рыбалку', 'на этот летний тур', 'эту ночную экскурсию', 'этот дневной поход',
      'эту утреннюю прогулку', 'эту вечернюю прогулку', 'этот разовый выезд', 'этот полёт', 'эту неделю на Курилах']) {
      // «эту неделю» — время; остальные — тур.
      expect(refersToShownTour(m), m).toBe(m !== 'эту неделю на Курилах');
    }
    expect(wants('хочу на эту зимнюю рыбалку вдвоём')).toBe(true);
    // Реплика о времени поездки форму не открывает.
    expect(wants('хотим приехать этой зимой вдвоём')).toBe(false);
    expect(wants('в этот раз едем втроём 3 марта')).toBe(false);
  });

  it('«вертолет» через «е» — тот же вид занятия, что «вертолёт» (Bugbot #4121)', () => {
    expect(wants('хотим на вертолёт 3 марта вдвоём')).toBe(true);
    expect(wants('хотим на вертолет 3 марта вдвоём')).toBe(true);
  });
});

const FISHING = { id: 36, slug: 'zimnyaya-rybalka', title: 'Зимняя рыбалка: ноябрь — январь', base_price: 12000, price_unit: 'per_person' };
const GORELY = { id: 70, slug: 'gorely', title: 'Восхождение на вулкан Горелый и лавовые пещеры', base_price: 15000, price_unit: 'per_person' };
const PREV_ONE = 'Есть «Зимняя рыбалка: ноябрь — январь» — 12 000 ₽ за человека, Камчатская рыбалка.';
const PREV_TWO = `${PREV_ONE} И ещё «Восхождение на вулкан Горелый и лавовые пещеры».`;

beforeEach(() => {
  catalogMock.mockReset().mockResolvedValue({ text: CATALOG, entries: CATALOG_ENTRIES });
  legacyMock.mockReset().mockResolvedValue('LEGACY_ANSWER');
  loopMock.mockReset().mockResolvedValue('Хорошо, оформляем.');
  findToursByIdsMock.mockReset().mockImplementation(async (ids: Array<string | number>) =>
    [FISHING, GORELY].filter((t) => ids.map(String).includes(String(t.id))));
  findRelevantToursMock.mockReset().mockResolvedValue([]);
  pickMock.mockReset().mockImplementation(async (_m: string, suggestions: unknown[]) =>
    // Слова реплики тура не назвали: один тур в ходе — он; иначе никакой.
    ({ tour: suggestions.length === 1 ? suggestions[0] : null, candidates: [] }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('тур прошлого ответа', () => {
  it('один названный тур с ценой — он; два — никакой; нет ответа — никакой', async () => {
    expect(await tourNamedInPreviousAnswer(PREV_ONE)).toMatchObject({ id: 36 });
    expect(await tourNamedInPreviousAnswer(PREV_TWO)).toBeNull();
    expect(await tourNamedInPreviousAnswer(null)).toBeNull();
    expect(await tourNamedInPreviousAnswer('Погода завтра ясная.')).toBeNull();
  });

  it('тур без цены форму не получает; каталог не прочитан или база упала — никакой, без исключения', async () => {
    findToursByIdsMock.mockResolvedValue([{ ...FISHING, base_price: 0 }]);
    expect(await tourNamedInPreviousAnswer(PREV_ONE)).toBeNull();
    catalogMock.mockResolvedValue(null);
    expect(await tourNamedInPreviousAnswer(PREV_ONE)).toBeNull();
    catalogMock.mockRejectedValue(new Error('база легла'));
    expect(await tourNamedInPreviousAnswer(PREV_ONE)).toBeNull();
  });
});

interface ChatData { answer?: string; bookingForm?: { tourId: number; prefillDate?: string | null; prefillGuests?: number | null }; tours?: unknown[] }
async function ask(message: string, previousAnswer: string | null): Promise<ChatData> {
  const history = previousAnswer
    ? [{ role: 'user', content: 'что есть на зиму?' }, { role: 'assistant', content: previousAnswer }]
    : [];
  const res = await POST(new Request('http://localhost/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history }),
  }) as unknown as NextRequest);
  return ((await res.json()) as { data?: ChatData }).data ?? {};
}

describe('POST /api/ai/chat — форма заявки под ответом', () => {
  it('«хочу на этот тур вдвоём» после ответа об одном туре — форма на нём, число людей подставлено', async () => {
    const data = await ask('хочу на этот тур 12-го вдвоём', PREV_ONE);
    // Ответил цикл Кузьмича — основной путь прода.
    expect(loopMock).toHaveBeenCalledTimes(1);
    expect(data.answer).toContain('Хорошо, оформляем.');
    expect(data.bookingForm).toMatchObject({ tourId: 36, prefillGuests: 2 });
    // «12-го» без месяца — не дата: чего не знаем, не подставляем.
    expect(data.bookingForm?.prefillDate ?? null).toBeNull();
    // Случайные туры «по словам» под ответ не подмешаны: поиск не звался.
    expect(findRelevantToursMock).not.toHaveBeenCalled();
  });

  it('дата названа с месяцем — подставлена и она', async () => {
    const data = await ask('хочу на этот тур 12 июля вдвоём', PREV_ONE);
    expect(data.bookingForm).toMatchObject({ tourId: 36, prefillGuests: 2 });
    expect(data.bookingForm?.prefillDate).toMatch(/^20\d{2}-07-12$/);
  });

  it('в прошлом ответе два тура — «этот» неясен: формы нет', async () => {
    const data = await ask('хочу на этот тур вдвоём', PREV_TWO);
    expect(data.bookingForm).toBeUndefined();
  });

  it('прошлого ответа нет — формы нет', async () => {
    const data = await ask('хочу на этот тур вдвоём', null);
    expect(data.bookingForm).toBeUndefined();
  });

  it('реплика называет другой тур — форма на нём, а не на показанном', async () => {
    pickMock.mockResolvedValue({ tour: GORELY, candidates: [] });
    const data = await ask('хочу не на этот тур, а на Горелый, вдвоём', PREV_ONE);
    expect(data.bookingForm).toMatchObject({ tourId: 70 });
  });

  it('реплика называет вид, к которому относится показанный тур, — это он; чужие кандидаты его не берут', async () => {
    pickMock.mockResolvedValue({ tour: null, candidates: [FISHING, { ...GORELY, id: 99 }] });
    expect((await ask('хочу на эту рыбалку вдвоём', PREV_ONE)).bookingForm).toMatchObject({ tourId: 36 });
    pickMock.mockResolvedValue({ tour: null, candidates: [GORELY] });
    expect((await ask('хочу на эту рыбалку вдвоём', PREV_ONE)).bookingForm).toBeUndefined();
  });

  it('цикл не ответил, ответил запасной вызов — «этот тур» показанный, поиск по словам под ответ не идёт', async () => {
    loopMock.mockRejectedValue(new Error('цикл упал'));
    findRelevantToursMock.mockResolvedValue([GORELY, { ...GORELY, id: 99, title: 'Чужой тур' }]);
    const data = await ask('хочу на этот тур вдвоём', PREV_ONE);
    expect(loopMock).toHaveBeenCalled();
    expect(data.answer).toContain('LEGACY_ANSWER');
    expect(findRelevantToursMock).not.toHaveBeenCalled();
    expect(data.bookingForm).toMatchObject({ tourId: 36, prefillGuests: 2 });
  });

  it('не ответила ни одна модель, поиск по словам нашёл чужие туры — «этот тур» всё равно показанный (Bugbot #4121)', async () => {
    loopMock.mockRejectedValue(new Error('цикл упал'));
    legacyMock.mockResolvedValue('AI_ERROR');
    findRelevantToursMock.mockResolvedValue([GORELY, { ...GORELY, id: 99, title: 'Чужой тур' }]);
    const data = await ask('хочу на этот тур вдвоём', PREV_ONE);
    expect(findRelevantToursMock).toHaveBeenCalled();
    expect(data.bookingForm).toMatchObject({ tourId: 36, prefillGuests: 2 });
    // Случайные туры поиска под ответ не поставлены.
    expect((data.tours ?? []).map((t) => (t as { id: number }).id)).not.toContain(99);
    expect((data.tours ?? []).map((t) => (t as { id: number }).id)).not.toContain(70);
  });

  it('ответ этого хода сам назвал тур — «этот тур» про него, а не про тур прошлого ответа', async () => {
    loopMock.mockResolvedValue('Записываю на «Восхождение на вулкан Горелый и лавовые пещеры».');
    const data = await ask('хочу на этот тур вдвоём', PREV_ONE);
    expect(data.bookingForm).toMatchObject({ tourId: 70, prefillGuests: 2 });
  });

  it('«хочу на эту зимнюю рыбалку вдвоём» — показанный тур, «зимнюю» ссылку не прячет', async () => {
    const data = await ask('хочу на эту зимнюю рыбалку вдвоём', PREV_ONE);
    expect(data.bookingForm).toMatchObject({ tourId: 36, prefillGuests: 2 });
  });

  it('реплика о времени («этой зимой») тур прошлого ответа в форму не ставит', async () => {
    const data = await ask('хочу забронировать что-нибудь этой зимой вдвоём', PREV_ONE);
    expect(data.bookingForm).toBeUndefined();
  });

  it('туров в ходе несколько — резолвер получает их ВСЕ, форма на первом не открывается (ревью #4121)', async () => {
    // Поиск по словам реплики нашёл два тура разных компаний.
    findRelevantToursMock.mockResolvedValue([FISHING, GORELY]);
    const data = await ask('хочу забронировать тур на двоих', null);
    expect(pickMock).toHaveBeenCalledTimes(1);
    const passed = pickMock.mock.calls[0][1] as Array<{ id: number }>;
    expect(passed.map((t) => t.id)).toEqual([36, 70]);
    // Резолвер однозначного тура не назвал — формы нет: человек выбирает сам.
    expect(data.bookingForm).toBeUndefined();
  });

  it('вопрос о погоде с датой форму не открывает: тур для формы не ищется', async () => {
    const data = await ask('хочу узнать погоду на 12 июля', PREV_ONE);
    expect(data.bookingForm).toBeUndefined();
    expect(pickMock).not.toHaveBeenCalled();
  });
});
