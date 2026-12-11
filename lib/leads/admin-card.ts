/**
 * Ушла ли карточка админу (notifyAdminNewLead) по итогу createLeadDetailed.
 * Отметка — неперечисляемое свойство на самом итоге: итог { id, created }
 * уходит дальше как есть (двери перевозчика и проката, ответы инструментов),
 * и лишнее поле меняло бы их ответ (kernel-pg request-chat, 11.12).
 * Отдельный модуль, а не экспорт create.ts: тесты подменяют create.ts целиком,
 * и новый экспорт там ронял бы их («No export is defined on the mock»).
 */
const ADMIN_CARD = Symbol.for('vedar.lead.adminCardSent');
export function noteLeadAdminCard<T extends object>(result: T, sent: boolean): T {
  Object.defineProperty(result, ADMIN_CARD, { value: sent, enumerable: false });
  return result;
}
/**
 * true — карточка админу по этой заявке отправлена. Если отметки нет (итог
 * подложен в тесте вместо createLeadDetailed), считаем, что не ушла: тогда
 * «Новая заявка» шлётся, как до правки.
 */
export function adminCardSentFor(result: object): boolean {
  return (result as Record<symbol, unknown>)[ADMIN_CARD] === true;
}

