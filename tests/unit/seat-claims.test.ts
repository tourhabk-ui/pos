/**
 * Слова ответа о местах — против сведений о местах из инструментов этого хода.
 * До 23.12 обещание мест подтверждала подпись порядка туров, а число мест не
 * сверялось вовсе.
 */
import { describe, it, expect } from 'vitest';
import type { ToolRun } from '@/lib/agents/eval/grounding';
import { guardOfferClaims, OFFER_HONEST_LINE } from '@/lib/kuzmich/offer-claim-guard';
import {
  OFFER_ORDER_NOTE, OFFER_ORDER_NOTE_AGENT, OFFER_ORDER_NOTE_AGENT_TURNS, OFFER_ORDER_NOTE_GROUPED_RU, OFFER_ORDER_NOTE_ON_DATE_RU,
  OFFER_ORDER_NOTE_SHORT_RU, OFFER_ORDER_NOTE_TURNS,
} from '@/lib/tours/offer-order';
import { VEDAR_SEATS_CATALOG_WORDS } from '@/lib/tours/seats-origin';

const SEATS = `наличие мест ${OFFER_HONEST_LINE}`;
const said = (answer: string, output: string) =>
  guardOfferClaims(answer, [{ name: 'get_tours', producedData: true, output } satisfies ToolRun]).text;

/** Вывод get_tours: подпись порядка стоит в нём всегда. */
const tours = (...lines: string[]) => [OFFER_ORDER_NOTE_AGENT_TURNS, ...lines].join('\n');
const FIVE = 'ID7: "Горячие источники" | Мест: 5 | Ближайшая дата: 27 декабря';
const NONE = 'ID7: "Горячие источники" | Мест: нет свободных';
const NO_CALENDAR = 'ID7: "Горячие источники" | Расписания в системе нет — все даты свободны для заявки оператору (места подтверждает он)';
const VEDAR = `ID7: "Горячие источники" | Мест: ${VEDAR_SEATS_CATALOG_WORDS} | Ближайшая дата: 27 декабря`;

describe('обещание мест', () => {
  it.each([
    ['подпись порядка туров', tours()],
    ['все прочие подписи порядка', [
      OFFER_ORDER_NOTE.ru, OFFER_ORDER_NOTE_TURNS.ru, OFFER_ORDER_NOTE_SHORT_RU, OFFER_ORDER_NOTE_ON_DATE_RU, OFFER_ORDER_NOTE_GROUPED_RU, OFFER_ORDER_NOTE_AGENT,
    ].join('\n')],
    ['свободных мест нет', tours(NONE)],
    ['календаря нет', tours(NO_CALENDAR)],
    ['места не подтверждены оператором', tours(VEDAR)],
    ['число при слове «к месту»', 'К месту «Горячие источники» 5 предложений; к месту 7 — ещё 2'],
    ['указание модели', 'Не говори ни «места есть», ни «мест нет» — скажи, что свободные даты проверит оператор.'],
  ])('не подтверждается: %s', (_what, output) => {
    for (const claim of ['На 27 декабря есть места', 'На 27 декабря места есть', 'На тур есть свободные места', 'На тур набор открыт']) {
      const out = said(`${claim}.`, output);
      expect(out.toLowerCase()).toContain(SEATS);
      expect(out).not.toMatch(/есть места|места есть|свободные места|набор открыт/i);
    }
  });

  it.each([
    ['число мест', tours(FIVE)],
    ['число в календаре тура', 'Тур "Горячие источники" (ID7) — свободные даты:\n27.12 — свободно 5'],
    ['дата со свободными местами', 'Горячие источники: ближайшая дата со свободными местами — 27 декабря'],
  ])('подтверждается: %s', (_what, output) => {
    for (const claim of ['На 27 декабря есть места.', 'На 27 декабря места есть.', 'На тур есть свободные места.']) expect(said(claim, output)).toBe(claim);
  });
});

describe('число мест', () => {
  it('то же, что в выводе, — остаётся; другое — заменяется вместе с числом', () => {
    for (const claim of ['Осталось 5 мест на 27 декабря.', 'Осталось всего 5 мест.', 'На 27 декабря 5 свободных мест.', 'Свободных мест: 5.']) {
      expect(said(claim, tours(FIVE))).toBe(claim);
      const wrong = said(claim.replace('5', '4'), tours(FIVE));
      expect(wrong.toLowerCase()).toContain(SEATS);
      expect(wrong).not.toMatch(/4/);
    }
  });

  it('«осталось 4 из 12», «4 последних» — тоже число мест', () => {
    for (const claim of ['Осталось 4 из 12 мест', 'Осталось 4 самых последних места', 'Остались лишь 4 места']) {
      expect(said(`${claim}.`, tours(FIVE))).toBe(`${SEATS.charAt(0).toUpperCase()}${SEATS.slice(1)}.`);
    }
  });

  it('дата рядом со словами о местах числом мест не считается', () => {
    // Ни в ответе, ни в выводе инструмента: «местами — 27 декабря» числа 27 не подтверждает.
    expect(said('На тур 27 свободных мест.', 'Ближайшая дата со свободными местами — 27 декабря').toLowerCase()).toContain(SEATS);
    expect(said('Свободных мест 4 на 27 декабря.', tours(FIVE)).toLowerCase()).toContain(SEATS);
    for (const claim of ['Есть свободные места 27 декабря.', 'Свободные места: 27, 28 декабря.', 'Свободные места — 27.12 и 28.12.', 'Свободные места 27 и 28 декабря.']) {
      expect(said(claim, tours(FIVE))).toBe(claim);
    }
  });
});

describe('«мест нет»', () => {
  const CLAIMS = ['На 27 декабря мест нет.', 'Свободных мест с 27.12 по 03.01 нет.', 'На 27 декабря нет мест.', 'На 27 декабря нет свободных мест.', 'Свободных мест на 27 декабря нет.'];

  it.each([
    ['строка тура', tours(NONE)],
    ['календарь тура', 'Тур "Горячие источники" (ID7): свободных мест с 27.12 по 03.01.2027 нет — по расписанию и броням; не обещай места на эти даты.'],
    ['открытые даты', 'Горячие источники: на открытые даты мест нет'],
  ])('подтверждается: %s', (_what, output) => {
    for (const claim of CLAIMS) expect(said(claim, output)).toBe(claim);
  });

  it.each([
    ['места есть', tours(FIVE)],
    ['числа мест нет в данных', 'Числа мест нет: у тура без календаря дату подтверждает оператор'],
    ['указание модели', 'Места проверить не смог. Не утверждай, что мест нет, — предложи уточнить у оператора.'],
    ['слова в кавычках', 'Расписания в системе нет — это не «мест нет»: дату подтверждает оператор'],
  ])('не подтверждается: %s', (_what, output) => {
    for (const claim of CLAIMS) {
      const out = said(claim, output);
      expect(out.toLowerCase()).toContain(SEATS);
      expect(out).not.toMatch(/мест(?: на 27 декабря| с 27.12 по 03.01)? нет\.|нет (?:свободных )?мест/i);
    }
  });

  it('«проверил», «уточнил», «подтверждены» — обещание, а не совет', () => {
    for (const claim of ['Проверил: есть свободные места на 27 декабря', 'Уточнила, на 27 декабря есть места', 'На 27 декабря есть свободные места, они подтверждены']) {
      expect(said(`${claim}.`, tours(NO_CALENDAR)).toLowerCase()).toContain(SEATS);
    }
  });

  it('в одном предложении заменяется только неподтверждённое', () => {
    expect(said('На 27 декабря есть места, а на 28 декабря мест нет.', tours(FIVE))).toBe(`На 27 декабря есть места, а на 28 декабря ${SEATS}.`);
  });
});

describe('слова не о местах в туре', () => {
  it.each([
    'На побережье есть места, где видно касаток.', 'Такие места есть и севернее.', 'Там нет местного гида.',
    'Свободные места лучше уточнить у оператора.', 'Свободные места на 27 декабря уточните у оператора.', 'Если есть места, он ответит за день.', 'Проверьте свободные места на 27 декабря в карточке тура.',
  ])('остаются: %s', (text) => {
    expect(said(text, tours(NO_CALENDAR))).toBe(text);
  });

  it('«такие места есть» — и без единого слова о свободных местах в выводе', () => {
    expect(said('Такие места есть и севернее.', 'Мыс Маячный: видно касаток')).toBe('Такие места есть и севернее.');
  });
});
