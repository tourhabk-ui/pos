// @vitest-environment node
/**
 * Лишний вес в браузерном коде (30.12).
 *
 * Карточки тура и маршрута ради имён и сезонов рыб везли полные разборы видов
 * (109 КБ), карточка места ради одного заголовка — поисковые тексты всех мест,
 * карточка маршрута и календарь — форму брони, которая нужна после нажатия.
 * Тексты посадочных держит соседний сторож, код главной — шаг CI
 * scripts/check-foreign-chunks.mjs.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const src = new Map<string, string>();
const read = (f: string) => { if (!src.has(f)) src.set(f, readFileSync(f, 'utf-8')); return src.get(f)!; };
const isClient = (f: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use client['"]/.test(read(f));

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) files(join(dir, e.name), out);
    else if (/\.tsx?$/.test(e.name)) out.push(join(ROOT, dir, e.name));
  }
  return out;
}

/** Наши файлы, подключённые обычным импортом. Импорты одних типов стираются, `import()` грузится по нажатию. */
function importsOf(file: string): string[] {
  const out: string[] = [];
  for (const m of read(file).matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:([^'"]*?)\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
    const names = /^\s*\{([^}]*)\}\s*$/.exec(m[1] ?? '')?.[1];
    if (names?.split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type '))) continue;
    const spec = m[2]!;
    if (!/^(@\/|\.)/.test(spec)) continue;
    const base = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : resolve(dirname(file), spec);
    const hit = [`${base}.ts`, `${base}.tsx`, base, join(base, 'index.ts'), join(base, 'index.tsx')]
      .find((c) => existsSync(c) && statSync(c).isFile());
    if (hit && /\.tsx?$/.test(hit)) out.push(hit);
  }
  return out;
}

/** Всё, до чего доходит импорт от этих файлов: файл → кто его подключил. */
function reach(starts: string[]): Map<string, string | null> {
  const from = new Map<string, string | null>(starts.map((f) => [f, null]));
  for (const f of from.keys()) for (const n of importsOf(f)) if (!from.has(n)) from.set(n, f);
  return from;
}

describe('браузеру не едет лишнее', () => {
  it('разборы видов рыб и поисковые тексты мест недостижимы из файлов с «use client»', () => {
    const clients = ['app', 'components', 'lib', 'hooks'].flatMap((d) => files(d)).filter(isClient);
    expect(clients.length).toBeGreaterThan(50);
    const from = reach(clients);
    expect([...from.keys()].map((f) => relative(ROOT, f))).toContain('lib/fish/species-index.ts');
    const bad: string[] = [];
    for (const heavy of ['lib/fish-species.ts', 'lib/seo/place-search-meta.ts']) {
      expect(existsSync(join(ROOT, heavy)), heavy).toBe(true);
      const chain: string[] = [];
      for (let x: string | null = join(ROOT, heavy); x && from.has(x); x = from.get(x) ?? null) chain.unshift(relative(ROOT, x));
      if (chain.length) bad.push(chain.join(' → '));
    }
    expect(bad).toEqual([]);
  });

  it('форма брони на карточке маршрута и в календаре — только по нажатию', () => {
    for (const page of ['app/routes/[id]/_RouteDetailClient.tsx', 'app/calendar/_CalendarClient.tsx']) {
      const got = [...reach([join(ROOT, page)]).keys()].map((f) => relative(ROOT, f));
      expect(got, page).toContain('components/booking/TourPaymentModal.tsx');
      expect(got, page).not.toContain('components/marketplace/BookingFormClient.tsx');
    }
  });
});
