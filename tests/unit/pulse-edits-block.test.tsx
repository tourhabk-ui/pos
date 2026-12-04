// @vitest-environment node
/**
 * Блок «Правки: помогло ли» (этап 5) — рендером: что видит администратор при
 * списке правок, при пустом списке и при отказе чтения; ответ роута — вызовом.
 * Запрет: блок не тянет в браузер память «Пульса» и чтение (только типы).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest, NextResponse } from 'next/server';
import type { PulseEdit, PulseEditsBody } from '@/lib/agents/pulse/pulse-edits';

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: async () => (auth.admin ? { userId: 'a-1', role: 'admin' } : NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
}));
const reader = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/agents/pulse/pulse-edits-read', () => ({ readPulseEdits: async () => reader.value }));

import { PulseEditsBlock, editsViewOf } from '@/app/hub/admin/volcano/_PulseEditsSection';

const edit = (over: Partial<PulseEdit>): PulseEdit => ({
  pr: 4100, key: 'tour_seasons', known: true, merged_date: '2026-12-04', after_due: '2026-12-12',
  before: { date: '2026-12-04', primary: 16, guard: 77 }, after: { date: '2026-12-12', primary: 4, guard: 77 },
  verdict: { outcome: 'better', reason: 'down', events: null }, note: null, words: 'число убыло, пара не ухудшилась',
  ...over,
});
const html = (view: Parameters<typeof PulseEditsBlock>[0]['view']) =>
  renderToStaticMarkup(createElement(PulseEditsBlock, { view }));
const tally = { better: 1, not_better: 0, too_early: 1, cannot_check: 0 };

describe('блок «Правки: помогло ли»', () => {
  it('правка с приговором: номер PR ссылкой, подпись строки, числа до и после с датами снимков, счёт', () => {
    const out = html({
      kind: 'ok', lookback_days: 60, tally,
      edits: [
        edit({}),
        edit({
          pr: 4200, key: 'kuzmich', before: { date: '2026-12-08', primary: 10, guard: 100 }, after: null,
          verdict: { outcome: 'too_early', reason: 'after_pending', events: null }, words: 'замер после — 16.12',
        }),
      ],
    });
    expect(out).toContain('href="https://github.com/tourhabk-ui/pos/pull/4100"');
    expect(out).toContain('Туры: заявка на любую дату');
    expect(out).toContain('снимок за 04.12');
    expect(out).toContain('снимок за 12.12');
    expect(out).toContain('туров на витрине: 77');
    expect(out).toContain('>лучше<');
    expect(out).toContain('судить рано');
    expect(out).toContain('замер после — 16.12');
    expect(out).toContain('За 60 дней — лучше: 1 · не лучше: 0 · судить рано: 1 · не смог проверить: 0');
  });

  it('ключ, которого нет в «Пульсе», показан как написан, с причиной и без приговора', () => {
    const out = html({
      kind: 'ok', lookback_days: 60, tally: { better: 0, not_better: 0, too_early: 0, cannot_check: 0 },
      edits: [edit({ key: 'kuzmic', known: false, before: null, after: null, verdict: null, words: 'строка «Пульса» с таким ключом не найдена' })],
    });
    expect(out).toContain('kuzmic');
    expect(out).toContain('не найдена');
    expect(out).not.toContain('ds-badge');
  });

  it('пустой список и отказ чтения — разные слова', () => {
    const empty = html({ kind: 'ok', lookback_days: 60, tally: { better: 0, not_better: 0, too_early: 0, cannot_check: 0 }, edits: [] });
    expect(empty).toContain('ни один влитый PR не назвал строку «Пульса»');
    expect(empty).not.toContain('role="alert"');
    const down = html({ kind: 'down', code: 'github_http_403' });
    expect(down).toContain('role="alert"');
    expect(down).toContain('Правки не прочитаны (github_http_403)');
    expect(down).not.toContain('ни один влитый PR');
  });

  it('состояние из ответа роута: отказ и не тот ответ — «не прочитано», а не пустой список', () => {
    expect(editsViewOf(200, { success: false, error: 'x', code: 'page_full' })).toEqual({ kind: 'down', code: 'page_full' });
    expect(editsViewOf(500, null)).toEqual({ kind: 'down', code: 'HTTP 500' });
    expect(editsViewOf(403, { error: 'Forbidden' } as unknown as PulseEditsBody)).toMatchObject({ kind: 'down' });
    expect(editsViewOf(200, { success: true, measured_at: 'x', lookback_days: 60, edits: [], tally: tally }))
      .toMatchObject({ kind: 'ok', edits: [] });
  });
});

describe('роут /api/admin/agents/pulse/edits', () => {
  beforeEach(() => { auth.admin = true; });
  const call = async () => {
    const { GET } = await import('@/app/api/admin/agents/pulse/edits/route');
    return GET(new NextRequest('http://localhost/api/admin/agents/pulse/edits'));
  };

  it('не администратору — отказ, читатель не спрашивается', async () => {
    auth.admin = false;
    reader.value = { state: 'failed', code: 'не должен читаться' };
    const res = await call();
    expect(res.status).toBe(403);
  });

  it('прочитано — правки и счёт; отказ — success:false с кодом, не пустой список', async () => {
    reader.value = { state: 'read', measured_at: '2026-12-12T01:00:00.000Z', edits: [edit({})], tally };
    const ok = await (await call()).json() as PulseEditsBody;
    expect(ok).toMatchObject({ success: true, lookback_days: 60, tally });
    expect(ok.success && ok.edits).toHaveLength(1);

    reader.value = { state: 'failed', code: 'github_timeout' };
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: false, error: 'Правки не прочитаны', code: 'github_timeout' });
  });
});

describe('блок не тянет серверный код в браузер', () => {
  it('значением импортируются только чистые модули; правило правок — только типами', () => {
    const src = readFileSync(join(process.cwd(), 'app/hub/admin/volcano/_PulseEditsSection.tsx'), 'utf-8');
    expect(src.startsWith("'use client'")).toBe(true);
    const runtime = [...src.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(runtime.length).toBeGreaterThan(0);
    for (const banned of [
      '@/lib/agents/pulse/pulse-edits', '@/lib/agents/pulse/pulse-edits-read', '@/lib/agents/pulse/pulse-memory',
      '@/lib/db-pool', '@/lib/seat-requests/core', '@/lib/agents/evo/github-fetch',
    ]) {
      expect(runtime, banned).not.toContain(banned);
    }
  });
});
