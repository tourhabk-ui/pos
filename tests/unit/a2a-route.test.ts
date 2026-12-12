// @vitest-environment node
/**
 * Роуты A2A (app/api/a2a — JSON-RPC, app/api/a2a/v1 — HTTP+JSON) с
 * подставными исполнителями: версия из заголовка решает форму ответа,
 * ошибки протокола уходят телом JSON-RPC с HTTP 200 (как у MCP), REST
 * отвечает google.rpc.Status со статусом из таблицы, тип содержимого
 * application/json (раздел 11.1; до 25.11 был application/a2a+json), CORS на
 * каждом ответе. У ошибки A2A в JSON-RPC 1.0 поле data — массив с ErrorInfo;
 * список задач анонимному клиенту — пустой на обоих биндингах.
 *
 * 13.10: задачи переживают перезапуск — задача, которой нет в памяти процесса,
 * читается из базы (a2a_tasks); база не ответила — -32603 и HTTP 500, а не
 * «задачи нет». MCP-клиент, пришедший на адрес A2A, получает адрес MCP.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { runPublicTool, answerAgentMessage, query } = vi.hoisted(() => ({
  runPublicTool: vi.fn(),
  answerAgentMessage: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/app/api/mcp/route', () => ({ runPublicTool }));
vi.mock('@/lib/a2a/chat', () => ({ answerAgentMessage }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import { POST, GET, OPTIONS } from '@/app/api/a2a/route';
import { POST as restPost, GET as restGet, DELETE as restDelete } from '@/app/api/a2a/v1/[[...path]]/route';
import { buildAgentCard, buildLegacyAgentCard, A2A_REST_PATH } from '@/lib/a2a/agent-card';

let ipCounter = 0;
function req(path: string, init: { method: string; body?: unknown; headers?: Record<string, string> }) {
  ipCounter += 1;
  return new NextRequest(`http://localhost${path}`, {
    method: init.method,
    // Свой адрес на каждый запрос — лимит вопросов в памяти общий на модуль.
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.8.0.${ipCounter % 250}`, ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : (typeof init.body === 'string' ? init.body : JSON.stringify(init.body)),
  });
}

function rpc(method: string, params: unknown, headers: Record<string, string> = {}, id: number | string = 1) {
  return POST(req('/api/a2a', { method: 'POST', body: { jsonrpc: '2.0', id, method, params }, headers }));
}

const restCtx = (path: string) => ({ params: Promise.resolve({ path: path === '' ? [] : path.split('/') }) });

beforeEach(() => {
  runPublicTool.mockReset();
  answerAgentMessage.mockReset();
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
  runPublicTool.mockResolvedValue({ kind: 'ok', text: 'Два тура', handoffUrl: 'https://vedarai.ru/mcp/h/x' });
  answerAgentMessage.mockResolvedValue({ ok: true, text: 'Ответ Кузьмича' });
});

describe('JSON-RPC биндинг', () => {
  it('1.0: SendMessage с DataPart → { task } в форме 1.0; инструмент зван с аргументами и адресом', async () => {
    const res = await rpc('SendMessage', { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ data: { tool: 'get_tours', arguments: { activity_type: 'вулканы' } } }] } }, { 'A2A-Version': '1.0' });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body.result.task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(body.result.task.artifacts[0].parts[1]).toEqual({ data: { tool: 'get_tours', continue_url: 'https://vedarai.ru/mcp/h/x' } });
    // `via: 'a2a'` — заявка, созданная этим путём, запишет вход A2A, а не MCP (08.11).
    expect(runPublicTool).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'get_tours', rawArguments: { activity_type: 'вулканы' }, self: false, via: 'a2a' }));
    expect(typeof runPublicTool.mock.calls[0][0].ip).toBe('string');
  });

  it('отказ инструмента: код причины — агенту в metadata задачи и в строку журнала запросов (1438)', async () => {
    runPublicTool.mockResolvedValue({ kind: 'refused', text: 'Заявка не создана', code: 'no_consent' });
    const res = await rpc('SendMessage', { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ data: { tool: 'create_booking_request', arguments: { tour: '27' } } }] } }, { 'A2A-Version': '1.0' });
    const body = await res.json();
    expect(body.result.task.status.state).toBe('TASK_STATE_REJECTED');
    expect(body.result.task.metadata).toEqual({ input: 'tool', tool: 'create_booking_request', reason: 'no_consent' });
    let params: unknown[] | undefined;
    await vi.waitFor(() => {
      params = query.mock.calls.find(([sql]) => /INSERT INTO a2a_requests/.test(String(sql)))?.[1] as unknown[] | undefined;
      expect(params).toBeDefined();
    });
    // state — 9-й параметр, reject_code — 17-й.
    expect(params?.[8]).toBe('rejected');
    expect(params?.[16]).toBe('no_consent');
  });

  it('без заголовка — форма 0.3: message/send, Task с kind и строчным состоянием', async () => {
    const res = await rpc('message/send', { message: { messageId: 'm1', role: 'user', parts: [{ kind: 'text', text: 'Что на Горелом?' }] } });
    const body = await res.json();
    expect(res.headers.get('A2A-Version')).toBe('0.3');
    expect(body.result.kind).toBe('task');
    expect(body.result.status.state).toBe('completed');
    expect(body.result.status.message.parts[0]).toEqual({ kind: 'text', text: 'Ответ Кузьмича' });
    expect(answerAgentMessage).toHaveBeenCalledWith('Что на Горелом?', [], expect.objectContaining({ self: false }));
  });

  it('SendMessage без заголовка — форма 1.0 без kind: карточка объявила 1.0', async () => {
    const res = await rpc('SendMessage', { message: { messageId: 'm1', role: 'ROLE_USER', parts: [{ text: 'Что на Горелом?' }] } });
    const body = await res.json();
    expect(res.headers.get('A2A-Version')).toBe('1.0');
    expect(body.result.task.status.state).toBe('TASK_STATE_COMPLETED');
    expect(body.result.task).not.toHaveProperty('kind');
    expect(JSON.stringify(body.result.task)).not.toContain('"kind"');
  });

  it('явный A2A-Version 0.3 при имени SendMessage остаётся формой 0.3', async () => {
    const res = await rpc('SendMessage', { message: { parts: [{ kind: 'text', text: 'Что на Горелом?' }] } }, { 'A2A-Version': '0.3' });
    const body = await res.json();
    expect(res.headers.get('A2A-Version')).toBe('0.3');
    expect(body.result.kind).toBe('task');
    expect(body.result.status.state).toBe('completed');
  });

  it('GetTask / tasks/get читают сохранённую задачу; незнакомый id — -32001', async () => {
    const sent = await (await rpc('SendMessage', { message: { parts: [{ data: { tool: 'get_tours' } }] } }, { 'A2A-Version': '1.0' })).json();
    const id = sent.result.task.id as string;
    const got = await (await rpc('GetTask', { id }, { 'A2A-Version': '1.0' })).json();
    expect(got.result.id).toBe(id);
    expect(got.result.status.state).toBe('TASK_STATE_COMPLETED');
    const legacy = await (await rpc('tasks/get', { id })).json();
    expect(legacy.result.kind).toBe('task');
    const missing = await (await rpc('tasks/get', { id: 'nope' })).json();
    expect(missing.error.code).toBe(-32001);
  });

  it('ошибка A2A в 1.0 — data массивом с ErrorInfo (раздел 9.5); в 0.3 и у стандартных кодов — как было', async () => {
    const missing = await (await rpc('GetTask', { id: 'nope' }, { 'A2A-Version': '1.0' })).json();
    expect(missing.error.code).toBe(-32001);
    expect(Array.isArray(missing.error.data)).toBe(true);
    expect(missing.error.data[0]).toMatchObject({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TASK_NOT_FOUND', domain: 'a2a-protocol.org' });
    const file = await (await rpc('SendMessage', { message: { role: 'ROLE_USER', messageId: 'm', parts: [{ raw: 'dGNr', mediaType: 'application/x-unsupported-tck-type' }] } }, { 'A2A-Version': '1.0' })).json();
    expect(file.error.code).toBe(-32005);
    expect(file.error.data[0].reason).toBe('CONTENT_TYPE_NOT_SUPPORTED');
    const bad = await rpc('SendMessage', {}, { 'A2A-Version': '3.0' });
    const badBody = await bad.json();
    expect(badBody.error.data[0]).toMatchObject({ reason: 'VERSION_NOT_SUPPORTED', metadata: { requested: '3.0' } });
    const legacy = await (await rpc('tasks/get', { id: 'nope' })).json();
    expect(Array.isArray(legacy.error.data)).toBe(false);
    const params = await (await rpc('GetTask', {}, { 'A2A-Version': '1.0' })).json();
    expect(params.error.code).toBe(-32602);
    expect(params.error).not.toHaveProperty('data');
  });

  it('ListTasks / tasks/list — пустой список, nextPageToken пустой строкой, размер страницы назван', async () => {
    await rpc('SendMessage', { message: { contextId: 'ctx-tck', parts: [{ data: { tool: 'get_tours' } }] } }, { 'A2A-Version': '1.0' });
    const list = await (await rpc('ListTasks', { context_id: 'ctx-tck', page_size: 2 }, { 'A2A-Version': '1.0' })).json();
    expect(list.result).toEqual({ tasks: [], nextPageToken: '', pageSize: 2, totalSize: 0 });
    const legacy = await (await rpc('tasks/list', {})).json();
    expect(legacy.result).toMatchObject({ tasks: [], nextPageToken: '' });
  });

  it('чужая версия — HTTP 400 и -32009; неизвестный метод — -32601 со списком имён', async () => {
    const bad = await rpc('SendMessage', {}, { 'A2A-Version': '3.0' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32009);
    const unknown = await (await rpc('tools/call', {})).json();
    expect(unknown.error.code).toBe(-32601);
    expect(unknown.error.data.methods).toContain('SendMessage');
    expect(unknown.error.data.methods).toContain('message/send');
    // tools/call — метод MCP: агенту назван адрес MCP (13.10, BrickBlueBot).
    expect(unknown.error.data.mcp).toMatch(/\/api\/mcp$/);
    expect(unknown.error.message).toContain('MCP-сервер Ведара');
    const other = await (await rpc('tasks/explode', {})).json();
    expect(other.error.code).toBe(-32601);
    expect(other.error.data).not.toHaveProperty('mcp');
  });

  it('после перезапуска задача читается из базы; база не ответила — -32603 и HTTP 500, не «задачи нет»', async () => {
    const stored = {
      id: 'from-db', contextId: 'ctx-db', state: 'completed', timestamp: '2026-10-13T09:00:00.000Z', metadata: { input: 'text' },
      statusMessage: { messageId: 'm', role: 'agent', parts: [{ text: 'Ответ из базы' }], contextId: 'ctx-db', taskId: 'from-db' },
      artifacts: [{ artifactId: 'a', name: 'answer', parts: [{ text: 'Ответ из базы' }] }],
      history: [],
    };
    query.mockImplementation((sql: string, params: unknown[] = []) =>
      Promise.resolve({ rows: /FROM a2a_tasks/.test(sql) && params[0] === 'from-db' ? [{ record: stored }] : [] }));
    const got = await (await rpc('GetTask', { id: 'from-db' }, { 'A2A-Version': '1.0' })).json();
    expect(got.result).toMatchObject({ id: 'from-db', contextId: 'ctx-db', status: { state: 'TASK_STATE_COMPLETED' } });
    expect((await (await rpc('GetTask', { id: 'other' }, { 'A2A-Version': '1.0' })).json()).error.code).toBe(-32001);

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockImplementation((sql: string) => /FROM a2a_tasks/.test(sql)
      ? Promise.reject(Object.assign(new Error('connection terminated'), { code: '57P01' }))
      : Promise.resolve({ rows: [] }));
    const down = await (await rpc('GetTask', { id: 'from-db' }, { 'A2A-Version': '1.0' })).json();
    expect(down.error.code).toBe(-32603);
    expect(down.error.message).toMatch(/не читается/);
    const rest = await restGet(req('/api/a2a/v1/tasks/from-db', { method: 'GET', headers: { 'A2A-Version': '1.0' } }), restCtx('tasks/from-db'));
    expect(rest.status).toBe(500);
    spy.mockRestore();
  });

  it('уведомление — 202 без тела; не JSON — 400 и -32700; пакет — -32600', async () => {
    const notice = await POST(req('/api/a2a', { method: 'POST', body: { jsonrpc: '2.0', method: 'SendMessage', params: {} } }));
    expect(notice.status).toBe(202);
    const broken = await POST(req('/api/a2a', { method: 'POST', body: '{не json' }));
    expect(broken.status).toBe(400);
    expect((await broken.json()).error.code).toBe(-32700);
    const batch = await POST(req('/api/a2a', { method: 'POST', body: [{ jsonrpc: '2.0', id: 1, method: 'SendMessage' }] }));
    expect((await batch.json()).error.code).toBe(-32600);
  });

  it('GET отдаёт визитку, OPTIONS — предполёт с заголовком версии', async () => {
    const card = await (await GET()).json();
    expect(card.supportedInterfaces[0].protocolBinding).toBe('JSONRPC');
    const pre = await OPTIONS();
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toContain('A2A-Version');
  });

  it('исключение исполнителя — -32603 общим текстом, без err.message наружу', async () => {
    runPublicTool.mockRejectedValueOnce(new Error('pg: relation x does not exist'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const body = await (await rpc('SendMessage', { message: { parts: [{ data: { tool: 'get_tours' } }] } })).json();
    expect(body.error.code).toBe(-32603);
    expect(JSON.stringify(body)).not.toContain('relation x');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('HTTP+JSON биндинг', () => {
  it('POST /message:send → 200 application/json (раздел 11.1), форма по заголовку версии', async () => {
    const res = await restPost(req('/api/a2a/v1/message:send', { method: 'POST', body: { message: { messageId: 'm', role: 'ROLE_USER', parts: [{ data: { tool: 'get_tours' } }] } }, headers: { 'A2A-Version': '1.0' } }), restCtx('message:send'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^application\/json(;|$)/);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body.task.status.state).toBe('TASK_STATE_COMPLETED');
  });

  it('GET /tasks/{id} читает задачу; незнакомая — 404 google.rpc.Status с TASK_NOT_FOUND', async () => {
    const sent = await (await restPost(req('/api/a2a/v1/message:send', { method: 'POST', body: { message: { parts: [{ data: { tool: 'get_tours' } }] } }, headers: { 'A2A-Version': '1.0' } }), restCtx('message:send'))).json();
    const id = sent.task.id as string;
    const got = await restGet(req(`/api/a2a/v1/tasks/${id}?historyLength=0`, { method: 'GET', headers: { 'A2A-Version': '1.0' } }), restCtx(`tasks/${id}`));
    expect(got.status).toBe(200);
    const task = await got.json();
    expect(task.id).toBe(id);
    expect(task.history).toEqual([]);
    const missing = await restGet(req('/api/a2a/v1/tasks/nope', { method: 'GET' }), restCtx('tasks/nope'));
    expect(missing.status).toBe(404);
    const err = (await missing.json()).error;
    expect(err).toMatchObject({ code: 404, status: 'NOT_FOUND' });
    expect(err.details[0]).toMatchObject({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TASK_NOT_FOUND', domain: 'a2a-protocol.org' });
  });

  it('GET /tasks — 200 пустой список с размером страницы из строки запроса; кривой размер — 400', async () => {
    const list = await restGet(req('/api/a2a/v1/tasks?pageSize=2&contextId=ctx-tck', { method: 'GET', headers: { 'A2A-Version': '1.0' } }), restCtx('tasks'));
    expect(list.status).toBe(200);
    expect(list.headers.get('content-type')).toMatch(/^application\/json(;|$)/);
    expect(await list.json()).toEqual({ tasks: [], nextPageToken: '', pageSize: 2, totalSize: 0 });
    const plain = await restGet(req('/api/a2a/v1/tasks', { method: 'GET' }), restCtx('tasks'));
    expect((await plain.json()).pageSize).toBe(50);
    const bad = await restGet(req('/api/a2a/v1/tasks?pageSize=1000', { method: 'GET' }), restCtx('tasks'));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details[0].reason).toBe('INVALID_PARAMS');
  });

  it('поток, подписка и push — 400 FAILED_PRECONDITION с причиной; неизвестный путь — 404', async () => {
    const stream = await restPost(req('/api/a2a/v1/message:stream', { method: 'POST', body: {} }), restCtx('message:stream'));
    expect(stream.status).toBe(400);
    expect((await stream.json()).error.details[0].reason).toBe('UNSUPPORTED_OPERATION');
    const push = await restPost(req('/api/a2a/v1/tasks/abc/pushNotificationConfigs', { method: 'POST', body: {} }), restCtx('tasks/abc/pushNotificationConfigs'));
    expect((await push.json()).error.details[0].reason).toBe('PUSH_NOTIFICATION_NOT_SUPPORTED');
    const del = await restDelete(req('/api/a2a/v1/tasks/abc/pushNotificationConfigs/c1', { method: 'DELETE' }), restCtx('tasks/abc/pushNotificationConfigs/c1'));
    expect(del.status).toBe(400);
    const unknown = await restGet(req('/api/a2a/v1/whatever', { method: 'GET' }), restCtx('whatever'));
    expect(unknown.status).toBe(404);
    // POST в корень (внешняя проверка 22.10): отказ называет пути, а не только «нет такого».
    const root = await restPost(req('/api/a2a/v1', { method: 'POST', body: {} }), restCtx(''));
    expect(root.status).toBe(404);
    const rootErr = (await root.json()).error;
    expect(rootErr.message).toContain('POST /message:send');
    expect(rootErr.message).toContain('GET /tasks/{id}');
  });

  it('клиент по любой карточке доходит до SendMessage: 1.0 — url + /message:send, 0.3 — url + /v1/message:send', async () => {
    // Пути 0.3 несут /v1 сами (раздел 3.2.3 спецификации 0.3.0), пути 1.0 — нет
    // (раздел 11.3). До 22.10 карточка 0.3 давала url /api/a2a/v1, и клиент 0.3
    // стучался в /api/a2a/v1/v1/message:send — 404.
    const BASE = 'https://vedarai.ru';
    const restOf = (ifaces: unknown, key: 'protocolBinding' | 'transport') =>
      (ifaces as Array<Record<string, string>>).find(i => i[key] === 'HTTP+JSON')!.url;
    const calls: Array<[string, Record<string, string>]> = [
      [`${restOf(buildAgentCard(BASE).supportedInterfaces, 'protocolBinding')}/message:send`, { 'A2A-Version': '1.0' }],
      [`${restOf(buildLegacyAgentCard(BASE).additionalInterfaces, 'transport')}/v1/message:send`, {}],
    ];
    for (const [url, headers] of calls) {
      const path = new URL(url).pathname;
      expect(path.startsWith(`${A2A_REST_PATH}/`), path).toBe(true);
      const res = await restPost(
        req(path, { method: 'POST', body: { message: { parts: [{ data: { tool: 'get_tours' } }] } }, headers }),
        restCtx(path.slice(A2A_REST_PATH.length + 1)),
      );
      expect(res.status, path).toBe(200);
    }
  });

  it('POST /tasks/{id}:cancel завершённой — 400 TASK_NOT_CANCELABLE; корень — визитка', async () => {
    const sent = await (await restPost(req('/api/a2a/v1/message:send', { method: 'POST', body: { message: { parts: [{ data: { tool: 'get_tours' } }] } } }), restCtx('message:send'))).json();
    const cancel = await restPost(req(`/api/a2a/v1/tasks/${sent.id}:cancel`, { method: 'POST' }), restCtx(`tasks/${sent.id}:cancel`));
    expect(cancel.status).toBe(400);
    expect((await cancel.json()).error.details[0].reason).toBe('TASK_NOT_CANCELABLE');
    const root = await restGet(req('/api/a2a/v1', { method: 'GET' }), restCtx(''));
    expect((await root.json()).supportedInterfaces).toBeDefined();
  });

  it('POST /message:send с одним файлом — 400 CONTENT_TYPE_NOT_SUPPORTED (таблица 5.4 в 1.0.1)', async () => {
    // Тот же запрос, что шлёт проверка A2A списка awesome-a2a (CORE-SEND-003).
    // #4183 ждал здесь 415 по таблице 1.0.0; в 1.0.1 для файла снова 400.
    const body = { message: { role: 'ROLE_USER', messageId: 'm', parts: [{ raw: 'dGNr', mediaType: 'application/x-unsupported-tck-type' }] } };
    const res = await restPost(req('/api/a2a/v1/message:send', { method: 'POST', body, headers: { 'A2A-Version': '1.0' } }), restCtx('message:send'));
    expect(res.status).toBe(400);
    const err = (await res.json()).error;
    expect(err.status).toBe('INVALID_ARGUMENT');
    expect(err.details[0].reason).toBe('CONTENT_TYPE_NOT_SUPPORTED');
  });
});
