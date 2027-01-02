/**
 * Лимит MCP: рукопожатие не отнимает вызовов (#4721), отказ называет время, а
 * журнал — сколько срезано (#4722). Всё — вызовом роута.
 *
 * Журнал 27.12: клиент, который здоровается перед каждым вызовом, дважды
 * получил отказ на 16-м вызове при обещанных тридцати.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { executeKuzmichTool, query } = vi.hoisted(() => ({ executeKuzmichTool: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query, connect: vi.fn(async () => ({ query: vi.fn(async () => ({ rows: [] })), release: vi.fn() })) },
}));

import { POST, runPublicTool } from '@/app/api/mcp/route';
import { rateRefusal } from '@/lib/mcp/rate-refusal';
import { MCP_READ_PER_MINUTE, PUBLIC_MCP_TOOLS, WRITE_TOOL_NAMES } from '@/lib/mcp/public-tools';

const MODERN = '2026-07-28';
let ipCounter = 0;
let ip = '';

async function post(method: string, params: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }));
  return await res.json() as { result: { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown>; protocolVersion?: string } };
}
const hello = () => post('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'connectors-manager', version: '0.1.0' }, capabilities: {} });
const weather = () => post('tools/call', { name: 'get_weather', arguments: {} });
function modern(method: string, params: Record<string, unknown> = {}) {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': MODERN,
    'io.modelcontextprotocol/clientInfo': { name: 'TestClient', version: '1.0.0' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  return post(method, { ...params, _meta }, {
    'mcp-protocol-version': MODERN, 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
  });
}
const sent = (part: string) => query.mock.calls.filter(([sql]) => String(sql).includes(part));
/** Отказы в журнале: строки с родом rate_limited. */
const refusedRows = () => sent('INSERT INTO mcp_tool_calls').filter(([, p]) => (p as unknown[])[2] === 'rate_limited');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  ipCounter += 1;
  ip = `10.77.0.${ipCounter}`;
  executeKuzmichTool.mockReset().mockResolvedValue('Погода: ясно');
  query.mockReset().mockImplementation(async (sql: unknown) => ({ rows: String(sql).includes('RETURNING id') ? [{ id: '501' }] : [], rowCount: 0 }));
});
afterEach(() => { vi.useRealTimers(); });

describe('рукопожатие не отнимает вызовов', () => {
  it('initialize перед каждым вызовом: 30 вызовов проходят, 31-й — отказ', async () => {
    for (let i = 1; i <= MCP_READ_PER_MINUTE; i += 1) {
      await hello();
      expect((await weather()).result.isError ?? false, `вызов ${i}`).toBe(false);
    }
    await hello();
    const last = (await weather()).result;
    expect(last.isError).toBe(true);
    expect(last.content[0]!.text).toContain('Слишком много запросов');
  });

  it('ревизия 2026-07-28: discover и tools/list перед каждым вызовом — тоже 30', async () => {
    for (let i = 1; i <= MCP_READ_PER_MINUTE; i += 1) {
      await modern(i % 2 ? 'server/discover' : 'tools/list');
      expect((await modern('tools/call', { name: 'get_weather', arguments: {} })).result.isError ?? false, `вызов ${i}`).toBe(false);
    }
    expect((await modern('tools/call', { name: 'get_weather', arguments: {} })).result.isError).toBe(true);
  });

  it('61-е рукопожатие отвечает, но строку клиента не пишет', async () => {
    for (let i = 0; i < 61; i += 1) expect((await hello()).result.protocolVersion).toBeTruthy();
    expect(sent('INSERT INTO mcp_clients')).toHaveLength(60);
  });

  it('у ревизии 2026-07-28 запись клиента под тем же пределом', async () => {
    for (let i = 0; i < 61; i += 1) await modern('server/discover');
    expect(sent('INSERT INTO mcp_clients')).toHaveLength(60);
  });
});

describe('отказ называет время', () => {
  it('секунды — в тексте и полем; через это время вызов проходит', async () => {
    for (let i = 0; i < MCP_READ_PER_MINUTE; i += 1) await weather();
    vi.advanceTimersByTime(18_000);
    const { result } = await weather();
    expect(result.content[0]!.text).toBe('Слишком много запросов с этого адреса: лимит 30 вызовов в минуту. Повторите через 42 с.');
    expect(result.structuredContent).toEqual({ reason: 'rate_limited', retryAfterSeconds: 42, limitPerMinute: 30, text: result.content[0]!.text });
    vi.advanceTimersByTime(41_000);
    expect((await weather()).result.isError).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect((await weather()).result.isError ?? false).toBe(false);
  });

  it('инструмент с объявленной формой ответа получает отказ без чужих полей', async () => {
    for (let i = 0; i < MCP_READ_PER_MINUTE; i += 1) await weather();
    const { result } = await post('tools/call', { name: 'search', arguments: { query: 'Горелый' } });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/Повторите через \d+ с\./);
    expect(result.structuredContent).toBeUndefined();
  });

  it('поля отказа никогда не нарушают объявленную форму ответа инструмента', () => {
    for (const tool of PUBLIC_MCP_TOOLS) {
      const schema = (tool as { outputSchema?: { required?: readonly string[] } }).outputSchema;
      const { structured, text } = rateRefusal({ kind: WRITE_TOOL_NAMES.has(tool.name) ? 'write' : 'read', limit: 5, resetAt: 90_000, tool: tool.name, now: 0 });
      expect(text).toMatch(/Повторите через \d/);
      if (!schema) expect(structured, tool.name).toBeDefined();
      if (structured) for (const key of schema?.required ?? []) expect(structured, `${tool.name}.${key}`).toHaveProperty(key);
    }
  });

  it('заявка: час и минуты, а не «подождите минуту»; отказ лежит в форме заявки', () => {
    const refusal = rateRefusal({ kind: 'write', limit: 5, resetAt: 2_520_500, tool: 'create_lead', now: 0 });
    expect(refusal.text).toBe('Слишком много заявок с этого адреса: лимит 5 в час. Повторите через 43 мин.');
    expect(refusal.structured).toMatchObject({
      accepted: 0, requests: [], error: { code: 'rate_limited', message: refusal.text }, reason: 'rate_limited', retryAfterSeconds: 2521, limitPerHour: 5,
    });
  });

  it('черновики: свой предел, 30 в час', async () => {
    const draft = () => runPublicTool({ toolName: 'create_lead', rawArguments: {}, ip, userAgent: 'x', self: false });
    for (let i = 0; i < 30; i += 1) {
      expect((await draft()).kind, `черновик ${i + 1}`).not.toBe('rate_limited');
      vi.advanceTimersByTime(3_000);
    }
    const out = await draft();
    expect(out).toMatchObject({ kind: 'rate_limited', text: 'Слишком много черновиков заявок с этого адреса: лимит 30 в час. Повторите через 59 мин.' });
  });
});

describe('журнал считает все отказы', () => {
  it('40 вызовов — одна строка отказа, через минуту в ней число 10', async () => {
    for (let i = 0; i < 40; i += 1) await weather();
    expect(refusedRows()).toHaveLength(1);
    expect(sent('cut_calls')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent('cut_calls').map(([, p]) => p)).toEqual([['501', 10]]);
  });

  it('один отказ числа не дописывает, следующая минута — новая строка', async () => {
    for (let i = 0; i <= MCP_READ_PER_MINUTE; i += 1) await weather();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent('cut_calls')).toHaveLength(0);
    for (let i = 0; i <= MCP_READ_PER_MINUTE; i += 1) await weather();
    expect(refusedRows()).toHaveLength(2);
  });

  it('строка не записалась — числа дописывать некуда, и вызов от этого не падает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockRejectedValue(new Error('база в тесте закрыта'));
    for (let i = 0; i < 40; i += 1) await weather();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent('cut_calls')).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
