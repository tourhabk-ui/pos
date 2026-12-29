/**
 * Календарь туров не сравнивается с `CURRENT_DATE`: это день сессии базы, а не
 * Камчатки (30.12). Запрет по тексту; поведение — на настоящей базе,
 * `tests/integration/live-seats-kamchatka-today.pg.test.ts`. Там же судятся
 * представления базы: их определение живёт не в `app/` и `lib/`.
 */
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { repoCodeFiles } from '../helpers/repo-code';

const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--).*$/gm, '');
const BAN = /\bdate\s*(?:<=|>=|<|>|=|BETWEEN)\s*CURRENT_DATE/i;

describe('дата календаря туров — по Камчатке', () => {
  const readers = repoCodeFiles()
    .filter((f) => /(^|\/)(app|lib)\//.test(f))
    .map((f) => ({ f, code: noComments(readFileSync(f, 'utf8')) }))
    .filter(({ code }) => /\btour_availability\b/.test(code) || /date_series/.test(code));

  it('читатели календаря найдены — пустой обход не успех', () => {
    expect(readers.length).toBeGreaterThan(20);
  });

  it('ни один не берёт «сегодня» у базы', () => {
    expect(readers.filter(({ code }) => BAN.test(code)).map(({ f }) => f)).toEqual([]);
  });
});
