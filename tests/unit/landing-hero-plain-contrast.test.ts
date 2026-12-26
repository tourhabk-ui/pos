/**
 * Шапки посадочных без фото (26.12, след #4357).
 *
 * На /kamchatka-s-detmi, /chto-vzyat-s-soboj-na-kamchatku и других посадочных
 * с обычной plain-шапкой белые H1 и крошки лежали на светлом --bg-hover
 * (#EFEDE8): 1,17:1. Тёмный фон остался только у .landing-hero--short.
 * Здесь проверяется, что у любой .landing-hero--plain есть тёмный фон шапки,
 * а белый текст поверх него проходит WCAG AA (≥ 4,5:1) в светлой и тёмной теме.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CSS = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');

function rule(selector: string): string {
  const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g');
  const bodies = [...CSS.matchAll(re)].map((m) => m[1]);
  expect(bodies.length, selector).toBeGreaterThan(0);
  return bodies.join('\n');
}

function token(block: string, name: string): string {
  const m = block.match(new RegExp(name + ':\\s*(#[0-9A-Fa-f]{6})'));
  expect(m, name).not.toBeNull();
  return m![1];
}

function themeBlock(selector: string): string {
  const i = CSS.indexOf(selector);
  expect(i, selector).toBeGreaterThanOrEqual(0);
  return CSS.slice(i, CSS.indexOf('}', i));
}

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function over(fg: string, bg: string, alpha: number): string {
  const f = [1, 3, 5].map((i) => parseInt(fg.slice(i, i + 2), 16));
  const b = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return '#' + f.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');
}

const DARK_HEADER = /background:\s*linear-gradient\(135deg,\s*var\(--header-bg\)/;

describe('landing-hero--plain: белый заголовок и крошки читаются', () => {
  it('у обычной plain-шапки тот же тёмный фон шапки, что у --short', () => {
    expect(rule('.landing-hero--plain')).toMatch(DARK_HEADER);
    expect(rule('.landing-hero--plain.landing-hero--short')).toMatch(DARK_HEADER);
  });

  it('plain-шапка не остаётся на светлом --bg-hover', () => {
    expect(rule('.landing-hero--plain')).not.toMatch(/--bg-hover|--bg-secondary|--bg-primary/);
  });

  it('текст внутри шапки белый — и H1, и крошки', () => {
    expect(rule('.landing-hero-inner')).toMatch(/color:\s*#fff/);
    expect(rule('.landing-h1')).toMatch(/color:\s*#fff/);
    expect(rule('.landing-crumbs')).toMatch(/rgba\(255,\s*255,\s*255,\s*\.85\)/);
  });

  for (const [theme, selector] of [['светлая', ':root[data-theme="light"]'], ['тёмная', ':root[data-theme="dark"]']] as const) {
    it(`${theme} тема: H1 и крошки на --header-bg ≥ 4,5:1`, () => {
      const header = token(themeBlock(selector), '--header-bg');
      expect(contrast('#FFFFFF', header)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(over('#FFFFFF', header, 0.85), header)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('прежний светлый фон #EFEDE8 под белым текстом AA не проходит — регрессия видна', () => {
    expect(contrast('#FFFFFF', '#EFEDE8')).toBeLessThan(4.5);
  });

  it('шапка с фото не тронута: белый текст поверх тёмного градиента', () => {
    expect(rule('.landing-hero-scrim')).toMatch(/rgba\(0,\s*0,\s*0,\s*\.72\)/);
  });
});
