/**
 * Пояснения агенту в выдаче get_tours и get_tour_details: цена, продавец, оплата.
 *
 * Ассистент, бронирующий за человека, должен сразу видеть: показанная цена —
 * полная базовая (не акционная скидка партнёра), кто исполнитель по записи
 * на платформе, и что деньги идут оператору. Ведар комиссию не берёт и
 * оплату не принимает, пока выключатель оплаты выключен. Слово «бесплатно»
 * здесь не используется.
 *
 * Юрлицо только из записанного legal_info.companyName: не выдумываем и не
 * подставляем вывеску. Нет записи — так и говорим.
 */
import { sellerLegalName, type SellerRequisites } from '@/lib/tours/seller-requisites';

/** Подпись цены в get_tour_details и шапке get_tours. */
export const FULL_BASE_PRICE_LABEL = 'полная базовая цена';

/** В списке туров, когда legal_info.companyName не записано. */
export const SELLER_NOT_RECORDED_LIST = 'на платформе не указан';

export function operatorPaymentClause(acceptsPayments: boolean): string {
  return acceptsPayments
    ? 'Договор о туре заключается с исполнителем; Ведар — агент, принимает оплату по его поручению.'
    : 'Договор о туре заключается с исполнителем; Ведар оплату не принимает и комиссию не берёт — платят исполнителю напрямую.';
}

/**
 * Шапка каталога / страница get_tours: один раз на выдачу, не в каждой строке.
 */
export function tourListCommercialNote(acceptsPayments: boolean): string {
  return (
    `Цена в строке — ${FULL_BASE_PRICE_LABEL} оператора, не акционная скидка. `
    + `«Продавец» — юрлицо исполнителя из записи; если написано «${SELLER_NOT_RECORDED_LIST}», его нет в данных, не выдумывай. `
    + operatorPaymentClause(acceptsPayments)
  );
}

/** Подпись продавца в строке get_tours: юрлицо или честное «не указан». */
export function sellerCatalogSuffix(t: Pick<SellerRequisites, 'operator_legal_name'>): string {
  const name = sellerLegalName(t);
  return name ? `Продавец: ${name}` : `Продавец: ${SELLER_NOT_RECORDED_LIST}`;
}
