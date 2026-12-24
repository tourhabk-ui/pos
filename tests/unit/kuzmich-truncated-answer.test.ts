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

import { closeTruncatedAnswer, TRUNCATED_NOTE } from '@/lib/kuzmich/truncated-answer';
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
