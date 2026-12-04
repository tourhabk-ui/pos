// @vitest-environment node
/**
 * Шаг 3 серии «ядро» (30.11): при закрытом суточном стопе LLM три крона
 * пропускают прогон, а не падают (решение владельца в #3924).
 *
 *   - user-photo-moderate — снимки не читаются, зрение не зовётся, сводка
 *     админу в Telegram не уходит;
 *   - leads-process — разбор лида не начинается: статус не трогается, в журнал
 *     лида, который видит оператор, ничего не пишется;
 *   - editor — редактор и его дымовая проверка не запускаются.
 *
 * У всех трёх: ответ 200 и прогон `partial` с `skip_reason: daily_budget_stopped`.
 * Стоп открыт — путь прежний. Маршруты вызываются настоящие; помощник стопа,
 * база, модель и Telegram подменены — ни сети, ни базы, ни платного вызова.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const stopped = vi.hoisted(() => vi.fn(async (_id: string) => false));
vi.mock('@/lib/agents/budget-stop-skip', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/budget-stop-skip')>()),
  isCronBudgetStopped: (id: string) => stopped(id),
}));

type SqlAnswer = (sql: string) => unknown[];
let answer: SqlAnswer = () => [];
const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db-pool', () => ({ pool: { query: (sql: string, params?: unknown[]) => poolQuery(sql, params) } }));

const logAgentRun = vi.hoisted(() => vi.fn(async (_p: Record<string, unknown>) => true));
vi.mock('@/lib/agents/run-logger', () => ({ logAgentRun: (p: Record<string, unknown>) => logAgentRun(p) }));

const recordCronRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => recordCronRun(...a) }));

let lease: 'claimed' | 'held' = 'claimed';
vi.mock('@/lib/agents/cron-lease', async (orig) => ({
  ...(await orig<typeof import('@/lib/agents/cron-lease')>()),
  claimCronWindow: async () => lease,
}));

const vision = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/providers', () => ({ callVisionDetailed: (...a: unknown[]) => vision(...a) }));

const tgSend = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ ok: true })));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: (...a: unknown[]) => tgSend(...a) }));

// Отпечаток и уменьшенная копия снимка — sharp; здесь важен только порядок шагов.
vi.mock('@/lib/images/photo-audit', () => ({
  dHash: async () => 'ffffffffffffffff',
  hamming: () => 64,
  visionCopy: async () => ({ base64: 'копия', mimeType: 'image/jpeg' }),
  DUPLICATE_MAX_DISTANCE: 5,
}));

const leadProcess = vi.hoisted(() => vi.fn(async (_id: string) => {}));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({
  leadProcessor: { process: (id: string) => leadProcess(id) },
}));

const runEditor = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/editor', () => ({ runEditor: (...a: unknown[]) => runEditor(...a) }));
const smoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/smoke-test', () => ({ smokeTestEditorWrites: (...a: unknown[]) => smoke(...a) }));
const briefing = vi.hoisted(() => vi.fn(async (_id: string) => 'сводка платформы'));
vi.mock('@/lib/agents/warmup', () => ({ readAgentBriefing: (id: string) => briefing(id) }));

import { BUDGET_STOP_SKIP_REASON } from '@/lib/agents/budget-stop-skip';

let fetchMock: ReturnType<typeof vi.fn>;
const SECRET = 'cron-test';
const headers = (secret: string | null) => (secret === null ? {} : { authorization: `Bearer ${secret}` });
const get = (path: string, secret: string | null = SECRET) =>
  new NextRequest(`https://vedarai.ru${path}`, { headers: headers(secret) });
const post = (path: string, body: unknown, secret: string | null = SECRET) =>
  new NextRequest(`https://vedarai.ru${path}`, { method: 'POST', headers: { ...headers(secret), 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sqlCalls = () => poolQuery.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', SECRET);
  answer = () => [];
  lease = 'claimed';
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    const rows = answer(sql);
    return { rows, rowCount: rows.length };
  });
  stopped.mockReset().mockResolvedValue(false);
  logAgentRun.mockClear();
  recordCronRun.mockClear();
  vision.mockReset().mockResolvedValue({
    text: '{"depicts":"сопка над бухтой","watermark":"no","matches_type":"yes","people_closeup":"no","inappropriate":"no"}',
    legs: [{ provider: 'qwen', model: 'qwen-vl', outcome: 'ok' }],
  });
  tgSend.mockClear();
  leadProcess.mockReset().mockResolvedValue(undefined);
  runEditor.mockReset().mockResolvedValue({ processed: 0, improved: 0, improved_ids: [], errors: 0, error_samples: [], no_source: 0 });
  smoke.mockReset().mockResolvedValue({ passed: true, verdict: 'passed', kind: 'zero_processed', claimed: 0, actual: 0, message: 'Очередь пуста' });
  briefing.mockClear();
  // Сеть закрыта: кто пойдёт за снимком при стопе — тест увидит вызов.
  fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── Модерация фото туристов ──────────────────────────────────────────

describe('user-photo-moderate: стоп закрыт — прогон пропущен', () => {
  const PHOTOS = [
    { id: 'p1', place_id: '11', place: 'Вулкан Горелый', location_type: 'volcano', ark_id: null, url: 'https://s3.test/p1.jpg' },
    { id: 'p2', place_id: '12', place: 'Озеро Толмачёва', location_type: 'lake', ark_id: null, url: 'https://s3.test/p2.jpg' },
  ];
  const withPhotos: SqlAnswer = (sql) => {
    if (/JOIN places p ON p\.id::text = u\.place_id/.test(sql)) return PHOTOS;
    if (/^\s*UPDATE user_place_photos/.test(sql)) return [{}];
    return [];
  };
  const call = async (body: Record<string, unknown>, secret: string | null = SECRET) =>
    (await import('@/app/api/cron/user-photo-moderate/route')).POST(post('/api/cron/user-photo-moderate', body, secret));
  const REASON = 'плановый прогон модерации';

  it('два снимка ждут, стоп закрыт — 200, skipped, ничего не тронуто', async () => {
    answer = withPhotos;
    stopped.mockResolvedValue(true);
    const res = await call({ reason: REASON, dry_run: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true, dry_run: false, reason: REASON, skipped: 'daily_budget_stopped', moderated: 0, failed_count: 0, waiting: 2,
    });
    expect(stopped).toHaveBeenCalledWith('user-photo-moderate');
    // Ни зрения, ни сводки админу, ни похода в хранилище, ни одной записи по снимкам.
    expect(vision).not.toHaveBeenCalled();
    expect(tgSend).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sqlCalls().filter((s) => /UPDATE user_place_photos/.test(s))).toEqual([]);
  });

  it('прогон записан partial с причиной пропуска и числом ждущих', async () => {
    answer = withPhotos;
    stopped.mockResolvedValue(true);
    await call({ reason: REASON, dry_run: false });
    expect(logAgentRun).toHaveBeenCalledTimes(1);
    expect(logAgentRun.mock.calls[0][0]).toMatchObject({
      agent_id: 'user-photo-moderate', status: 'partial', items_processed: 0, items_created: 0, errors_count: 0,
      metadata: { skip_reason: BUDGET_STOP_SKIP_REASON, waiting: 2 },
    });
    expect(logAgentRun.mock.calls[0][0].error_msg).toBeUndefined();
  });

  it('стоп открыт — прежний путь: зрение спрошено по каждому снимку, сводка ушла', async () => {
    answer = withPhotos;
    const res = await call({ reason: REASON, dry_run: false });
    expect(await res.json()).toMatchObject({ ok: true, dry_run: false, moderated: 2, failed_count: 0 });
    expect(vision).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(logAgentRun.mock.calls[0][0]).toMatchObject({ agent_id: 'user-photo-moderate', status: 'success', items_processed: 2 });
  });

  it('сухой прогон при закрытом стопе — прежний ответ: модель он и так не зовёт', async () => {
    answer = withPhotos;
    stopped.mockResolvedValue(true);
    const res = await call({ reason: REASON, dry_run: true });
    expect(await res.json()).toEqual({
      ok: true, dry_run: true, reason: REASON,
      would_process: [{ id: 'p1', place: 'Вулкан Горелый' }, { id: 'p2', place: 'Озеро Толмачёва' }],
    });
    expect(stopped).not.toHaveBeenCalled();
    expect(logAgentRun).not.toHaveBeenCalled();
  });

  it('очередь пуста — успех, как раньше: о стопе не спрашивают', async () => {
    stopped.mockResolvedValue(true);
    const res = await call({ reason: REASON, dry_run: false });
    expect(await res.json()).toMatchObject({ ok: true, moderated: 0, failed_count: 0 });
    expect(stopped).not.toHaveBeenCalled();
    expect(logAgentRun.mock.calls[0][0]).toMatchObject({ status: 'success' });
    expect(tgSend).not.toHaveBeenCalled();
  });

  it('без секрета — 401, о стопе не спрашивают', async () => {
    stopped.mockResolvedValue(true);
    expect((await call({ reason: REASON, dry_run: false }, null)).status).toBe(401);
    expect(stopped).not.toHaveBeenCalled();
  });
});

// ── Разбор лидов ──────────────────────────────────────────────────

describe('leads-process: стоп закрыт — прогон пропущен', () => {
  const twoLeads: SqlAnswer = (sql) => (/FROM leads/.test(sql) ? [{ id: 'lead-1' }, { id: 'lead-2' }] : []);
  const call = async (secret: string | null = SECRET) =>
    (await import('@/app/api/cron/leads-process/route')).GET(get('/api/cron/leads-process', secret));

  it('два лида ждут, стоп закрыт — 200, skipped, разбор не начат', async () => {
    answer = twoLeads;
    stopped.mockResolvedValue(true);
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, processed: 0, skipped: 'daily_budget_stopped', waiting: 2 });
    // Ответ печатается в лог публичного репозитория: номеров лидов в нём нет.
    expect(JSON.stringify(body)).not.toMatch(/lead-1|lead-2/);
    expect(stopped).toHaveBeenCalledWith('leads');
    expect(leadProcess).not.toHaveBeenCalled();
    // Кроме выборки, в базу не ходили: ни статуса, ни журнала лида.
    expect(sqlCalls().filter((s) => !/SELECT id FROM leads/.test(s))).toEqual([]);
  });

  it('прогон записан partial с причиной пропуска и числом ждущих', async () => {
    answer = twoLeads;
    stopped.mockResolvedValue(true);
    await call();
    expect(recordCronRun).toHaveBeenCalledTimes(1);
    expect(recordCronRun).toHaveBeenCalledWith('leads', expect.any(Number), 'partial', {
      items: 0, metadata: { skip_reason: BUDGET_STOP_SKIP_REASON, waiting: 2 },
    });
  });

  it('стоп открыт — разбор идёт по каждому лиду, прогон success', async () => {
    answer = twoLeads;
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, processed: 2, failed: 0 });
    expect(leadProcess.mock.calls.map((c) => c[0])).toEqual(['lead-1', 'lead-2']);
    expect(recordCronRun).toHaveBeenCalledWith('leads', expect.any(Number), 'success', { items: 2, error: undefined });
  });

  it('лидов нет — успех, как раньше: о стопе не спрашивают', async () => {
    stopped.mockResolvedValue(true);
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, processed: 0 });
    expect(stopped).not.toHaveBeenCalled();
    expect(recordCronRun).toHaveBeenCalledWith('leads', expect.any(Number), 'success', { items: 0 });
  });

  it('окно отрабатывает другой планировщик — о стопе не спрашивают, записи нет', async () => {
    answer = twoLeads;
    lease = 'held';
    stopped.mockResolvedValue(true);
    await call();
    expect(stopped).not.toHaveBeenCalled();
    expect(recordCronRun).not.toHaveBeenCalled();
  });

  it('без секрета — 401, о стопе не спрашивают', async () => {
    stopped.mockResolvedValue(true);
    expect((await call(null)).status).toBe(401);
    expect(stopped).not.toHaveBeenCalled();
  });
});

// ── Редактор описаний ───────────────────────────────────────────────

describe('editor: стоп закрыт — прогон пропущен', () => {
  const call = async (secret: string | null = SECRET) =>
    (await import('@/app/api/cron/editor/route')).GET(get('/api/cron/editor', secret));

  it('стоп закрыт — 200, skipped, редактор и дымовая проверка не запущены', async () => {
    stopped.mockResolvedValue(true);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, skipped: 'daily_budget_stopped' });
    expect(stopped).toHaveBeenCalledWith('editor');
    expect(runEditor).not.toHaveBeenCalled();
    expect(smoke).not.toHaveBeenCalled();
    expect(briefing).not.toHaveBeenCalled();
  });

  it('прогон записан partial с причиной пропуска', async () => {
    stopped.mockResolvedValue(true);
    await call();
    expect(logAgentRun).toHaveBeenCalledTimes(1);
    expect(logAgentRun.mock.calls[0][0]).toMatchObject({
      agent_id: 'editor', status: 'partial', items_processed: 0, items_created: 0,
      metadata: { skip_reason: BUDGET_STOP_SKIP_REASON },
    });
    expect(logAgentRun.mock.calls[0][0].error_msg).toBeUndefined();
  });

  it('стоп открыт — прежний путь: редактор отработал, дымовая проверка его сверила', async () => {
    const res = await call();
    expect(await res.json()).toMatchObject({ success: true, smoke: 'zero_processed', smoke_verdict: 'passed' });
    expect(briefing).toHaveBeenCalledWith('editor');
    expect(runEditor).toHaveBeenCalledTimes(1);
    expect(smoke).toHaveBeenCalledTimes(1);
    expect(logAgentRun.mock.calls[0][0]).toMatchObject({ agent_id: 'editor', status: 'success' });
  });

  it('без секрета — 401, о стопе не спрашивают', async () => {
    stopped.mockResolvedValue(true);
    expect((await call(null)).status).toBe(401);
    expect(stopped).not.toHaveBeenCalled();
    expect(logAgentRun).not.toHaveBeenCalled();
  });
});
