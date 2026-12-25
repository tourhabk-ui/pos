/**
 * Ответ, оборванный пределом длины, не выдаётся за готовый (слово владельца
 * 23.12 «исправь ответы Кузьмича целиком»; выгрузка диалогов A2A за 19–25.12:
 * четыре ответа оборваны на полуслове, к обрывку приклеены блоки туров).
 *
 * Сторож — поведением: правило вызовом, нога модели с подменённым fetch
 * (читает ли она признак обрыва) и настоящий answerAgentMessage с подменённым
 * водопадом (что ушло агенту).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { waterfall } = vi.hoisted(() => ({ waterfall: vi.fn() }));
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...orig, callToolsWaterfall: (...a: unknown[]) => waterfall(...a) };
});
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: vi.fn() }));

import { closeTruncatedAnswer, closeTruncatedAnswerWith, TRUNCATED_NOTE } from '@/lib/kuzmich/truncated-answer';
import { answerAgentMessage } from '@/lib/a2a/chat';
import { callDeepSeekWithTools } from '@/lib/ai/providers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('правило: обрывок срезается до законченного и назван оборванным', () => {
  it('обрыв на полуслове — остаются законченные фразы и строка об обрыве', () => {
    const out = closeTruncatedAnswer('На Горелый идут летом. Подъём занимает около четырёх часов. Стоимость уточняется у');
    expect(out).toBe(`На Горелый идут летом. Подъём занимает около четырёх часов.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('обрыв в строке списка — остаются законченные строки, и без точки в конце', () => {
    const out = closeTruncatedAnswer('Туры на вулканы:\n- Горелый, 1 день\n- Мутновский, 1 день\n- Авачинский, восхожд');
    expect(out).toBe(`Туры на вулканы:\n- Горелый, 1 день\n- Мутновский, 1 день\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('точка внутри числа и сокращения — не конец фразы', () => {
    expect(closeTruncatedAnswer('Высота 2.741 м над ур')).toBe(TRUNCATED_NOTE.ru);
    expect(closeTruncatedAnswer('Подъём долгий. Высота 2.741 м над ур')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('закрывающая кавычка, скобка и выделение — часть законченной фразы', () => {
    expect(closeTruncatedAnswer('Тур называется «Горелый». Дальше ид')).toBe(`Тур называется «Горелый».\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Идут летом (июль — сентябрь.) Зимой')).toBe(`Идут летом (июль — сентябрь.)\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('**Важно: звоните 112.** Потом')).toBe(`**Важно: звоните 112.**\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('незакрытое выделение не остаётся звёздочками', () => {
    expect(closeTruncatedAnswer('Идут летом. **Важно: подъём\nзанимает четы')).toBe(`Идут летом. Важно: подъём\n\n${TRUNCATED_NOTE.ru}`);
    // Закрытое выделение не трогается.
    expect(closeTruncatedAnswer('**Горелый** открыт. Мутнов')).toBe(`**Горелый** открыт.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('многоточие и вопросительный знак кончают фразу', () => {
    expect(closeTruncatedAnswer('Идём дальше… Потом сп')).toBe(`Идём дальше…\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Открыта ли дорога? Сейчас она закр')).toBe(`Открыта ли дорога?\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('законченного ничего нет — одна строка об обрыве, а не обрывок', () => {
    expect(closeTruncatedAnswer('Стоимость тура уточняется у')).toBe(TRUNCATED_NOTE.ru);
  });

  it('строка об обрыве — на языке ответа', () => {
    expect(closeTruncatedAnswer('The tour runs in summer. The price is conf')).toBe(`The tour runs in summer.\n\n${TRUNCATED_NOTE.en}`);
    expect(closeTruncatedAnswer('夏季可以登山。价格需要向')).toBe(`夏季可以登山。\n\n${TRUNCATED_NOTE.zh}`);
    expect(closeTruncatedAnswer('Is it open? Yes! The road is cl')).toBe(`Is it open? Yes!\n\n${TRUNCATED_NOTE.en}`);
  });
});

describe('точка, которая фразу не кончает (ревью PR #4572)', () => {
  it('номер пункта списка в начале строки', () => {
    expect(closeTruncatedAnswer('Туры на вулканы:\n1. Горелый, один день.\n2. Мутнов')).toBe(`Туры на вулканы:\n1. Горелый, один день.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('1. Горел')).toBe(TRUNCATED_NOTE.ru);
    expect(closeTruncatedAnswer('Список:\n- 2. Мутнов')).toBe(`Список:\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('число в конце фразы — конец', () => {
    expect(closeTruncatedAnswer('Высота вулкана 2741. Подъём занимает')).toBe(`Высота вулкана 2741.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('одна буква и сокращение: «г.», «т. е.», инициал, «тыс.»', () => {
    expect(closeTruncatedAnswer('Подъём долгий. Тур идёт из г. Петропавл')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Подъём долгий. Нужна обувь, т. е. трекин')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Подъём долгий. Гид — И. Петр')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Подъём долгий. Цена 15 тыс. руб')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('It is long. Go to Mt. Avach')).toBe(`It is long.\n\n${TRUNCATED_NOTE.en}`);
  });

  it('слово, которое только кончается на сокращение, — обычное слово', () => {
    expect(closeTruncatedAnswer('Выходим сейчас. Потом сп')).toBe(`Выходим сейчас.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Гид подойдёт к ним. Потом сп')).toBe(`Гид подойдёт к ним.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('вопрос и восклицание после одной буквы — конец фразы', () => {
    expect(closeTruncatedAnswer('Маршрут А или Б? Оба идут от')).toBe(`Маршрут А или Б?\n\n${TRUNCATED_NOTE.ru}`);
  });
});

describe('язык строки — по письменности, которой больше (ревью PR #4572)', () => {
  it('русское название тура в английском ответе язык не меняет', () => {
    expect(closeTruncatedAnswer('The tour «Вулкан Горелый» runs in summer and takes one full day. The price is conf')).toBe(`The tour «Вулкан Горелый» runs in summer and takes one full day.\n\n${TRUNCATED_NOTE.en}`);
  });

  it('один иероглиф в русском ответе язык не меняет', () => {
    expect(closeTruncatedAnswer('Гид говорит по-китайски (中文). Цена уточ')).toBe(`Гид говорит по-китайски (中文).\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('китайский ответ с латинским названием — китайская строка', () => {
    expect(closeTruncatedAnswer('夏季可以登Gorely火山。价格需要向')).toBe(`夏季可以登Gorely火山。\n\n${TRUNCATED_NOTE.zh}`);
  });
});

describe('второй круг ревью PR #4572', () => {
  it('«no.», порядковое «1st.», «час.», «им.» кончают обычную фразу', () => {
    expect(closeTruncatedAnswer('Is the road open? The answer is no. You should wa')).toBe(`Is the road open? The answer is no.\n\n${TRUNCATED_NOTE.en}`);
    expect(closeTruncatedAnswer('The season starts on July 1st. The price is conf')).toBe(`The season starts on July 1st.\n\n${TRUNCATED_NOTE.en}`);
    expect(closeTruncatedAnswer('Подъём занимает час. Спуск обы')).toBe(`Подъём занимает час.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Гид помогает им. Потом сп')).toBe(`Гид помогает им.\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('«тел.», «напр.», «Tel.» фразу не кончают', () => {
    expect(closeTruncatedAnswer('Подъём долгий. Звоните по тел. опера')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('Подъём долгий. Возьмите тёплое, напр. курт')).toBe(`Подъём долгий.\n\n${TRUNCATED_NOTE.ru}`);
    expect(closeTruncatedAnswer('It is long. Call Tel. numb')).toBe(`It is long.\n\n${TRUNCATED_NOTE.en}`);
  });

  it('язык строки — по вопросу и ответу вместе; названия в кавычках не считаются', () => {
    const answer = 'See «Восхождение на вулкан Горелый с посещением кальдеры и озера». It runs in su';
    expect(closeTruncatedAnswer(answer)).toBe(`See «Восхождение на вулкан Горелый с посещением кальдеры и озера».\n\n${TRUNCATED_NOTE.en}`);
    expect(closeTruncatedAnswer('See "Восхождение на вулкан Горелый с посещением кальдеры". It runs in su')).toContain(TRUNCATED_NOTE.en);
    expect(closeTruncatedAnswer('See “Восхождение на вулкан Горелый с посещением кальдеры”. It runs in su')).toContain(TRUNCATED_NOTE.en);
    // Название без кавычек в коротком ответе перевешивает вопрос — и вопрос возвращает язык.
    const bare = 'Tours: Восхождение на вулкан Горелый. It is op';
    expect(closeTruncatedAnswer(bare)).toContain(TRUNCATED_NOTE.ru);
    expect(closeTruncatedAnswer(bare, 'Which tours go to the Gorely volcano this summer, please?')).toContain(TRUNCATED_NOTE.en);
  });

  it('вопрос один язык не решает: «ok» и русское описание снимка перед английской подписью', () => {
    expect(closeTruncatedAnswer('На Горелый идут летом, подъём занимает около четырёх часов. Стоимость уточ', 'ok')).toContain(TRUNCATED_NOTE.ru);
    expect(closeTruncatedAnswer('На Горелый идут летом, подъём занимает около четырёх часов. Стоимость уточ', 'Тур Gorely Volcano Day Trip with Lunch and Transfer')).toContain(TRUNCATED_NOTE.ru);
    const photo = '[Фото: вулкан] What is this?';
    expect(closeTruncatedAnswer('This looks like the Gorely volcano seen from the south side of the caldera. The route sta', photo)).toContain(TRUNCATED_NOTE.en);
  });

  it('адрес ссылки язык не меняет', () => {
    expect(closeTruncatedAnswer('Тур: https://vedarai.ru/catalog/tours/gorely-volcano-day-trip-with-lunch-and-transfer. Цена уточ')).toContain(TRUNCATED_NOTE.ru);
  });

  it('дописка получает язык вопроса', async () => {
    const out = await closeTruncatedAnswerWith('See «Восхождение на вулкан Горелый с посещением кальдеры». It runs in su', async (kept) => kept, 'Which tours go to Gorely?');
    expect(out).toContain(TRUNCATED_NOTE.en);
  });
});

describe('строка об обрыве стоит после дописанных блоков (ревью PR #4572)', () => {
  const addTours = async (kept: string | null) => (kept ? `${kept}\n\nТуры: Горелый, Мутновский\n` : null);

  it('блоки туров идут к законченной части, строка — последней', async () => {
    const seen: Array<string | null> = [];
    const out = await closeTruncatedAnswerWith('На Горелый идут летом. Стоимость уточняется у', async (kept) => { seen.push(kept); return addTours(kept); });
    expect(seen).toEqual(['На Горелый идут летом.']);
    expect(out).toBe(`На Горелый идут летом.\n\nТуры: Горелый, Мутновский\n\n${TRUNCATED_NOTE.ru}`);
  });

  it('законченного нет — дописке нечего дополнять, остаётся строка', async () => {
    const seen: Array<string | null> = [];
    const out = await closeTruncatedAnswerWith('Стоимость уточняется у', async (kept) => { seen.push(kept); return addTours(kept); });
    expect(seen).toEqual([null]);
    expect(out).toBe(TRUNCATED_NOTE.ru);
  });
});

describe('нога модели читает признак обрыва', () => {
  beforeEach(() => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'sk-test');
  });

  const reply = (finish_reason: string) => vi.fn(async () => new Response(JSON.stringify({
    model: 'deepseek-chat',
    choices: [{ finish_reason, message: { content: 'Стоимость уточняется у' } }],
    usage: { prompt_tokens: 10, completion_tokens: 1000 },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

  it('finish_reason «length» — ответ помечен оборванным', async () => {
    vi.stubGlobal('fetch', reply('length'));
    const out = await callDeepSeekWithTools([{ role: 'user', content: 'Сколько стоит?' }], [], 'deepseek-chat');
    expect(out?.content).toBe('Стоимость уточняется у');
    expect(out?.truncated).toBe(true);
  });

  it('finish_reason «stop» — пометки нет', async () => {
    vi.stubGlobal('fetch', reply('stop'));
    const out = await callDeepSeekWithTools([{ role: 'user', content: 'Сколько стоит?' }], [], 'deepseek-chat');
    expect(out?.content).toBe('Стоимость уточняется у');
    expect(out && 'truncated' in out).toBe(false);
  });
});

describe('признак обрыва читает каждая нога хода с инструментами', () => {
  // Ноги — из самой очереди водопада: новая нога без чтения признака краснеет здесь.
  const SRC = readFileSync(join(process.cwd(), 'lib/ai/providers.ts'), 'utf8');
  const start = SRC.indexOf('export async function callToolsWaterfall(');
  const queue = SRC.slice(start, SRC.indexOf('\n}', start));
  const legs = [...queue.matchAll(/run:\s*\(\)\s*=>\s*(\w+)\(/g)].map((m) => m[1]);

  it('ног в очереди не меньше трёх', () => {
    expect(legs.length).toBeGreaterThanOrEqual(3);
  });

  it.each(legs)('%s отдаёт признак обрыва вместе с ответом', (fn) => {
    const from = SRC.indexOf(`export async function ${fn}(`);
    expect(from, fn).toBeGreaterThan(0);
    const body = SRC.slice(from, SRC.indexOf('\n}\n', from));
    expect(body).toContain('...cutByLength(data)');
  });
});

describe('ответ агенту в A2A', () => {
  beforeEach(() => {
    waterfall.mockReset();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
  });

  it('английский вопрос, в оборванном ответе длинное русское название — строка по-английски', async () => {
    waterfall.mockResolvedValue({ content: 'See «Восхождение на вулкан Горелый с посещением кальдеры и озера». It runs in su', provider: 'test', truncated: true });
    const out = await answerAgentMessage('What is the weather on Gorely volcano today?', []);
    expect(out.text).toContain(TRUNCATED_NOTE.en);
    expect(out.text).not.toContain(TRUNCATED_NOTE.ru);
  });

  it('оборванный ответ уходит без обрывка и со строкой об обрыве', async () => {
    waterfall.mockResolvedValue({ content: 'На Горелом ясно, ветер слабый. Подъём занимает около четырёх часов, а спуск обы', provider: 'test', truncated: true });
    const out = await answerAgentMessage('Какая погода на Горелом?', []);
    expect(out.ok).toBe(true);
    expect(out.text).toContain('На Горелом ясно, ветер слабый.');
    expect(out.text).not.toContain('спуск обы');
    expect(out.text).toContain(TRUNCATED_NOTE.ru);
  });

  it('целый ответ не трогается', async () => {
    waterfall.mockResolvedValue({ content: 'На Горелом ясно, ветер слабый', provider: 'test' });
    const out = await answerAgentMessage('Какая погода на Горелом?', []);
    expect(out.text).toContain('На Горелом ясно, ветер слабый');
    for (const note of Object.values(TRUNCATED_NOTE)) expect(out.text).not.toContain(note);
  });
});
