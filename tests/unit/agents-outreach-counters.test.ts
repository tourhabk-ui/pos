// @vitest-environment node
/**
 * Счётчики агентов в «AI и автоматизации» (30.11, владелец: «добавь счетчик»).
 * Сторож держит: 58 строк реестра; ноль ≠ «нет данных»; доставка только из
 * таблиц с меткой времени; прочтение везде неизвестно; SQL один, с группировкой,
 * без ПД; роут только админу и только читает; панель показывает 7 и 30 дней.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

const requireAdmin = vi.fn();
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
}));

import { NextRequest, NextResponse } from 'next/server';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import {
  COUNTERS_SQL,
  DELIVERY_SOURCES,
  WINDOW_LONG_DAYS,
  WINDOW_SHORT_DAYS,
  formatMeasured,
  formatRuns,
  joinCounters,
  splitCounterRows,
  type WindowCounts,
} from '@/lib/agents/agents-outreach-counters';
import { readAgentsOutreachCounters } from '@/lib/agents/agents-outreach-counters-read';

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

const DELIVERY_KEYS = [
  'crm-reminders',
  'engagement',
  'kuzmich-route',
  'kuzmich-tip',
  'kuzmich-tour',
  'smart-notify',
  'tour-review-request',
  'trip-reminders',
] as const;

const emptyWin = (over: Partial<WindowCounts> = {}): WindowCounts => ({
  runs_ok: 0, runs_failed: 0, runs_partial: 0, delivered: null, read: null, ...over,
});

describe('окна и карта доставки', () => {
  it('окна — 7 и 30 дней, SQL считает оба одним запросом с GROUP BY', () => {
    expect(WINDOW_SHORT_DAYS).toBe(7);
    expect(WINDOW_LONG_DAYS).toBe(30);
    expect(COUNTERS_SQL).toMatch(/INTERVAL '7 days'/);
    expect(COUNTERS_SQL).toMatch(/INTERVAL '30 days'/);
    expect(COUNTERS_SQL).toMatch(/GROUP BY agent_id/);
    expect(COUNTERS_SQL).toMatch(/GROUP BY key/);
    expect(COUNTERS_SQL).toMatch(/UNION ALL/);
    expect(COUNTERS_SQL.trim().endsWith(';')).toBe(false);
  });

  it('в карте ровно восемь ключей, и все они есть в реестре', () => {
    expect(Object.keys(DELIVERY_SOURCES).sort()).toEqual([...DELIVERY_KEYS]);
    const keys = new Set(CRON_REGISTRY.map((e) => e.key));
    for (const k of DELIVERY_KEYS) expect(keys.has(k)).toBe(true);
  });

  it('SQL не выдумывает доставку у агентов без таблицы с временем', () => {
    expect(COUNTERS_SQL).not.toMatch(/reminder_sent_24h|tourist_documents|notification_log|tg_channel_own_posts|agent_request_notify|delivered_count|operator_notification_reads/);
    expect(COUNTERS_SQL).not.toMatch(/'tour-reminder'|'scout-digest'|'document-expiry'|'agent-request-notify'|'kuzmich-daily'/);
  });

  it('доставка Кузьмича — только успешные типы, без rejected/failed/fallback и без tour_channel_post', () => {
    expect(COUNTERS_SQL).toMatch(/action_type IN \('kuzmich_post', 'kuzmich_tour_post', 'kuzmich_tip', 'kuzmich_safety_post'\)/);
    expect(COUNTERS_SQL).not.toMatch(/kuzmich_post_rejected|kuzmich_post_failed|kuzmich_tour_fallback|kuzmich_tip_fallback|tour_channel_post/);
  });

  it('crm-reminders считает только ушедшие каналы; engagement — только pushed_at', () => {
    expect(COUNTERS_SQL).toMatch(/channel IN \('max', 'telegram_stub'\)/);
    expect(COUNTERS_SQL).not.toMatch(/'unreachable'/);
    expect(COUNTERS_SQL).toMatch(/FROM kuzmich_engagement_signals\s+WHERE pushed_at IS NOT NULL/);
    expect(COUNTERS_SQL).toMatch(/FROM trip_situation_notices\s+WHERE outcome = 'sent'/);
  });

  it('в выборке нет персональных полей, запрос только читает', () => {
    expect(COUNTERS_SQL).not.toMatch(/user_id|tourist_id|phone|email|recipient_ref|metadata|error_msg|message_text|chat_id|first_name|payload|body_text/);
    expect(COUNTERS_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/);
  });
});

describe('joinCounters', () => {
  it('ровно по одной строке на запись реестра, порядок сохранён, прочтение везде неизвестно', () => {
    const rows = joinCounters(new Map(), new Map());
    expect(rows).toHaveLength(CRON_REGISTRY.length);
    expect(CRON_REGISTRY.length).toBe(58);
    expect(rows.map((r) => r.key)).toEqual(CRON_REGISTRY.map((e) => e.key));
    for (const r of rows) {
      expect(r.d7.read).toBeNull();
      expect(r.d30.read).toBeNull();
      expect(formatMeasured(r.d7.read)).toBe('нет данных');
    }
  });

  it('без agentId — запуски «нет данных», даже если в журнале вдруг есть одноимённый ключ', () => {
    const evoJudge = CRON_REGISTRY.find((e) => e.key === 'evo-judge')!;
    expect(evoJudge.agentId).toBeNull();
    const runs = new Map([['evo-judge', {
      key: 'evo-judge', ok_7: 9, failed_7: 1, partial_7: 0, ok_30: 20, failed_30: 2, partial_30: 1,
    }]]);
    const row = joinCounters(runs, new Map()).find((r) => r.key === 'evo-judge')!;
    expect(row.instrumented).toBe(false);
    expect(row.d7.runs_ok).toBeNull();
    expect(row.d7.runs_failed).toBeNull();
    expect(row.d30.runs_partial).toBeNull();
    expect(row.d7.delivered).toBeNull();
    expect(formatMeasured(row.d7.runs_ok)).toBe('нет данных');
    expect(formatRuns(row.d7)).toBe('нет данных');
  });

  it('есть agentId и 0 прогонов — ноль, не «нет данных»; без таблицы доставки — доставлено неизвестно', () => {
    const instrumented = CRON_REGISTRY.find((e) => e.agentId && !(e.key in DELIVERY_SOURCES))!;
    const row = joinCounters(new Map(), new Map()).find((r) => r.key === instrumented.key)!;
    expect(row.d7).toEqual(emptyWin());
    expect(row.d30).toEqual(emptyWin());
    expect(formatMeasured(row.d7.runs_ok)).toBe('0');
    expect(formatMeasured(row.d7.delivered)).toBe('нет данных');
    expect(formatRuns(row.d7)).toBe('0 / 0 ош.');
  });

  it('агент с таблицей доставки и пустой выборкой — доставлено 0, прочитано всё равно неизвестно', () => {
    const row = joinCounters(new Map(), new Map()).find((r) => r.key === 'smart-notify')!;
    expect(row.delivery_source).toBe('smart_notifications_log.created_at');
    expect(row.d7.delivered).toBe(0);
    expect(row.d30.delivered).toBe(0);
    expect(row.d7.read).toBeNull();
  });

  it('сводит числа журнала и доставки по окнам; частичный не смешивается с ошибкой', () => {
    const e = CRON_REGISTRY.find((x) => x.key === 'smart-notify')!;
    const runs = new Map([[e.agentId!, {
      key: e.agentId!, ok_7: 3, failed_7: 1, partial_7: 2, ok_30: 10, failed_30: 4, partial_30: 1,
    }]]);
    const delivered = new Map([['smart-notify', { key: 'smart-notify', delivered_7: 5, delivered_30: 12 }]]);
    const row = joinCounters(runs, delivered).find((r) => r.key === 'smart-notify')!;
    expect(row.d7).toEqual({ runs_ok: 3, runs_failed: 1, runs_partial: 2, delivered: 5, read: null });
    expect(row.d30).toEqual({ runs_ok: 10, runs_failed: 4, runs_partial: 1, delivered: 12, read: null });
    expect(formatRuns(row.d7)).toBe('3 / 1 ош. / 2 част.');
    expect(formatRuns(row.d30)).toBe('10 / 4 ош. / 1 част.');
  });

  it('доставка чужого ключа в строки реестра не попадает', () => {
    const delivered = new Map([['ghost', { key: 'ghost', delivered_7: 99, delivered_30: 99 }]]);
    const rows = joinCounters(new Map(), delivered);
    expect(rows.find((r) => r.key === 'ghost')).toBeUndefined();
    expect(rows.every((r) => r.d7.delivered === null || r.d7.delivered === 0)).toBe(true);
  });
});

describe('splitCounterRows', () => {
  it('раскладывает kind runs и delivered, неизвестный kind игнорирует, числа из строк', () => {
    const { runs, delivered } = splitCounterRows([
      { kind: 'runs', key: 'a', ok_7: '1', failed_7: '0', partial_7: 2, ok_30: 3, failed_30: 4, partial_30: 5, delivered_7: null, delivered_30: null },
      { kind: 'delivered', key: 'smart-notify', ok_7: null, failed_7: null, partial_7: null, ok_30: null, failed_30: null, partial_30: null, delivered_7: '7', delivered_30: '30' },
      { kind: 'nope' as 'runs', key: 'x', ok_7: 1, failed_7: 0, partial_7: 0, ok_30: 1, failed_30: 0, partial_30: 0, delivered_7: 1, delivered_30: 1 },
    ]);
    expect(runs.get('a')).toEqual({ key: 'a', ok_7: 1, failed_7: 0, partial_7: 2, ok_30: 3, failed_30: 4, partial_30: 5 });
    expect(delivered.get('smart-notify')).toEqual({ key: 'smart-notify', delivered_7: 7, delivered_30: 30 });
    expect(runs.has('x')).toBe(false);
    expect(delivered.has('x')).toBe(false);
  });
});

describe('readAgentsOutreachCounters', () => {
  beforeEach(() => { query.mockReset(); });

  it('один запрос и сводка на 58 строк', async () => {
    const sn = CRON_REGISTRY.find((e) => e.key === 'smart-notify')!;
    query.mockResolvedValue({
      rows: [
        { kind: 'runs', key: sn.agentId, ok_7: 2, failed_7: 0, partial_7: 0, ok_30: 8, failed_30: 1, partial_30: 0, delivered_7: null, delivered_30: null },
        { kind: 'delivered', key: 'smart-notify', ok_7: null, failed_7: null, partial_7: null, ok_30: null, failed_30: null, partial_30: null, delivered_7: 4, delivered_30: 11 },
      ],
    });
    const rows = await readAgentsOutreachCounters();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toBe(COUNTERS_SQL);
    expect(rows).toHaveLength(58);
    const row = rows.find((r) => r.key === 'smart-notify')!;
    expect(row.d7.runs_ok).toBe(2);
    expect(row.d30.delivered).toBe(11);
  });
});

describe('UI панели и роут', () => {
  it('панель тянет счётчики и показывает оба окна и «нет данных» палитрой Booking', () => {
    const ui = SRC('app/hub/admin/volcano/_AgentsClient.tsx');
    expect(ui).toContain('/api/admin/agents/counters');
    expect(ui).toContain('formatMeasured');
    expect(ui).toContain('formatRuns');
    expect(ui).toMatch(/7 дн/);
    expect(ui).toMatch(/30 дн/);
    expect(ui).toContain('нет данных');
    expect(ui).toMatch(/var\(--text-muted\)/);
    expect(ui).not.toMatch(/openai|anthropic|callGemini|generateText/i);
  });

  it('роут закрыт requireAdmin, только GET, только чтение, 500 при ошибке БД, без LLM', () => {
    const src = SRC('app/api/admin/agents/counters/route.ts');
    expect(src).toContain('requireAdmin');
    expect(src).toMatch(/export async function GET/);
    expect(src).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
    expect(src).toContain('readAgentsOutreachCounters');
    expect(src).toMatch(/status: 500/);
    expect(src).not.toMatch(/openai|anthropic|callGemini|generateText/i);
    expect(src).not.toMatch(/\b(INSERT|UPDATE |DELETE FROM|ALTER |CREATE )/);
  });

  it('библиотека не вызывает модель', () => {
    const src = SRC('lib/agents/agents-outreach-counters.ts');
    expect(src).not.toMatch(/openai|anthropic|callGemini|generateText|@\/lib\/ai\//i);
    expect(src).not.toMatch(/\b(INSERT|UPDATE |DELETE FROM|ALTER |CREATE )/);
  });

  it('клиентский импорт форматтеров не тянет db-pool в бандл', () => {
    expect(SRC('lib/agents/agents-outreach-counters.ts')).not.toMatch(/db-pool/);
    expect(SRC('app/hub/admin/volcano/_AgentsClient.tsx')).not.toMatch(/db-pool|agents-outreach-counters-read/);
    expect(SRC('lib/agents/agents-outreach-counters-read.ts')).toMatch(/from '@\/lib\/db-pool'/);
    expect(SRC('app/api/admin/agents/counters/route.ts')).toContain('agents-outreach-counters-read');
  });
});

describe('GET /api/admin/agents/counters', () => {
  const call = async () => {
    const { GET } = await import('@/app/api/admin/agents/counters/route');
    return GET(new NextRequest('http://x/api/admin/agents/counters'));
  };

  beforeEach(() => {
    query.mockReset();
    requireAdmin.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('не админ — 403, журнал не читается', async () => {
    requireAdmin.mockResolvedValue(NextResponse.json({ error: 'forbidden' }, { status: 403 }));
    const res = await call();
    expect(res.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it('админ получает 58 строк только с числами, без текста прогонов', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    query.mockResolvedValue({ rows: [] });
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.count).toBe(58);
    expect(json.windows).toEqual({ days_short: 7, days_long: 30 });
    expect(json.items).toHaveLength(58);
    expect(query).toHaveBeenCalledTimes(1);
    const dumped = JSON.stringify(json);
    expect(dumped).not.toMatch(/error_msg|metadata|user_id|phone|email|chat_id|recipient_ref|first_name|message_text/);
    for (const item of json.items) {
      expect(item.d7.read).toBeNull();
      expect(item).not.toHaveProperty('user');
    }
  });

  it('журнал не прочитался — 500 с названной причиной, а не нули', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    query.mockRejectedValue(Object.assign(new Error('connection reset'), { code: '57P01' }));
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(json.error).toBe('connection reset');
    expect(json.items).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('счётчики не прочитаны'),
      '57P01',
      'connection reset',
    );
  });
});
