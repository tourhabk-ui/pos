// @vitest-environment node
/**
 * Предел на одного внешнего A2A-клиента и чёрный список по имени агента
 * (lib/a2a/client-throttle, 13.12: «Пульс Ведара» — 455 обращений A2A за ночь,
 * Oliver-World-Agent-Network крутил цикл около запроса в минуту).
 *
 * Здесь: закрытый агент получает 403 на обоих биндингах без модели и без
 * инструмента; агент на цикле упирается в 429 с Retry-After до модели;
 * честный агент с несколькими вопросами проходит; свой клиент вне пределов;
 * вопрос о беде сверх предела — блок 112 без модели; отказ — в журнал с кодом.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const { runPublicTool, answerAgentMessage, query } = vi.hoisted(() => ({
  runPublicTool: vi.fn(),
  answerAgentMessage: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/app/api/mcp/route', () => ({ runPublicTool }));
vi.mock('@/lib/a2a/chat', async (orig) => ({
  ...(await orig<typeof import('@/lib/a2a/chat')>()),
  answerAgentMessage,
}));
vi.mock('@/lib/a2a/dialog-log', () => ({ logA2aDialog: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import { POST } from '@/app/api/a2a/route';
import { POST as restPost, GET as restGet } from '@/app/api/a2a/v1/[[...path]]/route';
import {
  A2A_CLIENT_ALL_LIMITS, A2A_CLIENT_TEXT_LIMITS, A2A_DEFAULT_BLOCKED_AGENTS,
  a2aClientKey, a2aClientTextThrottle, a2aClientThrottle, blockedAgentNames, createClientThrottle, gateA2aClient, isBlockedA2aAgent,
} from '@/lib/a2a/client-throttle';
import { a2aChatGuard } from '@/lib/ai/anon-chat-guard';

const OLIVER_UA = 'Oliver-World-Agent-Network/1.0 (+https://example.org/agents)';

function rpcReq(ip: string, ua: string | null, body: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-real-ip': ip, 'A2A-Version': '1.0' };
  if (ua) headers['user-agent'] = ua;
  return new NextRequest('http://localhost/api/a2a', { method: 'POST', headers, body: JSON.stringify(body) });
}
const textMsg = (text: string, id = 1) => ({ jsonrpc: '2.0', id, method: 'SendMessage', params: { message: { messageId: 'm' + id, role: 'ROLE_USER', parts: [{ text }] } } });
const toolMsg = (id = 1) => ({ jsonrpc: '2.0', id, method: 'SendMessage', params: { message: { messageId: 't' + id, role: 'ROLE_USER', parts: [{ data: { tool: 'get_tours', arguments: {} } }] } } });
const restCtx = (path: string) => ({ params: Promise.resolve({ path: path === '' ? [] : path.split('/') }) });

function journalCodes(): unknown[] {
  return query.mock.calls.filter(([sql]) => /INSERT INTO a2a_requests/.test(String(sql))).map(([, params]) => (params as unknown[])[5]);
}

beforeEach(() => {
  runPublicTool.mockReset();
  answerAgentMessage.mockReset();
  query.mockReset();
  query.mockResolvedValue({ rows: [{ spent: '0' }] });
  runPublicTool.mockResolvedValue({ kind: 'ok', text: 'Два тура' });
  answerAgentMessage.mockResolvedValue({ ok: true, text: 'Ответ Кузьмича' });
  a2aClientThrottle.reset();
  a2aClientTextThrottle.reset();
  a2aChatGuard.reset();
  vi.stubEnv('LLM_BUDGET_KERNEL', 'off');
  vi.stubEnv('AI_DAILY_BUDGET_USD', '5');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('чёрный список по имени агента', () => {
  it('Oliver-World-Agent-Network в списке всегда, без учёта регистра и где угодно в User-Agent', () => {
    expect(A2A_DEFAULT_BLOCKED_AGENTS).toContain('Oliver-World-Agent-Network');
    expect(isBlockedA2aAgent(OLIVER_UA)).toBe(true);
    expect(isBlockedA2aAgent('oliver-world-agent-network')).toBe(true);
    expect(isBlockedA2aAgent('Mozilla/5.0 (compatible; OLIVER-WORLD-AGENT-NETWORK/2.3)')).toBe(true);
    expect(isBlockedA2aAgent('TravelAgent/2.1')).toBe(false);
    expect(isBlockedA2aAgent('Oliver/1.0')).toBe(false);
    expect(isBlockedA2aAgent('')).toBe(false);
    expect(isBlockedA2aAgent(null)).toBe(false);
  });

  it('env A2A_BLOCKED_AGENTS дополняет список, а не заменяет его; короткие обрывки не считаются', () => {
    const names = blockedAgentNames(' LoopBot , x ,Spammer-AI ');
    expect(names).toEqual(['oliver-world-agent-network', 'loopbot', 'spammer-ai']);
    expect(isBlockedA2aAgent('LoopBot/0.9', names)).toBe(true);
    expect(isBlockedA2aAgent(OLIVER_UA, names)).toBe(true);
    expect(isBlockedA2aAgent('xAgent/1', names)).toBe(false);
  });

  it('JSON-RPC: 403, ошибка JSON-RPC с причиной CLIENT_BLOCKED, ни модели, ни инструмента; отказ — в журнал', async () => {
    for (const body of [textMsg('какие туры на Авачинский?'), toolMsg()]) {
      const res = await POST(rpcReq('198.51.100.1', OLIVER_UA, body));
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      const json = await res.json();
      expect(json.jsonrpc).toBe('2.0');
      expect(json.error.code).toBe(-32000);
      expect(json.error.data).toEqual({ reason: 'CLIENT_BLOCKED' });
      expect(json.error.message).toMatch(/112/);
    }
    expect(answerAgentMessage).not.toHaveBeenCalled();
    expect(runPublicTool).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(journalCodes()).toEqual(['ClientBlocked', 'ClientBlocked']));
  });

  it('REST: 403 google.rpc PERMISSION_DENIED на message:send и на чтении задачи; визитка открыта', async () => {
    const send = await restPost(new NextRequest('http://localhost/api/a2a/v1/message:send', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.2', 'user-agent': OLIVER_UA, 'A2A-Version': '1.0' },
      body: JSON.stringify({ message: { messageId: 'm', role: 'ROLE_USER', parts: [{ text: 'привет' }] } }),
    }), restCtx('message:send'));
    expect(send.status).toBe(403);
    const body = await send.json();
    expect(body.error.status).toBe('PERMISSION_DENIED');
    expect(body.error.details[0].reason).toBe('CLIENT_BLOCKED');
    const get = await restGet(new NextRequest('http://localhost/api/a2a/v1/tasks/abc', { headers: { 'x-real-ip': '198.51.100.2', 'user-agent': OLIVER_UA } }), restCtx('tasks/abc'));
    expect(get.status).toBe(403);
    const card = await restGet(new NextRequest('http://localhost/api/a2a/v1', { headers: { 'x-real-ip': '198.51.100.2', 'user-agent': OLIVER_UA } }), restCtx(''));
    expect(card.status).toBe(200);
    expect(answerAgentMessage).not.toHaveBeenCalled();
  });
});

describe('предел текста на клиента — до модели', () => {
  const [perMin, perHour, perDay] = A2A_CLIENT_TEXT_LIMITS.map((l) => l.max);

  it('пределы: текст ' + perMin + '/мин, ' + perHour + '/час, ' + perDay + '/сутки; все операции — 20/40/120', () => {
    expect([perMin, perHour, perDay]).toEqual([5, 10, 20]);
    expect(A2A_CLIENT_ALL_LIMITS.map((l) => l.max)).toEqual([20, 40, 120]);
  });

  it('вопрос сверх минутного предела — HTTP 429, Retry-After, JSON-RPC RATE_LIMITED; модель не зовётся', async () => {
    for (let i = 1; i <= perMin; i++) {
      const ok = await POST(rpcReq('198.51.100.3', 'LoopBot/1.0', textMsg('вопрос ' + i, i)));
      expect(ok.status).toBe(200);
    }
    const res = await POST(rpcReq('198.51.100.3', 'LoopBot/1.0', textMsg('ещё вопрос', 99)));
    expect(res.status).toBe(429);
    const retry = Number(res.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
    const json = await res.json();
    expect(json.id).toBe(99);
    expect(json.error.code).toBe(-32000);
    expect(json.error.data.reason).toBe('RATE_LIMITED');
    expect(answerAgentMessage).toHaveBeenCalledTimes(perMin);
    await vi.waitFor(() => expect(journalCodes()).toContain('ClientRateLimited'));
  });

  it('REST: тот же предел — 429 RESOURCE_EXHAUSTED с Retry-After', async () => {
    const send = (n: number) => restPost(new NextRequest('http://localhost/api/a2a/v1/message:send', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.4', 'user-agent': 'LoopBot/1.0', 'A2A-Version': '1.0' },
      body: JSON.stringify({ message: { messageId: 'm' + n, role: 'ROLE_USER', parts: [{ text: 'вопрос ' + n }] } }),
    }), restCtx('message:send'));
    for (let i = 1; i <= perMin; i++) expect((await send(i)).status).toBe(200);
    const res = await send(99);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = await res.json();
    expect(body.error.status).toBe('RESOURCE_EXHAUSTED');
    expect(body.error.details[0].reason).toBe('RATE_LIMITED');
    expect(answerAgentMessage).toHaveBeenCalledTimes(perMin);
  });

  it('предел — на клиента: другой агент с того же адреса и тот же агент с другого адреса отвечают', async () => {
    for (let i = 1; i <= perMin; i++) await POST(rpcReq('198.51.100.5', 'LoopBot/1.0', textMsg('вопрос ' + i, i)));
    expect((await POST(rpcReq('198.51.100.5', 'LoopBot/1.0', textMsg('ещё')))).status).toBe(429);
    expect((await POST(rpcReq('198.51.100.5', 'TravelAgent/2.1', textMsg('туры на июль?')))).status).toBe(200);
    expect((await POST(rpcReq('198.51.100.6', 'LoopBot/1.0', textMsg('туры на июль?')))).status).toBe(200);
  });

  it('честный агент: 5 вопросов текстом и 5 вызовов инструментов подряд — всё проходит', async () => {
    for (let i = 1; i <= 5; i++) {
      expect((await POST(rpcReq('198.51.100.7', 'TravelAgent/2.1', textMsg('вопрос ' + i, i)))).status).toBe(200);
      expect((await POST(rpcReq('198.51.100.7', 'TravelAgent/2.1', toolMsg(100 + i)))).status).toBe(200);
    }
    expect(answerAgentMessage).toHaveBeenCalledTimes(5);
    expect(runPublicTool).toHaveBeenCalledTimes(5);
  });

  it('вопрос о беде сверх предела — блок 112 без модели, не 429', async () => {
    for (let i = 1; i <= perMin; i++) await POST(rpcReq('198.51.100.8', 'LoopBot/1.0', textMsg('вопрос ' + i, i)));
    const res = await POST(rpcReq('198.51.100.8', 'LoopBot/1.0', textMsg('помогите, у друга перелом ноги на склоне', 50)));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(JSON.stringify(json.result)).toContain('ЕСЛИ ЭТО ЧРЕЗВЫЧАЙНАЯ СИТУАЦИЯ');
    expect(answerAgentMessage).toHaveBeenCalledTimes(perMin);
  });
});

describe('счётчик окон', () => {
  it('агент на цикле «запрос в минуту»: за сутки до модели доходят не больше 20 вопросов, остальное — отказ с Retry-After', () => {
    let t = Date.UTC(2026, 11, 13, 0, 0, 0);
    const throttle = createClientThrottle(A2A_CLIENT_TEXT_LIMITS, () => t);
    let passed = 0;
    let firstRefusalMinute = -1;
    for (let minute = 0; minute < 24 * 60; minute++) {
      const v = throttle.take('ip|loopbot');
      if (v.ok) passed += 1;
      else {
        if (firstRefusalMinute < 0) firstRefusalMinute = minute;
        expect(v.retryAfterSec).toBeGreaterThan(0);
      }
      t += 60_000;
    }
    expect(passed).toBe(20);
    // Часовой предел (10) срабатывает на 11-й минуте.
    expect(firstRefusalMinute).toBe(10);
  });

  it('отказ места не занимает; окно открывается заново по истечении', () => {
    let t = 0;
    const throttle = createClientThrottle([{ windowMs: 1000, max: 2 }], () => t);
    expect(throttle.take('k').ok).toBe(true);
    expect(throttle.take('k').ok).toBe(true);
    expect(throttle.take('k')).toEqual({ ok: false, retryAfterSec: 1 });
    expect(throttle.take('k').ok).toBe(false);
    t = 1000;
    expect(throttle.take('k').ok).toBe(true);
    expect(throttle.take('other').ok).toBe(true);
  });

  it('ключ клиента — адрес и самоназвание программы без версии', () => {
    expect(a2aClientKey('203.0.113.1', 'TravelAgent/2.1 (Linux)')).toBe(a2aClientKey('203.0.113.1', 'TravelAgent/3.0'));
    expect(a2aClientKey('203.0.113.1', 'TravelAgent/2.1')).not.toBe(a2aClientKey('203.0.113.2', 'TravelAgent/2.1'));
  });

  it('свой клиент (метка владельца) вне пределов и вне чёрного списка', () => {
    for (let i = 0; i < 500; i++) expect(gateA2aClient({ ip: '127.0.0.1', userAgent: OLIVER_UA, self: true }).ok).toBe(true);
  });

  it('все операции: 21-й запрос за минуту — отказ', () => {
    for (let i = 0; i < 20; i++) expect(gateA2aClient({ ip: '203.0.113.50', userAgent: 'ToolBot/1', self: false }).ok).toBe(true);
    const g = gateA2aClient({ ip: '203.0.113.50', userAgent: 'ToolBot/1', self: false });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.kind).toBe('rate_limited');
  });
});
