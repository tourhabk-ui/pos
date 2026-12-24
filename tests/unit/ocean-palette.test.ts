import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { WIDGET_DEFAULT_ACCENT } from '@/lib/embed/widget-style';

/**
 * Палитра светлой темы «Океан» (слово владельца 23.12.2026 «1 океан»).
 * Копии вне токенов (манифест, экран ошибки, мини-приложение, виджет) обязаны
 * совпадать с ней: прежняя палитра жила в трёх вариантах сразу.
 */
const read = (p: string) => readFileSync(p, 'utf8');
const css = read('app/globals.css');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const light = block(':root[data-theme="light"]');
const fallback = block(':root:not([data-theme])');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('палитра «Океан»', () => {
  it('тема без выбора — та же светлая', () => {
    expect(fallback).toEqual(light);
  });

  it.each(['--text-primary', '--text-secondary', '--text-muted', '--accent', '--warning', '--level-high', '--danger', '--success'])(
    '%s читается на фоне страницы и на карточке (4,5:1)',
    (token) => {
      expect(contrast(light[token], light['--bg-primary'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light[token], light['--bg-card'])).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each([
    ['--on-accent', '--accent'],
    ['--on-accent', '--accent-hover'],
    ['--on-accent', '--hero-cta-bg'],
    ['--on-header', '--header-bg'],
  ])('%s на %s — 4,5:1', (ink, surface) => {
    expect(contrast(light[ink], light[surface])).toBeGreaterThanOrEqual(4.5);
  });

  it('копии вне токенов совпадают с токенами', () => {
    const manifest = JSON.parse(read('public/manifest.json')) as { background_color: string; theme_color: string };
    expect(manifest.background_color).toBe(light['--bg-primary']);
    expect(manifest.theme_color).toBe(light['--header-bg']);
    expect(WIDGET_DEFAULT_ACCENT).toBe(light['--accent']);
    expect(read('public/widget/embed.js')).toContain(`: '${light['--accent']}'`);
    expect(read('app/global-error.tsx')).toContain(`--accent: ${light['--accent']};`);
    const mini = read('app/m/miniapp.css');
    expect(mini).toContain(`--vm-bg: ${light['--bg-primary']};`);
    expect(mini).toContain(`--vm-ac: ${light['--accent']};`);
    expect(mini).toContain(`--vm-hdr: ${light['--header-bg']};`);
  });

  it('запрет: цвета прежних палитр в коде не возвращаются', () => {
    const files = execFileSync('git', ['-c', 'color.ui=false', 'ls-files', 'app', 'components', 'lib', 'public'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\n')
      .filter((f) => /\.(tsx?|css|js|json)$/.test(f));
    expect(files.length).toBeGreaterThan(500);
    const old = /#(?:003580|00285F|002863|EEF4FF|006CE4|3A617E|0F1F2C|E9F4FB|D0E4F1)\b/i;
    // Кнопка SOS — защищённая зона: там цвет только в комментарии.
    const found = files.filter((f) => f !== 'components/shared/EmergencyAction.tsx' && old.test(read(f)));
    expect(found).toEqual([]);
  });

  it('плашка на --accent-muted не несёт текст акцентом: в тёмной теме это 4,42:1', () => {
    const files = [
      'app/planner/PlanRealismStrip.tsx',
      'app/planner/DayRegenerate.tsx',
      'app/planner/_PlannerClient.tsx',
      'components/trips/TripActions.tsx',
    ];
    const bad = files.flatMap((f) =>
      read(f).split('\n')
        .filter((l) => /(?<![:\w-])bg-\[var\(--accent-muted\)\]/.test(l) && /(?<![:\w-])text-\[var\(--accent\)\]/.test(l))
        .map((l) => `${f}: ${l.trim().slice(0, 120)}`));
    expect(bad).toEqual([]);
  });

  it('тёмная карточка — цвета шапки, подписи и ссылка на ней читаются', () => {
    const rule = (sel: string, prop: string) =>
      new RegExp(`\\${sel} \\{[^}]*?\\b${prop}: (#[0-9A-Fa-f]{6})`).exec(css)?.[1] ?? '';
    const panel = rule('.fx-dark-panel', 'background');
    expect(panel).toBe(light['--header-bg']);
    for (const sel of ['.fx-dark-muted', '.fx-dark-dim', '.fx-dark-ocean']) {
      expect(contrast(rule(sel, 'color'), panel), sel).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('главная не вкладывает ds-page: под гидом оставался пустой экран', () => {
    expect(read('app/page.tsx')).not.toMatch(/className=[^>]*\bds-page\b/);
  });
});
