/**
 * Правые кнопки героя мобильной главной (поделиться, фильтры, MAX, Кузьмич).
 * До 21.12 — круги #003580 с белой обводкой 2px (после #4144 заливка терялась
 * на тёмном фото). Владелец 21.12: «убрать подложки у иконок на шапке» —
 * подложки сняты, значки остаются белыми/фирменными, а читаемость на фото
 * держит drop-shadow. Зона нажатия 40×40 px сохранена.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('app/_home/_HomeV8Client.tsx', 'utf-8');
const rule = (name: string) => {
  const m = src.match(new RegExp(String.raw`\.v7 \.${name}\{[^}]+\}`));
  return m?.[0] ?? '';
};

describe('кнопки героя главной: без подложек, со тенью на фото (владелец 21.12)', () => {
  it.each(['hero-share', 'hero-chat'])('%s: прозрачный фон, без обводки и тени-плашки, тень значка', (name) => {
    const css = rule(name);
    expect(css).toMatch(/background:transparent/);
    expect(css).toMatch(/border:none/);
    expect(css).toMatch(/box-shadow:none/);
    expect(css).toMatch(/filter:drop-shadow\(0 1px 4px rgba\(0,0,0,\.65\)\)/);
    expect(css).toMatch(/width:40px;height:40px/);
    expect(css).not.toMatch(/#003580|border:2px solid #fff|backdrop-filter:(?!none)/);
  });

  it('наведение и нажатие — лёгкая подсветка без тяжёлой плашки', () => {
    expect(src).toMatch(/\.v7 \.hero-share:hover,\.v7 \.hero-share:active\{opacity:\.85;background:rgba\(255,255,255,\.12\)\}/);
    expect(src).toMatch(/\.v7 \.hero-chat:hover,\.v7 \.hero-chat:active\{opacity:\.85;background:rgba\(255,255,255,\.12\)\}/);
  });
});
