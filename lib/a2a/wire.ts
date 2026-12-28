/**
 * A2A (Agent2Agent) — проводной слой: версия протокола, имена операций,
 * ошибки и кодек Task/Message в обе стороны.
 *
 * ── Зачем второй протокол рядом с MCP (решение владельца 12.10) ──────────
 *
 * «MCP не всегда доступен агентам: некоторые из песочницы не могут
 * подсоединиться, нужно охватить как можно больше агентов и чатов». MCP даёт
 * агенту набор функций; A2A даёт агенту собеседника: задачу можно прислать
 * текстом, а ответом приходит Task с состоянием. Фреймворки агентов (ADK,
 * LangGraph, Semantic Kernel, CrewAI) умеют A2A-клиента без MCP, а один POST с
 * JSON-ответом проходит через прокси, которые режут SSE Streamable HTTP.
 * Отсутствие сети у агента ни тот ни другой протокол не лечат.
 *
 * ── Версии ────────────────────────────────────────────────────────────────
 *
 * Спецификация 1.0 (Linux Foundation): клиент называет версию заголовком
 * `A2A-Version: Major.Minor`; пустое значение читается как 0.3. Имена
 * операций в 1.0 — `SendMessage`, `GetTask`…; в 0.3 — `message/send`,
 * `tasks/get`…; формы Part, роли и состояния тоже разошлись («kind» ушёл,
 * тип задаёт имя члена; `completed` стало `TASK_STATE_COMPLETED`). Клиентов
 * 0.3 в поле больше, чем 1.0, а цель — охват, поэтому принимаются оба
 * именования. Явный заголовок решает форму ответа. Пустой заголовок и имя
 * метода 0.3 — форма 0.3 (`kind`), как велит спецификация. Пустой заголовок
 * и имя метода 1.0 (`SendMessage`) — форма 1.0 без `kind`: карточке
 * `agent-card.json` объявлена версия 1.0, и ответ на её метод должен ей
 * соответствовать. Явный `A2A-Version: 0.3` при любом имени метода остаётся 0.3.
 * Неподдерживаемая версия — VersionNotSupportedError (-32009), как велит
 * спецификация.
 *
 * ── Третья форма: REST версии 0.3 (#4723) ─────────────────────────────────
 *
 * Официальные клиенты 0.3 (a2a-python, @a2a-js/sdk) по REST шлют и ждут не
 * форму JSON-RPC, а proto-JSON из a2a.proto 0.3.0: части сообщения лежат в
 * `content`, а не в `parts`, данные — на уровень глубже (`{data: {data: …}}`),
 * ответ — `{ task }` с `TASK_STATE_*`. Лишнее поле `kind` роняет их разбор.
 * Такой клиент узнаётся по `content` в запросе (`proto`); кто прислал `parts`
 * без заголовка, получает прежнюю форму — она обещана в /openapi.json.
 *
 * Сторож: tests/unit/a2a-wire.test.ts, tests/unit/a2a-rest-proto.test.ts.
 */

export type A2AVersion = '0.3' | '1.0';

/** Форма ответа: версия протокола либо proto-JSON у REST-клиента 0.3. */
export type A2AWire = A2AVersion | '0.3-proto';

export const A2A_SUPPORTED_VERSIONS: readonly A2AVersion[] = ['1.0', '0.3'];

/** HTTP-заголовок (и query-параметр) версии по спецификации 1.0. */
export const A2A_VERSION_HEADER = 'A2A-Version';

export type VersionRead =
  | { ok: true; version: A2AVersion; declared: boolean }
  | { ok: false; requested: string };

/**
 * Версия из заголовка. Пустая — 0.3 (так велит спецификация, и так ведут
 * себя клиенты 0.3, которые заголовка не знают). 0.2 читается как 0.3: у них
 * один проводной формат. Patch-номер не учитывается.
 */
export function readVersion(raw: string | null | undefined): VersionRead {
  const v = (raw ?? '').trim();
  if (v === '') return { ok: true, version: '0.3', declared: false };
  const m = /^(\d+)\.(\d+)(?:\.\d+)?$/.exec(v);
  if (!m) return { ok: false, requested: v.slice(0, 20) };
  const majorMinor = `${m[1]}.${m[2]}`;
  if (majorMinor === '1.0') return { ok: true, version: '1.0', declared: true };
  if (majorMinor === '0.3' || majorMinor === '0.2') return { ok: true, version: '0.3', declared: true };
  return { ok: false, requested: v.slice(0, 20) };
}

// ── Операции ──────────────────────────────────────────────────────────────

export type A2AOperation =
  | 'SendMessage'
  | 'SendStreamingMessage'
  | 'GetTask'
  | 'ListTasks'
  | 'CancelTask'
  | 'SubscribeToTask'
  | 'CreateTaskPushNotificationConfig'
  | 'GetTaskPushNotificationConfig'
  | 'ListTaskPushNotificationConfigs'
  | 'DeleteTaskPushNotificationConfig'
  | 'GetExtendedAgentCard';

/** Имя метода JSON-RPC → операция: 1.0 (PascalCase) и 0.3 (путь через «/»). */
const METHOD_NAMES: Record<string, A2AOperation> = {
  SendMessage: 'SendMessage',
  'message/send': 'SendMessage',
  SendStreamingMessage: 'SendStreamingMessage',
  'message/stream': 'SendStreamingMessage',
  GetTask: 'GetTask',
  'tasks/get': 'GetTask',
  ListTasks: 'ListTasks',
  'tasks/list': 'ListTasks',
  CancelTask: 'CancelTask',
  'tasks/cancel': 'CancelTask',
  SubscribeToTask: 'SubscribeToTask',
  'tasks/subscribe': 'SubscribeToTask',
  'tasks/resubscribe': 'SubscribeToTask',
  CreateTaskPushNotificationConfig: 'CreateTaskPushNotificationConfig',
  'tasks/pushNotificationConfig/set': 'CreateTaskPushNotificationConfig',
  'tasks/pushNotificationConfig/create': 'CreateTaskPushNotificationConfig',
  GetTaskPushNotificationConfig: 'GetTaskPushNotificationConfig',
  'tasks/pushNotificationConfig/get': 'GetTaskPushNotificationConfig',
  ListTaskPushNotificationConfigs: 'ListTaskPushNotificationConfigs',
  'tasks/pushNotificationConfig/list': 'ListTaskPushNotificationConfigs',
  DeleteTaskPushNotificationConfig: 'DeleteTaskPushNotificationConfig',
  'tasks/pushNotificationConfig/delete': 'DeleteTaskPushNotificationConfig',
  GetExtendedAgentCard: 'GetExtendedAgentCard',
  'agent/getAuthenticatedExtendedCard': 'GetExtendedAgentCard',
  'agent/authenticatedExtendedCard': 'GetExtendedAgentCard',
};

export function readOperation(method: string): A2AOperation | null {
  return Object.prototype.hasOwnProperty.call(METHOD_NAMES, method) ? METHOD_NAMES[method] : null;
}

/** Имена методов 1.0: без «/». Ими говорит клиент карточки protocolVersion 1.0. */
const V1_METHOD_NAMES: ReadonlySet<string> = new Set(
  Object.keys(METHOD_NAMES).filter((name) => !name.includes('/')),
);

/**
 * Версия, которой кодировать ответ. Явный заголовок побеждает. Без заголовка
 * имя метода 1.0 даёт форму 1.0 (без `kind`); имя 0.3 и неизвестное имя —
 * 0.3, как у пустого заголовка в спецификации.
 */
export function versionForMethod(header: VersionRead, method: string): VersionRead {
  if (!header.ok || header.declared) return header;
  if (V1_METHOD_NAMES.has(method)) return { ok: true, version: '1.0', declared: false };
  return header;
}

/** Все имена, которые принимает сервер, — для карточки и сторожа. */
export const A2A_METHOD_NAMES: readonly string[] = Object.keys(METHOD_NAMES);

/**
 * Методы MCP: с ними на адрес A2A приходит MCP-клиент (13.10 MethodNotFound
 * получил BrickBlueBot — клиент нашего MCP). Ответ тот же, но с адресом MCP.
 */
export const MCP_METHOD_NAMES: ReadonlySet<string> = new Set([
  'initialize', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/read', 'prompts/list', 'prompts/get',
]);

// ── Ошибки ────────────────────────────────────────────────────────────────

/**
 * Коды A2A 1.0 (раздел 5.4 спецификации): JSON-RPC, HTTP-статус, статус
 * google.rpc для REST-биндинга и причина для ErrorInfo. Стандартные коды
 * JSON-RPC — рядом, чтобы у REST-биндинга был один словарь.
 *
 * Статусы — по таблице 5.4 спецификации A2A 1.0.1 (и main). В 1.0.0 таблица
 * на время давала 409 (задачу не отменить), 415 (файл), 502 (неверный ответ
 * агента) и UNIMPLEMENTED у трёх ошибок «не умеем»; #4183 перенёс их сюда,
 * а в 1.0.1 вернули 400, 400, 500 и FAILED_PRECONDITION. Владелец 12.12:
 * «a2a верни» — откат к 1.0.1. Не переносить сюда таблицу 1.0.0 снова.
 */
export const A2A_ERROR = {
  TaskNotFound:                   { code: -32001, name: 'TaskNotFoundError',                  http: 404, status: 'NOT_FOUND',           reason: 'TASK_NOT_FOUND' },
  TaskNotCancelable:              { code: -32002, name: 'TaskNotCancelableError',             http: 400, status: 'FAILED_PRECONDITION', reason: 'TASK_NOT_CANCELABLE' },
  PushNotificationNotSupported:   { code: -32003, name: 'PushNotificationNotSupportedError',  http: 400, status: 'FAILED_PRECONDITION', reason: 'PUSH_NOTIFICATION_NOT_SUPPORTED' },
  UnsupportedOperation:           { code: -32004, name: 'UnsupportedOperationError',          http: 400, status: 'FAILED_PRECONDITION', reason: 'UNSUPPORTED_OPERATION' },
  ContentTypeNotSupported:        { code: -32005, name: 'ContentTypeNotSupportedError',       http: 400, status: 'INVALID_ARGUMENT',    reason: 'CONTENT_TYPE_NOT_SUPPORTED' },
  InvalidAgentResponse:           { code: -32006, name: 'InvalidAgentResponseError',          http: 500, status: 'INTERNAL',            reason: 'INVALID_AGENT_RESPONSE' },
  ExtendedAgentCardNotConfigured: { code: -32007, name: 'ExtendedAgentCardNotConfiguredError', http: 400, status: 'FAILED_PRECONDITION', reason: 'EXTENDED_AGENT_CARD_NOT_CONFIGURED' },
  ExtensionSupportRequired:       { code: -32008, name: 'ExtensionSupportRequiredError',      http: 400, status: 'FAILED_PRECONDITION', reason: 'EXTENSION_SUPPORT_REQUIRED' },
  VersionNotSupported:            { code: -32009, name: 'VersionNotSupportedError',           http: 400, status: 'FAILED_PRECONDITION', reason: 'VERSION_NOT_SUPPORTED' },
  ParseError:                     { code: -32700, name: 'ParseError',                         http: 400, status: 'INVALID_ARGUMENT',    reason: 'PARSE_ERROR' },
  InvalidRequest:                 { code: -32600, name: 'InvalidRequest',                     http: 400, status: 'INVALID_ARGUMENT',    reason: 'INVALID_REQUEST' },
  MethodNotFound:                 { code: -32601, name: 'MethodNotFound',                     http: 404, status: 'NOT_FOUND',           reason: 'METHOD_NOT_FOUND' },
  InvalidParams:                  { code: -32602, name: 'InvalidParams',                      http: 400, status: 'INVALID_ARGUMENT',    reason: 'INVALID_PARAMS' },
  Internal:                       { code: -32603, name: 'InternalError',                      http: 500, status: 'INTERNAL',            reason: 'INTERNAL' },
} as const;

export type A2AErrorKind = keyof typeof A2A_ERROR;

export interface A2AError {
  kind: A2AErrorKind;
  code: number;
  message: string;
  data?: Record<string, unknown>;
  /** Причина кодом — только для журнала (error_code), клиенту не уходит. */
  journalReason?: InvalidParamsReason;
}

/** Отчего params не приняты: закрытый список, без слов и значений агента. */
export type InvalidParamsReason =
  | 'no_params' | 'no_message' | 'no_parts' | 'too_many_parts' | 'text_too_long'
  | 'empty_message' | 'task_finished' | 'no_task_id' | 'bad_page_size';

export function a2aError(kind: A2AErrorKind, message: string, data?: Record<string, unknown>): A2AError {
  return { kind, code: A2A_ERROR[kind].code, message, ...(data ? { data } : {}) };
}

/** InvalidParams с причиной для журнала: без неё отказ приходится разгадывать (#4723). */
export function invalidParams(code: InvalidParamsReason, message: string, data?: Record<string, unknown>): A2AError {
  return { ...a2aError('InvalidParams', message, data), journalReason: code };
}

/**
 * Тело ошибки REST-биндинга (раздел 11.6): google.rpc.Status с ErrorInfo,
 * `code` — HTTP-статус числом, `status` — строка статуса, `reason` — A2A.
 */
export function httpErrorBody(err: A2AError, now: () => number = Date.now): { status: number; body: Record<string, unknown> } {
  const def = A2A_ERROR[err.kind];
  return {
    status: def.http,
    body: {
      error: {
        code: def.http,
        status: def.status,
        message: err.message,
        details: [errorInfo(err.kind, { ...(err.data ?? {}), timestamp: new Date(now()).toISOString() })],
      },
    },
  };
}

/**
 * google.rpc.ErrorInfo в ProtoJSON. `metadata` у ErrorInfo — map<string,
 * string>, поэтому строка остаётся строкой, остальное уходит JSON-текстом.
 */
export function errorInfo(kind: A2AErrorKind, data?: Record<string, unknown>): Record<string, unknown> {
  const metadata: Record<string, string> = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v === undefined) continue;
    metadata[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return {
    '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
    reason: A2A_ERROR[kind].reason,
    domain: 'a2a-protocol.org',
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };
}

/** Коды A2A (−32001…−32099, раздел 5.4), в отличие от стандартных кодов JSON-RPC. */
export function isA2ASpecificCode(code: number): boolean {
  return code <= -32001 && code >= -32099;
}

/**
 * Поле `data` ошибки JSON-RPC. В 1.0 у ошибки A2A это массив
 * google.protobuf.Any с ErrorInfo (раздел 9.5: reason, domain
 * a2a-protocol.org); подробности ошибки — в его metadata. Стандартные коды
 * JSON-RPC и форма 0.3 — как были: объект подробностей или ничего.
 */
export function jsonrpcErrorData(err: A2AError, v: A2AVersion): unknown {
  if (v === '1.0' && isA2ASpecificCode(err.code)) return [errorInfo(err.kind, err.data)];
  return err.data;
}

// ── Модель задачи (внутренняя, независимая от версии) ─────────────────────

export type TaskState =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'auth-required'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'rejected';

export const TERMINAL_STATES: ReadonlySet<TaskState> = new Set(['completed', 'failed', 'canceled', 'rejected']);

export type OutPart = { text: string } | { data: Record<string, unknown> };

export interface OutMessage {
  messageId: string;
  role: 'user' | 'agent';
  parts: OutPart[];
  contextId: string;
  taskId: string;
}

export interface TaskArtifact {
  artifactId: string;
  name: string;
  parts: OutPart[];
}

export interface TaskRecord {
  id: string;
  contextId: string;
  state: TaskState;
  /** Сообщение агента в статусе: причина отказа/сбоя или краткий ответ. */
  statusMessage: OutMessage | null;
  timestamp: string;
  artifacts: TaskArtifact[];
  history: OutMessage[];
  metadata: Record<string, unknown>;
  /** Вопрос пришёл в proto-форме 0.3 (`content`): GetTask по REST отвечает ей же. */
  proto?: true;
}

// ── Кодирование наружу ────────────────────────────────────────────────────

function encodePart(p: OutPart, v: A2AWire): Record<string, unknown> {
  if ('text' in p) return v === '0.3' ? { kind: 'text', text: p.text } : { text: p.text };
  // DataPart в proto 0.3 — отдельное сообщение с полем data внутри.
  if (v === '0.3-proto') return { data: { data: p.data } };
  return v === '1.0' ? { data: p.data } : { kind: 'data', data: p.data };
}

export function encodeMessage(m: OutMessage, v: A2AWire): Record<string, unknown> {
  const parts = m.parts.map((p) => encodePart(p, v));
  if (v !== '0.3') {
    const list = v === '1.0' ? { parts } : { content: parts };
    return { messageId: m.messageId, role: m.role === 'user' ? 'ROLE_USER' : 'ROLE_AGENT', ...list, contextId: m.contextId, taskId: m.taskId };
  }
  return { kind: 'message', messageId: m.messageId, role: m.role, parts, contextId: m.contextId, taskId: m.taskId };
}

export function encodeState(s: TaskState, v: A2AWire): string {
  // В proto 0.3 отмена пишется через два «L», в 1.0 — через одно.
  if (v === '0.3-proto' && s === 'canceled') return 'TASK_STATE_CANCELLED';
  return v !== '0.3' ? `TASK_STATE_${s.toUpperCase().replace(/-/g, '_')}` : s;
}

/**
 * Task наружу. `historyLength` — сколько последних сообщений истории отдать
 * (null — все). Для 0.3 (кроме proto-формы) добавляется дискриминатор `kind`.
 */
export function encodeTask(t: TaskRecord, v: A2AWire, historyLength: number | null = null): Record<string, unknown> {
  const history = historyLength === null ? t.history : (historyLength <= 0 ? [] : t.history.slice(-historyLength));
  const status: Record<string, unknown> = { state: encodeState(t.state, v), timestamp: t.timestamp };
  if (t.statusMessage) status.message = encodeMessage(t.statusMessage, v);
  const task: Record<string, unknown> = {
    id: t.id,
    contextId: t.contextId,
    status,
    artifacts: t.artifacts.map((a) => ({ artifactId: a.artifactId, name: a.name, parts: a.parts.map((p) => encodePart(p, v)) })),
    history: history.map((m) => encodeMessage(m, v)),
  };
  if (Object.keys(t.metadata).length > 0) task.metadata = t.metadata;
  return v === '0.3' ? { kind: 'task', ...task } : task;
}

/** Результат SendMessage: в 1.0 и proto-форме 0.3 — обёртка oneof `{ task }`, в 0.3 — Task как есть. */
export function encodeSendMessageResult(t: TaskRecord, v: A2AWire, historyLength: number | null = null): Record<string, unknown> {
  const task = encodeTask(t, v, historyLength);
  return v === '0.3' ? task : { task };
}

// ── Чтение входящего ──────────────────────────────────────────────────────

export type InboundPart =
  | { kind: 'text'; text: string }
  | { kind: 'data'; data: Record<string, unknown> }
  | { kind: 'file' }
  | { kind: 'unknown' };

export interface InboundMessage {
  messageId: string | null;
  contextId: string | null;
  taskId: string | null;
  parts: InboundPart[];
}

export interface SendMessageParams {
  message: InboundMessage;
  /** `configuration.historyLength`, если клиент его назвал. */
  historyLength: number | null;
  /** Части пришли в `content` — proto-форма 0.3. */
  proto: boolean;
}

/** Отказ чтения: слова — агенту, код — журналу. */
export interface ReadRefusal { ok: false; reason: string; code: InvalidParamsReason }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function optionalString(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;
}

/**
 * Part обеих версий: `{text}` / `{kind:'text', text}`, `{data}` / `{kind:'data', data}`,
 * файл. Файл в 1.0 — `{raw, mediaType}` или `{url, mediaType}`, в 0.3 —
 * `{kind:'file', file}`: мы его не принимаем, и пустой без текста вопрос с
 * файлом получает ContentTypeNotSupported, а не «пустое сообщение».
 */
export function readPart(raw: unknown): InboundPart {
  if (!isRecord(raw)) return { kind: 'unknown' };
  if (typeof raw.text === 'string') return { kind: 'text', text: raw.text };
  if (isRecord(raw.data)) return { kind: 'data', data: raw.data };
  if ('file' in raw || raw.kind === 'file' || 'raw' in raw || 'url' in raw) return { kind: 'file' };
  return { kind: 'unknown' };
}

/** Part proto-формы 0.3: данные на уровень глубже — `{data: {data: {…}}}`. */
function readProtoPart(raw: unknown): InboundPart {
  if (isRecord(raw) && isRecord(raw.data) && isRecord(raw.data.data) && Object.keys(raw.data).length === 1) {
    return { kind: 'data', data: raw.data.data };
  }
  return readPart(raw);
}

export const MAX_PARTS = 16;
export const MAX_TEXT_CHARS = 8000;

export function readSendMessageParams(params: unknown): { ok: true; params: SendMessageParams } | ReadRefusal {
  if (!isRecord(params)) return { ok: false, code: 'no_params', reason: 'params должен быть объектом с полем message' };
  const message = params.message;
  if (!isRecord(message)) return { ok: false, code: 'no_message', reason: 'Нужно поле message (объект Message с parts)' };
  const filled = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;
  const proto = !filled(message.parts) && filled(message.content);
  const list = proto ? message.content : message.parts;
  if (!filled(list)) {
    return { ok: false, code: 'no_parts', reason: 'message.parts должен быть непустым массивом Part' };
  }
  if (list.length > MAX_PARTS) return { ok: false, code: 'too_many_parts', reason: `Не больше ${MAX_PARTS} частей в сообщении` };
  const parts = list.map(proto ? readProtoPart : readPart);
  for (const p of parts) {
    if (p.kind === 'text' && p.text.length > MAX_TEXT_CHARS) {
      return { ok: false, code: 'text_too_long', reason: `Текст длиннее ${MAX_TEXT_CHARS} символов` };
    }
  }
  const configuration = isRecord(params.configuration) ? params.configuration : null;
  const hl = configuration?.historyLength;
  const historyLength = typeof hl === 'number' && Number.isFinite(hl) ? Math.max(0, Math.floor(hl)) : null;
  return {
    ok: true,
    params: {
      message: {
        messageId: optionalString(message.messageId, 128),
        contextId: optionalString(message.contextId, 128),
        taskId: optionalString(message.taskId, 128),
        parts,
      },
      historyLength,
      proto,
    },
  };
}

/** Размер страницы ListTasks по разделу 3.1.4: 1…100, без указания — 50. */
export const LIST_TASKS_DEFAULT_PAGE_SIZE = 50;
export const LIST_TASKS_MAX_PAGE_SIZE = 100;

/**
 * Параметры ListTasks. Читается только размер страницы — его ответ называет;
 * фильтры (contextId, status) список не меняют: задач, видимых анонимному
 * клиенту, нет ни в каком контексте. Имена — обеих форм (pageSize, page_size).
 */
export function readListTasksParams(params: unknown): { ok: true; pageSize: number } | ReadRefusal {
  if (params !== undefined && params !== null && !isRecord(params)) return { ok: false, code: 'no_params', reason: 'params ListTasks должен быть объектом' };
  const p = isRecord(params) ? params : {};
  const rawSize = p.pageSize ?? p.page_size;
  if (rawSize === undefined || rawSize === null) return { ok: true, pageSize: LIST_TASKS_DEFAULT_PAGE_SIZE };
  const n = typeof rawSize === 'string' && /^\d+$/.test(rawSize) ? Number(rawSize) : rawSize;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > LIST_TASKS_MAX_PAGE_SIZE) {
    return { ok: false, code: 'bad_page_size', reason: `pageSize — целое от 1 до ${LIST_TASKS_MAX_PAGE_SIZE}` };
  }
  return { ok: true, pageSize: n };
}

/** Параметры GetTask / CancelTask: `{ id }` (0.3 и 1.0), `historyLength` у GetTask. */
export function readTaskIdParams(params: unknown): { ok: true; id: string; historyLength: number | null } | ReadRefusal {
  if (!isRecord(params)) return { ok: false, code: 'no_params', reason: 'params должен быть объектом с полем id' };
  const id = optionalString(params.id, 128);
  if (!id) return { ok: false, code: 'no_task_id', reason: 'Нужно поле id — идентификатор задачи' };
  const hl = params.historyLength;
  const historyLength = typeof hl === 'number' && Number.isFinite(hl) ? Math.max(0, Math.floor(hl)) : null;
  return { ok: true, id, historyLength };
}
