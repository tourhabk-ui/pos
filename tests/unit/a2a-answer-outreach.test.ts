/**
 * Рекрутёр в двери A2A приписки о заявке не получает, а турист — получает (#4720).
 *
 * Сцены идут вызовом answerAgentMessage: модель и база подменены.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { waterfall } = vi.hoisted(() => ({ waterfall: vi.fn() }));
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...orig, callToolsWaterfall: (...a: unknown[]) => waterfall(...a) };
});
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/lib/ai/rag-context', () => ({ buildRAGContext: vi.fn().mockResolvedValue('') }));
vi.mock('@/lib/kuzmich/safety-review-log', () => ({ recordSafetyReview: vi.fn() }));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: vi.fn() }));

import { answerAgentMessage } from '@/lib/a2a/chat';
import { REQUEST_NEEDS_NOTE } from '@/lib/a2a/request-needs-note';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('сеть в тесте закрыта')));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  waterfall.mockResolvedValue({ content: 'I only help with trips to Kamchatka.', provider: 'test' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('приписка о заявке в ответе агенту', () => {
  it('предложение созвониться — без приписки', async () => {
    const out = await answerAgentMessage('I am a recruiter. Would you like to book a call with our team?', []);
    expect(out.ok).toBe(true);
    expect(out.text).not.toContain(REQUEST_NEEDS_NOTE.en);
  }, 20_000);

  it('«How do I book?» — с припиской', async () => {
    expect((await answerAgentMessage('How do I book?', [])).text).toContain(REQUEST_NEEDS_NOTE.en);
  }, 20_000);
});
