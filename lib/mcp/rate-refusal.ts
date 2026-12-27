/**
 * Отказ по лимиту, который агент может исполнить (#4722).
 *
 * До 27.12 ответ был один на все случаи — «подождите минуту и повторите»: без
 * числа и без поля. Окно фиксированное, и ждать на деле бывает от секунды до
 * минуты, а у заявок — до часа. Теперь отказ называет предел и точное время.
 *
 * `structuredContent` — не у всех. Инструмент с `outputSchema` обещает форму
 * ответа, и клиент на TypeScript сверяет с ней и отказ: не подошёл — вместо
 * отказа агент видит ошибку протокола. У заявок поля ложатся в их же форму, у
 * остальных таких инструментов (search, fetch, оценка места, статус) время
 * стоит только в тексте.
 *
 * Чистый модуль. Сторож: tests/unit/mcp-rate-limit.test.ts.
 */

import { PUBLIC_MCP_TOOLS, WRITE_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { writeStructured } from '@/lib/mcp/test-run';

/** Чей предел выбран: вызовы в минуту, черновики заявок в час, заявки в час. */
export type LimitKind = 'read' | 'draft' | 'write';

export interface RateRefusal { text: string; retryAfterSeconds: number; structured?: Record<string, unknown> }

const SAID: Readonly<Record<LimitKind, string>> = {
  read: 'Слишком много запросов с этого адреса: лимит',
  draft: 'Слишком много черновиков заявок с этого адреса: лимит',
  write: 'Слишком много заявок с этого адреса: лимит',
};

/** Имена инструментов, чья форма ответа не допускает чужих полей без обязательных. */
const FIXED_FORM = new Set<string>(PUBLIC_MCP_TOOLS
  .filter((t) => 'outputSchema' in t && t.outputSchema !== undefined)
  .map((t) => t.name));

export function rateRefusal(input: { kind: LimitKind; limit: number; resetAt: number; tool: string; now?: number }): RateRefusal {
  const retryAfterSeconds = Math.max(1, Math.ceil((input.resetAt - (input.now ?? Date.now())) / 1000));
  const perMinute = input.kind === 'read';
  const wait = perMinute ? `${retryAfterSeconds} с` : `${Math.ceil(retryAfterSeconds / 60)} мин`;
  const text = `${SAID[input.kind]} ${input.limit} ${perMinute ? 'вызовов в минуту' : 'в час'}. Повторите через ${wait}.`;
  const fields = { reason: 'rate_limited', retryAfterSeconds, ...(perMinute ? { limitPerMinute: input.limit } : { limitPerHour: input.limit }) };
  if (WRITE_TOOL_NAMES.has(input.tool)) {
    return { text, retryAfterSeconds, structured: { ...writeStructured(false, [], { error: { code: 'rate_limited', message: text } }), ...fields } };
  }
  return { text, retryAfterSeconds, ...(FIXED_FORM.has(input.tool) ? {} : { structured: fields }) };
}
