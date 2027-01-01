/**
 * Что пишет агент через Ведар — одно и то же в каждом тексте для агентов
 * (проверка MCP и A2A 07.11).
 *
 * Найдено:
 * - в llms.txt стояло «те же пять» заявок, а их шесть: create_trip_request
 *   добавили позже, текст не обновили, и сторож держал устаревшую цифру;
 * - описание MCP и карточка A2A говорили «Записей шесть, и все — заявки», хотя
 *   make_trip_plan и edit_trip_plan сохраняют черновик плана (в разметке
 *   инструментов это честно: «не только чтение»).
 *
 * Сторож сверяет тексты с реестром, а не с числом в памяти: заявки — это
 * LISTED_REQUEST_TOOL_NAMES (с #4293 она одна), черновики — инструменты с пометкой «не только чтение»,
 * которых нет среди заявок.
 *
 * Описание MCP — начало инструкции сервера, а у неё потолок 2048 знаков
 * (mcp-server-instructions). Фраза о черновике туда не влезает, поэтому
 * описание говорит «Заявка одна», а не «Запись одна»; о черновике говорят разметка инструментов (readOnlyHint: false)
 * и карточка A2A.
 */
import { describe, it, expect } from 'vitest';
import { LISTED_REQUEST_TOOL_NAMES, HIDDEN_REQUEST_TOOL_NAMES, MCP_SERVER_INFO, PUBLIC_MCP_TOOLS, WRITE_TOOL_NAMES, CHANGE_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { A2A_DESCRIPTION } from '@/lib/a2a/agent-card';
import { requestCountClaims } from '@/lib/mcp/sister-repos';
import { buildAgentCard } from '@/lib/a2a/agent-card';
import { SERVER_INSTRUCTIONS } from '@/lib/mcp/server-instructions';
import { llmsEnFile } from '@/lib/mcp/en-layer';
import { llmsZhFile, MCP_DESCRIPTION_ZH } from '@/lib/mcp/zh-layer';
import { vedarSkillMarkdown } from '@/lib/agent/vedar-skill';

/**
 * Пишут, но не заявки: черновик без человека и без ПД. Изменение заявки по
 * ключу (change_request) — не черновик: оно доходит до оператора.
 */
const DRAFT_WRITERS = PUBLIC_MCP_TOOLS
  .filter((t) => t.annotations?.readOnlyHint === false && !WRITE_TOOL_NAMES.has(t.name) && !CHANGE_TOOL_NAMES.has(t.name))
  .map((t) => t.name);

describe('тексты для агентов: заявки и черновики', () => {
  it('черновики плана есть в реестре — их и называют тексты', () => {
    expect(DRAFT_WRITERS.sort()).toEqual(['edit_trip_plan', 'make_trip_plan']);
  });

  it('пишущих три рода и только они: заявки, черновики плана, изменение заявки по ключу', () => {
    const writers = PUBLIC_MCP_TOOLS.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name).sort();
    expect(writers).toEqual([...LISTED_REQUEST_TOOL_NAMES, ...DRAFT_WRITERS, ...CHANGE_TOOL_NAMES].sort());
    expect([...CHANGE_TOOL_NAMES]).toEqual(['change_request']);
    for (const name of CHANGE_TOOL_NAMES) expect(WRITE_TOOL_NAMES.has(name), name).toBe(false);
  });

  it('описание MCP: заявок столько, сколько в реестре, и каждая названа; «записей» не говорит', () => {
    const d = MCP_SERVER_INFO.description;
    expect(requestCountClaims(d)).toEqual([LISTED_REQUEST_TOOL_NAMES.length]);
    for (const name of LISTED_REQUEST_TOOL_NAMES) expect(d, name).toContain(name);
    // «Записей N» — ложь: пишут ещё и черновики плана.
    expect(d).not.toMatch(/Записей/);
  });

  it('первая фраза описания — местные данные, которых нет у карт: МЧС, вулканы, зимники, перевалы, туры операторов', () => {
    const first = MCP_SERVER_INFO.description.split('.')[0];
    expect(first).toMatch(/МЧС/);
    expect(first).toMatch(/вулкан/);
    expect(first).toMatch(/зимник/);
    expect(first).toMatch(/перевал/);
    expect(first).toMatch(/местных операторов/);
    expect(first).not.toMatch(/Заявк/);
    expect(MCP_SERVER_INFO.description).not.toMatch(/бесплатн/i);
  });

  it('карточка A2A — то же по-английски и по-русски', () => {
    // Число названо дважды: по-английски и по-русски.
    expect(requestCountClaims(A2A_DESCRIPTION)).toEqual([1, 1].map(() => LISTED_REQUEST_TOOL_NAMES.length));
    expect(A2A_DESCRIPTION).not.toMatch(/Записей/);
    for (const name of [...LISTED_REQUEST_TOOL_NAMES, ...DRAFT_WRITERS, ...CHANGE_TOOL_NAMES]) {
      // По разу в английской и в русской части.
      expect(A2A_DESCRIPTION.split(name).length - 1, name).toBeGreaterThanOrEqual(2);
    }
    expect(A2A_DESCRIPTION).toMatch(/anonymous plan draft for 7 days/);
    expect(A2A_DESCRIPTION).toMatch(/сохраняют черновик плана: анонимно, на 7 дней/);
  });
});

/**
 * Прежние имена (#4293) сервер исполняет ради хостов, которые держат старый
 * список. Но ни один текст не должен учить им нового агента: имени нет в
 * tools/list, и совет «позови create_lead» ведёт в никуда.
 */
describe('прежние имена заявок агенту не называются', () => {
  const BASE = 'https://vedarai.ru';
  const TEXTS: Record<string, string> = {
    'tools/list': JSON.stringify(PUBLIC_MCP_TOOLS),
    'инструкция сервера': SERVER_INSTRUCTIONS,
    'карточка A2A': JSON.stringify(buildAgentCard(BASE)),
    'llms-en.txt': llmsEnFile(BASE),
    'llms-zh.txt': llmsZhFile(BASE, false),
    'описание на китайском': MCP_DESCRIPTION_ZH,
    'навык Ведара': vedarSkillMarkdown(false),
  };
  it.each(Object.keys(TEXTS))('%s', (where) => {
    expect(HIDDEN_REQUEST_TOOL_NAMES.size).toBe(5);
    expect([...HIDDEN_REQUEST_TOOL_NAMES].filter((n) => TEXTS[where]!.includes(n))).toEqual([]);
    // Навык Ведара имён намеренно не называет: «Read tool names from tools/list at runtime».
    if (where !== 'навык Ведара') expect(TEXTS[where]).toContain('create_trip_request');
  });
});
