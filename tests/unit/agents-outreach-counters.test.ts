// @vitest-environment node
/**
 * Счётчики агентов в «AI и автоматизации» (30.11, владелец: «добавь счетчик»).
 * Сторож держит: 66 строк реестра (58 + память «Пульса» и сигнал о правках туров, 01.12, + сводка ядра, #3949, + перепись готовности сезона, пункт 0.6 плана броней, + каналы партнёров, #4580, + выезд для избранного, #5034); ноль ≠ «нет данных»; доставка только из
 * таблиц с меткой времени; smart-notify — только telegram и «попыток»;
 * ручные посты Кузьмича не засчитываются крону; crm-reminders — сообщения;
 * safety-ingest и checkin-watchdog со своими источниками; каждый источник —
 * свой запрос под таймаутом (нет таблицы — null только у этого агента);
 * роут только админу, без текста ошибок БД; панель показывает отказ.
 * Поведение судится вызовом с подменённым клиентом пула (ревью #3970).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type QueryImpl = (sql: string) => Promise<{ rows: unknown[] }>;
let queryImpl: QueryImpl = async () => ({ rows: [] });
const clientQuery = vi.fn((sql: string) => queryImpl(sql));
const release = vi.fn();
const connect = vi.fn(async () => ({ query: clientQuery, release }));
const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { connect: () => connect(), query: (...a: unknown[]) => poolQuery(...a) },
}));

const requireAdmin = vi.fn();
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
}));

import { NextRequest, NextResponse } from 'next/server';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import {
  COUNTERS_STATEMENT_TIMEOUT_MS,
  DELIVERY_SOURCES,
  DELIVERY_UNATTRIBUTED,
  RUNS_SQL,
  WINDOW_LONG_DAYS,
  WINDOW_SHORT_DAYS,
  deliveryLabel,
  formatMeasured,
  formatRuns,
  joinCounters,
  parseRunRows,
  type WindowCounts,
} from '@/lib/agents/agents-outreach-counters';
import {
  COUNTERS_CACHE_TTL_MS,
  COUNTERS_FRESH_MIN_MS,
  readAgentsOutreachCounters,
  readAgentsOutreachCountersCached,
  resetAgentsCountersCache,
} from '@/lib/agents/agents-outreach-counters-read';

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const SPEC = DELIVERY_SOURCES as Record<string, { source: string; kind: string; sql: string }>;
const ALL_SQL = [RUNS_SQL, ...Object.values(SPEC).map((s) => s.sql)].join('\n');

const DELIVERY_KEYS = [
  'checkin-watchdog',
  'crm-reminders',
  'engagement',
  'kuzmich-tour',
  'safety-ingest',
  'smart-notify',
  'tour-review-request',
  'trip-reminders',
  'wishlist-departures',
] as const;

const emptyWin = (over: Partial<WindowCounts> = {}): WindowCounts => ({
  runs_ok: 0, runs_failed: 0, runs_partial: 0, delivered: null, read: null, ...over,
});

const pgError = (code: string) => Object.assign(new Error(`pg ${code}`), { code });

/** Подменённый Postgres: SQL источника → ответ или отказ. Служебные команды проходят. */
function fakeDb(handlers: Array<[RegExp, () => Promise<{ rows: unknown[] }>]>) {
  queryImpl = async (sql: string) => {
    for (const [re, fn] of handlers) if (re.test(sql)) return fn();
    return { rows: [] };
  };
}

beforeEach(() => {
  clientQuery.mockClear();
  release.mockClear();
  connect.mockClear();
  poolQuery.mockReset();
  queryImpl = async () => ({ rows: [] });
  resetAgentsCountersCache();
});

describe('окна и карта источников', () => {
  it('окна — 7 и 30 дней, у каждого запроса нижняя граница 30 дней', () => {
    expect(WINDOW_SHORT_DAYS).toBe(7);
    expect(WINDOW_LONG_DAYS).toBe(30);
    for (const sql of [RUNS_SQL, ...Object.values(SPEC).map((s) => s.sql)]) {
      expect(sql).toMatch(/INTERVAL '30 days'/);
      expect(sql).toMatch(/INTERVAL '7 days'/);
      expect(sql.trim().endsWith(';')).toBe(false);
    }
  });

  it('в карте ровно восемь ключей, все есть в реестре; Кузьмич route/tip — без источника', () => {
    expect(Object.keys(DELIVERY_SOURCES).sort()).toEqual([...DELIVERY_KEYS]);
    const keys = new Set(CRON_REGISTRY.map((e) => e.key));
    for (const k of DELIVERY_KEYS) expect(keys.has(k)).toBe(true);
    expect(Object.keys(DELIVERY_UNATTRIBUTED).sort()).toEqual(['kuzmich-route', 'kuzmich-tip']);
    for (const k of Object.keys(DELIVERY_UNATTRIBUTED)) expect(k in DELIVERY_SOURCES).toBe(false);
  });

  it('журнал запусков фильтруется по индексу (status, created_at), не по started_at', () => {
    expect(RUNS_SQL).toMatch(/status IN \('success', 'failed', 'partial'\)/);
    expect(RUNS_SQL).toMatch(/created_at > NOW\(\) - INTERVAL '30 days'/);
    expect(RUNS_SQL).not.toMatch(/started_at/);
    expect(RUNS_SQL).toMatch(/GROUP BY agent_id/);
  });

  it('smart-notify — только channel=telegram и «попыток», skipped не считается', () => {
    expect(SPEC['smart-notify'].sql).toMatch(/channel = 'telegram'/);
    expect(SPEC['smart-notify'].sql).not.toMatch(/skipped/);
    expect(SPEC['smart-notify'].kind).toBe('attempts');
    expect(deliveryLabel('attempts')).toBe('попыток');
  });

  it('Кузьмич: ручные пути не попадают в крон — kuzmich_post/kuzmich_tip/kuzmich_safety_post не считаются', () => {
    expect(ALL_SQL).not.toMatch(/'kuzmich_post'|'kuzmich_tip'|'kuzmich_safety_post'/);
    expect(SPEC['kuzmich-tour'].sql).toMatch(/action_type = 'kuzmich_tour_post'/);
    expect(SPEC['kuzmich-tour'].kind).toBe('posts');
    expect(ALL_SQL).not.toMatch(/tour_channel_post|_fallback|_rejected|_failed'/);
  });

  it('crm-reminders — сообщения (partner_id + время), задачи и сводки кабинета', () => {
    const sql = SPEC['crm-reminders'].sql;
    expect(sql).toMatch(/DISTINCT partner_id, sent_at[\s\S]*FROM crm_inbox_reminders/);
    expect(sql).toMatch(/DISTINCT partner_id, reminded_at[\s\S]*FROM crm_tasks/);
    expect(sql).toMatch(/reminder_channel IN \('max', 'telegram_stub', 'team'\)/);
    expect(sql).toMatch(/FROM crm_chat_digests\s+WHERE channel IN \('max', 'telegram'\)/);
    expect(sql).not.toMatch(/'unreachable'|'sending'|'empty'/);
  });

  it('safety-ingest и checkin-watchdog — из своих журналов', () => {
    expect(SPEC['safety-ingest'].sql).toMatch(/FROM safety_decision_events/);
    expect(SPEC['safety-ingest'].sql).toMatch(/event_type = 'traveller_notified'/);
    expect(SPEC['safety-ingest'].sql).toMatch(/actor_id = 'safety-ingest\.dispatchPushAlerts'/);
    expect(SPEC['safety-ingest'].sql).toMatch(/details->>'sent'/);
    expect(SPEC['checkin-watchdog'].sql).toMatch(/FROM route_registration_notifications/);
    expect(SPEC['checkin-watchdog'].sql).toMatch(/status = 'sent'/);
    expect(SPEC['checkin-watchdog'].sql).toMatch(/sent_at > NOW\(\) - INTERVAL '30 days'/);
  });

  it('прочие источники: только отправленное, с ограничением по индексируемой колонке где можно', () => {
    expect(SPEC['engagement'].sql).toMatch(/pushed_at IS NOT NULL/);
    expect(SPEC['engagement'].sql).toMatch(/created_at > NOW\(\) - INTERVAL '33 days'/);
    expect(SPEC['trip-reminders'].sql).toMatch(/outcome = 'sent'/);
    expect(SPEC['tour-review-request'].sql).toMatch(/booking_date > CURRENT_DATE - 180/);
  });

  it('в выборке нет персональных полей, запросы только читают', () => {
    expect(ALL_SQL).not.toMatch(/user_id|tourist_id|phone|email|recipient_ref|recipient\b|metadata|error_msg|error_message|message_text|chat_id|first_name|payload|body_text/);
    expect(ALL_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/);
    expect(ALL_SQL).not.toMatch(/\$\d/);
  });
});

describe('joinCounters', () => {
  it('ровно по одной строке на запись реестра, порядок сохранён, прочтение везде неизвестно', () => {
    const rows = joinCounters(new Map(), new Map());
    expect(rows).toHaveLength(CRON_REGISTRY.length);
    expect(CRON_REGISTRY.length).toBe(66);
    expect(rows.map((r) => r.key)).toEqual(CRON_REGISTRY.map((e) => e.key));
    for (const r of rows) {
      expect(r.d7.read).toBeNull();
      expect(r.d30.read).toBeNull();
    }
  });

  it('без agentId — запуски «нет данных», даже если в журнале есть одноимённый ключ', () => {
    const runs = parseRunRows([{ key: 'evo-judge', ok_7: 9, failed_7: 1, partial_7: 0, ok_30: 20, failed_30: 2, partial_30: 1 }]);
    const row = joinCounters(runs, new Map()).find((r) => r.key === 'evo-judge')!;
    expect(row.instrumented).toBe(false);
    expect(row.d7.runs_ok).toBeNull();
    expect(row.d30.runs_partial).toBeNull();
    expect(formatRuns(row.d7)).toBe('нет данных');
  });

  it('есть agentId и 0 прогонов — ноль; без источника доставки — «нет данных»', () => {
    const instrumented = CRON_REGISTRY.find((e) => e.agentId && !(e.key in DELIVERY_SOURCES) && !(e.key in DELIVERY_UNATTRIBUTED))!;
    const row = joinCounters(new Map(), new Map()).find((r) => r.key === instrumented.key)!;
    expect(row.d7).toEqual(emptyWin());
    expect(formatRuns(row.d7)).toBe('0 / 0 ош.');
    expect(formatMeasured(row.d7.delivered)).toBe('нет данных');
    expect(row.delivery_kind).toBeNull();
  });

  it('журнал запусков не прочитался — запуски null у всех, доставка цела', () => {
    const rows = joinCounters(null, new Map([['smart-notify', { d7: 2, d30: 5 }]]));
    for (const r of rows) expect(r.d7.runs_ok).toBeNull();
    expect(rows.find((r) => r.key === 'smart-notify')!.d30.delivered).toBe(5);
  });

  it('источник упал — null и причина только у этого агента', () => {
    const rows = joinCounters(new Map(), new Map([['engagement', { d7: 1, d30: 3 }]]), new Map([['crm-reminders', '42P01']]));
    const crm = rows.find((r) => r.key === 'crm-reminders')!;
    expect(crm.d7.delivered).toBeNull();
    expect(crm.delivery_note).toMatch(/не найдена/);
    expect(rows.find((r) => r.key === 'engagement')!.d30.delivered).toBe(3);
    expect(rows.find((r) => r.key === 'smart-notify')!.d7.delivered).toBe(0);
  });

  it('Кузьмич route/tip — «нет данных» с пояснением, tour — постов в канал', () => {
    const rows = joinCounters(new Map(), new Map());
    for (const k of ['kuzmich-route', 'kuzmich-tip']) {
      const r = rows.find((x) => x.key === k)!;
      expect(r.d7.delivered).toBeNull();
      expect(r.delivery_note).toMatch(/ручные/);
    }
    const tour = rows.find((x) => x.key === 'kuzmich-tour')!;
    expect(deliveryLabel(tour.delivery_kind)).toBe('постов в канал');
  });
});

describe('readAgentsOutreachCounters — поведение с подменённой БД', () => {
  it('транзакция READ ONLY, SET LOCAL statement_timeout до запросов, COMMIT и release', async () => {
    await readAgentsOutreachCounters();
    const sqls = clientQuery.mock.calls.map((c) => String(c[0]).trim());
    expect(sqls[0]).toBe('BEGIN READ ONLY');
    expect(sqls[1]).toBe(`SET LOCAL statement_timeout = ${COUNTERS_STATEMENT_TIMEOUT_MS}`);
    expect(COUNTERS_STATEMENT_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
    expect(sqls[sqls.length - 1]).toBe('COMMIT');
    // Один запрос запусков + по одному на источник, каждый под точкой сохранения.
    const sourceCalls = sqls.filter((s) => /^SELECT/.test(s));
    expect(sourceCalls).toHaveLength(1 + Object.keys(DELIVERY_SOURCES).length);
    expect(sqls.filter((s) => s.startsWith('SAVEPOINT'))).toHaveLength(sourceCalls.length);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(undefined);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('нет таблицы (42P01) у одного источника — null только у его агента, остальные считаются', async () => {
    fakeDb([
      [/FROM crm_inbox_reminders/, async () => { throw pgError('42P01'); }],
      [/FROM smart_notifications_log/, async () => ({ rows: [{ d7: '2', d30: '9' }] })],
      [/FROM agent_run_history/, async () => ({ rows: [{ key: 'smart-notify', ok_7: 1, failed_7: 0, partial_7: 0, ok_30: 4, failed_30: 1, partial_30: 0 }] })],
    ]);
    const res = await readAgentsOutreachCounters();
    expect(res.items).toHaveLength(66);
    expect(res.unavailable).toEqual([{ source: 'crm-reminders', code: '42P01' }]);
    expect(res.runs_available).toBe(true);
    const crm = res.items.find((r) => r.key === 'crm-reminders')!;
    expect(crm.d7.delivered).toBeNull();
    expect(crm.d30.delivered).toBeNull();
    const sn = res.items.find((r) => r.key === 'smart-notify')!;
    expect(sn.d7.delivered).toBe(2);
    expect(sn.d30.delivered).toBe(9);
    expect(sn.d30.runs_ok).toBe(4);
    expect(res.items.find((r) => r.key === 'checkin-watchdog')!.d7.delivered).toBe(0);
    const sqls = clientQuery.mock.calls.map((c) => String(c[0]).trim());
    expect(sqls).toContain('ROLLBACK TO SAVEPOINT agents_counters_source');
    expect(sqls[sqls.length - 1]).toBe('COMMIT');
  });

  it('таймаут журнала запусков (57014) — запуски null у всех, доставка цела', async () => {
    fakeDb([
      [/FROM agent_run_history/, async () => { throw pgError('57014'); }],
      [/FROM route_registration_notifications/, async () => ({ rows: [{ d7: 1, d30: 2 }] })],
    ]);
    const res = await readAgentsOutreachCounters();
    expect(res.runs_available).toBe(false);
    expect(res.unavailable).toEqual([{ source: 'runs', code: '57014' }]);
    for (const r of res.items) expect(r.d7.runs_ok).toBeNull();
    expect(res.items.find((r) => r.key === 'checkin-watchdog')!.d30.delivered).toBe(2);
  });

  it('соединение умерло (точка сохранения не откатилась) — исключение, ROLLBACK, клиент не возвращается в пул', async () => {
    const dead = pgError('57P01');
    fakeDb([
      [/FROM agent_run_history/, async () => { throw dead; }],
      [/ROLLBACK TO SAVEPOINT/, async () => { throw dead; }],
    ]);
    await expect(readAgentsOutreachCounters()).rejects.toBe(dead);
    const sqls = clientQuery.mock.calls.map((c) => String(c[0]).trim());
    expect(sqls).toContain('ROLLBACK');
    expect(release).toHaveBeenCalledWith(dead);
  });

  it('кэш 5 минут: второй вызов не ходит в БД; fresh — не чаще раза в 30 с', async () => {
    const t0 = 1_000_000;
    const a = await readAgentsOutreachCountersCached({ now: t0 });
    expect(a.cached).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
    const b = await readAgentsOutreachCountersCached({ now: t0 + COUNTERS_CACHE_TTL_MS - 1 });
    expect(b.cached).toBe(true);
    const c = await readAgentsOutreachCountersCached({ now: t0 + COUNTERS_FRESH_MIN_MS - 1, fresh: true });
    expect(c.cached).toBe(true);
    expect(connect).toHaveBeenCalledTimes(1);
    const d = await readAgentsOutreachCountersCached({ now: t0 + COUNTERS_FRESH_MIN_MS, fresh: true });
    expect(d.cached).toBe(false);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(COUNTERS_CACHE_TTL_MS).toBe(300_000);
  });
});

describe('UI панели и роут', () => {
  it('панель: оба окна, подпись по виду, счётчики не в 30-секундном интервале, ошибка видна', () => {
    const ui = SRC('app/hub/admin/volcano/_AgentsClient.tsx');
    expect(ui).toContain('/api/admin/agents/counters');
    expect(ui).toContain('formatMeasured');
    expect(ui).toContain('formatRuns');
    expect(ui).toContain('deliveryLabel(row.delivery_kind)');
    expect(ui).toMatch(/7 дн/);
    expect(ui).toMatch(/30 дн/);
    expect(ui).toContain('Счётчики не прочитаны');
    expect(ui).toContain('delivery_note');
    const interval = ui.match(/setInterval\(([^)]*)\)/)?.[1] ?? '';
    expect(interval).not.toMatch(/Counters/);
    expect(ui).not.toMatch(/openai|anthropic|callGemini|generateText/i);
  });

  it('роут закрыт requireAdmin, только GET, без LLM и записи', () => {
    const src = SRC('app/api/admin/agents/counters/route.ts');
    expect(src).toContain('requireAdmin');
    expect(src).toMatch(/export async function GET/);
    expect(src).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
    expect(src).not.toMatch(/openai|anthropic|callGemini|generateText/i);
    expect(src).not.toMatch(/\b(INSERT|UPDATE |DELETE FROM|ALTER |CREATE )/);
  });

  it('клиентский импорт форматтеров не тянет db-pool в бандл', () => {
    expect(SRC('lib/agents/agents-outreach-counters.ts')).not.toMatch(/db-pool|from 'pg'/);
    expect(SRC('app/hub/admin/volcano/_AgentsClient.tsx')).not.toMatch(/db-pool|agents-outreach-counters-read/);
    expect(SRC('lib/agents/agents-outreach-counters-read.ts')).toMatch(/from '@\/lib\/db-pool'/);
  });
});

describe('GET /api/admin/agents/counters', () => {
  const call = async (qs = '') => {
    const { GET } = await import('@/app/api/admin/agents/counters/route');
    return GET(new NextRequest(`http://x/api/admin/agents/counters${qs}`));
  };

  beforeEach(() => {
    requireAdmin.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('не админ — 403, БД не трогается', async () => {
    requireAdmin.mockResolvedValue(NextResponse.json({ error: 'forbidden' }, { status: 403 }));
    const res = await call();
    expect(res.status).toBe(403);
    expect(connect).not.toHaveBeenCalled();
  });

  it('админ получает 66 строк только с числами; нет одной таблицы — 200 и unavailable', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    fakeDb([[/FROM trip_situation_notices/, async () => { throw pgError('42P01'); }]]);
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.count).toBe(66);
    expect(json.windows).toEqual({ days_short: 7, days_long: 30 });
    expect(json.unavailable).toEqual([{ source: 'trip-reminders', code: '42P01' }]);
    expect(json.items.find((r: { key: string }) => r.key === 'trip-reminders').d7.delivered).toBeNull();
    const dumped = JSON.stringify(json);
    expect(dumped).not.toMatch(/error_msg|metadata|user_id|phone|email|chat_id|recipient_ref|first_name|message_text|pg 42P01/);
  });

  it('БД недоступна — 500 с кодом, без текста ошибки PostgreSQL', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    connect.mockRejectedValueOnce(Object.assign(new Error('password authentication failed for user x'), { code: '28P01' }));
    const res = await call('?fresh=1');
    const json = await res.json();
    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(json.code).toBe('28P01');
    expect(json.items).toBeUndefined();
    expect(JSON.stringify(json)).not.toMatch(/password|authentication/);
  });
});
