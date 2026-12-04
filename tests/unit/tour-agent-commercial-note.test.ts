/**
 * Цена, продавец и оплата в выдаче MCP get_tours / get_tour_details:
 * полная базовая цена, юрлицо только из записи, оплата напрямую оператору.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  FULL_BASE_PRICE_LABEL,
  SELLER_NOT_RECORDED_LIST,
  operatorPaymentClause,
  sellerCatalogSuffix,
  tourListCommercialNote,
} from '@/lib/tours/agent-commercial-note';

describe('пояснение агенту о цене, продавце и оплате', () => {
  it('шапка называет полную базовую цену, продавца из записи и прямую оплату без комиссии', () => {
    const note = tourListCommercialNote(false);
    expect(note).toContain(FULL_BASE_PRICE_LABEL);
    expect(note).toContain('не акционная скидка');
    expect(note).toContain(SELLER_NOT_RECORDED_LIST);
    expect(note).toContain('комиссию не берёт');
    expect(note).toContain('платят исполнителю напрямую');
    expect(note).not.toMatch(/бесплатн/i);
  });

  it('при включённой оплате не говорит, что Ведар деньги не принимает', () => {
    const on = tourListCommercialNote(true);
    expect(on).toContain(FULL_BASE_PRICE_LABEL);
    expect(on).toContain('Ведар — агент, принимает оплату по его поручению');
    expect(on).not.toMatch(/оплату не принимает/);
    expect(on).not.toMatch(/комиссию не берёт/);
    expect(on).not.toMatch(/бесплатн/i);
  });

  it('в списке без юрлица — «на платформе не указан», не «уточняется» и не вывеска', () => {
    expect(sellerCatalogSuffix({ operator_legal_name: 'ООО «Экспедиция»' })).toBe('Продавец: ООО «Экспедиция»');
    expect(sellerCatalogSuffix({ operator_legal_name: '  ООО «Экспедиция»  ' })).toBe('Продавец: ООО «Экспедиция»');
    expect(sellerCatalogSuffix({})).toBe(`Продавец: ${SELLER_NOT_RECORDED_LIST}`);
    expect(sellerCatalogSuffix({ operator_legal_name: '   ' })).toBe(`Продавец: ${SELLER_NOT_RECORDED_LIST}`);
    expect(sellerCatalogSuffix({ operator_legal_name: null })).not.toMatch(/уточняется/i);
  });

  it('оговорка оплаты не содержит «бесплатно» ни в одном положении выключателя', () => {
    expect(operatorPaymentClause(false)).not.toMatch(/бесплатн/i);
    expect(operatorPaymentClause(true)).not.toMatch(/бесплатн/i);
    expect(operatorPaymentClause(false)).toContain('комиссию не берёт');
  });

  it('каталог и детали берут одну и ту же оговорку, цену подписывают полной базовой', () => {
    const core = readFileSync('lib/kuzmich/core.ts', 'utf8');
    expect(core).toContain('tourListCommercialNote(platformAcceptsPayments())');
    expect(core).toContain('Цена (${FULL_BASE_PRICE_LABEL}, не акционная скидка):');
    expect(core).toContain('operatorPaymentClause(platformAcceptsPayments())');
  });
});
