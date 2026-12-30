/**
 * Общее для двух биндингов A2A (JSON-RPC в ./route.ts, HTTP+JSON в ./v1):
 * версия из заголовка, исполнители и CORS. Не роут (без HTTP-методов).
 *
 * Исполнение инструмента — ровно то же, что у MCP `tools/call`
 * (runPublicTool): лимиты, журнал mcp_tool_calls, стражи записи, ссылка
 * «продолжить в Ведаре». Один мозг — три протокола (чат, MCP, A2A).
 *
 * Свободный текст идёт к Кузьмичу (lib/a2a/chat) под своим лимитом: каждый
 * такой вопрос — вызов модели, и анонимный агент не должен уметь жечь его
 * бесконечно. Чтение инструментов — 30 в минуту на адрес (как MCP), текст —
 * 10 в минуту.
 */

import { NextRequest, NextResponse } from 'next/server';
import { runPublicTool } from '@/app/api/mcp/route';
import { answerAgentMessage, withEmergencyBlock, A2A_IP_DAILY_LIMIT_TEXT, A2A_DOORS_STOP_TEXT } from '@/lib/a2a/chat';
import { a2aChatGuard } from '@/lib/ai/anon-chat-guard';
import type { A2AExecutors, A2AResult } from '@/lib/a2a/handle';
import { logA2aRequest, sendMessageFacts, type A2aBinding, type A2aJournalOp } from '@/lib/a2a/journal';
import { logA2aDialog } from '@/lib/a2a/dialog-log';
import { A2A_VERSION_HEADER, readVersion, type A2AError, type VersionRead } from '@/lib/a2a/wire';
import { createRateLimiter, getTrustedClientIp, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { isSelfMcpCaller } from '@/lib/analytics/self-visit';
import { getPublicBaseUrl } from '@/lib/config';
import { markAiLinks } from '@/lib/leads/ai-link-mark';
import {
  A2A_CLIENT_RATE_LIMITED_TEXT, A2aClientThrottledError, a2aClientKey, a2aClientTextThrottle, clientRefusalInit, gateA2aClient,
  jsonrpcClientRefusal, restClientRefusal, type ClientRefusal,
} from '@/lib/a2a/client-throttle';

const chatLimiter = createRateLimiter({ windowMs: 60_000, max: 10 });

export const CHAT_RATE_LIMITED_TEXT = 'Слишком много вопросов с этого адреса — подождите минуту и повторите.';

export function buildExecutors(request: NextRequest): A2AExecutors {
  // IP — из заголовка прокси (x-real-ip), не из X-Forwarded-For: тот пишет
  // сам клиент (сверка MCP 29.09).
  const ip = getTrustedClientIp(request.headers);
  const userAgent = request.headers.get('user-agent') ?? '';
  // Свой клиент (метка владельца в адресе) — вне счёта спроса, как у MCP.
  const self = isSelfMcpCaller(request.nextUrl);
  return {
    // `via: 'a2a'` — заявка запишет вход A2A, а не MCP (08.11): тот же
    // исполнитель, другой путь, и владелец различает их в списке заявок.
    runTool: (toolName, rawArguments) => runPublicTool({ toolName, rawArguments, ip, userAgent, self, via: 'a2a' }),
    chat: async (text, history, contextId) => {
      // Отказ по лимиту — без записи в журнал общения: он виден в журнале
      // запросов, а его текст дал бы спамеру писать в базу без предела.
      if (!chatLimiter.check(`a2a-chat:${ip}`)) return { ok: false, text: CHAT_RATE_LIMITED_TEXT, rejected: true };
      // Предел текста на клиента (адрес + имя агента, lib/a2a/client-throttle,
      // 13.12): агент на цикле «вопрос в минуту» упирается в 429 с Retry-After
      // и до модели не доходит. Вопрос о беде сверх предела — блок 112 без модели.
      if (!self) {
        const v = a2aClientTextThrottle.take(a2aClientKey(ip, userAgent));
        if (!v.ok) {
          const sos = withEmergencyBlock(A2A_CLIENT_RATE_LIMITED_TEXT, text);
          if (sos !== A2A_CLIENT_RATE_LIMITED_TEXT) return { ok: true, text: sos };
          throw new A2aClientThrottledError(v.retryAfterSec);
        }
      }
      // Сутки и доля бюджета (lib/ai/anon-chat-guard, проверка безопасности
      // 26.11): разговор агента молчит раньше общего стопа, и один адрес не
      // съедает день. Пределы держат и вопрос о беде: признак беды — слова в
      // тексте, а текст пишет сам клиент, и «sos» в конце вопроса выключал бы
      // счёт (ревью безопасности PR #3837). Сверх предела вопрос о беде
      // получает готовый блок 112 и советы без вызова модели. Отказы — без
      // записи в журнал общения.
      if (await a2aChatGuard.dailyStopped()) return { ok: true, text: withEmergencyBlock(A2A_DOORS_STOP_TEXT, text) };
      if (!a2aChatGuard.takeIpSlot(ip)) {
        const sos = withEmergencyBlock(A2A_IP_DAILY_LIMIT_TEXT, text);
        if (sos !== A2A_IP_DAILY_LIMIT_TEXT) return { ok: true, text: sos };
        return { ok: false, text: A2A_IP_DAILY_LIMIT_TEXT, rejected: true, reason: 'daily_limit' };
      }
      a2aChatGuard.countAnonCall();
      const startedAt = Date.now();
      const answer = await answerAgentMessage(text, history, { conversationKey: contextId ?? null, self });
      // Журнал общения (решение владельца 13.10): что спросили и что ответили,
      // после redactPII и на 90 суток — lib/a2a/dialog-log.
      logA2aDialog({
        question: text,
        answer: answer.text,
        state: answer.ok ? 'completed' : (answer.rejected ? 'rejected' : 'failed'),
        contextId,
        turn: history.filter((t) => t.role === 'user').length + 1,
        durationMs: Date.now() - startedAt,
        ip,
        clientIp: getTrustedClientIpOrNull(request.headers),
        userAgent,
        self,
      });
      // Ссылки на Ведар — с меткой канала (#4237, lib/leads/ai-link-mark):
      // агент передаст их человеку, и заявка с сайта по такой ссылке знает,
      // что он пришёл от Кузьмича через A2A. Журнал выше пишет ответ без метки.
      return { ...answer, text: markAiLinks(answer.text, 'a2a') };
    },
  };
}

/**
 * Вход клиента до тела (lib/a2a/client-throttle): закрытый по имени агент —
 * 403, выбравший предел — 429 с Retry-After. null — пускать дальше.
 * Свои вызовы (метка владельца) не ограничиваются.
 */
export function clientGate(request: NextRequest): ClientRefusal | null {
  const gate = gateA2aClient({
    ip: getTrustedClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
    self: isSelfMcpCaller(request.nextUrl),
  });
  return gate.ok ? null : gate;
}

/** Отказ клиенту в форме JSON-RPC: статус 403/429, CORS, Retry-After. */
export function jsonrpcRefusalResponse(id: string | number | null, refusal: ClientRefusal): NextResponse {
  const init = clientRefusalInit(refusal);
  return NextResponse.json(jsonrpcClientRefusal(id, refusal), { status: init.status, headers: { ...CORS_HEADERS, ...init.headers } });
}

/** Отказ клиенту в форме REST (google.rpc.Status): статус 403/429, CORS, Retry-After. */
export function restRefusalResponse(refusal: ClientRefusal): NextResponse {
  const init = clientRefusalInit(refusal);
  return NextResponse.json(restClientRefusal(refusal), { status: init.status, headers: { ...CORS_HEADERS, ...init.headers } });
}

/** Версия протокола: заголовок `A2A-Version`, либо тот же query-параметр. */
export function versionOf(request: NextRequest): VersionRead {
  const raw = request.headers.get('a2a-version')
    ?? request.nextUrl.searchParams.get('A2A-Version')
    ?? request.nextUrl.searchParams.get('a2a-version');
  return readVersion(raw);
}

export interface JournalFields {
  op: A2aJournalOp;
  version: VersionRead;
  /** Ответ диспетчера; нет — отказ до него (errorCode) или визитка. */
  out?: A2AResult | null;
  errorCode?: string | null;
  /** Имя неизвестного метода или «ГЛАГОЛ /путь» — только при MethodNotFound. */
  method?: string | null;
}

/** Код ошибки для журнала; у InvalidParams — с причиной: `InvalidParams:no_parts` (#4723). */
function errorCodeOf(err: A2AError): string {
  return err.journalReason ? `${err.kind}:${err.journalReason}` : err.kind;
}

/**
 * Факт запроса — в журнал A2A (lib/a2a/journal): кто пришёл, что просил, чем
 * кончилось, сколько заняло. Зовётся на КАЖДОМ исходе роута, включая отказы
 * до диспетчера: агент, упёршийся в версию или в размер тела, — тоже
 * «заходит из ИИ», и панель обязана его видеть.
 */
export function journalA2a(request: NextRequest, binding: A2aBinding, startedAt: number, f: JournalFields): void {
  const facts = f.out?.ok && f.op === 'SendMessage' ? sendMessageFacts(f.out.result) : null;
  const ok = f.out ? f.out.ok : !f.errorCode;
  logA2aRequest({
    binding,
    op: f.op,
    version: f.version.ok ? f.version.version : f.version.requested,
    versionDeclared: f.version.ok ? f.version.declared : true,
    ok,
    errorCode: ok ? null : (f.out && !f.out.ok ? errorCodeOf(f.out.error) : (f.errorCode ?? null)),
    input: facts?.input ?? null,
    tool: facts?.tool ?? null,
    state: facts?.state ?? null,
    rejectCode: facts?.reason ?? null,
    contextId: facts?.contextId ?? null,
    durationMs: Date.now() - startedAt,
    method: f.method ?? null,
    ip: getTrustedClientIp(request.headers),
    userAgent: request.headers.get('user-agent') ?? '',
    self: isSelfMcpCaller(request.nextUrl),
  });
}

export function publicBase(): string {
  return getPublicBaseUrl().replace(/\/$/, '');
}

/**
 * CORS на КАЖДОМ ответе, не только на предполёте — как у MCP (проверка
 * 29.09): предполёт без заголовка на самом ответе — обещание без исполнения.
 * Origin не проверяется по той же причине, что у MCP: сервер публичный и
 * анонимный, rebinding чужой странице не даёт ничего сверх прямого запроса.
 */
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, A2A-Version, A2A-Extensions',
};

export function withCors(res: NextResponse, version?: VersionRead): NextResponse {
  res.headers.set('Access-Control-Allow-Origin', '*');
  if (version?.ok) res.headers.set(A2A_VERSION_HEADER, version.version);
  return res;
}

export function optionsResponse(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { Allow: 'GET, POST, DELETE, OPTIONS', ...CORS_HEADERS } });
}
