/**
 * Миграция 1526: сноска /articles/zima без слова «цены».
 * Повторный прогон ничего не меняет.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, '../../migrations');
const sql = readFileSync(join(dir, '1526_zima_footnote_no_prices.sql'), 'utf8');

const dollar = (name: string) => {
  const m = sql.match(new RegExp(`\\$${name}\\$([\\s\\S]*?)\\$${name}\\$`));
  if (!m) throw new Error(`нет блока $${name}$`);
  return m[1];
};

const OLD = '*Цены и даты — по каталогу Ведара на 20 ноября 2026 года.*';
const NEXT = '*Дата среза каталога Ведара — 20 ноября 2026 года.*';

describe('миграция 1526: сноска zima без «цены»', () => {
  it('номер 1526 свободен в этом репозитории: нет второй 1526, нет 1525 в этой ветке', () => {
    const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f));
    expect(files.filter((f) => f.startsWith('1526_'))).toEqual(['1526_zima_footnote_no_prices.sql']);
    expect(files.some((f) => f.startsWith('1525_'))).toBe(false);
  });

  it('меняет только статью zima и только пока в теле есть старая сноска', () => {
    expect(sql).toContain("WHERE slug = 'zima'");
    expect(sql).toContain(`AND body LIKE '%${OLD}%'`);
    expect(dollar('old')).toBe(OLD);
    expect(dollar('new')).toBe(NEXT);
  });

  it('новая сноска без слова «цен» и без ₽; повторная замена — пустая операция', () => {
    expect(NEXT).not.toMatch(/цен|₽|руб/i);
    expect(NEXT).toContain('20 ноября 2026 года');
    const once = OLD.split(OLD).join(NEXT);
    expect(once).toBe(NEXT);
    const twice = once.split(OLD).join(NEXT);
    expect(twice).toBe(NEXT);
    expect(twice).not.toContain(OLD);
  });
});
