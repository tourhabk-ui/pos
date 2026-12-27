/**
 * Места, цена и дорога на английском и китайском сверяются с выводом инструментов
 * так же, как на русском (ревью безопасности 23.12: «5 seats available» при
 * «нет свободных» уходило гостю виджета и чужому агенту без проверки).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { claimInRussian, SEATS_NOTE } from '@/lib/kuzmich/foreign-claims';
import { guardOfferClaims, OFFER_SEATS_NOTE } from '@/lib/kuzmich/offer-claim-guard';

const run = (output: string) => [{ name: 'get_tours', producedData: true, output }];
const FIVE = 'ID7: "Горячие источники" (Паратунка) 9 000 ₽/чел | Мест: 5 | Ближайшая дата: 27 декабря';
const NONE = 'ID7: "Горячие источники" 9 000 ₽/чел | Мест: нет свободных | Ближайшая дата: нет';
const HONEST = /not confirmed by our data, the operator will confirm|暂无数据证实，请以运营商确认为准/;
const SEATS_NOTE_EN = 'Seat availability not confirmed by our data, the operator will confirm.';

// «This weekend», «Saturday» — ближайшие дни: часы стоят на среде 23 декабря.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T00:00:00Z') }); });
afterAll(() => { vi.useRealTimers(); });

describe('цена, места и дорога не по-русски', () => {
  it.each([
    'There are 5 seats available on December 27.',
    '5 seats are available on 27 December.',
    'Yes, five seats left on Dec. 27.',
    'The tour costs 9,000 rubles per person, 5 seats left on December 27th.',
    '[Hot springs](https://vedarai.ru/catalog/tours/7?from=5000) — 9,000 RUB per person, available seats: 5.',
    'Price from 9 000 ₽ per person.',
    'Seat availability is confirmed by the operator.',
    'The bus has 17 seats, the road takes 2 hours.',
    'Beautiful spots to visit: Gorely and Mutnovsky.',
    'There are 5 places to see near the hot springs.',
    'If seats are available, the operator will confirm your request.',
    'The hike is 5 km long, from 800 m to 1,500 m above sea level.',
    'Children from 5 years old are welcome.',
    'The price includes transfer and lunch.',
    'Seats are available on December 27, breakfast is included.',
    'There are seats this weekend, on December 27.',
    'In December there are free seats.',
    '12月27日还有5个名额。',
    '价格9000卢布/人，12月27日余位5个。',
    '价格0.9万卢布。',
    '余位请以运营商确认为准。',
    '如果有名额，运营商会确认。',
    '路线长5公里，海拔1500米。',
    'The operator will confirm the seats.',
    'We will visit 8 places on December 27.',
    'Places are unavailable due to snow.',
    'On December 28, a bus with 17 seats departs.',
    'Some places are unavailable due to snow.',
    'These places are not open in winter.',
    'These spots are open all year.',
    'Some places are not available in winter.',
    'Places are closed in winter.',
    'The place is full of geysers.',
    'There are 8 beautiful spots near the lake.',
    '8 places to visit near the volcano.',
    'We have 5 spots for December 27.',
    '5 seats left on 27.12.',
    'The bus has 17 seats and leaves at 10.30.',
    'The bus has 17 seats and leaves at 10.10.',
    'The bus with 17 seats departs 10.30 sharp.',
    'The bus has 17 seats and a 12.50 m body.',
    'The bus with 17 seats covers 12.10 km.',
    '5 seats left on 12/27.',
    '5 seats left on 2026-12-27.',
    'The support line works 24/7, the bus has 17 seats.',
    '9,000 RUB, 2 days.',
    'RUB 9,000 2 days.',
    '巴士有17个座位。',
    '车上座位数：17。',
    'The helicopter has 17 seats.',
    'See <a href="/catalog?seats=4&price=9000">the tour</a>.',
    'Open /catalog?seats=4&price=5000 to see it.',
    '12月27日有5个座位。',
    '名额：5。',
  ])('верно — цело: %s', (claim) => {
    expect(guardOfferClaims(claim, run(FIVE)).text).toBe(claim);
  });

  it.each([
    'There are 5 seats available on December 28.',
    'There are seats on Dec. 28.',
    '价格9000卢布，8 seats left。',
    '价格9000卢布，sold out。',
    '12月27日名额没有了。',
    '名额没了。',
    'Seats are unavailable on December 27.',
    'Seats on December 27 are unavailable.',
    'The tour is already full.',
    'There are none left.',
    'We have 5 spots for December 27, 8 spots for December 28.',
    'We have 8 spots for December 27.',
    'The bus on Saturday has 8 seats.',
    'On December 27 the bus has 8 seats.',
    'The bus has 8 seats this weekend.',
    'The jeep on Saturday: 8 seats.',
    '12月27日巴士有8个座位。',
    'The bus has 8 seats on 27.12.',
    'The bus has 8 seats until 27.12.',
    'We have 8 spots on 27.12.',
    '2026-12-28车上有5个座位。',
    'The bus has 8 seats on 27.12.2026.',
    'The bus has 8 seats on 27/12.',
    'The bus has 8 seats on 12/27.',
    'The bus has 8 seats on 2026-12-27.',
    '27.12 the bus has 8 seats.',
    '5 seats left on 28.12.',
    '5 seats left on 28/12/2026.',
    '5 seats left on 12/28.',
    '2026-12-28有5个座位。',
    '车上5个座位 28.12。',
    'All spots are full.',
    'The spots are unavailable.',
    'Places are full on December 27.',
    'We have spots for December 28.',
    'Spots: 8.',
    'Tickets: 8.',
    '8 spots remain.',
    '8 spots remain for December 27.',
    'Only 8 spots remain on this tour.',
    'We have open spaces for December 28.',
    '8 open spaces.',
    '8 spots on December 27 are left.',
    'Fees: 8,000 RUB.',
    'The fee is 8000.',
    'Open spaces for December 28.',
    'Our tour is cheaper.',
    'USD 9000 per person.',
    'The tour is 9000 dollars.',
    'EUR 9000.',
    '9000 euros.',
    'CNY 9000.',
    '9000 rmb.',
    '9000欧元。',
    '9000人民币。',
    'We ran out of seats.',
    'We still have room for 8 more people.',
    'The price is 2 million rubles.',
    'It costs nine thousand rubles.',
    '9,000 dollars per person.',
    '9,000 euros per person.',
    '价格0.9万元。',
    '价格9000元。',
    '价格9000美元。',
    'The price is $9,000.',
    '9,000 EUR per person.',
    'The helicopter tour has 8 seats on December 27.',
    'The jeep is ready, 8 seats on December 27.',
    'The boat has 8 seats on December 27.',
    'The helicopter tour has 8 seats.',
    'The boat leaves on December 27 and has 8 seats.',
    '直升机游还有8个座位。',
    '12月27日有8个座位。',
    '车上还剩8个座位。',
    'Free seats: 4.',
    'Seats in January are available.',
    'Spots are no longer available on December 27.',
    'There are 8 seats available on December 27.',
    'The tour costs 15,000 rubles per person.',
    'The tour costs 9,000 rubles, 3,000 for children.',
    'Price: 5,000–9,000 RUB.',
    'Only 2 left for December 27!',
    'No seats on December 27.',
    'The tour is fully booked.',
    'It is $200 per person.',
    'The price is lower than others.',
    'We have several spots available on January 3.',
    'There are plenty of seats on Saturday.',
    'The road is open.',
    'The pass is closed now.',
    'Seats are available on December 27 and 28.',
    '12月28日还有5个名额。',
    '12月27日还有八个名额。',
    '价格15000卢布。',
    '价格1.5万卢布/人。',
    '12月27日已满员。',
    '名额已售罄。',
    '道路已开放。',
    '每人9000卢布，儿童3000卢布。',
  ])('не сходится с выводом: %s', (claim) => {
    expect(guardOfferClaims(claim, run(FIVE)).text).toMatch(HONEST);
  });

  it.each([
    'Yes, there are 5 seats available on December 27.',
    'Seats are available.',
    'We still have some free seats.',
    'There is availability on December 27.',
    '还有名额。',
  ])('мест нет, а ответ обещает: %s', (claim) => {
    expect(guardOfferClaims(claim, run(NONE)).text).toMatch(HONEST);
    expect(guardOfferClaims(claim, null).text).toMatch(HONEST);
  });

  it('строка на языке ответа, название со ссылкой остаётся, соседние предложения целы', () => {
    const link = '[Hot springs](https://vedarai.ru/catalog/tours/7)';
    expect(guardOfferClaims(`- ${link} — 15,000 RUB, 8 seats left. Take warm clothes.`, run(FIVE)).text)
      .toBe(`- ${link} — price and seat availability not confirmed by our data, the operator will confirm. Take warm clothes.`);
    expect(guardOfferClaims('价格15000卢布。请带保暖衣物。', run(FIVE)).text).toBe('价格暂无数据证实，请以运营商确认为准。请带保暖衣物。');
    expect(guardOfferClaims('Тур на 27 декабря, цена 15000 RUB за всё.', run(FIVE)).text).toBe('Цену не подтверждаю, данных нет — уточнит оператор.');
  });

  it('цена тура из базы подтверждает и «9,000 RUB», чужая — нет', () => {
    const tours = [{ id: '7', title: 'Горячие источники', price: { amount: 9000, unit: 'per_person', each: null } }];
    expect(guardOfferClaims('"Горячие источники" costs 9,000 RUB per person.', null, tours).text).toBe('"Горячие источники" costs 9,000 RUB per person.');
    expect(guardOfferClaims('The "Горячие источники" tour is 9,000 RUB per person.', null, tours).text).toContain('9,000 RUB');
    expect(guardOfferClaims('«Горячие источники»：价格9000卢布/人。', null, tours).text).toContain('9000');
    for (const claim of ['"Горячие источники" costs 8,000 RUB per person.', '"Горячие источники" costs 9,000 RUB.', '"Горячие источники" costs 9,000 RUB per group.', '"Горячие источники": transfer 9,000 RUB per person.', '"Горячие источники" costs 9,000 RUB per person, 3,000 for children.', 'The heli tour costs 9,000 RUB per person. "Горячие источники" is nice.'])
      expect(guardOfferClaims(claim, null, tours).text, claim).toMatch(HONEST);
    for (const listed of ['- "Горячие источники" costs 9,000 RUB per person.', '  2. "Горячие источники" costs 9,000 RUB per person.', 'Hi! "Горячие источники" costs 9,000 RUB per person.'])
      expect(guardOfferClaims(listed, null, tours).text).toBe(listed);
    expect(guardOfferClaims('"Горячие источники" costs $9,000 per person.', null, tours).text).toMatch(HONEST);
    expect(guardOfferClaims('- <a href="/catalog/tours/7">Hot springs</a> — 15,000 RUB.', run(FIVE)).text).toBe('- <a href="/catalog/tours/7">Hot springs</a> — price not confirmed by our data, the operator will confirm.');
    // Обещание в кавычках или в тексте ссылки — не название: его не оставляем.
    expect(guardOfferClaims('"8 seats left" — book now.', run(FIVE)).text).toBe('Seat availability not confirmed by our data, the operator will confirm.');
    expect(guardOfferClaims('- [Only 8,000 RUB](https://vedarai.ru/tours) per person.', run(FIVE)).text).toBe('- Price not confirmed by our data, the operator will confirm.');
    for (const [name, claim] of [['Есть места', '«Есть места» — 8,000 RUB.'], ['Seats available', '"Seats available" — 8,000 RUB.'], ['8000', '"Всего 8000" — 15,000 RUB.']] as const)
      expect(guardOfferClaims(claim, run(FIVE)).text, claim).not.toContain(name);
    // Сумма и число дней рядом — не одно число; валюта в выводе та же — цена верна.
    expect(guardOfferClaims('$100 2 days.', [{ name: 't', producedData: true, output: 'цена 100 USD' }]).text).toBe('$100 2 days.');
    for (const claim of ['100 USD 2 days.', 'The price is 100$ 2 days.', 'USD 100 per person.', '100 dollars, 2 days.']) expect(guardOfferClaims(claim, [{ name: 't', producedData: true, output: 'цена 100 USD' }]).text, claim).toBe(claim);
    // Название валюты латиницей русскую фразу английской не делает.
    expect(guardOfferClaims('Цена 8 000 yuan.', run(FIVE)).text).toBe('Цену не подтверждаю, данных нет — уточнит оператор.');
    const own = 'Good news about the seats for your group. The operator will confirm the seats.';
    expect(guardOfferClaims(own, run(FIVE)).text).toBe(own);
    const two = [...tours, { id: '8', title: 'Вулкан Горелый', price: { amount: 12000, unit: 'per_person', each: null } }];
    expect(guardOfferClaims('"Вулкан Горелый" costs 9,000 RUB per person.', null, two).text).toMatch(HONEST);
    expect(guardOfferClaims('"Горячие источники" and "Вулкан Горелый" cost 9,000 RUB per person.', null, two).text).toMatch(HONEST);
  });

  it('места названы словами, которых проверка не знает, — строка об операторе на языке ответа', () => {
    expect(guardOfferClaims('Good news about the seats for your group.', run(NONE)).text).toContain(SEATS_NOTE.en);
    expect(guardOfferClaims('Good news about the seats for your group.', run(FIVE)).text).toContain(SEATS_NOTE.en);
    expect(guardOfferClaims('名额很紧张。', run(FIVE)).text).toContain(SEATS_NOTE.zh);
    expect(OFFER_SEATS_NOTE).toBe(SEATS_NOTE.ru);
    expect(guardOfferClaims('See <a href="/prices">our page</a>.', null).text).toBe('See <a href="/prices">our page</a>.');
  });

  // Словарь: каждая строка — своё правило. Дальше судят русские обороты, у них свои тесты.
  it.each([
    ['Two more seats left.', '2 свободных мест .'],
    ['Seats in December are available.', 'места в декабре есть .'],
    ['Seats for the day after tomorrow, tomorrow and today.', 'места for the послезавтра , завтра and сегодня .'],
    ['Seats at the weekend.', 'места на выходные .'],
    ['Seats on December 28 are not available.', 'мест на 28 декабря нет .'],
    ['Places are gone.', 'мест нет .'],
    ['Seats every Saturday, on Sunday.', 'места в любую субботу , в воскресенье .'],
    ['The operator will confirm the price.', 'подтвердит оператор the цена .'],
    ['The price is confirmed by the operator.', 'The цена подтвердит оператор .'],
    ['Check with the operator if seats are left.', 'подтвердит оператор если есть свободные места .'],
    ["There aren't any seats left.", 'There мест нет .'],
    ['Spots are no longer available.', 'мест нет .'],
    ['Seats are not available.', 'мест нет .'],
    ['All seats are taken.', 'мест нет .'],
    ['Seats have been sold.', 'мест нет .'],
    ['Free seats: 5.', 'свободных мест: 5 .'],
    ['Seats left — 3.', 'свободных мест: 3 .'],
    ['5 seats on December 27.', '5 свободных мест на 27 декабря .'],
    ['The bus has 17 seats.', 'The bus has 17 сидений .'],
    ['Seat availability is unknown.', 'наличие мест is unknown.'],
    ['No availability in May.', 'мест нет в мае'],
    ['RUB 9,000 per adult.', '9 000 ₽ за человека .'],
    ['₽ 9000 each.', '9000 ₽ за человека .'],
    ['$200 per group.', '200 $ за группу .'],
    ['Costs 15k.', 'стоит 15 тысяч .'],
    ['From 9,000 to 12,000 roubles.', 'от 9 000 до 12 000 ₽ .'],
    ['Starting at 9,000 rubles.', 'от 9 000 ₽ .'],
    ['Prices start from 9000.', 'цена от 9000.'],
    ['The price for adults.', 'The цена для взрослым .'],
    ['The price: the trail is 1,500 m, 12 km, from 100 years old, 300 days, 24 hours, 100 people.', 'The цена : the trail is 1 500 метров , 12 км , от 100 лет old, 300 дней , 24 часов , 100 человек .'],
    ['The price is lower than elsewhere.', 'The цена ниже than elsewhere.'],
    ['No free spots.', 'мест нет .'],
    ['Fully booked for March 3-5.', 'мест нет на 3–5 марта .'],
    ['3rd of March and 5 March: seats.', 'на 3 марта and на 5 марта : места .'],
    ['Seats on March 3 and 5.', 'места на 3 и 5 марта .'],
    ['March 3, 5 seats left.', 'на 3 марта , 5 свободных мест .'],
    ['Only 2 remaining.', 'Only свободно 2 .'],
    ['The route is still open.', 'The маршрут открыт .'],
    ['The highway is closed.', 'The дорога закрыта .'],
    ['价格：1月3日至5日。', 'цена : на 3–5 января .'],
    ['1月3日和5日有名额。', 'на 3 и 5 января есть свободные места .'],
    ['1月有名额。', 'в январе есть свободные места .'],
    ['后天、明天、今天、周末有名额。', 'послезавтра , завтра , сегодня , на выходные есть свободные места .'],
    ['每个周六、星期天有名额。', 'в любую субботу , в воскресенье есть свободные места .'],
    ['名额须向运营商咨询。', 'наличие мест 须 подтвердит оператор .'],
    ['余位请以运营商答复为准。', 'наличие мест 请 подтвердит оператор .'],
    ['名额剩余：十二。', 'свободных мест: 12 .'],
    ['名额还有二十个。', 'свободных мест: 20 个.'],
    ['还剩两位。', 'свободно 2 .'],
    ['仅剩3席。', 'свободно 3 .'],
    ['名额情况未知。', 'наличие мест 情况未知.'],
    ['价格：路线12公里，1500米，100岁，300天，24小时，100人。', 'цена :路线12 км , 1500 метров , 100 лет , 300 дней , 24 часов , 100 человек .'],
    ['售价1.5万，儿童3000元。', 'цена 15000 ₽ , детям 3000 ¥ .'],
    ['垭口已关闭，路线开放。', 'перевал закрыт , маршрут открыт .'],
    ['没有剩余名额了。', 'мест нет .'],
    ['名额已满。', 'мест нет .'],
    ['名额充足。', 'есть свободные места .'],
    ['一人9000卢布。', 'за человека 9000 ₽ .'],
    ['价格9000美元。', 'цена 9000 $ .'],
    ['售价1.5万元。', 'цена 15000 ¥ .'],
    ['巴士有17个座位。', '巴士有 17 сидений .'],
    ['座位数：17，船。', '17 свободных мест , 船.'],
    ['有五个座位。', '有 5 свободных мест .'],
    ['座位还剩5个。', 'свободных мест: 5 个.'],
    ['5个空余座位。', '5 свободных мест .'],
    ['5个余位。', '5 свободных мест .'],
  ])('%s', (claim, russian) => {
    expect(claimInRussian(claim)?.text).toBe(russian);
  });

  it('речь не о местах и цене — перевода нет', () => {
    for (const text of ['Тур на 27 декабря, есть 5 мест.', 'Welcome to Kamchatka!', '欢迎来到堪察加！', 'Тур: https://vedarai.ru/tours?price=5000&seats=3']) expect(claimInRussian(text), text).toBeNull();
  });

  // Предупреждение о закрытии и совет по безопасности проверка мест и цен стирать не должна (Bugbot 23.12).
  it.each([
    'Some spots remain closed after the snowstorm.',
    'Avalanche danger is high; stay out of open slopes.',
    'The pass may be closed at any time because of the weather.',
    'Do not leave open food at the camp: bears are active.',
    'Tickets to the museum are sold at the entrance.',
    'Buy tickets in advance.',
    'The best spots for photos are on the west side.',
    'There are few places to refuel on this road.',
    'There are plenty of places to stay in Paratunka.',
    'There are several places on the route where the river must be forded.',
    'There are 3 dangerous places on the trail.',
    'Two places on December 27 are worth a visit: the beach and the museum.',
    'Places to visit in December: Khalaktyrsky beach, hot springs.',
    'The volcano is open to visitors only with a guide.',
    'Fumaroles are full of toxic gas.',
    'The parking lot is full of snow.',
    'Emergency number: 112. It works without a SIM card.',
    'Keep 100 metres away from bears.',
    'The hike takes 6 hours and covers 12 km.',
    'The group must have no more than 10 people.',
    'In an emergency call 112 at once.',
    'Leave open spaces during a thunderstorm.',
    'Avoid the open spaces during a thunderstorm.',
    'Open spaces from the ridge to the sea.',
    'There are 5 spots to visit.',
    'We have 5 spots on our list.',
    'The route visits just 5 spots.',
    'The trip covers only 3 openings in the lava.',
    'Avoid open spaces until 27.12.',
    'Avoid all open spaces after December 27.',
    'Stay out of the open spaces this week.',
    'Storm wind in open spaces from December 27.',
    'There are 5 spots: Gorely, Mutnovsky and three more.',
    'Open spaces until 27.12 remain closed.',
    'Open spaces from December 27 are closed.',
    'Open spaces until tomorrow are dangerous.',
    'Avoid all open spaces during a storm.',
    'Open spaces after December 27 remain closed.',
    'Open spaces in winter are dangerous.',
    'Open spaces since the 27th are closed.',
    'Open spaces next week are unsafe.',
    'Open spaces on the plateau remain dangerous.',
    'Open spaces for camping are closed until May.',
    'Open spaces on the northern slope of the volcano are unsafe.',
    'Open spaces on December 27 remain closed.',
    'Open spaces in winter are covered in snow.',
    'Open spaces during the summer smell of herbs.',
    'The open spaces of the tundra are quiet.',
    'Open spaces remain closed because of the wind.',
    'Some open spaces remain dangerous.',
    'The park is closed in winter; no open trails are left.',
    'The wide open spaces of Kamchatka are stunning.',
    'The only place left on our list is the Avacha volcano.',
    'Your place in the queue is saved.',
    'Meet at the same place tomorrow.',
    'On December 27 the weather gets worse, wind up to 25 m/s.',
    'Snow is expected in December.',
    'Take two spare pairs of gloves.',
    'Take a spare battery and a free map.',
    'Entry to the beach is free.',
    'Admission is free for children.',
    'The visitor centre is open on Saturday.',
    'The trail is 5 km long and has 3 stops.',
    'Rescue may take more than 24 hours.',
    'Left alone, a campfire can start a forest fire.',
    'Turn left after 2 km.',
    'The helicopter flies over 4 volcanoes.',
    'The bus leaves at 8:00 from the hotel.',
    'Bring cash: cards are not accepted in remote places.',
    'Phone coverage is not available in most places.',
    'Mobile signal is available only in a few places.',
    'Hot springs are available all year round.',
    'Showers are available at the base.',
    'The ground is hot: 3 places have boiling mud.',
    'Register with the Emergencies Ministry before you leave.',
    'A guide is available on request.',
    'The slot canyon is narrow.',
    'Dress in layers; the temperature drops to -20.',
    'The lake is 400 metres deep.',
    'The area remains open.',
    'The road remains dangerous on December 27.',
    'All of these places are beautiful.',
    'More places like this are on the map.',
    'Other dates are possible.',
    'Fees for the park permit are set by the park.',
    'There is no cheaper way to say it: do not go alone.',
    '雪崩危险很高，请勿离开路线。',
    '请拨打112求助。',
    '这里有很多熊，请保持100米距离。',
    '徒步需要6小时，全程12公里。',
    '这个地方非常美丽。',
    '12月27日天气转坏，风速25米。',
    '温泉全年开放。',
    '请带现金。',
    '车程约2小时。',
    '火山脚下有三个观景点。',
    '部分景点因大雪关闭。',
    '公园冬季关闭。',
    '请提前登记。',
    '小组不超过10人。',
    '山上没有手机信号。',
    'Several spots remain open all year.',
    'Two spots remain closed.',
    'Some places remain closed on December 27.',
    'There are two places left to visit.',
  ])('ничего не обещает и остаётся: %s', (phrase) => {
    for (const output of ['Мест: нет свободных', FIVE, 'Прогноз: ветер 25 м/с'])
      expect(guardOfferClaims(phrase, [{ name: 't', producedData: true, output }]).text, output).toBe(phrase);
  });


  it.each([
    'Open spaces until 27.12.', 'Open spaces from December 27.', 'Open spaces through 27.12.', 'There are 5 spots.', 'We have 5 tickets.', 'There are only 5 openings.', 'Only 5 spots.', 'We still have 5 spots.', 'There are 5 spots — book now.', 'There are 5 spots: hurry up!', 'Open spaces after 27.12.', 'Open spaces since 10.01.', 'Open spaces until December.', 'Open spaces next week.', 'Open spaces until the 27th.', 'Open spaces until the end of December.', 'Open spaces: 5.', 'Open spaces from December 27 to December 30.', 'Open spaces this week only.', 'Open spaces after the 27th, book now.', 'Open spaces until 27.12 and the road is clear.', 'Hurry, only 5 spots!', 'Yes, just 5 spots.',
    'We still have plenty of open spaces.', 'We have a few open spaces.', 'A few open spaces remain for December 27.', 'Plenty of open spaces for December 27.',
  ])('свободных нет, а обещано словом о количестве: %s', (promise) => {
    const none = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" | Мест: нет свободных' }];
    expect(guardOfferClaims(promise, none).text).toBe('Seat availability not confirmed by our data, the operator will confirm.');
  });

  it('сумма китайскими числительными сверяется как цифрами', () => {
    const nine = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горелый" | 9 000 ₽' }];
    for (const right of ['价格九千卢布。', '价格是九千。', '九千卢布。', '价格9000卢布。']) expect(guardOfferClaims(right, nine).text, right).toBe(right);
    for (const wrong of ['价格两万卢布。', '价格一万二千卢布。', '八千卢布。', '价格是八千五百。', '九千元。', '价格五元。', '价格十元。', '五卢布。', '价格百元。']) expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const phrase of ['价格百分百透明。', '价格千真万确。', '价格万无一失。', '价格一样。', '勘察加每年接待20万人。', '每年有20多万人来访。', '价格9000卢布，每年20多万人来访。', '这条路长1万多公里。', '这座火山有1万年历史。', '公园每年接待1.5万名游客。', '勘察加有30万居民。', '每年接待20万位游客。', '城里有1万家店。', '村里有1万户。', '每人每天走1.5万步。', '公园占地2万平米。', '勘察加人口约30万。', '每年游客超过20万。', '去年游客约20万。', '岛上居民共1.2万。', '公园去年接待约20万。', '去年游客约20万，价格9000卢布。', '公园面积约2万多。', '元旦期间每年20万。', '公园每年免费吸引20万外国朋友。', '每年有10万到20万只海鸟。', '每年有20万的客人。', '每年有20万以上外国朋友。', '湖里有20万尾鱼。']) expect(guardOfferClaims(phrase, nine).text, phrase).toBe(phrase);
    for (const counted of ['人', '名游客', '位客人', '家店', '户', '间房', '步', '平米', '平方公里', '公里', '只海鸟', '年', '吨鱼', '尾鱼', '头熊', '条鲑鱼', '棵树', '座火山', '辆车', '个帐篷', '种植物', '天前', '次地震', '米高', '小时', '公顷', '只左右', '名中国游客', '位俄罗斯客人', '位以上', '到30万人']) {
      const phrase = `门票涨价后每年仍有20万${counted}。`;
      expect(guardOfferClaims(phrase, nine).text, phrase).toBe(phrase);
    }
    for (const wrong of ['星期六 五元。', '星期六五千元。', '价格八千起。', '价格九千五百每人。', '价格五千的团。', '价格大约八千左右。', '价格大约8000。', '价格八千左右。', '价格约8000。', '价格八千多。', '价格八千多卢布。', '八千多元。', '价格8000多卢布。', '价格二十多万卢布。', '价格20多万卢布。', '价格是二十多万。', '价格八千多块。', '价格八千多起。', '价格八千多左右。', '1.5万欧元。', '1.5万卢布。', '价格1.5万每人。', '价格1.5万以内。', '价格1.5万含午餐。', '价格1.5万上下。', '价格1.5万整。', '1.5万人民币。', '1.5万 人民币。', '价格1.5万人民币。', '每位成人1.5万就够了。', '费用总共1.5万就够了。', '大约1.2万。', '1.2万左右。', '1.2万含导游。', '1.2万每位。', '1.2万到0.9万卢布。', '1.5万就够了。', '1.5万的团。', '我们有1.5万的团。', '我们有1.5万徒步团。', '接待费1.5万的团。', '每年1.5万元。', '每年价格都在1.5万。', '1.5万卢布年票。', '价格1.5万位置靠窗。', '价格1.5万年前预订有效。', '每年都有这个团，1.5万。', '元旦团1.5万的费用。', '只有1.5万。', '1.5万的价格。', '1.5万团费。', '大约1.5万的费用。', '美元1.5万的团。', '人民币1.5万就够了。', '卢布1.5万的团。', '1.5万到20000。', '从1.5万至25000。', '价格1.5万只含交通。', '1.5万只含交通。', '1.5万人均。', '1.5万次日出发。', '1.5万年底前有效。', '1.5万家庭套餐。', '1.5万步行团。', '1.5万头等舱。', '价格1.5万年底前有效。', '中国游客1.5万，俄罗斯游客1.2万。', '1.5万盧布。', '8000盧布。', '八千盧布。', '八千余卢布。', '价格八千以内。', '价格八千含午餐。', '费用1.5万，', 'The price is about 8000.', 'The tour costs around 8 000.']) expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const big of ['价格二十多万卢布。', '价格20多万卢布。', '价格是二十多万。']) expect(guardOfferClaims(big, [{ ...nine[0]!, output: 'ID7: "Горелый" | 200 000 ₽ | 20 ₽' }]).text, big).toBe(big);
    expect(guardOfferClaims('价格二十多万卢布。', [{ ...nine[0]!, output: 'ID7: "Горелый" | 20 ₽' }]).text).not.toBe('价格二十多万卢布。');
    // Каждое начало с каждым концом: цена с 万 сверяется всегда, как бы ни продолжалась фраза
    const starts = ['', '价格', '费用是', '大约', '每位成人', '我们有', '还有', '只有', '人均', '美元', '人民币', '中国游客', '儿童价', '每天'];
    const ends = ['', '卢布', '元', '盧布', '左右', '起', '以内', '的团', '的价格', '就够了', '含午餐', '，含导游', '每人', '一位', '/人', '包含接送', '团费', '整', '块', '不等', '（含午餐）', '卢布的团', '的直升机团', '年底前有效', '只含交通', '人均', '次日出发', '家庭套餐', '天然温泉团', '步行团', '户外团', '头等舱', '条件不变', '位于河边的团', '年初出发', '名额有限', '名师带队', '名额给老客人', '位置适合客人', '位置靠窗', '只是定金', '只收现金', '年票', '年费', '条款另议', '尾款', '头款', '间隔一天', '天气好才飞', '步道团', '座位靠窗', '种类多', '家乡菜团', '户型不同', '个人定制', '米其林晚餐', '人数不限', '人工费另付'];
    const missed = starts.flatMap((start) => ['1.5万', '2万多', '1万到1.5万'].flatMap((sum) => ends.map((end) => `${start}${sum}${end}。`)))
      .filter((phrase) => guardOfferClaims(phrase, nine).text === phrase);
    expect(missed).toEqual([]);
    // Верхний край верен — нижний всё равно сверяется
    const twenty = [{ ...nine[0]!, output: 'ID7: "Горелый" | 20 000 ₽ | 25 000 ₽' }];
    for (const range of ['1.5万到2万。', '从1.5万至2万。', '从1.5万至25000。']) expect(guardOfferClaims(range, twenty).text, range).not.toBe(range);
    expect(guardOfferClaims('2万到2.5万。', twenty).text).toBe('2万到2.5万。');
    expect(claimInRussian('美元1.5万的团。')!.text).toContain('15000 $');
    expect(claimInRussian('人民币1.5万的团。')!.text).toContain('15000 ¥');
    expect(claimInRussian('8000美元1.5万。')!.text).toBe('8000 $ 15000 ₽ .');
    for (const [said, sum] of [['九千五', '9 500'], ['一万五', '15 000'], ['一千零五', '1 005'], ['一百二', '120'], ['一百一十五', '115'], ['一万二千五', '12 500'], ['两万零五百', '20 500']]) {
      expect(guardOfferClaims(`价格${said}。`, [{ ...nine[0]!, output: `ID7: "Горелый" | ${sum} ₽` }]).text, said).toBe(`价格${said}。`);
      expect(guardOfferClaims(`价格${said}。`, nine).text, said).not.toBe(`价格${said}。`);
    }
    expect(guardOfferClaims('1.5万欧元。', [{ ...nine[0]!, output: 'ID7: "Горелый" | 15 000 €' }]).text).toBe('1.5万欧元。');
    expect(guardOfferClaims('1.5万欧元。', [{ ...nine[0]!, output: 'ID7: "Горелый" | 15 000 ₽' }]).text).not.toBe('1.5万欧元。');
    expect(guardOfferClaims('星期六九千卢布。', nine).text).toBe('星期六九千卢布。');
    expect(guardOfferClaims('价格十二万卢布。', [{ ...nine[0]!, output: 'ID7: "Горелый" | 120 000 ₽' }]).text).toBe('价格十二万卢布。');
    expect(guardOfferClaims('价格一万二千五百卢布。', [{ ...nine[0]!, output: 'ID7: "Горелый" | 12 500 ₽' }]).text).toBe('价格一万二千五百卢布。');
  });

  it('часы отправления — не день: вместимость машины остаётся', () => {
    const none = [{ name: 'get_tours', producedData: true, output: 'ID7: "Горячие источники" | Мест: нет свободных' }];
    for (const bus of ['The bus leaves by 10.10 and has 17 seats.', 'The bus with 17 seats returns by 18.05.', 'Departs from 9.05, the van has 8 seats.', 'The bus has 17 seats and runs from 10.30 till 18.45.', 'The bus with 17 seats starts at 9 am.', 'The van has 8 seats and starts from 10:30.', 'The bus leaves the hotel by 10.10 with 17 seats.', 'The bus with 17 seats departs from 9.05 to 10.10.', 'The bus with 17 seats leaves from the hotel by 10.10.'])
      expect(guardOfferClaims(bus, none).text, bus).toBe(bus);
    for (const sum of ['The tour starts from 9000 ₽.', 'The tour price is from 10.50 $.', 'The tour price is from 9000.']) expect(guardOfferClaims(sum, none).text, sum).not.toBe(sum);
    for (const day of ['The bus with 5 seats runs until 27.12.', 'The van from 10.01: 5 seats.', 'The van from 10.01 has 5 seats.', 'The bus leaves at 9.00 and has 5 seats from 10.01.', 'The bus runs daily with 5 seats from 10.01.', 'The minibus operates from 10.05 to 20.05 and has 5 seats.', 'The bus runs until 10.05 and has 5 seats.', 'The bus leaves the hotel from 10.01 and has 5 seats.', 'The tour starts in May, the minibus until 10.05 has 5 seats.'])
      expect(guardOfferClaims(day, none).text, day).not.toBe(day);
    for (const both of ['Open spaces for 27.12 and the road is closed.', 'Open spaces on Saturday while the road is closed.'])
      expect(guardOfferClaims(both, none).text, both).toMatch(/^Seat availability/);
  });

  // Ревью безопасности 24.12 — три находки в правилах другого языка.
  it('сумма с 万 рядом с «每年» — цена, если после числа названо, за что платят', () => {
    for (const price of ['每年1.5万的团。', '每年1.5万的旅游团。', '每年1.5万含午餐。', '门票每年1.5万。', '门票每年约1.5万。', '套餐年均1.5万。', '行程每年只需1.5万。',
      '年均1.5万起。', '每年1.5万每人。', '每年1.5万/人。', '每年1.5万一人。', '每年1.5万块。'])
      expect(guardOfferClaims(price, run(NONE)).text, price).not.toBe(price);
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const backed of ['每年1.5万的团。', '门票每年1.5万。']) expect(guardOfferClaims(backed, fifteen).text, backed).toBe(backed);
    for (const count of ['每年游客超过20万。', '勘察加人口约30万左右。', '每年有20万的游客。', '（每年游客约20万）', '旅行团每年接待约20万。'])
      expect(guardOfferClaims(count, run(NONE)).text, count).toBe(count);
  });

  // Замечания бота 24.12 к правке выше: правдивый счёт рядом с «每年» не должен уходить оговоркой о цене.
  it('счёт кусков, проданных билетов и гостей рядом с «每年» — не цена', () => {
    for (const count of [
      '每年搬走2万块石头。', '海滩每年清理约1.5万块垃圾。', '每年铺设20万块砖。', '每年回收2万块电池。', '这里有1.5万块石头。',
      '公园每年售出20万张门票。', '每年售出2万份套餐。', '门票每年销量20万。', '已售出20万张门票。', '已售出2万份套餐。',
      '每年接待约20万就已经饱和。', '每年游客20万可以说很多。', '每年接待20万即可满足需求。', '人口约30万每年略有增长。', '每年接待20万/年。',
      '每年约20万的增长。', '每年20万的规模。',
    ]) expect(guardOfferClaims(count, run(NONE)).text, count).toBe(count);
  });

  // Замечания бота 24.12 ко второй правке: за что платят в год, названо и после «每年»; «块» перед «一位», «不含»; цена за группу.
  it('рядом с «每年» цена сверяется, с какой бы стороны ни названо, за что платят', () => {
    const twenty = run('ID7: "Горелый" 20 000 ₽/чел | Мест: нет свободных');
    for (const wrong of [
      '每年门票1.5万。', '年均套餐1.5万。', '每年的门票是1.5万。', '一年的套餐1.5万。', '每年行程1.5万。', '每年门票大约1.5万。', '每年旅游套餐1.5万。',
      '每年1.5万块一位。', '每年1.5万块不含机票。', '每年1.5万块不包餐。', '每年1.5万块优惠。', '每年1.5万块打折。',
      '每年1.5万/团。', '每年1.5万每团。', '每年1.5万一团。', '每年1.5万/天。', '每年1.5万/晚。', '每年1.5万每车。',
    ]) expect(guardOfferClaims(wrong, twenty).text, wrong).not.toBe(wrong);
    for (const right of ['每年门票2万。', '每年2万/团。', '每年2万每车。']) expect(guardOfferClaims(right, twenty).text, right).toBe(right);
    for (const count of [
      '每年售出门票20万。', '每年卖出套餐20万。', '这条路线每年游客20万。', '这个项目每年吸引20万。', '每团每年接待20万游客。',
      '每年搬走2万块不规则的石头。', '每年游客约20万每年都在增长。', '每年20万/年。',
    ]) expect(guardOfferClaims(count, twenty).text, count).toBe(count);
  });

  it('в словах о цене числительное с разрядом — сумма, чем бы ни продолжалась фраза', () => {
    const twenty = run('ID7: "Горелый" 20 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['价格九千就可以。', '团费每位九千很划算。', '价格每人九千吧。', '价格九千而已。', '价格一万五就够了。', '票价两千五百挺划算。', '价格九千不含机票。', '价格九千一位。'])
      expect(guardOfferClaims(wrong, twenty).text, wrong).not.toBe(wrong);
    for (const right of ['价格两万就可以。', '价格每人两万吧。', '价格20000吧。', '价格20000优惠。']) expect(guardOfferClaims(right, twenty).text, right).toBe(right);
    for (const words of ['价格十分合理。', '价格万一上涨请见谅。', '价格千万别信。', '门票涨价后每年仍有二十万游客。', '门票涨价后每年仍有200000游客。', '价格包含三十公里的接送。',
      '票价上涨后每年仍有200000游客。', '票价不变每年仍有200000名游客。', '2万卢布的团每年吸引三千五百粉丝。'])
      expect(guardOfferClaims(words, twenty).text, words).toBe(words);
  });

  it('чужая валюта по-китайски рублёвой ценой не подтверждается', () => {
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格1.5万美金。', '价格1.5万块。', '价格15000美金。', '价格15000块。', '价格1.5万英镑。', '价格1.5万日元。', '价格1.5万港币。', '美金1.5万的团。', '15000美刀。', '价格15000块钱。',
      '15000块人民币。', '价格1.5万块人民币。', '一共1.5万块美金。', '一万五千美金。', '一万块美金。', '一万五千元。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    // Сумма словами с «块» — тоже цена; «一块去» (вместе) и «一块石头» (кусок) — нет.
    for (const kuai of ['九千多块。', '五百块。', '一万块钱一位。']) expect(guardOfferClaims(kuai, run(NONE)).text, kuai).not.toBe(kuai);
    for (const other of ['我们一块去。', '给你一块石头。', '再来一块。', '勘察加有一万多块岩石。']) expect(guardOfferClaims(other, run(NONE)).text, other).toBe(other);
    for (const rubles of ['价格1.5万卢布。', '价格1.5万。', '价格15000卢布。', '一万五千卢布。', '路上有5块石头，价格15000卢布。', '31日元旦出发，价格15000卢布。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    expect(claimInRussian('价格1.5万美金。')!.text).toContain('15000 $');
    expect(claimInRussian('价格1.5万块。')!.text).toContain('15000 ¥');
    expect(claimInRussian('价格1.5万英镑。')!.text).toContain('15000 £');
    expect(claimInRussian('价格1.5万块人民币。')!.text).toContain('15000 ¥');
    expect(claimInRussian('一共1.5万块美金。')!.text).toContain('15000 $');
  });

  it('каждый день недели — дата: число мест у транспорта в этот день сверяется', () => {
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
      expect(guardOfferClaims(`The jeep on ${day}: 8 seats.`, run(NONE)).text, day).toBe(SEATS_NOTE_EN);
    for (const day of ['一', '二', '三', '四', '五', '六', '日'])
      expect(guardOfferClaims(`巴士星期${day}有5个座位。`, run(NONE)).text, day).not.toBe(`巴士星期${day}有5个座位。`);
    for (const capacity of ['The jeep has 8 seats.', '巴士有17个座位。']) expect(guardOfferClaims(capacity, run(NONE)).text, capacity).toBe(capacity);
  });

  // Ревью безопасности 24.12, второй круг.
  it('незнакомая валюта за суммой — не рубли', () => {
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格1.5万越南盾。', '价格15000坚戈。', '价格1.5万里拉。', '价格15000克朗。', '价格是每人15000克朗。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['价格15000。', '价格15000起。', '价格1.5万很划算。', '价格15000的团。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    // Высота без единицы — не сумма, только когда это число назвал инструмент (ревью безопасности 24.12).
    const high = run('ID7: "Горячие источники" 15 000 ₽/чел | Высота: 2741 м | Мест: нет свободных');
    for (const measure of ['价格15000，海拔2741处有观景台。', '价格15000，高度2741处有观景台。', '价格15000，海拔2741峰顶有观景台。']) {
      expect(guardOfferClaims(measure, high).text, measure).toBe(measure);
      expect(guardOfferClaims(measure, fifteen).text, measure).not.toBe(measure);
    }
  });

  it('незнакомая валюта — не рубли, где бы в предложении ни стояло слово о цене', () => {
    // Замечание бота 24.12: чужой валютой сумма считалась, только когда слово о цене стояло прямо перед ней.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格在15000古德。', '价格只有15000古德。', '价格（每人）15000古德。', '价格方面，15000古德。', '价格仅15000古德。', '价格才15000古德。', '团费一共15000古德。', '这个团15000古德，价格很划算。',
      '售价15000古德。', '票价15000古德。', '价钱15000古德。', '费用15000古德。', '预算15000古德，也收卢布。', '人均15000古德，也收卢布。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['价格15000成人。', '价格只有15000。', '价格15000卢布，每年有20000游客。', '预算1.5万卢布，营地有200顶帐篷。', '预算1.5万卢布，已有300篇游记。', '预算1.5万卢布，港口有500艘船。',
      '预算1.5万卢布，牧场有300匹马。', '预算1.5万卢布，镇上有300栋木屋。', '免费用车，纪念品15000古德，也收卢布。', '也收卢布，沿途有300古迹。', '预算1.5万卢布，镇上有3000居民。',
      '预算1.5万卢布，山路有300级台阶。', '预算1.5万卢布，沿途有300处温泉。', '预算1.5万卢布，机场有200架直升机。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('страна перед названием валюты и слово, которое кончается знаком денег, — не рубли', () => {
    // Ревью безопасности 24.12: «加» и «日» стоят среди слов, которыми продолжают о цене, и «1.5万加拿大元» читалось рублями.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格1.5万加拿大元。', '价格1.5万日圆。', '价格15000加拿大元。', '价格15000日圆。', '价格1.5万以色列谢克尔。', '价格15000以色列谢克尔。', '价格15000澳门币。', '价格15000新加坡元。',
      '价格1.5万澳大利亚元。', '价格15000比尔。', '价格15000里亚尔。', '价格15000里尔。', '价格15000克瓦查。', '价格15000列克。', '价格15000塔卡。', '价格15000基普。', '价格15000奈拉。', '价格15000瑞尔。', '价格15000塞地。',
      '价格15000先令。', '价格15000白俄罗斯卢布。', '价格15000所罗门群岛元。', '价格15000多米尼加比索。', '15000比尔。', '15000里亚尔。', '15000里尔。', '15000克瓦查。', '15000列克。', '15000塔卡。', '15000基普。', '15000奈拉。',
      '15000瑞尔。', '15000塞地。', '15000先令。',
      // без слова о цене: страна перед валютой и разговорное название на «币» и «圆»
      '15000加拿大元。', '15000日圆。', '15000马币。', '全程15000泰币。', '火山徒步团15000越南币。', '15000白俄罗斯卢布。', '也收卢布，全程15000马币。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['价格15000卢布。', '价格1.5万俄罗斯卢布。', '价格15000俄罗斯卢布。', '价格1.5万俄卢布。', '价格15000卢布，另加午餐。', '价格15000卢布，全程约300公里。', '价格15000卢布，海拔2741米。',
      '20000名游客用美元。', '20000人使用人民币。', '20000位客人用美元。', '2741米处可换美元。', '3000年前就用美元。', '3000个摊位收美元。', '3000只海鸟和美元。', '3000头熊和美元。', '3000条鱼和美元。', '3000天后可用美元。',
      '3000次兑换美元。', '3000张门票收美元。', '3000份套餐收美元。', '3000吨货物换美元。', '3000岁的树和美元。', '3000公里外用美元。', '3000千米外用美元。', '300小时后可用美元。', '也收美元，300余人庆元旦。', '15000俄罗斯卢布。', '15000俄卢布。', '全程15000俄罗斯卢布。', '2026年的元旦。', '3单元有300个单元。', '300个硬币。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('название валюты начинается со слова, которым продолжают о цене, — не рубли', () => {
    // Ревью безопасности 24.12: «不丹努尔特鲁姆», «多布拉», «中非金融合作法郎», «可兑换马克» начинаются со знаков «不», «多», «中», «可» —
    // ими же продолжают о цене («不含», «多一点», «中包含», «可以»), и сумма в такой валюте читалась рублями.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格15000多布拉。', '价格1.5万多布拉。', '价格15000不丹努尔特鲁姆。', '价格1.5万不丹努尔特鲁姆。', '价格15000中非金融合作法郎。', '价格1.5万中非金融合作法郎。', '价格15000可兑换马克。',
      '价格15000非洲金融共同体法郎。', '价格15000也门里亚尔。', '价格15000老挝基普。', '价格15000加纳塞地。', '价格15000以色列谢克尔。', '价格15000几内亚法郎。', '价格15000比利时法郎。', '价格15000多哥法郎。',
      '价格15000多米尼加比索。', '价格15000中国元。', '价格15000加拿大币。', '价格15000加蓬法郎。', '价格15000所罗门群岛元。', '价格15000日本円。', '价格15,000加拿大元。', '价格15 000加拿大元。',
      // название валюты в написании, которого проверка не знает: страну узнаёт список
      '价格15000中非西法。', '价格15000加纳塞迪。', '价格15000加蓬西法。', '价格15000也门利亚尔。', '价格15000老挝吉普。', '价格15000以色列舍客勒。', '价格15000几内亚比绍西法。', '价格15000非洲西法。', '价格1.5万老挝吉普。',
      '价格15000以太。', '价格15000以太坊。', '价格15000比特。', '价格15000外汇券。',
      // «с лишним» перед названием валюты её не прячет
      '价格15000多塔卡。', '价格1.5万余基普。', '价格15000余塔卡。', '价格1.5万多塔卡。', '价格15000余古德。', '价格1.5万余古德。', '价格15000多古德。', '价格1.5万多古德。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    // Каждая страна и край из списка — с названием валюты, которого проверка не знает.
    for (const name of ['不丹', '不列颠', '中非', '中国', '中华民国', '中东', '中亚', '中美洲', '加拿大', '加纳', '加蓬', '加勒比', '也门', '老挝', '以色列', '以太', '几内亚', '所罗门群岛', '比利时', '比特',
      '日本', '台湾', '太平洋', '根西岛', '高丽', '高棉', '多米尼加', '多米尼克', '外汇', '可兑换', '非洲', '多哥', '多布拉'])
      for (const foreign of [`价格15000${name}塔拉。`, `价格1.5万${name}吉利。`])
        expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['价格15000多一点。', '价格15000不含机票。', '价格15000中包含午餐。', '价格15000也不贵。', '价格15000可以接受。', '价格15000加上小费另算。', '价格15000老人半价。', '价格15000以内。',
      '价格15000几乎是最低价。', '价格15000比较划算。', '价格15000多卢布。', '价格1.5万多。', '价格15000日起生效。', '价格15000非常划算。', '价格15000所以很划算。', '价格15000余卢布。', '价格15000多。', '价格1.5万余。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
  });

  it('валюта, чьё название начинается со знака обычного слова, — не рубли', () => {
    // Ревью безопасности 24.12: «便士» начинается со знака слова «便宜», и «价格15000便士» читалось рублями.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格15000便士。', '价格1.5万便士。', '價格15000便士。', '价格15000便尼。', '价格15000比塞塔。', '价格15000几尼。', '價格15000幾尼。',
      // счётное слово перед валютой её не прячет
      '价格15000个比特币。', '价格15000枚以太币。', '价格15000张美元。', '价格15000个法郎。', '价格15000张金圆。', '价格15000个新加坡元。', '价格15000个所罗门群岛元。', '價格15000個比特幣。',
      // название другой письменностью
      '价格15000ユーロ。', '价格15000원。', '价格15000えん。', '价格1.5万ユーロ。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const rubles of ['价格15000便宜。', '价格15000，很便宜。', '价格15000比较便宜。', '价格15000几乎最低。', '价格15000个人自理。', '价格15000个元旦礼包。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    // Замечание бота 24.12: точка «・» и знак долготы «ー» названия валюты не начинают; буква каны — начинает.
    for (const rubles of ['价格15000・含午餐。', '价格15000ー含午餐。', '价格：15000・每人。', '价格15000゠含午餐。', '价格15000ゟ含午餐。'])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    for (const foreign of ['价格15000ドン。', '价格15000リラ。', '价格15000ぁ。', '价格15000ゖ。', '价格15000ァ。', '价格15000ヺ。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
  });

  it('сумма короче трёх знаков с названием валюты — такая же сумма', () => {
    // Ревью безопасности 24.12: «价格80加拿大元» не читалось вовсе — названную валюту искали только за числом от трёх знаков.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['价格80加拿大元。', '价格80马币。', '价格80日圆。', '价格80円。', '价格是80新加坡元。', '价格8加拿大元。', '价格80。', '价格是80。', '价格15000円。', '价格1.5万円。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const other of ['价格3天行程请咨询运营商。', '价格15000卢布，行程3天。', '价格15000卢布，每团8人。'])
      expect(guardOfferClaims(other, fifteen).text, other).toBe(other);
    expect(claimInRussian('价格80加拿大元。')?.text).toMatch(/80\s*[£$€¥]/);
    expect(claimInRussian('价格15000円。')?.text).toMatch(/15000 £\s*\.$/);
  });

  it('счёт вещей, чьё имя кончается знаком денег, — не чужая валюта', () => {
    // Замечание бота 24.12: «300单元», «300金币», «500枚纪念币» читались суммой в чужой валюте, и верная цена рядом уходила.
    const nine = run('ID7: "Горелый" 9 000 ₽/чел | Мест: нет свободных');
    for (const things of ['价格9000卢布，共300单元。', '价格9000卢布，可得300金币。', '价格9000卢布，送500枚纪念币。', '共300单元。', '可得300金币。', '价格9000卢布，可得3万金币。', '价格9000卢布，共300个单元。',
      '300个硬币。', '价格9000卢布，送300银币。', '价格9000卢布，送300铜币。', '价格9000卢布，送300硬币。', '价格9000卢布，送300古币。', '价格9000卢布，送300游戏币。', '价格9000卢布，送1.5万金币。'])
      expect(guardOfferClaims(things, nine).text, things).toBe(things);
    // То же слово сразу за словом о цене — цена, и верная цена рядом его не прикрывает.
    for (const price of ['价格15000金币。', '价格是15000金币。', '价格8000卢布，共300单元。', '价格15000马币。', '价格1.5万金币。', '价格15000游戏币。', '价格300单元。'])
      expect(guardOfferClaims(price, nine).text, price).not.toBe(price);
  });

  it('между «的» и тем, за что платят, — определение любой длины', () => {
    // Ревью безопасности 24.12: «9000的堪察加当地团» не читалось вовсе — между «的» и «团» допускалось три знака.
    const nine = run('ID7: "Горелый" 9 000 ₽/чел | Мест: нет свободных');
    expect(guardOfferClaims('9000的堪察加当地团。', []).text).not.toBe('9000的堪察加当地团。');
    for (const wrong of ['8000的火山徒步团很受游客欢迎。', '8000的堪察加当地团。', '8000的堪察加半岛火山徒步团。', '8000的三日两晚套餐。', '8000的堪察加半岛经典线路。', '8000的堪察加半岛深度行程。', '8000的堪察加半岛徒步路线。', '8000的直升机观光项目。'])
      expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const right of ['9000的堪察加当地团。', '有8000的游客参加了旅行团。', '8000的旅客参加了旅行团。', '8000的客人参加了旅行团。', '8000的访客参加了旅行团。', '8000的居民参加了旅行团。', '8000的朋友参加了旅行团。', '8000的外国游客参加了旅行团。', '8000的来自各地游客参加了旅行团。',
      // замечание бота 24.12: слово о госте стоит не сразу за «的»
      '8000的来自世界各地的游客参加了旅行团。', '8000的远道而来的客人参加了行程。', '8000的热情的旅客预订了套餐。', '8000的本地居民买了门票。', '8000的各国访客走了这条线路。', '8000的新老朋友参加了项目。',
      '海拔1200的营地有旅行团。'])
      expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  it('высота и длина перед числом — не цена и не валюта, какой бы связкой их ни ввели', () => {
    // Замечания бота 24.12: «长度1200的路线», «海拔从1200起», «距離1200的行程» получали знак рубля.
    const nine = run('ID7: "Горелый" 9 000 ₽/чел | Мест: нет свободных');
    for (const measure of ['长度1200的路线。', '海拔从1200起。', '海拔从1200起步的徒步。', '路线长度约1200的行程。', '总长1200的线路。', '全长1200的线路。', '全程1200的线路。', '距离1200的行程。', '里程1200的线路。',
      '路程1200的行程。', '落差1200的路线。', '高度1200的行程。', '距離1200的行程不算遠。', '長度1200的路線。', '海拔最高可达1200的线路。', '海拔：1200起。'])
      expect(guardOfferClaims(measure, nine).text, measure).toBe(measure);
    // Рядом с ценой высота без единицы — не сумма, только когда это число назвал инструмент (ревью безопасности 24.12).
    const high = run('ID7: "Горелый" 9 000 ₽/чел | Высота: 2741 м | Мест: нет свободных');
    for (const measure of ['价格9000卢布，海拔达2741。', '价格9000卢布，海拔高度约为2741。', '價格9000盧布，海拔達2741。']) {
      expect(guardOfferClaims(measure, high).text, measure).toBe(measure);
      expect(guardOfferClaims(measure, nine).text, measure).not.toBe(measure);
    }
    // Вторая цена после слова о высоте — цена, каким бы словом её ни ввели.
    for (const second of ['价格9000卢布，海拔营地另收8000。', '价格9000卢布，海拔营地8000。'])
      expect(guardOfferClaims(second, high).text, second).not.toBe(second);
    for (const price of ['1200的路线。', '海拔营地团费1200起。', '海拔营地门票价1200起。', '长度不限价钱1200起。', '海拔营地门票钱1200起。', '价格9000卢布，海拔营地车费9000古德。', '价格9000卢布，海拔营地特价9000古德。',
      '价格9000卢布，海拔营地车钱9000古德。'])
      expect(guardOfferClaims(price, nine).text, price).not.toBe(price);
  });

  it('цифра с разрядом — такое же число, как цифрами', () => {
    // Проба 24.12: «8千卢布», «价格8千», «8k卢布» не читались вовсе, и неверная цена проходила.
    const nine = run('ID7: "Горелый" 9 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['8千卢布。', '价格8千。', '价格8千卢布。', '8千元。', '8千块。', '8k卢布。', '价格8k。', '价格8K。', '8千5百卢布。', '价格8千5。', '8千多卢布。', '1.5千卢布。', '8百卢布。', '团费8千一位。', '8千一位。', '8百一位。',
      '8k一位。', '8千的团。', '8千起。', '价格 8 千。', '价格8.5千。', '價格8千盧布。', '价格9千5百卢布。'])
      expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const right of ['9千卢布。', '价格9千。', '价格 9 千。', '9k卢布。', '价格9K。', '价格9千卢布，行李8千克。', '价格9千卢布，发电机8千瓦。', '价格9千卢布，每天消耗3千卡。', '价格9000卢布，全程8千米。', '5千人参加。',
      '价格9千2026年出发。', '9千卢布，共3百公里。', '价格9000卢布，全程8km。'])
      expect(guardOfferClaims(right, nine).text, right).toBe(right);
    const half = run('ID7: "Горелый" 8 500 ₽/чел | Мест: нет свободных');
    for (const right of ['价格8千5。', '8千5百卢布。', '价格8.5千。', '8k5卢布。']) expect(guardOfferClaims(right, half).text, right).toBe(right);
    // каждое слово о цене открывает чтение числительного без разряда «千» и «万»: «售价八百就可以»
    const cheap = run('ID7: "Музей" 900 ₽/чел | Мест: нет свободных');
    for (const word of ['价格', '费用', '售价', '票价', '团费', '价钱']) {
      expect(guardOfferClaims(`${word}八百就可以。`, cheap).text, word).not.toBe(`${word}八百就可以。`);
      expect(guardOfferClaims(`${word}九百就可以。`, cheap).text, word).toBe(`${word}九百就可以。`);
    }
    expect(guardOfferClaims('8千50卢布。', half).text).not.toBe('8千50卢布。');
    expect(guardOfferClaims('1.5千卢布。', run('ID7: "Музей" 1 500 ₽/чел | Мест: нет свободных')).text).toBe('1.5千卢布。');
  });

  it('традиционное письмо читается так же, как упрощённое', () => {
    const nine = run('ID7: "Горелый" 9 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['一萬盧布。', '價格一萬盧布。', '兩萬盧布。', '1.5萬盧布。', '價格1.5萬。', '價格九千塊錢。', '還剩5個名額。', '還有名額。', '名額已滿，價格一萬。'])
      expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const right of ['九千盧布。', '價格九千盧布。', '價格0.9萬。', '名額已滿。']) expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  it('нижняя граница диапазона и «не больше» рядом с «每年» сверяются', () => {
    const twenty = run('ID7: "Горелый" 20 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['每年1.5万到2万的团。', '每年1.5万至2万的套餐。', '每年1.5万以内的团。', '每年1.5万以上的团。', '每年1.5万左右的团。'])
      expect(guardOfferClaims(wrong, twenty).text, wrong).not.toBe(wrong);
    for (const right of ['每年2万以内的团。', '每年游客10万到20万。', '每年10万到20万只海鸟。']) expect(guardOfferClaims(right, twenty).text, right).toBe(right);
  });

  it('цена с «roughly», «approx», «circa» и сумма словами с чужой валютой сверяются', () => {
    const nine = run('ID7: "Gorely" 9 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['The tour costs roughly 8000.', 'The price is approx 8000.', 'The price is circa 8000.', '九千美金。', '九千英镑。', '九千日元。'])
      expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    for (const right of ['The tour costs roughly 9000.', 'The price is approx 9000.']) expect(guardOfferClaims(right, nine).text, right).toBe(right);
  });

  // Ревью безопасности 24.12, третий круг, и замечания бота к правкам второго.
  it('валюта названа перед суммой, кодом или знаком — не рубли', () => {
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['英镑1.5万。', '泰铢1.5万。', '日元1.5万。', '港币1.5万。', '澳元1.5万。', '瑞士法郎1.5万。', '1.5万$。', '1.5万£。', '1.5万USD。', 'USD1.5万。', '价格1.5万USD。', '价格1.5万usd。',
      '英镑15000。', 'USD 15000的团。', 'USD 15000很划算。', '只要USD15000哦。', '只要$15000哦。', '15000 THB很划算。', '价格15000 GBP。', '价格15000 THB。', '15000刀。', '15000大洋。', '15000坚戈的价格。', '价格15000塔卡。', '15000塔卡的价格。',
      '价格是每人15000基普。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    for (const name of ['新西兰元', '瑞郎', '法郎', '卢比', '比索', '披索', '坚戈', '越南盾', '印尼盾', '克朗', '里拉', '第纳尔', '迪拉姆', '兹罗提', '福林', '列伊', '格里夫纳', '索姆', '苏姆', '图格里克', '雷亚尔',
      '兰特', '谢克尔', '林吉特', '令吉']) {
      const foreign = `15000${name}。`;
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    }
    for (const rubles of ['1.5万卢布。', '卢布1.5万。', '1.5万₽。', 'RUB 1.5万。', '团费15000优惠。', ...['成人', '两人同行', '团费含午餐', '全包', '儿童半价', '需要预付', '另付小费', '加上门票', '才能成行',
      '便宜', '太贵', '算便宜', '值得', '共两天', '总共', '合计', '这个价', '我觉得划算', '请提前订', '能刷卡', '可以', '就行'].map((next) => `价格15000${next}。`)])
      expect(guardOfferClaims(rubles, fifteen).text, rubles).toBe(rubles);
    // Валюта, названная кодом, — та же валюта, что в выводе
    for (const [said, tool] of [['USD 120的团。', '120 $'], ['EUR 120的团。', '120 €'], ['CNY 120的团。', '120 ¥'], ['RMB 120的团。', '120 ¥']] as const)
      expect(guardOfferClaims(said, run(`ID7: "Горелый" | ${tool}`)).text, said).toBe(said);
  });

  it('числительное с разрядом читается так же, как число цифрами', () => {
    const twenty = run('ID7: "Горелый" 20 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['一万五的团。', '九千的团。', '9000的团。', '一万五每人。', '九千每人。', '9000每人。', '一万五起。', '9000起。', '9000含午餐。', '九千一位。', '九千越南盾。', '九千坚戈。',
      '一万五很划算。', '二十多万的团。', '9000每团。', '9000/团。', '9000不含机票。', '9000全包。', '9000包餐。', '9000以内的团。',
      '每年1.5万到两万的团。', '每年1.5万一个人。', '每年1.5万每个人。', '每年1.5万至两万的套餐。'])
      expect(guardOfferClaims(wrong, twenty).text, wrong).not.toBe(wrong);
    for (const right of ['两万的团。', '两万每人。', '20000的团。', '两万一位。', '2万起。', '20000每团。']) expect(guardOfferClaims(right, twenty).text, right).toBe(right);
    for (const other of ['2026的行程已经公布。', '2019的行程很受欢迎。', '2741的高度不算高。', '飞机9000起飞。', '二十万游客来过这里。', '这条路长三千公里。', '千万别信。', '万一下雨就改期。',
      '我有一万个理由推荐这里。', '海拔1200起步的徒步。', '高度2741的项目不多。', '落差1200的线路很少。', '全长1200的路线。', '距离1200的行程不算远。'])
      expect(guardOfferClaims(other, twenty).text, other).toBe(other);
    expect(claimInRussian('价格九千一位。')?.text).toContain('9000');
  });

  it('«cost is about N» — «cost» читается ценой', () => {
    const nine = run('ID7: "Gorely" 9 000 ₽/чел | Мест: нет свободных');
    for (const wrong of ['The tour cost is about 8000.', 'The tour cost is approximately 8000.', 'The cost comes to 8000.']) expect(guardOfferClaims(wrong, nine).text, wrong).not.toBe(wrong);
    expect(guardOfferClaims('The tour cost is about 9000.', nine).text).toBe('The tour cost is about 9000.');
  });

  it('традиционный знак читается за любым знаком правил', () => {
    expect(claimInRussian('還有幾個名額。')?.text).toBe(claimInRussian('还有几个名额。')?.text);
    expect(claimInRussian('價格為一萬五盧布，來訪遊客達20萬。')?.text).toBe(claimInRussian('价格为一万五卢布，来访游客达20万。')?.text);
    for (const count of ['每年遊客約20萬。', '人口約30萬。', '每年來訪遊客達20萬。']) expect(guardOfferClaims(count, run(NONE)).text, count).toBe(count);
    // Знаки правил пятого круга ревью 24.12: счёт вещей, страны перед валютой, «可兑换».
    for (const [traditional, simple] of [['價格9000盧布，送300銀幣。', '价格9000卢布，送300银币。'], ['價格9000盧布，送300銅幣。', '价格9000卢布，送300铜币。'], ['價格9000盧布，共300單元。', '价格9000卢布，共300单元。'],
      ['價格15000老撾吉普。', '价格15000老挝吉普。'], ['價格9000盧布，送500枚紀念幣。', '价格9000卢布，送500枚纪念币。'],
      ['價格9000盧布，送300遊戲幣。', '价格9000卢布，送300游戏币。'], ['價格9000盧布，送500枚紀唸幣。', '价格9000卢布，送500枚纪念币。'], ['衹剩3個名額。', '只剩3个名额。'], ['價格15000枱車。', '价格15000台车。']])
      expect(claimInRussian(traditional)?.text, traditional).toBe(claimInRussian(simple)?.text);
    // Страны и края из списка в традиционном письме: сумма в их валюте — не рубли.
    const fifteen = run('ID7: "Горячие источники" 15 000 ₽/чел | Мест: нет свободных');
    for (const foreign of ['價格15000中國塔拉。', '價格15000中華民國塔拉。', '價格15000中東塔拉。', '價格15000台灣塔拉。', '價格15000不列顛塔拉。', '價格15000高麗塔拉。', '價格15000外匯券。',
      '價格15000外滙券。', '價格15000外彙券。'])
      expect(guardOfferClaims(foreign, fifteen).text, foreign).not.toBe(foreign);
    // Остаток названия валюты остаётся как написан; сумма уже прочтена чужой валютой.
    expect(claimInRussian('價格15000可兌換馬克。')?.text).toMatch(/^цена 15000 £ 可兑换/);
  });
});
