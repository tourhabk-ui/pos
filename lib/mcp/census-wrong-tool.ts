/**
 * Общие правила переписи воронки и склеек MCP (#4292):
 *  - коды отказов пишущих инструментов «нужен другой инструмент» — один
 *    источник для app/api/mcp/route.ts и app/api/cron/mcp-census/route.ts;
 *  - форматирование одной строки воронки с абсолютными числами и пометкой
 *    «вызовов не было» на пустом журнале (§4.0).
 */

export const WRONG_TOOL_ERROR_CODES = [
  'invalid_args:tour',
  'invalid_args:accommodation',
  'invalid_args:destination',
  'tour_not_found',
  'tour_ambiguous',
  'stay_not_found',
  'stay_ambiguous',
  'stay_other_path',
] as const;

export type WrongToolErrorCode = (typeof WRONG_TOOL_ERROR_CODES)[number];

export interface McpFunnelNumbers {
  caller_days: number;
  write_caller_days: number;
  /**
   * Из пишущих — те, кто передал хоть один аргумент. Вызов заявки без единого
   * аргумента — не попытка оставить заявку: так по кругу зовут все инструменты
   * проверяльщики каталогов. Перепись 22.12: «пишущие 8», и все восемь — пустые
   * вызовы; строка воронки читалась как «восемь агентов не дошли до черновика».
   */
  write_with_args_caller_days: number;
  drafts_created: number;
  drafts_opened: number;
  drafts_sent: number;
  drafts_expired: number;
}

export interface McpFunnelSummary extends McpFunnelNumbers {
  empty: boolean;
  status: 'ok' | 'вызовов не было';
  summary: string;
}

function pct(part: number, whole: number): string {
  if (whole <= 0) return '';
  return ` (${Math.round((part / whole) * 100)}%)`;
}

/**
 * Одна строка воронки на окно с абсолютными числами (при малом трафике доли
 * без абсолютных чисел скрывают шум). Пустой журнал — честные нули с пометкой
 * «вызовов не было», а не отказ переписи (§4.0).
 */
export function buildFunnelSummary(n: McpFunnelNumbers, externalCalls: number): McpFunnelSummary {
  const empty = externalCalls === 0 && n.drafts_created === 0;
  if (empty) {
    return {
      ...n,
      empty: true,
      status: 'вызовов не было',
      summary: 'вызовов не было (клиенты 0 → пишущие 0 → с данными 0 → черновик 0 → открыто 0 → отправлено 0)',
    };
  }
  const summary = [
    `клиенты ${n.caller_days}`,
    `пишущие ${n.write_caller_days}${pct(n.write_caller_days, n.caller_days)}`,
    `с данными ${n.write_with_args_caller_days}`,
    `черновик ${n.drafts_created}`,
    `открыто ${n.drafts_opened}${pct(n.drafts_opened, n.drafts_created)}`,
    `отправлено ${n.drafts_sent}${pct(n.drafts_sent, n.drafts_created)}`,
  ].join(' → ') + ` (истекло ${n.drafts_expired})`;
  return { ...n, empty: false, status: 'ok', summary };
}
