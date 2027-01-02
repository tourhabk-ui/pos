/**
 * Чат Кузьмича говорит о местах то же, что сайт и MCP: «есть места» или «нет
 * мест», без числа мест и размера группы (#5002). Вызовом цикла и данных хода.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, tools } = vi.hoisted(() => ({ query: vi.fn(), tools: vi.fn() }));
vi.mock('@/lib/database', () => ({ query }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/ai/providers', async (original) => ({
  ...(await original<typeof import('@/lib/ai/providers')>()), callToolsWaterfall: tools,
}));

import { aiChatAgentLoop, kuzmichTurnFacts } from '@/lib/kuzmich/core';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import { isPublicTourOutput } from '@/lib/mcp/public-tour-output';

beforeEach(() => {
  query.mockReset();
  tools.mockReset();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('места в чате без числа', () => {
  it('данные хода и цикл инструментов читаются в публичном режиме', async () => {
    const seen: boolean[] = [];
    query.mockImplementation(async () => { seen.push(isPublicTourOutput()); return { rows: [] }; });
    await kuzmichTurnFacts('горячие источники на выходные');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
    tools.mockImplementation(async () => { seen.push(isPublicTourOutput()); return { content: 'Здравствуйте.', provider: 'test' }; });
    await aiChatAgentLoop('привет', 'ты Кузьмич', [], []);
    expect(seen.at(-1)).toBe(true);
    expect(isPublicTourOutput()).toBe(false);
  });

  const finish = (answer: string, output: string) => finishKuzmichAnswer({
    surface: 'web', answer, question: 'Есть места на 26 декабря?', sos: false, context: '',
    toolRuns: [{ name: 'get_tour_availability', producedData: true, output }],
  }).text;

  it.each([
    ['строка даты', '- 26 декабря (2026-12-26): есть места\n- 27 декабря (2026-12-27): нет мест'],
    ['строка каталога', 'ID1: "Малкинские" — Малки | Оп: Тест | Есть места | Ближайшая дата: 26 декабря — купание 27 декабря в подарок'],
    ['туры на дни', 'ID1: "Малкинские" | Есть места | Ближайшая дата: 26 декабря | НА ЭТИ ДАТЫ: 26 декабря 2026 — есть места; 27 декабря 2026 — нет мест'],
    ['дата для группы', 'Тур «Малкинские» (ID1). Ближайшая дата на 4 чел. — 26.12, есть места.\n- 27.12 (2026-12-27): нет мест'],
    ['числом, как раньше', '- 26 декабря (2026-12-26): свободно 4'],
  ])('%s: «есть места» на свой день остаётся, на чужой и придуманное число — нет', (_name, output) => {
    expect(finish('На 26 декабря есть места.', output)).toBe('На 26 декабря есть места.');
    expect(finish('На 27 декабря есть места.', output)).not.toContain('есть места');
    expect(finish('На 26 декабря осталось 7 мест.', output)).not.toMatch(/7 мест/);
  });

  it('слова оператора о месте обещанием не служат', () => {
    for (const brief of ['берег озера — есть места для палаток', 'у реки, есть места, где клюёт', 'летом на берегу: есть места']) {
      expect(finish('На 26 декабря есть места.', `ID1: "Тур" | Расписания в системе нет — ${brief}`)).not.toBe('На 26 декабря есть места.');
    }
  });
});
