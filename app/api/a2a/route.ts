/**
 * A2A-агент Ведара, биндинг JSON-RPC 2.0 — https://vedarai.ru/api/a2a
 *
 * Второй протокольный вход рядом с MCP (/api/mcp), решение владельца 12.10:
 * «MCP не всегда доступен агентам, некоторые из песочницы не могут
 * подсоединиться, нужно охватить как можно больше агентов и чатов». Тот же
 * реестр инструментов и тот же мозг Кузьмича, другой язык: агент присылает
 * Message, получает Task. Визитка — /.well-known/agent-card.json (1.0) и
 * /.well-known/agent.json (0.3); REST-биндинг — /api/a2a/v1.
 *
 * Версия — заголовком `A2A-Version`. Пустой заголовок и метод 0.3 (`message/send`)
 * — форма 0.3 с `kind`. Пустой заголовок и метод 1.0 (`SendMessage`) — форма 1.0
 * без `kind`, как объявлено в agent-card.json. Явный заголовок побеждает.
 * Ответ повторяет выбранную версию заголовком `A2A-Version`. Ошибки протокола уходят телом
 * JSON-RPC с HTTP 200, как у MCP: клиент SDK на не-2xx бросает транспортную
 * ошибку и не видит кода. Исключения: неподдерживаемая версия (400), тело
 * больше лимита (413), нечитаемый JSON (400). У ошибки A2A (−32001…−32099) в
 * форме 1.0 поле `data` — массив с google.rpc.ErrorInfo (раздел 9.5,
 * lib/a2a/wire jsonrpcErrorData).
 *
 * Сторож: tests/unit/a2a-route.test.ts.
 */

import { NextRequest, NextResponse } from 'next/server';
import { classifyMessage, jsonrpcSuccess, jsonrpcError, MCP_INTERNAL_ERROR_TEXT } from '@/lib/mcp/jsonrpc';
import { MAX_BODY_BYTES, readBodyLimited } from '@/lib/mcp/read-body';
import { handleA2A } from '@/lib/a2a/handle';
import { a2aTaskStore } from '@/lib/a2a/durable-store';
import { buildAgentCard } from '@/lib/a2a/agent-card';
import { A2A_ERROR, A2A_METHOD_NAMES, A2A_SUPPORTED_VERSIONS, MCP_METHOD_NAMES, errorInfo, jsonrpcErrorData, readOperation, versionForMethod } from '@/lib/a2a/wire';
import { logText } from '@/lib/log/log-text';
import { buildExecutors, clientGate, journalA2a, jsonrpcRefusalResponse, optionsResponse, publicBase, versionOf, withCors, type JournalFields } from './_shared';
import { A2A_CLIENT_RATE_LIMITED_CODE, A2aClientThrottledError, rateLimitedRefusal } from '@/lib/a2a/client-throttle';

export const dynamic = 'force-dynamic';

/** Неподдерживаемая версия — ошибка A2A (−32009), с ErrorInfo в массиве data (раздел 9.5). */
function versionNotSupported(requested: string) {
  const supported = A2A_SUPPORTED_VERSIONS.join(', ');
  return jsonrpcError(null, A2A_ERROR.VersionNotSupported.code, `Unsupported A2A-Version: ${requested}. Supported: ${supported}`,
    [errorInfo('VersionNotSupported', { requested, supported })]);
}

/** GET — человеку и curl: визитка, та же, что по well-known адресу. */
export async function GET(request?: NextRequest) {
  // Чтение визитки — тоже «зашёл»: в журнал, как и вызовы (12.10).
  if (request) journalA2a(request, 'jsonrpc', Date.now(), { op: 'card', version: versionOf(request) });
  return withCors(NextResponse.json(buildAgentCard(publicBase()), { headers: { 'Cache-Control': 'public, max-age=3600' } }));
}

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  let version = versionOf(request);
  // Каждый исход — в журнал A2A, включая отказы до диспетчера.
  const note = (f: Omit<JournalFields, 'version'>) => journalA2a(request, 'jsonrpc', startedAt, { version, ...f });
  const reply = (res: NextResponse) => withCors(res, version);
  // Клиент — до тела и до модели (13.12): закрытый агент — 403, предел — 429.
  const refusal = clientGate(request);
  if (refusal) {
    note({ op: 'invalid', errorCode: refusal.code });
    return reply(jsonrpcRefusalResponse(null, refusal));
  }
  if (!version.ok) {
    note({ op: 'invalid', errorCode: 'VersionNotSupported' });
    return reply(NextResponse.json(
      versionNotSupported(version.requested),
      { status: 400 },
    ));
  }

  const raw = await readBodyLimited(request);
  if (raw === null) {
    note({ op: 'invalid', errorCode: 'BodyTooLarge' });
    return reply(NextResponse.json(jsonrpcError(null, A2A_ERROR.InvalidRequest.code, `Invalid Request: тело больше ${MAX_BODY_BYTES / 1024} КБ`), { status: 413 }));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    note({ op: 'invalid', errorCode: 'ParseError' });
    return reply(NextResponse.json(jsonrpcError(null, A2A_ERROR.ParseError.code, 'Parse error: тело не JSON'), { status: 400 }));
  }
  if (Array.isArray(parsed)) {
    note({ op: 'invalid', errorCode: 'InvalidRequest' });
    return reply(NextResponse.json(jsonrpcError(null, A2A_ERROR.InvalidRequest.code, 'Invalid Request: A2A не определяет пакетных запросов — один запрос на POST')));
  }

  const msg = classifyMessage(parsed);
  if (msg.kind === 'invalid') {
    note({ op: 'invalid', errorCode: 'InvalidRequest' });
    return reply(NextResponse.json(jsonrpcError(msg.id, A2A_ERROR.InvalidRequest.code, `Invalid Request: ${msg.reason}`)));
  }
  // Уведомления и чужие ответы — принять молча, как велит JSON-RPC.
  if (msg.kind === 'notification' || msg.kind === 'response') {
    note({ op: 'notification' });
    return reply(new NextResponse(null, { status: 202 }));
  }

  const op = readOperation(msg.method);
  if (version.ok) version = versionForMethod(version, msg.method);
  if (!version.ok) {
    return reply(NextResponse.json(
      versionNotSupported(version.requested),
      { status: 400 },
    ));
  }
  if (!op) {
    note({ op: 'invalid', errorCode: 'MethodNotFound', method: msg.method });
    // MCP-клиент, пришедший сюда, получает адрес MCP, а не только список методов A2A.
    const mcp = MCP_METHOD_NAMES.has(msg.method) ? `${publicBase()}/api/mcp` : null;
    const text = `Method not found: ${msg.method.slice(0, 80)}${mcp ? `. Это адрес A2A; MCP-сервер Ведара — ${mcp}` : ''}`;
    return reply(NextResponse.json(jsonrpcError(msg.id, A2A_ERROR.MethodNotFound.code, text, { methods: A2A_METHOD_NAMES, ...(mcp ? { mcp } : {}) })));
  }

  try {
    const out = await handleA2A(op, msg.params, { version: version.version }, { executors: buildExecutors(request), store: a2aTaskStore });
    note({ op, out });
    return reply(NextResponse.json(out.ok
      ? jsonrpcSuccess(msg.id, out.result)
      : jsonrpcError(msg.id, out.error.code, out.error.message, jsonrpcErrorData(out.error, version.version))));
  } catch (err) {
    if (err instanceof A2aClientThrottledError) {
      note({ op, errorCode: A2A_CLIENT_RATE_LIMITED_CODE });
      return reply(jsonrpcRefusalResponse(msg.id, rateLimitedRefusal(err.retryAfterSec)));
    }
    note({ op, errorCode: 'Internal' });
    // Наружу — общий текст; подробность — в лог (§4.0: отказ не глушится).
    const code = (err as { code?: unknown })?.code;
    console.error('[a2a] операция упала:', op, typeof code === 'string' ? logText(code, 10) : '', logText(err instanceof Error ? err.message : err, 300));
    return reply(NextResponse.json(jsonrpcError(msg.id, A2A_ERROR.Internal.code, MCP_INTERNAL_ERROR_TEXT)));
  }
}
