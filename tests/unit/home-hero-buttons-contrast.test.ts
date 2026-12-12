/**
 * Правые круглые кнопки героя мобильной главной (поделиться, Telegram, MAX,
 * Кузьмич): после #4144 заливка #003580 терялась на тёмном фото. Сплошная
 * заливка без стекла и blur, белая обводка 2px и лёгкая тень. Контраст
 * белого значка/обводки с тёмным фото и с заливкой — не ниже 3:1.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/_home/_HomeV8Client.tsx', 'utf-8');
const rule = (name: string) => {
  const m = src.match(new RegExp(String.raw`\.v7 \.${name}\{[^}]+\}`));
  return m?.[0] ?? '';
};

function lum(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('кнопки героя главной: обводка и контраст', () => {
  it.each(['hero-share', 'hero-chat'])('%s: сплошная заливка, белая обводка 2px, тень, без blur', (name) => {
    const css = rule(name);
    expect(css).toMatch(/background:#003580/);
    expect(css).toMatch(/border:2px solid #fff/);
    expect(css).toMatch(/box-shadow:/);
    expect(css).not.toMatch(/backdrop-filter|blur\(/);
  });

  it('белый значок и обводка держат ≥3:1 к заливке и к тёмному фото героя', () => {
    expect(contrast('ffffff', '003580')).toBeGreaterThanOrEqual(3);
    // типичный тёмный кадр справа на герое (ночь / склон)
    expect(contrast('ffffff', '0a1528')).toBeGreaterThanOrEqual(3);
    expect(contrast('ffffff', '1a2740')).toBeGreaterThanOrEqual(3);
  });
});
