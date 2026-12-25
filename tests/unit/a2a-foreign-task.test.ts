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
  agentForeignTask, offTopicReply, FOREIGN_TASK_MIN_WORDS, OFF_TOPIC_RU, OFF_TOPIC_EN, OFF_TOPIC_ZH,
} from '@/lib/kuzmich/agent-off-topic';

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
