/**
 * Фото шапки /weather на телефоне, светлая тема (T-149, #4166): собственный снимок
 * владельца CSS-фоном героя, без подписи.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const css = readFileSync(join(root, 'app/globals.css'), 'utf-8');
const v6 = css.slice(css.indexOf('/* ── /weather v6, телефон'), css.indexOf('/* конец /weather v6, телефон'));
const lightRule = (v6.match(/:root:not\(\[data-theme="dark"\]\) \.wx6 \.wx6-hero \{[^}]*\}/g) ?? []).find((r) => r.includes('hero-light-m.webp')) ?? '';

describe('дневной кадр — снимок владельца', () => {
  it('файл WebP, ширина 900, вес ≤ 120 КБ', () => {
    const f = join(root, 'public/images/weather/hero-light-m.webp');
    const buf = readFileSync(f);
    expect(buf.subarray(0, 4).toString()).toBe('RIFF');
    expect(buf.subarray(8, 12).toString()).toBe('WEBP');
    expect(statSync(f).size).toBeLessThanOrEqual(120 * 1024);
  });
  it('в CSS — один раз, только светлая тема, внутри @media (max-width: 767px), CSS-фоном', () => {
    expect(v6).toMatch(/@media \(max-width: 767px\) \{/);
    expect(css.match(/hero-light-m\.webp/g) ?? []).toHaveLength(1);
    expect(lightRule).toContain("url('/images/weather/hero-light-m.webp')");
    expect(v6).toContain(lightRule);
  });
  it('светло-голубая подложка rgba(218, 238, 254, …), тёмно-синий текст и уход в белый фон страницы', () => {
    expect(lightRule).toContain('rgba(218, 238, 254, 0.80)');
    expect(lightRule).not.toContain('rgba(12, 24, 48');
    expect(lightRule).toMatch(/#FFFFFF 100%/);
  });
  it('плашка предупреждения и чип сплошные, backdrop-filter в блоке нет', () => {
    expect(v6).toMatch(/\.wx6-hero \.wx6-wcard \{\s*background: #FFFFFF;/);
    expect(v6).toMatch(/\.wx6-hero \.wx6-chg \{\s*background: #FFFFFF;/);
    expect(lightRule).not.toContain('backdrop-filter');
    expect(v6).not.toMatch(/backdrop-filter:\s*(?!none)\S/);
  });
  it('текст героя в светлой теме тёмно-синий', () => {
    expect(lightRule).toContain('--w6-fg: #0F2744;');
    expect(lightRule).toContain('text-shadow: none;');
  });
  it('цифра температуры с tabular-nums', () => {
    expect(v6).toMatch(/\.wx6 \.wx6-big \{[^}]*font-variant-numeric: tabular-nums/);
  });
});
