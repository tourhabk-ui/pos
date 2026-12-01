/**
 * #3961, шаг 3: дневной предел ИИ кабинета оператора.
 *
 * Судит поведением, без настоящей модели и без базы:
 *   - счёт на подменённом клиенте, который ведёт таблицу в памяти по тем же
 *     SQL, что модуль шлёт на сервер (сам SQL — на PostgreSQL,
 *     tests/integration/operator-ai-quota.pg.test.ts);
 *   - три входа кабинета (заполнение тура, разбор PDF, теги фото) при
 *     отказе предела модель не зовут и называют лимит словами с кодом 429;
 *   - чужой тур и пустая форма вызова у компании не отнимают;
 *   - агент оператора («заполни тур N») передаёт слова лимита как есть.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  AI_QUOTA_LOCK_SQL, AI_QUOTA_PROFILE_SQL, AI_QUOTA_TAKE_SQL, AI_QUOTA_USED_SQL,
  CABINETS_AI_DAILY_CALLS, OPERATOR_AI_DAILY_CALLS,
  aiQuotaRefusal, takeOperatorAiCallOn, type OperatorAiKind,
} from '@/lib/operators/ai-quota';

/** Таблица operator_ai_calls в памяти: отвечает ровно на SQL модуля. */
function fakeClient(profiles: Record<string, string>) {
  const rows = new Map<string, number>();
  const sqls: string[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push(sql);
      if (sql === AI_QUOTA_LOCK_SQL) return { rows: [], rowCount: 1 };
      if (sql === AI_QUOTA_PROFILE_SQL) {
        const st = profiles[String(params[0])];
        return { rows: st === undefined ? [] : [{ profile_status: st }], rowCount: st === undefined ? 0 : 1 };
      }
      if (sql === AI_QUOTA_USED_SQL) {
        const [day, partner] = params.map(String);
        let mine = 0;
        let total = 0;
        for (const [k, n] of rows) {
          const [d, p] = k.split('|');
          if (d !== day) continue;
          total += n;
          if (p === partner) mine += n;
        }
        return { rows: [{ mine, total }], rowCount: 1 };
      }
      if (sql === AI_QUOTA_TAKE_SQL) {
        const key = params.map(String).join('|');
        rows.set(key, (rows.get(key) ?? 0) + 1);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`неожиданный SQL: ${sql}`);
    }),
  };
  return { client, rows, sqls };
}

const DAY = '2026-12-01';

describe('предел ИИ: счёт', () => {
  it('одобренная компания: 20 вызовов за сутки, 21-й — отказ, и он не засчитан', async () => {
    const { client, rows } = fakeClient({ a: 'approved' });
    const out = [];
    for (let i = 0; i < 25; i++) out.push(await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY));
    expect(out.filter((o) => o.ok)).toHaveLength(OPERATOR_AI_DAILY_CALLS.approved);
    expect(OPERATOR_AI_DAILY_CALLS.approved).toBe(20);
    expect(out[20]).toEqual({ ok: false, reason: 'company_limit', limit: 20, approved: true });
    expect([...rows.values()].reduce((a, b) => a + b, 0)).toBe(20);
  });

  it('профиль не одобрен (или не найден) — 5 вызовов', async () => {
    for (const profiles of [{ a: 'pending' }, {}] as Record<string, string>[]) {
      const { client } = fakeClient(profiles);
      const out = [];
      for (let i = 0; i < 8; i++) out.push(await takeOperatorAiCallOn(client, 'a', 'pdf_import', DAY));
      expect(out.filter((o) => o.ok)).toHaveLength(5);
      expect(out[5]).toEqual({ ok: false, reason: 'company_limit', limit: 5, approved: false });
    }
  });

  it('виды вызовов делят один предел компании', async () => {
    const { client } = fakeClient({ a: 'pending' });
    const kinds: OperatorAiKind[] = ['auto_fill', 'pdf_import', 'photo_tags', 'auto_fill', 'photo_tags'];
    for (const k of kinds) expect((await takeOperatorAiCallOn(client, 'a', k, DAY)).ok).toBe(true);
    expect(await takeOperatorAiCallOn(client, 'a', 'pdf_import', DAY)).toMatchObject({ ok: false, reason: 'company_limit' });
  });

  it('новые сутки — счёт заново', async () => {
    const { client } = fakeClient({ a: 'pending' });
    for (let i = 0; i < 5; i++) await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY);
    expect((await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY)).ok).toBe(false);
    expect((await takeOperatorAiCallOn(client, 'a', 'auto_fill', '2026-12-02')).ok).toBe(true);
  });

  it('общий потолок кабинетов: шестая одобренная компания упирается в 100, хотя её предел свободен', async () => {
    const profiles = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((p) => [p, 'approved']));
    const { client } = fakeClient(profiles);
    for (const p of ['a', 'b', 'c', 'd', 'e']) {
      for (let i = 0; i < 20; i++) expect((await takeOperatorAiCallOn(client, p, 'auto_fill', DAY)).ok).toBe(true);
    }
    expect(CABINETS_AI_DAILY_CALLS).toBe(100);
    expect(await takeOperatorAiCallOn(client, 'f', 'auto_fill', DAY)).toEqual({ ok: false, reason: 'cabinets_limit' });
  });

  it('блокировка берётся первой, счёт пишется последним — и только при свободном месте', async () => {
    const { client, sqls } = fakeClient({ a: 'pending' });
    await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY);
    expect(sqls).toEqual([AI_QUOTA_LOCK_SQL, AI_QUOTA_PROFILE_SQL, AI_QUOTA_USED_SQL, AI_QUOTA_TAKE_SQL]);
    for (let i = 0; i < 4; i++) await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY);
    sqls.length = 0;
    await takeOperatorAiCallOn(client, 'a', 'auto_fill', DAY);
    expect(sqls).not.toContain(AI_QUOTA_TAKE_SQL);
  });
});

describe('предел ИИ: слова отказа', () => {
  it('лимит — 429 словами, «не смогли проверить» — 503 и другими словами', () => {
    const company = aiQuotaRefusal({ ok: false, reason: 'company_limit', limit: 20, approved: true });
    expect(company).toEqual({ status: 429, error: expect.stringMatching(/^Лимит ИИ на сегодня исчерпан: у компании 20 вызовов в сутки/) });
    const pending = aiQuotaRefusal({ ok: false, reason: 'company_limit', limit: 5, approved: false });
    expect(pending.error).toMatch(/пока профиль компании не одобрен, ИИ доступен 5 раз в сутки/);
    expect(aiQuotaRefusal({ ok: false, reason: 'cabinets_limit' })).toEqual({ status: 429, error: expect.stringMatching(/^Общий лимит ИИ всех кабинетов/) });
    const failed = aiQuotaRefusal({ ok: false, reason: 'check_failed' });
    expect(failed.status).toBe(503);
    expect(failed.error).not.toMatch(/исчерпан/);
  });
});

describe('предел ИИ: база отказала', () => {
  // Ни одна сцена не ходит в настоящую базу. Закрытый стоп ядро записывает в
  // фоне, и без выключателя эта запись падала бы на отказе соединения уже во
  // время следующей сцены — под нагрузкой полного набора её строка в логе
  // попадала в чужую проверку.
  beforeEach(() => {
    vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
  });
  afterEach(() => {
    vi.doUnmock('@/lib/database');
    vi.resetModules();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('общий стоп закрыт — DailyBudgetStopped до счёта: место компании не списано (Bugbot #4026)', async () => {
    vi.resetModules();
    const tx = vi.fn();
    vi.doMock('@/lib/database', () => ({ transaction: tx }));
    const gate = await import('@/lib/ai/daily-spend-gate');
    gate.configureDailySpendGateForTests({ readSpendToday: async () => 5.4, budgetUsd: () => 5 });
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    await expect(takeOperatorAiCall('a', 'auto_fill')).rejects.toBeInstanceOf(gate.DailyBudgetStopped);
    expect(tx).not.toHaveBeenCalled();
    gate.configureDailySpendGateForTests({ readSpendToday: async () => 0.1, budgetUsd: () => 5 });
    tx.mockResolvedValueOnce({ ok: true, used: 1, limit: 5 });
    expect(await takeOperatorAiCall('a', 'auto_fill')).toEqual({ ok: true, used: 1, limit: 5 });
    expect(tx).toHaveBeenCalledTimes(1);
  });

  it('«не смог проверить» — отказ check_failed и SQLSTATE в лог, а не «можно»', async () => {
    vi.resetModules();
    vi.doMock('@/lib/database', () => ({
      transaction: vi.fn(async () => { throw Object.assign(new Error('нет таблицы'), { code: '42P01' }); }),
    }));
    // Стоп открыт подменой, а не чтением расхода из настоящей базы.
    const gate = await import('@/lib/ai/daily-spend-gate');
    gate.configureDailySpendGateForTests({ readSpendToday: async () => 0.1, budgetUsd: () => 5 });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    expect(await takeOperatorAiCall('a', 'auto_fill')).toEqual({ ok: false, reason: 'check_failed' });
    expect(err.mock.calls).toEqual([['[operator-ai-quota] предел ИИ не проверен', 'auto_fill', '42P01']]);
  });
});

// ── Три входа кабинета ─────────────────────────────────────────────────────

const h = vi.hoisted(() => ({
  quota: { ok: false, reason: 'company_limit', limit: 5, approved: false } as unknown,
  tourRows: [] as unknown[],
}));

describe('входы кабинета при отказе предела', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('@/lib/operators/ai-quota', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/operators/ai-quota')>()),
      takeOperatorAiCall: vi.fn(async () => h.quota),
    }));
    vi.doMock('@/lib/auth/middleware', () => ({
      requireOperator: vi.fn(async () => ({ userId: '00000000-0000-4000-8000-000000000001', role: 'operator' })),
    }));
    vi.doMock('@/lib/auth/operator-helpers', () => ({ getOperatorPartnerId: vi.fn(async () => 'p-1') }));
    vi.doMock('@/lib/operators/team-access', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
      operatorAccess: vi.fn(async () => ({ kind: 'owner', partnerId: 'p-1' })),
    }));
    vi.doMock('@/lib/ai/providers', () => ({
      callAIWaterfall: vi.fn(async () => '{}'),
      callGeminiPDF: vi.fn(async () => '{}'),
    }));
    vi.doMock('@/lib/ai/image-tagger', () => ({ tagTourPhotos: vi.fn(async () => ({ tags: {} })) }));
    vi.doMock('@/lib/database', () => ({
      query: vi.fn(async () => ({ rows: [{ id: '7', title: 'Тур', photos: ['https://cdn.example.test/a.jpg'] }], rowCount: 1 })),
      transaction: vi.fn(),
    }));
    vi.doMock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: h.tourRows, rowCount: h.tourRows.length })) } }));
    vi.doMock('@/lib/tours/moderation-store', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/tours/moderation-store')>()),
      loadOwnTourEdits: vi.fn(async () => new Map()),
    }));
    h.quota = { ok: false, reason: 'company_limit', limit: 5, approved: false };
    h.tourRows = [{ id: 7, title: 'Тур', description: 'Описание тура', operator_id: 'p-1' }];
  });

  afterEach(() => {
    for (const m of ['@/lib/operators/ai-quota', '@/lib/auth/middleware', '@/lib/auth/operator-helpers',
      '@/lib/operators/team-access', '@/lib/ai/providers', '@/lib/ai/image-tagger', '@/lib/database',
      '@/lib/db-pool', '@/lib/tours/moderation-store']) vi.doUnmock(m);
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('заполнение тура: 429 словами, модель не звана, предел засчитан на свою компанию', async () => {
    const { runAutoFillAI } = await import('@/app/api/operator/tours/auto-fill-ai/route');
    const { callAIWaterfall } = await import('@/lib/ai/providers');
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    const out = await runAutoFillAI('p-1', '7');
    expect(out.status).toBe(429);
    expect((out.body as { error: string }).error).toMatch(/^Лимит ИИ на сегодня исчерпан/);
    expect(callAIWaterfall).not.toHaveBeenCalled();
    expect(takeOperatorAiCall).toHaveBeenCalledWith('p-1', 'auto_fill');
  });

  it('заполнение чужого тура и тура без описания — предел не тронут', async () => {
    const { runAutoFillAI } = await import('@/app/api/operator/tours/auto-fill-ai/route');
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    h.tourRows = [];
    expect((await runAutoFillAI('p-1', '8')).status).toBe(404);
    h.tourRows = [{ id: 7, title: 'Тур', description: '', operator_id: 'p-1' }];
    expect((await runAutoFillAI('p-1', '7')).status).toBe(400);
    expect(takeOperatorAiCall).not.toHaveBeenCalled();
  });

  it('теги фото: 429 словами, модель не звана', async () => {
    const { POST } = await import('@/app/api/operator/tours/[id]/generate-tags/route');
    const { tagTourPhotos } = await import('@/lib/ai/image-tagger');
    const res = await POST(new NextRequest('http://localhost/api/operator/tours/7/generate-tags', { method: 'POST' }), { params: Promise.resolve({ id: '7' }) });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/^Лимит ИИ на сегодня исчерпан/);
    expect(tagTourPhotos).not.toHaveBeenCalled();
  });

  it('разбор PDF: 429 словами, модель не звана; «не смогли проверить» — 503', async () => {
    const { POST } = await import('@/app/api/hub/operator/tours/import-pdf/route');
    const { callGeminiPDF } = await import('@/lib/ai/providers');
    const pdf = () => {
      const form = new FormData();
      form.append('file', new File([new Uint8Array([37, 80, 68, 70])], 'tour.pdf', { type: 'application/pdf' }));
      return new NextRequest('http://localhost/api/hub/operator/tours/import-pdf', { method: 'POST', body: form });
    };
    const res = await POST(pdf());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/^Лимит ИИ на сегодня исчерпан/);
    h.quota = { ok: false, reason: 'check_failed' };
    const failed = await POST(pdf());
    expect(failed.status).toBe(503);
    expect(callGeminiPDF).not.toHaveBeenCalled();
  });

  it('разбор PDF без кабинета компании — отказ доступа, ни предела, ни модели', async () => {
    const access = await import('@/lib/operators/team-access');
    vi.mocked(access.operatorAccess).mockResolvedValueOnce({ kind: 'none', reason: 'no_profile' });
    const { POST } = await import('@/app/api/hub/operator/tours/import-pdf/route');
    const { callGeminiPDF } = await import('@/lib/ai/providers');
    const { takeOperatorAiCall } = await import('@/lib/operators/ai-quota');
    const form = new FormData();
    form.append('file', new File([new Uint8Array([37, 80, 68, 70])], 'tour.pdf', { type: 'application/pdf' }));
    const res = await POST(new NextRequest('http://localhost/api/hub/operator/tours/import-pdf', { method: 'POST', body: form }));
    expect(res.status).toBe(403);
    expect(takeOperatorAiCall).not.toHaveBeenCalled();
    expect(callGeminiPDF).not.toHaveBeenCalled();
  });

  it('агент оператора: «заполни тур N» отвечает словами лимита, без «Ошибка AI-заполнения»', async () => {
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const ctx = {
      user: { userId: '00000000-0000-4000-8000-000000000001', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['fillAI']>[0];
    const r = await new OperatorAgency().fillAI(ctx, 'заполни тур 7');
    expect(r.response).toMatch(/^Лимит ИИ на сегодня исчерпан/);
    expect(r.response).not.toMatch(/Ошибка/);
  });
});
