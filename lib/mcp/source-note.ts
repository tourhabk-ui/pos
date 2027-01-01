/**
 * Инструмент ответил, а его источник — нет. Вызов при этом выполнен, не упал:
 * агент получил честный ответ «табло не прочиталось» или прошлый снимок. В
 * журнале это видно кодом у выполненного вызова (`mcp_tool_calls.error_code`
 * при `ok = true`), а в выгрузке — словами. До 25.12 такие вызовы были
 * неотличимы от обычных.
 */
export const SOURCE_NOTES = {
  airport_unread: 'выполнено, но сайт аэропорта не ответил',
  airport_held: 'выполнено по прошлому снимку табло: сайт аэропорта не ответил вовремя',
  nothing_found: 'выполнено, но по запросу ничего не нашлось',
} as const;

export type SourceNote = keyof typeof SOURCE_NOTES;

/** Код пустого ответа: данных по запросу нет (#4947). Ставит lib/mcp/nothing-found. */
export const NOTHING_FOUND: SourceNote = 'nothing_found';
/** У каких инструментов пустой ответ отличим от полного; у прочих — «не различаем», не ноль. */
export const EMPTY_AWARE_TOOLS = ['get_tours', 'get_tour_details', 'get_place_info', 'get_guardian_context', 'search'] as const;

/** Исход выполненного вызова словами; незнакомый код слов не меняет. */
export function okOutcome(code: string | null | undefined): string {
  return code && Object.prototype.hasOwnProperty.call(SOURCE_NOTES, code) ? SOURCE_NOTES[code as SourceNote] : 'выполнено';
}
