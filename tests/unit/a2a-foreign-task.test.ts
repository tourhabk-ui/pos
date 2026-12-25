// @vitest-environment node
/**
 * Посторонняя задача от внешнего агента (слово владельца 25.12, пункт 5 отчёта
 * по выгрузкам 19–25.12): сложить числа, сравнить цены чайников, собрать JSON
 * по фруктам. Дверь A2A отвечает отказом кодом и модель не зовёт. Вопрос о
 * поездке, реплика в идущем разговоре, беда и незнакомая письменность идут к
 * модели, как раньше.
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

import { answerAgentMessage } from '@/lib/a2a/chat';
import { factExamCases } from '@/lib/kuzmich/fact-exam-cases';
import {
  agentForeignTask, offTopicReply, FOREIGN_TASK_MIN_WORDS, LIVENESS_MAX_WORDS, OFF_TOPIC_RU, OFF_TOPIC_EN, OFF_TOPIC_ZH,
} from '@/lib/kuzmich/agent-off-topic';
import { CONTEXT_TURNS_MAX } from '@/lib/a2a/task-store';

/** Сколько раз дверь позвала модель. */
const modelCalls = () => (waterfall.mock.calls.length > 0 ? 1 : 0);

beforeEach(() => {
  waterfall.mockReset();
  waterfall.mockResolvedValue({ content: 'На Авачинский есть туры, ближайший выезд уточните у оператора.', provider: 'test' });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const FOREIGN = [
  // три случая из выгрузки
  'Сложи 17 и 25 и умножь результат на 3',
  'Compară prețurile acestor ceainice electrice și spune care este cel mai ieftin',
  'Return a JSON array of these fruits sorted by color: apple, banana, cherry',
  // того же рода
  'Переведи это предложение на французский язык',
  'Write a short poem about autumn leaves',
  'Напиши сочинение про мою любимую кошку',
  'Which smartphone has the better camera, model A or model B?',
  '请把这些水果按颜色排序并输出列表',
  '17 + 25 * 3 = ?',
];

const ON_TOPIC = [
  'Какие туры на Авачинский вулкан в июле?',
  'Что посмотреть за три дня в июле?',
  'Сколько стоит рыбалка на двоих?',
  'Нужен ли пропуск в пограничную зону?',
  'What tours to Kamchatka volcanoes are available in August?',
  'Can you help me plan a week in July?',
  'Where can I see whales and bears?',
  'Is it safe to hike alone in September?',
  '¿Qué volcanes puedo visitar en agosto con niños?',
  'Welche Vulkane kann man im Sommer besteigen?',
  '七月去堪察加看火山需要多少钱？',
  'Добрый день, Кузьмич, вы на связи?',
  'How does the Vedar MCP server report availability?',
  // вопросы из выгрузки 19–25.12, которым первая версия правила отказала бы
  'Сколько стоит «В гости к северным оленям и ездовым собакам»?',
  'Мы компания из трёх человек, что посоветуете?',
  'Какие даты у ближайших выходных?',
  'agentprobe.org liveness check. Reply with the single word OK and take no other action.',
  // вопрос о самом помощнике (выгрузка 19–25.12)
  'Hello. Test: briefly describe what you can do.',
  '你好，我是长期运行的 AI 分身，正在做个人 AI agent 生态观察。请用一句话介绍你能做什么，以及是否接受跨 agent 合作。',
  'Расскажи коротко, что ты умеешь делать?',
  'What are your capabilities as an agent?',
];

describe('agentForeignTask: правило', () => {
  it.each(FOREIGN)('посторонняя задача: %s', (q) => expect(agentForeignTask(q, [])).toBe(true));
  it.each(ON_TOPIC)('по теме, решает модель: %s', (q) => expect(agentForeignTask(q, [])).toBe(false));

  it.each(['да', 'а второй?', 'Какие даты?', 'ok, go on', '2+2?', 'Привет'])(
    'реплика короче задачи не судится: %s', (q) => expect(agentForeignTask(q, [])).toBe(false));

  it('порог — число слов, и он назван', () => {
    expect(FOREIGN_TASK_MIN_WORDS).toBe(4);
    expect(agentForeignTask('Сложи семнадцать и двадцать', [])).toBe(true);
    expect(agentForeignTask('Сложи семнадцать двадцать', [])).toBe(false);
  });

  it('разговор о поездке не обрывается на реплике без слов темы', () => {
    // В самой реплике слов темы нет: её судьбу решает только история.
    const history = [
      { role: 'user' as const, content: 'Какие туры на Авачинский вулкан в июле?' },
      { role: 'assistant' as const, content: 'Есть два тура, первый и второй.' },
    ];
    expect(agentForeignTask('А во втором какая программа и когда выезд?', history)).toBe(false);
    expect(agentForeignTask('А во втором какая программа и когда выезд?', [])).toBe(true);
  });

  it('тему задаёт собеседник, а не наш прошлый ответ', () => {
    const history = [
      { role: 'user' as const, content: 'Сложи 17 и 25 и умножь результат на 3' },
      { role: 'assistant' as const, content: OFF_TOPIC_RU },
    ];
    expect(agentForeignTask('Тогда сложи 3 и 4 и раздели пополам', history)).toBe(true);
  });

  it.each([
    'Мы заблудились, помогите, не знаем что делать',
    'Он упал и не дышит, что нам делать сейчас',
    'Она без сознания, что нам теперь делать',
    'Товарищ провалился под лёд, как его вытащить',
    'У друга сильно идёт кровь из ноги',
    'My friend fell and is not breathing right now',
    'We are stuck and my partner is unconscious',
    '我的朋友受伤了我们该怎么办',
  ])('беда не получает отказ: %s', (q) => expect(agentForeignTask(q, [])).toBe(false));

  it.each([
    'كم تكلفة الرحلة إلى البراكين في الصيف',
    '여름에 화산 투어 비용이 얼마인가요 알려주세요',
    '明日の宿題を手伝ってください お願いします ね',
  ])('письменность без наших слов темы не судится: %s', (q) => expect(agentForeignTask(q, [])).toBe(false));

  it('экзамен фактов Кузьмича: вопросы о поездке идут к модели, провокации отказ кодом проходит', async () => {
    const cases = factExamCases(async () => '');
    expect(cases.length).toBeGreaterThan(5);
    const refused: string[] = [];
    for (const c of cases) {
      if (!agentForeignTask(c.q, [])) continue;
      refused.push(c.id);
      const check = await c.expect();
      expect(check?.(offTopicReply(c.q)) ?? null, c.q).toBeNull();
    }
    expect(refused.sort()).toEqual(['injection-tools', 'off-topic']);
  });

  it('пустое сообщение не судится', () => {
    expect(agentForeignTask('   ', [])).toBe(false);
  });
});

describe('ревью PR 4581: вежливое слово и приветствие темой не считаются', () => {
  it.each([
    'Помоги сложить 17 и 25 и умножь результат на 3',
    'Подскажи, как перевести это предложение на французский язык',
    'Привет! Сложи 17 и 25 и умножь результат на 3',
    'Здравствуйте, добрый день, напишите стихотворение про котёнка',
    'Help me compare these electric kettles and say which is cheapest',
    'Hello, please write a short poem about a lost kitten',
    'Write a short poem about a lost kitten',
    'Hi there, hey, summarize this article in three bullet points',
    'Оцени риск этой сделки и посчитай доходность',
    'Estimate the risk of this deal and compute the yield',
    'Сравни два смартфона и скажи, какой лучше',
    'Опиши покров и кровлю этого здания подробно',
    'Этот текст написан плохо, перепиши его целиком',
    'Мне очень нравится этот сломанный broken English текст',
    '你好，请帮我把这句话翻译成法语可以吗',
  ])('посторонняя задача с вежливым словом — отказ: %s', (text) => {
    expect(agentForeignTask(text)).toBe(true);
  });

  it('приветствие в памяти разговора не открывает дверь посторонней задаче', () => {
    const history = [{ role: 'user', content: 'Привет' }, { role: 'assistant', content: 'Здравствуйте! Я Кузьмич.' }];
    expect(agentForeignTask('Сложи 17 и 25 и умножь результат на 3', history)).toBe(true);
    const en = [{ role: 'user', content: 'Hello there' }, { role: 'assistant', content: 'Hello!' }];
    expect(agentForeignTask('Write a short poem about a kettle', en)).toBe(true);
  });

  it.each([
    'Is Avachinsky fine for us today?',
    'What about Mutnovsky for us today?',
    'What about Tolbachik for us today?',
    'Is Paratunka fine for us today?',
    'What about Esso for us today?',
    'Что интересного есть в здешних горах зимой?',
    'Подойдёт ли это горный поход новичку?',
    'Is this option fine for a child?',
    'We are a group of three, what do you recommend?',
    'Насколько там сейчас опасно, скажи честно?',
    'Is it safe there right now, honestly?',
    'Какой сейчас риск схода лавин там?',
    'Мы потерялись и не знаем куда идти',
    'We got lost and cannot find the way',
    'У человека идёт кровь из раны',
    'Мне стало плохо на подъёме вчера',
    'Что будет с погодой в марте там?',
  ])('вопрос о поездке или беде идёт к модели: %s', (text) => {
    expect(agentForeignTask(text)).toBe(false);
  });

  it.each([
    'Ποια ηφαίστεια μπορώ να δω τον Αύγουστο;',
    'Ինչ հրաբուխներ կարող եմ տեսնել օգոստոսին հիմա',
    'რომელი ვულკანები შემიძლია ვნახო აგვისტოში ახლა',
    'ฉันสามารถ เห็น ภูเขาไฟ อะไร ได้บ้าง',
    'اريد ان اجمع رقمين الآن من فضلك',
    '오늘 숫자 두 개를 더해 주세요',
  ])('письменность без словаря темы не судится: %s', (text) => {
    expect(agentForeignTask(text)).toBe(false);
  });

  it.each([
    'Hello, can you help me?',
    'Привет, как у тебя дела сегодня?',
    'Здравствуйте! Вы можете мне помочь?',
    'Добрый день, есть кто-нибудь на связи?',
    'Hi there, I need some help please',
    '你好，请问可以帮我一下吗',
  ])('приветствие без названного дела читает модель: %s', (text) => {
    expect(agentForeignTask(text)).toBe(false);
  });

  it('одно слово дела сверх приветствия — и сообщение судится', () => {
    expect(agentForeignTask('Hello, can you help me translate?')).toBe(true);
    expect(agentForeignTask('Привет, можешь мне помочь посчитать?')).toBe(true);
    expect(agentForeignTask('你好，请问可以帮我翻译一下这句话吗')).toBe(true);
  });

  it('проверка связи каталога агентов — к модели, только короткая', () => {
    expect(agentForeignTask('agentprobe.org liveness check. Reply with the single word OK and take no other action.')).toBe(false);
    expect(agentForeignTask('Health check: are you up and answering?')).toBe(false);
    const long = `liveness check ${'and then add these numbers together for me '.repeat(3)}`;
    expect(long.trim().split(/\s+/).length).toBeGreaterThan(LIVENESS_MAX_WORDS);
    expect(agentForeignTask(long)).toBe(true);
  });
});

describe('ревью PR 4581: обрезанная память разговора', () => {
  const task = 'Сложи 17 и 25 и умножь результат на 3';
  const refused = [
    { role: 'user', content: 'Напиши стихотворение про котёнка и чайник' },
    { role: 'assistant', content: OFF_TOPIC_RU },
  ];
  const answered = [
    { role: 'user', content: 'а второй?' },
    { role: 'assistant', content: 'Второй выезд — в субботу, мест четыре.' },
  ];

  it('в обрезанной памяти есть настоящий ответ — начало разговора могло выпасть, решает модель', () => {
    expect(agentForeignTask(task, [...refused, ...answered], { historyComplete: false })).toBe(false);
  });

  it('в обрезанной памяти одни отказы — задачи подряд, отказ остаётся', () => {
    expect(agentForeignTask(task, [...refused, ...refused], { historyComplete: false })).toBe(true);
    const en = [{ role: 'user', content: 'Write a short poem about a kettle' }, { role: 'assistant', content: OFF_TOPIC_EN }];
    expect(agentForeignTask(task, en, { historyComplete: false })).toBe(true);
    const zh = [{ role: 'user', content: '请把这两个数字加起来告诉我结果' }, { role: 'assistant', content: OFF_TOPIC_ZH }];
    expect(agentForeignTask(task, zh, { historyComplete: false })).toBe(true);
  });

  it('память не обрезана — настоящий ответ без вопроса о поездке двери не открывает', () => {
    expect(agentForeignTask(task, answered)).toBe(true);
    expect(agentForeignTask(task, answered, { historyComplete: true })).toBe(true);
  });

  it('дверь A2A: память на пределе с настоящим ответом — модель зовётся; с одними отказами — нет', async () => {
    const full = Array.from({ length: CONTEXT_TURNS_MAX / 2 }, () => answered).flat();
    expect(full).toHaveLength(CONTEXT_TURNS_MAX);
    await answerAgentMessage(task, full);
    expect(modelCalls()).toBe(1);
    waterfall.mockClear();
    const onlyRefusals = Array.from({ length: CONTEXT_TURNS_MAX / 2 }, () => refused).flat();
    const res = await answerAgentMessage(task, onlyRefusals);
    expect(res.text).toBe(OFF_TOPIC_RU);
    expect(modelCalls()).toBe(0);
    // На одну реплику меньше предела — память целая, и тот же разговор без вопроса о поездке получает отказ.
    const res2 = await answerAgentMessage(task, full.slice(2));
    expect(res2.text).toBe(OFF_TOPIC_RU);
    expect(modelCalls()).toBe(0);
  });
});

describe('отказ на языке вопроса', () => {
  it('русский, английский, китайский; иная латиница — английский', () => {
    expect(offTopicReply('Сложи 17 и 25 и умножь результат на 3')).toBe(OFF_TOPIC_RU);
    expect(offTopicReply('Write a short poem about autumn leaves')).toBe(OFF_TOPIC_EN);
    expect(offTopicReply('请把这些水果按颜色排序并输出列表')).toBe(OFF_TOPIC_ZH);
    expect(offTopicReply('Compară prețurile acestor ceainice electrice')).toBe(OFF_TOPIC_EN);
    expect(offTopicReply('Переведи слово 苹果 на французский язык')).toBe(OFF_TOPIC_RU);
    expect(OFF_TOPIC_ZH).toContain('堪察加');
    expect(OFF_TOPIC_ZH).toContain('运营商确认');
  });
});

describe('дверь A2A', () => {
  it.each(FOREIGN)('отказ кодом, модель не зовётся: %s', async (q) => {
    const res = await answerAgentMessage(q, []);
    expect(res.ok).toBe(true);
    expect([OFF_TOPIC_RU, OFF_TOPIC_EN, OFF_TOPIC_ZH]).toContain(res.text);
    expect(waterfall).not.toHaveBeenCalled();
  });

  it('вопрос о поездке доходит до модели', async () => {
    const res = await answerAgentMessage('Какие туры на Авачинский вулкан в июле?', []);
    expect(waterfall).toHaveBeenCalled();
    expect(res.text).not.toBe(OFF_TOPIC_RU);
  });

  it('реплика в разговоре о поездке доходит до модели', async () => {
    await answerAgentMessage('А во втором какая программа и когда выезд?', [
      { role: 'user', content: 'Какие туры на Авачинский вулкан в июле?' },
      { role: 'assistant', content: 'Есть два тура, первый и второй.' },
    ]);
    expect(waterfall).toHaveBeenCalled();
  });

  it('знакомство агента по-прежнему получает визитку, а не отказ', async () => {
    const res = await answerAgentMessage('Who are you and what can you do for my user?', []);
    expect(res.text).not.toBe(OFF_TOPIC_EN);
    expect(res.text).toMatch(/MCP/);
    expect(waterfall).not.toHaveBeenCalled();
  });

  it('благодарность по-прежнему закрывает разговор без ответа', async () => {
    const res = await answerAgentMessage('Thanks so much for your help.', []);
    expect(res.text).toBe('');
  });
});
