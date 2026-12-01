/**
 * Миграция 1523: /articles/zima без цены в title, description и первом абзаце.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(join(__dirname, '../../migrations/1523_zima_no_prices.sql'), 'utf8');

const dollar = (name: string) => {
  const m = sql.match(new RegExp(`\\$${name}\\$([\\s\\S]*?)\\$${name}\\$`));
  if (!m) throw new Error(`нет блока $${name}$`);
  return m[1];
};

describe('миграция 1523: /articles/zima без цен в сниппете и лиде', () => {
  it('меняет только статью zima и только один раз', () => {
    expect(sql).toContain("WHERE slug = 'zima'");
    expect(sql).toContain("AND meta_title = $md$Зима на Камчатке: что делать и сколько стоит$md$");
    expect(sql).toContain("AND body LIKE '%Снегоходные туры стоят от 10 000 ₽ и идут с ноября по апрель [3].%'");
  });

  it('title и description без «сколько стоит» и формулировок про цену', () => {
    const newTitle = sql.match(/meta_title\s+=\s+\$md\$([\s\S]*?)\$md\$/)?.[1] ?? '';
    const newDesc = sql.match(/meta_description\s+=\s+\$md\$([\s\S]*?)\$md\$/)?.[1] ?? '';
    expect(newTitle).toBe('Зима на Камчатке: что делать');
    expect(newDesc).toContain('Сезоны и риски погоды.');
    expect(newTitle).not.toMatch(/сколько стоит|цен[аыу]|стоим|₽|руб|2027|лучш/i);
    expect(newDesc).not.toMatch(/сколько стоит|цен[аыу]|стоим|₽|руб|2027|лучш/i);
  });

  it('в первом абзаце нет «от 10 000 ₽», сезон сохранён, цена отсылает к карточкам', () => {
    const next = dollar('new');
    expect(next).toBe('Снегоходные туры идут с ноября по апрель; цены — в карточках туров [3].');
    expect(next).not.toMatch(/10\s*000|₽|руб/);
    expect(dollar('old')).toContain('от 10 000 ₽');
  });
});
