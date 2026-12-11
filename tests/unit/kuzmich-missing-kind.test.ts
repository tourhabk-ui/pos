/**
 * #3955, пункт 2: часть запроса, которой в каталоге нет, Кузьмич называет той
 * же строкой, что отдаёт MCP. Разбор 30.11: на сайте Кузьмич отвечал про
 * найденную часть и молчал о ненайденной, хотя инструмент туров о ней сказал.
 *
 * Сторож судит ответы, не исходник: строку MCP берём вызовом инструмента так,
 * как его зовёт /api/mcp (surface 'mcp'), а ответ Кузьмича — настоящим циклом
 * (aiChatAgentLoop) и общим выходом (finishKuzmichAnswer) с подменённой
 * моделью и базой. Совпасть должна строка целиком.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { query, waterfall } = vi.hoisted(() => ({ query: vi.fn(), waterfall: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...a: unknown[]) => query(...a) },
  transaction: vi.fn(),
}));
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...orig, callToolsWaterfall: (...a: unknown[]) => waterfall(...a) };
});
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/planner', () => ({}));

import { aiChatAgentLoop, executeKuzmichTool } from '@/lib/kuzmich/core';
import { finishKuzmichAnswer, correctShownAnswer } from '@/lib/kuzmich/answer-guards';
import { appendMissingKinds, missingKindsInCatalog, questionKindWords } from '@/lib/kuzmich/missing-kind';
import type { ToolRun } from '@/lib/agents/eval/grounding';

type Row = Record<string, unknown> & { id: number };
const row = (id: number, over: Record<string, unknown>): Row => ({
  id, title: `Тур ${id}`, base_price: 10000, price_unit: 'per_person', multi_day_count: null,
  activity_type: 'trekking', location_name: null, duration_type: null, duration_hours: null,
  season_start: null, season_end: null, available_slots: null, next_available_date: null,
  short_description: null, has_schedule: false, has_details: true, operator_name: 'Край Вулканов',
  description: null, program_text: null, main_place_name: null, main_place_type: null,
  ...over,
});

// В каталоге нет ни одного слова «дайвинг»: ни типа, ни упоминания.
const ROWS: Row[] = [
  row(1, { title: 'Восхождение на Горелый', activity_type: 'volcano', short_description: 'подъём к кратеру вулкана' }),
  row(2, { title: 'Рыбалка на Большой', activity_type: 'fishing' }),
  row(3, { title: 'Бухта Русская', activity_type: 'boat_trip', short_description: 'морская прогулка у скал' }),
];

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) => (/FROM operator_tours ot/.test(sql) ? { rows: ROWS } : { rows: [] }));
  waterfall.mockReset();
});

/** Первое предложение строки «нет» из вывода MCP — то, что агент передаёт человеку. */
function mcpMissingSentence(out: string): string {
  const first = out.split('\n')[0];
  const m = first.match(/^(Тура с типом «[^»]+» нет\.|Туров «[^»]+» у операторов платформы сейчас нет — [^.]+\.)/);
  if (!m) throw new Error(`в выводе MCP нет строки «нет»: ${first}`);
  return m[1];
}

describe('ненайденный вид: MCP и Кузьмич говорят одно', () => {
  it('модель искала только вулканы — ответ сайта называет дайвинг той же строкой, что MCP', async () => {
    const mcp = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, { surface: 'mcp' });
    const line = mcpMissingSentence(mcp);

    waterfall
      .mockResolvedValueOnce({
        content: null, provider: 'test',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_tours', arguments: JSON.stringify({ activity_type: 'вулканы' }) } }],
      })
      .mockResolvedValueOnce({ content: 'Из вулканов есть «Восхождение на Горелый» — 10 000 ₽ за человека.', provider: 'test' });
    const question = 'Хочу дайвинг и вулканы, какие туры есть?';
    const runs: ToolRun[] = [];
    const answer = await aiChatAgentLoop(question, 'система', [], [], runs);
    expect(answer).not.toMatch(/дайвинг/i);

    const out = finishKuzmichAnswer({ surface: 'web', answer, question, toolRuns: runs, context: '', sos: false });
    expect(out.text).toContain(line);
    // Строка одна, не повторена.
    expect(out.text.split(line)).toHaveLength(2);
  });

  it('модель сама искала дайвинг и промолчала — строка из её вызова, та же, что у MCP', async () => {
    const mcp = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, { surface: 'mcp' });
    const kuzmichOut = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, {});
    const runs = [{ name: 'get_tours', producedData: false, output: kuzmichOut }];
    const out = finishKuzmichAnswer({ surface: 'web', answer: 'Посмотрите морские прогулки.', question: 'дайвинг', toolRuns: runs, context: '', sos: false });
    expect(out.text).toContain(mcpMissingSentence(mcp));
  });

  it('ответ назвал вид хоть словом — ничего не дописано', async () => {
    const kuzmichOut = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, {});
    const runs = [{ name: 'get_tours', producedData: false, output: kuzmichOut }];
    const said = 'Дайвинга на витрине сейчас нет, но есть морские прогулки.';
    expect(appendMissingKinds(said, runs)).toBe(said);
  });

  it('по виду нашлись туры, где слово в описании, — часть запроса нашлась, «нет» не дописывается', () => {
    const near = 'Тура с типом «дайвинг» нет.\nРЕАЛЬНЫЕ ТУРЫ НА ПЛАТФОРМЕ\nТуры, где упоминается «дайвинг»:\nID3: "Бухта Русская"';
    expect(missingKindsInCatalog(near)).toEqual([]);
    expect(appendMissingKinds('Есть «Бухта Русская».', [{ name: 'get_tours', output: near }])).toBe('Есть «Бухта Русская».');
  });

  it('строка «нет» не из get_tours (другой инструмент, пересказ) — не в счёт', async () => {
    const kuzmichOut = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, {});
    expect(appendMissingKinds('Ответ.', [{ name: 'get_tour_details', output: kuzmichOut }])).toBe('Ответ.');
    expect(appendMissingKinds('Ответ.', null)).toBe('Ответ.');
  });

  it('текст уже показан (запасной стрим) — строка уходит хвостом', async () => {
    const kuzmichOut = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, {});
    const runs = [{ name: 'get_tours', producedData: false, output: kuzmichOut }];
    const shown = correctShownAnswer({ surface: 'web-stream', answer: 'Посмотрите морские прогулки.', question: 'дайвинг', toolRuns: runs, context: '' });
    expect(shown.tail).toContain(mcpMissingSentence(kuzmichOut));
  });

  it('ответ не на русском — русская строка «нет» не дописывается ни в готовый, ни в показанный ответ', async () => {
    const kuzmichOut = await executeKuzmichTool('get_tours', { activity_type: 'дайвинг' }, {});
    const runs = [{ name: 'get_tours', producedData: false, output: kuzmichOut }];
    const answer = 'Have a look at the boat trips.';
    const done = finishKuzmichAnswer({ surface: 'web', answer, question: 'diving', toolRuns: runs, context: '', sos: false, lang: 'en' });
    expect(done.text).not.toContain(mcpMissingSentence(kuzmichOut));
    const shown = correctShownAnswer({ surface: 'web-stream', answer, question: 'diving', toolRuns: runs, context: '', lang: 'en' });
    expect(shown.tail).not.toContain(mcpMissingSentence(kuzmichOut));
  });

  it('слово каталога, не вид отдыха, ничего не нашло — «туров нет» о нём не дописывается', async () => {
    // Слово вопроса совпало со словом каталога (дописка списка его ищет), но
    // это не вид отдыха: «туров нет» о нём не было бы ответом на вопрос.
    const catalog = await executeKuzmichTool('get_tours', {}, {});
    const word = catalog.match(/[А-Яа-яЁё]{6,}/g)?.find((w) => !/тур|вулкан|рыбал|бухт|морск|восхож/i.test(w)) ?? null;
    expect(word).not.toBeNull();
    const probe = await executeKuzmichTool('get_tours', { activity_type: word!.toLowerCase() }, {});
    waterfall.mockResolvedValueOnce({ content: 'Есть «Восхождение на Горелый».', provider: 'test' });
    const question = `Что есть, ${word!.toLowerCase()}?`;
    const runs: ToolRun[] = [];
    const answer = await aiChatAgentLoop(question, 'система', [], [], runs);
    const out = finishKuzmichAnswer({ surface: 'web', answer, question, toolRuns: runs, context: '', sos: false });
    expect(out.text).not.toContain(`Туров «${word!.toLowerCase()}»`);
    expect(out.text).not.toContain(`Тура с типом «${word!.toLowerCase()}»`);
    // Сторож не пустой: этот вызов и правда сказал «нет».
    expect(probe).toMatch(/нет/);
  });
});

describe('questionKindWords', () => {
  it('вид отдыха из словаря — да, служебные слова — нет', () => {
    expect(questionKindWords('Хочу дайвинг и вулканы, какие туры есть?')).toEqual(['дайвинг', 'вулканы']);
    expect(questionKindWords('Как добраться до Петропавловска?')).toEqual([]);
  });
});
