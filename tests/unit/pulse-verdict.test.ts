/**
 * Приговор замера (этап 2.1 плана самоулучшения, `lib/agents/pulse/verdict.ts`):
 * четыре исхода, парное число-сторож, тест малых чисел у событий.
 *
 * Таблица случаев судит поведение функции целиком. Каждая строка держит своё
 * правило: перестановка правил, другой уровень теста, верхний хвост вместо
 * нижнего, перевёрнутая пара или выброшенное правило краснеют здесь.
 */
import { describe, it, expect } from 'vitest';
import {
  EVENTS_WINDOW_DAYS,
  REASON_WORDS,
  VERDICT_ALPHA,
  VERDICT_WORDS,
  binomLowerTail,
  judgeChange,
  type AbsentWhy,
  type VerdictOutcome,
  type VerdictReason,
  type VerdictRule,
  type VerdictSide,
} from '@/lib/agents/pulse/verdict';

const E: VerdictRule = { measure: 'events' };
const CL: VerdictRule = { measure: 'census', guard: 'not_less' };
const CM: VerdictRule = { measure: 'census', guard: 'not_more' };
const B = '2026-11-23';
const A = '2026-11-30';
const m = (date: string, k: number, n: number | null): VerdictSide => ({ kind: 'measured', date, k, n });
const ab = (date: string, why: AbsentWhy, code: string | null = null): VerdictSide => ({ kind: 'absent', date, why, code });

type Row = [string, VerdictSide, VerdictSide, VerdictRule, VerdictOutcome, VerdictReason];

const CASES: Row[] = [
  // ── События: тест малых чисел при равном входе (p = 0,5) ────────────────
  ['5/40 → 0/40: P = 0,031', m(B, 5, 40), m(A, 0, 40), E, 'better', 'down_not_chance'],
  ['4/40 → 0/40: P = 0,0625 — рано', m(B, 4, 40), m(A, 0, 40), E, 'too_early', 'within_chance'],
  ['4/40 → 0/80: вход вырос вдвое, P = 0,012', m(B, 4, 40), m(A, 0, 80), E, 'better', 'down_not_chance'],
  ['8/40 → 2/40: P = 0,055 — рано', m(B, 8, 40), m(A, 2, 40), E, 'too_early', 'within_chance'],
  ['20/40 → 8/40: P = 0,018', m(B, 20, 40), m(A, 8, 40), E, 'better', 'down_not_chance'],
  ['9/100 → 4/112: P = 0,094 — рано', m(B, 9, 100), m(A, 4, 112), E, 'too_early', 'within_chance'],
  ['0/40 → 0/40', m(B, 0, 40), m(A, 0, 40), E, 'not_better', 'zero_to_zero'],
  ['9/100 → 9/112: не убыло', m(B, 9, 100), m(A, 9, 112), E, 'not_better', 'not_down'],
  ['3/40 → 1/35: вход просел', m(B, 3, 40), m(A, 1, 35), E, 'not_better', 'guard_worse'],
  ['5/40 → 0/0: на входе ноль сейчас', m(B, 5, 40), m(A, 0, 0), E, 'cannot_check', 'zero_input'],
  ['0/0 → 0/10: на входе ноль тогда', m(B, 0, 0), m(A, 0, 10), E, 'cannot_check', 'zero_input'],
  ['события ближе недели', m('2026-11-24', 5, 40), m(A, 0, 40), E, 'too_early', 'windows_overlap'],
  ['события ровно через неделю — судятся', m(B, 5, 40), m(A, 0, 40), E, 'better', 'down_not_chance'],
  // ── Перепись ────────────────────────────────────────────────────────────
  ['парки 9/40 → 7/40', m(B, 9, 40), m(A, 7, 40), CL, 'better', 'down'],
  ['парки 9/41 → 7/40: вариантов меньше', m(B, 9, 41), m(A, 7, 40), CL, 'not_better', 'guard_worse'],
  ['парки 9/40 → 7/41: вариантов больше — не беда', m(B, 9, 40), m(A, 7, 41), CL, 'better', 'down'],
  ['парки 7/40 → 7/40', m(B, 7, 40), m(A, 7, 40), CL, 'not_better', 'not_down'],
  ['перепись 1 → 0: малое число не «рано»', m(B, 1, 40), m(A, 0, 40), CL, 'better', 'down'],
  ['перепись ближе недели судится', m('2026-11-24', 9, 40), m(A, 7, 40), CL, 'better', 'down'],
  ['перепись 0/0 → 0/0: ноль входа не отказ', m(B, 0, 0), m(A, 0, 0), CL, 'not_better', 'zero_to_zero'],
  ['агенты 2(0) → 1(0)', m(B, 2, 0), m(A, 1, 0), CM, 'better', 'down'],
  ['агенты 2(0) → 1(1): один стал падать', m(B, 2, 0), m(A, 1, 1), CM, 'not_better', 'guard_worse'],
  ['агенты 2(1) → 1(0): падающих меньше', m(B, 2, 1), m(A, 1, 0), CM, 'better', 'down'],
  // ── Пара не прочитана ───────────────────────────────────────────────────
  ['убыло, пара сейчас не прочитана', m(B, 5, 40), m(A, 0, null), E, 'cannot_check', 'guard_unread'],
  ['убыло, пара тогда не прочитана', m(B, 9, null), m(A, 7, 40), CL, 'cannot_check', 'guard_unread'],
  ['выросло, пара не прочитана — «не лучше» без пары', m(B, 1, 40), m(A, 3, null), E, 'not_better', 'not_down'],
  // ── Отсутствие числа ────────────────────────────────────────────────────
  ['сейчас не прочитан, тогда память молода', ab(B, 'memory_young'), ab(A, 'not_read', '57014'), E, 'cannot_check', 'now_unread'],
  ['тогда не прочитан', ab(B, 'not_read', '57014'), m(A, 1, 40), CL, 'cannot_check', 'then_unread'],
  ['тогда снимка нет', ab(B, 'no_snapshot'), m(A, 1, 40), CL, 'cannot_check', 'no_snapshot'],
  ['тогда память не прочитана', ab(B, 'memory_unread', '42P01'), m(A, 1, 40), E, 'cannot_check', 'memory_unread'],
  ['тогда память молода', ab(B, 'memory_young'), m(A, 1, 40), E, 'too_early', 'memory_young'],
  ['тогда строки не было', ab(B, 'row_new'), m(A, 1, 40), CL, 'too_early', 'row_new'],
  ['тогда перепись без входа — не «не прочитан»', ab(B, 'not_read', 'no_rows'), m(A, 1, 40), CL, 'cannot_check', 'no_input'],
  ['сейчас перепись без входа', m(B, 1, 40), ab(A, 'not_read', 'no_rows'), CL, 'cannot_check', 'no_input'],
];

describe('judgeChange: таблица случаев', () => {
  for (const [name, before, after, rule, outcome, reason] of CASES) {
    it(name, () => {
      const v = judgeChange(before, after, rule);
      expect({ outcome: v.outcome, reason: v.reason }).toEqual({ outcome, reason });
    });
  }

  it('число событий называется только у теста событий', () => {
    expect(judgeChange(m(B, 20, 40), m(A, 8, 40), E).events).toBe(28);
    expect(judgeChange(m(B, 9, 40), m(A, 7, 40), CL).events).toBeNull();
    expect(judgeChange(m(B, 0, 40), m(A, 0, 40), E).events).toBeNull();
  });

  it('даты наоборот или одна дата — исключение: это ошибка вызывающего', () => {
    expect(() => judgeChange(m(A, 1, 1), m(B, 0, 1), CL)).toThrow(/наоборот/);
    expect(() => judgeChange(m(A, 1, 1), m(A, 0, 1), CL)).toThrow(/наоборот/);
  });

  it('у каждого исхода и каждой причины есть слова', () => {
    const outcomes: VerdictOutcome[] = ['better', 'not_better', 'too_early', 'cannot_check'];
    expect(Object.keys(VERDICT_WORDS).sort()).toEqual([...outcomes].sort());
    expect(VERDICT_WORDS).toEqual({
      better: 'лучше', not_better: 'не лучше', too_early: 'судить рано', cannot_check: 'не смог проверить',
    });
    const used = new Set(CASES.map((c) => c[5]));
    for (const r of used) expect(REASON_WORDS[r].trim().length, r).toBeGreaterThan(0);
    // Каждая причина достижима хотя бы одним случаем таблицы.
    expect([...used].sort()).toEqual(Object.keys(REASON_WORDS).sort());
  });
});

describe('уровень теста и хвост', () => {
  it('уровень — 0,05 (решение по умолчанию 1а), окно — 7 дней', () => {
    expect(VERDICT_ALPHA).toBe(0.05);
    expect(EVENTS_WINDOW_DAYS).toBe(7);
  });

  it('нижний хвост биномиального распределения: известные значения', () => {
    expect(binomLowerTail(0, 5, 0.5)).toBeCloseTo(0.03125, 10);
    expect(binomLowerTail(0, 4, 0.5)).toBeCloseTo(0.0625, 10);
    expect(binomLowerTail(2, 10, 0.5)).toBeCloseTo(56 / 1024, 10);
    expect(binomLowerTail(8, 28, 0.5)).toBeCloseTo(0.01785, 4);
    expect(binomLowerTail(5, 5, 0.3)).toBe(1);
    expect(binomLowerTail(-1, 5, 0.3)).toBe(0);
  });

  it('при больших числах хвост не обнуляется (логарифмы, а не степени)', () => {
    const t = binomLowerTail(4000, 10000, 0.5);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(1e-50);
    expect(binomLowerTail(5000, 10000, 0.5)).toBeGreaterThan(0.5);
  });
});
