/**
 * Поля ответа get_tours (#5017): туры этой страницы в порядке текста, из
 * записей каталога; нет цены или числа мест — null с причиной, а не ноль;
 * схема ответа объявлена и ей соответствует каждый ответ.
 */
import { describe, it, expect } from 'vitest';
import type { CatalogTourEntry } from '@/lib/kuzmich/core';
import { tourIdsInText, toursStructured, TOURS_OUTPUT_SCHEMA } from '@/lib/mcp/tours-structured';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';

const BASE = 'https://vedarai.ru';

function entry(over: Partial<CatalogTourEntry> & { card?: Partial<NonNullable<CatalogTourEntry['card']>> } = {}): CatalogTourEntry {
  const { card, ...rest } = over;
  return {
    line: 'ID1: …', place: '', near: '', far: '',
    price: { amount: 15000, unit: 'per_person', each: null },
    order: { id: 1, nearestFreeDate: '2027-02-10', anyDayOpen: null, partnerId: 'p1' },
    seasonStart: '2027-01-15', seasonEnd: '2027-04-15', hasSchedule: true,
    card: { title: 'Снегоходы к Авачинскому', operator: 'Компания', duration: '6 ч', seats: 4, vedarSeats: false, ...card },
    ...rest,
  } as CatalogTourEntry;
}

/** Мини-проверка ответа по схеме: обязательные поля есть, типы и перечни верны. */
function conforms(value: unknown, schema: Record<string, unknown>): string[] {
  const errs: string[] = [];
  const types = ([] as unknown[]).concat(schema.type ?? []);
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  const ok = types.length === 0 || types.includes(kind) || (kind === 'integer' && types.includes('number'));
  if (!ok) errs.push(`тип ${kind} вне ${types.join('|')}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errs.push(`значение ${String(value)} вне перечня`);
  if (kind === 'object' && value && schema.properties) {
    const props = schema.properties as Record<string, Record<string, unknown>>;
    for (const r of (schema.required as string[] | undefined) ?? []) if (!(r in (value as object))) errs.push(`нет поля ${r}`);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (props[k]) errs.push(...conforms(v, props[k]).map((e) => `${k}: ${e}`));
    }
  }
  if (kind === 'array' && schema.items) (value as unknown[]).forEach((v, i) => errs.push(...conforms(v, schema.items as Record<string, unknown>).map((e) => `[${i}] ${e}`)));
  return errs;
}

describe('туры страницы полями', () => {
  const entries = new Map<string, CatalogTourEntry>([
    ['7', entry()],
    ['9', entry({ price: null, hasSchedule: false, order: { id: 9, nearestFreeDate: null, anyDayOpen: true, partnerId: 'p2' }, card: { title: 'Вертолёт в Долину гейзеров', seats: null } })],
    ['11', entry({ card: { title: 'Дата от Ведара', vedarSeats: true, seats: 6 } })],
    ['12', entry({ card: { title: 'Мест нет', seats: 0 } })],
  ]);
  const text = ['РЕАЛЬНЫЕ ТУРЫ…', 'ID9: "Вертолёт…"', 'ID7: "Снегоходы…"', 'ID11: …', 'ID12: …', 'ID404: тур вне указателя', 'Страница 1 из 2'].join('\n');
  const s = toursStructured(text, entries, BASE);

  it('порядок — как в тексте; тура вне указателя в полях нет', () => {
    expect(tourIdsInText(text)).toEqual(['9', '7', '11', '12', '404']);
    expect(s.tours.map((t) => t.id)).toEqual([9, 7, 11, 12]);
    expect(s.tours[1]!.url).toBe('https://vedarai.ru/catalog/tours/7');
  });

  it('нет цены — null, а не ноль; единица цены — полем', () => {
    expect(s.tours[0]!.price).toBeNull();
    expect(s.tours[1]!.price).toEqual({ amount: 15000, unit: 'per_person' });
  });

  it('незнакомая единица цены — null по схеме, а не сырое значение базы', () => {
    const odd = toursStructured('ID5: "x"', new Map([['5', entry({ price: { amount: 9000, unit: 'per_boat', each: null } })]]), 'https://vedarai.ru');
    expect(odd.tours[0]!.price).toEqual({ amount: 9000, unit: null });
    expect(conforms({ text: 'x', ...odd }, TOURS_OUTPUT_SCHEMA as unknown as Record<string, unknown>)).toEqual([]);
  });

  it('наличие мест — по календарю оператора; у прочих причина', () => {
    expect(s.tours.map((t) => t.seats_note)).toEqual([
      'no_schedule', 'calendar', 'vedar_opened', 'none_free',
    ]);
  });

  it('каждый тур соответствует схеме ответа, текст — обязательное поле', () => {
    expect(conforms({ text: text, ...s }, TOURS_OUTPUT_SCHEMA as unknown as Record<string, unknown>)).toEqual([]);
    expect(conforms({ ...s }, TOURS_OUTPUT_SCHEMA as unknown as Record<string, unknown>)).toEqual(['нет поля text']);
  });

  it('мутация «ноль вместо null» ловится схемой не хуже, чем тестом', () => {
    const broken = { text, tours: [{ ...s.tours[0]!, seats_note: 'zero' }] };
    expect(conforms(broken, TOURS_OUTPUT_SCHEMA as unknown as Record<string, unknown>).some((e) => e.includes('вне перечня'))).toBe(true);
  });
});

describe('публичный ответ без размера группы и числа мест', () => {
  it('цена за группу остаётся ценой за группу; ни мест, ни расчёта на человека нет', () => {
    const result = toursStructured('ID95: Халактырский пляж', new Map([
      ['95', entry({ price: { amount: 15000, unit: 'per_tour', each: 3000 }, card: { seats: 5 } })],
    ]), BASE);
    expect(result.tours[0]!.price).toEqual({ amount: 15000, unit: 'per_tour' });
    for (const key of ['seats', 'per_person_estimate', 'max_participants', 'group_size']) {
      expect(result.tours[0]).not.toHaveProperty(key);
      expect(result.tours[0]!.price).not.toHaveProperty(key);
    }
    const item = TOURS_OUTPUT_SCHEMA.properties.tours.items;
    expect(Object.keys(item.properties)).not.toContain('seats');
    expect(Object.keys(item.properties.price.properties)).not.toContain('per_person_estimate');
    expect(conforms({ text: '…', ...result }, TOURS_OUTPUT_SCHEMA as unknown as Record<string, unknown>)).toEqual([]);
  });
});
describe('tools/list', () => {
  it('get_tours объявляет схему ответа с текстом и турами', () => {
    const t = PUBLIC_MCP_TOOLS.find((x) => x.name === 'get_tours')!;
    const schema = t.outputSchema as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required).toEqual(['text', 'tours']);
    expect(Object.keys(schema.properties)).toEqual(['text', 'tours']);
  });
});
