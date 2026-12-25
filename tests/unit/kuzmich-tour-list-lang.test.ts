/**
 * Блоки туров под ответом Кузьмича идут на языке самого ответа (слово
 * владельца 25.12 «оба», пункт 4 отчёта по выгрузкам 19–25.12): на английский
 * и китайский ответ блок «Ещё по запросу» приходил русским. Названия туров и
 * компаний не переводятся — это имена из каталога; суммы те же.
 */
import { describe, it, expect } from 'vitest';
import { completeTourList, unitCaveat } from '@/lib/kuzmich/tour-list-complete';
import { answerLanguage } from '@/lib/kuzmich/answer-language';
import { guardOfferClaims } from '@/lib/kuzmich/offer-claim-guard';

const T41 = 'ID41: "Вулкан Плоский Толбачик" — Вулкан Плоский Толбачик  тип:trekking 4 дн. от 60 000 ₽/чел. | Оп: Край Вулканов | Расписания в системе нет';
const T73 = 'ID73: "Толбачик: по следам извержений, 4 дня" — Вулкан Плоский Толбачик  тип:volcano 4 дн. от 85 000 ₽/чел. | Оп: Андрей Запорожец | Мест: 4';
const T65 = 'ID65: "Вулкан Толбачик (джип-тур, 4 дня)" — Вулкан Толбачик  тип:jeep_safari 4 дн. от 115 000 ₽/чел. | Оп: Местечко Камчатка';
const OUT = [T41, T73, T65].join('\n');
const CALLS = [{ query: 'толбачик', output: OUT }];
const RUSSIAN = /[а-яё]/i;
/** Текст без названий в кавычках и без имён компаний из каталога. */
const withoutNames = (s: string) => s.replace(/«[^»]*»/g, '').replace(/Край Вулканов|Андрей Запорожец|Местечко Камчатка/g, '');

describe('язык ответа', () => {
  it('по письменности, которой больше; русские названия в кавычках не считаются', () => {
    expect(answerLanguage('На Толбачик есть «Вулкан Плоский Толбачик».')).toBe('ru');
    expect(answerLanguage('There is a tour to Tolbachik: «Вулкан Плоский Толбачик».')).toBe('en');
    expect(answerLanguage('托尔巴奇克火山有一条线路：«Вулкан Плоский Толбачик»。')).toBe('zh');
    expect(answerLanguage('')).toBe('ru');
  });
});

describe('блок «Ещё по запросу» на языке ответа', () => {
  it('английский ответ — английский блок, названия и суммы из каталога', () => {
    const a = 'There is a tour to Tolbachik: «Вулкан Плоский Толбачик» by Край Вулканов, 60 000 ₽ per person.';
    const r = completeTourList(a, 'What tours go to Tolbachik?', CALLS);
    expect(r).toContain('More on the platform for this request:');
    expect(r).toContain('- «Толбачик: по следам извержений, 4 дня» — Андрей Запорожец, 85 000 ₽ per person');
    expect(r).toContain('- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ per person');
    expect(r.endsWith('Prices are a guide from the catalogue; the operator confirms seats and dates.')).toBe(true);
    expect(withoutNames(r)).not.toMatch(RUSSIAN);
  });

  it('китайский ответ — китайский блок', () => {
    const a = '托尔巴奇克火山有一条线路：«Вулкан Плоский Толбачик»，由 Край Вулканов 承办，每人 60 000 ₽。';
    const r = completeTourList(a, '托尔巴奇克火山有哪些线路？', CALLS);
    expect(r).toContain('平台上符合该请求的其他线路：');
    expect(r).toContain('- «Толбачик: по следам извержений, 4 дня» — Андрей Запорожец, 85 000 ₽ 每人');
    expect(r.endsWith('价格为目录参考价，名额和日期由运营商确认。')).toBe(true);
    expect(withoutNames(r)).not.toMatch(RUSSIAN);
  });

  it('русский ответ — прежний русский блок', () => {
    const a = 'На Толбачик есть «Вулкан Плоский Толбачик» — Край Вулканов, от 60 000 ₽.';
    const r = completeTourList(a, 'какие туры на Толбачик?', CALLS);
    expect(r).toContain('Ещё по запросу на платформе:');
    expect(r).toContain('85 000 ₽ за человека');
    expect(r.endsWith('Цены — ориентир из каталога, места и даты подтверждает оператор.')).toBe(true);
  });

  it('язык берётся у ответа, а не у вопроса: русский ответ на английский вопрос — русский блок', () => {
    const a = 'На Толбачик есть «Вулкан Плоский Толбачик» — Край Вулканов, от 60 000 ₽.';
    const r = completeTourList(a, 'What tours go to Tolbachik?', CALLS);
    expect(r).toContain('Ещё по запросу на платформе:');
  });
});

describe('«Кто проводит» и бюджет на языке ответа', () => {
  it('компания к названному туру — «Operated by:» и «承办方：»', () => {
    const en = 'Tours to Tolbachik:\n- «Вулкан Плоский Толбачик», 60 000 ₽\n- «Толбачик: по следам извержений, 4 дня» — Андрей Запорожец\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка';
    expect(completeTourList(en, 'Tolbachik tours', CALLS)).toContain('Operated by:\n- «Вулкан Плоский Толбачик» — Край Вулканов');
    const zh = '托尔巴奇克火山的线路如下，请参考：\n- «Вулкан Плоский Толбачик»，60 000 ₽\n- «Толбачик: по следам извержений, 4 дня» — Андрей Запорожец\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка';
    expect(completeTourList(zh, '托尔巴奇克', CALLS)).toContain('承办方：\n- «Вулкан Плоский Толбачик» — Край Вулканов');
  });

  it('тур дороже бюджета помечен на языке ответа; бюджет назван в русском вопросе', () => {
    const a = 'Two options: «Вулкан Плоский Толбачик» (Край Вулканов) at 60 000 ₽ and «Вулкан Толбачик (джип-тур, 4 дня)» (Местечко Камчатка) at 115 000 ₽.';
    const r = completeTourList(a, 'Толбачик до 70 000 ₽', CALLS);
    expect(r).toContain('Above the 70 000 ₽ budget:\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ per person');
    expect(r).not.toContain('Дороже бюджета');
  });

  it('оговорка о цене не за человека — на трёх языках, суммы одни', () => {
    const group = { id: '1', title: 'Рыбалка', operator: 'Оп', price: 40000, unit: 'per_tour' as const, groupMax: 4 };
    expect(unitCaveat(group as never, 20000)).toBe('цена за группу до 4 чел., при полной группе ≈ 10 000 ₽/чел.');
    expect(unitCaveat(group as never, 20000, 'en')).toBe('price per group of up to 4, about 10 000 ₽ per person with a full group');
    expect(unitCaveat(group as never, 20000, 'zh')).toBe('每团价格，最多 4 人，满团时约 10 000 ₽/人');
    const noSize = { ...group, groupMax: null };
    expect(unitCaveat(noSize as never, 20000, 'en')).toBe('price per group, check with the operator');
    const day = { ...group, unit: 'per_day_per_person' as const, price: 25000 };
    expect(unitCaveat(day as never, 20000, 'en')).toBe('price per person per day, above the budget for a single day already');
    expect(unitCaveat({ ...day, price: 5000 } as never, 20000, 'zh')).toBe('每人每天的价格，总价取决于天数——请向运营商确认');
    expect(unitCaveat({ ...group, unit: 'unknown' as const } as never, 20000, 'en')).toBe('what the price covers is not stated — check with the operator');
  });
});

describe('цена не за человека и единица без записи на языке ответа', () => {
  const FISH = [
    'ID37: "Зимняя рыбалка: январь — март" — Рыболовная база  тип:fishing  от 18 000 ₽/чел. в день | Оп: Камчатская рыбалка | Мест: 10',
    'ID4: "Осенняя рыбалка (октябрь-ноябрь)" — Рыболовная база  тип:fishing  от 25 000 ₽/чел. в день | Оп: Камчатская рыбалка | Мест: 10',
    'ID7: "Семейный тур выходного дня" — Рыболовная база  тип:fishing 2 дн. от 45 000 ₽/группа | Оп: Камчатская рыбалка',
  ].join('\n');
  const Q = 'Рыбалка до 20 000 рублей — что есть?';

  it('английский ответ', () => {
    const r = completeTourList('There is «Зимняя рыбалка: январь — март» by Камчатская рыбалка.', Q, [{ query: 'fishing', output: FISH }]);
    expect(r).toContain('Price is not per person — it cannot be compared directly with the 20 000 ₽ budget:');
    expect(r).toContain('«Семейный тур выходного дня» — Камчатская рыбалка, 45 000 ₽ per group — price per group, check with the operator');
    expect(r).toContain('25 000 ₽ per person per day — price per person per day, above the budget for a single day already');
    expect(r).toContain('18 000 ₽ per person per day — price per person per day, the total depends on the number of days — check with the operator');
    expect(withoutNames(r).replace('Камчатская рыбалка', '').replace(/Камчатская рыбалка/g, '')).not.toMatch(RUSSIAN);
  });

  it('китайский ответ', () => {
    const r = completeTourList('有一条线路：«Зимняя рыбалка: январь — март»，由 Камчатская рыбалка 承办，欢迎咨询。', Q, [{ query: 'fishing', output: FISH }]);
    expect(r).toContain('价格不是按人计算，无法与 20 000 ₽ 的预算直接比较：');
    expect(r).toContain('«Семейный тур выходного дня» — Камчатская рыбалка, 45 000 ₽ 每团 — 每团价格，请向运营商确认');
    expect(r).toContain('25 000 ₽ 每人每天 — 每人每天的价格，一天就已超出预算');
  });

  it('тур дороже бюджета — китайский заголовок', () => {
    const a = '有两条线路可选：«Вулкан Плоский Толбачик»（Край Вулканов），60 000 ₽；«Вулкан Толбачик (джип-тур, 4 дня)»（Местечко Камчатка），115 000 ₽。';
    expect(completeTourList(a, 'Толбачик до 70 000 ₽', CALLS)).toContain('超出预算 70 000 ₽：\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ 每人');
  });

  it('единица цены не записана — так и сказано на языке ответа', () => {
    const out = [T41, 'ID90: "Толбачик без единицы" — Вулкан Плоский Толбачик  тип:trekking 2 дн. от 30 000 ₽ | Оп: Край Вулканов'].join('\n');
    const en = completeTourList('There is «Вулкан Плоский Толбачик» by Край Вулканов, 60 000 ₽ per person.', 'Tolbachik tours?', [{ query: 'толбачик', output: out }]);
    expect(en).toContain('- «Толбачик без единицы» — Край Вулканов, 30 000 ₽ — what the price covers is not recorded');
    const zh = completeTourList('有一条线路：«Вулкан Плоский Толбачик»，由 Край Вулканов 承办，每人 60 000 ₽，欢迎咨询。', '托尔巴奇克', [{ query: 'толбачик', output: out }]);
    expect(zh).toContain('- «Толбачик без единицы» — Край Вулканов, 30 000 ₽ — 计价单位未记录');
  });

  it('оговорки на китайском', () => {
    const group = { id: '1', title: 'Рыбалка', operator: 'Оп', price: 40000, unit: 'per_tour' as const, groupMax: null };
    expect(unitCaveat(group as never, 20000, 'zh')).toBe('每团价格，请向运营商确认');
    expect(unitCaveat({ ...group, unit: 'per_day_per_person' as const } as never, 20000, 'zh')).toBe('每人每天的价格，一天就已超出预算');
    expect(unitCaveat({ ...group, unit: 'unknown' as const } as never, 20000, 'zh')).toBe('计价单位未注明——请向运营商确认');
  });
});

describe('имена каталога язык не решают', () => {
  it('компании названы без кавычек, туры взяты из каталога без вызова get_tours', () => {
    const a = 'In July: «Вулкан Толбачик (джип-тур, 4 дня)», also Край Вулканов and Андрей Запорожец run tours.';
    const r = completeTourList(a, 'Bears in July?', [], OUT);
    expect(r).toContain('Operated by:\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка');
  });

  it('название тура без кавычек; короткое имя не разрезает длинное', () => {
    // Короткое имя стоит в каталоге раньше длинного: без порядка «длинные первыми» оно разрезало бы длинное.
    const out = ['ID91: "Плоский Толбачик" — x тип:trekking 1 дн. от 9 000 ₽/чел. | Оп: Оп91', OUT].join('\n');
    const a = 'Try «Вулкан Толбачик (джип-тур, 4 дня)» or Вулкан Плоский Толбачик.';
    const r = completeTourList(a, 'Tolbachik?', [{ query: 'толбачик', output: out }]);
    expect(r).toContain('Operated by:');
    expect(r).not.toContain('Кто проводит:');
  });
});

describe('блок на другом языке проходит сверку цен', () => {
  it('суммы английского блока подтверждены выводом инструмента и не срезаются', () => {
    const a = 'There is a tour to Tolbachik: «Вулкан Плоский Толбачик» by Край Вулканов, 60 000 ₽ per person.';
    const r = completeTourList(a, 'What tours go to Tolbachik?', CALLS);
    const guarded = guardOfferClaims(r, [{ name: 'get_tours', producedData: true, output: OUT }]);
    expect(guarded.text).toContain('85 000 ₽ per person');
    expect(guarded.text).toContain('115 000 ₽ per person');
  });
});
