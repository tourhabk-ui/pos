/**
 * Условия работы оператора с Ведаром на сегодня — одна точка правды (#3962,
 * план #3957, шаг 5).
 *
 * Агент привлечения будет пересказывать условия операторам; если в разных
 * местах они разные, первое же «а потом?» подорвёт доверие (§0). Решение 30.11
 * в #3957: «Модуль условий — только из уже принятых слов, без «бесплатно»,
 * сторожа не ослаблять; все места перевести на модуль».
 *
 * Принятые слова:
 *  - Ведар платежи не принимает и комиссию не берёт — решение владельца 05.10
 *    «пока уберём оплату» (`PLATFORM_ACCEPTS_PAYMENTS`, lib/payments/accepting);
 *  - «До апреля 2027 года комиссии нет» — слово владельца 24.11
 *    (`OWNER_DECISIONS.noCommission`, lib/legal/offer); дата та же, что у
 *    старта оплат (lib/payments/launch);
 *  - турист платит оператору напрямую — следствие первого.
 * «Бесплатно» здесь не говорится: тарифа «бесплатно» оферта не называет, а
 * слово обещает больше, чем «комиссии нет до апреля 2027».
 *
 * Строки о том, что платформа платежи не принимает, верны, только пока
 * выключатель выключен: функции ниже отдают их по его положению, и включение
 * оплаты не оставит на витрине «оплату вносят вам напрямую».
 *
 * Читают: справка кабинета оператора, заглушка «Финансы», страница
 * регистрации /operators/join, /for-operators (описание и блок «С Ведаром»),
 * публичная инструкция /help/operators и docs/OPERATOR_ONBOARDING.md (сторож
 * сверяет строки — tests/unit/operator-terms.test.tsx).
 */
import { OWNER_DECISIONS } from '@/lib/legal/offer';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { paymentsStartWords } from '@/lib/payments/launch';

export const OPERATOR_TERMS = {
  noPayments: 'Ведар сейчас платежи не принимает и комиссию не берёт',
  infoSystem: 'Ведар — информационная система: платежи туристов платформа не принимает и комиссию не берёт.',
  noCommission: OWNER_DECISIONS.noCommission,
  directPayment: 'Турист платит вам напрямую — реквизиты сообщаете ему вы',
  directPaymentShort: 'Оплату туристы вносят вам напрямую',
  rateByOwner: 'Ставку комиссии назначает платформа, автоматически она не меняется',
} as const;

/** Условия строками — справка кабинета и инструкция оператора. */
export function operatorTermsLines(): string[] {
  return platformAcceptsPayments()
    ? [OPERATOR_TERMS.rateByOwner]
    : [OPERATOR_TERMS.noPayments, OPERATOR_TERMS.noCommission, OPERATOR_TERMS.directPayment];
}

/** Короткая строка для витрины и регистрации; когда платформа принимает оплату — её нет. */
export function directPaymentShort(): string | null {
  return platformAcceptsPayments() ? null : OPERATOR_TERMS.directPaymentShort;
}

/** Заглушка раздела «Финансы» до старта оплат: дата — из lib/payments/launch. */
export function financeGateText(): string {
  return 'Платежи через платформу пока не принимаются. Туристы оплачивают туры напрямую вам, ' +
    `комиссий и выплат нет. Раздел откроется вместе с оплатами — не раньше ${paymentsStartWords()}.`;
}
