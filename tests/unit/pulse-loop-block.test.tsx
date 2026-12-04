// @vitest-environment jsdom
/**
 * Блок «Петля самоулучшения» в карточке «Пульса» (слово владельца 04.12 «мне
 * важно чтоб пульс показывал rsi») — рендером: что видит администратор при
 * разорванной, замкнутой и непрочитанной петле; число самоулучшений и его
 * отказ; ответ роута — вызовом; счёт самоулучшений — вызовом на правках.
 * Запрет: блок не тянет в браузер чтение, память и пул.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, cleanup, within } from '@testing-library/react';
import { NextRequest, NextResponse } from 'next/server';

const auth = vi.hoisted(() => ({ admin: true }));
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: async () => (auth.admin ? { userId: 'a-1', role: 'admin' } : NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
}));
const reader = vi.hoisted(() => ({ value: null as unknown, throws: false }));
vi.mock('@/lib/agents/pulse/pulse-loop-read', () => ({
  readPulseLoopFull: async () => {
    if (reader.throws) throw new Error('сломан расчёт');
    return reader.value;
  },
}));

import PulseLoopSection, { LOOP_URL, PulseLoopBlock, loopViewOf, type LoopView } from '@/app/hub/admin/volcano/_PulseLoopSection';
import { judgeLoop, loopHeadline, type LoopInput, type PulseLoopBody } from '@/lib/agents/pulse/pulse-loop';
import { selfImprovementsOf, type PulseEdit } from '@/lib/agents/pulse/pulse-edits';

const loopOf = (over: Partial<LoopInput> = {}) => judgeLoop({
  today: '2026-12-05', last_snapshot: { date: '2026-12-05' }, triage_days: { n: 0 }, hand_days: { n: 0 },
  hand_failed: { n: 0 }, gate: { streak: 0, read: 30 }, edits: { claimed: 3 }, ...over,
});
/** Поломки 04.12: ночной разбор и рука стоят, проверка зон не запускается. */
const BROKEN = loopOf({ triage_days: { n: 17 }, hand_days: { n: 14 }, hand_failed: { n: 2 }, gate: { streak: 30, read: 30 } });
const NONE = { claimed: 0, judged: 0, better: 0, pending: 0 };
const SELF = { window_days: 60, claimed: 3, judged: 0, better: 0, pending: 3, hand: NONE };
const show = (view: LoopView) => {
  render(React.createElement(PulseLoopBlock, { view }));
  return screen.getByRole('region', { name: 'Петля самоулучшения' });
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('блок «Петля самоулучшения»', () => {
  it('разорванная петля: фраза тревогой, пять шагов по порядку, у каждого исход и причина', () => {
    const block = show({ kind: 'ok', loop: BROKEN, self: SELF });
    expect(within(block).getByRole('alert').textContent).toBe('Петля разорвана на шагах 2, 3, 4');
    const steps = within(block).getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(steps).toHaveLength(5);
    expect(steps[0]).toMatch(/^1\. Видит.*жив.*последний снимок «Пульса» — за 05\.12/);
    expect(steps[1]).toMatch(/^2\. Заводит дело.*разорван.*ночной разбор задач без успешного запуска 17 дн\./);
    expect(steps[2]).toMatch(/^3\. Берёт рука.*разорван.*у руки нет успешного запуска 14 дн\., отказов за 7 дней: 2/);
    expect(steps[3]).toMatch(/^4\. Правка под замком.*разорван.*проверка защищённых зон не запускается/);
    expect(steps[4]).toMatch(/^5\. Приговор.*жив/);
  });

  it('главное число — правки с приговором «лучше» у всех авторов; рядом — сколько судить рано и сколько от руки', () => {
    const block = show({
      kind: 'ok', loop: BROKEN,
      self: { window_days: 60, claimed: 9, judged: 6, better: 4, pending: 2, hand: { claimed: 3, judged: 2, better: 1, pending: 1 } },
    });
    expect(block.textContent).toContain('4 — правок с приговором «лучше» за 60 дней, из 6 с вынесенным приговором');
    expect(block.textContent).toContain('Правок с заявкой: 9 · судить рано: 2 · написала рука: 3 (лучше: 1)');
  });

  it('рука выключена — число не ноль: считаются правки сессий и людей', () => {
    const block = show({
      kind: 'ok', loop: BROKEN,
      self: { window_days: 60, claimed: 5, judged: 3, better: 2, pending: 2, hand: NONE },
    });
    expect(block.textContent).toContain('2 — правок с приговором «лучше» за 60 дней, из 3 с вынесенным приговором');
    expect(block.textContent).toContain('написала рука: 0 (лучше: 0)');
  });

  it('ни одна правка не назвала строку — так и сказано, а не «0 из 0»', () => {
    const block = show({ kind: 'ok', loop: BROKEN, self: { window_days: 60, ...NONE, hand: NONE } });
    expect(block.textContent).toContain('За 60 дней ни одна влитая правка не назвала строку «Пульса» — судить не о чем.');
    expect(block.textContent).not.toContain('с вынесенным приговором');
  });

  it('замкнутая петля — фраза статусом, а не тревогой', () => {
    const block = show({ kind: 'ok', loop: loopOf(), self: SELF });
    expect(within(block).queryByRole('alert')).toBeNull();
    expect(within(block).getByRole('status').textContent).toBe('Петля замкнута: все шаги живы (5 из 5)');
  });

  it('шаг не прочитан — «не прочитана на шаге N» тревогой, у шага исход «не прочитан» с кодом', () => {
    const block = show({ kind: 'ok', loop: loopOf({ gate: { code: 'github_http_403' } }), self: SELF });
    expect(within(block).getByRole('alert').textContent).toBe('Петля не прочитана на шаге 4');
    expect(within(block).getAllByRole('listitem')[3].textContent).toMatch(/не прочитан.*github_http_403/);
  });

  it('счёт самоулучшений не прочитан — сказано «не ноль», числа нет; шаги показаны', () => {
    const block = show({ kind: 'ok', loop: loopOf({ edits: { code: 'github_http_403' } }), self: { code: 'github_http_403' } });
    expect(block.textContent).toContain('Правки не посчитаны: приговор по правкам не прочитан (github_http_403). Это не ноль.');
    expect(block.textContent).not.toContain('с вынесенным приговором');
    expect(within(block).getAllByRole('listitem')).toHaveLength(5);
  });

  it('отказ чтения целиком — «не прочитана» с кодом, не «замкнута» и без шагов', () => {
    const block = show({ kind: 'down', code: 'HTTP 502' });
    expect(within(block).getByRole('alert').textContent).toBe('Петля не прочитана (HTTP 502). Это не «петля замкнута».');
    expect(within(block).queryAllByRole('listitem')).toHaveLength(0);
    expect(block.textContent).not.toContain('Петля замкнута:');
  });

  it('пока грузится — ни фразы, ни числа', () => {
    const block = show({ kind: 'loading' });
    expect(block.textContent).toContain('Петля загружается…');
    expect(within(block).queryByRole('alert')).toBeNull();
    expect(within(block).queryByRole('status')).toBeNull();
  });
});

describe('фраза о петле', () => {
  it('один шаг и несколько; непрочитанное рядом с разрывом тоже названо', () => {
    expect(loopHeadline(loopOf({ hand_days: { n: 14 } })).text).toBe('Петля разорвана на шаге 3');
    expect(loopHeadline(loopOf({ hand_days: { n: 14 }, gate: { code: 'x' }, edits: { code: 'y' } }))).toEqual({
      tone: 'broken', text: 'Петля разорвана на шаге 3; не прочитано на шагах 4, 5',
    });
    expect(loopHeadline(loopOf({ gate: { code: 'x' } })).tone).toBe('unknown');
    expect(loopHeadline(loopOf()).tone).toBe('closed');
  });
});

describe('ответ роута → состояние блока', () => {
  const ok: PulseLoopBody = { success: true, measured_at: '2026-12-04T21:00:00.000Z', loop: BROKEN, self: SELF };

  it('успех — шаги и счёт; отказ — код; не тот ответ — «не прочитана», а не «замкнута»', () => {
    expect(loopViewOf(200, ok)).toEqual({ kind: 'ok', loop: BROKEN, self: SELF });
    expect(loopViewOf(200, { success: false, error: 'Петля не прочитана', code: 'compute_error' })).toEqual({ kind: 'down', code: 'compute_error' });
    expect(loopViewOf(502, null)).toEqual({ kind: 'down', code: 'HTTP 502' });
    expect(loopViewOf(500, ok)).toEqual({ kind: 'down', code: 'HTTP 500' });
    // Ответ другого роута с success: true — без шагов петли.
    expect(loopViewOf(200, { success: true, signals: [] } as unknown as PulseLoopBody)).toEqual({ kind: 'down', code: 'HTTP 200' });
    expect(loopViewOf(200, { ...ok, loop: { steps: [], broken: [], unknown: [] } })).toEqual({ kind: 'down', code: 'HTTP 200' });
    expect(loopViewOf(403, { error: 'Forbidden' } as unknown as PulseLoopBody)).toMatchObject({ kind: 'down' });
  });

  it('блок сам читает свой адрес и показывает ответ', async () => {
    const fetchMock = vi.fn(async () => ({ status: 200, json: async () => ok }));
    vi.stubGlobal('fetch', fetchMock);
    render(React.createElement(PulseLoopSection, { refreshToken: 0 }));
    expect((await screen.findByRole('alert')).textContent).toBe('Петля разорвана на шагах 2, 3, 4');
    expect(fetchMock).toHaveBeenCalledWith(LOOP_URL);
    expect(LOOP_URL).toBe('/api/admin/agents/pulse/loop');
  });

  it('сеть не ответила — «не прочитана», а не вечная загрузка', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(React.createElement(PulseLoopSection, { refreshToken: 0 }));
    expect((await screen.findByRole('alert')).textContent).toContain('Петля не прочитана (сеть: TypeError)');
  });
});

describe('роут /api/admin/agents/pulse/loop', () => {
  const call = async () => {
    const { GET } = await import('@/app/api/admin/agents/pulse/loop/route');
    return GET(new NextRequest('https://vedarai.ru/api/admin/agents/pulse/loop'));
  };
  beforeEach(() => {
    auth.admin = true;
    reader.throws = false;
    reader.value = { measured_at: '2026-12-04T21:00:00.000Z', loop: BROKEN, self: SELF };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('не администратор — 403, петля не читается', async () => {
    auth.admin = false;
    reader.throws = true;
    expect((await call()).status).toBe(403);
  });

  it('администратор — шаги и счёт как прочитаны', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, measured_at: '2026-12-04T21:00:00.000Z', loop: BROKEN, self: SELF });
  });

  it('расчёт упал — 200 с отказом и кодом, а не 500 и не «замкнута»', async () => {
    reader.throws = true;
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: false, error: 'Петля не прочитана', code: 'compute_error' });
  });
});

describe('счёт правок с приговором', () => {
  const edit = (over: Partial<PulseEdit>): PulseEdit => ({
    pr: 1, key: 'kuzmich', known: true, merged_date: '2026-12-01', after_due: '2026-12-09', before: null, after: null,
    verdict: { outcome: 'better', reason: 'down', events: null } as PulseEdit['verdict'], note: null, words: null, by_hand: true,
    ...over,
  });
  const notBetter = { outcome: 'not_better', reason: 'up', events: null } as PulseEdit['verdict'];

  const early = { outcome: 'too_early', reason: 'after_pending', events: null } as PulseEdit['verdict'];
  const cannot = { outcome: 'cannot_check', reason: 'not_read', events: null } as PulseEdit['verdict'];

  it('считаются PR, а не строки, у всех авторов; правки руки — ещё и отдельно', () => {
    expect(selfImprovementsOf([
      edit({ pr: 1 }), edit({ pr: 1, key: 'traffic' }),                       // рука: один PR, две строки «лучше»
      edit({ pr: 2, verdict: notBetter }),                                    // рука: «не лучше»
      edit({ pr: 3, verdict: null }),                                         // рука: без приговора
      edit({ pr: 4, by_hand: false }),                                        // сессия или человек: «лучше»
      edit({ pr: 5, by_hand: false, verdict: notBetter }),                    // сессия: «не лучше»
      edit({ pr: 6, by_hand: false, verdict: early }),                        // сессия: судить рано
      edit({ pr: 7, by_hand: false, verdict: cannot }),                       // сессия: не смог проверить
    ])).toEqual({
      claimed: 7, judged: 4, better: 2, pending: 1,
      hand: { claimed: 3, judged: 2, better: 1, pending: 0 },
    });
  });

  it('исход PR — лучший из исходов его строк: «лучше» бьёт «не лучше», «не лучше» бьёт «рано»', () => {
    expect(selfImprovementsOf([
      edit({ pr: 1, by_hand: false, verdict: notBetter }), edit({ pr: 1, by_hand: false, key: 'traffic' }),
      edit({ pr: 2, by_hand: false, verdict: early }), edit({ pr: 2, by_hand: false, key: 'traffic', verdict: notBetter }),
      edit({ pr: 3, by_hand: false, verdict: cannot }), edit({ pr: 3, by_hand: false, key: 'traffic', verdict: early }),
    ])).toMatchObject({ claimed: 3, judged: 2, better: 1, pending: 1 });
    // Порядок строк не решает: те же PR со строками в обратном порядке.
    expect(selfImprovementsOf([
      edit({ pr: 1, by_hand: false }), edit({ pr: 1, by_hand: false, key: 'traffic', verdict: notBetter }),
      edit({ pr: 2, by_hand: false, verdict: notBetter }), edit({ pr: 2, by_hand: false, key: 'traffic', verdict: early }),
      edit({ pr: 3, by_hand: false, verdict: early }), edit({ pr: 3, by_hand: false, key: 'traffic', verdict: cannot }),
    ])).toMatchObject({ claimed: 3, judged: 2, better: 1, pending: 1 });
  });

  it('«не смог проверить» и строка без приговора — не приговор и не «рано»', () => {
    expect(selfImprovementsOf([
      edit({ pr: 1, by_hand: false, verdict: cannot }), edit({ pr: 2, by_hand: false, verdict: null }),
    ])).toMatchObject({ claimed: 2, judged: 0, better: 0, pending: 0 });
  });

  it('правок нет — нули, а не отказ', () => {
    expect(selfImprovementsOf([])).toEqual({ ...NONE, hand: NONE });
  });
});

describe('запрет: блок не тянет сервер в браузер', () => {
  it('значением импортируется только чистое правило петли', () => {
    const src = readFileSync(join(process.cwd(), 'app/hub/admin/volcano/_PulseLoopSection.tsx'), 'utf-8');
    const runtime = [...src.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(runtime.sort()).toEqual(['@/lib/agents/pulse/pulse-loop', 'react']);
    const rule = readFileSync(join(process.cwd(), 'lib/agents/pulse/pulse-loop.ts'), 'utf-8');
    expect([...rule.matchAll(/^\s*import\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm)]).toEqual([]);
  });
});
