/**
 * #3961 (01.12): траты на ИИ из кабинета оператора — под дневным стопом и в
 * книге расходов.
 *
 * Что было:
 *   - разбор PDF (`callGeminiPDF`) стоял только за фоновыми воротами, а вне
 *     фона (кабинет оператора, админка) они ничего не делают — стоп его не
 *     останавливал, и расход в llm_usage_log не писался;
 *   - теги фото (`tagTourPhotos`) звали Anthropic напрямую, мимо стопа и
 *     мимо книги;
 *   - при закрытом стопе ИИ-заполнение тура отвечало «Failed to auto-fill
 *     tour» с кодом 500.
 *
 * Судит вызовом: сумма за сутки подменена, сеть подменена, ни одного
 * настоящего вызова модели.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const h = vi.hoisted(() => ({ inserts: [] as unknown[][] }));

vi.mock('@/lib/agents/kernel/llm-budget', () => ({
  recordBudgetStop: vi.fn(async () => ({ first: false, throttled: true, taskId: null, spentUsd: null, dayKey: null })),
  ensureBudgetAlert: vi.fn(async () => ({ status: 'skipped' })),
  recordAgentBudgetDenial: vi.fn(async () => 'written'),
}));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (/INSERT INTO llm_usage_log/.test(sql)) h.inserts.push(params);
      return { rows: [], rowCount: 0 };
    }),
  },
}));
vi.mock('@/lib/database', () => ({
  query: vi.fn(async () => ({ rows: [{ id: '7', title: 'Тур', photos: ['https://cdn.example.test/a.jpg'] }], rowCount: 1 })),
}));
vi.mock('@/lib/auth/middleware', () => ({
  requireOperator: vi.fn(async () => ({ userId: 'u-1', role: 'operator' })),
}));
vi.mock('@/lib/auth/operator-helpers', () => ({ getOperatorPartnerId: vi.fn(async () => 'p-1') }));
// Предел ИИ компании (#3961, шаг 3) открыт: здесь судится общий дневной стоп.
// Сам предел — tests/unit/operator-ai-quota.test.ts и сцена на PostgreSQL.
vi.mock('@/lib/operators/ai-quota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/operators/ai-quota')>()),
  takeOperatorAiCall: vi.fn(async () => ({ ok: true, used: 1, limit: 20 })),
}));
vi.mock('@/lib/operators/team-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
  operatorAccess: vi.fn(async () => ({ kind: 'owner', partnerId: 'p-1' })),
}));

import { configureDailySpendGateForTests, DailyBudgetStopped, OPERATOR_AI_DAILY_LIMIT_TEXT } from '@/lib/ai/daily-spend-gate';
import { callGeminiPDF } from '@/lib/ai/providers';
import { tagTourPhotos } from '@/lib/ai/image-tagger';

const PROVIDER_KEYS = ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OR_API_KEY'];

let spent = 0;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('LLM_BUDGET_KERNEL', '');
  for (const k of PROVIDER_KEYS) vi.stubEnv(k, '');
  spent = 0;
  configureDailySpendGateForTests({ readSpendToday: async () => spent, budgetUsd: () => 5 });
  h.inserts = [];
  fetchMock = vi.fn(async () => new Response('нет сети в тесте', { status: 500 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('теги фото: дневной стоп и книга', () => {
  it('стоп закрыт — DailyBudgetStopped, ни одного запроса к модели', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    spent = 5.4;
    await expect(tagTourPhotos(['https://cdn.example.test/a.jpg'])).rejects.toBeInstanceOf(DailyBudgetStopped);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('стоп открыт — расход зрения ложится в llm_usage_log', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({
      content: [{ type: 'text', text: '{"landscape":["volcano"],"activity":["hiking"],"difficulty":"moderate","season":["summer"],"features":[]}' }],
      usage: { input_tokens: 1200, output_tokens: 60 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await tagTourPhotos(['https://cdn.example.test/a.jpg']);
    expect(r.analyzed).toBe(1);
    await vi.waitFor(() => expect(h.inserts.length).toBe(1));
    const [route, prompt, completion] = h.inserts[0] as [string, number, number];
    expect(route).toMatch(/^anthropic:/);
    expect(prompt).toBe(1200);
    expect(completion).toBe(60);
  });
});

describe('разбор PDF: дневной стоп вне фона и книга', () => {
  it('стоп закрыт, вызов из кабинета (вне фона) — DailyBudgetStopped, без сети', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    spent = 5.4;
    await expect(callGeminiPDF('aGVsbG8=', 'Извлеки данные')).rejects.toBeInstanceOf(DailyBudgetStopped);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('стоп открыт — расход разбора ложится в llm_usage_log', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"title":"Тур"}' } }],
      usage: { prompt_tokens: 3000, completion_tokens: 200 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const text = await callGeminiPDF('aGVsbG8=', 'Извлеки данные');
    expect(text).toBe('{"title":"Тур"}');
    await vi.waitFor(() => expect(h.inserts.length).toBe(1));
    const [route, prompt, completion] = h.inserts[0] as [string, number, number];
    expect(route).toBe('google/gemini-2.0-flash-001');
    expect(prompt).toBe(3000);
    expect(completion).toBe(200);
  });
});

describe('кабинет оператора называет лимит словами, а не 500', () => {
  it('теги фото: 503 и «Лимит ИИ на сегодня исчерпан»', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    spent = 5.4;
    const { POST } = await import('@/app/api/operator/tours/[id]/generate-tags/route');
    const res = await POST(new NextRequest('http://localhost/api/operator/tours/7/generate-tags', { method: 'POST' }), { params: { id: '7' } });
    expect(res).toBeInstanceOf(NextResponse);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe(OPERATOR_AI_DAILY_LIMIT_TEXT);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('разбор PDF: 503 и «Лимит ИИ на сегодня исчерпан»', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    spent = 5.4;
    const { POST } = await import('@/app/api/hub/operator/tours/import-pdf/route');
    const form = new FormData();
    form.append('file', new File([new Uint8Array([37, 80, 68, 70])], 'tour.pdf', { type: 'application/pdf' }));
    const res = await POST(new NextRequest('http://localhost/api/hub/operator/tours/import-pdf', { method: 'POST', body: form }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe(OPERATOR_AI_DAILY_LIMIT_TEXT);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('админский импорт паспортов: стоп посреди партии', () => {
  it('записанное остаётся в ответе и уходит в IndexNow, остальное названо необработанным', async () => {
    vi.resetModules();
    const updates: unknown[][] = [];
    const ping = vi.fn();
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: vi.fn(async () => ({ userId: 'a-1', role: 'admin' })) }));
    vi.doMock('@/lib/seo/indexnow', () => ({ pingRoutesChanged: ping }));
    vi.doMock('@/lib/scraping/brightdata', () => ({ fetchViaBrightData: vi.fn(async () => null) }));
    vi.doMock('@/lib/db-pool', () => ({
      pool: {
        query: vi.fn(async (sql: string, params: unknown[]) => {
          if (/FROM kamchatka_routes/.test(sql)) {
            return { rows: [1, 2, 3].map((id) => ({ id, view_id: String(id), title: `Маршрут ${id}`, source_url: `https://example.test/route_passports/${id}.pdf`, slug: `r-${id}` })) };
          }
          if (/UPDATE kamchatka_routes/.test(sql)) updates.push(params);
          return { rows: [], rowCount: 0 };
        }),
      },
    }));
    let calls = 0;
    vi.doMock('@/lib/ai/providers', () => ({
      callGeminiPDF: vi.fn(async () => {
        calls += 1;
        if (calls === 2) throw new DailyBudgetStopped();
        return '{"description":"Описание маршрута по паспорту","distance_km":12}';
      }),
    }));
    fetchMock.mockImplementation(async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 }));
    try {
      const { POST } = await import('@/app/api/admin/import/route-passports/route');
      const res = await POST(new NextRequest('http://localhost/api/admin/import/route-passports', {
        method: 'POST', body: JSON.stringify({ batch: 3 }),
      }));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.enriched).toBe(1);
      expect(body.not_processed).toBe(2);
      expect(body.message).toMatch(/Лимит ИИ на сегодня исчерпан/);
      expect(updates).toHaveLength(1);
      expect(ping).toHaveBeenCalledWith(['r-1']);
    } finally {
      for (const m of ['@/lib/ai/providers', '@/lib/db-pool', '@/lib/auth/middleware', '@/lib/seo/indexnow', '@/lib/scraping/brightdata']) vi.doUnmock(m);
      vi.resetModules();
    }
  });
});

describe('агент оператора: «заполни тур N» при стопе', () => {
  it('отвечает словами лимита кабинета, а не текстом Кузьмича для туриста', async () => {
    vi.resetModules();
    vi.doMock('@/lib/operators/team-access', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
      operatorAccess: vi.fn(async () => ({ kind: 'owner', partnerId: 'p-1' })),
    }));
    vi.doMock('@/app/api/operator/tours/auto-fill-ai/route', () => ({
      runAutoFillAI: vi.fn(async () => { throw new DailyBudgetStopped(); }),
    }));
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const ctx = {
      user: { userId: 'u-1', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['fillAI']>[0];
    try {
      const r = await new OperatorAgency().fillAI(ctx, 'заполни тур 42');
      expect(r.response).toBe(OPERATOR_AI_DAILY_LIMIT_TEXT);
    } finally {
      vi.doUnmock('@/lib/operators/team-access');
      vi.doUnmock('@/app/api/operator/tours/auto-fill-ai/route');
      vi.resetModules();
    }
  });
});

describe('расход нативного Gemini в числа книг', () => {
  it('размышления оплачиваются как выход и складываются в него', async () => {
    const { geminiUsage } = await import('@/lib/ai/providers');
    expect(geminiUsage({ promptTokenCount: 3000, candidatesTokenCount: 400, thoughtsTokenCount: 2500 }))
      .toEqual({ promptTokens: 3000, completionTokens: 2900, cacheReadTokens: null, outputNamed: true });
  });

  it('выход не назван — вход всё равно в книге, с пометкой нижней границы', async () => {
    const { geminiUsage } = await import('@/lib/ai/providers');
    expect(geminiUsage({ promptTokenCount: 3000 }))
      .toEqual({ promptTokens: 3000, completionTokens: 0, cacheReadTokens: null, outputNamed: false });
  });

  it('кэш — своей колонкой; входа нет — «не знаю»', async () => {
    const { geminiUsage } = await import('@/lib/ai/providers');
    expect(geminiUsage({ promptTokenCount: 3000, candidatesTokenCount: 10, cachedContentTokenCount: 1000 }))
      .toEqual({ promptTokens: 2000, completionTokens: 10, cacheReadTokens: 1000, outputNamed: true });
    expect(geminiUsage({ candidatesTokenCount: 10 })).toBeNull();
    expect(geminiUsage(undefined)).toBeNull();
  });
});
