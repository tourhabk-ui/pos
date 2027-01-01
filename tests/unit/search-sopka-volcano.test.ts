// @vitest-environment node
/**
 * «Авачинская сопка» — это Вулкан Авачинский (01.01.2027). Поиск отвечал на неё
 * Сопкой Горячей: род весил как имя, а «сопка» вулканом не считалась.
 * Исполнение на настоящем PostgreSQL — tests/integration/mcp-search.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { isKindTerm, searchTerms, sopkaTerms } from '@/lib/search/query-words';

const kinds = (q: string) => searchTerms(q).map(isKindTerm);

describe('род и имя в запросе', () => {
  it.each([
    ['авачинская сопка', [false, true]],
    ['вулканы', [true]],
    ['долина гейзеров', [true, false]],
    ['Курильского озера', [false, true]],
    ['бухта Русская', [true, false]],
    ['volcano', [true]],
  ])('%s', (q, expected) => {
    expect(kinds(q)).toEqual(expected);
  });

  it.each(['озерновская', 'горелый', 'город', 'вулкашики', 'мысль', 'рекомендуем', 'острая', 'горячая'])('«%s» — не род', (w) => {
    expect(kinds(w)).toEqual([false]);
  });
});

describe('«сопка» как вулкан — только при имени', () => {
  it('при имени — да, в любом падеже; одна или с другим родом — нет', () => {
    expect(sopkaTerms(searchTerms('козельская сопка'))).toEqual([false, true]);
    expect(sopkaTerms(searchTerms('на Корякскую сопку'))).toEqual([false, true]);
    expect(sopkaTerms(searchTerms('сопка'))).toEqual([false]);
    expect(sopkaTerms(searchTerms('сопки и озера'))).toEqual([false, false]);
  });
});
