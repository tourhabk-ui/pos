/**
 * Блоки туров под ответом Кузьмича идут на языке самого ответа (слово
 * владельца 25.12 «оба», пункт 4 отчёта по выгрузкам 19–25.12): на английский
 * и китайский ответ блок «Ещё по запросу» приходил русским. Названия туров и
 * компаний не переводятся — это имена из каталога; суммы те же.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));

import { budgetHeadingLines, budgetOf, completeTourList, unitCaveat } from '@/lib/kuzmich/tour-list-complete';
import { correctShownAnswer, finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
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
    expect(r.endsWith('Prices are a guide from the catalogue; the operator will confirm seats and dates.')).toBe(true);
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

  it('тур дороже бюджета помечен на языке ответа; бюджет назван в английском вопросе', () => {
    const a = 'Two options: «Вулкан Плоский Толбачик» (Край Вулканов) at 60 000 ₽ and «Вулкан Толбачик (джип-тур, 4 дня)» (Местечко Камчатка) at 115 000 ₽.';
    const r = completeTourList(a, 'Tolbachik tours under 70 000 ₽', CALLS);
    expect(r).toContain('Above the 70 000 ₽ budget:\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ per person');
    expect(r).not.toContain('Дороже бюджета');
  });

  it('оговорка о цене не за человека — на трёх языках, суммы одни', () => {
    const group = { id: '1', title: 'Рыбалка', operator: 'Оп', price: 40000, unit: 'per_tour' as const, groupMax: 4 };
    expect(unitCaveat(group as never, 20000)).toBe('цена за группу до 4 чел., при полной группе ≈ 10 000 ₽/чел.');
    expect(unitCaveat(group as never, 20000, 'en')).toBe('price per group of up to 4 people, about 10 000 ₽ per person with a full group');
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
    const r = completeTourList('There is «Зимняя рыбалка: январь — март» by Камчатская рыбалка.', 'Fishing within a budget of 20 000 ₽ — what is there?', [{ query: 'fishing', output: FISH }]);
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
    expect(completeTourList(a, '托尔巴奇克，预算 70 000 ₽ 以内', CALLS)).toContain('超出预算 70 000 ₽：\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ 每人');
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

describe('блок доходит до человека целым: сторожа ответа его не правят (ревью PR 4583)', () => {
  const FISH_GROUP = [
    'ID37: "Зимняя рыбалка: январь — март" — Рыболовная база  тип:fishing  от 18 000 ₽/чел. в день | Оп: Камчатская рыбалка | Мест: 10',
    'ID4: "Осенняя рыбалка (октябрь-ноябрь)" — Рыболовная база  тип:fishing  от 25 000 ₽/чел. в день | Оп: Камчатская рыбалка | Мест: 10',
    'ID7: "Семейный тур выходного дня" — Рыболовная база  тип:fishing 2 дн. от 45 000 ₽/группа (за группу до 14 чел.; при полной группе ≈ 3 214 ₽/чел.) | Оп: Камчатская рыбалка',
  ].join('\n');
  const finish = (answer: string, question: string, output: string) => finishKuzmichAnswer({
    surface: 'a2a', answer, question, context: '', sos: false, toolRuns: [{ name: 'get_tours', producedData: true, output }],
  } as never).text;

  const MORE = {
    ru: 'На Толбачик есть «Вулкан Плоский Толбачик» — Край Вулканов, 60 000 ₽ за человека.',
    en: 'There is a tour to Tolbachik: «Вулкан Плоский Толбачик» by Край Вулканов, 60 000 ₽ per person.',
    zh: '托尔巴奇克火山有一条线路：«Вулкан Плоский Толбачик»，由 Край Вулканов 承办，每人 60 000 ₽。',
  };
  const OVER = {
    ru: '«Вулкан Плоский Толбачик» (Край Вулканов) — 60 000 ₽ и «Вулкан Толбачик (джип-тур, 4 дня)» (Местечко Камчатка) — 115 000 ₽.',
    en: 'Two options: «Вулкан Плоский Толбачик» (Край Вулканов) at 60 000 ₽ and «Вулкан Толбачик (джип-тур, 4 дня)» (Местечко Камчатка) at 115 000 ₽.',
    zh: '有两条线路可选：«Вулкан Плоский Толбачик»（Край Вулканов），60 000 ₽；«Вулкан Толбачик (джип-тур, 4 дня)»（Местечко Камчатка），115 000 ₽。',
  };
  const GROUP = {
    ru: 'Есть «Зимняя рыбалка: январь — март» — Камчатская рыбалка.',
    en: 'There is «Зимняя рыбалка: январь — март» by Камчатская рыбалка.',
    zh: '有一条线路：«Зимняя рыбалка: январь — март»，由 Камчатская рыбалка 承办，欢迎咨询。',
  };

  it.each(['ru', 'en', 'zh'] as const)('«Ещё по запросу» — %s: ни строки о местах сверх блока, ни правки цен', (lang) => {
    const block = completeTourList(MORE[lang], 'What tours go to Tolbachik?', CALLS);
    expect(block).not.toBe(MORE[lang]);
    expect(finish(block, 'What tours go to Tolbachik?', OUT)).toBe(block);
  });

  const BUDGET_Q = { ru: 'Толбачик до 70 000 ₽', en: 'Tolbachik tours under 70 000 ₽', zh: '托尔巴奇克，预算 70 000 ₽ 以内' };
  const FISH_Q = { ru: 'Рыбалка до 20 000 рублей — что есть?', en: 'Fishing within a budget of 20 000 ₽ — what is there?', zh: '钓鱼，预算 20 000 ₽ 以内，有什么？' };

  it.each(['ru', 'en', 'zh'] as const)('«Дороже бюджета» — %s: заголовок с суммой из вопроса остаётся', (lang) => {
    const q = BUDGET_Q[lang];
    const block = completeTourList(OVER[lang], q, CALLS);
    expect(block).toContain('70 000 ₽');
    expect(finish(block, q, OUT)).toBe(block);
  });

  it.each(['ru', 'en', 'zh'] as const)('«Цена не за человека» — %s: заголовок и оговорка с пересчётом остаются', (lang) => {
    const q = FISH_Q[lang];
    const block = completeTourList(GROUP[lang], q, [{ query: 'fishing', output: FISH_GROUP }]);
    expect(block).toContain('20 000 ₽');
    expect(block).toContain('3 214 ₽');
    expect(finish(block, q, FISH_GROUP)).toBe(block);
  });

  it('уже показанный ответ: заголовок с бюджетом поправки о цене не вызывает', () => {
    const q = BUDGET_Q.en;
    const block = completeTourList(OVER.en, q, CALLS);
    const shown = correctShownAnswer({ surface: 'a2a', answer: block, question: q, context: '', toolRuns: [{ name: 'get_tours', producedData: true, output: OUT }] } as never);
    expect(JSON.stringify(shown)).not.toContain('не подтверждаю');
  });

  it('щит — только на строку, равную заголовку: та же сумма в предложении модели судится как раньше', () => {
    const q = 'Толбачик до 70 000 ₽';
    const lied = 'Тур «Вулкан Толбачик (джип-тур, 4 дня)» стоит 70 000 ₽ за человека.';
    const out = finish(lied, q, OUT);
    expect(out).not.toContain('70 000 ₽');
    // Заголовок с другой суммой — не наш: бюджет вопроса 70 000.
    const other = `${OVER.en}\n\nAbove the 90 000 ₽ budget:\n- «Вулкан Толбачик (джип-тур, 4 дня)» — Местечко Камчатка, 115 000 ₽ per person`;
    expect(finish(other, q, OUT)).not.toContain('90 000 ₽');
  });

  it('метку щита подсунуть нельзя: знак из ответа модели убирается, текст не теряется', () => {
    const q = BUDGET_Q.en;
    const block = completeTourList(OVER.en, q, CALLS);
    expect(block).toContain('Above the 70 000 ₽ budget:');
    const out = finish(`\uE000a\uE000 ${block}`, q, OUT);
    expect(out).not.toContain('\uE000');
    // Заголовок стоит один раз и на своём месте: подсунутая метка в него не превратилась.
    expect(out.split('Above the 70 000 ₽ budget:')).toHaveLength(2);
    expect(out.startsWith('a Two options:')).toBe(true);
  });

  it('заголовков шесть на бюджет и ни одного без бюджета', () => {
    expect(budgetHeadingLines('Толбачик до 70 000 ₽')).toEqual([
      'В бюджет 70 000 ₽ на платформе есть:',
      'Дороже бюджета 70 000 ₽:', 'Цена не за человека — с бюджетом 70 000 ₽ напрямую не сравнить:',
      'Above the 70 000 ₽ budget:', 'Price is not per person — it cannot be compared directly with the 70 000 ₽ budget:',
      '超出预算 70 000 ₽：', '价格不是按人计算，无法与 70 000 ₽ 的预算直接比较：',
    ]);
    expect(budgetHeadingLines('какие туры на Толбачик?')).toEqual([]);
  });

  it('ложное «туров нет» с бюджетом: русский заголовок поправки сторож не правит', () => {
    const q = 'Есть тур на Толбачик дешевле 70 000?';
    const block = completeTourList('Туров на Толбачик дешевле 70 000 ₽ на платформе нет.', q, CALLS, OUT);
    expect(block).toContain('В бюджет 70 000 ₽ на платформе есть:');
    expect(finish(block, q, OUT)).toContain('В бюджет 70 000 ₽ на платформе есть:');
  });
});

describe('язык блока: осторожность с короткими и смешанными ответами (ревью PR 4583)', () => {
  it('короткий русский ответ с латинскими сокращениями остаётся русским', () => {
    const a = 'Тур: «Вулкан Плоский Толбачик» — Край Вулканов. GPS OK, WhatsApp.';
    const r = completeTourList(a, 'туры на Толбачик', CALLS);
    expect(r).toContain('Ещё по запросу на платформе:');
    expect(r).not.toContain('More on the platform');
  });

  it('русский вопрос и длинный английский ответ — блок английский; короткий — русский', () => {
    const long = 'There is one tour to Tolbachik on the platform right now: «Вулкан Плоский Толбачик» by Край Вулканов.';
    expect(completeTourList(long, 'туры на Толбачик', CALLS)).toContain('More on the platform for this request:');
    const short = 'Tour: «Вулкан Плоский Толбачик» — Край Вулканов.';
    expect(completeTourList(short, 'туры на Толбачик', CALLS)).toContain('Ещё по запросу на платформе:');
    expect(completeTourList(short, 'Tolbachik tours?', CALLS)).toContain('More on the platform for this request:');
    // Место названо кириллицей, вопрос английский — русским он от этого не стал.
    expect(completeTourList(short, 'Any tours to Толбачик in July?', CALLS)).toContain('More on the platform for this request:');
    expect(completeTourList(short, 'Туры на Tolbachik в июле?', CALLS)).toContain('Ещё по запросу на платформе:');
    // Русский вопрос, в котором латиницы больше: два русских слова — и он русский.
    expect(completeTourList(short, 'Туры Tolbachik через WhatsApp?', CALLS)).toContain('Ещё по запросу на платформе:');
    expect(completeTourList(short, 'Tolbachik через WhatsApp?', CALLS)).toContain('More on the platform for this request:');
    // Английский вопрос с двумя русскими названиями с заглавной — не русский.
    expect(completeTourList(short, 'Any tours by Вулканы Камчатки in July?', CALLS)).toContain('More on the platform for this request:');
    // Граница — двадцать латинских букв вне имён каталога: девятнадцати мало.
    // Имён компаний без кавычек столько, что с ними ответ читается русским.
    const twenty = 'Here is one tour for you a: «Вулкан Плоский Толбачик» — Край Вулканов, Андрей Запорожец.';
    expect(twenty.match(/[a-z]/gi)).toHaveLength(20);
    expect(completeTourList(twenty, 'туры на Толбачик', CALLS)).toContain('More on the platform for this request:');
    const nineteen = 'Here is one tour for you: «Вулкан Плоский Толбачик» — Край Вулканов, Андрей Запорожец.';
    expect(nineteen.match(/[a-z]/gi)).toHaveLength(19);
    expect(completeTourList(nineteen, 'туры на Толбачик', CALLS)).toContain('Ещё по запросу на платформе:');
  });

  it('русский вопрос и китайский ответ: шести иероглифов довольно, пяти — нет', () => {
    // Имён компаний без кавычек столько, что с ними ответ читается русским; без них остаются иероглифы.
    const six = '线路如下，请看：«Вулкан Плоский Толбачик» — Край Вулканов, Андрей Запорожец。';
    expect(completeTourList(six, 'туры на Толбачик', CALLS)).toContain('平台上符合该请求的其他线路：');
    const five = '线路如下，请：«Вулкан Плоский Толбачик» — Край Вулканов, Андрей Запорожец。';
    const r = completeTourList(five, 'туры на Толбачик', CALLS);
    expect(r).toContain('Ещё по запросу на платформе:');
    expect(r).not.toContain('平台上符合该请求的其他线路：');
  });

  it('бюджет узнаётся в английском и китайском вопросе', () => {
    expect(budgetOf('Tolbachik tours under 70 000 ₽')).toBe(70000);
    expect(budgetOf('Tours up to 50 000 rubles')).toBe(50000);
    expect(budgetOf('My budget is 90 000 ₽')).toBe(90000);
    expect(budgetOf('托尔巴奇克，预算 70 000 ₽ 以内')).toBe(70000);
    expect(budgetOf('不超过 60 000 ₽ 的线路')).toBe(60000);
    expect(budgetOf('Tours for two in July')).toBeNull();
    expect(budgetOf('Tours cheaper than 80 000')).toBe(80000);
    expect(budgetOf('Under 45 000 rub per person')).toBe(45000);
    expect(budgetOf('60 000 卢布以内的线路')).toBe(60000);
    expect(budgetOf('预算 70 000')).toBe(70000);
    expect(budgetOf('Tours under 50 000 руб')).toBe(50000);
    expect(budgetOf('Fishing within 20 000 ₽')).toBe(20000);
  });

  it('слово предела без валюты — не бюджет: год, высота', () => {
    expect(budgetOf('Volcanoes under 3000 m in summer')).toBeNull();
    // Названная валюта без слова предела — цена, о которой спрашивают, а не бюджет.
    expect(budgetOf('Is the Tolbachik tour really 70 000 ₽?')).toBeNull();
    expect(budgetOf('Tours within 2026, up to 10 days')).toBeNull();
    expect(budgetOf('Routes below 2000 metres')).toBeNull();
    expect(budgetOf('2026 年以内的线路')).toBeNull();
    expect(budgetOf('低于 3000 米的火山')).toBeNull();
    expect(budgetOf('No more than 1500 metres of ascent')).toBeNull();
    // Слово rub внутри другого слова валютой не считается.
    expect(budgetOf('Rubber boots for rivers under 1200 m')).toBeNull();
    // По-русски — как до 25.12.
    expect(budgetOf('Толбачик до 70 000')).toBe(70000);
  });

  it('название компании в другом регистре всё равно не считается', () => {
    const a = 'In July: «Вулкан Толбачик (джип-тур, 4 дня)», also КРАЙ ВУЛКАНОВ and андрей запорожец run tours.';
    expect(completeTourList(a, 'Bears in July?', [], OUT)).toContain('Operated by:');
  });

  it('короткое название каталога не вырезает буквы из середины слова', () => {
    // «Тур» — название в каталоге; из слов «турист», «туры» оно буквы не убирает, и русский ответ остаётся русским.
    const out = [OUT, 'ID92: "Тур" — x тип:trekking 1 дн. от 9 000 ₽/чел. | Оп: Оп92'].join('\n');
    const a = 'Туристы, туристам, туристов: «Вулкан Плоский Толбачик» — Край Вулканов. Ok go now please ok.';
    // Вопрос не по-русски: решает только счёт букв без имён каталога. С вырезанием «тур» из середины слов латиницы стало бы больше.
    expect(completeTourList(a, 'Tolbachik?', [{ query: 'толбачик', output: out }])).toContain('Ещё по запросу на платформе:');
  });

  it('название со скобками убирается целиком, даже без кавычек', () => {
    const a = 'Try Вулкан Толбачик (джип-тур, 4 дня) or «Вулкан Плоский Толбачик» — Край Вулканов.';
    expect(completeTourList(a, 'Tolbachik?', CALLS)).toContain('More on the platform for this request:');
  });

  it('ложное «туров нет» узнаётся по-русски — и весь блок русский', () => {
    const a = 'Туров на Толбачик на платформе нет. Sorry, please check later, nothing is available right now for this request.';
    const r = completeTourList(a, 'Есть тур на Толбачик?', CALLS, OUT);
    expect(r).toContain('По запросу на платформе туры есть:');
    expect(r).toContain('Цены — ориентир из каталога, места и даты подтверждает оператор.');
    expect(r).not.toContain('Prices are a guide');
  });
});
