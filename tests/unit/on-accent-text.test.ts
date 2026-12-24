/**
 * Запрет: цвет текста страницы на сплошной заливке --accent (слово владельца
 * 23.12: «исправь»). В светлой теме это почти чёрные буквы на тёмно-бирюзовом.
 * Для подписи на акценте есть токен --on-accent (app/globals.css): белый в
 * светлой теме, тёмный в тёмной.
 *
 * Пара ищется внутри одной строки классов или одного объекта style; пару,
 * собранную из разных строк, запрет не увидит.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
/** Осталось в настройках админки; список только сокращается. */
const KNOWN = ['components/admin/Settings/EmailTemplatesManager.tsx', 'components/admin/Settings/SystemSettings.tsx'];

const FILL = /(?<![\w:-])bg-\[var\(--accent\)\](?![\w/])/;
const PAGE_TEXT = /(?<![\w:-])text-\[var\(--text-primary\)\]/;

function darkOnAccent(src: string): boolean {
  // Отрезок без кавычек: ветки тернарника в шаблонной строке — разные отрезки.
  const classes = src.split(/["'`]/);
  const styles = src.match(/\{[^{}]*\}/g) ?? [];
  return classes.some((c) => FILL.test(c) && PAGE_TEXT.test(c))
    || styles.some((s) => /background(?:Color)?:\s*'var\(--accent\)'/.test(s) && /(?<!\w)color:\s*'var\(--text-primary\)'/.test(s));
}

function tsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? tsx(p) : e.name.endsWith('.tsx') ? [p] : [];
  });
}

describe('подпись на заливке --accent', () => {
  it('правило узнаёт пару и не путает её с наведением и прозрачной заливкой', () => {
    expect(darkOnAccent('<b className="p-2 bg-[var(--accent)] text-[var(--text-primary)]">')).toBe(true);
    expect(darkOnAccent("style={{ background: 'var(--accent)', color: 'var(--text-primary)' }}")).toBe(true);
    expect(darkOnAccent('<b className="bg-[var(--accent)] text-[var(--on-accent)]">')).toBe(false);
    expect(darkOnAccent('<b className="hover:bg-[var(--accent)] text-[var(--text-primary)]">')).toBe(false);
    expect(darkOnAccent('<b className="bg-[var(--accent)]/15 text-[var(--text-primary)]">')).toBe(false);
  });

  it('в app/ и components/ такой пары нет, кроме названного остатка', () => {
    const files = [...tsx(join(ROOT, 'app')), ...tsx(join(ROOT, 'components'))];
    expect(files.length).toBeGreaterThan(300);
    const bad = files.filter((f) => darkOnAccent(readFileSync(f, 'utf-8'))).map((f) => relative(ROOT, f)).sort();
    expect(bad).toEqual(KNOWN);
  });
});
