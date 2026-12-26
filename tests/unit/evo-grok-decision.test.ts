// @vitest-environment node
/**
 * Grok (xAI) — второй флагман решателя эволюции (владелец 26.12: «почему нет
 * grok 4.7?» → «да»).
 *
 * Держит: карточка Grok на /api/admin/evo/models сразу после Claude, активна
 * x-ai/grok-4.7 на живом каталоге; цепочка callAIDecisionDetailed —
 * Claude → Grok через OpenRouter → прямой xAI → DeepSeek; отказ, пустой
 * каталог или отсутствие ключа у Grok чисто уводят на DeepSeek.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: vi.fn(async () => ({ userId: 'admin', role: 'admin' })) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/database', () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })) }));

const LIVE_OR = [
  'anthropic/claude-opus-5',
  'x-ai/grok-4.7', 'x-ai/grok-4.7:batch', 'x-ai/grok-4.6', 'x-ai/grok-4.6:batch', 'x-ai/grok-4.5',
  '~x-ai/grok-latest', 'x-ai/grok-4.3', 'x-ai/grok-4.3:batch', 'x-ai/grok-4.20-multi-agent', 'x-ai/grok-4.20',
  'deepseek/deepseek-v4',
];

type Call = { url: string; model?: string; body?: Record<string, unknown> };
let calls: Call[] = [];

interface Scenario {
  orCatalog?: string[] | 'fail';
  /** Ответ OpenRouter на модель: текст, HTTP-статус или 'timeout'. */
  orAnswer?: (model: string) => string | number | 'timeout';
  xaiCatalog?: string[];
  xaiAnswer?: string | number;
  deepseekAnswer?: string;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
const chat = (text: string) => json({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

function installFetch(s: Scenario) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    let body: Record<string, unknown> | undefined;
    try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { body = undefined; }
    const model = typeof body?.model === 'string' ? body.model : undefined;
    calls.push({ url, model, body });
    if (url.includes('openrouter.ai') && url.endsWith('/models')) {
      if (s.orCatalog === 'fail') return json({ error: 'down' }, 503);
      return json({ data: (s.orCatalog ?? LIVE_OR).map((id) => ({ id })) });
    }
    if (url.includes('openrouter.ai') && url.includes('/chat/completions')) {
      const a = s.orAnswer ? s.orAnswer(model ?? '') : 500;
      if (a === 'timeout') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      return typeof a === 'number' ? json({ error: 'refusal' }, a) : chat(a);
    }
    if (url.includes('api.anthropic.com') && url.includes('/models')) return json({ data: [{ id: 'claude-opus-5' }] });
    if (url.includes('api.anthropic.com')) return json({ error: 'no' }, 500);
    if (url.includes('api.x.ai') && url.endsWith('/models')) return json({ data: (s.xaiCatalog ?? ['grok-4.6', 'grok-4.7']).map((id) => ({ id })) });
    if (url.includes('api.x.ai')) return typeof s.xaiAnswer === 'number' || s.xaiAnswer === undefined ? json({ error: 'no' }, typeof s.xaiAnswer === 'number' ? s.xaiAnswer : 500) : chat(s.xaiAnswer);
    if (url.includes('api.deepseek.com') && url.endsWith('/models')) return json({ data: [{ id: 'deepseek-v4-pro' }] });
    if (url.includes('api.deepseek.com')) return s.deepseekAnswer ? chat(s.deepseekAnswer) : json({ error: 'no' }, 500);
    return json({ error: 'unexpected ' + url }, 500);
  }));
}

const KEYS = [
  'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY', 'XAI_API_KEY', 'DASHSCOPE_API_KEY',
  'TIMEWEB_AI_AGENTS', 'EVO_DECISION_GROK_MODEL', 'EVO_DECISION_FLAGSHIP_MODEL', 'EVO_DECISION_FLAGSHIP_VENDOR',
  'EVO_DECISION_ANTHROPIC_FIRST', 'XAI_MODEL', 'OPENROUTER_BASE_URL', 'ANTHROPIC_BASE_URL', 'QWEN_API_KEY',
];

beforeEach(() => {
  calls = [];
  for (const k of KEYS) vi.stubEnv(k, '');
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/admin/evo/models: карточка Grok', () => {
  it('Grok (xAI) идёт сразу после Claude, роль «второй флагман», активна x-ai/grok-4.7', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    installFetch({});
    const { GET } = await import('@/app/api/admin/evo/models/route');
    const res = await GET(new NextRequest('http://localhost/api/admin/evo/models'));
    const data = await res.json() as { success: boolean; providers: Array<{ key: string; label: string; role: string; override_env: string; active: string | null; models: Array<{ id: string; eligible: boolean; reason: string | null }> }> };
    expect(data.success).toBe(true);
    expect(data.providers.map((p) => p.key).slice(0, 3)).toEqual(['flagship', 'grok', 'deepseek']);
    const grok = data.providers[1];
    expect(grok.label).toBe('Grok (xAI)');
    expect(grok.role).toBe('второй флагман');
    expect(grok.override_env).toBe('EVO_DECISION_GROK_MODEL');
    expect(grok.active).toBe('x-ai/grok-4.7');
    expect(grok.models.map((m) => m.id)).not.toContain('anthropic/claude-opus-5');
    expect(grok.models.find((m) => m.id === 'x-ai/grok-4.20')?.eligible).toBe(true);
    expect(grok.models.find((m) => m.id === 'x-ai/grok-4.7:batch')?.eligible).toBe(false);
  });

  it('override EVO_DECISION_GROK_MODEL сильнее авто-выбора', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    vi.stubEnv('EVO_DECISION_GROK_MODEL', 'x-ai/grok-4.6');
    installFetch({});
    const { GET } = await import('@/app/api/admin/evo/models/route');
    const res = await GET(new NextRequest('http://localhost/api/admin/evo/models'));
    const data = await res.json() as { providers: Array<{ key: string; active: string | null; override: string | null }> };
    const grok = data.providers.find((p) => p.key === 'grok');
    expect(grok?.active).toBe('x-ai/grok-4.6');
    expect(grok?.override).toBe('x-ai/grok-4.6');
  });
});

describe('callAIDecisionDetailed: Claude → Grok → DeepSeek', () => {
  const msgs = [{ role: 'user' as const, content: 'вердикт?' }];
  const claudeFails = (grok: string | number | 'timeout') => (model: string) =>
    model.startsWith('x-ai/') ? grok : 500;

  it('Claude молчит — отвечает Grok x-ai/grok-4.7 через OpenRouter, DeepSeek не зовётся', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    vi.stubEnv('DEEPSEEK_API_KEY', 'ds-test');
    installFetch({ orAnswer: claudeFails('{"verdict":"grok"}') });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.model).toBe('x-ai/grok-4.7');
    expect(r.text).toBe('{"verdict":"grok"}');
    const grokCall = calls.find((c) => c.model === 'x-ai/grok-4.7');
    expect(grokCall?.body?.reasoning).toEqual({ effort: 'low' });
    expect(calls.some((c) => c.url.includes('api.deepseek.com') && c.url.includes('completions'))).toBe(false);
  });

  it('Claude ответил — Grok не зовётся', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    installFetch({ orAnswer: (m) => (m.startsWith('anthropic/') ? 'claude ok' : 'grok') });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.text).toBe('claude ok');
    expect(calls.some((c) => c.model?.startsWith('x-ai/'))).toBe(false);
  });

  it.each([
    ['HTTP 502', 502 as const],
    ['таймаут', 'timeout' as const],
  ])('Grok отказал (%s) — цепочка уходит на DeepSeek, причина Grok записана', async (_n, grok) => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    vi.stubEnv('DEEPSEEK_API_KEY', 'ds-test');
    installFetch({ orAnswer: claudeFails(grok), deepseekAnswer: 'deepseek ok' });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.text).toBe('deepseek ok');
    expect(r.provenance?.some((p) => p.startsWith('grok(x-ai/grok-4.7)'))).toBe(true);
    const grokIdx = calls.findIndex((c) => c.model === 'x-ai/grok-4.7');
    const dsIdx = calls.findIndex((c) => c.url.includes('api.deepseek.com') && c.url.includes('completions'));
    expect(grokIdx).toBeGreaterThanOrEqual(0);
    expect(dsIdx).toBeGreaterThan(grokIdx);
  });

  it('каталог OpenRouter недоступен — Grok через OpenRouter пропускается без запроса, отвечает DeepSeek', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    vi.stubEnv('DEEPSEEK_API_KEY', 'ds-test');
    installFetch({ orCatalog: 'fail', orAnswer: () => 500, deepseekAnswer: 'deepseek ok' });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.text).toBe('deepseek ok');
    expect(calls.some((c) => c.model?.startsWith('x-ai/'))).toBe(false);
    expect(r.provenance?.some((p) => p.startsWith('grok: модель не выбрана'))).toBe(true);
  });

  it('нет ключа OpenRouter — ступень Grok через OpenRouter не делает запросов', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'ds-test');
    installFetch({ deepseekAnswer: 'deepseek ok' });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.text).toBe('deepseek ok');
    expect(calls.some((c) => c.url.includes('openrouter.ai'))).toBe(false);
    expect(r.provenance).toContain('grok: OPENROUTER_API_KEY не задан');
  });

  it('прямой xAI остаётся после Grok через OpenRouter и до DeepSeek', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'or-test');
    vi.stubEnv('XAI_API_KEY', 'xai-test');
    vi.stubEnv('DEEPSEEK_API_KEY', 'ds-test');
    installFetch({ orAnswer: claudeFails(503), xaiAnswer: 'xai direct ok', deepseekAnswer: 'deepseek ok' });
    const { callAIDecisionDetailed } = await import('@/lib/ai/providers');
    const r = await callAIDecisionDetailed(msgs);
    expect(r.text).toBe('xai direct ok');
    expect(r.model?.startsWith('xai:')).toBe(true);
  });
});
