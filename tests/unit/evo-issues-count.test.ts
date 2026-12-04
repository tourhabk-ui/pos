/**
 * Настоящее число очереди Evo (задание 2026-11-29-evo-queue-stale-cleanup, раздел 5).
 *
 * Владелец видел «Проблемы (100)», а 100 — это LIMIT запроса. Роут
 * судится вызовом с подменённым пулом, свёртка и подписи — на данных.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const requireAdminMock = vi.fn();
const queryMock = vi.fn();
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: (...a: unknown[]) => requireAdminMock(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));

import { GET } from '@/app/api/admin/evo/issues/route';
import {
  foldIssueCounts, issuesTabSuffix, issuesSummaryLine, issuesEmptyText, countsWithout,
  type EvoIssueCounts,
} from '@/lib/agents/evo/issues-count';

const issueRows = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `i${i}`, category: 'bug', severity: 'low', file_path: null, title: 't', description: null,
  suggestion: null, status: 'open', created_at: '2026-10-01T00:00:00Z',
}));
const COUNT_ROWS = [
  { severity: 'critical', status: 'open', n: 3 },
  { severity: 'high', status: 'suggested', n: 12 },
  { severity: 'medium', status: 'open', n: 40 },
  { severity: 'low', status: 'open', n: 380 },
  { severity: 'blocker', status: 'open', n: 2 },
];

/** Ответ пула по тексту запроса: список, журнал фиксов, агрегат. */
function poolAnswers(opts: { issues: number; counts: unknown[] | Error }) {
  queryMock.mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)/.test(sql)) {
      if (opts.counts instanceof Error) throw opts.counts;
      return { rows: opts.counts };
    }
    if (/FROM evo_evolution_log/.test(sql)) return { rows: [] };
    return { rows: issueRows(opts.issues) };
  });
}

async function get() {
  const res = await GET(new NextRequest('https://vedarai.ru/api/admin/evo/issues'));
  return { status: res.status, body: await res.json() as { issues: unknown[]; counts?: EvoIssueCounts } };
}

beforeEach(() => {
  requireAdminMock.mockReset().mockResolvedValue({ id: 'admin' });
  queryMock.mockReset();
});

describe('роут отдаёт настоящее число', () => {
  it('total из агрегата, а не длина списка', async () => {
    poolAnswers({ issues: 100, counts: COUNT_ROWS });
    const { body } = await get();
    expect(body.issues).toHaveLength(100);
    expect(body.counts).toEqual({
      total: 437, open: 425, suggested: 12, shown: 100, limit: 100,
      by_severity: { critical: 3, high: 12, medium: 40, low: 380, other: 2 },
    });
  });

  it('сумма by_severity равна total', async () => {
    poolAnswers({ issues: 100, counts: COUNT_ROWS });
    const c = (await get()).body.counts!;
    const by = c.by_severity!;
    expect(by.critical + by.high + by.medium + by.low + by.other).toBe(c.total);
  });

  it('счёт упал — total null, список отдан, отказ назван', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    poolAnswers({ issues: 7, counts: Object.assign(new Error('timeout'), { code: '57014' }) });
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.issues).toHaveLength(7);
    expect(body.counts).toEqual({ total: null, open: null, suggested: null, shown: 7, limit: 100, by_severity: null });
    expect(err.mock.calls.some((c) => String(c[0]).includes('[admin-evo-issues] счёт очереди'))).toBe(true);
    err.mockRestore();
  });

  it('не администратор — отказ, как раньше', async () => {
    requireAdminMock.mockResolvedValue(NextResponse.json({ error: 'нет' }, { status: 403 }));
    const { status } = await get();
    expect(status).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('потолок один: ISSUES_LIMIT и в SQL, и в ответе', async () => {
    poolAnswers({ issues: 1, counts: [] });
    await get();
    const listCall = queryMock.mock.calls.find((c) => /FROM evo_growth_issues\s+WHERE status IN/.test(String(c[0])) && !/COUNT/.test(String(c[0])));
    expect(String(listCall?.[0])).toMatch(/LIMIT \$1/);
    expect(listCall?.[1]).toEqual([100]);
    const src = readFileSync(join(process.cwd(), 'app/api/admin/evo/issues/route.ts'), 'utf-8');
    expect(src).toMatch(/const ISSUES_LIMIT = 100;/);
    expect(src).toMatch(/\[ISSUES_LIMIT\]/);
    expect(src).toMatch(/foldIssueCounts\([^)]*ISSUES_LIMIT\)/);
  });
});

describe('свёртка и подписи', () => {
  const known = (total: number, shown: number): EvoIssueCounts => ({
    ...foldIssueCounts([{ severity: 'low', status: 'open', n: total }], shown, 100),
  });

  it('пустой агрегат — ноль, не null', () => {
    expect(foldIssueCounts([], 0, 100).total).toBe(0);
  });

  it('вкладка: «100 из 437», «(N)», без скобок при нуле', () => {
    expect(issuesTabSuffix({ loading: false, shown: 100, counts: known(437, 100) })).toBe('(100 из 437)');
    expect(issuesTabSuffix({ loading: false, shown: 12, counts: known(12, 12) })).toBe('(12)');
    expect(issuesTabSuffix({ loading: false, shown: 0, counts: known(0, 0) })).toBe('');
  });

  it('вкладка: счёт недоступен — с N и без, счётчик не скрыт', () => {
    const none = foldIssueCounts(null, 5, 100);
    expect(issuesTabSuffix({ loading: false, shown: 5, counts: none })).toBe('(5, счёт недоступен)');
    expect(issuesTabSuffix({ loading: false, shown: 0, counts: none })).toBe('(счёт недоступен)');
    expect(issuesTabSuffix({ loading: false, shown: 0, counts: undefined })).toBe('(счёт недоступен)');
  });

  it('пока грузится — ни числа, ни «счёт недоступен»', () => {
    expect(issuesTabSuffix({ loading: true, shown: 0, counts: undefined })).toBe('');
    expect(issuesTabSuffix({ loading: true, shown: 100, counts: known(437, 100) })).toBe('');
  });

  it('строка разбивки: порядок выборки и severity, other только если больше 0', () => {
    const c = foldIssueCounts(COUNT_ROWS, 100, 100);
    expect(issuesSummaryLine(c, 100)).toBe(
      'Показаны самые тяжёлые 100 из 437: сначала severity, внутри — старые первыми. critical 3, high 12, medium 40, low 380, прочие 2.',
    );
    expect(issuesSummaryLine(known(12, 12), 12)).toBe(
      'Показаны все 12: сначала severity, внутри — старые первыми. critical 0, high 0, medium 0, low 12.',
    );
    expect(issuesSummaryLine(foldIssueCounts(null, 5, 100), 5)).toBeNull();
    expect(issuesSummaryLine(known(0, 0), 0)).toBeNull();
  });

  it('«всё чисто» — только при total 0', () => {
    expect(issuesEmptyText(known(0, 0))).toBe('Нет открытых проблем — всё чисто.');
    expect(issuesEmptyText(foldIssueCounts(null, 0, 100))).toBe('Счёт недоступен.');
    expect(issuesEmptyText(undefined)).toBe('Счёт недоступен.');
    expect(issuesEmptyText(known(337, 0))).not.toMatch(/всё чисто/);
  });

  it('строка ушла из очереди — меняются total, статус и severity', () => {
    const c = foldIssueCounts(COUNT_ROWS, 100, 100);
    const next = countsWithout(c, { status: 'suggested', severity: 'high' })!;
    expect(next).toMatchObject({ total: 436, open: 425, suggested: 11, shown: 99 });
    expect(next.by_severity).toEqual({ critical: 3, high: 11, medium: 40, low: 380, other: 2 });
    const other = countsWithout(c, { status: 'open', severity: 'blocker' })!;
    expect(other).toMatchObject({ total: 436, open: 424, suggested: 12 });
    expect(other.by_severity?.other).toBe(1);
    const none = countsWithout(foldIssueCounts(null, 3, 100), { status: 'open', severity: 'low' })!;
    expect(none.total).toBeNull();
  });
});
