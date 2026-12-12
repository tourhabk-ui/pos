/**
 * Показанный туристу текст условий отмены равен полю оператора.
 * Пересказ числами («позже возвращается N%») невозможен: модуль показа
 * числа не читает.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CANCELLATION_ASK_OPERATOR,
  cancellationLineForForm,
  cancellationOperatorWords,
  cancellationPolicyAsWritten,
  cancellationShownText,
  tourCancellation,
} from '@/lib/tours/cancellation-words';

const POLICY = 'Бесплатная отмена за 3 дня до тура, позже удерживается 50%.';
const TERMS = { freeDays: 3, lateRefundPercent: 50 };
const facts = (policy: string | null, safety: string[] | null = null) => ({
  cancellation_policy: policy,
  safety_notes: safety,
});

describe('cancellationShownText: показанный текст = поле оператора', () => {
  it('заполненное поле возвращается как есть, без приписок и без «возвращается»', () => {
    expect(cancellationShownText(POLICY)).toBe(POLICY);
    expect(cancellationShownText(`  ${POLICY}  `)).toBe(POLICY);
    expect(cancellationShownText(POLICY)).not.toMatch(/возвращается/);
    expect(cancellationShownText(POLICY)).not.toMatch(/^Условия отмены оператора:/);
  });

  it('многострочный текст сохраняет переносы', () => {
    const p = 'Бесплатная отмена за 3 дня до тура.\nПозже удерживается 50%.';
    expect(cancellationShownText(p)).toBe(p);
  });

  it('пустое поле — одна фиксированная фраза, без сроков и процентов', () => {
    for (const v of [null, undefined, '', '   ']) {
      expect(cancellationShownText(v)).toBe(CANCELLATION_ASK_OPERATOR);
    }
    expect(CANCELLATION_ASK_OPERATOR).not.toMatch(/\d+\s*%|дней|возвращается|удерживается|вернём/);
  });

  it('числа условий и фразы из правил безопасности на текст не влияют', () => {
    const safety = ['При отмене из-за погоды деньги возвращаются в полном объёме.'];
    const form = cancellationLineForForm(TERMS, facts(POLICY, safety), '2026-10-10', false);
    expect(form).toBe(POLICY);
    expect(form).not.toContain('возвращается');
    expect(cancellationLineForForm(TERMS, facts(null, safety), null, false)).toBe(CANCELLATION_ASK_OPERATOR);
    expect(cancellationOperatorWords(facts(POLICY))).toBe(POLICY);
    expect(cancellationOperatorWords(facts(null, safety))).toBe(CANCELLATION_ASK_OPERATOR);
  });

  it('инверсия невозможна: «удерживается N%» не становится «возвращается N%»', () => {
    for (const n of [30, 50, 70, 100]) {
      const policy = `При отмене меньше чем за сутки удерживается ${n}% предоплаты.`;
      const shown = cancellationShownText(policy);
      expect(shown).toBe(policy);
      expect(shown).toContain(`удерживается ${n}%`);
      expect(shown).not.toContain(`возвращается ${n}%`);
    }
  });
});

describe('tourCancellation и policy-as-written', () => {
  it('записанный текст — kind policy, пустой — none, safety_notes на вид не влияют', () => {
    expect(tourCancellation(facts(POLICY)).kind).toBe('policy');
    expect(tourCancellation(facts(null, ['При отмене деньги возвращаются.'])).kind).toBe('none');
    expect(cancellationPolicyAsWritten(null)).toBeNull();
    expect(cancellationPolicyAsWritten(POLICY)).toBe(POLICY);
  });
});

describe('форма и сравнение не зовут пересказ из чисел', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

  it('форма рисует cancellationShownText, а не cancellationTermsLine', () => {
    const form = read('components/marketplace/BookingFormClient.tsx');
    expect(form).toMatch(/cancellationShownText\(/);
    expect(form).not.toMatch(/cancellationTermsLine\(/);
    expect(form).not.toMatch(/cancellationTermsForForm\(/);
    expect(form).not.toMatch(/cancellationLineForForm\(/);
  });

  it('сравнение туров не подмешивает строку из чисел', () => {
    const cmp = read('lib/tours/compare-render.ts');
    expect(cmp).not.toMatch(/cancellationTermsLine\(/);
    expect(cmp).toMatch(/cancellationPolicyAsWritten\(/);
  });
});
