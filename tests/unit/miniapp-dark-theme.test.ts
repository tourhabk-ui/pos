/**
 * 22.12: тёмная тема /m — голубой акцент «Глубокого фьорда» #7DB3D5 вместо
 * рыжего #E8734A; SOS · 112 — белая кнопка с чистым красным #DC2626.
 * Светлая тема не меняется.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(process.cwd(), 'app/m/miniapp.css'), 'utf-8');
const dark = css.slice(css.indexOf('.vm[data-vm-theme="dark"]')).match(/^\.vm\[data-vm-theme="dark"\] \{([\s\S]*?)\n\}/)?.[1] ?? '';
const light = css.match(/^\.vm \{([\s\S]*?)\n\}/m)?.[1] ?? '';

describe('22.12: тёмная тема мини-приложения /m', () => {
  it('акцент тёмной темы — #7DB3D5, рыжего #E8734A в тёмном блоке нет', () => {
    expect(dark).toMatch(/--vm-ac:\s*#7DB3D5/i);
    expect(dark).toMatch(/--vm-onac:\s*#0D1117/i);
    expect(dark).not.toMatch(/#E8734A/i);
  });

  it('SOS · 112 в тёмной теме — белый фон и чистый красный #DC2626', () => {
    expect(dark).toMatch(/--vm-sos:\s*#DC2626/i);
    expect(dark).toMatch(/--vm-sos-bg:\s*#FFFFFF/i);
  });

  it('светлая тема /m — палитра «Океан» (23.12)', () => {
    expect(light).toMatch(/--vm-bg:\s*#F7F6F3/i);
    expect(light).toMatch(/--vm-ac:\s*#0B6478/i);
    expect(light).toMatch(/--vm-sos:\s*#B91C1C/i);
  });
});
