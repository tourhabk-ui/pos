/**
 * Миграция 1524: /articles/zima без ₽ в теле, сниппете и лиде;
 * раздел с ценами туров заменён фразой со ссылкой на /catalog.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(join(__dirname, '../../migrations/1524_zima_no_prices.sql'), 'utf8');

const dollar = (name: string) => {
  const m = sql.match(new RegExp(`\\$${name}\\$([\\s\\S]*?)\\$${name}\\$`));
  if (!m) throw new Error(`нет блока $${name}$`);
  return m[1];
};

const pairs = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
  old: dollar(`o${i}`),
  next: dollar(`n${i}`),
}));

describe('миграция 1524: /articles/zima без ₽', () => {
  it('меняет только статью zima и только пока в теле есть ₽ или старый title', () => {
    expect(sql).toContain("WHERE slug = 'zima'");
    expect(sql).toContain("AND (body LIKE '%₽%' OR meta_title = $md$Зима на Камчатке: что делать и сколько стоит$md$)");
    expect(sql).toContain('## Сколько стоят снегоходные туры?');
  });

  it('title и description без «сколько стоит» и формулировок про цену', () => {
    const newTitle = sql.match(/meta_title\s+=\s+\$md\$([\s\S]*?)\$md\$/)?.[1] ?? '';
    const newDesc = sql.match(/meta_description\s+=\s+\$md\$([\s\S]*?)\$md\$/)?.[1] ?? '';
    expect(newTitle).toBe('Зима на Камчатке: что делать');
    expect(newDesc).toContain('Сезоны и риски погоды.');
    expect(newTitle).not.toMatch(/сколько стоит|цен[аыу]|стоим|₽|руб|2027|лучш/i);
    expect(newDesc).not.toMatch(/сколько стоит|цен[аыу]|стоим|₽|руб|2027|лучш/i);
  });

  it('в лиде нет «от 10 000 ₽», сезон сохранён', () => {
    expect(dollar('n1')).toBe('Снегоходные туры идут с ноября по апрель; цены — в карточках туров [3].');
    expect(dollar('n1')).not.toMatch(/10\s*000|₽|руб/);
    expect(dollar('o1')).toContain('от 10 000 ₽');
  });

  it('раздел с ценами заменён фразой со ссылкой на /catalog; факты про мыс не тронуты', () => {
    expect(dollar('n4')).toBe('Актуальные цены и даты — в [карточках туров](/catalog).\n\n');
    expect(dollar('o4')).toContain('## Сколько стоят снегоходные туры?');
    expect(dollar('o4')).toContain('от 10 000 до 15 000 ₽');
    expect(dollar('o4')).not.toContain('Мыс Маячный находится');
  });

  it('после замен в статье не остаётся ₽, фраза со ссылкой на месте', () => {
    const body = pairs.map((p) => p.old).join('\n\n') + '\n\nМыс Маячный находится в черте Петропавловска-Камчатского.\n';
    expect(body).toContain('₽');
    let next = body;
    for (const p of pairs) next = next.split(p.old).join(p.next);
    expect(next).toContain('Актуальные цены и даты — в [карточках туров](/catalog).');
    expect(next).toContain('Мыс Маячный находится в черте Петропавловска-Камчатского.');
    expect(next).not.toMatch(/₽/);
    for (const p of pairs) {
      expect(p.next, p.next).not.toMatch(/₽/);
    }
  });
});
