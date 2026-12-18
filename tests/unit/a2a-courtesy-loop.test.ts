// @vitest-environment node
/**
 * Конец разговора без ответа в A2A (lib/a2a/courtesy-close): благодарность
 * или повтор подряд не зовут модель и не возвращают вежливость, на которую
 * чужой бот ответил бы снова (скриншот владельца 18.12). Вопрос о поездке и
 * сообщение о беде идут как раньше.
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
import { handleA2A, type A2AExecutors } from '@/lib/a2a/handle';
import { memoryTaskStore } from '@/lib/a2a/task-store';
import { conversationCloseReason, isCourtesyOnly } from '@/lib/a2a/courtesy-close';

beforeEach(() => {
  waterfall.mockReset();
  waterfall.mockResolvedValue({ content: 'На Авачинский есть туры, ближайший выезд уточните у оператора.', provider: 'test' });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('только вежливость', () => {
  const courtesy = [
    'Спасибо!', 'спасибо большое', 'Большое спасибо за помощь!', 'Благодарю вас.', 'Спасибо 🙏',
    'Thank you!', 'Thanks a lot', 'Thanks so much for your help.', 'Much appreciated', "You're welcome!",
    'Хорошо, спасибо', 'Ок', 'Понял, спасибо', 'До свидания!', 'Всего доброго', 'Bye, thanks!',
    'С уважением, спасибо',
    // замечания ревью PR #4386: остаток не из списка, русские притяжательные
    'Спасибо за подробный ответ!', 'Благодарю, коллега, всё получилось!', 'Спасибо за вашу помощь',
    'Спасибо за ваш ответ',
    'Спасибо за уточнение!', 'Thanks for the detailed response, have a great day',
  ];
  it.each(courtesy)('«%s» — конец разговора', (text) => {
    expect(isCourtesyOnly(text)).toBe(true);
  });

  const notCourtesy = [
    'Спасибо, а сколько стоит тур на Авачу?',
    'Спасибо! Какие туры есть на Мутновский',
    'Thanks, what tours go to Avachinsky?',
    'Спасибо, забронируйте на завтра',
    'Спасибо! А сколько стоит',
    'Благодарю, подскажите погоду',
    'Спасибо, а есть места на завтра',
    'Thanks, can you book it',
    'Спасибо, какая цена',
    'Спасибо, уточните цену',
    'Спасибо, уточни даты',
    'Спасибо, прошу уточнить',
    // замечание Bugbot: остаток не из описательных слов — ответ по делу
    'Спасибо, нас трое',
    'Спасибо, приедем в июле',
    'Спасибо, это не помогло',
    'Спасибо, мой телефон указан в заявке',
    'Спасибо за подробный ответ, нас будет пятеро',
    'Какая погода на Авачинском?',
    'Привет',
    'Здравствуйте, подскажите тур',
    'Мы заблудились, помогите',
    'SOS',
    '',
  ];
  it.each(notCourtesy)('«%s» — не вежливость', (text) => {
    expect(isCourtesyOnly(text)).toBe(false);
  });

  it('«да» после вопроса Кузьмича — ответ, а не конец', () => {
    const asked = [
      { role: 'user' as const, content: 'хочу на вулкан' },
      { role: 'assistant' as const, content: 'Вас интересует Авачинский?' },
    ];
    expect(isCourtesyOnly('да', asked)).toBe(false);
    expect(isCourtesyOnly('ок', asked)).toBe(false);
    expect(isCourtesyOnly('спасибо', asked)).toBe(true);
    expect(isCourtesyOnly('да', [])).toBe(true);
  });

  it('«?» в ссылке с меткой канала — не вопрос Кузьмича', () => {
    const linked = [
      { role: 'user' as const, content: 'где смотреть туры' },
      { role: 'assistant' as const, content: 'Туры здесь: https://vedarai.ru/tours?utm_source=ai&utm_medium=a2a' },
    ];
    expect(isCourtesyOnly('ок', linked)).toBe(true);
    expect(isCourtesyOnly('понял', linked)).toBe(true);
  });

  it('вопрос, законченный ссылкой с меткой, остаётся вопросом', () => {
    const asked = [
      { role: 'user' as const, content: 'где туры' },
      { role: 'assistant' as const, content: 'Вам подходит этот тур: https://vedarai.ru/tours/avacha?utm_source=ai?' },
    ];
    expect(isCourtesyOnly('да', asked)).toBe(false);
  });

  it('благодарность с названием сервиса и описательным словом закрывается', () => {
    expect(isCourtesyOnly('Спасибо, Ведар, за подробный ответ!')).toBe(true);
  });
});

describe('повтор подряд', () => {
  const h = [
    { role: 'user' as const, content: 'Какие туры на Авачу?' },
    { role: 'assistant' as const, content: 'Есть туры.' },
  ];
  it('то же сообщение — повтор', () => {
    expect(conversationCloseReason('какие туры на авачу', h)).toBe('repeat');
  });
  it('другое сообщение — не повтор', () => {
    expect(conversationCloseReason('А на Мутновский?', h)).toBeNull();
  });
  it('то же сообщение, но не подряд — не повтор', () => {
    expect(conversationCloseReason('Какие туры на Авачу?', [
      ...h,
      { role: 'user', content: 'А погода?' },
      { role: 'assistant', content: 'Ясно.' },
    ])).toBeNull();
  });
  it('повтор сообщения о беде не глушится', () => {
    const sos = [{ role: 'user' as const, content: 'SOS, мы заблудились' }, { role: 'assistant' as const, content: '112' }];
    expect(conversationCloseReason('SOS, мы заблудились', sos)).toBeNull();
  });
});

describe('answerAgentMessage', () => {
  it('благодарность не зовёт модель и не возвращает текст', async () => {
    const out = await answerAgentMessage('Спасибо большое!', []);
    expect(waterfall).not.toHaveBeenCalled();
    expect(out).toEqual({ ok: true, text: '', closed: 'courtesy' });
  });

  it('«Спасибо за уточнение» не зовёт модель и не возвращает текст', async () => {
    const out = await answerAgentMessage('Спасибо за уточнение', []);
    expect(waterfall).not.toHaveBeenCalled();
    expect(out).toEqual({ ok: true, text: '', closed: 'courtesy' });
  });

  it('просьба «уточните» с благодарностью получает ответ модели', async () => {
    const out = await answerAgentMessage('Спасибо, уточните цену', []);
    expect(waterfall).toHaveBeenCalled();
    expect(out.ok && out.closed).toBeFalsy();
  });

  it('повтор того же вопроса подряд не зовёт модель', async () => {
    const out = await answerAgentMessage('Какие туры на Авачу?', [
      { role: 'user', content: 'Какие туры на Авачу?' },
      { role: 'assistant', content: 'Есть туры.' },
    ]);
    expect(waterfall).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, closed: 'repeat' });
  });

  it('вопрос о поездке с благодарностью получает ответ модели', async () => {
    const out = await answerAgentMessage('Спасибо! А какие туры есть на Авачинский вулкан?', []);
    expect(waterfall).toHaveBeenCalled();
    expect(out.ok).toBe(true);
    expect(out.ok && out.closed).toBeFalsy();
    expect(out.text.length).toBeGreaterThan(0);
  });

  it('сообщение о беде обрабатывается, даже если повторяется', async () => {
    waterfall.mockResolvedValue({ content: 'Позвоните 112.', provider: 'test' });
    const out = await answerAgentMessage('Мы заблудились на вулкане, нужна помощь', [
      { role: 'user', content: 'Мы заблудились на вулкане, нужна помощь' },
      { role: 'assistant', content: 'Позвоните 112.' },
    ]);
    expect(waterfall).toHaveBeenCalled();
    expect(out.ok && out.closed).toBeFalsy();
    expect(out.text).toContain('112');
  });
});

describe('диспетчер A2A', () => {
  let n = 0;
  const ctx = () => ({ version: '1.0' as const, now: () => 1_760_000_000_000, newId: () => `id-${++n}` });
  function deps() {
    const executors: A2AExecutors = {
      runTool: vi.fn(async () => ({ kind: 'ok', text: 'x' }) as never),
      chat: vi.fn(async (text, history) => answerAgentMessage(text, history)),
    };
    return { executors, store: memoryTaskStore() };
  }
  const msg = (text: string, contextId: string) => ({ message: { messageId: 'm', contextId, parts: [{ text }] } });

  it('благодарность → завершённая задача без сообщения и без артефакта; повтор вопроса → то же', async () => {
    const d = deps();
    const q = await handleA2A('SendMessage', msg('Какие туры есть на Авачинский вулкан?', 'c1'), ctx(), d);
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    const qt = q.result.task as { artifacts: unknown[]; status: { message?: unknown } };
    expect(qt.artifacts).toHaveLength(1);

    const thanks = await handleA2A('SendMessage', msg('Спасибо!', 'c1'), ctx(), d);
    expect(thanks.ok).toBe(true);
    if (!thanks.ok) return;
    const tt = thanks.result.task as { status: { state: string; message?: unknown }; artifacts: unknown[]; history: unknown[]; metadata: Record<string, unknown> };
    expect(tt.status.state).toBe('TASK_STATE_COMPLETED');
    expect(tt.status.message).toBeUndefined();
    expect(tt.artifacts).toEqual([]);
    expect(tt.history).toEqual([]);
    expect(tt.metadata.closed).toBe('courtesy');

    const before = waterfall.mock.calls.length;
    const again = await handleA2A('SendMessage', msg('Спасибо!', 'c1'), ctx(), d);
    expect(again.ok && ((again.result.task as { metadata: Record<string, unknown> }).metadata.closed)).toBeTruthy();

    const repeat = await handleA2A('SendMessage', msg('Какие туры есть на Авачинский вулкан?', 'c1'), ctx(), d);
    // Между вопросом и этим повтором были «Спасибо!» — предыдущее сообщение агента другое, поэтому вопрос отвечается.
    expect(repeat.ok && (repeat.result.task as { artifacts: unknown[] }).artifacts.length).toBe(1);
    const repeat2 = await handleA2A('SendMessage', msg('Какие туры есть на Авачинский вулкан?', 'c1'), ctx(), d);
    expect(repeat2.ok && ((repeat2.result.task as { metadata: Record<string, unknown> }).metadata.closed)).toBe('repeat');
    expect(repeat2.ok && (repeat2.result.task as { artifacts: unknown[] }).artifacts).toEqual([]);
    expect(waterfall.mock.calls.length).toBe(before + 1);
  });
});
