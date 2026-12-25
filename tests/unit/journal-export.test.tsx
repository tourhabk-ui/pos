// @vitest-environment jsdom
/**
 * Выгрузка журналов A2A и MCP по датам (слово владельца 24.12): роут — вызовом,
 * экран — рендером. Границы камчатских дней на настоящей базе проверяет
 * tests/integration/admin-day-counts.pg.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest, NextResponse } from 'next/server';

const state = vi.hoisted(() => ({ admin: true, fail: false, rows: [] as Record<string, unknown>[], params: [] as unknown[][] }));
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: vi.fn(async () => (state.admin ? { userId: 'a' } : NextResponse.json({ error: 'Forbidden' }, { status: 403 }))),
}));
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn(async (_sql: string, params?: unknown[]) => {
      if (state.fail) throw Object.assign(new Error('нет таблицы'), { code: '42P01' });
      if (!params) return { rows: [{ since: '2026-10-12' }] };
      state.params.push(params);
      return { rows: state.rows };
    }),
  },
}));

import { GET } from '@/app/api/admin/analytics/a2a/export/route';
import { GET as MCP_GET } from '@/app/api/admin/analytics/mcp/export/route';
import JournalExport from '@/components/admin/JournalExport';

const call = (qs: string) => GET(new NextRequest(`https://vedarai.ru/api/admin/analytics/a2a/export${qs}`));
const PERIOD = '&from=2026-12-01&to=2026-12-24';

beforeEach(() => { Object.assign(state, { admin: true, fail: false, rows: [], params: [] }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('роут выгрузки A2A', () => {
  it('не администратору — отказ, базу не читает', async () => {
    state.admin = false;
    expect((await call(`?kind=requests${PERIOD}`)).status).toBe(403);
    expect(state.params).toEqual([]);
  });

  it.each([
    '', '?kind=requests', `?kind=all${PERIOD}`, '?kind=requests&from=2026-02-30&to=2026-03-01',
    '?kind=requests&from=2026-12-24&to=2026-12-01', '?kind=requests&from=2020-01-01&to=2026-12-01',
  ])('неверный период или род — 400 словами: %s', async (qs) => {
    const res = await call(qs);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/[а-я]/);
    expect(state.params).toEqual([]);
  });

  it('строка файла: род агента, исход и причина словами; формула обезврежена', async () => {
    state.rows = [{ at: '2026-12-02 10:00:00', agent: '=HYPERLINK("x")', ua_family: 'other', is_self: false, state: 'rejected', reject_code: 'no_consent', ok: true }];
    const res = await call(`?kind=requests${PERIOD}`);
    const text = await res.text();
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toMatch(/внешний.*;да;.*;отказ;[^;]+;/);
    expect(res.headers.get('content-disposition')).toContain('vedar-a2a-requests-2026-12-01_2026-12-24.csv');
    expect(state.params[0].slice(0, 2)).toEqual(['2026-11-30T12:00:00.000Z', '2026-12-24T12:00:00.000Z']);
  });

  it('обрезанный файл назван неполным', async () => {
    state.rows = Array.from({ length: 50_001 }, () => ({ agent: 'A', ua_family: 'other', is_self: false, state: null }));
    const res = await call(`?kind=requests${PERIOD}`);
    expect([res.headers.get('x-rows'), res.headers.get('x-truncated')]).toEqual(['50000', 'true']);
  });

  it('база не ответила — 503, а не пустой файл', async () => {
    state.fail = true;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(`?kind=dialogs${PERIOD}`)).status).toBe(503);
    expect(String(log.mock.calls[0][0])).toContain('42P01');
  });
});

describe('роут выгрузки MCP', () => {
  const mcp = () => MCP_GET(new NextRequest(`https://vedarai.ru/api/admin/analytics/mcp/export?${PERIOD.slice(1)}`));

  it('не администратору — отказ', async () => {
    state.admin = false;
    expect((await mcp()).status).toBe(403);
  });

  it('род вызова и исход — словами; отказ и сбой различаются', async () => {
    const base = { client: 'claude-ai', is_self: false, is_probe: false, tool: 'get_tours', ok: true, error_kind: null };
    state.rows = [base, { ...base, is_self: true }, { ...base, is_probe: true, ok: false, error_kind: 'refused' }, { ...base, ok: false, error_kind: 'execution' }];
    const res = await mcp();
    const lines = (await res.text()).split('\n').slice(1);
    expect(lines.map((l) => { const c = l.split(';'); return [c[3], c[8]]; }))
      .toEqual([['внешний', 'выполнено'], ['свой', 'выполнено'], ['проверка', 'отказ'], ['внешний', 'сбой']]);
    // Аэропорт не ответил — вызов выполнен, но не «просто выполнено» (25.12).
    state.rows = ['airport_unread', 'airport_held', 'toString'].map((error_code) => ({ ...base, error_code }));
    const noted = (await (await mcp()).text()).split('\n').slice(1).map((l) => l.split(';')[8]);
    expect(noted[0]).toMatch(/аэропорта не ответил/);
    expect(noted[1]).toMatch(/по прошлому снимку/);
    expect(noted[2]).toBe('выполнено');
    expect(res.headers.get('content-disposition')).toContain('vedar-mcp-2026-12-01_2026-12-24.csv');
  });
});

describe('экран выгрузки', () => {
  const setup = (res: Response) => {
    const fetchMock = vi.fn(async (_url: string) => res);
    vi.stubGlobal('fetch', fetchMock);
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:x');
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<JournalExport note="О файле." files={[
      { url: '/api/admin/analytics/a2a/export?kind=requests&', name: 'a2a-requests', label: 'Запросы, CSV' },
      { url: '/api/admin/analytics/a2a/export?kind=dialogs&', name: 'a2a-dialogs', label: 'Разговоры, CSV' },
    ]} />);
    fireEvent.change(screen.getByLabelText('С какого дня'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('По какой день'), { target: { value: '2026-12-24' } });
    return { fetchMock, createObjectURL };
  };
  const csv = (rows: string, truncated = 'false') =>
    new Response('x', { headers: { 'X-Rows': rows, 'X-Truncated': truncated, 'X-Since': '2026-10-12' } });

  it('выбранные даты уходят в запрос, файл создаётся, число строк названо', async () => {
    const { fetchMock, createObjectURL } = setup(csv('12'));
    fireEvent.click(screen.getByRole('button', { name: 'Разговоры, CSV' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('12'));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/analytics/a2a/export?kind=dialogs&from=2026-12-01&to=2026-12-24');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('пусто — сказано словами, файла нет', async () => {
    const { createObjectURL } = setup(csv('0'));
    fireEvent.click(screen.getByRole('button', { name: 'Запросы, CSV' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('записей нет'));
    expect(screen.getByRole('status').textContent).toContain('2026-10-12');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('обрезано и отказ — разные слова', async () => {
    setup(csv('50000', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'Запросы, CSV' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('неполный'));
    cleanup();
    setup(new Response(JSON.stringify({ error: 'Журнал A2A не прочитался' }), { status: 503 }));
    fireEvent.click(screen.getByRole('button', { name: 'Запросы, CSV' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Не выгрузилось: Журнал A2A не прочитался'));
  });

  it('даты наоборот — кнопки закрыты, причина названа', () => {
    setup(csv('1'));
    fireEvent.change(screen.getByLabelText('По какой день'), { target: { value: '2026-11-01' } });
    expect(screen.getByRole('status').textContent).toContain('позже');
    expect(screen.getByRole('button', { name: 'Запросы, CSV' })).toHaveProperty('disabled', true);
  });
});
