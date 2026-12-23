/**
 * Цена запасного ответа сверяется с ценой ТОГО тура, о котором речь (ревью
 * безопасности #4531). До этого опора была общей, и перепутанные цены двух
 * туров подтверждали друг друга. О местах такой ответ не подтверждает ничего.
 */
import { describe, it, expect } from 'vitest';
import type { OfferTour } from '@/lib/kuzmich/offer-scope';
import { mentionsInLine } from '@/lib/kuzmich/answer-tour-cards';
import { checkAnswerPrices } from '@/lib/kuzmich/answer-quality';
import { guardOfferClaims, OFFER_HONEST_LINE, OFFER_PRICE_LINE } from '@/lib/kuzmich/offer-claim-guard';

const perPerson = (amount: number): OfferTour['price'] => ({ amount, unit: 'per_person', each: null });
const A: OfferTour = { id: '45', title: 'Дикие термальные источники', price: perPerson(9000) };
const B: OfferTour = { id: '51', title: 'Малкинские источники на день', price: perPerson(12000) };
const prices = (text: string, tours = [A, B]) => checkAnswerPrices(text, null, tours);
const guard = (text: string, tours = [A, B]) => guardOfferClaims(text, null, tours).text;

describe('цена — у своего тура', () => {
  it('перепутанные цены двух названных туров не остаются', () => {
    const swapped = '- «Дикие термальные источники» — 12 000 ₽\n- «Малкинские источники на день» — 9 000 ₽';
    expect(prices(swapped)).not.toMatch(/12 000|9 000/);
    expect(guard(swapped)).not.toMatch(/12 000|9 000/);
  });

  it('верные цены остаются — в списке, в одной строке и строкой ниже', () => {
    for (const text of [
      '- «Дикие термальные источники» — 9 000 ₽\n- «Малкинские источники на день» — 12 000 ₽',
      'Есть «Дикие термальные источники» — 9 000 ₽ и «Малкинские источники на день» — 12 000 ₽.',
      'Дикие термальные источники\nЦена: 9 000 ₽\n\nМалкинские источники на день\n- Стоимость: 12 000 ₽',
    ]) {
      expect(prices(text)).toBe(text);
      expect(guard(text)).toBe(text);
    }
  });

  it('два тура в одной строке, цены перепутаны — честная строка на месте каждой', () => {
    const out = guard('«Дикие термальные источники» — 12 000 ₽, «Малкинские источники на день» — 9 000 ₽.');
    expect(out.match(new RegExp(OFFER_PRICE_LINE, 'g'))).toHaveLength(2);
    expect(out).toContain('«Малкинские источники на день»');
  });

  it('цена до названия: один тур в строке — его цена, два — непонятно, чья', () => {
    expect(prices('За 9 000 ₽ с человека — «Дикие термальные источники».')).toContain('9 000 ₽');
    expect(prices('От 9 000 ₽: «Дикие термальные источники» или «Малкинские источники на день».')).not.toContain('9 000');
  });

  it('цены у тура в базе нет — и в ответе её нет', () => {
    expect(guard('«Дикие термальные источники» — 9 000 ₽', [{ ...A, price: null }])).not.toContain('9 000');
  });
});

describe('цена перед названием второго тура — не первого', () => {
  it('отдельным предложением: оно целиком о своём туре', () => {
    const wrong = '«Дикие термальные источники» — 9 000 ₽. За 9 000 ₽ — «Малкинские источники на день».';
    expect(guard(wrong).match(/9 000/g)).toHaveLength(1);
    expect(prices(wrong)).not.toContain('9 000');
    const right = '«Дикие термальные источники» — 9 000 ₽. За 12 000 ₽ — «Малкинские источники на день».';
    expect(guard(right)).toBe(right);
  });

  it('в том же предложении: до разделителя — первый, после него и до названия — неизвестно', () => {
    expect(guard('«Дикие термальные источники» на вездеходе, за 9 000 ₽ — «Малкинские источники на день».')).not.toContain('9 000');
    const right = '«Дикие термальные источники» — 8,5 часов, 9 000 ₽, а «Малкинские источники на день» — 12 000 ₽.';
    expect(guard(right)).toBe(right);
  });

  it('цена в следующем предложении — о туре, обычная фраза — нет', () => {
    const two = (tail: string) => guard(`«Малкинские источники на день». «Дикие термальные источники» — купание. ${tail}`);
    expect(two('Цена 9 000 ₽ с человека.')).toContain('9 000');
    expect(two('Такси обойдётся в 9 000 ₽.')).not.toContain('9 000');
  });
});

describe('следующий пункт — уже не о прошлом туре', () => {
  it('пункт о неизвестном туре не берёт цену у тура выше', () => {
    const text = '- «Дикие термальные источники» — 9 000 ₽\n- Купание у Ивана — 9 000 ₽';
    expect(prices(text)).toContain('«Дикие термальные источники» — 9 000 ₽');
    expect(prices(text)).not.toContain('Ивана');
    expect(prices('«Дикие термальные источники» — 9 000 ₽\nТур «Купание у Ивана» — 9 000 ₽')).not.toContain('Ивана');
    // Назван один тур, а рядом чужое название в кавычках.
    expect(prices('«Дикие термальные источники» — 9 000 ₽\nТур «Купание у Ивана» — 9 000 ₽', [A])).not.toContain('Ивана');
  });

  it('подпункт с отступом говорит о туре выше', () => {
    const text = '- Дикие термальные источники\n  - на человека 9 000 ₽';
    expect(prices(text)).toBe(text);
  });

  it('обычная фраза под двумя турами чужой цены не берёт, строка цены — берёт', () => {
    const list = 'Малкинские источники на день — 12 000 ₽\nДикие термальные источники — 9 000 ₽\n';
    for (const line of ['Такси до города стоит 9 000 ₽.', 'Места в гостинице — 9 000 ₽', 'Сезонная скидка 9 000 ₽', '- Входной билет 9 000 ₽']) {
      expect(prices(list + line), line).not.toContain(line);
    }
    for (const field of ['Цена: 9 000 ₽ с человека', 'Цены: от 9 000 ₽', 'Цена тура: 9 000 ₽', 'Цена за человека — 9 000 ₽', '- Стоимость 9 000 ₽']) {
      expect(prices(list + field), field).toContain(field);
    }
  });

  it('назван один тур — текст до названия о нём; туров нет — опоры нет', () => {
    expect(prices('Это стоит 9 000 ₽ с человека.\nТур — «Дикие термальные источники».', [A])).toContain('9 000');
    expect(prices('Это стоит 9 000 ₽ с человека.', [])).not.toContain('9 000');
  });
});

describe('места и дорогу запасной ответ не подтверждает ничем', () => {
  it.each([
    'есть места', 'нет мест', 'свободных мест 4', 'свободные места на субботу', 'набор открыт', 'осталось 2 места',
  ])('«%s» рядом с верной ценой — «уточнит оператор», цена остаётся', (said) => {
    const out = guard(`«Дикие термальные источники» — 9 000 ₽, ${said}.`);
    expect(out).toContain('9 000 ₽');
    expect(out).toContain(OFFER_HONEST_LINE);
    expect(out).not.toContain(said);
  });

  it('дорога — тоже', () => {
    expect(guard('Маршрут открыт, «Дикие термальные источники» — 9 000 ₽.')).toContain(OFFER_HONEST_LINE);
  });
});

describe('короткое название внутри длинного (ревью безопасности #4531)', () => {
  const short: OfferTour = { id: '1', title: 'Вулканы Камчатки', price: perPerson(9000) };
  const long: OfferTour = { id: '2', title: 'Большие Вулканы Камчатки', price: perPerson(50000) };
  const both = [short, long];

  it('цена короткого не подтверждает длинный, своя — подтверждает', () => {
    const wrong = prices('- «Большие Вулканы Камчатки» — 9 000 ₽\n- «Вулканы Камчатки» — 9 000 ₽', both);
    expect(wrong).not.toContain('Большие');
    expect(wrong).toContain('- «Вулканы Камчатки» — 9 000 ₽');
    const right = '- «Большие Вулканы Камчатки» — 50 000 ₽\n- «Вулканы Камчатки» — 9 000 ₽';
    expect(prices(right, both)).toBe(right);
    const line = '«Большие Вулканы Камчатки» — 50 000 ₽, «Вулканы Камчатки» — 9 000 ₽.';
    expect(prices(line, both)).toBe(line);
  });

  it('номер короткого тура в строке длинного — он тоже назван, а цена остаётся за длинным', () => {
    const line = '- Большие Вулканы Камчатки — 9 000 ₽, есть и покороче: ID1';
    expect(mentionsInLine(line, both).map((m) => m.tour.id)).toEqual(['2', '1']);
    expect(prices(line, both)).not.toContain('9 000');
  });

  it('короткий назван в другой строке — в строке длинного он места не забирает', () => {
    const text = '- Большие Вулканы Камчатки на пять дней — 9 000 ₽\n- Вулканы Камчатки — 9 000 ₽';
    expect(mentionsInLine(text.split('\n')[0], both).map((m) => m.tour.id)).toEqual(['2']);
    expect(prices(text, both)).not.toContain('Большие');
  });

  it('пункт с номером и словами своего названия спорит с коротким именем внутри — опоры нет ни у кого', () => {
    const five: OfferTour = { id: '8', title: 'Большие Вулканы Камчатки летом на вездеходе', price: perPerson(60000) };
    expect(prices('- Большие Вулканы Камчатки летом с вездеходом — 9 000 ₽, ID8', [short, five])).not.toContain('9 000');
  });

  it('пункт, узнанный по номеру, чужого названия внутри себя не забирает', () => {
    const line = '- Поездка в духе «Большие Вулканы Камчатки» на день, ID7';
    const byId: OfferTour = { id: '7', title: 'Джип-тур на Горелый', price: perPerson(7000) };
    expect(mentionsInLine(line, [long, byId]).map((m) => m.tour.id)).toEqual(['2', '7']);
  });

  it('длинное названо сокращённо — короткое внутри него цену не забирает', () => {
    const summer: OfferTour = { id: '3', title: 'Большие Вулканы Камчатки летом на вездеходе', shortTitle: 'большие вулканы камчатки', price: perPerson(60000) };
    expect(prices('«Большие Вулканы Камчатки» — 9 000 ₽', [short, summer])).not.toContain('9 000');
  });
});

describe('два похожих названия', () => {
  const two: OfferTour[] = [
    { id: '4', title: 'Большие Вулканы Камчатки летом на вездеходе (4 дня)', price: perPerson(40000) },
    { id: '5', title: 'Большие Вулканы Камчатки летом на вездеходе (5 дней)', price: perPerson(50000) },
  ];

  it('сокращение подходит обоим — чья цена, непонятно, и она не подтверждается', () => {
    expect(prices('«Большие Вулканы Камчатки летом на вездеходе» — 40 000 ₽', two)).not.toContain('40 000');
  });

  it('дословное название важнее пересказа, накрывшего то же место', () => {
    const line = 'Большие Вулканы Камчатки летом на вездеходе (5 дней) — 50 000 ₽';
    expect(prices(line, two)).toBe(line);
    expect(prices(line.replace('50 000', '40 000'), two)).not.toContain('40 000');
  });
});
