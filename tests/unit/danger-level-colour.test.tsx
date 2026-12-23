// @vitest-environment jsdom
/**
 * Цвет уровня опасности не зависит от фирменного акцента.
 *
 * Повод — снимки владельца с десктопа 23.12: у Шивелуча код «оранж.», а точка
 * рядом синяя; на радаре «опасно» тоже синее. Уровень брал `--accent`, пока
 * акцент был оранжевым; палитру сменили — и цвет опасности сменился вместе с
 * кнопками. У уровня теперь свой токен `--level-high`.
 *
 * Судится отрисованное (какой токен у точки) и сам цвет токена (оттенок
 * оранжевый в каждой теме), плюс запрет: шкала опасности не берёт акцент.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { DeskVolcanoBoard } from '@/components/homepage/desk/DeskVolcanoBoard';
import { ACC_META } from '@/lib/services/safety/kvert-vona';

afterEach(cleanup);

const CSS = readFileSync('app/globals.css', 'utf-8');

function levelHigh(selector: string): string {
  const at = CSS.indexOf(`${selector}`);
  const body = CSS.slice(at, CSS.indexOf('\n}', at));
  const m = body.match(/--level-high:\s*(#[0-9A-Fa-f]{6})/);
  if (!m) throw new Error(`нет --level-high в блоке ${selector}`);
  return m[1];
}

/** Оттенок в градусах: 0 — красный, 30 — оранжевый, 60 — жёлтый, 240 — синий. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return NaN;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe('цвет «высокого» уровня опасности', () => {
  for (const sel of [':root[data-theme="dark"]', ':root[data-theme="light"]', ':root:not([data-theme])']) {
    it(`оранжевый: ${sel}`, () => {
      const h = hue(levelHigh(sel));
      expect(h).toBeGreaterThanOrEqual(12);
      expect(h).toBeLessThanOrEqual(40);
    });
  }

  it('табло вулканов: у оранжевого кода — токен уровня, панель тёмная целиком', () => {
    const { container } = render(
      <DeskVolcanoBoard
        volcanoes={{
          sources: '', complete: true, more: 0,
          items: [{ name: 'Шивелуч', ash: 'оранжевый', ashKm: 12, tremor: 'жёлтый', level: 'orange', ashCode: 'orange', tremorCode: 'yellow' }],
        }}
      />,
    );
    const dot = (word: string) => screen.getByText(word).querySelector<HTMLElement>('[aria-hidden]')?.style.background;
    expect(dot('оранж.')).toBe('var(--level-high)');
    expect(dot('жёлтый')).toBe('var(--warning)');
    expect(container.querySelector('.fx-dark-panel')?.getAttribute('data-theme')).toBe('dark');
  });

  it('авиационный код KVERT: оранжевый — токен уровня, у каждого кода свой цвет', () => {
    expect(ACC_META.orange.token).toBe('var(--level-high)');
    const tokens = Object.values(ACC_META).map((m) => m.token);
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it('шкала опасности не берёт --accent', () => {
    const files = execSync("git ls-files 'app/*.ts' 'app/*.tsx' 'components/*.ts' 'components/*.tsx' 'lib/*.ts'", { encoding: 'utf-8' })
      .split('\n').filter(Boolean);
    expect(files.length).toBeGreaterThan(500);
    const scale = /\b(orange|high|hard|danger)\s*:\s*(\{[^}\n]*)?['"]var\(--accent\)/;
    const bad = files.filter((f) => scale.test(readFileSync(f, 'utf-8')));
    expect(bad).toEqual([]);
  });

  /* Шкала с числовым ключом (лавинная опасность 4) и `return` в функции цвета
     магнитуды прежнему правилу не видны (ревью #4510). Признак шкалы здесь —
     соседство: рядом стоят и --warning, и --danger. Только экраны обстановки:
     в админке те же три цвета означают статус задачи, а не опасность. */
  it('экраны обстановки: между «внимание» и «критично» нет --accent', () => {
    const files = execSync(
      "git ls-files app/safety app/hub/safety app/svodka app/park components/safety components/homepage/desk components/weather components/places lib/services/safety",
      { encoding: 'utf-8' },
    ).split('\n').filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(30);
    const bad: string[] = [];
    for (const f of files) {
      const lines = readFileSync(f, 'utf-8').split('\n');
      lines.forEach((line, i) => {
        if (!/['"(\s]var\(--accent\)/.test(line) || /-\[var\(--accent\)/.test(line)) return;
        const around = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
        if (around.includes('var(--warning)') && around.includes('var(--danger)')) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
