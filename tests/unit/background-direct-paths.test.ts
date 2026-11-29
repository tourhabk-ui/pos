/**
 * Шаг 2 серии «ядро», PR 2c (29.11): два прямых пути в фоне проходят через те
 * же ворота суточного стопа LLM, что и входы providers.ts.
 *
 *   - картинки DashScope (generateQwenImageUrl): в фоне при закрытом стопе —
 *     null без сети, вызывающие уходят на бесплатный Pollinations;
 *   - первая ступень разведчика (generateStructuredProposals): лист callQwen
 *     и запасной путь не зовутся, в diag — честная причина.
 *
 * Вне фона, у освобождённых агентов и при LLM_BUDGET_KERNEL=off — как раньше.
 * Ни одного сетевого вызова: fetch подменён и падает при вызове (там, где к
 * провайдеру идти положено, — отвечает 500), ключи провайдеров сняты, сумма
 * подменена.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ai = vi.hoisted(() => ({
  callQwen: vi.fn(),
  callAIQualityOrNull: vi.fn(),
}));

// Запись стопа в ядро (PR 1a, 2b) — динамический импорт ядра → БД и Telegram.
vi.mock('@/lib/agents/kernel/llm-budget', () => ({
  recordBudgetStop: vi.fn(async () => ({ first: false, throttled: true, taskId: null, spentUsd: null, dayKey: null })),
  ensureBudgetAlert: vi.fn(async () => ({ status: 'skipped' })),
  recordAgentBudgetDenial: vi.fn(async () => 'written'),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));
// Лист и запасной путь разведчика — шпионы; остальное в providers настоящее:
// сочинитель промпта обложки (callAIFastOrNull) идёт своим путём под стопом 1c.
vi.mock('@/lib/ai/providers', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/providers')>()),
  callQwen: ai.callQwen,
  callAIQualityOrNull: ai.callAIQualityOrNull,
}));

import { configureDailySpendGateForTests } from '@/lib/ai/daily-spend-gate';
import { runWithUsageTracking } from '@/lib/ai/usage-context';
import { generateQwenImageUrl, resolveCoverImage } from '@/lib/notifications/cover-image';
import { generateStructuredProposals } from '@/lib/agents/scout-innovator';

const PROVIDER_KEYS = [
  'ANTHROPIC_API_KEY', 'CEREBRAS_API_KEY', 'DEEPSEEK_API_KEY', 'FUGU_API_KEY', 'GEMINI_API_KEY', 'GLM_API_KEY',
  'GROQ_API_KEY', 'MINIMAX_API_KEY', 'MISTRAL_API_KEY', 'MOONSHOT_API_KEY', 'MUSE_SPARK_API_KEY', 'NVIDIA_API_KEY',
  'OPENROUTER_API_KEY', 'OPENROUTER_MANAGEMENT_KEY', 'OR_API_KEY', 'TIMEWEB_AI_GATEWAY_KEY', 'XAI_API_KEY',
  'XIAOMI_API_KEY', 'YANDEX_AGENT_API_KEY', 'YANDEX_API_KEY',
];

let fetchMock: ReturnType<typeof vi.fn>;
let errSpy: ReturnType<typeof vi.spyOn>;

const inAgent = <T>(id: string, fn: () => Promise<T>) => runWithUsageTracking(id, fn).then((r) => r.result);
const stop = (spent: number) => configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
/** Там, где к провайдеру идти положено: подменённый ответ не-200, результат — null. */
const answer500 = () => fetchMock.mockImplementation(async () => new Response('нет сети в тесте', { status: 500 }));

beforeEach(() => {
  // На CI GITHUB_ACTIONS задана: без снятия ворота в фоне там открыты всегда.
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('LLM_BUDGET_KERNEL', '');
  for (const k of PROVIDER_KEYS) vi.stubEnv(k, '');
  // Картинки включены фиктивным ключом и моделью: до сети дело не дойдёт
  // либо дойдёт до подменённого fetch.
  vi.stubEnv('DASHSCOPE_API_KEY', 'test-key');
  vi.stubEnv('QWEN_IMAGE_MODEL', 'qwen-image-3.0');
  vi.stubEnv('QWEN_IMAGE_BASE', 'https://images.test');
  stop(5.4);
  // По умолчанию сеть закрыта: вызов fetch падает.
  fetchMock = vi.fn(async () => { throw new Error('сеть в тесте закрыта'); });
  vi.stubGlobal('fetch', fetchMock);
  ai.callQwen.mockReset().mockResolvedValue('[]');
  ai.callAIQualityOrNull.mockReset().mockResolvedValue('[]');
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  configureDailySpendGateForTests(null);
  errSpy.mockRestore();
});

describe('картинки DashScope: generateQwenImageUrl', () => {
  it.each(['qwen-image-3.0', 'wanx-test'])('в фоне при закрытом стопе — null, сеть не тронута (%s)', async (model) => {
    vi.stubEnv('QWEN_IMAGE_MODEL', model);
    expect(await inAgent('channel-post', () => generateQwenImageUrl('вулкан на рассвете'))).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['qwen-image-3.0', 'wanx-test'])('вне фона при закрытом стопе — к провайдеру идём, как раньше (%s)', async (model) => {
    vi.stubEnv('QWEN_IMAGE_MODEL', model);
    answer500();
    expect(await generateQwenImageUrl('вулкан на рассвете')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('https://images.test/');
  });

  it('LLM_BUDGET_KERNEL=off в фоне при закрытом стопе — к провайдеру идём', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
    answer500();
    await inAgent('channel-post', () => generateQwenImageUrl('вулкан на рассвете'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('стоп открыт в фоне — к провайдеру идём', async () => {
    stop(1);
    answer500();
    await inAgent('channel-post', () => generateQwenImageUrl('вулкан на рассвете'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('раннер GitHub в фоне при закрытом стопе — к провайдеру идём', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true');
    answer500();
    await inAgent('channel-post', () => generateQwenImageUrl('вулкан на рассвете'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('освобождённый агент при закрытом стопе — к провайдеру идём', async () => {
    answer500();
    await inAgent('tour-reminder', () => generateQwenImageUrl('вулкан на рассвете'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ключа нет — null раньше ворот и без сети, как было', async () => {
    vi.stubEnv('DASHSCOPE_API_KEY', '');
    expect(await generateQwenImageUrl('вулкан на рассвете')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('обложка поста: resolveCoverImage', () => {
  it('в фоне при закрытом стопе — бесплатный Pollinations, сеть не тронута', async () => {
    const cover = await inAgent('channel-post', () => resolveCoverImage('Камчатка: новый маршрут к вулкану', 'travel', 7));
    expect(cover.source).toBe('pollinations');
    expect(cover.url).toMatch(/^https:\/\//);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('с готовым промптом в фоне при закрытом стопе — тоже Pollinations', async () => {
    const cover = await inAgent('channel-post', () =>
      resolveCoverImage('текст', 'travel', 7, { explicitPrompt: 'volcano at dawn' }));
    expect(cover).toMatchObject({ source: 'pollinations', prompt: 'volcano at dawn' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('разведчик: generateStructuredProposals', () => {
  const run = () => generateStructuredProposals('контекст репозитория', 'контекст разведки', { kind: 'failed', reason: 'тест' }, '');

  it.each(['evo', 'scout'])('в фоне (%s) при закрытом стопе — модель не зовётся, причина названа', async (id) => {
    const r = await inAgent(id, run);
    expect(r).toEqual({ proposals: [], diag: 'суточный стоп LLM закрыт — предложения не генерировались', modelUsed: 'none' });
    expect(ai.callQwen).not.toHaveBeenCalled();
    expect(ai.callAIQualityOrNull).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('стоп открыт в фоне — первая ступень зовётся, как раньше', async () => {
    stop(1);
    const r = await inAgent('evo', run);
    expect(ai.callQwen).toHaveBeenCalledTimes(1);
    expect(r.modelUsed).toBe('qwen');
    expect(r.diag).not.toContain('суточный стоп');
  });

  it('вне фона при закрытом стопе — первая ступень зовётся, как раньше', async () => {
    await run();
    expect(ai.callQwen).toHaveBeenCalledTimes(1);
  });

  it('LLM_BUDGET_KERNEL=off в фоне при закрытом стопе — первая ступень зовётся', async () => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
    await inAgent('evo', run);
    expect(ai.callQwen).toHaveBeenCalledTimes(1);
  });
});
