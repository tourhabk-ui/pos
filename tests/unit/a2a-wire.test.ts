// @vitest-environment node
/**
 * Проводной слой A2A (lib/a2a/wire): версия из заголовка, имена операций
 * обеих версий, таблица ошибок по спецификации 1.0, кодек Task в формах 1.0 и
 * 0.3, чтение входящего сообщения.
 *
 * Держит: пустая версия — 0.3 (так велит спецификация), чужая — отказ;
 * `message/send` и `SendMessage` — одна операция; 1.0 без `kind`, с
 * `TASK_STATE_*` и `ROLE_*`, SendMessage в обёртке `{ task }`; 0.3 — наоборот.
 */
import { describe, it, expect } from 'vitest';
import {
  A2A_ERROR, A2A_METHOD_NAMES, a2aError, encodeSendMessageResult, encodeTask, errorInfo, httpErrorBody, jsonrpcErrorData,
  readOperation, readPart, readSendMessageParams, readTaskIdParams, readVersion, versionForMethod, MAX_PARTS, MAX_TEXT_CHARS,
  type TaskRecord,
} from '@/lib/a2a/wire';

const task: TaskRecord = {
  id: 't1',
  contextId: 'c1',
  state: 'completed',
  statusMessage: { messageId: 'm1', role: 'agent', parts: [{ text: 'Готово' }], contextId: 'c1', taskId: 't1' },
  timestamp: '2026-10-12T05:00:00.000Z',
  artifacts: [{ artifactId: 'a1', name: 'get_tours', parts: [{ text: 'Готово' }, { data: { tool: 'get_tours' } }] }],
  history: [
    { messageId: 'm0', role: 'agent', parts: [{ text: 'раньше' }], contextId: 'c1', taskId: 't1' },
    { messageId: 'm1', role: 'agent', parts: [{ text: 'Готово' }], contextId: 'c1', taskId: 't1' },
  ],
  metadata: { input: 'tool' },
};

describe('версия протокола', () => {
  it('пустой заголовок — 0.3, как велит спецификация; 1.0 и 0.3 называются явно', () => {
    expect(readVersion(null)).toEqual({ ok: true, version: '0.3', declared: false });
    expect(readVersion('')).toEqual({ ok: true, version: '0.3', declared: false });
    expect(readVersion('1.0')).toEqual({ ok: true, version: '1.0', declared: true });
    expect(readVersion('1.0.3')).toEqual({ ok: true, version: '1.0', declared: true });
    expect(readVersion('0.3')).toEqual({ ok: true, version: '0.3', declared: true });
    expect(readVersion('0.2.6')).toEqual({ ok: true, version: '0.3', declared: true });
  });

  it('чужая версия — отказ, а не молчаливая подмена', () => {
    expect(readVersion('2.0')).toEqual({ ok: false, requested: '2.0' });
    expect(readVersion('latest')).toEqual({ ok: false, requested: 'latest' });
    expect(readVersion('0.1')).toEqual({ ok: false, requested: '0.1' });
  });

  it('пустой заголовок и метод 1.0 — форма 1.0; метод 0.3 и явный 0.3 остаются 0.3', () => {
    const empty = readVersion(null);
    expect(versionForMethod(empty, 'SendMessage')).toEqual({ ok: true, version: '1.0', declared: false });
    expect(versionForMethod(empty, 'GetTask')).toEqual({ ok: true, version: '1.0', declared: false });
    expect(versionForMethod(empty, 'message/send')).toEqual(empty);
    expect(versionForMethod(empty, 'tasks/get')).toEqual(empty);
    const legacy = readVersion('0.3');
    expect(versionForMethod(legacy, 'SendMessage')).toEqual(legacy);
    const current = readVersion('1.0');
    expect(versionForMethod(current, 'message/send')).toEqual(current);
  });
});

describe('операции обеих версий', () => {
  it('имена 1.0 и 0.3 ведут к одной операции', () => {
    expect(readOperation('SendMessage')).toBe('SendMessage');
    expect(readOperation('message/send')).toBe('SendMessage');
    expect(readOperation('GetTask')).toBe('GetTask');
    expect(readOperation('tasks/get')).toBe('GetTask');
    expect(readOperation('CancelTask')).toBe('CancelTask');
    expect(readOperation('tasks/cancel')).toBe('CancelTask');
    expect(readOperation('message/stream')).toBe('SendStreamingMessage');
    expect(readOperation('tasks/resubscribe')).toBe('SubscribeToTask');
    expect(readOperation('tasks/pushNotificationConfig/set')).toBe('CreateTaskPushNotificationConfig');
    expect(readOperation('agent/getAuthenticatedExtendedCard')).toBe('GetExtendedAgentCard');
  });

  it('неизвестный метод — null, прототипные имена не считаются операциями', () => {
    expect(readOperation('tools/call')).toBeNull();
    expect(readOperation('constructor')).toBeNull();
    expect(readOperation('__proto__')).toBeNull();
    expect(A2A_METHOD_NAMES).toContain('message/send');
    expect(A2A_METHOD_NAMES).toContain('SendMessage');
  });
});

describe('ошибки по спецификации 1.0 (раздел 5.4)', () => {
  it('коды JSON-RPC, HTTP-статусы и причины', () => {
    expect(A2A_ERROR.TaskNotFound).toMatchObject({ code: -32001, http: 404, status: 'NOT_FOUND' });
    expect(A2A_ERROR.TaskNotCancelable.code).toBe(-32002);
    expect(A2A_ERROR.PushNotificationNotSupported.code).toBe(-32003);
    expect(A2A_ERROR.UnsupportedOperation.code).toBe(-32004);
    expect(A2A_ERROR.ContentTypeNotSupported).toMatchObject({ code: -32005, status: 'INVALID_ARGUMENT' });
    expect(A2A_ERROR.InvalidAgentResponse).toMatchObject({ code: -32006, http: 500 });
    expect(A2A_ERROR.VersionNotSupported.code).toBe(-32009);
  });

  it('таблица 5.4 спецификации 1.0.1 целиком: JSON-RPC, google.rpc и HTTP для каждой ошибки A2A', () => {
    // Строки — из раздела 5.4 спецификации A2A 1.0.1 и main. Таблица 1.0.0
    // (409, 415, 502 и UNIMPLEMENTED) отменена в 1.0.1; #4183 её перенёс,
    // владелец 12.12 велел вернуть («a2a верни»).
    const SPEC_5_4_V1_0_1: Array<[keyof typeof A2A_ERROR, number, string, number]> = [
      ['TaskNotFound', -32001, 'NOT_FOUND', 404],
      ['TaskNotCancelable', -32002, 'FAILED_PRECONDITION', 400],
      ['PushNotificationNotSupported', -32003, 'FAILED_PRECONDITION', 400],
      ['UnsupportedOperation', -32004, 'FAILED_PRECONDITION', 400],
      ['ContentTypeNotSupported', -32005, 'INVALID_ARGUMENT', 400],
      ['InvalidAgentResponse', -32006, 'INTERNAL', 500],
      ['ExtendedAgentCardNotConfigured', -32007, 'FAILED_PRECONDITION', 400],
      ['ExtensionSupportRequired', -32008, 'FAILED_PRECONDITION', 400],
      ['VersionNotSupported', -32009, 'FAILED_PRECONDITION', 400],
    ];
    for (const [kind, code, status, http] of SPEC_5_4_V1_0_1) {
      expect(A2A_ERROR[kind], kind).toMatchObject({ code, status, http });
      const { status: wireStatus, body } = httpErrorBody(a2aError(kind, 'x'), () => 0);
      expect(wireStatus, kind).toBe(http);
      expect((body.error as { status: string }).status, kind).toBe(status);
    }
  });

  it('тело REST-ошибки — google.rpc.Status с ErrorInfo (раздел 11.6)', () => {
    const { status, body } = httpErrorBody(a2aError('TaskNotFound', 'нет такой', { taskId: 'x' }), () => Date.parse('2026-10-12T05:00:00Z'));
    expect(status).toBe(404);
    expect(body).toEqual({
      error: {
        code: 404,
        status: 'NOT_FOUND',
        message: 'нет такой',
        details: [{
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: 'TASK_NOT_FOUND',
          domain: 'a2a-protocol.org',
          metadata: { taskId: 'x', timestamp: '2026-10-12T05:00:00.000Z' },
        }],
      },
    });
  });

  it('data ошибки JSON-RPC (раздел 9.5): у ошибки A2A в 1.0 — массив с ErrorInfo, метаданные строками', () => {
    const err = a2aError('TaskNotCancelable', 'уже завершена', { taskId: 't1', state: 'completed', attempts: 2 });
    expect(jsonrpcErrorData(err, '1.0')).toEqual([{
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'TASK_NOT_CANCELABLE',
      domain: 'a2a-protocol.org',
      metadata: { taskId: 't1', state: 'completed', attempts: '2' },
    }]);
    // Без подробностей — ErrorInfo без metadata, но массив всё равно есть.
    expect(jsonrpcErrorData(a2aError('UnsupportedOperation', 'нет потока'), '1.0')).toEqual([errorInfo('UnsupportedOperation')]);
    expect(errorInfo('UnsupportedOperation')).not.toHaveProperty('metadata');
    // Каждая ошибка A2A из таблицы получает причину UPPER_SNAKE_CASE.
    for (const kind of Object.keys(A2A_ERROR) as Array<keyof typeof A2A_ERROR>) {
      const code = A2A_ERROR[kind].code;
      if (code > -32001 || code < -32099) continue;
      const data = jsonrpcErrorData(a2aError(kind, 'x'), '1.0') as Array<{ reason: string }>;
      expect(data[0].reason, kind).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
    // Стандартные коды JSON-RPC и форма 0.3 — объект подробностей, как раньше.
    expect(jsonrpcErrorData(a2aError('InvalidParams', 'x', { taskId: 't1' }), '1.0')).toEqual({ taskId: 't1' });
    expect(jsonrpcErrorData(err, '0.3')).toEqual({ taskId: 't1', state: 'completed', attempts: 2 });
  });
});

describe('кодек Task', () => {
  it('1.0: без kind, роли ROLE_*, состояния TASK_STATE_*, SendMessage в обёртке { task }', () => {
    const t = encodeTask(task, '1.0');
    expect(t).not.toHaveProperty('kind');
    expect(t.status).toMatchObject({ state: 'TASK_STATE_COMPLETED', timestamp: task.timestamp });
    expect((t.status as { message: Record<string, unknown> }).message).toMatchObject({ role: 'ROLE_AGENT', parts: [{ text: 'Готово' }] });
    expect((t.artifacts as Array<Record<string, unknown>>)[0].parts).toEqual([{ text: 'Готово' }, { data: { tool: 'get_tours' } }]);
    expect(t.metadata).toEqual({ input: 'tool' });
    expect(encodeSendMessageResult(task, '1.0')).toEqual({ task: t });
  });

  it('0.3: kind у задачи, сообщения и частей, роли и состояния строчные, SendMessage — Task как есть', () => {
    const t = encodeTask(task, '0.3');
    expect(t.kind).toBe('task');
    expect(t.status).toMatchObject({ state: 'completed' });
    const msg = (t.status as { message: Record<string, unknown> }).message;
    expect(msg).toMatchObject({ kind: 'message', role: 'agent', parts: [{ kind: 'text', text: 'Готово' }] });
    expect((t.artifacts as Array<Record<string, unknown>>)[0].parts).toEqual([{ kind: 'text', text: 'Готово' }, { kind: 'data', data: { tool: 'get_tours' } }]);
    expect(encodeSendMessageResult(task, '0.3')).toEqual(t);
  });

  it('historyLength режет историю с конца; 0 — пусто; null — вся', () => {
    expect((encodeTask(task, '1.0', null).history as unknown[]).length).toBe(2);
    expect((encodeTask(task, '1.0', 1).history as Array<{ messageId: string }>)[0].messageId).toBe('m1');
    expect((encodeTask(task, '1.0', 0).history as unknown[]).length).toBe(0);
  });

  it('состояния с дефисом в 1.0 — через подчёркивание', () => {
    expect((encodeTask({ ...task, state: 'input-required' }, '1.0').status as { state: string }).state).toBe('TASK_STATE_INPUT_REQUIRED');
    expect((encodeTask({ ...task, state: 'auth-required' }, '0.3').status as { state: string }).state).toBe('auth-required');
  });
});

describe('чтение входящего сообщения', () => {
  it('части обеих версий: {text}, {kind:"text"}, {data}, {kind:"data"}, файл, мусор', () => {
    expect(readPart({ text: 'привет' })).toEqual({ kind: 'text', text: 'привет' });
    expect(readPart({ kind: 'text', text: 'привет' })).toEqual({ kind: 'text', text: 'привет' });
    expect(readPart({ data: { tool: 'get_tours' } })).toEqual({ kind: 'data', data: { tool: 'get_tours' } });
    expect(readPart({ kind: 'data', data: { a: 1 } })).toEqual({ kind: 'data', data: { a: 1 } });
    expect(readPart({ kind: 'file', file: { uri: 'x' } })).toEqual({ kind: 'file' });
    expect(readPart({ file: { bytes: 'x' } })).toEqual({ kind: 'file' });
    // Файл формы 1.0: байты в raw или ссылка в url, с mediaType.
    expect(readPart({ raw: 'dGNr', mediaType: 'application/x-unsupported-tck-type' })).toEqual({ kind: 'file' });
    expect(readPart({ url: 'https://example.org/a.pdf', mediaType: 'application/pdf' })).toEqual({ kind: 'file' });
    expect(readPart('строка')).toEqual({ kind: 'unknown' });
    expect(readPart({ kind: 'text' })).toEqual({ kind: 'unknown' });
  });

  it('SendMessage: message с parts обязателен; contextId, taskId, historyLength читаются', () => {
    const r = readSendMessageParams({
      message: { messageId: 'm', role: 'ROLE_USER', contextId: 'ctx', taskId: ' t ', parts: [{ text: 'q' }] },
      configuration: { historyLength: 2.7 },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.params.message).toEqual({ messageId: 'm', contextId: 'ctx', taskId: 't', parts: [{ kind: 'text', text: 'q' }] });
    expect(r.params.historyLength).toBe(2);
    expect(readSendMessageParams({ message: { parts: [{ text: 'q' }] } })).toMatchObject({ ok: true });
  });

  it('без message, без parts, пустые parts, слишком много частей или длинный текст — отказ с причиной', () => {
    expect(readSendMessageParams(null)).toMatchObject({ ok: false });
    expect(readSendMessageParams({})).toMatchObject({ ok: false, reason: expect.stringContaining('message') });
    expect(readSendMessageParams({ message: { parts: [] } })).toMatchObject({ ok: false });
    expect(readSendMessageParams({ message: { parts: Array.from({ length: MAX_PARTS + 1 }, () => ({ text: 'x' })) } })).toMatchObject({ ok: false });
    expect(readSendMessageParams({ message: { parts: [{ text: 'x'.repeat(MAX_TEXT_CHARS + 1) }] } })).toMatchObject({ ok: false });
  });

  it('GetTask/CancelTask: id обязателен, historyLength необязателен', () => {
    expect(readTaskIdParams({ id: 'abc', historyLength: 3 })).toEqual({ ok: true, id: 'abc', historyLength: 3 });
    expect(readTaskIdParams({ id: 'abc' })).toEqual({ ok: true, id: 'abc', historyLength: null });
    expect(readTaskIdParams({})).toMatchObject({ ok: false });
    expect(readTaskIdParams({ id: 42 })).toMatchObject({ ok: false });
  });
});
