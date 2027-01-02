/**
 * Вес tools/list — бюджет, а не случайность (#4238).
 *
 * Замер 08.12: 83,5 тыс. символов, половина — схемы ответа с описаниями
 * каждого поля. Хост кладёт список в контекст каждого разговора: чем он
 * тяжелее, тем дороже Ведар для агента и тем хуже модель выбирает инструмент.
 * Схемы ответа уходят наружу без описаний полей (compactOutputSchema), кроме
 * полей, чья пометка несёт правило.
 *
 * Сторож меряет то, что реально уходит в tools/list (PUBLIC_MCP_TOOLS), а не
 * исходник. Бюджет поднимается только видимым коммитом с причиной.
 */
import { describe, it, expect } from 'vitest';
import {
  PUBLIC_MCP_TOOLS, WRITE_TOOL_NAMES, TRIP_REQUEST_TOOL,
} from '@/lib/mcp/public-tools';
import { compactOutputSchema, OUTPUT_FIELD_NOTES_KEPT } from '@/lib/mcp/compact-output-schema';

/**
 * 10.12: после сжатия схем ответа — 62,6 тыс. символов; в тот же день схемы
 * четырёх заявок не на тур перестали называть статус места тура и группу
 * сверх мест, которых они не отдают, — 57,6 тыс.; запас ~2,5%.
 *
 * 22.12, #4466: 58,5 → 60,5 тыс. У шести заявок появились idempotency_key
 * (повтор вызова не заводит вторую заявку), состояние черновика и причина
 * отказа кодом. Склейка шести инструментов в один (#4293) уберёт пять копий.
 *
 * 24.12, #4542: +48 символов — причина цвета `volcano_kfegs` в трёх схемах
 * (жёлтый по КФ ЕГС назывался кодом KVERT); 60,5 → 60,6 тыс.
 *
 * 24.12: +1,2 тыс. — новый инструмент get_events (спортивные события
 * sport41.ru); 60,6 → 61,9 тыс.
 *
 * 01.01.2027, #5017: +1,1 тыс. — схема ответа get_tours (туры страницы
 * полями: цена с единицей, ближайшая дата, места и причина числа мест).
 * Агент, который читает только поля, получал бы иначе один текст; 61,9 → 63 тыс.
 *
 * 02.01.2027, #4293: −21 тыс. — заявка в списке одна, пять прежних имён сервер
 * исполняет, но не показывает; 63 → 42,5 тыс.
 *
 * 02.01.2027, #5112: +1,3 тыс. — у каждого инструмента закрыт список полей
 * (additionalProperties: false), у дат и чисел назван образец: хост ловит
 * ошибку сам, не тратя ход; 42,5 → 43,5 тыс.
 */
const TOOLS_LIST_BUDGET_CHARS = 43_500;
/** 10.12: самый тяжёлый — create_trip_request, 5,6 тыс.; 22.12 с ключом повтора и причиной отказа (#4466) — 6 тыс.; 02.01.2027 она же несёт прокат и подбор за пять снятых из списка (#4293) — 7,2 тыс.; с образцами дат (#5112) — 7,5 тыс. */
const TOOL_BUDGET_CHARS = 7_700;

/** Все описания в схеме: путь поля (последнее имя в properties) и текст. */
function notesOf(node: unknown, field: string | null = null, out: Array<{ field: string | null; text: unknown }> = []) {
  if (Array.isArray(node)) { node.forEach((x) => notesOf(x, null, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'description') out.push({ field, text: value });
    else if (key === 'properties' && value && typeof value === 'object') {
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) notesOf(sub, name, out);
    } else notesOf(value, null, out);
  }
  return out;
}

/** Схема без единого описания — чтобы сравнить всё остальное. */
function withoutNotes(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutNotes);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node as Record<string, unknown>)
    .filter(([k, v]) => !(k === 'description' && typeof v === 'string'))
    .map(([k, v]) => [k, withoutNotes(v)]));
}

describe('вес tools/list (#4238)', () => {
  it('весь список — в бюджете', () => {
    const size = JSON.stringify({ tools: PUBLIC_MCP_TOOLS }).length;
    expect(size, `tools/list весит ${size} символов`).toBeLessThanOrEqual(TOOLS_LIST_BUDGET_CHARS);
  });

  it('ни один инструмент не тяжелее своего бюджета', () => {
    const heavy = PUBLIC_MCP_TOOLS
      .map((t) => ({ name: t.name, size: JSON.stringify(t).length }))
      .filter((t) => t.size > TOOL_BUDGET_CHARS);
    expect(heavy).toEqual([]);
  });

  it('в схемах ответа наружу нет описаний полей, кроме несущих правило', () => {
    const stray = PUBLIC_MCP_TOOLS.flatMap((t) => (t.outputSchema === undefined ? [] : notesOf(t.outputSchema)
      .filter((n) => n.field === null || !OUTPUT_FIELD_NOTES_KEPT.has(n.field))
      .map((n) => `${t.name}.${n.field ?? '(корень)'}`)));
    expect(stray).toEqual([]);
  });

  it('правила полей дошли до заявки: ссылку человеку и не публиковать, не открывать за него, места не обещать', () => {
    const booking = PUBLIC_MCP_TOOLS.find((t) => t.name === 'create_trip_request');
    const notes = notesOf(booking?.outputSchema);
    const note = (field: string) => notes.filter((n) => n.field === field).map((n) => String(n.text)).join(' ');
    expect(note('status_page')).toMatch(/never publish/);
    expect(note('url')).toMatch(/never open it for them/);
    expect(note('seats_origin')).toMatch(/do not promise/);
    expect(note('signing_secret')).toMatch(/never publish/);
  });

  it('статус заявки не выдаёт согласие за проверенное: кто отметил — не проверено (ревью #4252)', () => {
    const status = PUBLIC_MCP_TOOLS.find((t) => t.name === 'get_request_status');
    const consent = notesOf(status?.outputSchema).filter((n) => n.field === 'consent').map((n) => String(n.text)).join(' ');
    expect(consent).toMatch(/who ticked is not verified/);
  });

  it('сжатие меняет только описания: поля, типы, required и enum у заявок те же, что в исходной схеме', () => {
    const source = new Map<string, unknown>([TRIP_REQUEST_TOOL].map((t) => [t.name, t.outputSchema]));
    const writers = PUBLIC_MCP_TOOLS.filter((t) => WRITE_TOOL_NAMES.has(t.name));
    expect(writers.map((t) => t.name).sort()).toEqual([...source.keys()].sort());
    for (const t of writers) expect(withoutNotes(t.outputSchema), t.name).toEqual(withoutNotes(source.get(t.name)));
  });

  it('поле с именем description — это поле, а не пометка: оно остаётся', () => {
    const schema = {
      type: 'object',
      description: 'корень',
      properties: {
        description: { type: 'string', description: 'текст поля' },
        page: { type: 'string', description: 'give it to the person, never publish' },
        list: { type: 'array', items: { type: 'object', properties: { url: { type: 'string', description: 'never open it for them' } } } },
      },
      required: ['description'],
    };
    expect(compactOutputSchema(schema)).toEqual({
      type: 'object',
      properties: {
        description: { type: 'string' },
        page: { type: 'string', description: 'give it to the person, never publish' },
        list: { type: 'array', items: { type: 'object', properties: { url: { type: 'string', description: 'never open it for them' } } } },
      },
      required: ['description'],
    });
  });
});
