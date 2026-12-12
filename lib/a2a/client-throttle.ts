/**
 * Предел на одного внешнего A2A-клиента и чёрный список по имени агента.
 *
 * Повод — «Пульс Ведара» 13.12 (слово владельца через Сыщика: «напиши пусть
 * прижмет»): за ночь 00:00–07:48 по Камчатке в A2A пришло 455 обращений от
 * 8 агентов, около одного в минуту, и 80 из них дошли до Кузьмича (вчера за
 * сутки 693 / 517). Цикл крутил `Oliver-World-Agent-Network`.
 *
 * До этой правки у A2A было два предела, оба — на адрес и оба только у текста
 * (app/api/a2a/_shared): 10 вопросов в минуту и 40 в сутки. Агент, который
 * спрашивает раз в минуту, в минутный предел не упирается никогда, а
 * суточные 40 — это 40 вызовов модели с одного адреса. Инструменты (DataPart)
 * и чтение задач не ограничивались ничем, кроме MCP-лимита инструмента.
 *
 * Здесь — три линии, все ДО разбора тела и до модели:
 *  1. Чёрный список по имени агента (User-Agent, без учёта регистра):
 *     `Oliver-World-Agent-Network` и всё из env `A2A_BLOCKED_AGENTS`
 *     (через запятую). Ответ — HTTP 403.
 *  2. Предел на клиента (адрес + самоназвание программы из User-Agent) по
 *     всем операциям, кроме визитки: A2A_CLIENT_ALL_LIMITS.
 *  3. Предел на клиента по свободному тексту — то, что идёт к Кузьмичу:
 *     A2A_CLIENT_TEXT_LIMITS. Проверяется в исполнителе разговора, до модели.
 * Сверх предела — HTTP 429 и `Retry-After` в секундах.
 *
 * Свои вызовы (метка владельца в адресе, isSelfMcpCaller) пределов не имеют.
 * Отказ пишется в журнал A2A с кодом из A2A_CLIENT_REFUSAL_CODES: на
 * /hub/admin/a2a он виден, а сводка суток («Пульс», lib/analytics/day-summary)
 * его не считает — иначе цикл снова забивал бы число обращений.
 *
 * Счётчики в памяти процесса, как lib/rate-limit (один процесс Next за
 * start.js). Окна фиксированные: окно начинается с первого запроса клиента.
 *
 * Сторож: tests/unit/a2a-client-throttle.test.ts.
 */

import { agentLabel } from '@/lib/a2a/journal';
import { A2A_CLIENT_BLOCKED_CODE, A2A_CLIENT_RATE_LIMITED_CODE, A2A_CLIENT_REFUSAL_CODES } from '@/lib/a2a/client-refusal-codes';

/** Агенты, которым A2A закрыт всегда (сравнение без учёта регистра, по вхождению в User-Agent). */
export const A2A_DEFAULT_BLOCKED_AGENTS: readonly string[] = ['Oliver-World-Agent-Network'];

export interface WindowLimit {
  windowMs: number;
  max: number;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Все операции A2A одного клиента (кроме визитки): минута, час, сутки. */
export const A2A_CLIENT_ALL_LIMITS: readonly WindowLimit[] = [
  { windowMs: MIN, max: 20 },
  { windowMs: HOUR, max: 40 },
  { windowMs: DAY, max: 120 },
];

/** Свободный текст одного клиента — вопросы Кузьмичу: минута, час, сутки. */
export const A2A_CLIENT_TEXT_LIMITS: readonly WindowLimit[] = [
  { windowMs: MIN, max: 5 },
  { windowMs: HOUR, max: 10 },
  { windowMs: DAY, max: 20 },
];

/** Коды отказа в журнале A2A (error_code); сводка суток их не считает. */
export { A2A_CLIENT_BLOCKED_CODE, A2A_CLIENT_RATE_LIMITED_CODE, A2A_CLIENT_REFUSAL_CODES };

export const A2A_CLIENT_BLOCKED_TEXT =
  'Этому агенту доступ к A2A Ведара закрыт: он повторял запросы по кругу. Туры и маршруты — на https://vedarai.ru. ' +
  'If this is an emergency in Kamchatka, call 112.';
export const A2A_CLIENT_RATE_LIMITED_TEXT =
  'Слишком много запросов от этого агента — повторите позже (см. Retry-After). ' +
  'Too many requests from this agent; retry after the Retry-After delay. If this is an emergency, call 112.';

/** Имена из env `A2A_BLOCKED_AGENTS` (через запятую) вместе с постоянным списком, в нижнем регистре. */
export function blockedAgentNames(raw: string | undefined = process.env.A2A_BLOCKED_AGENTS): string[] {
  const extra = String(raw ?? '').split(',').map((s) => s.trim()).filter((s) => s.length >= 3);
  return [...new Set([...A2A_DEFAULT_BLOCKED_AGENTS, ...extra].map((s) => s.toLowerCase()))];
}

/** Закрыт ли агент: имя из списка входит в User-Agent (без учёта регистра). */
export function isBlockedA2aAgent(userAgent: string | null | undefined, names: readonly string[] = blockedAgentNames()): boolean {
  const ua = (userAgent ?? '').toLowerCase();
  if (!ua) return false;
  return names.some((n) => n && ua.includes(n));
}

/** Ключ клиента: адрес и самоназвание программы (без версии), как в журнале A2A. */
export function a2aClientKey(ip: string, userAgent: string | null | undefined): string {
  return ip + '|' + agentLabel(userAgent).toLowerCase();
}

export type ThrottleVerdict = { ok: true } | { ok: false; retryAfterSec: number };

export interface ClientThrottle {
  /** Взять место клиента во всех окнах; отказ ничего не занимает. */
  take(key: string): ThrottleVerdict;
  /** Только для тестов. */
  reset(): void;
}

const MAX_KEYS = 50_000;

export function createClientThrottle(limits: readonly WindowLimit[], now: () => number = () => Date.now()): ClientThrottle {
  // key → по окну: [начало окна, счёт]
  const store = new Map<string, Array<{ start: number; count: number }>>();

  function prune(t: number): void {
    if (store.size < MAX_KEYS) return;
    for (const [k, w] of store) if (w.every((x, i) => t - x.start >= limits[i].windowMs)) store.delete(k);
  }

  return {
    take(key: string): ThrottleVerdict {
      const t = now();
      prune(t);
      let windows = store.get(key);
      if (!windows) {
        windows = limits.map(() => ({ start: t, count: 0 }));
        store.set(key, windows);
      }
      let retryMs = 0;
      limits.forEach((l, i) => {
        const w = windows![i];
        if (t - w.start >= l.windowMs) { w.start = t; w.count = 0; }
        if (w.count >= l.max) retryMs = Math.max(retryMs, w.start + l.windowMs - t);
      });
      if (retryMs > 0) return { ok: false, retryAfterSec: Math.max(1, Math.ceil(retryMs / 1000)) };
      for (const w of windows) w.count += 1;
      return { ok: true };
    },
    reset(): void {
      store.clear();
    },
  };
}

export const a2aClientThrottle = createClientThrottle(A2A_CLIENT_ALL_LIMITS);
export const a2aClientTextThrottle = createClientThrottle(A2A_CLIENT_TEXT_LIMITS);

/** Отказ клиенту: закрыт по имени или выбрал предел. */
export type ClientRefusal =
  | { kind: 'blocked'; code: typeof A2A_CLIENT_BLOCKED_CODE }
  | { kind: 'rate_limited'; code: typeof A2A_CLIENT_RATE_LIMITED_CODE; retryAfterSec: number };

/** Решение по клиенту на входе роута (до тела). */
export type ClientGate = { ok: true } | ({ ok: false } & ClientRefusal);

export function rateLimitedRefusal(retryAfterSec: number): ClientRefusal {
  return { kind: 'rate_limited', code: A2A_CLIENT_RATE_LIMITED_CODE, retryAfterSec };
}

export function gateA2aClient(input: { ip: string; userAgent: string | null | undefined; self: boolean }): ClientGate {
  if (input.self) return { ok: true };
  if (isBlockedA2aAgent(input.userAgent)) return { ok: false, kind: 'blocked', code: A2A_CLIENT_BLOCKED_CODE };
  const v = a2aClientThrottle.take(a2aClientKey(input.ip, input.userAgent));
  return v.ok ? { ok: true } : { ok: false, kind: 'rate_limited', code: A2A_CLIENT_RATE_LIMITED_CODE, retryAfterSec: v.retryAfterSec };
}

/**
 * Брошен исполнителем разговора, когда клиент выбрал предел текста: роут
 * отвечает 429 с Retry-After, модель не зовётся.
 */
export class A2aClientThrottledError extends Error {
  readonly retryAfterSec: number;
  constructor(retryAfterSec: number) {
    super('a2a client text limit');
    this.name = 'A2aClientThrottledError';
    this.retryAfterSec = retryAfterSec;
  }
}

/** Тело отказа JSON-RPC: код −32000 (ошибка сервера JSON-RPC) с причиной, без кодов A2A −32001…−32099. */
export function jsonrpcClientRefusal(id: string | number | null, gate: ClientRefusal): Record<string, unknown> {
  const blocked = gate.kind === 'blocked';
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32000,
      message: blocked ? A2A_CLIENT_BLOCKED_TEXT : A2A_CLIENT_RATE_LIMITED_TEXT,
      data: blocked ? { reason: 'CLIENT_BLOCKED' } : { reason: 'RATE_LIMITED', retryAfterSeconds: (gate.kind === 'rate_limited' ? gate.retryAfterSec : 0) },
    },
  };
}

/** Тело отказа REST: google.rpc.Status (PERMISSION_DENIED / RESOURCE_EXHAUSTED) с ErrorInfo. */
export function restClientRefusal(gate: ClientRefusal): Record<string, unknown> {
  const blocked = gate.kind === 'blocked';
  return {
    error: {
      code: blocked ? 403 : 429,
      status: blocked ? 'PERMISSION_DENIED' : 'RESOURCE_EXHAUSTED',
      message: blocked ? A2A_CLIENT_BLOCKED_TEXT : A2A_CLIENT_RATE_LIMITED_TEXT,
      details: [{
        '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
        reason: blocked ? 'CLIENT_BLOCKED' : 'RATE_LIMITED',
        domain: 'vedarai.ru',
        ...(blocked ? {} : { metadata: { retryAfterSeconds: String((gate.kind === 'rate_limited' ? gate.retryAfterSec : 0)) } }),
      }],
    },
  };
}

/** HTTP-статус и заголовки отказа: 403 — закрыт, 429 и Retry-After — предел. */
export function clientRefusalInit(gate: ClientRefusal): { status: number; headers: Record<string, string> } {
  if (gate.kind === 'blocked') return { status: 403, headers: {} };
  return { status: 429, headers: { 'Retry-After': String(gate.retryAfterSec) } };
}
