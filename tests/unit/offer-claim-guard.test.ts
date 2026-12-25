/**
 * Цена, места и статус маршрута — только из вывода инструмента этого хода.
 */
import { describe, it, expect } from 'vitest';
import { guardOfferClaims, OFFER_HONEST_LINE, OFFER_SEATS_NOTE, OFFER_PRICE_LINE, catalogToolRuns } from '@/lib/kuzmich/offer-claim-guard';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import type { ToolRun } from '@/lib/agents/eval/grounding';

describe('guardOfferClaims', () => {
  it('цену без инструмента заменяет честной строкой на месте цифры', () => {
    const out = guardOfferClaims('Тур стоит 28 000 ₽ за день.', []);
    expect(out.text).toBe(`Тур — ${OFFER_PRICE_LINE}.`);
    expect(out.text).toContain(OFFER_HONEST_LINE);
    expect(out.text).not.toContain('28 000');
    expect(out.removed).toHaveLength(1);
  });

  it('та же сумма в выводе инструмента — текст цел', () => {
    const runs: ToolRun[] = [{ name: 'get_tour', producedData: true, output: '«Рыбалка на кижуча» — 28 000 ₽ / чел./день' }];
    const text = 'Тур стоит 28 000 ₽ за день.';
    expect(guardOfferClaims(text, runs).text).toBe(text);
  });

  it('другая сумма, чем в инструменте, не проходит', () => {
    const runs: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'цена 28 000 ₽' }];
    const out = guardOfferClaims('Тур стоит 35 000 ₽.', runs).text;
    expect(out).toContain(OFFER_HONEST_LINE);
    expect(out).not.toContain('35 000');
  });

  it('каталог в контексте промпта цену не обосновывает — нужен инструмент', () => {
    const finished = finishKuzmichAnswer({
      surface: 'web',
      answer: 'Стоит 15 000 ₽.',
      question: 'Сколько стоит?',
      toolRuns: [],
      context: 'Каталог: тур «Сплав» — 15 000 ₽',
    });
    expect(finished.text).toContain(OFFER_HONEST_LINE);
    expect(finished.text).not.toContain('15 000');
  });

  it('«мест нет» без инструмента заменяется', () => {
    const out = guardOfferClaims('На эти даты мест нет.', null).text;
    expect(out).toContain(OFFER_HONEST_LINE);
    expect(out).not.toMatch(/мест нет\./);
  });

  it('«мест нет» опирается на вывод get_tour_availability', () => {
    const runs: ToolRun[] = [{ name: 'get_tour_availability', producedData: true, output: 'id 17: свободных мест нет (проверено сегодня)' }];
    const text = 'На эти даты мест нет.';
    expect(guardOfferClaims(text, runs).text).toBe(text);
  });

  it('«маршрут закрыт» без инструмента заменяется', () => {
    const out = guardOfferClaims('Сейчас маршрут закрыт из-за снега.', []).text;
    expect(out).toContain(OFFER_HONEST_LINE);
    expect(out).not.toMatch(/закрыт|снег/);
  });

  it('статус маршрута из инструмента остаётся', () => {
    const runs: ToolRun[] = [{ name: 'get_place_info', producedData: true, output: 'перевал закрыт, снег, техника не проходит' }];
    const text = 'Сегодня перевал закрыт.';
    expect(guardOfferClaims(text, runs).text).toBe(text);
  });

  it('честный отказ рядом снимает проверку только с того, о чём он сам', () => {
    expect(guardOfferClaims('Маршрут открыт, цену уточнит оператор.', []).text).toBe(`Статус маршрута ${OFFER_HONEST_LINE}.`);
    expect(guardOfferClaims('От 9 000 ₽, точную дату уточнит оператор.', []).text).not.toContain('9 000');
    expect(guardOfferClaims('Мест не подтверждаю, перевал закрыт.', []).text).not.toContain('закрыт');
    for (const claim of ['Маршрут открыт, подтверждает оператор.', 'Дорога открыта весь день или закрыта ночью.', 'Маршрут открыт и цену уточнит оператор.', 'Маршрут открыт — цену уточнит оператор.', 'Маршрут закрыт — уточнит оператор.', 'Дорога открыта: подтверждает оператор.']) {
      expect(guardOfferClaims(claim, []).text).toBe(`Статус маршрута ${OFFER_HONEST_LINE}.`);
    }
    for (const claim of ['Цена ниже, чем у других, дату уточнит оператор.', 'Цена ниже — уточнит оператор.', 'Цена, ниже, чем у других, уточнит оператор.', 'Цена — выгодная, дату уточнит оператор.', 'Низкая цена, дату уточнит оператор.', 'Выгодная цена — уточнит оператор.', 'У нас самая доступная цена, дату уточнит оператор.']) {
      expect(guardOfferClaims(claim, []).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    }
    for (const claim of ['Тур стоит 9000, дату уточнит оператор.', 'Цена от 9000 — уточнит оператор.', 'Цена 9000, уточнит оператор.', 'Цена: 9 000, точнее уточнит оператор.', 'Стоимость 9000, уточнит оператор.', 'Стоимость — 9 000.', 'От 9 000, точнее уточнит оператор.']) {
      expect(guardOfferClaims(claim, []).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    }
    for (const honest of ['Точную цену уточнит оператор.', 'Обед входит в стоимость, дату уточнит оператор.', 'Стоимость уточнит оператор.', 'Цена — уточнит оператор.', 'Цена и даты: уточнит оператор.', 'Цена — уточнит оператор, лучше спросить заранее.', 'Дорога открыта или нет — уточнит оператор.', 'Дорога открыта или нет, скажут в МЧС.', 'Маршрут открыт или нет, уточнит оператор.', 'Дорога открыта сейчас или нет, уточнит оператор.', 'Группа от 4, цену уточнит оператор.', 'Дорога открыта или закрыта, уточнит оператор.']) {
      expect(guardOfferClaims(honest, []).text).toBe(honest);
    }
  });

  it('сумма без знака рубля сверяется с выводом сама', () => {
    const runs: ToolRun[] = [{ name: 'get_tours', producedData: true, output: 'ID7: «Горячие источники» 15 000 ₽/чел' }];
    for (const claim of ['Цена 9000, уточнит оператор.', 'Стоимость — 9 000.', 'Тур стоит 9000.', 'От 9 000 с человека.', 'Цена от 9000.', 'Цена 9 тысяч.', 'Тур стоит 12,5 тыс. с человека.', '9 тысяч рублей с человека.', 'Около 9 тыс. ₽, уточнит оператор.']) {
      expect(guardOfferClaims(claim, runs).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    }
    expect(guardOfferClaims('Тур стоит 15 000 ₽, а для детей цена 3000.', runs).text).toBe('Тур стоит 15 000 ₽, а для детей — цену не подтверждаю, данных нет — уточнит оператор.');
    expect(guardOfferClaims('Тур стоит 15 000 ₽, для группы — 40 тысяч рублей.', runs).text).not.toContain('40');
    expect(guardOfferClaims('Детям цена 3000, взрослым 15 500 ₽.', runs).text).not.toMatch(/3000|15 500/);
    expect(guardOfferClaims('Детям 3 000 ₽, цена 9000 тур по морю.', runs).text).toContain('тур по морю');
    const range: ToolRun[] = [{ name: 'make_trip_plan', producedData: true, output: 'Бюджет от 5 000 до 7 000 ₽, жильё 2 000–3 000 ₽' }];
    for (const claim of ['Бюджет от 5 000 до 7 000 ₽.', 'Жильё 2 000–3 000 ₽.', 'Жильё от 2 000 до 3 000 ₽.', 'Бюджет от 5 до 7 тысяч рублей.']) expect(guardOfferClaims(claim, range).text).toBe(claim);
    expect(guardOfferClaims('Бюджет от 4 000 до 7 000 ₽.', range).text).not.toContain('4 000');
    for (const claim of ['Цена от 5 000 до 9 000 ₽.', 'Цена от 4 000 до 9 000 ₽.', 'Цена 5 000–9 000 ₽.', 'От 4 000 до 9 000 ₽.']) expect(guardOfferClaims(claim, range).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    for (const claim of ['Цена от 15 000 до 90 000.', 'Цена 15 000–90 000.', 'Цена от 15 000 до 90 000 рублей.', 'Цена от 1 до 15 тысяч рублей.', 'Стоит 1–15 тысяч.', 'От 15 до 90 тысяч за человека.']) {
      expect(guardOfferClaims(claim, runs).text, claim).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    }
    for (const claim of ['Бюджет от 5 до 7 тысяч.', 'Цена от 5 000 до 7 000.', 'Цена 2–3 тысячи рублей.', 'Подъём от 2 до 3 тысяч метров.', 'Ходьбы от 500 до 900 метров.']) expect(guardOfferClaims(claim, range).text, claim).toBe(claim);
    for (const claim of ['Цены: 5 000–15 000 ₽.', 'Цена от 5 000 до 15 000 ₽.', 'Туры с 5 000 до 15 000 рублей.', 'Тур 5 000 – 15 000 ₽ за человека.']) {
      expect(guardOfferClaims(claim, runs).text, claim).not.toMatch(/\d/);
      expect(guardOfferClaims(claim, runs).text, claim).toContain(OFFER_HONEST_LINE);
    }
    for (const claim of [
      'Тур стоит 15 000 ₽, для детей 3 000.', 'Взрослым 15 000 ₽, детям 3 000.', 'Тур стоит 15 000 ₽, 3 000 для детей.', 'Тур стоит 15 000 ₽, 3 000 — детям.', 'Тур стоит 15 000 ₽, трансфер — 3 000.', 'Тур — 3 000 за чел.', 'Тур — 3 000 за двоих.',
      'Аренда 3 000 в сутки.', 'Тур стоит 15 000 ₽, доплата 3 тысячи и залог.',
    ]) {
      expect(guardOfferClaims(claim, runs).text, claim).not.toMatch(/(?<!1?\d )3 000|3 тысячи/);
      expect(guardOfferClaims(claim, runs).text.toLowerCase(), claim).toContain(OFFER_HONEST_LINE);
    }
    for (const claim of ['Для детей 15 000.', '15 000 для детей.', 'Для детей 500 метров по тропе.', 'Трансфер 300 км.', 'Дети 2015 года рождения едут бесплатно.', 'Билет 1200-й.']) expect(guardOfferClaims(claim, runs).text, claim).toBe(claim);
    // Сумму, которую не прочесть, подтвердить нечем, даже если другая сумма в выводе есть.
    for (const claim of ['Цена 2 млн ₽.', 'Цена 2 миллиона рублей.', 'Тур — 2 млн ₽.', 'Тур стоит 15 000 ₽, вертолёт — 2 млн ₽.', 'Цена — пять тысяч.', 'Стоит девять тысяч рублей.', 'Тур — девять тысяч рублей.', 'Тур стоит 90.', 'Цена — пятьсот рублей.', 'Цена двести евро.', 'Цена 20к.', 'Тур — 20 т.р.', 'Тур — 20 т. р.', 'Тур 20 тыр.'])
      expect(guardOfferClaims(claim, runs).text, claim).toBe('Цену не подтверждаю, данных нет — уточнит оператор.');
    const otherSums = [{ name: 't', producedData: true, output: 'взрослым 15 000 ₽, детям 12 000 ₽' }];
    for (const claim of ['Тур стоит 90.', 'Цена — пять рублей.', 'Цена — пятьдесят евро.', 'Цена 2 млн.']) expect(guardOfferClaims(claim, otherSums).text, claim).toContain(OFFER_HONEST_LINE);
    for (const claim of ['Подъём 3 тысячи метров, цена указана за человека.', 'Цена в евро не указана.', 'Цена указана в рублях.', 'Извержение длилось тысячи лет.', 'Тур стоит 15 тысяч рублей.']) expect(guardOfferClaims(claim, runs).text, claim).toBe(claim);
    // «20k» латиницей — та же сумма, что «20к» (проба 24.12); «8km» и «8kg» — не сумма
    for (const claim of ['Цена 20k.', 'Цена 20K.', 'Тур — 20k ₽.', 'Тур — 20k.']) expect(guardOfferClaims(claim, runs).text, claim).toBe('Цену не подтверждаю, данных нет — уточнит оператор.');
    for (const claim of ['Маршрут 8km, тур стоит 15 000 ₽.', 'Груз до 8kg, тур стоит 15 000 ₽.']) expect(guardOfferClaims(claim, runs).text, claim).toBe(claim);
    expect(guardOfferClaims('Тур — 20 000 р. с человека.', runs).text).toContain(OFFER_HONEST_LINE);
    expect(guardOfferClaims('Тур — 15 000 р. с человека, рейс 2 р. в день.', runs).text).toBe('Тур — 15 000 р. с человека, рейс 2 р. в день.');
    // Прочитанная сумма рядом за непрочитанную не отвечает: «обед стоит 90» сверить не с чем.
    for (const claim of ['Тур стоит 15 000 ₽, обед стоит 90.', 'Обед стоит 90, тур стоит 15 000 ₽.', 'Тур стоит 15 000 ₽ и обед стоит 90.', 'Тур стоит 15 000 ₽ (обед стоит 90).'])
      expect(guardOfferClaims(claim, runs).text, claim).toBe('Цену не подтверждаю, данных нет — уточнит оператор.');
    for (const claim of ['Тур стоит 15 000 ₽, евро не принимают.', 'Тур стоит 15 000 ₽ и длится 3 дня.', 'Тур стоит 15 000 ₽, дорога стоит 30 минут.', 'Тур стоит 15 000 ₽, цена указана в рублях.']) expect(guardOfferClaims(claim, runs).text, claim).toBe(claim);
    for (const claim of ['Цена 15 000 долл.', 'Цена 15 000 долларов.', 'Депозит 15 000 у.е.', 'Цена 15 000 тенге.', 'Цена 15 000 иен.', 'Цена 15 000 £.']) expect(guardOfferClaims(claim, runs).text, claim).toContain(OFFER_HONEST_LINE);
    expect(guardOfferClaims('Цена 100 долл.', [{ name: 't', producedData: true, output: 'цена 100 USD' }]).text).toBe('Цена 100 долл.');
    // Валюта — часть суммы: рубли из вывода доллары не подтверждают.
    for (const claim of ['Тур стоит 15 000 $ за человека.', 'Цена 15 000 €.', 'Цена 15 000 юаней, 15 000 ¥.', 'Цена 15 000 USD.', 'Цена 15 000 CNY.', 'Цена 15 000 EUR.', 'Цена 15 000 yuan.']) expect(guardOfferClaims(claim, runs).text, claim).toContain(OFFER_HONEST_LINE);
    expect(guardOfferClaims('Тур стоит 200 $.', [{ name: 't', producedData: true, output: 'цена 200 USD' }]).text).toBe('Тур стоит 200 $.');
    for (const claim of ['От 15 000 до 90 тысяч.', 'Цена 15 000–90 тыс.', 'От 15 000 до 90 тысяч рублей.', 'Цены: 15 000–90 000 ₽.']) expect(guardOfferClaims(claim, runs).text, claim).not.toContain('90');
    for (const claim of ['Лето 2027 — 15 000 ₽.', 'Группа 10 — 15 000 ₽.', 'Выезд 27.12 — 15 000 ₽.', 'Тур за 6–8 часов, 15 000 ₽.']) expect(guardOfferClaims(claim, runs).text, claim).toBe(claim);
    expect(guardOfferClaims('Стоимость 15 000 за человека, 60 000 за группу.', runs).text).not.toContain('60 000');
    expect(guardOfferClaims('Выходит 40 тысяч за группу.', runs).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    for (const claim of ['Цена 15000.', 'Стоимость — 15 000.', 'Тур стоит 15 000.', 'Цена от 15 000, дату уточнит оператор.', 'Цена 15 тысяч.', '15 тысяч рублей с человека.', 'Подъём от 1500 метров.', 'Группы от 100 до 150 человек.', 'Собираем группу от 100 туристов.', 'Звоните: 8 900 000 00 00.', 'Тур 15 000 за человека.', 'Высоты от 500 до 900 метров.', 'Высота от 3 тысяч метров.', 'Вулкану 10 тысяч лет.', 'Цена указана за человека.', 'От 5 лет.']) {
      expect(guardOfferClaims(claim, runs).text).toBe(claim);
    }
    const two: ToolRun[] = [...runs, { name: 'get_tours', producedData: true, output: 'ID8: «Горелый» 9 000 ₽/чел' }];
    expect(guardOfferClaims('Цена у Горелого ниже.', two).text).toBe('Цена у Горелого ниже.');
    const tenths: ToolRun[] = [{ name: 'get_tours', producedData: true, output: 'ID9: «Авача» 12 500 ₽/чел' }];
    expect(guardOfferClaims('Тур стоит 12,5 тыс. с человека.', tenths).text).toBe('Тур стоит 12,5 тыс. с человека.');
    expect(guardOfferClaims('Цена ниже, чем у других.', runs).text).toBe(`Цену ${OFFER_HONEST_LINE}.`);
    for (const claim of ['Цена 27 декабря, уточнит оператор.', 'Стоимость 3 дня уточнит оператор.', 'Стоимость 3 дней зависит от группы.', 'Стоимость 2 человек уточнит оператор.']) {
      expect(guardOfferClaims(claim, []).text).toBe(claim);
    }
  });

  it('честный отказ «подтверждает оператор» не трогается', () => {
    const text = 'Цену и наличие мест подтверждает оператор.';
    expect(guardOfferClaims(text, []).text).toBe(text);
  });

  it('предложение без цены и мест остаётся, соседнее с выдуманной ценой — нет', () => {
    const out = guardOfferClaims('Озеро красивое. Тур стоит 40 000 ₽.', []);
    expect(out.text).toContain('Озеро красивое.');
    expect(out.text).toContain(OFFER_HONEST_LINE);
    expect(out.text).not.toContain('40 000');
  });

  it('имя тура рядом с выдуманной ценой остаётся, цена — нет', () => {
    const out = guardOfferClaims(
      'У «Местечка Камчатка» один тур: «Вулкан Толбачик (вертолёт)» — 165 000 ₽.',
      [],
    );
    expect(out.text).toContain('Вулкан Толбачик (вертолёт)');
    expect(out.text).toContain(OFFER_HONEST_LINE);
    expect(out.text).not.toContain('165 000');
  });

  it('витрина этого хода (catalog) обосновывает свою цену', () => {
    const text = '«К вулкану» — 180 000 ₽.';
    const runs = catalogToolRuns(text);
    expect(guardOfferClaims(text, runs).text).toBe(text);
  });

  it('пустой вывод инструмента цену не обосновывает', () => {
    const runs: ToolRun[] = [{ name: 'get_tour', producedData: false, output: 'не нашли. 12 000 ₽' }];
    const out = guardOfferClaims('Стоит 12 000 ₽.', runs).text;
    expect(out).toContain(OFFER_HONEST_LINE);
    expect(out).not.toContain('12 000');
  });
});

// Тест планировщика владельца 21.11: строка «не подтверждаю…» висела первой
// строкой ответа без контекста. Защита та же, место — рядом с цифрой.
describe('guardOfferClaims: строка рядом с цифрой, без ложных срабатываний', () => {
  it('строка встаёт на место цены в пункте плана, пункт и его смысл на месте', () => {
    const out = guardOfferClaims('- День 2. Горелый — 15 000 ₽ за человека (Андрей Запорожец).\n- День 3. Отдых.', []);
    expect(out.text).toBe(`- День 2. Горелый — ${OFFER_PRICE_LINE} (Андрей Запорожец).\n- День 3. Отдых.`);
  });

  it('переводы строк сохраняются: список не склеивается в одну строку', () => {
    const text = 'Два момента:\n- День 6 пустой, план соберётся полнее.\n- Тур стоит 99 000 ₽.';
    const out = guardOfferClaims(text, []).text;
    expect(out.split('\n')).toHaveLength(3);
    expect(out).not.toMatch(/полнее\. -/);
  });

  it('цены из инструмента плана — текст цел (копейки в выводе, пробелы в ответе)', () => {
    const runs: ToolRun[] = [{ name: 'make_trip_plan', producedData: true, output: 'День 2. Горелый — от 15000.00 ₽/чел.\nИтого на группу из 2 чел.: 70 000 ₽' }];
    const text = 'День 2. Горелый — от 15 000 ₽ за человека. Итого на двоих 70 000 ₽.';
    const out = guardOfferClaims(text, runs);
    expect(out.text).toBe(text);
    expect(out.removed).toHaveLength(0);
  });

  it('«от 5 лет», «от 7 дней» — не цена: без инструмента предложение цело', () => {
    const text = 'Облёт подойдёт детям от 5 лет. Берите поездку от 7 дней.';
    expect(guardOfferClaims(text, []).text).toBe(text);
  });

  it('выдуманная цена рядом с подтверждённой — заменяется только она', () => {
    const runs: ToolRun[] = [{ name: 'make_trip_plan', producedData: true, output: 'Горелый — 15 000 ₽' }];
    const out = guardOfferClaims('Горелый — 15 000 ₽, бухта — 22 000 ₽.', runs).text;
    expect(out).toContain('15 000 ₽');
    expect(out).not.toContain('22 000');
    expect(out).toContain(OFFER_PRICE_LINE);
  });

  it('ни одного голого OFFER_HONEST_LINE отдельной строкой', () => {
    const answer = 'Собрал план.\n\nТур стоит 28 000 ₽.\n\nНа даты мест нет.\n\nМаршрут закрыт.';
    const out = guardOfferClaims(answer, []).text;
    for (const para of out.split(/\n+/)) expect(para.trim()).not.toBe(OFFER_HONEST_LINE);
    expect(out).not.toMatch(/28 000|мест нет\.|Маршрут закрыт/);
  });

  it('число мест в строке таблицы сверяется, хотя слово «мест» стоит в шапке', () => {
    const DAYS = '27.12: свободно 4\n28.12: мест нет';
    const guard = (rows: string[], output: string) => guardOfferClaims(rows.join('\n'), [{ name: 'get_tours', producedData: true, output }]);
    const same = (rows: string[], output: string) => expect(guard(rows, output)).toEqual({ text: rows.join('\n'), removed: [] });
    const HEAD = ['| Тур | Мест |', '|---|---|'];
    same([...HEAD, '| Горячие источники | 5 |'], 'Мест: 5');
    same([...HEAD, '| Горячие источники | нет |'], 'Мест: нет свободных');
    same(['| Дата | Свободных мест |', '|:--|--:|', '| 27 декабря | **4** |', '| 28 декабря | 0 |'], DAYS);
    same(['| Date | Seats left |', '|---|---|', '| Dec 27 | 4 |', '| Dec 28 | no |'], DAYS);
    same(['| 日期 | 名额 |', '|---|---|', '| 12月27日 | 4 |', '| 12月28日 | 无 |'], DAYS);
    // О карте: «Место» в шапке — не места в туре.
    same(['| Место | Высота |', '|---|---|', '| Горелый | 1829 |'], 'Мест: 5');
    // Неверная ячейка меняется одна, строка и таблица остаются.
    const wrong = guard([...HEAD, '| Горячие источники | 4 |', '| Горелый | 5 |'], 'Мест: 5');
    expect(wrong.text).toBe('| Тур | Мест |\n|---|---|\n| Горячие источники | уточнит оператор |\n| Горелый | 5 |');
    expect(wrong.removed).toEqual(['| Горячие источники | 4 |']);
    expect(guard([...HEAD, '| Горячие источники | есть |'], 'Мест: нет свободных').text).toContain('| Горячие источники | уточнит оператор |');
    expect(guard([...HEAD, '| Горячие источники | нет |'], 'Мест: 5').text).toContain('| Горячие источники | уточнит оператор |');
    expect(guard(['| Date | Seats |', '|---|---|', '| Dec 28 | 4 |'], DAYS).text).toContain('| Dec 28 | operator will confirm |');
    expect(guard(['| 日期 | 名额 |', '|---|---|', '| 12月28日 | 4 |'], DAYS).text).toContain('| 12月28日 | 以运营商确认为准 |');
    expect(guard([...HEAD, '| Горячие источники | **4** |'], 'Мест: 5').text).toContain('| Горячие источники | уточнит оператор |');
    // Под шапкой не число — что там, проверка не знает: строка об операторе остаётся.
    expect(guard([...HEAD, '| Горячие источники | мало |'], 'Расписания в системе нет').text).toContain(OFFER_SEATS_NOTE);
    // Две таблицы с одной шапкой отвечают каждая за себя.
    for (const rows of [['мало', 'нет'], ['нет', 'мало']]) expect(guard([...HEAD, `| А | ${rows[0]} |`, '', ...HEAD, `| Б | ${rows[1]} |`], 'Мест: нет свободных').text).toContain(OFFER_SEATS_NOTE);
    // После таблицы шапка больше не действует.
    same([...HEAD, '| Горелый | 5 |', '', '| Тур | Дней |', '|---|---|', '| Горелый | 4 |'], 'Мест: 5');
  });


  it('своя честная строка об одном дне не снимает оговорку с другого', () => {
    const NONE = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" | Мест: нет свободных' }];
    const guarded = guardOfferClaims('На 27 декабря есть места. На 28 декабря запись открыта.', NONE).text;
    expect(guarded).toContain('наличие мест не подтверждаю');
    expect(guarded).toContain(OFFER_SEATS_NOTE);
    // Одна честная строка второй такой же не требует; слова модели об операторе — тоже.
    expect(guardOfferClaims('На 27 декабря есть места.', NONE).text).not.toContain(OFFER_SEATS_NOTE);
    expect(guardOfferClaims('5 seats left on December 27.', NONE).text).toBe('Seat availability not confirmed by our data, the operator will confirm.');
    expect(guardOfferClaims('На 28 декабря запись открыта. Наличие мест подтвердит оператор.', NONE).text).not.toContain(OFFER_SEATS_NOTE);
  });


  it('место сбора — не места в туре: оговорку оно не снимает', () => {
    const NONE = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" | Мест: нет свободных' }];
    for (const other of ['Место сбора уточнит оператор.', 'Место встречи подтвердит оператор.', 'Место для посадки уточнит оператор.', 'Место, где вас встретят, уточнит оператор.', 'Место и время уточнит оператор.', 'Время и место подтвердит оператор.', 'Место на карте уточнит оператор.', 'Места на карте уточнит оператор.', 'Места и время сбора уточнит оператор.'])
      expect(guardOfferClaims(`На 27 декабря ещё можно записаться. ${other}`, NONE).text, other).toContain(OFFER_SEATS_NOTE);
    for (const seats of ['Место на вас подтвердит оператор.', 'Место в группе подтвердит оператор.', 'Количество мест уточнит оператор.', 'Места подтвердит оператор.', 'Наличие мест уточнит оператор.'])
      expect(guardOfferClaims(`На 27 декабря ещё можно записаться. ${seats}`, NONE).text, seats).not.toContain(OFFER_SEATS_NOTE);
  });

  describe('колонка мест названа по-своему', () => {
    const FIVE_SEATS = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | Мест: 5 | Ближайшая дата: 27 декабря' }];
    const table = (head: string, cell: string, first = 'Тур'): string => `| ${first} | ${head} |\n|---|---|\n| Горелый | ${cell} |`;
    it.each(['Количество мест', 'Кол-во мест', 'Наличие мест', 'Есть места', 'Свободно', 'Осталось', 'Мест в группе', 'Наличие', 'Number of seats', 'Seats free', 'Availability', '名额数', '剩余座位数'])('%s', (head) => {
      expect(guardOfferClaims(table(head, '10'), FIVE_SEATS).text).not.toContain('10');
      expect(guardOfferClaims(table(head, '5'), FIVE_SEATS).text).toBe(table(head, '5'));
    });
    it.each(['[10](https://vedarai.ru/t/7)', '<a href="/t/7">10</a>'])('число в ячейке за ссылкой: %s', (cell) => {
      expect(guardOfferClaims(table('Мест', cell), FIVE_SEATS).text).toBe(table('Мест', 'уточнит оператор'));
      expect(guardOfferClaims(table('Мест', cell.replace('10', '5')), FIVE_SEATS).text).toContain(cell.replace('10', '5'));
    });
    it.each([['座位数', '团'], ['Всего мест', 'Тур'], ['Мест в автобусе', 'Тур'], ['Total seats', 'Тур'], ['Наличие', 'Снаряжение'], ['Интересных мест', 'Маршрут']])('не о свободных местах: %s', (head, first) => {
      expect(guardOfferClaims(table(head, '10', first), FIVE_SEATS).text).toContain('| 10 |');
    });
    it('вторая таблица без пустой строки не наследует чужую колонку', () => {
      const two = `${table('Мест', '5')}\n| Мест | Тур |\n|---|---|\n| 10 | Горелый |`;
      expect(guardOfferClaims(two, FIVE_SEATS).text).toBe(two.replace('| 10 |', '| уточнит оператор |'));
      const other = `${table('Мест', '5')}\n| Маршрут | Километров |\n|---|---|\n| Горелый | 10 |`;
      expect(guardOfferClaims(other, FIVE_SEATS).text).toBe(other);
    });
  });

  it('число за ссылкой сверяется так же, как голое', () => {
    const FIVE_SEATS = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | Мест: 5 | Ближайшая дата: 27 декабря | 9 000 ₽' }];
    for (const said of ['Мест: [4](https://vedarai.ru/t/7).', 'Мест: <a href="/t/7">4</a>.', 'На 27 декабря [4](/t/7) свободных места.', 'Мест: ~4.', 'Мест: «4».', 'Seats: [4](/t/7).', '[4](/t/7) seats left.', 'Цена: [8 000](/t/7) ₽.'])
      expect(guardOfferClaims(said, FIVE_SEATS).text, said).not.toMatch(/(?<!\/t\/)\b[48]\b/);
    expect(guardOfferClaims('Мест: [5](/t/7).', FIVE_SEATS).text).toBe('Мест: 5.');
    expect(guardOfferClaims('Горелый — вулкан к югу от города [1](/places/7).', FIVE_SEATS).text).toBe('Горелый — вулкан к югу от города [1](/places/7).');
  });


  it('«цена около 8000» без знака рубля сверяется, как и «цена 8000»', () => {
    const nine = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽' }];
    for (const wrong of ['Цена около 8000.', 'Тур стоит примерно 8 000.', 'Стоимость — около 15 тысяч.']) expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const right of ['Цена около 9000.', 'Тур стоит примерно 9 000.', 'Высота около 1829 метров.', 'Идти около 8000 шагов.']) expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  it('«в наличии 4» без слова «места» — тоже число мест', () => {
    const NONE = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" | Мест: нет свободных' }];
    const RENT = { name: 'search_gear', producedData: true, output: 'Прокат: снегоход, лыжи, лодка, внедорожник, сноуборд, велосипед, катер, байдарка, каяк, квадроцикл, машина, джип, палатка, рюкзак — цены по запросу.' };
    for (const said of ['Да, в наличии: 4.', 'В наличии 4.', 'В наличии — 4.', 'На 27 декабря в наличии 4.', 'На 27.12 в наличии: 4.', '- В наличии 4', '1. В наличии: 4', 'В пятницу в наличии 4.', '— В наличии 4', 'На 27 декабря: в наличии 4.', '27.12 — в наличии 4.', 'В среду — в наличии 4.', 'Тур «Горячие источники»: в наличии 4.', 'Осталось 7 свободных из 12.', 'Осталось 7 свободных.', 'Осталось 7 свободных из 12 мест.', 'Осталось 7 свободных на 27 декабря.', 'Осталось 7 свободных в субботу.', 'Осталось 7 свободных на эту субботу.', 'Осталось 7 свободных на эту дату.', 'Осталось 7 свободных в группе.', 'Осталось 7 свободных для вас.', 'Осталось 7 свободных для двоих.', 'Осталось 7 свободных на рейс.', 'Осталось 7 свободных на дату.', 'Осталось 7 свободных в ближайшую субботу.'])
      expect(guardOfferClaims(said, NONE).text, said).toContain('аличие мест не подтверждаю');
    const priced = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽ | 900 ₽' }];
    for (const sum of ['Сейчас в наличии: 9 000 ₽.', 'Сейчас в наличии 900 ₽.']) expect(guardOfferClaims(sum, priced).text, sum).toBe(sum);
    // Замечание бота и ревью безопасности 24.12: склад назван вещами, а тур, дата или название в кавычках перед «в наличии» — снова о местах.
    for (const tour of ['В палаточном туре в наличии 4.', 'Тур с ночёвкой в палатках, на 27 декабря в наличии 4.', 'В снегоходном туре в наличии 4.', 'Тур с проживанием в гостинице: в наличии 4.', 'В машине в наличии 4.',
      'На складе тура на завтра в наличии 4.', 'Тур «Домик на берегу»: в наличии 4.', 'Тур с палатками: в наличии 4.', '«Домик на берегу»: в наличии 4.', '"Домик на берегу": в наличии 4.', '“Домик на берегу”: в наличии 4.',
      'По брони палатки: в наличии 4.', 'Бронь, палатки: в наличии 4.', 'Экскурсия, палатки: в наличии 4.', 'Поездка, палатки: в наличии 4.', 'Рейс, палатки: в наличии 4.', 'Выезд, палатки: в наличии 4.', 'Заезд, палатки: в наличии 4.',
      'Группа, палатки: в наличии 4.', 'Тур, палатки: в наличии 4.', 'В туре палатки: в наличии 4.', 'Для туров палатки: в наличии 4.', 'Завтра палатки, в наличии 4.', 'На эту дату палатки, в наличии 4.', 'Сегодня палатки, в наличии 4.', 'Послезавтра палатки, в наличии 4.', 'В выходные палатки, в наличии 4.', 'В субботу палатки, в наличии 4.',
      'В понедельник палатки, в наличии 4.', 'Во вторник палатки, в наличии 4.', 'В среду палатки, в наличии 4.', 'В четверг палатки, в наличии 4.', 'В пятницу палатки, в наличии 4.', 'В воскресенье палатки, в наличии 4.',
      '27-го палатки, в наличии 4.', '27.12 палатки, в наличии 4.', '27 декабря палатки, в наличии 4.'])
      expect(guardOfferClaims(tour, NONE).text, tour).toContain('аличие мест не подтверждаю');
    for (const gear of ['Снегоходы: в наличии 4.', 'Лыжи: в наличии 4.', 'Лыж в наличии 4.', 'Лодки у нас в наличии, 4.', 'Лодок в наличии 4.', 'Внедорожники: в наличии 4.', 'Сноуборды: в наличии 4.', 'Велосипеды: в наличии 4.',
      'Катера: в наличии 4.', 'Байдарки: в наличии 4.', 'Каяки: в наличии 4.', 'Квадроциклы: в наличии 4.', 'Машины: в наличии 4.', 'Джипы: в наличии 4.', 'Палаток в наличии 4.', 'Палатка: в наличии 4.', 'Туристам палатки: в наличии 4.', 'К завтраку палатки: в наличии 4.', 'Датчики и палатки: в наличии 4.',
      'Снегоходов в наличии 4.', 'Сноубордов в наличии 4.', 'Велосипедов в наличии 4.', 'Лодка: в наличии 4.', 'Катеров в наличии 4.', 'Байдарок в наличии 4.', 'Каяков в наличии 4.', 'Квадроциклов в наличии 4.', 'Машин в наличии 4.',
      'Внедорожников в наличии 4.', 'Джипов в наличии 4.', 'Лыжа: в наличии 4.']) {
      // Ревью безопасности 24.12: вещь читается складом, только когда её назвал вывод этого хода; без него число некому подтвердить.
      expect(guardOfferClaims(gear, [...NONE, RENT]).text, gear).toBe(gear);
      expect(guardOfferClaims(gear, NONE).text, gear).toContain('аличие мест не подтверждаю');
    }
    // Название тура из вывода без кавычек и без слова «тур»: «в наличии N» — число его мест, и оно сверяется (замечание бота 24.12).
    const cabin = [{ name: 'get_tours', producedData: true, output: 'ID7: "Домик на берегу" | Мест: нет свободных' }];
    expect(guardOfferClaims('Домик на берегу: в наличии 4.', cabin).text).toBe('Домик на берегу: наличие мест не подтверждаю, данных нет — уточнит оператор.');
    // Ревью безопасности 24.12: название тура в кавычках домиками на складе не считается; о домиках сказал вывод о жилье — число о них.
    const lodging = { name: 'search_accommodations', producedData: true, output: 'Гостевой домик у моря — 5 000 ₽/сутки.' };
    expect(guardOfferClaims('Домики: в наличии 4.', cabin).text).toBe('Домики: наличие мест не подтверждаю, данных нет — уточнит оператор.');
    expect(guardOfferClaims('Домики: в наличии 4.', [...cabin, lodging]).text).toBe('Домики: в наличии 4.');
    const quoted = [{ name: 'get_tours', producedData: true, output: 'ID7: «Домик на берегу» | Мест: нет свободных' }];
    expect(guardOfferClaims('Домик на берегу: в наличии 4.', quoted).text).toBe('Домик на берегу: наличие мест не подтверждаю, данных нет — уточнит оператор.');
    // Места у тура есть, а число названо другое — оно не проходит; верное число остаётся.
    const four = [{ name: 'get_tours', producedData: true, output: 'ID7: "Домик на берегу" 9 000 ₽/чел | Мест: 4' }];
    for (const wrong of ['Домик на берегу: в наличии 7.', 'Домик на берегу — в наличии 7 на 27 декабря.', 'Да, домик на берегу: в наличии 7.'])
      expect(guardOfferClaims(wrong, four).text, wrong).not.toContain('в наличии 7');
    expect(guardOfferClaims('Домик на берегу: в наличии 4.', four).text).toBe('Домик на берегу: в наличии 4.');
    const tents = { name: 'search_gear', producedData: true, output: 'Палатка трёхместная — 1 500 ₽/сутки.' };
    for (const [gear, named] of [['Домики: в наличии 7.', lodging], ['Если что, палатки в наличии: 7.', tents]] as const) {
      expect(guardOfferClaims(gear, four).text, gear).not.toContain('в наличии');
      expect(guardOfferClaims(gear, [...four, named]).text, gear).toBe(gear);
    }
    for (const notStock of ['В машине в наличии 4.', 'В джипе в наличии 4.', 'На снегоходе в наличии 4.', 'В лодке в наличии 4.', 'В палатке в наличии 4.', 'В домике в наличии 4.', 'В номере в наличии 4.'])
      expect(guardOfferClaims(notStock, NONE).text, notStock).toContain('аличие мест не подтверждаю');
    for (const gear of ['Палатки в наличии: 4.', 'Рюкзаков в наличии 4.', 'В наличии 4 палатки.', 'В наличии 4 снегохода.', 'Палатки: в наличии 4.', 'Прокат палаток — в наличии 4.', 'Осталось 7 свободных номеров.', 'Осталось 7 свободных дней.', 'Осталось 7 свободных в прокате.', 'Осталось 7 свободных на складе.', 'Осталось 7 свободных в среднем.', 'Осталось 7 свободных в гостинице.', 'Осталось 7 свободных для аренды.'])
      expect(guardOfferClaims(gear, [...NONE, RENT]).text, gear).toBe(gear);
  });

});

// Ревью безопасности 24.12: предложение со словом «цена» считалось подтверждённым, если в выводе была хоть какая-то сумма.
describe('число после слова о цене сверяется, каким бы словом его ни ввели', () => {
  const nine: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽/чел' }];

  it('другая сумма, чем в выводе, не проходит', () => {
    for (const wrong of ['Цена ~8000.', 'Цена ≈8000.', 'Цена приблизительно 8000.', 'Цена ориентировочно 8000.', 'Цена порядка 8000.', 'Цена до 8000.', 'Цена максимум 8000.',
      'Цена где-то 8000.', 'Цена тура 8000.', 'Цена тура — 8000.', 'Стоимость ~8000.', 'Стоимость экскурсии 8000.', 'Тур стоит где-то 8000.', 'Тур стоит не более 8000.', 'Стоит ~8000.', 'Цена на двоих — 8 тыс.', 'Цена ~9000 или ~8000.']) {
      const out = guardOfferClaims(wrong, nine).text;
      expect(out, wrong).toContain(OFFER_HONEST_LINE);
      expect(out, wrong).not.toMatch(/8\s?000|8 тыс/);
    }
  });

  it('та же сумма, что в выводе, остаётся', () => {
    for (const right of ['Цена ~9000.', 'Цена приблизительно 9000.', 'Цена до 9000.', 'Цена тура 9000.', 'Стоимость экскурсии — 9 000.', 'Тур стоит где-то 9000.', 'Цена на двоих — 9 тыс.', 'Цена тура 9 тысяч.'])
      expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  it('год, высота, номер и счёт людей после слова о цене — не сумма', () => {
    for (const other of ['Цена на 2027 год — 9 000 ₽.', 'Цена 9 000 ₽ за подъём на 2741 метр.', 'Цена тура к 2741-метровому вулкану — 9 000 ₽.', 'Цена 9 000 ₽ при группе до 100 человек.',
      'Цена действует до 27.12.2026.', 'Цена на сезон 2027 — 9 000 ₽.', 'Цена тура ID1234: 9 000 ₽.', 'Цена 9 000 ₽, высота вулкана — 2741 м.', 'Цена указана за человека.',
      'Не стоит идти выше 2000.', 'Стоит подняться на 1829 — вид отличный.', 'Тур стоит ~9000 при подъёме на 1829 м.'])
      expect(guardOfferClaims(other, nine).text, other).toBe(other);
  });

  it('в смешанном предложении уходит только неверная сумма', () => {
    const out = guardOfferClaims('Тур стоит 9 000 ₽, стоимость трансфера 2500.', nine).text;
    expect(out).toContain('Тур стоит 9 000 ₽');
    expect(out).toContain(OFFER_PRICE_LINE);
    expect(out).not.toContain('2500');
  });

  it('сумма со своей валютой второй раз рублями не читается', () => {
    const dollars: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 120 $' }];
    expect(guardOfferClaims('Цена 120 $.', dollars).text).toBe('Цена 120 $.');
    expect(guardOfferClaims('Цена тура 120 $.', dollars).text).toBe('Цена тура 120 $.');
  });

  // Ревью безопасности 24.12, третий круг, и замечание бота к правке выше.
  it('число сверяется и за запятой, и за скобкой, и при слове о цене в любом падеже', () => {
    for (const wrong of ['Цена тура, включая трансфер, — 8000.', 'Цена (за человека) 8000.', 'Стоимость (за человека) 8000.', 'Стоимость, если ехать вдвоём, составит 8000.',
      'Тур стоимостью 8000.', 'Тур ценой 8 тысяч.', 'Тур ценою в 8000.', 'По цене 8000.', 'О ценах: 8000.', 'На высоте лагеря цена ночёвки 8000.']) {
      const out = guardOfferClaims(wrong, nine).text;
      expect(out, wrong).toContain(OFFER_HONEST_LINE);
      expect(out, wrong).not.toMatch(/8\s?000|8 тыс/);
    }
    for (const right of ['Цена тура, включая трансфер, — 9000.', 'Цена (за человека) 9000.', 'Тур стоимостью 9000.', 'Тур ценой 9 тысяч.'])
      expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  it('верная сумма без знака рубля не подтверждает вторую, неверную', () => {
    for (const wrong of ['Тур стоит 9000, стоимость трансфера 2500.', 'Цена 9000, доплата за одноместное размещение 2741.', 'Цена 9000 и ещё 2741 сверху.', 'Цена 9000, гора 2741.']) {
      const out = guardOfferClaims(wrong, nine).text;
      expect(out, wrong).toContain(OFFER_HONEST_LINE);
      expect(out, wrong).not.toMatch(/2500|2741/);
    }
    expect(guardOfferClaims('Цена 9000, для двоих — 9000 с каждого.', nine).text).toBe('Цена 9000, для двоих — 9000 с каждого.');
  });

  it('высота и длина в предложении о цене — не сумма, только если это число назвал инструмент', () => {
    // Ревью безопасности 24.12: решают данные хода, а не слова ответа. Число после слова о мере, которого нет в выводе, — сумма.
    const measured: ToolRun[] = [{ name: 'get_place_info', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽/чел | Высота: 2 741 м, кальдера 1829 м, маршрут 1200 м, кратер 300 м, стоянка 800 м, отметка 2000 м' }];
    const measures = ['Цена 9 000 ₽ за подъём на высоту 2741.', 'Цена 9000 за восхождение на вершину 2741.', 'Цена 9000, вершина вулкана — 2741.', 'Цена 9 000 ₽ за тур на вулкан высотой 2741.', 'Высота вулкана 2741, цена 9 000 ₽.',
      'Цена 9 000 ₽, высота вулкана составляет почти 2741.', 'Цена 9 тыс. ₽, высота 2741.', 'Цена 9 000 ₽, бесплатная стоянка на высоте 800.', 'The price is 9000 ₽, the height of the volcano is 2741.',
      'Цена 9 000 ₽, отметка 1829.', 'Цена 9 000 ₽, длина маршрута 1200.', 'Цена 9 000 ₽, протяжённость маршрута 1200.', 'Цена 9 000 ₽, расстояние 1200.', 'Цена 9 000 ₽, глубина кратера 300.',
      'Цена 9 000 ₽, перепад 1200.', 'Цена 9000 за подъём, перепад на маршруте 1200.', 'The price is 9000 ₽, the summit is at 2741.', 'The price is 9000 ₽, altitude 2741.', 'The price is 9000 ₽, elevation 2741.',
      'The price is 9000 ₽, height 2741.', 'Цена 9 000 ₽, в центре кальдеры отметка 1829.', 'Цена 9 000 ₽; не стоит подниматься выше отметки 2000.', 'Цена 9 000 ₽; не стоят усилий подъёмы выше отметки 2000.',
      'The price is 9000 ₽; a few feet below the summit at 2741.', 'Высота вулкана 2741, цена 9000.', 'Цена 9000 и вершина 2741.', 'Цена на 2026 год — 9 000 ₽, высота вулкана 2741.',
      // цену называет и сумма, прочтённая по слову о цене издалека
      'Цена тура с трансфером 9000, высота вулкана 2741.', 'Высота вулкана 2741, а цена тура с трансфером 9000.',
      // слово об оплате в другой фразе суммы между собой и мерой не ждёт
      'Цена 9 000 ₽, оплата на месте, высота вулкана 2741.', 'Цена 9 000 ₽; оплата на месте; высота вулкана 2741.'];
    for (const measure of measures) {
      expect(guardOfferClaims(measure, measured).text, measure).toBe(measure);
      expect(guardOfferClaims(measure, nine).text, measure).not.toBe(measure);
    }
    // С единицей число — мера и без вывода; 112, номер после «ID» и «№» и телефон — не суммы.
    for (const other of ['Цена 9 000 ₽, высота вулкана 2741 м.', 'Цена 9 000 ₽; в беде звоните 112.', 'Цена 9 000 ₽, а в беде — 112.', 'Цена тура ID 1234: 9 000 ₽.', 'Цена тура № 1234: 9 000 ₽.', 'Цена 9 000 ₽, связь: +7 900 123.'])
      expect(guardOfferClaims(other, nine).text, other).toBe(other);
    // Номер тура, дробная часть координаты и число, склеенное со словом, высоты не называют.
    for (const output of ['ID 2741: "Горелый" | 9 000 ₽/чел', 'id: 2741 "Горелый" | 9 000 ₽/чел', 'ID #2741: "Горелый" | 9 000 ₽/чел', '№ 2741: "Горелый" | 9 000 ₽/чел', '№2741: "Горелый" | 9 000 ₽/чел', 'ID7: "Горелый" | 9 000 ₽/чел | 53.2741, 158.83', 'ID7: "Горелый" | 9 000 ₽/чел | код KV2741', 'ID7: "Горелый" | 9 000 ₽/чел | серия АБ2741',
      'ID7: "Горелый" | 9 000 ₽/чел | длина 2741.5 км', 'ID7: "Горелый" | 9 000 ₽/чел | длина 2741,5 км', 'ID7: "Горелый" | 9 000 ₽/чел | 158,2741'])
      expect(guardOfferClaims('Цена 9 000 ₽, высота вулкана 2741.', [{ name: 'get_tour', producedData: true, output }]).text, output).not.toBe('Цена 9 000 ₽, высота вулкана 2741.');
    // Неверная сумма рядом уходит, высота остаётся; цену тура подтверждает и каталог, когда вывод её не назвал.
    const mixed = guardOfferClaims('Цена 9 000 ₽, доплата 5 000 ₽, высота вулкана 2741.', measured).text;
    expect(mixed).toContain('высота вулкана 2741');
    expect(mixed).not.toContain('5 000');
    const heightOnly: ToolRun[] = [{ name: 'get_place_info', producedData: true, output: 'Вулкан Горелый | Высота: 2741 м' }];
    const gorely = [{ id: '7', title: 'Горелый', price: { amount: 9000, unit: 'per_person', each: null } }];
    expect(guardOfferClaims('«Горелый»: цена 9 000 ₽, высота вулкана 2741.', heightOnly, gorely).text).toMatch(/^«Горелый»: цена тура: 9\s000 ₽ за человека, высота вулкана 2741\.$/);
    expect(guardOfferClaims('«Горелый»: цена 9 000 ₽, высота вулкана 2741.', null, gorely).text).not.toContain('2741');
    expect(guardOfferClaims('«Горелый»: цена 8 000 ₽, высота вулкана 2741.', heightOnly, gorely).text).not.toContain('8 000');
    // Сумма в соседней ячейке таблицы цену в этой ячейке не называет.
    for (const row of ['Тур — 9 000 ₽ | Цена за восхождение на вершину 2741', 'Цена за восхождение на вершину 2741 | Тур — 9 000 ₽',
      'Тур — 9 000 ₽ | Цена тура, высота вулкана 2741', 'Цена тура, высота вулкана 2741 | Тур — 9 000 ₽'])
      expect(guardOfferClaims(row, measured).text, row).not.toBe(row);
    // Число из вывода, а цена суммой не названа — число и есть цена.
    for (const price of ['Цена за восхождение на вершину 2741.', 'На вершину 2741 — такова цена.', 'Подъём на вершину 2741 — цена за человека.', 'Цена тура на 2026 год за подъём на вершину 2741.',
      'Цена тура ID 1234 за подъём на вершину 2741.', 'Цена для группы 100 человек за подъём на вершину 2741.', 'Цена тура № 1234: вершина 2741.', 'Цена в 2027 году: высота 2741.', 'Цена на 300 км маршрута с вершиной 2741.',
      'The price for 2026 for the summit is 2741.', 'Цена тура 9000, взнос за подъём на вершину 2741.', 'Цена подъёма на вершину 2741, сбор 9000.', 'Цена 9 000 ₽, оплата подъёма на вершину 2741.', 'Высота вулкана 2741, цену уточнит оператор.'])
      expect(guardOfferClaims(price, measured).text, price).not.toBe(price);
  });

  it('слово о мере или номере не снимает со сверки саму цену', () => {
    // Ревью безопасности 24.12: «номер», «вершина», «код» перед числом снимали его со сверки, и цена шла без проверки.
    const prices = ['Цена номера 8000.', 'Цена за восхождение на вершину 8000.', 'Стоимость подъёма на высоту 8000.', 'Цена тура с кодом 8000.', 'Цена тура с номером 8000.', 'Цена тура — высота 8000.',
      'Цена 9 000 ₽, а доплата за вершину 8000.', 'Цена 2 дня на высоте 8000.', 'The price for the summit is 8000.', 'На высоте лагеря цена ночёвки 8000.', 'The height of the price is 8000.',
      // слово об оплате перед мерой, за которым ещё нет суммы
      'Цена 9 000 ₽, а плата за вершину 8000.', 'Цена 9 000 ₽, а оплата за вершину 8000.', 'Цена 9 000 ₽, а предоплата за вершину 8000.', 'Цена 9 000 ₽, а взнос за вершину 8000.',
      'Цена 9 000 ₽, обойдётся подъём на вершину в 8000.', 'Цена 9 000 ₽, а стоит подъём на вершину 8000.', 'Цена 9 000 ₽, а стоят подъёмы на вершину 8000.', 'Цена 9 000 ₽, а стоимость подъёма на вершину 8000.',
      'The price is 9000 ₽, the fare to the summit 8000.', 'The price is 9000 ₽, the rate for the summit 8000.', 'The price is 9000 ₽, you pay for the summit 8000.', 'The price is 9000 ₽, the charge for the summit 8000.',
      'The price is 9000 ₽, a fee for the long climb up to the very top of the summit 8000.', 'The price is 9000 ₽, fees for the long climb up to the very top of the summit 8000.', '价格9000卢布，车费海拔2741。', '价格9000卢布，特价海拔2741。', '价格9000卢布，车钱海拔2741。',
      // слово об оплате между мерой и числом
      'Цена 9 000 ₽; на высоте лагеря стоимость ночёвки 8000.', 'Цена 9 000 ₽; на высоте лагеря ночёвка стоит 8000.', 'Цена 9 000 ₽; на высоте лагеря ночёвки стоят 8000.', 'Цена 9 000 ₽; на высоте лагеря плата за ночь 8000.',
      'Цена 9 000 ₽; на высоте лагеря оплата ночи 8000.', 'Цена 9 000 ₽; на высоте лагеря доплата за ночь 8000.', 'Цена 9 000 ₽; на высоте лагеря предоплата за ночь 8000.', 'Цена 9 000 ₽; на высоте лагеря взнос за ночь 8000.',
      'Цена 9 000 ₽; на высоте лагеря ночь обойдётся в 8000.', 'Цена 9 000 ₽; на высоте лагеря ночь обойдется в 8000.', 'The price is 9000 ₽; at the height the fare is 8000.', 'The price is 9000 ₽; at the height the rate is 8000.', 'The price is 9000 ₽; at the height you pay 8000.',
      'The price is 9000 ₽; at the height the charge is 8000.', 'The price is 9000 ₽; at the height a small fee, 8000.', '价格9000卢布，海拔营地车费2741。', '价格9000卢布，海拔营地特价2741。', '价格9000卢布，海拔营地车钱2741。',
      // ревью безопасности 24.12: вторая цена после слова о мере — глаголом об оплате, другим глаголом и вовсе без слова
      'Цена тура 9 000 ₽, за подъём на вершину платят 8000.', 'Цена тура 9 000 ₽, за подъём на вершину заплатят 8000.', 'Цена тура 9 000 ₽, за подъём на вершину оплатят 8000.', 'Цена тура 9 000 ₽, за подъём на вершину платить 8000.',
      'The price is 9000 ₽, for the summit you pay 8000.',
      // замечание бота 24.12: год, номер и число людей после слова о цене цену не называют
      'Цена тура на 2026 год за подъём на вершину 8000.', 'Цена тура ID 1234 за подъём на вершину 8000.', 'Цена для группы 100 человек за подъём на вершину 8000.', 'На вершину 8000 — такова цена.'];
    // Число из ответа есть и в выводе инструмента: решает слово об оплате и то, названа ли цена суммой, а не одно отсутствие числа в выводе.
    const measured: ToolRun[] = [{ name: 'get_place_info', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽/чел | Высота: 2741 м, вторая вершина 8000 м' }];
    for (const price of prices) {
      expect(guardOfferClaims(price, nine).text, price).not.toBe(price);
      expect(guardOfferClaims(price, measured).text, price).not.toBe(price);
    }
    // Слова об оплате нет или оно в другой фразе: числа в выводе нет — оно сумма; есть — высота, как в «цена 9 000 ₽, оплата на месте,
    // высота вулкана 2741». Вторую цену без слова об оплате выдаёт только то, что такого числа инструмент не называл.
    for (const second of ['Цена тура 9 000 ₽, за подъём на вершину берут 8000.', 'Цена тура 9000, а подъём на вершину 8000.', 'Цена тура 9 000 ₽, подъём на вершину — ещё 8000.', '价格9000卢布，海拔营地另收8000。',
      'The price is 9000 ₽, a small fee, the summit 8000.'])
      expect(guardOfferClaims(second, nine).text, second).not.toBe(second);
    for (const paid of ['Цена тура 9 000 ₽, за подъём на вершину платят 2741.', 'Цена тура 9 000 ₽, за подъём на вершину заплатят 2741.', 'Цена тура 9 000 ₽, за подъём на вершину уплатят 2741.', 'Цена тура 9 000 ₽, за подъём на вершину выплатят 2741.',
      'Цена тура 9 000 ₽, на вершине плата 2741.', 'Цена тура 9 000 ₽, на вершине плату берут 2741.', 'Цена тура 9 000 ₽, на вершине платы 2741.', 'Цена тура 9 000 ₽, на вершине по плате 2741.',
      'Цена тура 9 000 ₽, на вершину переплата 2741.', 'Цена тура 9 000 ₽, на вершине платёж 2741.', 'Цена тура 9 000 ₽, на вершине платеж 2741.', 'Цена тура 9 000 ₽, подъём на вершину платный, 2741.', 'Цена тура 9 000 ₽, на вершине платой 2741.',
      'Цена тура 9 000 ₽, подъём на вершину оплачивается, 2741.', 'Цена тура 9 000 ₽, за вершину платим 2741.', 'The price is 9000 ₽, for the summit you paid 2741.', 'The price is 9000 ₽, at the summit payment 2741.',
      'The price is 9000 ₽, at the summit prepaid 2741.', 'The price is 9000 ₽, the summit fares 2741.', 'The price is 9000 ₽, the summit rates 2741.', 'The price is 9000 ₽, the summit pays 2741.', 'The price is 9000 ₽, the summit paying 2741.', 'The price is 9000 ₽, the summit payable 2741.'])
      expect(guardOfferClaims(paid, measured).text, paid).not.toBe(paid);
    // «Плато», «платформа» и «платина» — не об оплате.
    for (const place of ['Цена 9 000 ₽, высота плато 2741.', 'Цена 9 000 ₽, высота платформы 2741.', 'Цена 9 000 ₽, высота рудника платины 2741.'])
      expect(guardOfferClaims(place, measured).text, place).toBe(place);
  });

  it('фунт рядом со словом о весе — вес, иначе валюта', () => {
    for (const weight of ['The pack weighs 40 pounds.', 'Улов до 30 фунтов.', 'Рюкзак весит 40 фунтов.', 'Рюкзаки весят до 40 фунтов.', 'Рюкзак весил 40 фунтов.', 'Груз до 20 фунтов на человека.', 'Багаж — 40 фунтов.',
      'Вес рюкзака — 40 фунтов.', 'Рюкзак весом 40 фунтов.', 'Предел веса — 40 фунтов.', 'По весу — до 40 фунтов.', 'В весе до 40 фунтов.', 'Рюкзак тяжёлый, 40 фунтов.', 'Рюкзак тяжелый, 40 фунтов.', 'Luggage up to 40 pounds.', 'Baggage up to 40 pounds.', 'Weight limit: 40 pounds.',
      // «центр», «не стоит брать», «feel» и «feet» — не слова о цене
      'Багаж до 40 фунтов оставьте в центре.', 'Багаж тяжелее 40 фунтов брать не стоит.', 'Сумки с грузом тяжелее 40 фунтов не стоят усилий.', 'Luggage up to 40 pounds, feel free to ask.',
      'The pack weighs 40 pounds, the summit is 9000 feet high.',
      // замечание бота 24.12: верная цена рядом с весом багажа — цена названа своей суммой, во фразе о весе слова о цене нет
      'Цена тура 9 000 ₽, багаж до 40 фунтов.', 'Багаж до 40 фунтов, цена тура 9 000 ₽.', 'The price is 9000 ₽, luggage up to 40 pounds.', 'Тур стоит 9 000 ₽, вес рюкзака до 40 фунтов.', 'Цена 9 000 ₽, груз до 200 фунтов.',
      'Багаж до 40 фунтов; цена тура 9 000 ₽.', 'Багаж до 40 фунтов, цена 9 тыс. ₽.', 'Цена тура 9000 рублей, багаж до 40 фунтов.',
      // «rated», «payload», «farewell», «плато», «платформа» — не слова о цене
      'Luggage up to 40 pounds, rated for airline travel.', 'The pack weighs 40 pounds with payload.', 'Luggage up to 40 pounds, farewell dinner follows.', 'Багаж до 40 фунтов, выход на плато в 9 утра.', 'Багаж до 40 фунтов, платформа рядом.',
      'Багаж до 40 фунтов, группа 100 человек.', 'Багаж до 40 фунтов, рудник платины рядом.'])
      expect(guardOfferClaims(weight, nine).text, weight).toBe(weight);
    for (const price of ['The fishing tour price is 9000 pounds.', 'The pack costs 9000 pounds.', 'Рыбалка: цена 9000 фунтов.', 'Рюкзак в прокате стоит 9000 фунтов.', 'За улов платят 9000 фунтов.', 'Salmon tour: 9000 pounds per person.', 'Salmon tour: 9000 pounds per group.', 'Рыбалка: 9000 фунтов за человека.', 'Рыбалка: 9000 фунтов за группу.',
      'Рыбалка: 9000 фунтов за взрослого.', 'Рыбалка: 9000 фунтов за ребёнка.', 'Рыбалка: 9000 фунтов с человека.', 'Fishing fee: 9000 pounds.', 'Fishing fare: 9000 pounds.', 'Fishing rate: 9000 pounds.', 'For fishing you pay 9000 pounds.',
      'Стоимость рыбалки 9000 фунтов.', 'Оплата рыбалки — 9000 фунтов.', 'Fishing: 9000 quid.', 'The pack weighs a lot, 9000 quid.', 'Fishing tour — 9000 pounds.', 'Salmon tour: 9000 pounds.', 'Loads of fun for 9000 pounds.',
      'Catch the sunrise for 9000 pounds.', 'Рыбалка — 9000 фунтов.', 'Весёлая рыбалка — 9000 фунтов.', 'Рюкзак напрокат — 9000 фунтов.', 'Багаж: 9000 фунтов за человека.',
      // назван вес, но рядом слово о цене — это цена
      'Багаж: цена 9000 фунтов.', 'Багаж: стоимость 9000 фунтов.', 'Багаж стоит 9000 фунтов.', 'Багажи стоят 9000 фунтов.', 'Багаж: цена 90 фунтов.', 'Багаж: стоимость 90 фунтов.', 'Багаж стоит 90 фунтов.',
      'Багажи стоят 90 фунтов.', 'Luggage: 90 pounds, fees included.', 'Багаж стоит всего 90 фунтов.', 'Багажи стоят около 90 фунтов.', 'За багаж платят 9000 фунтов.', 'Оплата за багаж — 9000 фунтов.', 'Багаж: 9000 фунтов за группу.',
      'Багаж: 9000 фунтов за взрослого.', 'Багаж: 9000 фунтов за ребёнка.', 'Багаж: 9000 фунтов за ребенка.', 'Багаж: 9000 фунтов с человека.', 'Luggage fare: 9000 pounds.', 'Luggage rate: 9000 pounds.',
      'For luggage you pay 9000 pounds.', 'Luggage: 9000 pounds, fee included.',
      // глагол о цене в любом времени — тоже слово о цене: «перевес багажа обойдётся в 9000 фунтов» — деньги, а не вес
      'Багаж будет стоить 9000 фунтов.', 'Багаж стоил 9000 фунтов.', 'Перевес багажа обойдётся в 9000 фунтов.', 'Перевес багажа обойдутся в 9000 фунтов.', 'Багаж обошёлся в 9000 фунтов.',
      'Багаж обошелся в 9000 фунтов.', 'Перевозка багажа обошлась в 9000 фунтов.', 'Багаж: всё обошлось в 9000 фунтов.', 'Багажи обошлись в 9000 фунтов.', 'Груз обходится в 9000 фунтов.',
      'Грузы обходятся в 9000 фунтов.', 'Перевес багажа обходился в 9000 фунтов.', 'Перевозка багажа обходилась в 9000 фунтов.', 'Багаж: всё обходилось в 9000 фунтов.',
      'Багажи обходились в 9000 фунтов.', 'Багаж стоила 9000 фунтов.', 'Багаж: всё стоило 9000 фунтов.', 'Багажи стоили 9000 фунтов.', 'Багаж может стоить 9000 фунтов.',
      // слово о цене в той же фразе, что и фунты, — это цена, даже когда цена тура названа рядом
      'Цена тура 9 000 ₽, доплата за багаж 90 фунтов.', 'Доплата за багаж 90 фунтов.', 'Цена тура 9 000 ₽, оплата багажа 90 фунтов.', 'Цена тура 9 000 ₽, багаж 90 фунтов стоит.',
      // замечание бота 24.12: число без валюты цену не называет — им бывает номер тура, телефон, высота, счёт мест
      'Оплата на месте, багаж 90 фунтов, код тура 1234.', 'Оплата на месте, багаж до 40 фунтов, осталось 120.', 'Luggage 90 pounds, paid on arrival, tour ID 1234.',
      'Багаж 90 фунтов, оплата на месте, телефон 415200.', 'Оплата на месте, багаж 90 фунтов, высота вулкана 2741.', 'Цена 9000, багаж до 40 фунтов.',
      // название валюты без числа суммой не считается
      'Оплата в рублях на месте, багаж 90 фунтов.', 'Багаж 90 фунтов, оплата в рублях.',
      // слово о цене в другой фразе, а своей суммы у него нет: год, счёт людей и сами фунты суммой не считаются
      'Багаж до 100 фунтов, оплата на месте.', 'Багаж до 40 фунтов в 2026 году, оплата на месте.', 'Багаж до 40 фунтов в сезоне 2026, оплата на месте.', 'Багаж до 40 фунтов, оплата на стойке 15.',
      'Оплата на месте, багаж до 40 фунтов.', 'Luggage: 100 pounds, paid on arrival.', 'Багаж 90 фунтов, оплата для группы 100 человек.', 'Багаж 90 фунтов, оплачивается отдельно.', 'Багаж 90 фунтов, платите на месте.',
      'Багаж 90 фунтов, платно.', 'Багаж 90 фунтов, предоплата.', 'Багаж 90 фунтов, платой на месте.', 'Багаж 90 фунтов, платёж на месте.', 'Багаж 90 фунтов, платеж на месте.', 'Багаж 90 фунтов, платят на месте.',
      'Багаж 90 фунтов, заплатите на месте.', 'Багаж 90 фунтов, уплата на месте.', 'Багаж 90 фунтов, выплата на месте.', 'Багаж 90 фунтов, переплаты нет.', 'Багаж 90 фунтов, плату берут на месте.',
      'Luggage: 90 pounds, paid on arrival.', 'Luggage: 90 pounds, payment on arrival.', 'Luggage: 90 pounds, each guest pays.', 'Luggage: 90 pounds, rates apply.', 'Luggage: 90 pounds, fares apply.', 'Luggage: 90 pounds, prepaid.',
      'Luggage: 90 pounds, payments on arrival.', 'Luggage: 90 pounds, payable on arrival.', 'Luggage: 90 pounds, paying on arrival.', 'Luggage: 90 pounds, pay on arrival.', 'Luggage: 90 pounds, the rate is fixed.', 'Luggage: 90 pounds, the fare is fixed.'])
      expect(guardOfferClaims(price, nine).text, price).not.toBe(price);
  });

  it('валюта названа перед суммой — не рубли', () => {
    // Ревью безопасности 24.12: «цена AMD 15000», «цена £15000», «цена в долларах — 15000» подтверждались рублёвой ценой из вывода.
    const fifteen: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел' }];
    for (const foreign of ['Цена AMD 15000.', 'The price is AMD 15000.', 'Цена CAD 15000.', 'Цена GEL 15000.', 'Price: HUF 15000.', 'Цена AMD: 15000.', 'Цена AMD — 15000.', 'Цена AMD – 15000.', 'Цена AMD - 15000.', 'Цена AMD ~15000.', 'Цена AMD ≈15000.', 'Цена в долларах: примерно 15000.',
      'Цена £15000.', 'The price is £15000.', 'Цена ₩15000.', 'Цена ₸ 15000.', 'Цена ₴15000.', 'Цена ₹15000.',
      'Цена в долларах — 15000.', 'Цена в евро 15000.', 'Цена в юанях: 15000.', 'The price in dollars is 15000.', 'Цена в фунтах 15000.', 'Цена в тенге 15000.', 'Цена в долларах США составляет примерно 15000.',
      'Цена в баксах 15000.', 'Цена в иенах 15000.', 'Цена в йенах 15000.', 'Цена в рупиях 15000.', 'Цена в лирах 15000.', 'Цена в кронах 15000.', 'Цена в батах 15000.', 'Цена в тугриках 15000.', 'Цена во франках 15000.', 'Цена в лари 15000.', 'Цена в песо 15000.', 'The price in euros is 15000.', 'The price in pounds is 15000.', 'The price in yen is 15000.', 'Цена тура Usd 15000.', 'Цена usd 15000.'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    // Ревью безопасности 24.12 (шестой круг): код вплотную к числу в любом регистре суммой не читается; «RUB9000» читается и сверяется.
    for (const glued of ['Цена AMD15000.', 'Цена CAD15 000.', 'The price is AMD15000.', 'Цена usd15000.', 'Цена cny15000.', 'Цена Usd15000.', 'Цена kgs15 000.', 'Цена тура xyz15 зависит от сезона.',
      'Цена RUB9000.', 'Цена rub9000.'])
      expect(guardOfferClaims(glued, fifteen).text, glued).not.toBe(glued);
    // Код валюты из известных — в любом регистре.
    for (const code of ['Цена kgs 15000.', 'Цена Kgs 15000.', 'Цена uzs: 15000.', 'Цена thb — 15000.', 'Цена тура byn 15000.'])
      expect(guardOfferClaims(code, fifteen).text, code).not.toBe(code);
    // Валюту называет оборот «в …» или «in …» между словом о цене и суммой: незнакомое слово — не рубли.
    for (const named of ['Цена в сомах 15000.', 'Цена в белорусских рублях 15000.', 'The price in som is 15000.', 'Цена в драмах 15000.', 'Цена в вонах 15000.', 'Цена в левах 15000.', 'Цена в сумах 15000.',
      'Цена в биткоинах 15000.', 'Цена тура в сомах — 15000.', 'Стоимость экскурсии в киргизских сомах составляет 15000.', 'Тур стоит в сомах 15000.', 'Цена в сомах на человека — 15000.', 'Цена в наших рублях 15000.',
      'Цена в kgs 15000.', 'Цена в Som 15000.', 'Price in won 15000.', 'The price in dong is 15000.', 'The price in som per person is 15000.', 'The price in bitcoin is 15000.',
      'Цена в валюте 15000.', 'Цена в криптовалюте 15000.', 'Цена в крипте 15000.', 'Цена тура в горах 15000.', 'Тур стоит в рублях 9000.', 'Тур стоит в российских рублях 9000.', 'Тур стоит в kgs 15000.',
      'Тур стоит в сомах 15000.', 'Туры стоят в сомах 15000.', 'Стоимость экскурсии сегодня в сомах 15000.', 'Цена в новых сомах 15000.', 'Цена в леях 15000.', 'Цена usd15000, с трансфером 15 000 ₽.',
      // оборот на любом расстоянии от слова о цене и от суммы (замечание бота 24.12: искали не дальше двух слов и трёх слов)
      'Цена тура на двоих взрослых в сомах 15000.', 'Цена в сомах за весь тур на двоих — 15000.', 'Цена в сомах за тур на двоих взрослых и ребёнка составит 15000.', 'Цена тура, если считать в сомах, 15000.',
      'The price of the tour for two in som is 15000.', 'The price in som for the whole group of two is 15000.', 'Цена в евро за весь тур на двоих человек — 15000.', 'Цена в валюте за весь тур на двоих человек — 15000.',
      'Цена в долларах США не считается и не называется, составляет 15000.', 'Цена в сомах в пределах 15000.', 'Цена в новых киргизских сомах 15000.', 'Цена в новых российских рублях 15000.',
      'Цена тура с проживанием в палатках 15000.'])
      expect(guardOfferClaims(named, fifteen).text, named).not.toBe(named);
    for (const rubles of ['Цена в российских рублях 15000.', 'Цена в русских рублях 15000.', 'Цена в рублях — 15 000.', 'Price in rubles: 15000.', 'The price in July is 15000.', 'The price in Kamchatka is 15000.',
      'В горах тур стоит 15000.', 'Сбор в сомах не берут, цена 15000.', 'Тур стоит в рублях 15000.', 'Тур стоит в российских рублях 15000.', 'Дом стоит в лесу 300 лет, а тур — 15 000 ₽.', 'Цена в наших турах 15000.', 'Цена тура ID12 зависит от сезона.', 'Цена тура Ми8 зависит от сезона.', 'Цена rub15000.', 'Цена тарифа max15 зависит от сезона.', 'Цена в сезон 15000.', 'Цена в июле 15000.', 'Цена в день 15000.',
      ...['пределах', 'рамках', 'ценах', 'условиях', 'случаях', 'группах', 'турах', 'днях'].map((word) => `Цена в ${word} 15000.`),
      ...['total', 'cash', 'advance', 'full', 'summer', 'winter', 'spring', 'autumn'].map((word) => `The price in ${word} is 15000.`),
      ...['high', 'low', 'peak'].map((word) => `The price in ${word} season is 15000.`),
      ...['the', 'a', 'an', 'our', 'this', 'that'].map((word) => `The price in ${word} group is 15000.`), 'Цена набора scrub9000 зависит от сезона.'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    // «Оценка» — не «цена»: оборот «в баллах» после неё валюту не называет.
    const scored: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел | трансфер 4500 ₽' }];
    expect(guardOfferClaims('Оценка в баллах 4500, цена тура 15 000 ₽.', scored).text).toBe('Оценка в баллах 4500, цена тура 15 000 ₽.');
    // оборот до первого слова о цене и оборот не о деньгах на любом расстоянии сумму рублёвой оставляют
    for (const rubles of ['Цена тура в июле для группы из шести человек с проживанием 15000.', 'Цена в рублях за весь тур на двоих человек — 15000.', 'The price depends on the season: in summer it is 15000.',
      'Price per person in a group of four is 15000.', 'В сомах платить нельзя а цена тура на двоих 15000.'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    for (const rubles of ['Цена 15000.', 'Цена ₽15000.', 'Цена ₽ 15000.', 'Цена RUB15000.', 'Цена в рублях 15000.', 'Цена VIP-тура 15000.', 'Цена тура с GPS-трекером 15000.', 'Оплата в долларах не принимается, цена 15000.',
      'Курс доллара вырос; цена 15000.', 'Курс доллара вырос а цена тура 15000.', 'Цена тура по Европе 15000.', 'Цена экскурсии на Арбат 15000.', 'В долларах платить нельзя а цена тура 15000.', 'Цена тура ABCD 15000.', 'Цена тура AB 15000.', 'Цена тура xAMD 15000.',
      // слова заглавными буквами, которые не валюта
      ...['RUB', 'RUR', 'VIP', 'SUP', 'GPS', 'ATV', 'SPA', 'SOS', 'MAX', 'PRO', 'ECO', 'SUV', 'PDF'].map((word) => `Цена ${word} 15000.`)])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('сумма короче трёх знаков сразу за словом о цене не подтверждается', () => {
    // Ревью безопасности 24.12: «цена 80» с названием чужой валюты не читалась вовсе и проходила, если в выводе была хоть какая-то сумма.
    const fifteen: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел' }];
    for (const short of ['Цена 80.', 'Цена — 80.', 'Цена: 80', 'Стоимость 80.', 'По цене 80.', 'Цены 80, не выше.', 'Цена 80, для детей бесплатно.', 'Цена — 80 baht.', 'The price is 80 baht.', 'Цена 8.', 'Цена 80 (за всё).', 'Цена — 80 — это немного.', 'Цена 80!', 'Цена «80».'.replace('«80»', '80 »')])
      expect(guardOfferClaims(short, fifteen).text, short).not.toBe(short);
    // Замечание бота 24.12: другая сумма после тире, двоеточия или черты короткую не подтверждает; части делит и тире перед своим словом о цене.
    for (const short of ['Цена 80 — итого 15 000 ₽ за человека.', 'Цена 80: 15 000 ₽ за человека.', 'Цена 80 | Тур 15 000 ₽', 'Цена 80 - тур 15 000 ₽.', 'Цена: 80 — тур 15 000 ₽.', 'Стоимость 80 — тур 15 000 ₽.',
      'Цена 80 / тур 15 000 ₽.', 'Цена 80… тур 15 000 ₽', 'Цена 80 – тур 15 000 ₽.', 'Цена 80 (тур 15 000 ₽)', 'Тур 15 000 ₽, цена 80 — без обеда.', 'The price is 80 — the tour is 15000 ₽.', '价格80——团费15000卢布。',
      'Тур стоит 15 000 ₽ — обед стоит 90.', 'Тур стоит 15 000 ₽ – обед стоит 90.', 'Тур стоит 15 000 ₽ | обед стоит 90.', 'Тур стоит 15 000 ₽ - обед стоит 90.',
      // диапазон цены с короткой нижней границей
      'Цена 80 – 15 000 ₽.', 'Цена 80–15 000 ₽.', 'Цена 80-15000 ₽.', 'Цена от 80 до 15 000 ₽.', 'Цена 80 - 15 000 рублей.', 'Стоимость 80 — 15 000 ₽ за человека.', 'Цена от 80.', 'Цена 80 до завтра.',
      'Цена 5–7 000 ₽.', 'Цена 80 — 15 000 ₽.', 'Цена 80 – 15 000 ₽ за человека.', 'Цена 80 до 15 000 ₽.',
      // ревью безопасности 24.12 (шестой круг): русское слово после числа счётом его не делает — только известное
      'Цена 80 р.', 'Цена 80р.', 'Цена 80 сомов.', 'Стоимость 80 сомов.', 'По цене 80 р.', 'Цена 80 за человека.', 'Цена 80 с человека.', 'Цена 90 рэ.', 'Стоимость 15 р за час.', 'Цена 5 косарей.',
      'Цена 2 домиков — 15 000 ₽.', 'Цена 5–7 сомов.', 'Цена 80–90.', 'Цена 80 киргизских сомов.', 'Цена 80 турецких лир.', 'Цена 80 и 90 сомов.', 'Цена 80 или 90 сомов.', 'Цена 80 по 90 сомов.',
      // слово только начинается как известное
      'Цена 80 минимум.', 'Цена 80 местных.', 'Цена 80 разных.', 'Цена 80 годится.', 'Цена 80 частей.', 'Цена 80 днём.', 'Цена 80 маяков.', 'Цена 80 марок.', 'Цена 80 турок.', 'Цена 80 кмов.',
      // число без объяснения в части, где цена подлежащим и другой суммы нет
      'Цена тура 80 сомов.', 'Стоимость экскурсии — 80.', 'Цена тура 80 р.', 'Цена тура 80 сомов, с трансфером 15 000 ₽.', 'Цену назову сразу: 80 сомов.', 'Цены такие: 80 сомов.', 'Стоимость тура для двоих 80 сомов.',
      'Цена тура 7 сомов и обед.', 'Цена тура ID 7 — 80 сомов.', 'Цена тура выросла: 80 сомов.', 'У островов цена тура 80 сомов.', 'Цена тура Madrid 7 сомов.',
      // другая сумма в той же части короткую не объясняет, пока не стоит между словом о цене и числом (замечание бота 24.12)
      'Цена тура 80 сомов или 15 000 ₽.', 'Цена тура 80 сомов: всего 15 000 ₽.', 'Цена тура 80 сомов / 15 000 ₽.', 'Цена тура 80 сомов — это 15 000 ₽.', 'Цена тура 80 или 15 000 ₽.', 'Цена тура 80 / 15 000 ₽.',
      'Стоимость экскурсии 80 сомов вместо 15 000 ₽.', 'Тур за 15 000 ₽: цена обеда 80.', 'Цена тура для группы из 4 — 15 000 ₽.',
      // после суммы с валютой — пока за числом не стоит незнакомое слово
      'Цена тура 15 000 ₽ или 80 сомов.', 'Цена тура 15 000 ₽ при группе от 4 друзей.',
      // сумма без валюты число не объясняет
      'Цена тура 15000 при группе от 4.', 'При 4 участниках цена тура 15000.',
      // слово о цене в любом падеже и глагол с числом; число судится по ближайшему слову о цене перед ним (ревью безопасности 24.12)
      'Тур ценой 80 сомов.', 'Тур стоимостью 80 сомов.', 'По ценам 80 сомов.', 'Тур ценою в 80.', 'По цене в 80 сомов.', 'Ценой:80.', 'Со стоимостью 80 сомов.', 'С ценами 80 сомов не спорят.', 'О ценах 80 сомов речи нет.',
      'Стоимости 80 сомов хватит.', 'Тур ценой пять тысяч.', 'Тур стоимостью пять тысяч.', 'Туры ценами по пять тысяч.', 'О ценах в пять тысяч речи нет.', 'Турам с ценам пять тысяч рады.',
      'Тур стоит около 80 сомов.', 'Тур стоит до 80 сомов.', 'Тур стоит не более 80 сомов.', 'Тур стоит около 80.', 'Тур стоит всего 80.', 'Туры стоят около 80 сомов.', 'Тур стоит примерно 80 сомов.', 'Тур стоит ~80.',
      'Тур стоит в сомах не более 80.', 'Тур стоит 15 000 ₽ или 80 сомов.', 'Цена тура около 80.', 'Цена тура не более 80.', 'При цене тура 15 000 ₽ обед 80 сомов.', 'Цена тура 15 000 ₽ обед стоит около 80.',
      'Цена тура 15 000 ₽ при стоимости обеда 80.', 'Диапазон цен 9000–12000.', 'Уровень цен 9000.', 'Диапазон цен 80–90 сомов.', 'Вилка цен — пять тысяч.', 'Без цен 80 сомов.', 'Среди цен 80 сомов — самая низкая.', 'Тур стоит в киргизских сомах не более 80.', 'В цену 80 входит обед.', 'В стоимость 80 входит обед.', 'Цена-80.', 'Цена тура:80.', 'В цену — 80.', 'В цену: 80 сомов.', 'В стоимость – 80.', 'В стоимость от 80.', 'В цену: 80 – 15 000 ₽.',
      // число слева от тире — цена слова справа: тире делит, только когда справа своя сумма
      '80 сомов — цена тура.', '80 — цена тура.', '80 сомов - стоимость экскурсии.', '80 сомов – цена тура.', '80 сомов — цена тура, обед 15 000 рублей.',
      'Тур стоит 15 000 ₽ – цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ - цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ и цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ а цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ но цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ — обеды стоят пять тысяч.', 'Тур стоит 15 000 ₽ — обед стоит пять тысяч.',
      'Цена тура 15 000 ₽ — стоить будет 80 сомов.', 'Цена тура 15 000 ₽ — доплата 80 сомов — обед стоит 15 000 ₽.', 'Цена: евро за весь тур 15000.',
      'Тур стоит 15 000 ₽ — стоимость обеда пять тысяч.', 'Тур стоит 15 000 ₽ — обед ценой в тысячу.',
      // слово о цене в любой из четырёх форм и знак между ним и числом — рядом с другой суммой
      'Цены 80 сомов — итого 15 000 ₽.', 'Цену 80 сомов — итого 15 000 ₽ назвал гид.', 'Цена — 80: итого 15 000 ₽.', 'Цена – 80: итого 15 000 ₽.', 'Цена - 80: итого 15 000 ₽.',
      // слово о цене и сумма словами — в разных частях предложения
      'Цена, как всегда, пять тысяч.',
      // тире делит предложение перед своим словом о цене — и не делит «цена — пять тысяч»
      'Тур стоит 15 000 ₽ — цена обеда пять тысяч.', 'Тур стоит 15 000 ₽ — стоимость обеда пять тысяч.', 'Тур стоит 15 000 ₽ — обеды стоят 90.', 'Цена — пять тысяч, тур стоит 15 000 ₽.',
      'Цена обеда — пять тысяч — тур стоит 15 000 ₽.'])
      expect(guardOfferClaims(short, fifteen).text, short).not.toBe(short);
    for (const read of ['Цена 3-дневного тура 15 000 ₽.', 'Цена 2-дневного тура — 15 000 ₽.', 'Цена 3‑дневного тура 15 000 ₽.', 'Цена: 1) взрослый — 15 000 ₽.', 'Цена — 15 000 ₽ за человека.', 'Тур стоит 15 000 ₽ — обед включён.',
      'Цена — та же, 15 000 ₽.', 'Цена от 5 до 7 дней похода уточняется.', 'Цена 1 — 2 человек: 15 000 ₽.', 'Цена 5 – 7 дней похода — 15 000 ₽.',
      'Цена 5—7 дней похода — 15 000 ₽.', 'Цена 5 до 7 дней похода — 15 000 ₽.', 'Цена 5–7 000 км пробега не зависит: 15 000 ₽.',
      // «сцена», «себестоимость» — другое слово
      'Сцена 12 — у кратера, тур стоит 15 000 ₽.'])
      expect(guardOfferClaims(read, fifteen).text, read).toBe(read);
    // Диапазон в тысячах читается целиком: обе границы сверяются.
    const two: ToolRun[] = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | 10 000 ₽/чел\nID8: "Мутновский" | 15 000 ₽/чел' }];
    expect(guardOfferClaims('Цена 10–15 тыс. ₽.', two).text).toBe('Цена 10–15 тыс. ₽.');
    expect(guardOfferClaims('Цена 12–15 тыс. ₽.', two).text).not.toBe('Цена 12–15 тыс. ₽.');
    // Известный счёт после числа: месяц, срок, люди, билеты — и прилагательное перед ним.
    const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    const counted = ['лет', 'года', 'дня', 'день', 'недели', 'часа', 'минут', 'суток', 'ночи', 'км', 'кг', 'чел', 'человек', 'гостей', 'туристов', 'участников', 'взрослых', 'детей', 'ребёнка', 'персон', 'места',
      'билетов', 'туров', 'экскурсий', 'раза', 'утра', 'вечера',
      'год', 'годов', 'дней', 'неделю', 'недель', 'неделе', 'час', 'часов', 'минута', 'минуты', 'сутки', 'ночь', 'ночей', 'человека', 'гостя', 'участника', 'взрослого', 'ребенка', 'персоны', 'персону', 'мест', 'место',
      'билета', 'билет', 'тура', 'экскурсии', 'экскурсию', 'раз'];
    for (const read of [...months.map((month) => `Цена 27 ${month} — 15 000 ₽.`), ...counted.map((word) => `Цена 2 ${word} — 15 000 ₽.`), 'Цена 2 дополнительных дней — 15 000 ₽.', 'Цена 3 взрослых билетов — 15 000 ₽.',
      'Цена 27 и 28 декабря — 15 000 ₽.', 'Цена 27 или 28 декабря — 15 000 ₽.', 'Цена 1 по 5 января — 15 000 ₽.', 'Цена 15 тыс. ₽.', 'Цена 15 тысяч ₽.',
      // число в части со словом о цене объяснено: счёт, перечень, номер, дата, время, доля
      'Цена тура на 2 дня зависит от сезона.', 'Цена тура с 1 по 5 января зависит от сезона.', 'Цена тура 2 или 3 января зависит от сезона.', 'Цена тура 2 и 3 января зависит от сезона.', 'Цена тура на 5–7 дней зависит от сезона.',
      'Цена тура до 7 дней зависит от сезона.', 'Цена тура ID 7 зависит от сезона.', 'Цена тура id: 7 зависит от сезона.', 'Цена тура № 7 зависит от сезона.', 'Цена тура №7 зависит от сезона.', 'Цена тура #7 зависит от сезона.', 'Цена тура на 27.12 зависит от сезона.',
      'Цена тура в 10:30 зависит от сезона.', 'Цена тура 24/7 зависит от сезона.', 'Цена тура со скидкой 10% зависит от сезона.', 'Цена тура 3-дневного зависит от сезона.', 'Цена тура Ми8 зависит от сезона.', 'Цена тура на 2 дополнительных дня зависит от сезона.',
      // число в другой части или рядом с прочитанной суммой, слово о цене не подлежащим
      'Группа от 4, цену уточнит оператор.', 'Цена тура 15 000 ₽, выезд в 9.', 'Цена тура 15 000 ₽ при группе от 4.', 'В стоимость входят 2 обеда, а сам тур — 15 000 ₽.', 'В цену включены 2 обеда и трансфер, тур — 15 000 ₽.',
      'Оценка 5 из 5, тур — 15 000 ₽.', 'Тур — 15 000 ₽ в один конец, рейс 2 р. в день.', 'Цену уточнит оператор, группа от 4.', 'Сцена 2 готова, тур — 15 000 ₽.',
      'При 4 участниках цена тура 15 000 ₽.', 'За 2 каяка цена 15 000 ₽.', 'Цена тура 15 000 ₽ при группе от 4 или больше.', 'Цена тура 15 000 ₽ при группе от 4 в будни.',
      'С ценами 2 прошлых сезонов сравнивать не будем, тур — 15 000 ₽.', 'С ценами 1 сезона сравнивать не будем, тур — 15 000 ₽.', 'Цена за 1 сезон — 15 000 ₽.', 'Диапазон цен: 15 000 ₽.', 'Оценок 80, цена — 15 000 ₽.', 'На сцене 80 артистов, цена — 15 000 ₽.', 'Этот тур ценен 2 видами, цена — 15 000 ₽.', 'Горелый | цена 15 000 ₽ | в группе 8 друзей.', 'The price of a cabin sleeping two is 15000.', 'По цене 2 билетов тур — 15 000 ₽.', 'Тур стоимостью 15 000 ₽.',
      'Тур стоит около 15 000 ₽.', 'Тур стоит 15 000 ₽ при группе от 4.', 'При цене 15 000 ₽ группа от 4.', 'Ехать стоит около 2 часов, тур — 15 000 ₽.', 'Стоит взять 2 термоса, тур — 15 000 ₽.',
      'В стоимости тура 2 обеда и трансфер, тур — 15 000 ₽.', 'В ценах тура 2 обеда не учтены, тур — 15 000 ₽.', 'Тур стоит 15 000 ₽ — это цена за 1 человека.', '15 000 ₽ — цена тура.', 'Ценой 2 часов пути увидите вулкан, тур — 15 000 ₽.', 'Цена 3 зимних дней — 15 000 ₽.', 'Цена тура 2 и 3 или 4 января зависит от сезона.', 'Цена тура на 1,5 часа зависит от сезона.',
      'Цена тура с коэффициентом 1,5 зависит от сезона.', 'Цена тура в сезоне 2026 зависит от погоды.', 'Цена тура по программе А-12 зависит от сезона.', 'Цена тура по телефону 41 52 00 зависит от сезона.'])
      expect(guardOfferClaims(read, fifteen).text, read).toBe(read);
    // Без вывода инструментов такое предложение — тоже утверждение: «стоимость» с короткой суммой раньше не сверялась вовсе.
    for (const bare of ['Стоимость 80 сомов.', 'Стоимость тура 80 сомов.', 'По цене 80 р.'])
      expect(guardOfferClaims(bare, []).text, bare).not.toBe(bare);
    // Короткая сумма с валютой — обычная сумма: сверяется с выводом.
    const hire: ToolRun[] = [{ name: 'search_gear', producedData: true, output: 'ID3: "Прокат палатки" | 80 ₽/час' }];
    expect(guardOfferClaims('Цена 80 ₽ за час.', hire).text).toBe('Цена 80 ₽ за час.');
    expect(guardOfferClaims('Цена 90 ₽ за час.', hire).text).not.toBe('Цена 90 ₽ за час.');
    for (const other of ['Цена 27 декабря уточняется.', 'Стоимость 3 дней похода уточнит оператор.', 'Цена 2 билетов — 15 000 ₽.', 'Цена 27.12 уточняется.', 'Цена 24/7 одна — 15 000 ₽.', 'Цена 5-7 дней похода — 15 000 ₽.', 'Цена 15 000 ₽.', 'Цена тура по коду ABC12 — 15 000 ₽.', 'Код тура ABC12, группа небольшая.',
      'Цена 2,5 часа прогулки уточняется.', 'Цена 24/7 одна, её уточнит оператор.', 'Цена 10:30 утром уточняется.', 'Цена 5-7 дней похода уточняется.', 'Цена 5–7 дней похода уточняется.', 'Цена 5—7 дней похода уточняется.',
      'Цена 5 - 7 дней похода уточняется.', 'Цена 50% от полной для детей уточняется.', 'Цена тарифа MAXI15 уточняется.', 'Цена места в секторе ABC1 уточняется.'])
      expect(guardOfferClaims(other, fifteen).text, other).toBe(other);
  });

  it('глагол о цене читается в любом времени и со словами перед суммой', () => {
    // Ревью безопасности 24.12 (восьмой круг): правила знали только «стоит» и «стоят», и «тур будет стоить 80000» не читало ни одно.
    const fifteen: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел' }];
    for (const unbacked of [
      // будущее, прошедшее, неопределённая форма
      'Тур будет стоить 80000.', 'Тур будет стоить 8 000 сомов.', 'Тур будет стоить 80.', 'Тур может стоить 9000.', 'Тур стоил 9000.', 'Экскурсия стоила 80.', 'Жильё стоило 9000.', 'Билеты стоили 9000.',
      'Стоить будет 9000.', 'Тур будет стоить пять тысяч.', 'Тур стоил пять тысяч.', 'Тур будет стоить около 9000.', 'Тур будет стоить — 9000.', 'Тур стоил: 9000.',
      // «обойдётся в …» — о цене с предлогом, и со словами перед ним
      'Тур обойдётся в 9000.', 'Туры обойдутся в 9000.', 'Тур обошёлся в 9000.', 'Тур обошелся в 9000.', 'Экскурсия обошлась в 80.', 'Жильё обошлось в 9000.', 'Билеты обошлись в 9000.',
      'Тур обойдётся вам в 9000.', 'Тур обойдётся примерно в 80.', 'Тур обойдется в пять тысяч.', 'Тур обойдётся в 80.', 'Туры обойдутся в 80.', 'Тур обошёлся в 80.', 'Тур обошелся в 80.',
      'Жильё обошлось в 80.', 'Билеты обошлись в 80.', 'Тур обойдётся в примерно 80.', 'Тур обойдётся вам в 80 сомов.', 'Тур обойдётся вам в 80.', 'Тур обойдётся каждому туристу в 9000.',
      'Тур обойдётся где-то в 80.', 'Тур обойдётся в сомах 15000.', 'Тур обойдётся в новых киргизских сомах 80.', 'Тур обошёлся в местной валюте не более 80.', 'Тур обойдётся вам в пять тысяч.',
      'Тур обойдётся в местной валюте, как и договаривались, 15000 за человека.',
      // «обходится в …» — сумма от трёх знаков или короткое число со словом не в предложном падеже
      'Тур обходится в 80 сомов.', 'Тур обходится вам в 80 сомов.', 'Тур обходится в 80 драхм.', 'Тур обходится примерно в 80 сомов.',
      'Тур обходится в 9000.', 'Туры обходятся в 9000.', 'Тур обходился в 9000.', 'Экскурсия обходилась в 9000.', 'Жильё обходилось в 9000.', 'Билеты обходились в 9000.', 'Тур обходится вам в 9000.',
      'Тур обходится в пять тысяч.', 'Тур обходится в сомах 15000.', 'Тур обходится в среднем в 9000.', 'Тур обходится где-то в 9000.', 'Тур обходится в местной валюте не более 9000.',
      'Тур обходится в местной валюте, как и договаривались, 15000 за человека.',
      // слова между глаголом и суммой (замечание бота 24.12: читался один оборот «в + слово» с одним определением)
      // после других слов — сумма от трёх знаков, сколько бы слов ни было
      'Тур стоит сейчас 9000.', 'Тур стоит сейчас 800.', 'Стоит он 9000.', 'Тур стоит в этом сезоне 9000.', 'Тур стоит по курсу 9000.', 'Тур стоит почти 9000.', 'Тур стоит в общей сложности 9000.',
      'Тур стоит для двоих 9000.', 'Тур стоит с трансфером 9000.', 'Тур стоит за ночь 9000.', 'The tour costs you 9000.', 'Тур стоит в третьем квартале 9000.', 'Тур будет стоить в этом сезоне 80 000.',
      'Тур стоит в этом году для группы из четырёх друзей 80000.', 'Тур стоит всего-то 9000.', 'Тур стоит где-то в районе 9000.', 'Тур стоит сейчас ~9000.', 'Тур стоит сейчас ≈ 9000.',
      // слово, которое только начинается как неопределённая форма, — не совет: «по статье расходов»
      'Тур стоит по статье расходов 9000.', 'Тур стоит по этой статье 80 сомов.',
      // после других слов — короткое число с незнакомым словом за ним
      'Тур стоит сейчас 80 сомов.', 'Тур стоит у нас 80 тенге.', 'Тур стоит для вас 80 сомов.', 'Тур стоит сейчас не более 80 сомов.', 'Тур стоит всего-то 80 сомов.', 'Тур стоит на наши деньги 80 сомов.',
      // «чуть», «опять», «хоть» — не неопределённая форма: совета из глагола не делают
      'Тур стоит чуть больше 9000.', 'Тур стоит опять 9000.', 'Тур стоит хоть 9000.', 'Тур стоит чуть больше 80 сомов.', 'Тур стоит опять 80 сомов.', 'Тур стоит хоть 80 сомов.',
      // валюта названа оборотом с любым числом определений, и в единственном числе
      'Тур стоит в новых киргизских сомах 80.', 'Тур стоит в новых киргизских сомах 15000.', 'Тур стоит в местной валюте 80.', 'Тур стоит в местной валюте 15000.', 'Тур стоит в казахстанском тенге 15000.',
      'Тур стоит в казахстанском тенге 80.', 'Тур стоит в новом киргизском соме 80.', 'Тур стоит в kgs 80.', 'Тур стоит в сомах не более 80.', 'Тур стоит в местной валюте около 80.',
      'Тур стоит в нашем тенге 80.', 'Тур стоит в нашей валюте 80.',
      'Цена в местной валюте 15000.', 'Цена в национальной валюте — 15000.', 'Цена в казахстанском тенге 15000.', 'Цена в новом евро 15000.', 'Будет стоить в сомах 15000.', 'Стоил в сомах 15000.',
      'Цена в местной валюте за весь тур на двоих человек — 15000.', 'Цена в иностранной валюте за весь тур на двоих человек — 15000.', 'Цена в казахстанском тенге за весь тур на двоих человек — 15000.',
      'Цена в новом киргизском соме и в местной валюте за весь тур на двоих человек — 15000.', 'Цена в нашей валюте за весь тур на двоих человек — 15000.',
      'Цена в нашем тенге за весь тур на двоих человек — 15000.', 'Цена в российской криптовалюте 15000.', 'Цена в белорусской валюте 15000.', 'Цена в белорусской валюте за весь тур на двоих человек — 15000.',
      'В белорусской валюте 15000 — цена тура.', 'Цена в Dram 15000.', 'Цена В СОМАХ 15000.',
      // знак сразу за глаголом или его предлогом сумму не прячет (девятое ревью безопасности и замечание бота 24.12)
      'Тур стоит — 80.', 'Тур стоит: 80 сомов.', 'Тур стоит, 80.', 'Тур стоит (80 сомов).', 'Тур стоит – 80.', 'Тур стоит - 80.', 'Тур будет стоить — 80.', 'Тур стоил: 80 сомов.', 'Тур стоит, 9000.', 'Тур стоит (9000).',
      'Тур стоит: в сомах 80.', 'Тур стоит — примерно 80.', 'Тур стоит (на двоих) 9000.', 'Тур стоит, за человека, 9000.', 'Тур стоит — на двоих — 9000.', 'Тур стоит – на двоих – 9000.', 'Тур стоит - на двоих - 9000.',
      'Тур стоит: за человека: 9000.', 'Тур стоит (на двоих) 80.', 'Цена, 80.', 'Цена (80 сомов).',
      'Тур обойдётся в: 9000.', 'Тур обойдётся в — 9000.', 'Тур обойдётся в: 80.', 'Тур обойдётся — 9000.', 'Тур обойдётся: 9000.', 'Тур обойдётся — 80.', 'Тур обойдётся, 80.', 'Тур обойдётся (80 сомов).', 'Тур обойдётся – 80.', 'Тур обойдётся - 80.',
      // после «обойдётся» через слова со знаками читается сумма от трёх знаков за предлогом «в»; без предлога — сразу за
      // глаголом или за словами о том, кому и насколько дорого
      'Тур обойдётся 9000.', 'Тур обойдётся примерно 9000.', 'Тур обойдётся вам 9000.', 'Тур обойдётся нам недорого, 9000.', 'Тур обойдётся подешевле: 9000.', 'Тур обойдётся недёшево — 9000.',
      'Тур обойдётся дороже — 9000.', 'Тур обошёлся мне дёшево: 9000.', 'Тур обойдётся тебе 9000.', 'Тур обойдётся со скидкой 9000.', 'Тур обойдётся дешевле: 9000.', 'Тур обойдётся недешево — 9000.',
      'Тур обойдётся дорого — 9000.', 'Тур обойдётся подороже: 9000.', 'Тур обойдётся недорого – 9000.', 'Тур обойдётся недорого - 9000.', 'Тур обойдётся вам (со скидкой) 9000.', 'Тур обойдётся недорого, примерно 9000.',
      'Тур обойдётся вам, со скидкой, в: 9000.', 'Тур обойдётся вам, со скидкой, в примерно 9000.', 'Тур обойдётся вам, со скидкой, в — 9000.', 'Тур обойдётся каждому из вас: в 9000.', 'Тур обойдётся каждому из вас — в 9000.',
      'Тур обойдётся вам, с учётом скидки, в 9000.', 'Тур обойдётся недорого — 9000.', 'Обойдётся тур (на двоих) в 9000.', 'Тур обойдётся (на двоих) в 9000.', 'Тур обошёлся нам, если честно, в 9000.',
      'Тур обойдётся вам: со скидкой 9000.', 'Тур обойдётся вам – со скидкой – в 9000.', 'Тур обойдётся вам - со скидкой - в 9000.', 'Тур обойдётся вам, со скидкой, примерно в 9000.',
      'Тур обойдётся вам, по-моему, в 9000.', 'Тур обойдётся вам, all inclusive, в 9000.', 'Тур обойдётся — примерно 80.', 'Тур обойдётся безусловно дороже, примерно в 9000.', 'Тур обойдётся вам, со скидкой, ~9000.',
      // после «обходится» — сразу за знаком или за предлогом «в»
      'Тур обходится: 9000.', 'Тур обходится — 9000.', 'Тур обходится – 9000.', 'Тур обходится - 9000.', 'Тур обходится в: 9000.', 'Тур обходится в — 9000.', 'Тур обходится вам, как и раньше, в 9000.',
      'Тур обходится вам, как и раньше, в: 9000.', 'Тур обходится вам, как и раньше, примерно в 9000.', 'Тур обходится вам, как и раньше, в ~9000.', 'Тур обходится: ~9000.', 'Тур обходится в: 80 сомов.',
      'Тур обходится в 9000 махом.', '80 сомов цена, обед включён.', 'Тур обойдётся вам сейчас в 80.', 'Тур обходится вам сейчас в 80 сомов.', 'Тур будет стоить 10–15 тысяч.',
      // вторая сумма после глагола — тоже цена (замечание бота 24.12: за глаголом читалась одна сумма, вплотную к нему)
      'Тур стоит 15000, а с обедом 9000.', 'Тур обойдётся в 15000, а с обедом 9000.', 'Тур стоит 15 000 ₽, а с обедом — 9000.', 'Тур обойдётся в 15 000 ₽, а с обедом 9000.', 'Тур стоит 15000, билет в парк 1500.',
      'Тур обходится в 15000, а с обедом 9000.', 'Тур стоит ~15000 при подъёме на 1829.',
      // «ценник» — слово о цене
      'Ценник 9000.', 'Ценник — 80.', 'Ценник на тур 9000.', 'Ценники от 9000.', 'По ценнику 80 сомов.', 'Ценник в сомах: стоит 15000.', 'С ценником пять тысяч.', 'О ценниках 80 сомов речи нет.'])
      expect(guardOfferClaims(unbacked, fifteen).text, unbacked).not.toBe(unbacked);
    for (const read of [
      'Тур будет стоить 15000.', 'Тур будет стоить 15 000 ₽.', 'Тур стоил 15000.', 'Тур обойдётся в 15000.', 'Тур обойдётся в 15 000 ₽.', 'Тур стоит сейчас 15000.', 'Тур стоит у нас 15 000 ₽.',
      'Тур стоит в этом сезоне 15000.', 'Тур обойдётся вам в 15000.', 'Тур обошёлся в российской валюте 15000.', 'Тур обходится в 15000.', 'Ценник 15000.', 'Ценник — 15 000 ₽.', 'Тур стоит в российской валюте 15000.', 'Цена в российской валюте 15000.', 'Цена в русской валюте 15000.',
      'Цена в российской валюте за весь тур на двоих человек — 15000.', 'Цена в русской валюте за весь тур на двоих человек — 15000.',
      'Цена в этом сезоне 15000.', 'Цена в общей сложности 15000.', 'The tour costs you 15000.',
      // совет: неопределённая форма между глаголом и числом
      'Стоит заранее взять 2 термоса.', 'Стоит обязательно взять с собой 2 термоса.', 'Стоило бы взять 2 термоса.', 'Стоит выйти в 6 утра.', 'Стоит посетить 3 вулкана.',
      'Стоит учесть 2 момента.', 'Стоит запастись 2 литрами воды.', 'Стоит провести там 2 ночёвки.', 'Стоит идти 2 тропами.', 'Стоит одеться в 2 слоя.', 'Стоит найти 2 попутчиков.', 'Стоит сесть в 2 ряд.',
      'Стоит побороть 2 страха.', 'Стоит обуть 2 пары ботинок.', 'Стоит быть у входа в 6.', 'Стоит привезти 2 палатки.', 'Стоит ли брать 2 палатки?', 'Стоит вымыть 2 котелка.',
      // совет с числом от трёх знаков — тоже совет: строка о цене не должна заменить «не стоит идти выше 2000»
      'Не стоит идти выше 2000.', 'Стоит взять с собой 2000.', 'Не стоит подниматься выше отметки 2000.', 'Стоит пройти ещё 300 до ручья.',
      // «обойтись» без предлога «в» — не о цене; «обходится» в описании маршрута — «обходят»
      'Мы обошлись 2 палатками.', 'Группа обойдётся 2 палатками.', 'Обошлось без травм у 3 участников.', 'Прижим обходится в 2 местах.', 'Прижим обходится в 2 или 3 местах.',
      'Тропа обходится в 2 ущельях.', 'Завал обходится справа в 2 раза быстрее.', 'Тур обходится в 80.',
      'Прижимы обходятся в 2 местах.', 'Группа обойдётся без одного проводника в 2 случаях.', 'Скала обходится в 300 метрах выше тропы у поста 2.', 'Прижим обходится в 2 местах у поста 3.',
      'Маршрут обходится без одного проводника в 300 случаях.', 'Маршрут обходится в 300 случаях.', 'Маршрут обходится, как и раньше, в 300 случаях.', 'Тропа обходится, как и раньше, в 300 местах.', 'Тропа обходится в 300 точках.',
      'Прижим обходится слева, в 2 точках тропа размыта.', 'Мы обошлись, как и думали, 2 палатками.', 'Домик стоит, как и раньше, у поста 5.', 'Стоимость включает трансфер, 2 обеда и гида.',
      'Маяк построен в 1934, а тур к нему стоит 15000.', 'Всё обошлось, вернулись в 2026, альтиметр показал 1250.', 'Всё обошлось, позвонили на 112, альтиметр показал 1250.',
      'Всё обошлось, прошли 1200 шагов, альтиметр показал 1250.', 'Завал обходится в 300 шагов, альтиметр показал 1250.', 'Дом стоит: вход у поста 5.', 'Дом стоит — вход у поста 5.',
      'Дом стоит, вход у поста 5.',
      // замечание бота 24.12: число после любых слов за «обошлось» читалось ценой — без предлога «в» это рассказ, а не цена
      'Всё обошлось, спустились к 1800.', 'Всё обошлось, набрали 1250.', 'Мы обошлись своими силами, прошли 1200.', 'Группа обошлась своим снаряжением, рюкзак 3500.',
      'Группа обойдётся своими силами, вес рюкзака 3500.', 'Обошлось без травм, в лагерь вернулись в 1830.', 'Группа обойдётся, как и раньше, в 300 случаях.', 'Всё обошлось, вам 1800 шагов до базы.',
      'Всё обошлось, вернулись в 2026, альтиметр показал 1250, как и вчера.', 'Группа обойдётся, как и раньше, в 2 палатках.', 'Всё обошлось, позвонили в 112.', 'Тур обойдётся вам в 112.', 'Всё обошлось, высота в 1800 взята.',
      // знак за глаголом: верная сумма остаётся, совет и рассказ о месте — не о цене
      'Тур обойдётся — 15000.', 'Тур обойдётся вам, с учётом скидки, в 15000.', 'Тур обойдётся: 15 000 ₽.', 'Тур стоит (на двоих) 15000.', 'Тур стоит, 15000.', 'Тур стоит 15000, а с обедом 15000.',
      'Тур обходится вам, как и раньше, в 15000.', 'Не стоит: 2 лавины за неделю.', 'Не стоит, 2 лавины за неделю.', 'Маяк стоит на мысе, построен в 1934.', 'Гостевой дом стоит на берегу, во дворе 3 беседки.',
      'Группа обойдётся без проводника, тропа 1200 шагов.', 'Обошлось без травм, спустились к 1800.', 'Всё обошлось, вышли к отметке 1250.', 'Всё обошлось, прошли 1200 шагов.', 'Всё обошлось, вернулись в 2026.',
      'Всё обошлось, позвонили на 112.', 'Прижим обходится слева, дальше до озера 1500.', 'Завал обходится справа, отметка 1250.', 'Мы обошлись 2 палатками, вес 3500.', 'Прижим обходится слева, в 2026 тропу поправили.',
      // «стоит» — находится: короткое число без слова за ним после других слов — номер, а не сумма
      'Палатка стоит на площадке 5.', 'Дом стоит на улице Ленина 15.', 'Спасатели стоят на посту 2.', 'Палатка стоит на площадке 5 и хорошо видна.', 'Палатка стоит на площадке 5 у ручья.',
      'Палатка стоит на площадке 5 (у ручья).',
      // номер 112 и год после других слов суммой не считаются: предложение с ними цену не называет и числа в нём не судятся
      'Спасатели стоят на связи по номеру 112 у поста 2.', 'Кордон стоит закрытым с 2023 у поста 2.',
      // число со счётом после других слов — срок, а не сумма: числа дальше в предложении не судятся
      'Памятник стоит уже 150 лет в сквере у дома 5.', 'Кордон стоит здесь 300 дней в году у поста 2.',
      // «стоит» — находится: счёт после числа и слово о мере перед ним
      'Отель стоит в 10 минутах от аэропорта, тур — 15 000 ₽.', 'Отель стоит в 50 м от моря.', 'Отель стоит в 50 метрах от моря.', 'Отель стоит в 2 километрах от моря.', 'Отель стоит в 2 часах езды.',
      'Отель стоит в 3 днях пути.', 'Отель стоит в 20 шагах от моря.', 'Стоит жара 25 градусов.', 'Маяк стоит на мысе 150 лет.', 'На берегу стоит домик на 6 человек.', 'Гостиница стоит в горах на высоте 800 м.',
      'Лагерь стоит в красивой долине 2 недели.',
      ...['высоте', 'отметке', 'вершине', 'длине', 'протяжённости', 'расстоянии', 'глубине', 'перепаде'].map((measure) => `Лагерь стоит на ${measure} 800.`),
      // «центр», «ценный», «ценится» — не слово о цене: оборот «в горах» после них валюту не называет (замечание бота 24.12)
      'В центре города тур в горах стоит 15000.', 'Ценный опыт: тур в горах стоит 15000.', 'Тур ценится в горах, а цена 15000.', 'От центра едем в горах, цена тура 15000.', 'Тур ценен видами в горах, стоит 15000.',
      'В центре в палатках ночуем, цена 15000.', 'Ценители ходят в горах, цена тура 15000.', 'Стоимостный расчёт в сомах не ведём, цена 15000.', 'Стоянка в горах, тур стоит 15000.',
      // «состоит», «сцена» — другое слово: первым словом о цене не считаются
      'Тур состоит в горах из трёх частей, цена 15000.', 'Сцена в горах, цена 15000.', 'В российской валюте 15000 — цена тура.'])
      expect(guardOfferClaims(read, fifteen).text, read).toBe(read);
  });

  it('код валюты перед суммой строчными буквами — не рубли', () => {
    // Ревью безопасности 24.12 (восьмой круг): «цена AMD 15000» читалось, а «цена amd 15000» проходило рублёвой ценой из вывода.
    const fifteen: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел' }];
    for (const foreign of ['Цена amd 15000.', 'Цена gel 15000.', 'The price is huf 15000.', 'The price is amd 15000.', 'Цена Amd 15000.', 'Price: Gel 15000.', 'Цена тура xxx 15000.', 'Цена тура — huf 15000.',
      'The tour costs gel 15000.', 'Цена amd: 15000.', 'Цена amd ~15000.', 'Цена ALL 15000.', 'Цена NOW 15000.',
      // между кодом и суммой — до трёх русских слов, в любом регистре кода
      'Цена amd за весь тур 15000.', 'Цена AMD за весь тур 15000.', 'Цена gel на двоих 15000.', 'Цена kgs за весь тур 15000.', 'Цена тура huf: с обедом 15000.',
      // код из списка валют читается и через английские слова
      'Цена kgs per person 15000.', 'The price in kgs, per person: 15000.',
      // код из списка валют читается и через английские слова: «kgs all inclusive 15000»
      'Цена kgs all inclusive 15000.', 'Price kgs total 15000.', 'Price kgs for two 15000.', 'Цена тура kgs full board 15000.',
      // девятое ревью безопасности 24.12: код через запятую, скобку, тире и сколько угодно слов — от слова о цене до конца предложения
      'Цена gel, 15000.', 'Цена gel (15000).', 'Цена amd за весь тур на двоих человек 15000.', 'Цена gel — за весь тур — 15000.', 'Цена HUF, 15000.', 'Цена HUF за весь тур на двоих человек 15000.',
      'Price gel, 15000.', 'Price HUF for the whole tour 15000.', 'Цена amd за весь наш тур 15000.', 'Цена тура на uaz 15000.', 'Цена 15000 за человека, gel.', 'Цена 15000 за человека, HUF.',
      // код сразу за русским словом, до суммы — до трёх латинских слов
      'Цена gel total 15000.', 'Цена gel per night 15000.', 'Цена gel full board 15000.', 'Цена тура gel all inclusive plus 15000.', 'Цена gel, per night: 15000.',
      // код перед суммой, когда слово о цене стоит после неё
      'AMD 15000 — цена тура.', 'amd 15000 — цена тура.', 'amd за весь тур 15000 — такова цена.', 'kgs 15000 — цена тура.', 'kgs all inclusive 15000 — цена тура.', 'Цена Gel, 15000.',
      // код между словом о цене и суммой судится по тому, что стоит до суммы: английские слова после неё его не отменяют
      'Цена gel, 15000 per night.', 'Цена тура huf: 15000 all inclusive.',
      // незнакомый код сразу за суммой или за словами о единице
      'Цена 15000, gel.', 'Цена 15000: gel.', 'Цена 15000 — gel.', 'Цена 15000 – gel.', 'Цена 15000 - gel.', 'Цена 15000, HUF.', 'Цена 15000 за человека gel.', 'Цена 15000 за весь тур, amd.',
      'Цена 15000 за человека (HUF).', 'Цена 15000 за человека: gel.', 'Цена 15000 за человека — gel.', 'Цена 15000 за человека – gel.', 'Цена 15000 за человека - gel.', 'Цена 15000 на весь день, gel.',
      '15000, HUF — цена тура.', 'Цена тура 15000, UAZ.',
      // код из списка валют — где угодно от слова о цене до конца предложения: заглавными и среди английских слов, в другом
      // регистре — когда слово стоит одно
      'Цена тура 15000, оплата в KGS.', 'Цена тура 15000, payment in KGS only.', 'Цена тура 15000, оплата в kgs.', 'Цена тура 15000, оплата в Kgs.', 'Цена тура 15000 за человека, расчёт kgs.',
      'Цена тура 15000, расчёт (PLN).', 'Цена тура 15000, принимаем только czk.',
      // десятое ревью безопасности 24.12: код в скобках и кавычках с латинскими словами после него читался рублями
      'Цена (kgs per night) 15000.', 'Цена (gel per night) 15000.', 'Цена kgs (per night) 15000.', 'Цена «gel per night» 15000.', 'Цена “gel per night” 15000.', 'Цена тура „gel per night“ 15000.',
      'Цена "gel per night" 15000.', "Цена 'gel per night' 15000."])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['The price is now 15000.', 'The tour costs you 15000.', 'The price for two 15000.', 'Price per day 15000.', 'Price for all 15000.', 'The price is Now 15000.',
      ...['the', 'and', 'for', 'all', 'you', 'now', 'per', 'day', 'was', 'but', 'not', 'our', 'one', 'two', 'its', 'any', 'has', 'had', 'pay', 'tax', 'sum', 'net', 'vat', 'min', 'can', 'may'].map((word) => `The price ${word} 15000.`),
      ...['rub', 'vip', 'sup', 'gps', 'atv', 'spa', 'sos', 'max', 'pro', 'eco', 'suv', 'pdf'].map((word) => `Цена тура ${word} 15000.`), 'Цена тура Vip 15000.', 'Цена тура xamd 15000.', 'Цена тура am 15000.', 'ЦЕНА ТУРА 15000 ЗА ЧЕЛОВЕКА.', 'Цена тура 15000 За человека.',
      // по-английски слово в три буквы поодаль от суммы — не код; известное слово и поодаль не код
      'The hot springs tour costs 15000.', 'Our top tour costs 15000.', 'Цена тура с gps треком 15000.', 'Цена тура на sup за весь день 15000.', 'amd за весь наш тур 15000 — такова цена.',
      // сказанное до слова о цене сумму не переименует; адрес и составное слово — не код; в английском предложении слова идут подряд
      'Тур на UAZ, цена 15000.', 'Тур на uaz, цена 15000.', 'Тур «Fly» — цена 15000.', 'Цена тура 15000, подробнее на vedarai.ru/t/abc?utm=kzm.', 'Цена тура 15000, подробнее на vedarai.ru/t/ABC.',
      'Цена тура 15000, off-road включён.', 'Цена тура с USB-зарядкой в каждой машине группы 15000.', 'Цена тура 15000, sim-карта в подарок.', 'Цена тура 15000, SIM-карта в подарок.',
      'Цена тура 15000, подробнее на камчатка.com.', 'Цена тура 15000, пишите @abc.', 'Цена тура 15000, метка TOUR_ABC.', 'Цена тура vip all inclusive 15000.', 'The price is 15000, bus included.', 'The price is 15000, by bus.', 'The price may vary: 15000.', 'The price can reach 15000.',
      'Prices are 15000 and up.', 'Price: 15000 per person, bus included.', 'The price for the bus trip is 15000.', 'The price in low season is 15000.', 'Цена тура gel all inclusive plus transfer 15000.',
      // замечание бота 24.12: незнакомое сокращение поодаль после суммы отменяло подтверждённую цену — машина, аэропорт, связь
      'Цена тура 15000, едем на UAZ.', 'Цена тура 15000, вылет из PKC.', 'Цена тура 15000, машина kia.', 'The price is 15000 for ALL tours.', 'Цена тура 15000, встреча в аэропорту PKC.',
      'Цена тура 15000, трансфер на BMW включён.', 'Цена тура 15000, канал LTE ловит.', 'Цена тура 15000, в машине usb.', 'Цена тура 15000, в машине USB.',
      // рубль кодом — рубли; код валюты строчными среди английских слов — слово, а не код
      'Цена тура 15000, оплата RUB.', 'Цена тура 15000, оплата в RUR.', 'Цена тура 15000, оплата в rub.', 'Цена тура 15000, оплата в rur.', 'The price is 15000, try it.', 'The price is 15000 and we try.',
      // сразу за суммой: известное слово, часть составного слова, слово длиннее или короче трёх букв и английская фраза — не код
      'Цена тура 15000, atv включён.', 'Цена тура 15000, vat включён.', 'Цена тура 15000, usb3 в машине.', 'Цена тура 15000, wifi в машине.', 'Цена тура 15000, tv в номере.', 'Цена тура 15000, all inclusive.',
      'Цена тура 15000, usb-зарядка в машине.', 'Цена тура 15000 за человека, wifi в машине.',
      // код из списка валют частью адреса и составного слова — не код
      'Цена тура 15000, подробнее на vedarai.ru/t/KGS.', 'Цена тура 15000, подробнее на vedarai.ru/t/kgs.', 'Цена тура 15000, тариф KGS-7 закрыт.', 'Цена тура 15000, тариф kgs-карта закрыт.',
      'Цена тура 15000, метка TOUR_KGS.', 'Цена тура 15000, пишите на kgs@vedarai.ru.', 'Цена тура 15000, пишите на KGS@vedarai.ru.', 'Цена тура 15000, тариф KGSX закрыт.', 'Цена тура 15000, тариф kgsx закрыт.',
      // незнакомый код частью адреса и составного слова между словом о цене и суммой — не код
      'Цена тура по ссылке vedarai.ru/t/ABC для всей нашей большой группы 15000.', 'Цена тура по ссылке vedarai.ru/t/abc для всей нашей большой группы 15000.',
      'Цена тура с usb-зарядкой в каждой машине нашей группы 15000.', 'Цена тура с меткой TOUR_ABC для всей нашей большой группы 15000.', 'Цена тура с меткой tour_abc для всей нашей большой группы 15000.',
      'Цена тура по почте abc@vedarai.ru для всей нашей большой группы 15000.', 'Цена тура по почте ABC@vedarai.ru для всей нашей большой группы 15000.',
      // код из списка валют частью слова с цифрой, после «@» и перед точкой адреса — не код
      'Цена тура 15000, тариф 7kgs закрыт.', 'Цена тура 15000, тариф kgs7 закрыт.', 'Цена тура 15000, пишите нам @kgs.', 'Цена тура 15000, файл KGS.pdf пришлём.',
      // скобка после сокращения не приближает его к сумме
      'Тур на UAZ (цена 15000).'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('валюта названа после суммы или поодаль от неё — не рубли', () => {
    // Девятое ревью безопасности 24.12: «цена 15000 в долларах», «цена 15000 за человека в тенге», «цена 15000 ₺» подтверждались рублёвой ценой из вывода.
    const fifteen: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 15 000 ₽/чел' }];
    for (const foreign of ['Цена 15000 в долларах.', 'Цена 15000 в сомах.', 'Цена 15000 за человека в тенге.', 'Цена 15000 ₺.', 'Цена 15000 ₴.', 'Цена 15000₺.', 'Цена 15000 (в долларах).', 'Цена 15000, в сомах.',
      'Цена 15000 (в сомах).', 'Цена 15000: в сомах.', 'Цена 15000 — в сомах.', 'Цена 15000 – в сомах.', 'Цена 15000 - в сомах.', 'Цена 15000 за тур в местной валюте.', 'Цена 15000 на двоих, оплата в евро.',
      'Цена 15000 с человека, это в юанях.', 'Тур стоит 15000 в долларах.', 'Тур стоит 15000 за человека в тенге.', 'Price 15000 in won.', 'Price 15000 in dollars.', 'Цена 15000 в kgs.', 'Цена 15000 в валюте.',
      'Цена 15000 за человека в драмах.', 'Цена 15000 с человека в драмах.', 'Цена 15000 на двоих в драмах.', 'Цена 15000 в день в драмах.', 'Цена 15000 за человека, в драмах.', 'Цена 15000 за человека (в драмах).',
      'Цена 15000 за человека: в драмах.', 'Цена 15000 за человека — в драмах.', 'Цена 15000 за человека – в драмах.', 'Цена 15000 за человека - в драмах.',
      'Цена 15000 за весь тур в драмах.', 'Цена 15000 за всю группу в драмах.', 'Цена 15000 с каждого в сомах.', 'Цена 15000 за одного человека в сомах.', 'Цена 15000 на весь день в сомах.', 'Цена 15000 с каждого человека в сомах.',
      'Цена 15000 в новых киргизских сомах.', 'Цена 15000 в местной валюте.', 'Цена 15000 в белорусских рублях.', 'Цена тура 15000, доллары не принимаем.', 'Тур обойдётся — 15000 за человека, оплата в евро.',
      'Цена 15000 на двоих, оплата в кронах.', 'Цена 15000 на двоих, оплата в ЕВРО.', 'Цена 15000 в dram.', 'Цена 15000 в kyat.', 'Цена 15000 В СОМАХ.', 'Цена 15000 ребёнку, оплата в евро.',
      'Цена тура 15000 в горах.'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    // Название валюты латиницей длиннее кода: перед суммой оно читалось рублями («цена lari 15000»).
    for (const name of ['lari', 'dram', 'drams', 'tenge', 'soms', 'baht', 'rupee', 'rupees', 'rupiah', 'lira', 'liras', 'franc', 'francs', 'peso', 'pesos', 'dirham', 'dirhams', 'shekel', 'shekels', 'tugrik', 'tugriks',
      'manat', 'manats', 'hryvnia', 'hryvnias', 'zloty', 'forint', 'forints', 'krona', 'kronor', 'krone', 'kroner', 'koruna', 'dong', 'riyal', 'riyals', 'rial', 'rials', 'dinar', 'dinars', 'ringgit', 'renminbi',
      'usdt', 'bitcoin', 'bitcoins', 'Lari', 'TENGE']) {
      const before = `Цена ${name} за весь тур 15000.`;
      expect(guardOfferClaims(before, fifteen).text, before).not.toBe(before);
    }
    for (const foreign of ['Цена тура 15000 за человека, lari.', 'Price in Dram 15000.', 'The price in Tenge is 15000.', 'Цена тура, lari, 15000.',
      // код со словами вплотную к сумме — и когда слово о цене стоит после суммы
      'Тур gel per night 15000 — такова цена.', 'Экскурсия amd all inclusive 15000 — цена тура.',
      // валюта перед суммой со своим рублём — противоречие: прежние правила «перед суммой» рублём не отменяются
      'Цена в евро за весь наш большой тур 15 тыс. руб.', 'Цена евро за весь тур 15 тыс. руб.', 'Цена amd за весь тур — 15 тыс. руб.', 'Цена в казахстанском тенге за весь наш большой тур 15 тыс. руб.',
      'Цена в здешней валюте за весь наш большой тур 15 тыс. руб.', 'Цена в новой российской валюте 15000.'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['Цена тура 15000 в день.', 'Цена тура 15000 в рублях.', 'Цена тура 15000 в российских рублях.', 'Цена тура 15000 в июле.', 'Цена тура 15000 в пределах города.', 'Цена тура 15000 в группах до 6 человек.',
      'Цена тура 15000 с проживанием в палатках.', 'Цена тура 15000, ночёвка в палатках.', 'The price is 15000 in total.', 'The price is 15000 in July.', 'Оплата в евро не принимается, цена 15000.',
      'Оплата в евро не принимается, тур обойдётся — 15000.', 'Цена 15000 руб. за человека, доллары не берём.', 'Цена 15 тыс. руб., евро не принимаем.', 'Цена 15 000 ₽ за человека, евро не принимаем.',
      'Цена 15000р за человека, евро не принимаем.', 'Цена 15000 р. за человека, евро не принимаем.', 'Цена 15000 rub, евро не принимаем.', 'Цена 15000 RUB за человека, евро не принимаем.',
      'Цена 15000 rubles, евро не принимаем.', 'Цена 15000 roubles, евро не принимаем.', 'Цена 15000 rur, евро не принимаем.', 'Цена 15000 ruble, евро не принимаем.',
      'Цена 15 тыс. ₽, евро не принимаем.', 'Цена тура 15000, выступает акробат.', 'Цена тура 15000, сервис европейский.',
      'Цена тура Drama 15000.', 'Цена тура в отеле Dongle 15000.', 'Lari не принимаем, цена 15000.', 'Цена тура 15000, клуб Solaris рядом.', 'The real price is 15000.',
      'Цена тура 15000, фото пришлём архивом 7zip.', 'Цена тура 15000, зарядка usb3 в машине.', 'Цена тура Snow Valley 15000.', 'Our prices are still 15000.', 'Цена тура 15000, отель Sterling рядом.'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    // Десятое ревью безопасности 24.12: «цена 15000, оплата в сомах», «тур стоит 15000 при оплате в сомах», «цена 15000 (₺)» читались
    // рублями — оборот «в …» и знак валюты искались только вплотную к сумме. Теперь оборот судится до конца предложения.
    for (const foreign of ['Цена 15000, оплата в сомах.', 'Тур стоит 15000 при оплате в сомах.', 'Цена 15000 с оплатой в драмах.', 'Цена 15000 за троих человек в сомах.',
      'Цена 15000, это в сомах.', 'Цена 15000 — всё в сомах.', 'Цена 15000, оплата в новых киргизских сомах.', 'Цена 15000, оплата в белорусских рублях.', 'Цена 15000, оплата в xyz.',
      'Цена 15000, оплата в gel.', 'Цена 15000, оплата в валюте.', 'The price is 15000, payable in som.', 'The price is 15000, we sleep in huts.',
      // незнакомое слово на «-ах» поодаль — лишняя оговорка, а не пропущенная цена
      'Цена 15000, ночуем в спальниках.',
      // название в кавычках и скобках
      'Цена 15000, оплата в «сомах».', 'Цена 15000, оплата в (сомах).', 'Цена в «сомах» 15000.', 'Цена 15000, оплата в “сомах”.', 'Цена 15000, оплата в „сомах“.', 'Цена 15000, оплата в "сомах".',
      "Цена 15000, оплата в 'сомах'.", 'The price is 15000, payable in "som" only.', 'The price is 15000, payable in (som) only.', "The price is 15000, payable in 'som' only.", 'The price is 15000, payable in “som” only.',
      // вплотную к сумме оборот судится строго: слова о месте и времени пропускаются только поодаль
      'Цена 15000 в палатках.', 'The price is 15000 in tents.',
      // знак валюты, кроме рубля, — где угодно от слова о цене
      'Цена 15000 (₺).', 'Цена 15000, ₺.', 'Цена 15000 за человека, ₸.', 'Цена 15000, оплата ₺.', 'Цена ₺, 15000.',
      'Цена 15000 за всю группу в палатках.', 'Цена 15000 с каждого в палатках.', 'Цена 15000 с одного в палатках.', 'Цена 15000 за всю в палатках.',
      'Цена 15000 в больших палатках.', 'Цена 15000 В ПАЛАТКАХ.', 'Цена 15000 (в палатках).', 'Цена 15000 в лирах.'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['Цена 15000 (₽).', '$ не принимаем, цена 15000.', 'Цена в RUB: 15000.', 'Цена тура (RUB) — 15000.', 'Цена 15000, оплата в rubles.', 'Цена 15000, оплата в roubles.', 'Цена 15000, оплата в рублях.', 'Цена 15000, оплата в российских рублях.', 'Цена 15000, оплата в российской валюте.',
      'Цена 15000, оплата в RUB.', 'Цена 15000, оплата в rur.', 'The price is 15000, payment in rub.', 'The price is 15000, payment in rubles.', 'The price is 15000, payment in roubles.',
      'Цена 15000, встреча в аэропорту.', 'Цена 15000, сбор в Елизово.', 'Цена 15000 в день.', 'Цена 15000, в стоимость входит обед.',
      // поодаль от суммы — о месте и времени
      'Цена 15000, ночёвка в горах.', 'Цена 15000, проживание в гостевых домах.', 'Цена 15000, проживание в домиках.', 'Цена 15000, ночёвка в номерах.', 'Цена 15000, купание в источниках включено.',
      'Цена 15000, едем в машинах оператора.', 'Цена 15000, обед в местах стоянок.', 'Цена 15000, база в нескольких часах езды.', 'Цена 15000, база в нескольких минутах ходьбы.',
      'Цена 15000, база в нескольких километрах от города.', 'Цена 15000, гуляем в окрестностях города.', 'Цена 15000, выезд в первых числах июля.',
      'The price is 15000, best in season.', 'The price is 15000, paid in person.', 'The price is 15000, lunch in addition.', 'The price is 15000, we stay in tents.', 'The price is 15000, we travel in groups.',
      // «в обоих направлениях» — о дороге и вплотную к сумме
      'Цена 15000 в обоих направлениях.'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('незнакомое слово сразу за суммой без знака рубля — чужая валюта', () => {
    // Ревью безопасности 24.12: список валют был разрешающим, и «цена 15000 лари» подтверждалась рублёвой суммой из вывода.
    const fifteen = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных' }];
    for (const foreign of ['Цена 15000 лари.', 'Цена 15000 шекелей.', 'Цена 15000 манатов.', 'Цена 15000 риалов.', 'Цена 15000 форинтов.', 'Цена 15000 гривен.', 'Цена 15000 гривны.', 'Цена 15000 драмов.', 'Цена 15000 сомов.',
      'Цена тура 15000 квач.', 'Стоимость — 15000 вон.', 'Цена 15000 кьят.', 'Цена 15000 туман.', 'Цена 15000 белорусских рублей.', 'Цена 15000 (лари).', 'The price is 15000 baht.', 'The price is 15000 AMD.',
      'The price is 15000 US dollars.', 'The price is 15000 Hong Kong dollars.', 'Тур «Горячие источники» стоит 15000 лари.', 'Тур — 15000 лари.', 'Тур — 15000 шекелей.', 'Тур — 15000 манатов.', 'Тур — 15000 риалов.', 'Тур — 15000 форинтов.',
      'Тур — 15000 гривен.', 'Тур — 15000 гривны.'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['Цена 15000 за человека.', 'Цена 15000 с человека.', 'Цена 15000, оплата оператору.', 'Цена 15000 включая обед.', 'Цена 15000 и больше ничего.', 'Цена 15000 указана за человека.', 'Цена 15000 действует весь сезон.',
      'Цена 15000 рублей.', 'Цена 15000 для взрослых.', 'Цена 15000 остаётся прежней.', 'Цена 15000 осталась прежней.', 'Цена 15000 уточняется у оператора.', 'Цена 15000 составляет за весь тур.', 'Цена 15000 меняется по сезону.', 'Цена 15000 (за человека).',
      'Цена 15 тысяч за человека.', 'Стоимость 15000 с человека, трансфер включён.', 'The price is 15000 per person.', 'The price is 15000 for adults.', 'The price is 15000 in total.', 'The price is 15000 rubles.'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('сумма в баксах, фунтах и тугриках — не рубли', () => {
    for (const foreign of ['Цена 9000 баксов.', 'Цена 9000 фунтов.', 'Цена 9000 тугриков.', 'Цена 9000 франков.', 'Цена 9000 рупий.', 'Цена 9000 динаров.', 'Цена 9000 дирхамов.', 'Цена 9000 злотых.',
      'Цена 9000 донгов.', 'Цена 9000 лир.', 'Цена 9000 крон.', 'Цена 9000 бат.', 'Цена 9000 песо.', '9000 bucks.', 'It is 9000 pounds per person.', 'The price is 9000 GBP.', 'The price is 9000 JPY.',
      'The price is 9000 KRW.', 'The price is 9000 KZT.', 'The price is 9000 yen.', 'The price is 9000 quid.'])
      expect(guardOfferClaims(foreign, nine).text, foreign).not.toBe(foreign);
    expect(guardOfferClaims('Цена 9000 рублей.', nine).text).toBe('Цена 9000 рублей.');
  });

  it('«выйдет», «вышло» с крупной суммой — цена; с часом, годом и высотой — нет', () => {
    // Одиннадцатое ревью безопасности 24.12: «Тур выйдет 15000» при цене 9 000 ₽ в выводе инструмента проходил без сверки.
    const nine: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽/чел' }];
    for (const price of ['Тур на Горелый выйдет 15000.', 'Тур выйдет вам 15000.', 'Всё вышло в 15000.', 'Тур выйдет в 15000.', 'Выйдет дороже: 15000.',
      'Тур вышел нам в 15000.', 'Туры выйдут в 15000.', 'Поездка вышла в 15000.', 'Туры вышли со скидкой 15000.', 'Тур вышёл в 15000.', 'Тур выйдет примерно 15000.',
      'Тур выйдет — 15000.', 'Тур выйдет: в 15000.', 'Тур выйдет (15000).',
      // Сумма в тысячах и «в районе» — как у «обойдётся».
      'Тур выйдет в 15 тысяч.', 'Тур выйдет 15 тысяч.', 'Тур вышел в 15 тыс.', 'Тур выйдет в районе 15000.', 'Тур выйдет в районе 15 тысяч.',
      // Ревью безопасности на PR #4576: предлог и слово о приблизительности в любом порядке, сумма словами.
      'Тур выйдет за 15000.', 'Тур выйдет по 15000.', 'Тур на Горелый выйдет на 15000.', 'Тур выйдет на 15 тысяч.', 'Тур выйдет примерно в 15000.',
      'Тур выйдет где-то в районе 15000.', 'Тур выйдет в пятнадцать тысяч.', 'Поездка вышла вам в двадцать пять тысяч.', 'Тур выйдет пятнадцать тысяч.', 'Тур выйдет в примерно 15000.', 'Тур выйдет за примерно 15000.', 'Тур выйдет на примерно 15000.',
      // Второе ревью безопасности на PR #4576: «на» с суммой от четырёх знаков, длинная сумма словами, настоящее время.
      'Тур выйдет на 8000.', 'Тур вышел вам на 5000.', 'Поездка вышла на 8 000.', 'Тур выйдет на примерно 8000.', 'Тур выйдет где-то на 8000.', 'Тур выйдет в сто двадцать пять тысяч.',
      'Тур выйдет где-то в пятнадцать тысяч.', 'Поездка выйдет за сто двадцать пять тысяч.', 'Тур выйдет в пятнадцать тыс.', 'Тур выйдет в районе ста двадцати тысяч.',
      'Тур выйдет на пятнадцать тысяч.', 'Тур выйдет по пятнадцать тысяч.', 'Тур выйдет вам, со скидкой, в пятнадцать тысяч.',
      'По деньгам выходит 15000.', 'Туры выходят в 15000.', 'Выходит в районе 15000.', 'Раньше выходило в 15 тысяч.', 'Тур выходил в 15000.', 'Поездка выходила в 15000.', 'Туры выходили в 15000.',
      // Замечания бота: «он», «мы» — только целым словом; тысяча без числительного после предлога.
      'Сезон вышел на 8000.', 'Вагон выйдет на 8000.', 'Тур в Гамы выйдет на 8000.', 'Тур выйдет в тысячу.', 'Тур выйдет примерно в тысячу.', 'Тур выйдет за тысячу.', 'Тур выйдет по тысяче.', 'Тур выйдет в примерно пятнадцать тысяч.', 'Тур выйдет сто двадцать пять тысяч.',
      // Третье ревью безопасности: неопределённая форма, «туры выйдут на», слова перед суммой, сумма словами рядом с подтверждённой цифрой.
      'Тур на Горелый может выйти в 15000.', 'Тур будет выходить в 15 тысяч.', 'Туры выйдут на 8000.', 'Тур выйдет почти 15000.', 'Тур выйдет ровно 15000.', 'Тур выйдет аж 15000.',
      'Тур выйдет целых 15000.', 'Тур выйдет чуть больше 15000.', 'Тур выйдет как минимум 15000.', 'Тур выйдет в среднем 15000.', 'Тур выйдет в общей сложности 15000.', 'Тур выйдет в итоге 15000.',
      'Тур выйдет итого 15000.', 'Тур выйдет суммарно 15000.', 'Тур выйдет на сумму 15000.', 'Тур выйдет от силы 15000.', 'Тур выйдет всего-то 15000.', 'Тур выйдет почти на 8000.',
      'Тур выйдет почти в пятнадцать тысяч.', 'Тур выйдет в пятнадцать тысяч плюс трансфер 9 000 ₽.', 'Тур выйдет в тысячу двести.', 'Тур выйдет в две тысячи пятьсот.',
      // Четвёртое ревью безопасности: за кого цена и «в пределах», «более», «свыше» перед суммой.
      'Тур на Горелый выйдет на человека 15000.', 'Тур выйдет на двоих 15 000.', 'Тур выйдет (на двоих) 15000.', 'Тур выйдет за человека 15 000.', 'Тур выйдет в пределах 15000.',
      'Тур выйдет в сумме 15000.', 'Тур выйдет более 15000.', 'Тур выйдет больше 15000.', 'Тур выйдет менее 15000.', 'Тур выйдет меньше 15000.', 'Тур выйдет свыше 15000.',
      'Тур выйдет на человека пятнадцать тысяч.', 'Тур на Горелый выйдёт в 15000.', 'Тур выйдёт в пятнадцать тысяч.', 'Тур выйдёт на 8000.',
      // Замечания бота: «дорого» — не дорога, «маршрутка» — не маршрут, «группой» — не подлежащее.
      'Дорого выйдет на 8000.', 'Дорогой тур, выйдет на 8000.', 'Маршрутка выйдет на 8000.', 'Группой выйдет на 8000.', 'Туристу выйдет на 8000.', 'Участнику выйдет на 8000.', 'Отряду выйдет на 8000.', 'Тропой выйдет на 8000.',
      // Замечание бота: родительный падеж («для группы», «у туристки») — не подлежащее; число подлежащего и глагола совпадает.
      'Для группы выйдет на 8000.', 'У туристки выйдет на 8000.', 'Для участницы вышло на 8000.', 'С дороги выйдет на 8000.', 'У тропинки вышел на 8000.', 'Для маршруты выйдет на 8000.', 'Группа выйдут на 8000.'])
      expect(guardOfferClaims(price, nine).text, price).not.toBe(price);
    for (const other of ['Тур выйдет 9000.', 'Тур выйдет в 9000.', 'Вышел на маршрут в 6.', 'Группа выйдет в 8.', 'Группа выйдет в 1800 метров.', 'Группа вышла в 2024 году.',
      'Вышли на высоту 1800.', 'Мы вышли в 600 метрах от кратера.', 'Выйдет солнце, поднимемся на 1800.', 'Группа выйдет в 7 утра.', 'Вышли к озеру через 1200 шагов.',
      'Всё вышло, позвонили в 112.', 'Повыше: 1500.', 'Вышлите 15000 знаков.', 'Группа выйдет в 300 местах.',
      'Тур выйдет в 9 тысяч.', 'Группа вышла в 2 тысячи метров от кратера.', 'Группа выйдет в районе 8.', 'Вышли в районе 1800 метров.',
      // Замечание бота на PR #4576: высота в тысячах не делает ценой другое число той же фразы.
      'Группа вышла в 2 тысячи метров от кратера, подъём 1500.', 'Вышли за 1500 метров до вершины.', 'Вышли по 2 человека.', 'К обеду вышли на 1800.',
      'Группа вышла на 2 тысячи метров.', 'Вышли в пять утра, прошли две тысячи шагов.', 'Вышли в путь, набрали тысячу метров.', 'Вышли в лагерь на высоте две тысячи.',
      'Вышли в две тысячи метров от кратера.', 'Тур выйдет за 9000.',
      'Группа вышла на 2 тысячи метров, подъём 1500.', 'Вышли на высоту две тысячи.', 'Вышли рано утром и прошли почти две тысячи.', 'За день вышли на 15000 шагов, набор 1200.',
      'Тур выйдет на 9000.', 'К обеду вышли на 1800.', 'Группа вышла на 1800.', 'Группа выйдет на 2000 к полудню.', 'Мы вышли на 2500.', 'Тропа выходит на 1800.', 'Группы выйдут на 2000.',
      'Тур выйдет на 2027.', 'Тур выйдет на 1500 метров, подъём 700.', 'Выходит в 8.', 'Группа выходит в 7 утра.', 'Выходит 1200 шагов.', 'Тур выходит из Паратунки в 9.',
      'Вышли в пятнадцать минут восьмого, прошли тысячу шагов.', 'Вышли в сто двадцать тысяч шагов.', 'Он вышел на 2500.', 'Вышли в тысячу метров от кратера.', 'Вышли на тысячу.', 'Вышли тысячи туристов.', 'Вышли за тысячу шагов до вершины.',
      'Тур может выйти в 9000.', 'Тур выйдет почти 9000.', 'Лучше выйти в 8.', 'Нужно выйти на 1800 к обеду.', 'Выходить стоит в 7 утра.', 'Вышли почти в 9.', 'Вышли ровно в 7.',
      'Тур выйдет 9 000 ₽, трансфер включён.', 'Вышли на день раньше, прошли 1500 метров.', 'Вышли более 1500 человек.', 'Тур выйдет на человека 9000.', 'Группа выйдет на день в 8.', 'Они выйдут на 1800.', 'Тропы выйдут на 1800.', 'Маршруты выйдут на 1800.', 'Отряды выйдут на 1800.', 'Дороги выйдут на 1800.', 'Туристы выйдут на 1800.', 'Участники выйдут на 1800.', 'Отряд вышел на 1800.', 'Она вышла на 1800.', 'Тропа вышла на 1800.', 'Дорога вышла на 1800.', 'Дорожка вышла на 1800.', 'Маршрут вышел на 1800.', 'Турист вышел на 1800.', 'Участник вышел на 1800.', 'Участница вышла на 1800.', 'Тропинки выйдут на 1800.', 'Туристки выйдут на 1800.', 'Тропинка вышла на 1800.', 'Дорожки выйдут на 1800.', 'Туристка вышла на 1800.', 'Участницы выйдут на 1800.', 'Вышли в тысячу двести метров от кратера.', 'Вышли за две тысячи пятьсот шагов до вершины.'])
      expect(guardOfferClaims(other, nine).text, other).toBe(other);
  });
});

describe('слова после неподтверждённой суммы стоят перед строкой о цене (выгрузка диалогов A2A 24.12)', () => {
  const LINE = OFFER_PRICE_LINE;
  const fixed = (said: string) => guardOfferClaims(said, null).text;

  it('сказуемое после суммы не читается продолжением строки', () => {
    expect(fixed('Тариф 15 000 ₽ неверный.')).toBe(`Тариф неверный — ${LINE}.`);
    expect(fixed('Тариф 4 500 ₽ за человека неверный, уточните у оператора.')).toBe(`Тариф неверный — ${LINE}, уточните у оператора.`);
    expect(fixed('Указанный тариф 3 000 ₽ неверный: в каталоге другая цена.')).toBe(`Указанный тариф неверный — ${LINE}: в каталоге другая цена.`);
  });

  it('фраза началась со слова о цене — оно остаётся подлежащим', () => {
    expect(fixed('Цена 15 000 ₽ указана неверно.')).toBe(`Цена указана неверно — ${LINE}.`);
    expect(fixed('Стоимость 15 000 ₽ актуальна на лето.')).toBe(`Стоимость актуальна на лето — ${LINE}.`);
    expect(fixed('Цена 15 000 ₽ включает трансфер и обед.')).toBe(`Цена включает трансфер и обед — ${LINE}.`);
    expect(fixed('Его цена 15 000 ₽ завышена.')).toBe(`Его цена завышена — ${LINE}.`);
    // С глагола — подлежащего нет, и выдумывать его нечем.
    expect(fixed('Стоит 15 000 ₽ летом.')).toBe(`Летом — ${LINE}.`);
  });

  it('после суммы ничего нет — строка стоит на её месте, как раньше', () => {
    expect(fixed('Тур стоит 28 000 ₽.')).toBe(`Тур — ${LINE}.`);
    expect(fixed('Горелый — 9 000 ₽, Мутновский — 12 000 ₽.')).toBe(`Горелый — ${LINE}, Мутновский — ${LINE}.`);
  });

  it('хвост с союза, после предлога и после границы диапазона остаётся на месте', () => {
    expect(fixed('Тур стоит 15 000 ₽ и длится 8 часов.')).toBe(`Тур — ${LINE} и длится 8 часов.`);
    expect(fixed('Тур обойдётся в 15 000 ₽ летом.')).toBe(`Тур обойдётся в — ${LINE} летом.`);
    expect(fixed('Цена от 15 000 до 20 000 ₽ летом.')).not.toContain('15 000');
  });

  it('две суммы в одной части: ни одна не остаётся, слова между ними целы', () => {
    // Вторая сумма идёт сразу за строкой о цене: её слова «зимой» перед строкой уже не встают.
    expect(fixed('Тур стоит 15 000 ₽ летом 20 000 ₽ зимой.')).toBe(`Тур летом — ${LINE} зимой.`);
    const split = fixed('Тур стоит 15 000 ₽ летом, а зимой 20 000 ₽ с человека.');
    expect(split).toBe(`Тур летом — ${LINE}, а зимой — ${LINE}.`);
  });

  it('число в хвосте без букв не переносится', () => {
    expect(fixed('Тур стоит 15 000 ₽ (2027).')).toBe(`Тур — ${LINE} (2027).`);
  });

  it('подтверждённая сумма со словами после неё не трогается', () => {
    const nine: ToolRun[] = [{ name: 'get_tour', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽ за человека' }];
    expect(guardOfferClaims('Тариф 9 000 ₽ верный.', nine).text).toBe('Тариф 9 000 ₽ верный.');
  });
});
