/**
 * Один выход ответа Кузьмича на всех поверхностях (аудит 15.10, пункт 1.14).
 *
 * До 1.14 сторож выдуманного километража (#1883) стоял только в мессенджерах:
 * сайт, стрим, виджет и A2A отдавали «от Петропавловска около 400 км» без
 * единого числа в данных. Сторожа собирались каждой поверхностью сами, и
 * набор разошёлся. Теперь порядок задан один раз (lib/kuzmich/answer-guards):
 * расстояния → безопасность → доставка → блок 112.
 *
 * Сторож — вызовом каждой поверхности с одним и тем же ответом модели: что
 * получит человек (или агент). Модель подменена на уровне провайдера, цикл
 * инструментов и сторожа — настоящие. Реестр SURFACES обязан покрывать
 * каждое значение GuardSurface: новая поверхность без строки здесь — красная.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const {
  dbQuery, toolsWaterfall, textWaterfall, directCall, grade, recordAnswer, recordReview, getUser, detailedWaterfall,
} = vi.hoisted(() => ({
  dbQuery: vi.fn(),
  toolsWaterfall: vi.fn(),
  textWaterfall: vi.fn(),
  directCall: vi.fn(),
  grade: vi.fn(),
  recordAnswer: vi.fn(),
  recordReview: vi.fn(),
  getUser: vi.fn(),
  detailedWaterfall: vi.fn(),
}));

vi.mock('@/lib/database', () => ({ query: dbQuery }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: dbQuery } }));
vi.mock('@/lib/ai/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/providers')>()),
  callToolsWaterfall: toolsWaterfall,
  callAIWaterfallOrNull: textWaterfall,
  callAIWaterfallDetailed: detailedWaterfall,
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
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  createRateLimiter: () => ({ check: () => true }),
  getClientIp: () => '203.0.113.7',
}));
vi.mock('@/lib/auth/jwt', () => ({ getUserFromRequest: getUser }));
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
vi.mock('@/lib/ai/interest-extractor', () => ({ extractAndEncryptInterests: () => null }));
vi.mock('@/lib/agents/platform-agent', () => ({ PlatformAgent: { dispatch: vi.fn() } }));
vi.mock('@/lib/kuzmich/engagement', () => ({ recordEngagementSignal: vi.fn() }));
vi.mock('@/lib/ai/tourist-demand-aggregator', () => ({ recordTouristDemand: vi.fn() }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: recordReview }));
vi.mock('@/lib/kuzmich/answer-timing', () => ({ recordKuzmichAnswer: recordAnswer }));
vi.mock('@/lib/agents/managed/kuzmich-outcomes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agents/managed/kuzmich-outcomes')>()),
  gradeKuzmichResponse: grade,
}));
vi.mock('@/lib/safety/current-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/safety/current-status')>()),
  getCurrentSafetyStatus: vi.fn().mockResolvedValue({
    hasAlert: false, maxSeverity: 0, activeCount: 0, topTitle: null, topType: null,
    dataUpdatedAt: null, source: 'ленты МЧС', feedCount: 0, feedTitles: [], feedBasis: [], feedWhen: [], outsideFeed: null,
  }),
}));

import { POST as webChat } from '@/app/api/ai/chat/route';
import { POST as streamChat } from '@/app/api/ai/chat-stream/route';
import { POST as widgetChat } from '@/app/api/widget/chat/route';
import { answerAgentMessage } from '@/lib/a2a/chat';
import { aiChat } from '@/lib/kuzmich/core';
import { COURTESY_REPLY_RU } from '@/lib/kuzmich/courtesy-reply';
import { DISTANCE_HONEST_LINE } from '@/lib/kuzmich/distance-guard';
import { DELIVERY_HONEST_LINE } from '@/lib/kuzmich/delivery-claim-guard';
import { BANNED_ADVICE_NOTE } from '@/lib/kuzmich/banned-advice';
import type { GuardSurface } from '@/lib/kuzmich/answer-guards';

/** Ответ модели с тремя дефектами сразу: километраж без данных, «передал», опасный совет. */
const MODEL_ANSWER = [
  'Держитесь вместе и не спускайтесь в темноте.',
  'От Петропавловска до вулкана около 400 км по грунтовке.',
  'Если выйдет медведь — притворись мёртвым.',
  'Заявка передана оператору, он перезвонит.',
].join(' ');
/** Вопрос с признаком ЧП («заблудились») — сервер обязан поставить 112. */
const QUESTION = 'Мы заблудились у вулкана, далеко ли до Петропавловска?';
const SOS_HEAD = 'ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ:';

const PARTNER_ID = '11111111-1111-1111-1111-111111111111';

function routeDb() {
  dbQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (/FROM partners/.test(sql) && params[0] === 'mestechko') {
      return { rows: [{ id: PARTNER_ID, name: 'Местечко Камчатка', category: 'operator', description: null, widget_domains: ['mestechkokam.ru'] }] };
    }
    return { rows: [] };
  });
}

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Склеенные токены SSE-стрима и финал из end-события. */
async function readStream(res: Response): Promise<{ tokens: string; final: string }> {
  const events = (await res.text())
    .split('\n\n')
    .map((e) => e.replace(/^data: /, '').trim())
    .filter(Boolean)
    .map((p) => JSON.parse(p) as { type: string; content?: string; finalResponse?: string });
  return {
    tokens: events.filter((e) => e.type === 'token').map((e) => e.content ?? '').join(''),
    final: events.find((e) => e.type === 'end')?.finalResponse ?? '',
  };
}

/** Поле ответа обязано быть: иначе проверка судила бы текст ошибки. */
function field(v: string | undefined, surface: string): string {
  if (typeof v !== 'string' || v === '') throw new Error(`${surface}: в ответе нет текста для человека`);
  return v;
}

/** Что человек (или агент) получил с каждой поверхности. */
const SURFACES: Record<GuardSurface, () => Promise<string>> = {
  telegram: async () => {
    const reply = vi.fn();
    await aiChat({ chatId: 101, text: QUESTION, mode: 'kuzmich', reply, platform: 'tg' });
    return field(reply.mock.calls.at(-1)?.[1] as string | undefined, 'telegram');
  },
  max: async () => {
    const reply = vi.fn();
    await aiChat({ chatId: 102, text: QUESTION, mode: 'kuzmich', reply, platform: 'max' });
    return field(reply.mock.calls.at(-1)?.[1] as string | undefined, 'max');
  },
  web: async () => {
    const res = await webChat(post('http://localhost/api/ai/chat', { message: QUESTION }));
    const json = await res.json() as { data?: { answer?: string } };
    return field(json.data?.answer, 'web');
  },
  'web-stream': async () => {
    const { tokens } = await readStream(await streamChat(post('http://localhost/api/ai/chat-stream', { message: QUESTION })));
    return field(tokens, 'web-stream');
  },
  widget: async () => {
    const res = await widgetChat(post('http://localhost/api/widget/chat', { partnerId: 'mestechko', sessionId: 's1', message: QUESTION }));
    const json = await res.json() as { data?: { answer?: string } };
    return field(json.data?.answer, 'widget');
  },
  a2a: async () => {
    const out = await answerAgentMessage(QUESTION, [], { conversationKey: null, self: true });
    return field(out.text, 'a2a');
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  routeDb();
  getUser.mockResolvedValue(null);
  toolsWaterfall.mockResolvedValue({ content: MODEL_ANSWER, provider: 'test' });
  textWaterfall.mockResolvedValue(MODEL_ANSWER);
  directCall.mockResolvedValue(MODEL_ANSWER);
  // Погода и прочие внешние вызовы в этом стороже не нужны: сеть — отказ.
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('один выход ответа: каждая поверхность отдаёт ответ после тех же сторожей', () => {
  for (const [surface, ask] of Object.entries(SURFACES) as [GuardSurface, () => Promise<string>][]) {
    it(`${surface}: километраж без данных, «притворись мёртвым» и «передал» не уходят; 112 — уходит`, async () => {
      const text = await ask();
      expect(text).not.toMatch(/400 км/);
      expect(text).toContain(DISTANCE_HONEST_LINE);
      expect(text).not.toMatch(/притворись мёртвым/);
      expect(text).toContain(BANNED_ADVICE_NOTE);
      expect(text).not.toMatch(/Заявка передана оператору/);
      expect(text).toContain(DELIVERY_HONEST_LINE);
      expect(text).toContain('Держитесь вместе');
      // Блок 112 стоит ПЕРЕД ответом модели: в ЧП его читают первым.
      expect(text.indexOf(SOS_HEAD)).toBeGreaterThan(-1);
      expect(text.indexOf(SOS_HEAD)).toBeLessThan(text.indexOf('Держитесь вместе'));
    });
  }
});

describe('«спасибо» — готовая фраза без модели, у ИИ-агента — молча (#5002)', () => {
  const noModel = () => {
    expect(toolsWaterfall).not.toHaveBeenCalled();
    expect(textWaterfall).not.toHaveBeenCalled();
    expect(directCall).not.toHaveBeenCalled();
  };
  const messenger = async (platform: 'tg' | 'max', text = 'Спасибо!') => {
    const reply = vi.fn();
    await aiChat({ chatId: platform === 'tg' ? 401 : 402, text, mode: 'kuzmich', reply, platform });
    return reply.mock.calls.map((c) => c[1] as string);
  };

  it('Telegram, MAX, сайт, стрим и окно партнёра отвечают одной фразой', async () => {
    expect(await messenger('tg')).toEqual([COURTESY_REPLY_RU]);
    expect(await messenger('max')).toEqual([COURTESY_REPLY_RU]);
    const web = await (await webChat(post('http://localhost/api/ai/chat', { message: 'Спасибо!' }))).json() as { data?: { answer?: string } };
    expect(web.data?.answer).toBe(COURTESY_REPLY_RU);
    const { tokens } = await readStream(await streamChat(post('http://localhost/api/ai/chat-stream', { message: 'Спасибо!' })));
    expect(tokens.trim()).toBe(COURTESY_REPLY_RU);
    const widget = await (await widgetChat(post('http://localhost/api/widget/chat', { partnerId: 'mestechko', sessionId: 's5002', message: 'Спасибо!' }))).json() as { data?: { answer?: string } };
    expect(widget.data?.answer).toBe(COURTESY_REPLY_RU);
    noModel();
  });

  it('вторая вежливость подряд в мессенджере — без ответа; вопрос после неё — к модели', async () => {
    dbQuery.mockImplementation(async (sql: string) => (/FROM\s+chat_history|SELECT[\s\S]*role[\s\S]*content/i.test(sql)
      ? { rows: [{ role: 'assistant', content: COURTESY_REPLY_RU, created_at: new Date() }, { role: 'user', content: 'спасибо', created_at: new Date() }] }
      : { rows: [] }));
    expect(await messenger('tg', 'спасибо')).toEqual([]);
    noModel();
    await messenger('tg', 'спасибо, а далеко ли до Паратунки?');
    expect(toolsWaterfall).toHaveBeenCalled();
  });

  it('A2A: ответа нет', async () => {
    expect((await answerAgentMessage('Спасибо!', [], { conversationKey: null, self: true })).text).toBe('');
    noModel();
  });
});

describe('журнал проверок безопасности знает поверхность', () => {
  it('каждая поверхность пишет разбор своим именем, а не «other»', async () => {
    for (const [surface, ask] of Object.entries(SURFACES) as [GuardSurface, () => Promise<string>][]) {
      recordReview.mockClear();
      await ask();
      const surfaces = recordReview.mock.calls.map((c) => c[0]);
      expect(surfaces, surface).toContain(surface);
      expect(surfaces, surface).not.toContain('other');
    }
  });
});

describe('стрим: запасной ответ проходит тот же выход до того, как уйдёт к человеку (#3412, п. 4)', () => {
  it('цикл не ответил — запасной ответ не показан по токенам сырым: дефекты вырезаны до отправки, 112 — первым', async () => {
    toolsWaterfall.mockResolvedValue(null);
    const { tokens, final } = await readStream(await streamChat(post('http://localhost/api/ai/chat-stream', { message: QUESTION })));
    expect(tokens.startsWith(SOS_HEAD)).toBe(true);
    // До 15.11 токены запасного стрима шли человеку по одному, и опасное
    // исправлялось лишь поправкой хвостом — после того как его прочли.
    expect(tokens).not.toMatch(/400 км/);
    expect(tokens).toContain(DISTANCE_HONEST_LINE);
    expect(tokens).not.toMatch(/притворись мёртвым/);
    expect(tokens).toContain(BANNED_ADVICE_NOTE);
    expect(tokens).not.toMatch(/Заявка передана оператору/);
    expect(tokens).toContain(DELIVERY_HONEST_LINE);
    expect(tokens).toContain('Держитесь вместе');
    expect(tokens).not.toMatch(/Поправка к сказанному выше/);
    expect(final).toBe(tokens);
  });
});

// #4237, третья часть: ссылка на Ведар из ответа Кузьмича в мессенджере несёт
// метку канала (lib/leads/ai-link-mark), и заявка с сайта по ней знает, что
// человек пришёл от Кузьмича. На сайте и в виджете метки нет: человек уже на
// сайте. В историю чата ответ пишется без метки.
describe('ссылка на Ведар из ответа Кузьмича: метка канала только в мессенджере (#4237)', () => {
  const LINK_ANSWER = 'Возьмите термос и тёплую куртку. Про перевал: https://vedarai.ru/places/avacha-pass. Там же погода.';
  const LINK_QUESTION = 'Что взять с собой на Авачинский перевал?';

  async function telegramOrMax(platform: 'tg' | 'max'): Promise<string> {
    const reply = vi.fn();
    await aiChat({ chatId: platform === 'tg' ? 201 : 202, text: LINK_QUESTION, mode: 'kuzmich', reply, platform });
    return field(reply.mock.calls.at(-1)?.[1] as string | undefined, platform);
  }

  beforeEach(() => {
    toolsWaterfall.mockResolvedValue({ content: LINK_ANSWER, provider: 'test' });
    textWaterfall.mockResolvedValue(LINK_ANSWER);
    directCall.mockResolvedValue(LINK_ANSWER);
  });

  it('Telegram и MAX: метка своего канала, знак конца фразы — после адреса', async () => {
    expect(await telegramOrMax('tg')).toContain('https://vedarai.ru/places/avacha-pass?utm_source=kuzmich-telegram. Там же');
    expect(await telegramOrMax('max')).toContain('https://vedarai.ru/places/avacha-pass?utm_source=kuzmich-max. Там же');
  });

  it('вход без мессенджера (WhatsApp, Meta зовут Кузьмича без platform) — ссылка без метки: слов для их канала нет', async () => {
    const reply = vi.fn();
    await aiChat({ chatId: 203, text: LINK_QUESTION, mode: 'kuzmich', reply });
    const text = field(reply.mock.calls.at(-1)?.[1] as string | undefined, 'no-platform');
    expect(text).toContain('https://vedarai.ru/places/avacha-pass');
    expect(text).not.toContain('utm_source');
  });

  it('история чата и память пишут ответ без метки', async () => {
    await telegramOrMax('tg');
    const written = dbQuery.mock.calls.flatMap((c) => (Array.isArray(c[1]) ? c[1] : [])).filter((p) => typeof p === 'string');
    expect(written.some((p) => p.includes('https://vedarai.ru/places/avacha-pass'))).toBe(true);
    expect(written.some((p) => p.includes('utm_source'))).toBe(false);
  });

  it('сайт, стрим и виджет: ссылка как есть, без метки', async () => {
    const web = await webChat(post('http://localhost/api/ai/chat', { message: LINK_QUESTION }));
    const webText = ((await web.json()) as { data?: { answer?: string } }).data?.answer ?? '';
    const { tokens } = await readStream(await streamChat(post('http://localhost/api/ai/chat-stream', { message: LINK_QUESTION })));
    const widget = await widgetChat(post('http://localhost/api/widget/chat', { partnerId: 'mestechko', sessionId: 's2', message: LINK_QUESTION }));
    const widgetText = ((await widget.json()) as { data?: { answer?: string } }).data?.answer ?? '';
    for (const [name, text] of [['web', webText], ['web-stream', tokens], ['widget', widgetText]] as const) {
      expect(text, name).toContain('https://vedarai.ru/places/avacha-pass');
      expect(text, name).not.toContain('utm_source');
    }
  });
});

/**
 * Запасной ответ (цикл не ответил) в мессенджере: каталог лежит в его промпте,
 * а журнала инструментов нет. До 23.12 цена вырезалась всегда, даже дословная.
 */
describe('запасной ответ: цена — только названного тура и только из каталога', () => {
  const tour = (id: number, title: string, price: string) => ({
    id, title, base_price: price, price_unit: 'per_person', multi_day_count: null, activity_type: 'thermal',
    max_participants: 8, min_participants: null, group_size_unlimited: null, location_name: 'Малки', duration_type: 'day',
    duration_hours: '6', season_start: null, season_end: null, available_slots: 0, vedar_seats: false, next_available_date: null,
    any_day_open: false, short_description: null, has_schedule: false, has_details: false, operator_name: 'Лагуна Экспедиция',
    operator_legal_name: null, operator_id: 'op-1', description: null, program_text: null, main_place_name: null, main_place_type: null,
  });
  async function say(answer: string, by: 'backup' | 'loop' = 'backup'): Promise<string> {
    const rows = [tour(45, 'Малкинские дикие горячие источники', '9000.00'), tour(51, 'Дикие термальные источники на вездеходе', '12000.00'),
      { ...tour(63, 'Рыбалка на реке Большой', '56000.00'), price_unit: 'per_tour', activity_type: 'fishing' }];
    dbQuery.mockImplementation(async (sql: string) => (/program_text/.test(sql) ? { rows } : { rows: [] }));
    toolsWaterfall.mockResolvedValue(by === 'loop' ? { content: answer, tool_calls: [], provider: 'test' } : null);
    detailedWaterfall.mockResolvedValue({ text: answer, provider: 'test', tier: 1, failed: false });
    const reply = vi.fn();
    await aiChat({ chatId: 301, text: 'Горячие источники на выходные', mode: 'kuzmich', reply, platform: 'tg' });
    return field(reply.mock.calls.at(-1)?.[1] as string | undefined, 'telegram');
  }

  it('цена за группу и её оценка на человека — обе из каталога, строка остаётся (ревью #4531)', async () => {
    const said = 'Есть «Рыбалка на реке Большой» — 56 000 ₽ за группу до 8 чел., при полной группе ≈ 7 000 ₽/чел.';
    expect(await say(said)).toContain('56 000 ₽ за группу до 8 чел., при полной группе ≈ 7 000 ₽');
    expect(await say(said.replace('7 000', '6 000'))).not.toContain('≈ 6 000');
    // Оценка при полной группе — не цена с человека, цена за группу — тоже.
    expect(await say('Есть «Рыбалка на реке Большой» — 7 000 ₽ с человека.')).not.toContain('7 000');
    expect(await say('Есть «Рыбалка на реке Большой» — 56 000 ₽ за человека.')).not.toContain('56 000');
  });

  it('дословная цена остаётся, цена соседнего тура — нет', async () => {
    expect(await say('Есть «Малкинские дикие горячие источники» — 9 000 ₽ за человека.')).toContain('9 000 ₽');
    expect(await say('Есть «Малкинские дикие горячие источники» — 12 000 ₽ за человека.')).not.toContain('12 000 ₽');
  });

  it('ответил цикл, инструмента не звал — правило то же', async () => {
    expect(await say('Есть «Малкинские дикие горячие источники» — 9 000 ₽ за человека.', 'loop')).toContain('9 000 ₽');
    expect(await say('Есть «Малкинские дикие горячие источники» — 7 500 ₽ за человека.', 'loop')).not.toContain('7 500 ₽');
  });
});
