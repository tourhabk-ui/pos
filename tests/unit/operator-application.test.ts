/**
 * #3958: правило перехода «на проверку» и текст сообщения администратору.
 * Сообщение — название компании и ссылка на очередь, без контактов.
 */
import { describe, it, expect } from 'vitest';
import { APPLICATION_INSERT_SQL, operatorPendingAdminText, wentToReview } from '@/lib/operators/application';

describe('переход «на проверку»', () => {
  it('только из «не подана» и «отклонена» в «на проверке»', () => {
    expect(wentToReview('none', 'pending')).toBe(true);
    expect(wentToReview('rejected', 'pending')).toBe(true);
    for (const was of ['pending', 'approved', null, undefined, 'что-то']) expect(wentToReview(was, 'pending')).toBe(false);
    for (const now of ['none', 'rejected', 'approved', null]) expect(wentToReview('none', now)).toBe(false);
  });

  it('журнал — одна ждущая строка на компанию, якоря типов у каждого параметра', () => {
    expect(APPLICATION_INSERT_SQL).toMatch(/SELECT \$1::uuid, \$2::uuid, 'pending', \$3::text/);
    expect(APPLICATION_INSERT_SQL).toMatch(/WHERE NOT EXISTS[\s\S]*partner_id = \$1::uuid AND status = 'pending'/);
  });
});

describe('сообщение администратору', () => {
  it('название компании и ссылка на очередь; без названия — так и сказано; HTML экранирован', () => {
    const t = operatorPendingAdminText({ companyName: 'Камчатка <Тур>', resubmitted: false, site: 'https://vedarai.ru' });
    expect(t).toBe('<b>Новая заявка оператора на проверку</b>\nКомпания: Камчатка &lt;Тур&gt;\nОчередь: https://vedarai.ru/hub/admin/operators');
    expect(operatorPendingAdminText({ companyName: '  ', resubmitted: true, site: 'https://vedarai.ru' }))
      .toMatch(/^<b>Оператор снова подал заявку после отказа<\/b>\nКомпания: без названия\n/);
  });

  it('контактов в тексте нет: ни телефона, ни почты, ни имени человека', () => {
    const t = operatorPendingAdminText({ companyName: 'Оператор', resubmitted: false, site: 'https://vedarai.ru' });
    expect(t).not.toMatch(/@|\+7|телефон|почта|e-?mail/i);
  });
});
