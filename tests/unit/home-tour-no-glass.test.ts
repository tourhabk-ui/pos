/**
 * На главной и карточке тура нет fx-glass / backdrop-filter.
 * Слово владельца 04.12.2026 19:49 PST через Эскиза: «Убрать размытие
 * на главной и турах». SOS и 112 (EmergencyAction) в эти файлы не входят
 * и не менялись. Класс .fx-glass в globals.css остаётся для карты, поля,
 * планировщика и подготовки.
 *
 * Контраст подложки #003580: белый 11.53:1, приглушённый
 * rgba(255,255,255,0.82) — 8.22:1 (порог AA 4.5:1).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

const PAGES = [
  'components/homepage/desk/DeskHero.tsx',
  'components/homepage/desk/DeskTours.tsx',
  'app/_home/_HomeV8Client.tsx',
  'app/catalog/tours/[id]/_TourDetailClient.tsx',
  'components/shared/KuzmichActions.tsx',
] as const;

describe('главная и карточка тура без размытия', () => {
  it.each(PAGES)('%s: нет backdrop-filter / backdrop-blur / fx-glass', (f) => {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/backdrop-filter|backdrop-blur|-webkit-backdrop-filter/);
    expect(src).not.toMatch(/\bfx-glass\b/);
  });

  it('подложка .fx-solid-on-photo непрозрачная, без blur, с контрастом AA', () => {
    const css = read('app/globals.css');
    const block = /\.fx-solid-on-photo\s*\{[^}]+\}/.exec(css)?.[0] ?? '';
    expect(block).toMatch(/background:\s*#003580/);
    expect(block).toMatch(/--glass-fg:\s*#ffffff/);
    expect(block).not.toMatch(/backdrop-filter/);
  });
});
