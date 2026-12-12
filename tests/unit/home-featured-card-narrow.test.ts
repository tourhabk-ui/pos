/**
 * Первая карточка туров десктопного дерева главной (Featured в DeskTours)
 * на ширине 390 px не режет название и цену.
 *
 * Слово владельца 04.12.2026 19:49 PST через Эскиза:
 * «Починить обрезанную карточку на главной».
 * Строки туров под ней (Row / TransferRow / StayRow) не меняют раскладку.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(process.cwd(), 'components/homepage/desk/DeskTours.tsx'), 'utf-8');
const featured = src.slice(src.indexOf('function Featured'), src.indexOf('function Row'));
const rows = src.slice(src.indexOf('function Row'));

describe('Featured на узкой ширине: название и цена целиком', () => {
  it('до md карточка в одну колонку, высота по содержимому', () => {
    expect(featured).toMatch(/grid grid-cols-1 /);
    expect(featured).toMatch(/md:grid-cols-2/);
    expect(featured).toMatch(/md:min-h-\[400px\]/);
    expect(featured).not.toMatch(/(?<![\w-])h-\[400px\]/);
  });

  it('заголовок не режется line-clamp и переносит длинные слова', () => {
    expect(featured).toMatch(/<h3 className="[^"]*break-words/);
    expect(featured).not.toMatch(/<h3 className="[^"]*line-clamp/);
  });

  it('цена переносится целиком, класс nowrap на ней не стоит', () => {
    const price = featured.match(/f\.price\s*\n\s*\? <span className="([^"]+)"/)?.[1] ?? '';
    expect(price).toContain('[overflow-wrap:anywhere]');
    expect(price).not.toContain('whitespace-nowrap');
    expect(price).toContain('min-w-0');
  });

  it('раскладка строк под карточкой не меняется', () => {
    expect(rows).toMatch(/function Row[\s\S]*grid-cols-\[96px_minmax\(0,1fr\)\]/);
    expect(rows).toMatch(/function TransferRow[\s\S]*grid-cols-\[96px_minmax\(0,1fr\)\]/);
    expect(rows).toMatch(/function StayRow[\s\S]*grid-cols-\[96px_minmax\(0,1fr\)\]/);
  });
});
