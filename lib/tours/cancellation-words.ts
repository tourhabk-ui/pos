/**
 * Условия отмены тура словами — одно правило на карточку, форму заявки, MCP и
 * `/api/tours/[id]`.
 *
 * Правило показа (06.12): туристу показывают текст оператора как есть, без
 * пересказа. Повод — на проде форма собирала строку из чисел
 * (`cancellation_free_days` / `cancellation_late_refund_percent`) и писала
 * «позже возвращается 50%», тогда как `cancellation_policy` говорит
 * «позже удерживается 50%». Слова выглядят наоборот. У 50% сумма та же
 * (миграция 1012 это прямо говорит), но чужую формулировку пересказывать
 * нельзя: у другого процента («удерживается 30%») пересказ уже соврал бы.
 *
 * Поэтому:
 *   1. Поле `cancellation_policy` заполнено — на экране ровно этот текст,
 *      без приписок «Условия отмены оператора:», без строки из чисел
 *      (`cancellationTermsLine`).
 *   2. Поле пусто — «Условия отмены уточнит оператор». Сроков и процентов
 *      из соседних полей и из правил безопасности сюда не подставляем.
 *
 * Числа условий и `computeTourRefund` этот модуль не трогает: счёт возврата
 * живёт в `lib/payments/tour-refund.ts` (§7, зона payments) и меняется
 * отдельным решением. Пока оплату Ведар не принимает, эти числа туристу
 * не обещают.
 *
 * Фразы из правил безопасности в эту строку больше не подставляются:
 * пустое поле условий — честное «уточнит оператор», а правила безопасности
 * остаются в своём блоке карточки.
 *
 * Сторож равенства: tests/unit/cancellation-shown-as-is.test.ts
 * (показанный текст = cancellation_policy). Согласие поверхностей —
 * tests/unit/tour-surfaces-agree.test.tsx.
 */

import type { TourRefundTerms } from '@/lib/payments/tour-refund';

export interface CancellationFacts {
  cancellation_policy?: string | null;
  safety_notes?: readonly unknown[] | null;
}

export type TourCancellation =
  | { kind: 'policy'; lines: string[] }
  | { kind: 'none' };

/** Текст, который видит турист, когда поле условий пусто. */
export const CANCELLATION_ASK_OPERATOR = 'Условия отмены уточнит оператор';

/** Заполненный текст условий оператора как есть, без пересказа. */
export function cancellationPolicyAsWritten(policy: string | null | undefined): string | null {
  const t = (policy ?? '').trim();
  return t.length > 0 ? t : null;
}

/**
 * Строка (или многострочный текст), которую показывают форма, карточка,
 * API, MCP и сравнение: либо поле оператора как есть, либо честное «уточнит».
 */
export function cancellationShownText(policy: string | null | undefined): string {
  return cancellationPolicyAsWritten(policy) ?? CANCELLATION_ASK_OPERATOR;
}

/**
 * Блок карточки: только текст поля условий, построчно. Пустого поля в блок
 * не подставляем — «уточнит оператор» говорит форма заявки.
 */
export function tourCancellation(t: CancellationFacts): TourCancellation {
  const policy = cancellationPolicyAsWritten(t.cancellation_policy);
  if (!policy) return { kind: 'none' };
  const lines = policy.split('\n').map((l) => l.trim()).filter(Boolean);
  return { kind: 'policy', lines };
}

/**
 * Одна строка для формы заявки и `/api/tours/[id]`: текст условий как есть
 * или «Условия отмены уточнит оператор». Числа и флаг оплаты на показ не
 * влияют — пересказывать поле оператора ими нельзя.
 */
export function cancellationOperatorWords(t: CancellationFacts): string {
  return cancellationShownText(t.cancellation_policy);
}

/**
 * Строка условий в форме заявки. Подпись та же, что `cancellationShownText`:
 * числа `terms` и `acceptsPayments` сознательно не участвуют в тексте.
 * Параметры сохранены, чтобы не ломать вызывающих.
 */
export function cancellationLineForForm(
  _terms: TourRefundTerms,
  facts: CancellationFacts | null | undefined,
  _tourDate: string | null,
  _acceptsPayments: boolean,
  _now: Date = new Date(),
): string {
  return cancellationShownText(facts?.cancellation_policy);
}
