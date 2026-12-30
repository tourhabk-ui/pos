// @vitest-environment node
/**
 * REST версии 0.3 говорит proto-JSON (#4723): официальные клиенты a2a-python и
 * @a2a-js/sdk шлют части сообщения в `content`, данные — внутри `data.data`, а
 * ответ разбирают как SendMessageResponse из a2a.proto 0.3.0. До 28.12 такой
 * вопрос Кузьмичу получал InvalidParams, а журнал не говорил отчего.
 *
 * Тела ниже — то, что собирают сами клиенты. Кто прислал `parts`, получает
 * прежнюю форму: она обещана в /openapi.json.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { runPublicTool, answerAgentMessage, query } = vi.hoisted(() => ({ runPublicTool: vi.fn(), answerAgentMessage: vi.fn(), query: vi.fn() }));
vi.mock('@/app/api/mcp/route', () => ({ runPublicTool }));
vi.mock('@/lib/a2a/chat', () => ({ answerAgentMessage }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import { POST as rpcPost } from '@/app/api/a2a/route';
import { GET as restGet, POST as restPost } from '@/app/api/a2a/v1/[[...path]]/route';
import { encodeState, readSendMessageParams } from '@/lib/a2a/wire';
import { storableTask } from '@/lib/a2a/durable-store';

let ip = 0;
const req = (path: string, body?: unknown, headers: Record<string, string> = {}) => new NextRequest(`http://localhost${path}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.0.${(ip += 1)}`, ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const at = (path: string) => ({ params: Promise.resolve({ path: path.split('/') }) });
const send = (message: unknown, headers?: Record<string, string>) => restPost(req('/api/a2a/v1/message:send', { message }, headers), at('message:send'));
const getTask = async (id: string, headers?: Record<string, string>) => (await restGet(req(`/api/a2a/v1/tasks/${id}`, undefined, headers), at(`tasks/${id}`))).json();

const QUESTION = { messageId: 'm1', role: 'ROLE_USER', content: [{ text: 'Что на Горелом?' }] };
const TOOL = { messageId: 'm2', role: 'ROLE_USER', content: [{ data: { data: { tool: 'get_tours', arguments: { page: 1 } } } }] };

async function journalCode(): Promise<unknown> {
  let row: unknown[] | undefined;
  await vi.waitFor(() => {
    row = query.mock.calls.find(([sql]) => /INSERT INTO a2a_requests/.test(String(sql)))?.[1] as unknown[] | undefined;
    expect(row).toBeDefined();
  });
  return row?.[5];
}

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
  runPublicTool.mockReset().mockResolvedValue({ kind: 'ok', text: 'Два тура', handoffUrl: 'https://vedarai.ru/mcp/h/x' });
  answerAgentMessage.mockReset().mockResolvedValue({ ok: true, text: 'Ответ Кузьмича' });
});

describe('клиент REST 0.3 с content', () => {
  it('вопрос доходит до Кузьмича, ответ — { task } в proto-форме без kind и parts у сообщений', async () => {
    const res = await send(QUESTION);
    expect(res.status).toBe(200);
    expect(answerAgentMessage.mock.calls[0]?.[0]).toBe('Что на Горелом?');
    const { task } = await res.json();
    expect(task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(task.status.message).toMatchObject({ role: 'ROLE_AGENT', content: [{ text: 'Ответ Кузьмича' }] });
    expect(task.status.message).not.toHaveProperty('parts');
    expect(task.artifacts[0].parts).toEqual([{ text: 'Ответ Кузьмича' }]);
    expect(JSON.stringify(task)).not.toContain('"kind"');
  });

  it('вызов инструмента читается из data.data, и ответ кладёт данные туда же', async () => {
    const { task } = await (await send(TOOL)).json();
    expect(runPublicTool).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'get_tours', rawArguments: { page: 1 } }));
    expect(task.artifacts[0].parts[1]).toEqual({ data: { data: { tool: 'get_tours', continue_url: 'https://vedarai.ru/mcp/h/x' } } });
  });

  it('GetTask отдаёт ту же форму, без обёртки; память о форме уходит и в копию для базы', async () => {
    const { task } = await (await send(QUESTION)).json();
    const again = await getTask(task.id);
    expect(again.status).toMatchObject({ state: 'TASK_STATE_COMPLETED', message: { content: [{ text: 'Ответ Кузьмича' }] } });
    expect(again).not.toHaveProperty('kind');
    const stored = storableTask({ id: 't', contextId: 'c', state: 'completed', statusMessage: null, timestamp: '', artifacts: [], history: [], metadata: {}, proto: true });
    expect(stored.proto).toBe(true);
  });

  it('разговор, закрытый без ответа, — та же форма', async () => {
    answerAgentMessage.mockResolvedValue({ ok: true, text: '', closed: 'courtesy' });
    const { task } = await (await send(QUESTION)).json();
    expect(task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(await getTask(task.id)).not.toHaveProperty('kind');
  });

  it('отмена в proto 0.3 пишется CANCELLED, в 1.0 — CANCELED', () => {
    expect([encodeState('canceled', '0.3-proto'), encodeState('canceled', '1.0'), encodeState('canceled', '0.3')])
      .toEqual(['TASK_STATE_CANCELLED', 'TASK_STATE_CANCELED', 'canceled']);
  });
});

describe('остальным форма не изменилась', () => {
  it('REST без заголовка с parts — Task с kind, и GetTask так же', async () => {
    const task = await (await send({ parts: [{ text: 'Что на Горелом?' }] })).json();
    expect(task).toMatchObject({ kind: 'task', status: { state: 'completed', message: { parts: [{ kind: 'text', text: 'Ответ Кузьмича' }] } } });
    expect(await getTask(task.id)).toMatchObject({ kind: 'task', status: { state: 'completed' } });
  });

  it('REST 1.0 — parts и { task }, даже если вопрос пришёл в content', async () => {
    const { task } = await (await send(QUESTION, { 'A2A-Version': '1.0' })).json();
    expect(task.status.message.parts).toEqual([{ text: 'Ответ Кузьмича' }]);
    expect(task.status.message).not.toHaveProperty('content');
  });

  it('JSON-RPC 0.3 — прежняя форма с kind, в том числе на content', async () => {
    for (const message of [{ parts: [{ kind: 'text', text: 'Что на Горелом?' }] }, QUESTION]) {
      const body = await (await rpcPost(req('/api/a2a', { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message } }))).json();
      expect(body.result).toMatchObject({ kind: 'task', status: { state: 'completed', message: { kind: 'message', parts: [{ kind: 'text', text: 'Ответ Кузьмича' }] } } });
    }
  });

  it('parts главнее content; data.data у parts не разворачивается', () => {
    const both = readSendMessageParams({ message: { parts: [{ text: 'из parts' }], content: [{ text: 'из content' }] } });
    expect(both).toMatchObject({ ok: true, params: { proto: false, message: { parts: [{ kind: 'text', text: 'из parts' }] } } });
    const nested = readSendMessageParams({ message: { parts: [{ data: { data: { a: 1 } } }] } });
    expect(nested).toMatchObject({ ok: true, params: { message: { parts: [{ kind: 'data', data: { data: { a: 1 } } }] } } });
  });
});

describe('причина InvalidParams — кодом в журнале', () => {
  it.each([
    ['нет частей', { message: {} }, 'InvalidParams:no_parts'],
    ['нет сообщения', {}, 'InvalidParams:no_message'],
    ['частей слишком много', { message: { content: Array.from({ length: 17 }, () => ({ text: 'а' })) } }, 'InvalidParams:too_many_parts'],
    ['текст длиннее предела', { message: { content: [{ text: 'я'.repeat(8001) }] } }, 'InvalidParams:text_too_long'],
    ['пустой текст', { message: { content: [{ text: ' ' }] } }, 'InvalidParams:empty_message'],
  ])('%s', async (_name, body, code) => {
    const res = await restPost(req('/api/a2a/v1/message:send', body), at('message:send'));
    expect(res.status).toBe(400);
    const answer = JSON.stringify(await res.json());
    expect(answer).toContain('INVALID_PARAMS');
    expect(answer).not.toContain('journalReason');
    expect(await journalCode()).toBe(code);
  });

  it('самый длинный код помещается в колонку журнала (40 знаков)', () => {
    for (const reason of ['no_params', 'no_message', 'no_parts', 'too_many_parts', 'text_too_long', 'empty_message', 'task_finished', 'no_task_id', 'bad_page_size']) {
      expect(`InvalidParams:${reason}`.length).toBeLessThanOrEqual(40);
    }
  });
});
