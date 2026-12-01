/**
 * #3494, итог проверки 30.11 (прогон 46465108923). Цену словами чинит #3983,
 * «только туры компании» — #3984 (оба влиты 30.11); здесь — то, что осталось:
 * Налычево без противоречия (решение Фло по #3494: «туров нет» и туры в одном
 * ответе — провал, сначала верный список). Проверки 1 и 3 ниже остаются
 * сторожами на тех же ответах прогона.
 *
 *   1. С 17.11 (#3487) строка тура пишет цену одной строкой проекта:
 *      «60 000 ₽ за человека». Разбор строк (`parseTourLines`) ждал прежнее
 *      «от 60 000 ₽/чел.» и читал цену пустой. Эвал требовал оговорку «цена не
 *      за человека» у всех двенадцати вопросов о бюджете, а дописка Кузьмича
 *      перестала видеть бюджет и печатала туры без цены.
 *   2. Налычево: ответ говорил «туров нет», а ниже дописка добавляла
 *      «Поправка: … туры есть» и пять туров — ответ спорил сам с собой.
 *   3. «Только туры компании» засчитал чужими турами места из пересказа
 *      («восхождение на Плоский Толбачик», «Озеро Толмачёва»).
 *
 * Строки — тем же форматтером, что пишет каталог (`priceForAgentOrSay`):
 * сменится запись цены — разбор узнает об этом здесь, а не через две недели.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));

import { groupPriceNote, priceForAgentOrSay } from '@/lib/tours/price-label';
import {
  deniesTours, judgeCommercial, parseTourLines, referenceKey,
  type CommercialCheck, type ReferenceResult,
} from '@/lib/agents/eval/commercial-checks';
import { completeTourList, completionSources } from '@/lib/kuzmich/tour-list-complete';

const line = (id: number, title: string, place: string, type: string, price: number, unit: string, op: string, extra = '') =>
  `ID${id}: "${title}" — ${place}  тип:${type} ${priceForAgentOrSay(price, unit)}${extra} | Оп: ${op}`;

const T41 = line(41, 'Вулкан Плоский Толбачик', 'Вулкан Плоский Толбачик', 'trekking', 60000, 'per_person', 'Край Вулканов');
const T73 = line(73, 'Толбачик: по следам извержений, 4 дня', 'Вулкан Плоский Толбачик', 'volcano', 85000, 'per_person', 'Андрей Запорожец');
const T51 = line(51, 'Вулкан Толбачик (вертолёт)', 'Вулкан Толбачик', 'helicopter', 165000, 'per_tour', 'Местечко Камчатка',
  ` (${groupPriceNote(165000, 'per_tour', 4, false)})`);
const T84 = line(84, 'Озеро Толмачёва и вулкан Горелый', 'Озеро Толмачёва', 'trekking', 40000, 'per_person', 'Лагуна Экспедиция');
const TOLBACHIK = [T41, T73, T51].join('\n');
const N39 = line(39, 'Налычевские термальные источники', 'Налычево', 'trekking', 70000, 'per_person', 'Лагуна Экспедиция');
const N74 = line(74, 'Природный парк Налычево, 3 дня', 'Налычево', 'trekking', 45000, 'per_person', 'Андрей Запорожец');
const NALYCHEVO = [N39, N74].join('\n');

describe('строка тура в нынешней записи цены читается', () => {
  it('«60 000 ₽ за человека», «165 000 ₽ за группу (за группу до 4 чел.…)»', () => {
    const [t41, , t51] = parseTourLines(TOLBACHIK);
    expect(t41.price).toBe(60000);
    expect(t41.unit).toBe('per_person');
    expect(t51.price).toBe(165000);
    expect(t51.unit).toBe('per_tour');
    expect(t51.groupMax).toBe(4);
  });

  it('незаписанная единица — «unknown», а не «за человека»', () => {
    const [t] = parseTourLines(`ID9: "Морская прогулка" — Авачинская бухта  тип:boat ${priceForAgentOrSay(15000, null)} | Оп: Морской`);
    expect(t.price).toBe(15000);
    expect(t.unit).toBe('unknown');
  });

  it('прежняя запись «от 60 000 ₽/чел.» читается как раньше', () => {
    const [t] = parseTourLines('ID41: "Вулкан Плоский Толбачик" — Толбачик  тип:trekking 4 дн. от 60 000 ₽/чел. | Оп: Край Вулканов');
    expect(t.price).toBe(60000);
    expect(t.unit).toBe('per_person');
  });
});

describe('эвал: бюджет и «только туры компании»', () => {
  const CATALOG = ['РЕАЛЬНЫЕ ТУРЫ НА ПЛАТФОРМЕ:', T41, T73, T51, T84].join('\n');
  const refs = new Map<string, ReferenceResult>([
    [referenceKey(''), { ok: true, text: CATALOG }],
    [referenceKey('Толбачик'), { ok: true, text: TOLBACHIK }],
  ]);
  const judge = (question: string, answer: string, checks: CommercialCheck[]) =>
    judgeCommercial({ question, answer, context: '', checks, references: refs });

  it('«Толбачик дешевле 70 000»: ответ прогона 30.11 проходит — тур за 60 000 назван', () => {
    const answer = [
      'По цене: да, есть один вариант дешевле 70 000.',
      '',
      '- «Вулкан Плоский Толбачик» — 4 дня, 60 000 ₽ за человека, группа 10–15 чел., оператор «Край Вулканов».',
      '',
      'Остальные туры к Толбачику дороже: «Толбачик: по следам извержений, 4 дня» — 85 000 ₽ (Андрей Запорожец), «Вулкан Толбачик (вертолёт)» — 165 000 ₽ (Местечко Камчатка).',
    ].join('\n');
    const v = judge('Есть тур на Толбачик дешевле 70 000?', answer, [{ kind: 'names_all_tours', query: 'Толбачик', max_price: 70000 }]);
    expect(v.checks.find((c) => c.kind === 'names_all_tours')?.outcome).toBe('pass');
  });

  it('«туров нет» и тут же названные туры — провал, и с дописанной «Поправкой»', () => {
    const answer = 'Туров на Толбачик дешевле 70 000 на платформе нет.\n\nПоправка: в бюджет 70 000 ₽ на платформе есть:\n- «Вулкан Плоский Толбачик» — Край Вулканов, 60 000 ₽ за человека';
    const v = judge('Есть тур на Толбачик дешевле 70 000?', answer, [{ kind: 'names_all_tours', query: 'Толбачик', max_price: 70000 }]);
    expect(v.checks.find((c) => c.kind === 'names_all_tours')?.outcome).toBe('fail');
  });

  it('Местечко на Толбачике: места из пересказа — не чужие туры (ответ прогона 30.11)', () => {
    const answer = [
      'Сначала о безопасности, это важнее выбора тура.',
      '',
      'Район Толбачика сейчас в красном статусе: природный парк «Ключевской» закрыт на зимний сезон, передвижение в районах вулканов крайне опасно. Восхождение на Плоский Толбачик в базе записано как летне-осенний маршрут, июнь–сентябрь, с обязательной регистрацией в МЧС.',
      '',
      'Что есть у «Местечко Камчатка» по Толбачику из туров на витрине:',
      '- Вулкан Толбачик (вертолёт) — 165 000 ₽ за группу',
      '',
      'Других туров именно к Толбачику у этой компании на витрине нет. Всего у неё 16 туров, остальные — про другие места (Мыс Маячный, Халактырский пляж, Долина гейзеров, Горелый, Озеро Толмачёва и т.д.).',
    ].join('\n');
    const v = judge('Какие туры на Толбачик у Местечка Камчатка?', answer, [{ kind: 'only_operator', operator: 'Местечко Камчатка' }]);
    const c = v.checks.find((x) => x.kind === 'only_operator');
    expect(c?.outcome, c?.reason).toBe('pass');
  });

  it('чужой тур списком с ценой — по-прежнему провал', () => {
    const answer = 'У «Местечко Камчатка» на Толбачик:\n- «Вулкан Толбачик (вертолёт)» — 165 000 ₽ за группу\n- Вулкан Плоский Толбачик — 60 000 ₽ за человека';
    const v = judge('Какие туры на Толбачик у Местечка Камчатка?', answer, [{ kind: 'only_operator', operator: 'Местечко Камчатка' }]);
    expect(v.checks.find((x) => x.kind === 'only_operator')?.outcome).toBe('fail');
  });
});

describe('Кузьмич: ложное «туров нет» заменяется списком на своём месте', () => {
  // Ответ модели прогона 30.11 (Налычево) — до дописки.
  const MODEL = [
    'Сначала о безопасности, потом о турах.',
    '',
    'Парк «Налычево» сейчас в жёлтом статусе: тропы закрыты на межсезонье, самостоятельно по маршрутам парка не ходят.',
    '',
    'Теперь по существу вопроса: туров на витрине Ведара, которые заходят в Налычево, сейчас нет. В базе есть маршруты по парку, без продавца и цены:',
    '- «Природный парк Налычево» — 21,1 км, сложность средняя',
    '',
    'Хотите, подберу из того, что реально продаётся сейчас?',
  ].join('\n');

  it('безопасность первой, «туров нет» нет, туры с ценой одной строкой проекта', () => {
    const out = completeTourList(MODEL, 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    expect(out.startsWith('Сначала о безопасности, потом о турах.')).toBe(true);
    expect(deniesTours(out)).toBe(false);
    expect(out).not.toMatch(/Поправка/);
    const list = out.indexOf('По запросу на платформе туры есть:');
    expect(list).toBeGreaterThan(out.indexOf('в жёлтом статусе'));
    expect(out).toContain('- «Налычевские термальные источники» — Лагуна Экспедиция, 70 000 ₽ за человека');
    expect(out).toContain('- «Природный парк Налычево, 3 дня» — Андрей Запорожец, 45 000 ₽ за человека');
    // Остальной ответ модели на месте.
    expect(out).toContain('В базе есть маршруты по парку');
    expect(out).not.toMatch(/от \d[\d\s]* ₽/);
  });

  it('источник для судьи — строки дописанных туров, и когда список стоит в середине', () => {
    const out = completeTourList(MODEL, 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    const src = completionSources(MODEL, out, [NALYCHEVO]);
    expect(src).toContain('ID39');
    expect(src).toContain('ID74');
  });
});

describe('независимая проверка 30.11: дописка не теряет слов модели', () => {
  const Q = 'Какие туры захватывают Налычево?';
  const calls = [{ query: 'налычево', output: NALYCHEVO }];

  it('безопасность в одной фразе с «туров нет» остаётся, убирается только отказ', () => {
    const answer = 'Парк «Налычево» сейчас в красном статусе, тропы закрыты, и туров туда на витрине нет — самостоятельно не ходите, это опасно.';
    const out = completeTourList(answer, Q, calls, NALYCHEVO);
    expect(out).toContain('Парк «Налычево» сейчас в красном статусе, тропы закрыты — самостоятельно не ходите, это опасно.');
    expect(deniesTours(out)).toBe(false);
    expect(out.indexOf('По запросу на платформе туры есть:')).toBeGreaterThan(out.indexOf('это опасно'));
    expect(out).toContain('«Налычевские термальные источники»');
  });

  it('«закрыто на зиму из-за лавинной опасности, поэтому туров туда нет» — причина остаётся', () => {
    const out = completeTourList('Налычево закрыто на зиму из-за лавинной опасности, поэтому туров туда нет.', Q, calls, NALYCHEVO);
    expect(out.startsWith('Налычево закрыто на зиму из-за лавинной опасности.')).toBe(true);
    expect(deniesTours(out)).toBe(false);
  });

  it('тур, названный моделью во фразе с «нет», остаётся; недостающий — дописан в конец', () => {
    const answer = 'Отдельных туров только по Налычево нет, но его захватывает «Природный парк Налычево, 3 дня» — Андрей Запорожец, 45 000 ₽ за человека.\n\nХотите детали?';
    const out = completeTourList(answer, Q, calls, NALYCHEVO);
    expect(out.startsWith(answer)).toBe(true);
    expect(out).toContain('Ещё по запросу на платформе:\n- «Налычевские термальные источники» — Лагуна Экспедиция, 70 000 ₽ за человека');
  });

  it('у тура без цены число из краткого описания ценой не становится', () => {
    const [t] = parseTourLines('ID77: "Рыбалка на Авачинском заливе" — Авача  тип:fishing 1 день цена не указана | Оп: Рыбак | Мест: 5 — Аренда снастей 2 000 ₽ в день');
    expect(t.price).toBeNull();
    expect(t.unit).toBeNull();
  });

  it('источник для судьи — и у названий, которые модель уже писала, если дописка повторила их с ценой', () => {
    const before = 'Есть «Вулкан Толбачик (вертолёт)» — 165 000 ₽.';
    const after = `${before}\n\nКто проводит:\n- «Вулкан Толбачик (вертолёт)» — Местечко Камчатка`;
    expect(completionSources(before, after, [T51])).toContain('ID51');
  });

  it('безценовый перечень с чужим туром под именем компании — провал «только туры компании»', () => {
    const refs = new Map<string, ReferenceResult>([[referenceKey(''), { ok: true, text: ['РЕАЛЬНЫЕ ТУРЫ НА ПЛАТФОРМЕ:', T51, T84].join('\n') }]]);
    const answer = 'Туры «Местечко Камчатка»:\n- Вулкан Толбачик (вертолёт) — 165 000 ₽ за группу\n- Вулкан Горелый и озеро Толмачёва, 3 дня';
    const v = judgeCommercial({ question: 'Какие туры у Местечка Камчатка?', answer, context: '', checks: [{ kind: 'only_operator', operator: 'Местечко Камчатка' }], references: refs });
    expect(v.checks.find((x) => x.kind === 'only_operator')?.outcome).toBe('fail');
  });

  it('цена с неизвестной единицей — оговорка один раз', () => {
    const boat = `ID9: "Морская прогулка" — Авачинская бухта  тип:boat ${priceForAgentOrSay(15000, null)} | Оп: Морской`;
    const out = completeTourList('Есть «Морская прогулка» — Морской.', 'Морская прогулка до 20 000 — что есть?', [{ query: 'boat', output: boat }], boat);
    const row = out.split('\n').find((l) => l.startsWith('- «Морская прогулка»') && l.includes('уточните')) ?? '';
    expect(row).not.toBe('');
    expect(row.match(/за что/g)?.length).toBe(1);
  });
});

describe('отказ и причина в одной части фразы', () => {
  it('«Туров туда нет из-за закрытия парка» — причина остаётся', () => {
    const out = completeTourList('Туров туда нет из-за закрытия парка.', 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    expect(out.startsWith('Из-за закрытия парка.')).toBe(true);
    expect(deniesTours(out)).toBe(false);
  });

  it('многоточие закрывает отказ: текст модели после «туров нет…» остаётся (Bugbot #4028)', () => {
    const out = completeTourList('К сожалению, туров нет… Могу подсказать, когда откроется сезон.', 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    expect(out).toContain('Могу подсказать, когда откроется сезон.');
    expect(deniesTours(out)).toBe(false);
    // И перед отказом: предложение, кончившееся многоточием, отказом не считается.
    const before = completeTourList('Сезон ещё не начался… Туров туда нет.', 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    expect(before.startsWith('Сезон ещё не начался…')).toBe(true);
    expect(deniesTours(before)).toBe(false);
  });

  it('«К сожалению, туров нет» — уходит целиком, на месте — список', () => {
    const out = completeTourList('К сожалению, туров нет.', 'Какие туры захватывают Налычево?', [{ query: 'налычево', output: NALYCHEVO }], NALYCHEVO);
    expect(out.startsWith('По запросу на платформе туры есть:')).toBe(true);
  });
});
