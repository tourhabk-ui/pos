/**
 * README не называет число инструментов MCP.
 *
 * Внешняя проверка MCP 26.09: README говорил «13 инструментов», а сервер
 * отдавал 14 — число в прозе устарело молча. Сторож требовал, чтобы число
 * совпадало с реестром, и каждый новый инструмент (05.12 — табло аэропорта)
 * ломал его ради правки одной цифры. Слово владельца (05.12): число
 * инструментов нигде не называть — ни в текстах, ни в README. Теперь сторож
 * держит обратное: числа нет; состав README называет словами, а точный
 * список — страница /mcp и tools/list.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { toolCountClaims } from '@/lib/mcp/sister-repos';

describe('README: число инструментов MCP', () => {
  it('не называется — состав словами, список на /mcp', () => {
    const readme = readFileSync('README.md', 'utf-8');
    const section = readme.slice(readme.indexOf('MCP-сервер'));
    expect(toolCountClaims(section.slice(0, 3000))).toEqual([]);
    expect(section).toMatch(/табло аэропорта Елизово/);
  });
});
