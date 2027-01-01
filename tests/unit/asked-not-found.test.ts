/**
 * Сводка «Спрашивали — не нашли» (#5019): склейка, граница ПД, порядок и
 * слова третьего состояния. Счёт на базе — tests/integration/asked-not-found.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  askedNotFoundLines, gapKey, gapValueShown, summarizeAskedNotFound, GAP_ACTION_WORDS,
  type AskedNotFoundRow,
} from '@/lib/analytics/asked-not-found';

let seq = 0;
/** Строка журнала: `askers` разных спрашивающих, вызовы поровну между ними (остаток — первому). */
const rowsOf = (tool: string, arg_value: string, askers = 1, calls = askers): AskedNotFoundRow[] =>
  Array.from({ length: askers }, (_, i) => ({
    tool, arg_key: 'name', arg_value, caller_hash: `h${seq++}`, day: '2027-01-01',
    calls: Math.floor(calls / askers) + (i === 0 ? calls % askers : 0),
  }));

describe('склейка и фильтры', () => {
  it('регистр, ё/е, пробелы и кавычки по краям — один запрос', () => {
    expect(gapKey('  «Сёрфинг»  ')).toBe(gapKey('серфинг'));
    const s = summarizeAskedNotFound([...rowsOf('get_tours', 'Сёрфинг', 2, 3), ...rowsOf('get_tours', 'серфинг ', 1, 1)]);
    expect(s.items).toEqual([{ value: 'Сёрфинг', action: 'tour_kind', askers: 3, calls: 4 }]);
  });

  it('один спрашивающий в разных написаниях — один, а не два', () => {
    const one = { tool: 'get_tours', arg_key: 'activity_type', caller_hash: 'a1', day: '2027-01-01', calls: 1 };
    const s = summarizeAskedNotFound([{ ...one, arg_value: 'дайвинг' }, { ...one, arg_value: 'Дайвинг' }]);
    expect(s.items[0]).toMatchObject({ askers: 1, calls: 2 });
  });

  it('одно слово у разных инструментов — разные пробелы', () => {
    const s = summarizeAskedNotFound([...rowsOf('get_tours', 'Ключи'), ...rowsOf('get_place_info', 'Ключи')]);
    expect(s.items.map((i) => i.action).sort()).toEqual(['place', 'tour_kind']);
  });

  it('телефон, почта, скрытое и слишком короткое в сводку не идут', () => {
    for (const v of ['+7 914 123-45-67', 'me@example.com', '[скрыто]', 'ок', '  ']) {
      expect(gapValueShown(v), v).toBe(false);
    }
    expect(gapValueShown('Озеро Дальнее')).toBe(true);
    expect(summarizeAskedNotFound(rowsOf('search', 'me@example.com', 9)).total).toBe(0);
  });

  it('инструмент вне списка не даёт строки: пустоту у него не различаем', () => {
    expect(summarizeAskedNotFound(rowsOf('get_weather', 'Паратунка', 5)).total).toBe(0);
  });

  it('порядок: спрашивающие, затем вызовы, затем алфавит; хвост — числом', () => {
    const s = summarizeAskedNotFound([
      ...rowsOf('get_tours', 'бета', 1, 1), ...rowsOf('get_tours', 'альфа', 1, 1), ...rowsOf('get_tours', 'много', 2, 2),
      ...rowsOf('get_tours', 'вызовы', 1, 9),
    ], 3);
    expect(s.items.map((i) => i.value)).toEqual(['много', 'вызовы', 'альфа']);
    expect(s.total).toBe(4);
    expect(askedNotFoundLines(s, 'не прочитано').at(-1)).toBe('и ещё 1');
  });
});

describe('строки дайджеста', () => {
  it('журнал не прочитался — так и сказано, а не «пробелов нет»', () => {
    const [line] = askedNotFoundLines(null, 'не прочитано');
    expect(line).toMatch(/не прочитано$/);
    expect(askedNotFoundLines({ total: 0, items: [] }, 'не прочитано')[0]).toMatch(/пустых ответов не было$/);
  });

  it('строка называет запрос, спрашивающих, вызовы и что делать', () => {
    const lines = askedNotFoundLines(summarizeAskedNotFound(rowsOf('get_place_info', 'Озеро Дальнее', 2, 5)), 'не прочитано');
    expect(lines[1]).toBe(`1. «Озеро Дальнее» — 2 спраш., 5 выз.; ${GAP_ACTION_WORDS.place}`);
    expect(lines[0]).toMatch(/спрашивающих считаем по суткам/);
  });
});
