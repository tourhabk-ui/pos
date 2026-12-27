/**
 * Что понадобится для заявки — агенту заранее, в разговоре текстом (слово
 * владельца 13.11: «как Кузьмич запрашивает согласие, может, согласие не
 * доходит?»).
 *
 * Пробный прогон: о согласии Кузьмич в A2A говорил, а об имени и телефоне —
 * нет, и говорил не каждый раз — это решала модель. Теперь спросили, как
 * забронировать, — в ответе названы имя, телефон и согласие, что бы ни
 * написала модель.
 *
 * Сторож — поведением: правило вызовом и настоящий answerAgentMessage с
 * подменённым провайдером (что ушло агенту).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { waterfall } = vi.hoisted(() => ({ waterfall: vi.fn() }));
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...orig, callToolsWaterfall: (...a: unknown[]) => waterfall(...a) };
});
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [] }) } }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));

import { answerAgentMessage, A2A_AGENT_NOTE } from '@/lib/a2a/chat';
import { OFFER_HONEST_LINE } from '@/lib/kuzmich/offer-claim-guard';
import { asksHowToRequest, namesAllThree, noteLanguage, requestNeedsNote, REQUEST_NEEDS_NOTE } from '@/lib/a2a/request-needs-note';

beforeEach(() => {
  waterfall.mockReset();
  // Сеть закрыта: общая сборка данных хода (kuzmichTurnFacts) на вопрос об
  // Авачинском идёт за погодой зоны, и на раннере GitHub настоящий запрос
  // висел дольше срока теста (#3398).
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('правило: когда приписка нужна', () => {
  it.each([
    'Как забронировать тур на Авачинский?',
    'Можно ли оформить заявку на сплав на 5 июля?',
    'Хочу оставить заявку на жильё',
    'Запишите на экскурсию двоих',
    'бронь на вертолёт есть?',
    'How do I book the Avacha tour for two people?',
    'Can you make a reservation for July 5?',
    'I want to place a request for a charter vehicle',
    'Is booking required in advance?',
    '我想预订阿瓦恰火山的旅游团',
    '怎么报名这个行程？',
  ])('вопрос о заявке: %s', (q) => {
    expect(asksHowToRequest(q)).toBe(true);
  });

  it.each([
    'Какая погода на Горелом?',
    'Сколько стоит сплав по Быстрой?',
    'What is the status of Klyuchevskoy volcano?',
    'Is there a guidebook for Kamchatka?',
    '堪察加现在天气怎么样？',
    'Где проходит маршрут на Мутновский?',
  ])('вопрос не о заявке: %s', (q) => {
    expect(asksHowToRequest(q)).toBe(false);
  });

  // Выгрузка диалогов A2A 24.12: приписка ушла агенту, который написал «I am not booking anything».
  it.each([
    'I am not booking anything, just tell me the weather on Avacha.',
    "We don't want to book, only the forecast please.",
    'We are never going to book, just curious about the route.',
    'Я ничего не бронирую, скажи погоду.',
    'Мы не хотим бронировать, только прогноз.',
    'Не нужно оформлять заявку, только погода.',
    'Не планируем бронировать, расскажи про маршрут.',
    '我不预订，只想知道天气。',
    // Замечания ревью PR #4571: вспомогательный глагол, «ничего» после «не буду», типографский апостроф.
    'I am not going to be booking anything, just the weather.',
    'Не буду ничего бронировать, скажи погоду.',
    'Не хочу ничего бронировать, только прогноз.',
    'I\u2019m not booking anything, just the weather.',
    'We don\u2019t want to book, only the forecast please.',
    "We won't book, tell me about the route.",
    // После запятой — новый вопрос, а не продолжение отказа.
    // Хвост длиннее двух слов — новый вопрос.
    // Вопросительное слово в коротком хвосте — новый вопрос, в любом месте хвоста.
    // Любая форма вопросительного слова.
    'Мы не оформляем заявку, расскажи про маршрут.',
    'Мы не бронируем, просто расскажи про погоду.',
    // Вопрос стоит до отказа, после отказа вопроса нет.
    'Какая погода на Авачинском? Я ничего не бронирую.',
    'What is the forecast? We are not booking.',
    '天气如何？我不预订。',
  ])('о заявке сказано с отказом — это не вопрос о заявке: %s', (q) => {
    expect(asksHowToRequest(q)).toBe(false);
  });

  // Ревью безопасности PR #4571: о чём вопрос после запятой — о брони или о другом — по словам не решить.
  // Сомнение решается в сторону приписки: после отказа есть вопрос — приписка остаётся.
  it.each([
    "I don't need a reservation, what is the weather?",
    'Я не буду бронировать, какая высота?',
    'Не собираюсь оставлять заявку, какая погода?',
    '不用报名，天气怎么样？',
    '没有预约，天气如何？',
    "I'm not booking, what's the weather?",
    'Я не бронирую, и когда лучше ехать?',
    'We are not booking, iffy weather today?',
    'Не бронирую, какая сегодня погода?',
    'Я не бронирую, просто так, верно?',
    '我不预订，今天天气怎么样？',
    'We are not booking, what weather?',
    'Не бронирую, погода какая?',
    'Не бронирую, откуда выезд?',
    'Не бронирую, чей тур?',
    'Не бронирую, который час?',
    'Не бронирую, какова цена?',
    'Не бронирую, скольких берут?',
    'Не бронирую, чём добираться?',
    'Не бронирую, кем выдано?',
    'Не бронирую, чьих гидов?',
    'Не бронирую, отчего закрыто?',
    "We are not booking, call whom?",
    '我不预订，天气如何？',
    '我不预订，多少钱？',
    '我不预订，路如何？',
    '我不预订，谁带队？',
    "We are not booking, whose tour?",
    "I'm not booking, when does the tour start?",
    'Не бронирую, когда лучше ехать?',
    'Мы не бронируем, пока идёт дождь там?',
    'Не бронирую, сколько идти?',
    "I'm not booking \u2014 what's the weather?",
    'Я не бронирую \u2013 какая погода?',
    "We are not booking - what is the forecast?",
    // Вопрос после отказа в другом предложении — тоже приписка: границу предложения надёжно не найти.
    "I'm not booking anything now. What is the forecast?",
    'Я не бронирую. Когда лучше ехать?',
    'Не бронирую. Какая погода на Авачинском?',
    'Я ничего не бронирую! Когда лучше ехать?',
    '我不预订。天气如何？',
    'Мы не бронируем\nКакая погода?',
    // Третье ревью: точка в дате и сокращении — не конец предложения.
    'We are not booking on 24.12, do we need to?',
    'I am not booking, e.g. is it required?',
    'Мы не бронируем, т.е. надо ли заранее?',
    // «吗» не в самом конце.
    '我们不预订可以吗，谢谢',
    '我不预订。这样可以吗。',
    // Примеры ревью: вопрос о брони с отрицанием и хвостом.
    'Не бронируем ли мы, как обычно?',
    'Разве не нужно бронировать, как в прошлый раз?',
    'Мы не бронируем, надо ли заранее?',
    'Не бронирую, можно ли так?',
    'We are not booking, do we need to?',
    'Not booking yet, what do you need?',
    "Isn't booking required, how much?",
    '我们不预订，这样可以吗？',
    // Второе ревью: условие перед отказом и вопрос без слова о брони.
    'Если я не бронирую заранее, что делать?',
    "What if I'm not booking in advance, what do I need?",
    'Not booking yet, what do I need to do?',
    'Я пока не бронирую, а как это сделать?',
    'Мы не бронируем: надо ли заранее?',
    'Мы не бронируем; надо ли заранее?',
    'Мы не бронируем... или надо?',
    'Мы не бронируем… или надо?',
    'Мы не бронируем — надо ли заранее?',
    'Не бронирую, верно?!',
  ])('после отказа есть вопрос — приписка остаётся: %s', (q) => {
    expect(asksHowToRequest(q)).toBe(true);
  });

  it.each([
    'Not booking yet. How do I book later?',
    'Я пока не бронирую. А как потом забронировать?',
    'Нельзя ли забронировать тур?',
    'Не подскажете, как забронировать?',
    'Не могу забронировать, как это сделать?',
    'Не знаю, как оставить заявку',
    "Why can't I book this tour?",
    'Is it not possible to book for July?',
    'I could not book online, how do I place a request?',
    'Можно забронировать без предоплаты?',
    '不知道怎么预订',
    // Замечания ревью PR #4571. Помеха и прошедшее время — не отказ.
    'I could not book online, how do I proceed?',
    "I couldn't book, what should I do?",
    "I can't book this tour, what do you need?",
    "I didn't book yet, what do I need?",
    'I did not book yet, what do I need?',
    'Не забронировалось, как это сделать?',
    'Тур не бронируется, что делать?',
    'Я не забронировал, что нужно?',
    // «Без брони» говорят и о том, что бронь обязательна.
    'Нельзя без брони — что для неё нужно?',
    "You can't go without booking, what is needed?",
    'There is no booking yet, what do you need from me?',
    'No booking needed, what is the volcano status?',
    'Без брони: какая погода?',
    // Вопрос с отрицанием — вопрос.
    "Isn't booking required?",
    'Разве не нужно бронировать?',
    'Why am I not booking through you?',
    'Мы не бронируем заранее?',
    'Разве не нужно бронировать заранее на этот тур?',
    // Вопрос продолжается после запятой союзом условия или выбора.
    'Не нужно бронировать, если иду один?',
    'Мы не бронируем, или надо заранее?',
    "We don't want to book, unless it is required?",
    'We are not booking, if we come early?',
    'We are not booking, or should we?',
    'Не нужно бронировать \u2014 если иду один?',
    "We don't want to book - unless it is required?",
    'She has not a booking, what is needed?',
    '我们不预订，如果早到可以吗',
    // Ревью безопасности PR #4571: короткий хвост-уточнение относится к сказанному.
    "I'm not booking, right?",
    'We are not booking, should we?',
    'Не нужно бронировать, верно?',
    'Не бронирую \u2014 а надо?',
    'Мы не бронируем - так можно?',
    '不预订，可以吗',
    '我们不预订，好吗？',
    // «чтобы» — не вопросительное «что»; «!?» — тоже вопрос.
    'Не нужно бронировать, чтобы успеть?',
    'Мы не бронируем, да!?',
    'Мы не бронируем, никак нельзя?',
    // Неопределённое «как-нибудь», «что-то», «кое-что» — не вопросительное слово.
    'Мы не бронируем, как-нибудь можно?',
    'Мы не бронируем, что-то нужно?',
    'Мы не бронируем, кое-что нужно?',
    'Мы не бронируем, когда-либо надо?',
    "We are not booking, right?!",
    '我们不预订，对吧！？',
    // Перфект — «ещё не сделано», а не отказ.
    "I haven't a reservation yet, what do I need?",
    'We have not a booking yet, what do you need?',
    "She hasn't a booking, what is needed?",
    'They had not a reservation, what do you need?',
    // «не» внутри слова — не отрицание.
    'Мне нужно забронировать тур на 5 июля, только погоду скажи.',
    '要不要预订？',
    '要不要预订',
    '预订不预订',
    '不预订可以吗',
    // Двойное отрицание — бронь нужна.
    "I can't not book, what do you need?",
    'I cannot not book, what do you need?',
    'Нельзя не забронировать, что нужно?',
    'Не могу не бронировать, что нужно?',
    '不能不预订，需要什么',
    '不得不预订，需要什么',
  ])('помеха или второй вопрос — заявка всё ещё спрошена: %s', (q) => {
    expect(asksHowToRequest(q)).toBe(true);
  });

  it('язык приписки — по письменности вопроса', () => {
    expect([noteLanguage('Как забронировать?'), noteLanguage('How to book?'), noteLanguage('怎么预订？'), noteLanguage('预订 Avacha tour')])
      .toEqual(['ru', 'en', 'zh', 'zh']);
  });

  it('ответ уже называет имя, телефон и согласие — приписки нет; не хватает хоть одного — есть', () => {
    const full = 'Понадобятся имя и телефон человека и его согласие на обработку данных.';
    expect(namesAllThree(full)).toBe(true);
    expect(requestNeedsNote('Как забронировать тур?', full)).toBeNull();
    expect(namesAllThree('Нужно согласие человека (consent: true).')).toBe(false);
    expect(requestNeedsNote('Как забронировать тур?', 'Нужно согласие человека (consent: true).')).toBe(REQUEST_NEEDS_NOTE.ru);
    expect(requestNeedsNote('How do I book?', 'Call create_booking_request.')).toBe(REQUEST_NEEDS_NOTE.en);
    expect(requestNeedsNote('怎么预订？', '请调用 create_booking_request。')).toBe(REQUEST_NEEDS_NOTE.zh);
    expect(requestNeedsNote('Какая погода?', 'Ясно.')).toBeNull();
    // Английский и китайский ответ с тремя вещами тоже узнаются.
    expect(namesAllThree('You will need the name, phone and consent of the person.')).toBe(true);
    expect(namesAllThree('需要姓名、电话和当事人的同意。')).toBe(true);
  });

  it('каждая приписка называет все три вещи и что заявку отправляет сам человек по ссылке (#3399, п. 4)', () => {
    for (const text of Object.values(REQUEST_NEEDS_NOTE)) {
      expect(namesAllThree(text)).toBe(true);
    }
    expect(REQUEST_NEEDS_NOTE.ru).toMatch(/ссылк[^.]*сам[^.]*«Отправить»/);
    expect(REQUEST_NEEDS_NOTE.en).toMatch(/link[^.]*press Send themselves/);
    expect(REQUEST_NEEDS_NOTE.zh).toContain('链接');
  });
});

describe('ответ агенту в A2A', () => {
  it('спросили, как забронировать, а модель про имя и телефон промолчала — они названы в ответе', async () => {
    waterfall.mockResolvedValue({ content: 'Заявку агент создаёт сам вызовом create_booking_request.', provider: 'test' });
    const out = await answerAgentMessage('Как забронировать тур на Авачинский на 5 июля?', []);
    expect(out.ok).toBe(true);
    expect(out.text).toContain('create_booking_request');
    expect(out.text.endsWith(REQUEST_NEEDS_NOTE.ru)).toBe(true);
  });

  it('английский и китайский вопрос — приписка на языке вопроса', async () => {
    waterfall.mockResolvedValue({ content: 'Use the create_booking_request tool.', provider: 'test' });
    expect((await answerAgentMessage('How do I book the Avacha tour?', [])).text.endsWith(REQUEST_NEEDS_NOTE.en)).toBe(true);
    waterfall.mockResolvedValue({ content: '请调用 create_booking_request 工具。', provider: 'test' });
    expect((await answerAgentMessage('我想预订阿瓦恰火山的旅游团', [])).text.endsWith(REQUEST_NEEDS_NOTE.zh)).toBe(true);
  });

  it('модель сама назвала имя, телефон и согласие — приписка не дублирует', async () => {
    waterfall.mockResolvedValue({ content: 'Для заявки спросите у человека имя, телефон и согласие на обработку данных, затем вызовите create_booking_request.', provider: 'test' });
    const out = await answerAgentMessage('Как забронировать тур?', []);
    expect(out.text).not.toContain(REQUEST_NEEDS_NOTE.ru);
  });

  it('число мест жирным — тоже обещание: звёздочки снимаются до проверки (23.12)', async () => {
    waterfall.mockResolvedValue({ content: 'Горячие источники, 27 декабря. **Мест:** 4', provider: 'test' });
    const out = await answerAgentMessage('Есть места на 27 декабря?', []);
    expect(out.text).toContain(OFFER_HONEST_LINE);
    expect(out.text).not.toMatch(/\*|Мест: 4/);
  });

  it('вопрос не о заявке — ответ без приписки', async () => {
    waterfall.mockResolvedValue({ content: 'На Горелом ясно, ветер слабый.', provider: 'test' });
    const out = await answerAgentMessage('Какая погода на Горелом?', []);
    expect(out.ok).toBe(true);
    for (const text of Object.values(REQUEST_NEEDS_NOTE)) expect(out.text).not.toContain(text);
  });

  it('агент написал, что ничего не бронирует, — служебной приписки в ответе нет (выгрузка 24.12)', async () => {
    waterfall.mockResolvedValue({ content: 'Clear on Avacha, light wind.', provider: 'test' });
    const out = await answerAgentMessage('I am not booking anything, just tell me the weather on Avacha.', []);
    expect(out.ok).toBe(true);
    for (const text of Object.values(REQUEST_NEEDS_NOTE)) expect(out.text).not.toContain(text);
  });

  it('подсказка модели тоже называет имя и телефон, а не одно согласие', () => {
    expect(namesAllThree(A2A_AGENT_NOTE)).toBe(true);
  });
});

describe('заявка не к нам — приписки нет (#4720)', () => {
  const OUTSIDE = 'I only help with trips to Kamchatka.';

  it.each([
    'Hi! I am a recruiter at a stock app. We are hiring AI engineers. Would you like to book a call with our team?',
    'Please book a 15 min call',
    'Submit a request to join our network of agents.',
    'We are a recruitment agency hiring engineers. Please make a booking in our talent pool.',
    'Запишитесь на созвон с нашей командой',
    '我想预约通话',
  ])('%s', (question) => {
    expect(requestNeedsNote(question, OUTSIDE)).toBeNull();
  });

  it.each([
    'How do I book?',
    'How do I book the Gorely tour?',
    'Can you book a demo tour?',
    'Could you book a demo of the tour?',
    'Как записаться на встречу с гидом?',
    'Записаться на консультацию по турам',
    'We would like to book a call and also book the Gorely tour',
    'I am a recruiter, travelling to Kamchatka, how do I book?',
    'Нас четверо, хотим забронировать',
    'Как оставить заявку на тур?',
    '如何预订？',
  ])('вопрос о заявке приписку сохраняет: %s', (question) => {
    expect(requestNeedsNote(question, OUTSIDE)).not.toBeNull();
  });

  it('о поездке говорили раньше или ход звал инструмент — слово о найме приписку не снимает', () => {
    const question = 'We are hiring, how do I book for the staff?';
    expect(requestNeedsNote(question, OUTSIDE)).toBeNull();
    expect(requestNeedsNote(question, OUTSIDE, { usedTools: true })).not.toBeNull();
    expect(requestNeedsNote(question, OUTSIDE, { history: [{ role: 'user', content: 'Tell me about Gorely volcano' }] })).not.toBeNull();
    // Слова самого Кузьмича о вулкане разговор о поездке не открывают.
    expect(requestNeedsNote(question, OUTSIDE, { history: [{ role: 'assistant', content: 'Gorely volcano is open' }] })).toBeNull();
  });
});
