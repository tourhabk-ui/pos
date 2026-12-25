// @vitest-environment node
/**
 * Перепись MCP #4292: воронка до заявки, пары соседних инструментов, отказы
 * «заявка не того вида» и накопление суточного итога черновиков при уборке.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { WRONG_TOOL_ERROR_CODES, buildFunnelSummary } from '@/lib/mcp/census-wrong-tool';
import {
  SWEEP_PENDING_SQL,
  ROLLUP_PENDING_DAILY_SQL,
  sweepPendingRequests,
} from '@/lib/mcp/pending-request';
import { RECORD_FUNNEL_SQL } from '@/lib/funnel/record';

const h = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...args: unknown[]) => h.query(...args) },
}));

describe('воронка MCP (#4292): форматирование и пустой журнал', () => {
  it('пустой журнал — честные нули с пометкой «вызовов не было» (§4.0)', () => {
    const f = buildFunnelSummary({
      caller_days: 0,
      write_caller_days: 0,
      write_with_args_caller_days: 0,
      drafts_created: 0,
      drafts_opened: 0,
      drafts_sent: 0,
      drafts_expired: 0,
    }, 0);
    expect(f.empty).toBe(true);
    expect(f.status).toBe('вызовов не было');
    expect(f.summary).toContain('вызовов не было');
  });

  it('непустой журнал — одна строка с абсолютными числами и долями', () => {
    const f = buildFunnelSummary({
      caller_days: 10,
      write_caller_days: 4,
      write_with_args_caller_days: 3,
      drafts_created: 4,
      drafts_opened: 3,
      drafts_sent: 2,
      drafts_expired: 1,
    }, 25);
    expect(f.empty).toBe(false);
    expect(f.status).toBe('ok');
    expect(f.summary).toBe('клиенты 10 → пишущие 4 (40%) → с данными 3 → черновик 4 → открыто 3 (75%) → отправлено 2 (50%) (истекло 1)');
  });

  it('пустые вызовы заявок видны отдельным шагом: «пишущие 8 → с данными 0» (перепись 22.12)', () => {
    const f = buildFunnelSummary({
      caller_days: 95,
      write_caller_days: 8,
      write_with_args_caller_days: 0,
      drafts_created: 0,
      drafts_opened: 0,
      drafts_sent: 0,
      drafts_expired: 0,
    }, 655);
    expect(f.summary).toBe('клиенты 95 → пишущие 8 (8%) → с данными 0 → черновик 0 → открыто 0 → отправлено 0 (истекло 0)');
    expect(f.write_with_args_caller_days).toBe(0);
  });

  it('список кодов «заявка не того вида» покрывает тур, жильё и чартер', () => {
    expect(WRONG_TOOL_ERROR_CODES).toContain('invalid_args:tour');
    expect(WRONG_TOOL_ERROR_CODES).toContain('tour_not_found');
    expect(WRONG_TOOL_ERROR_CODES).toContain('tour_ambiguous');
    expect(WRONG_TOOL_ERROR_CODES).toContain('stay_other_path');
  });
});

describe('уборка черновиков (#4292): накопление суточного счёта в mcp_pending_daily', () => {
  it('агрегирует удалённые строки по (day, tool, via, is_self) после записи agent_draft_expired', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const q = vi.fn(async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (sql === SWEEP_PENDING_SQL) {
        return {
          rows: [
            { tool: 'create_booking_request', via: 'mcp', is_self: false, day: '2026-12-19', opened: true, sent: true, expired: false },
            { tool: 'create_booking_request', via: 'mcp', is_self: false, day: '2026-12-19', opened: true, sent: false, expired: true },
            { tool: 'create_booking_request', via: 'mcp', is_self: false, day: '2026-12-19', opened: false, sent: false, expired: true },
            { tool: 'create_lead', via: 'a2a', is_self: true, day: '2026-12-20', opened: false, sent: false, expired: true },
          ],
        };
      }
      return { rows: [] };
    });

    const removed = await sweepPendingRequests(q);
    expect(removed).toBe(4);
    expect(calls[0]!.sql).toBe(SWEEP_PENDING_SQL);
    expect(calls[1]!.sql).toBe(RECORD_FUNNEL_SQL);

    const rollups = calls.filter((c) => c.sql === ROLLUP_PENDING_DAILY_SQL);
    expect(rollups).toHaveLength(2);
    expect(rollups[0]!.params).toEqual(['2026-12-19', 'create_booking_request', 'mcp', false, 3, 2, 1, 2]);
    expect(rollups[1]!.params).toEqual(['2026-12-20', 'create_lead', 'a2a', true, 1, 0, 0, 1]);
  });
});

describe('GET /api/cron/mcp-census (#4292): пустой журнал и новые разделы', () => {
  beforeEach(() => {
    h.query.mockReset();
    vi.stubEnv('CRON_SECRET', 'census-4292-secret');
  });

  it('на пустом журнале возвращает нули с пометкой «вызовов не было», ok: true', async () => {
    h.query.mockImplementation(async (sql: string) => {
      if (/AS self_since/.test(sql)) {
        return { rows: [{ self_since: null, code_since: null, refused_since: null, rows_total: '0', rows_without_code: '0' }] };
      }
      if (/AS write_caller_days/.test(sql)) {
        return { rows: [{ caller_days: '0', write_caller_days: '0', write_with_args_caller_days: '0', external_calls: '0' }] };
      }
      if (/AS place_info_and_guardian/.test(sql)) {
        return { rows: [{ place_info_and_guardian: '0', safety_and_volcano: '0', consecutive_two_writes: '0' }] };
      }
      return { rows: [] };
    });

    const { GET } = await import('@/app/api/cron/mcp-census/route');
    const res = await GET(new NextRequest('https://vedarai.ru/api/cron/mcp-census?days=30', {
      headers: { authorization: 'Bearer census-4292-secret' },
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.failed_measures).toEqual([]);
    expect(body.funnel).toMatchObject({
      empty: true,
      status: 'вызовов не было',
      caller_days: 0,
      write_caller_days: 0,
      drafts_created: 0,
      drafts_opened: 0,
      drafts_sent: 0,
      drafts_expired: 0,
    });
    expect(body.pending_by_tool).toEqual([]);
    expect(body.neighbor_pairs).toEqual({
      place_info_and_guardian: 0,
      safety_and_volcano: 0,
      consecutive_two_writes: 0,
    });
    expect(body.wrong_tool_refusals).toEqual({ total: 0, by_code: [] });
  });
});
