/**
 * Ручной сигнал: промпт общий с монитором и на «ничего применимого» отвечает
 * словом «null». В память уходит тема человека, а не «null» (ревью #4707).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ ai: vi.fn(), remember: vi.fn(async (_row: { value: { summary: string } }) => undefined) }));
vi.mock('@/lib/ai/providers', async (orig) => ({ ...(await orig<object>()), callAIWithModelDirect: h.ai }));
vi.mock('@/lib/agents/memory/agent-memory', () => ({ agentMemory: { remember: h.remember } }));

import { injectManualIntel } from '@/lib/services/intelligence-monitor.service';

beforeEach(() => { h.ai.mockReset(); h.remember.mockClear(); });

describe('ручной сигнал разведки', () => {
  it('«null» модели не становится находкой', async () => {
    h.ai.mockResolvedValue('{"summary":"null","urgency":"informational","action_items":[]}');
    const r = await injectManualIntel('текст', 'Новый API карт');
    expect(r.summary).toBe('Ручной сигнал: Новый API карт');
    expect(h.remember.mock.calls[0]?.[0].value.summary).toBe('Ручной сигнал: Новый API карт');
  });

  it('настоящая сводка записывается, запрещённый пункт действий — нет', async () => {
    h.ai.mockResolvedValue('{"summary":"Вышла новая версия MCP","urgency":"notable","action_items":["[высокий] — Обновить MCP-сервер","[низкий] — Начислять баллы за отзыв"]}');
    const r = await injectManualIntel('текст', 'MCP');
    expect(r.summary).toBe('Вышла новая версия MCP');
    expect(r.action_items).toEqual(['[высокий] — Обновить MCP-сервер']);
  });
});
