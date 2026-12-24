/**
 * Вошедший турист в веб-чате идёт тем же путём, что аноним и
 * /api/ai/chat-stream (аудит планировщика 07.11, K5).
 *
 * До этого «хочу тур …» у вошедшего уходил мимо витрины агенту брони с
 * инструментами. Агент ходил прямо в OpenRouter, а с прода это гео-блок:
 * турист секунды ждал отказа, и отвечал всё равно цикл Кузьмича. Ответь
 * агент — это был бы план без занятости и дат и без сверки цен, а в
 * chat-stream такой ветки не было вовсе: два входа вели себя по-разному.
 *
 * Проверяется вызовом POST роута: витрина спрашивается одинаково, агента
 * брони нет, сверка цен действует и для вошедшего. Зашитого id модели в
 * роуте и в раннере нет — это запрет, его держит регулярка по исходнику.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import type { NextRequest } from 'next/server';

vi.mock('@/lib/errors/sanitize', () => ({ safeMsg: (e: unknown) => String(e) }));
vi.mock('@/lib/database', () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } }));
vi.mock('@/lib/rate-limit', () => ({
  createRateLimiter: () => ({ check: () => true }),
  getClientIp: () => '10.0.0.1',
}));
const single = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/providers', () => ({ callAIWithModelDirect: (...a: unknown[]) => single(...a), callVision: vi.fn() }));
vi.mock('@/lib/ai/agent-models', () => ({ getModelForAgent: () => 'test-model' }));
const user = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/jwt', () => ({ getUserFromRequest: (...a: unknown[]) => user(...a) }));
vi.mock('@/lib/ai/interest-extractor', () => ({ extractAndEncryptInterests: () => null }));
vi.mock('@/lib/agents/platform-agent', () => ({ PlatformAgent: { dispatch: vi.fn() } }));
vi.mock('@/lib/ai/user-memory', () => ({
  loadUserMemory: vi.fn().mockResolvedValue(null),
  upsertUserMemory: vi.fn(),
  extractMemoryFromMessage: () => ({}),
  buildMemoryContext: () => '',
  buildAgentInsightsForTourist: vi.fn().mockResolvedValue(''),
  loadTripHistory: vi.fn().mockResolvedValue([]),
  synthesizeUserNotes: vi.fn(),
  addViewedTour: vi.fn(),
}));
const { relevant, byIds, catalog } = vi.hoisted(() => ({ relevant: vi.fn(), byIds: vi.fn(), catalog: vi.fn() }));
vi.mock('@/lib/ai/booking-intent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/booking-intent')>()),
  detectTourIntent: () => ({ detected: true, activityType: 'volcano', rawWords: ['тур'] }),
  findRelevantTours: (...a: unknown[]) => relevant(...a),
  findToursByIds: (...a: unknown[]) => byIds(...a),
}));
vi.mock('@/lib/kuzmich/engagement', () => ({ recordEngagementSignal: vi.fn() }));
vi.mock('@/lib/ai/rag-context', () => ({
  buildRAGContext: vi.fn().mockResolvedValue(''),
  buildGeoContext: vi.fn().mockResolvedValue(''),
}));
vi.mock('@/lib/ai/tourist-demand-aggregator', () => ({ recordTouristDemand: vi.fn() }));
const sdk = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/sdk/sdk-runner', () => ({ runSDKAgent: (...a: unknown[]) => sdk(...a) }));
vi.mock('@/lib/agents/sdk/operator-tools', () => ({ getOperatorTools: vi.fn() }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
const loop = vi.hoisted(() => vi.fn());
vi.mock('@/lib/kuzmich/core', async () => ({
  // Сборка данных хода — заглушкой: настоящую держит kuzmich-same-facts-all-surfaces.
  ...(await import('../helpers/kuzmich-turn-stub')).kuzmichTurnStub('KUZMICH_PERSONA', [{ id: 'p1', name: 'Верхне-Паратунские источники', url: 'https://vedarai.ru/places/verhne-paratunskie' }]),
  aiChatAgentLoop: (...a: unknown[]) => loop(...a),
  loadTourCatalogEntries: (...a: unknown[]) => catalog(...a),
  KUZMICH_SYSTEM: 'KUZMICH_PERSONA',
  isAIErrorResponse: (t: string) => t.startsWith('Извините, сервис временно недоступен'),
}));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: vi.fn().mockResolvedValue(undefined),
}));
const commercial = vi.hoisted(() => vi.fn());
vi.mock('@/lib/kuzmich/commercial-turn', () => ({
  resolveCommercialTurn: (...a: unknown[]) => commercial(...a),
}));

import { POST } from '@/app/api/ai/chat/route';

const ASK = 'Хочу тур на вулкан 15 июля';

async function ask(message: string): Promise<string> {
  const res = await POST(new Request('http://localhost/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  }) as unknown as NextRequest);
  expect(res.status).toBe(200);
  const json = await res.json() as { data: { answer: string } };
  return json.data.answer;
}

beforeEach(() => {
  vi.clearAllMocks();
  user.mockResolvedValue(null);
  commercial.mockResolvedValue(null);
  single.mockResolvedValue('ОДИНОЧНЫЙ ОТВЕТ');
  relevant.mockResolvedValue([]);
  byIds.mockResolvedValue([]);
  catalog.mockResolvedValue(null);
  loop.mockImplementation(async (
    _text: string, _sys: string, _hist: unknown[], _extra: unknown[],
    runs: Array<{ name: string; producedData: boolean; output?: string }>,
  ) => {
    runs.push({ name: 'get_tours', producedData: true, output: 'Вулкан Горелый — 12 000 ₽ за человека' });
    return 'Есть «Вулкан Горелый» — 12 000 ₽ за человека.';
  });
});

describe('витрина — одна для анонима и вошедшего', () => {
  it('«хочу тур …» у вошедшего спрашивает витрину так же, как у анонима, и её ответ уходит человеку', async () => {
    commercial.mockResolvedValue({ visible: 'ВИТРИНА: туры на вулкан', tours: [] });

    expect(await ask(ASK)).toContain('ВИТРИНА: туры на вулкан');
    user.mockResolvedValue({ userId: 'u-1', role: 'tourist' });
    expect(await ask(ASK)).toContain('ВИТРИНА: туры на вулкан');

    expect(commercial).toHaveBeenCalledTimes(2);
    expect(commercial.mock.calls[0]![0]).toBe(ASK);
    expect(commercial.mock.calls[1]![0]).toBe(ASK);
    expect(commercial.mock.calls[1]![1]).toMatchObject({ surface: 'web' });
    expect(sdk).not.toHaveBeenCalled();
    expect(loop).not.toHaveBeenCalled();
  });
});

describe('вошедший турист — цикл Кузьмича и сверка цен', () => {
  beforeEach(() => { user.mockResolvedValue({ userId: 'u-1', role: 'tourist' }); });

  it('витрина молчит — отвечает цикл, агента брони нет', async () => {
    const answer = await ask(ASK);
    expect(sdk).not.toHaveBeenCalled();
    expect(loop).toHaveBeenCalledTimes(1);
    expect(answer).toContain('12 000 ₽');
  });

  it('цена, которой нет в данных хода, вырезается и у вошедшего', async () => {
    loop.mockImplementation(async (
      _text: string, _sys: string, _hist: unknown[], _extra: unknown[],
      runs: Array<{ name: string; producedData: boolean; output?: string }>,
    ) => {
      runs.push({ name: 'get_tours', producedData: true, output: 'Вулкан Горелый — 12 000 ₽ за человека' });
      return 'Есть «Вулкан Горелый» — 12 000 ₽ за человека.\nА «Мутновский» — 9 500 ₽.';
    });
    const answer = await ask(ASK);
    expect(answer).toContain('12 000 ₽');
    expect(answer).not.toContain('9 500');
  });
});

describe('запрет: зашитого id модели нет', () => {
  it('ни в роуте веб-чата, ни в раннере агента; инструменты туриста роут не подключает', () => {
    const route = readFileSync('app/api/ai/chat/route.ts', 'utf8');
    const runner = readFileSync('lib/agents/sdk/sdk-runner.ts', 'utf8');
    const MODEL_ID = /['"`](openai|anthropic|google|deepseek|meta-llama|mistralai|qwen|x-ai)\/[\w.-]+['"`]/;
    expect(route).not.toMatch(MODEL_ID);
    expect(runner).not.toMatch(MODEL_ID);
    expect(route).not.toMatch(/agents\/sdk\/tourist-tools/);
  });
});

describe('поток шагов (#3412, п. 4)', () => {
  it('Accept: text/event-stream — шаги цикла словами по мере работы, итог тем же JSON; текста модели в шагах нет', async () => {
    user.mockResolvedValue({ userId: 'u-1', role: 'tourist' });
    loop.mockImplementation(async (
      _text: string, _sys: string, _hist: unknown[], _extra: unknown[],
      runs: Array<{ name: string; producedData: boolean; output?: string }>,
    ) => {
      runs.push({ name: 'get_guardian_context', producedData: true, output: 'Горелый: ЗЕЛЁНЫЙ' });
      runs.push({ name: 'get_weather', producedData: true, output: 'ветер 5 м/с' });
      runs.push({ name: 'get_weather', producedData: true, output: 'ветер 6 м/с' });
      return 'На Горелом ветер 5 м/с.';
    });
    const { readChatAnswer } = await import('@/lib/kuzmich/turn-steps');
    const res = await POST(new Request('http://localhost/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ message: 'Какая погода на Горелом?' }),
    }) as unknown as NextRequest);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const raw = await res.clone().text();
    const steps: string[] = [];
    const out = await readChatAnswer(res, (s) => steps.push(s));
    expect(steps).toEqual(['Проверяю обстановку и безопасность места', 'Смотрю погоду']);
    expect(out.status).toBe(200);
    expect((out.body as { data: { answer: string } }).data.answer).toContain('ветер 5 м/с');
    // Шаги — только слова о действии: ни вывода инструментов, ни текста модели.
    const stepEvents = raw.split('\n\n').filter((e) => e.includes('"type":"step"')).join('\n');
    expect(stepEvents).not.toMatch(/ветер|ЗЕЛЁНЫЙ|Горел/);
  });
});

describe('источники под ответом (#3412, п. 1)', () => {
  it('ответ цикла несёт источники принёсших данные инструментов; пустой вызов — не источник', async () => {
    user.mockResolvedValue({ userId: 'u-1', role: 'tourist' });
    loop.mockImplementation(async (
      _text: string, _sys: string, _hist: unknown[], _extra: unknown[],
      runs: Array<{ name: string; producedData: boolean; output?: string; source?: unknown }>,
    ) => {
      runs.push({ name: 'get_place_info', producedData: true, output: '…', source: { title: 'Карточка места: Вулкан Горелый', href: '/places/gorely' } });
      runs.push({ name: 'get_tours', producedData: false, output: 'Туров не найдено.', source: null });
      runs.push({ name: 'get_weather', producedData: true, output: 'ветер 5 м/с', source: { title: 'Погода', href: null } });
      return 'На Горелом ветер 5 м/с.';
    });
    const res = await POST(new Request('http://localhost/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Погода на Горелом?' }),
    }) as unknown as NextRequest);
    const json = await res.json() as { data: { sources?: unknown } };
    expect(json.data.sources).toEqual([
      { title: 'Карточка места: Вулкан Горелый', href: '/places/gorely' },
      { title: 'Погода', href: null },
    ]);
  });

  it('ответ не из цикла (витрина) — без источников', async () => {
    commercial.mockResolvedValue({ visible: 'ВИТРИНА: туры на вулкан', tours: [] });
    const res = await POST(new Request('http://localhost/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: ASK }),
    }) as unknown as NextRequest);
    const json = await res.json() as { data: { sources?: unknown } };
    expect(json.data.sources).toBeUndefined();
  });
});

/**
 * Ответ гостю 22.12 («Горячие источники на выходные»): цикл не ответил, и на
 * сайте отвечал запасной вызов со своей старой инструкцией — без каталога, цен
 * и ссылок, со звёздочками разметки, а под ответом стояли туры другого
 * поиска. Слово владельца 23.12: «исправь ответы Кузьмича целиком».
 */
describe('цикл не ответил — запасной вызов отвечает как Кузьмич', () => {
  const line = (id: number, title: string, price: string) =>
    `ID${id}: "${title}" — Место тип:thermal 4 ч ${price} за человека | Оп: Лагуна Экспедиция | Мест: 3`;
  const LINES = new Map([
    ['51', { line: line(51, 'Дикие термальные источники на вездеходе Sever Truck', '12 000 ₽'), price: { amount: 12000, unit: 'per_person', each: null } }],
    ['45', { line: line(45, 'Малкинские дикие горячие источники', '9 000 ₽'), price: { amount: 9000, unit: 'per_person', each: null } }],
  ]);
  const card = (id: number, title: string, price: string) => ({
    id, slug: `tour-${id}`, title, description: null, base_price: price, price_unit: 'per_person', multi_day_count: null,
    duration_hours: 4, activity_type: 'thermal', location_type: null, location: null, tour_image: null,
    operator_name: 'Лагуна Экспедиция', operator_slug: 'laguna-expedition', operator_public: true,
  });
  interface Data { answer: string; tours?: Array<{ id: number }>; sources?: unknown[] }
  async function data(message: string): Promise<Data> {
    const res = await POST(new Request('http://localhost/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }),
    }) as unknown as NextRequest);
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: Data }).data;
  }

  beforeEach(() => {
    loop.mockResolvedValue(null);
    catalog.mockResolvedValue({ text: [...LINES.values()].map((l) => l.line).join('\n'), entries: LINES });
    byIds.mockImplementation(async (ids: string[]) => [card(51, 'Дикие термальные источники на вездеходе Sever Truck', '12000.00'),
      card(45, 'Малкинские дикие горячие источники', '9000.00')].filter((t) => ids.includes(String(t.id))));
  });

  it('промпт — тот же, что у цикла, а не старая инструкция', async () => {
    await data('Горячие источники на выходные');
    const sent = single.mock.calls[0]![0] as Array<{ role: string; content: string }>;
    expect(sent[0]).toMatchObject({ role: 'system' });
    expect(sent[0]!.content).toMatch(/^KUZMICH_PERSONA/);
    expect(sent[0]!.content).not.toMatch(/цена примерная|SkillOpt/);
  });

  it('названные туры — ссылками и карточками; чужих карточек поиска нет; звёздочек нет', async () => {
    relevant.mockResolvedValue([card(75, 'Камчатка: термальный маршрут', '85000.00')]);
    single.mockResolvedValue('Есть **два тура**: «Дикие термальные источники» и «Малкинские дикие горячие источники».');
    const d = await data('Горячие источники на выходные');
    expect(d.answer).toContain('«[Дикие термальные источники](/catalog/tours/tour-51)»');
    expect(d.answer).toContain('«[Малкинские дикие горячие источники](/catalog/tours/tour-45)»');
    expect(d.answer).not.toContain('**');
    expect(d.tours?.map((t) => t.id)).toEqual([51, 45]);
    // Инструментов у запасного вызова нет — «проверено» под ответом не стоит.
    expect(d.sources).toBeUndefined();
  });

  it('цена названного тура из каталога остаётся, чужая и выдуманная — нет', async () => {
    single.mockResolvedValue('«Малкинские дикие горячие источники» — 9 000 ₽ за человека.');
    expect((await data('Горячие источники на выходные')).answer).toContain('9 000 ₽');
    single.mockResolvedValue('«Малкинские дикие горячие источники» — 12 000 ₽ за человека.');
    const wrong = (await data('Горячие источники на выходные')).answer;
    // 12 000 ₽ в каталоге есть, но у другого тура: названному она не подходит.
    expect(wrong).toMatch(/цена тура: 9\s000 ₽ за человека/);
    expect(wrong).toContain('Малкинские дикие горячие источники');
    expect(wrong).not.toContain('12 000 ₽');
  });

  it('ответ цикла без вызова инструмента: цена названного тура остаётся, чужая — нет', async () => {
    loop.mockResolvedValue('«Малкинские дикие горячие источники» — 9 000 ₽ за человека.');
    expect((await data('Горячие источники на выходные')).answer).toContain('9 000 ₽');
    loop.mockResolvedValue('«Малкинские дикие горячие источники» — 12 000 ₽ за человека.');
    expect((await data('Горячие источники на выходные')).answer).not.toContain('12 000 ₽');
  });

  it('место из данных хода — ссылкой на свою страницу; в беде ссылок нет', async () => {
    single.mockResolvedValue('Ближе всего Верхне-Паратунские источники и «Малкинские дикие горячие источники».');
    const d = await data('Горячие источники на выходные');
    expect(d.answer).toContain('Ближе всего [Верхне-Паратунские источники](/places/verhne-paratunskie)');
    expect(d.answer).toContain('](/catalog/tours/tour-45)');
    single.mockResolvedValue('Оставайтесь у Верхне-Паратунских источников.');
    expect((await data('Помогите, мы заблудились, друг сломал ногу')).answer).not.toContain('](/places/');
  });

  it('цены двух названных туров перепутаны — у каждого своя цена, ссылки и карточки на месте (ревью #4531)', async () => {
    single.mockResolvedValue('- «Дикие термальные источники» — 9 000 ₽ за человека\n- «Малкинские дикие горячие источники» — 9 000 ₽ за человека');
    const d = await data('Горячие источники на выходные');
    expect(d.answer.match(/9 000 ₽/g)).toHaveLength(1);
    const [first, second] = d.answer.split('\n');
    expect(first).toMatch(/Дикие термальные.*цена тура: 12\s000 ₽ за человека/);
    expect(second).toMatch(/Малкинские.*9 000 ₽ за человека/);
    expect(d.tours?.map((t) => t.id).sort()).toEqual([45, 51]);
  });

  it('каталог не прочитан — ответ уходит без ссылок и карточек, а не ошибкой', async () => {
    catalog.mockRejectedValue(new Error('база не ответила'));
    single.mockResolvedValue('Расскажу про «Малкинские дикие горячие источники».');
    const d = await data('Горячие источники на выходные');
    expect(d.answer).toContain('Малкинские дикие горячие источники');
    expect(d.tours).toBeUndefined();
  });
});
