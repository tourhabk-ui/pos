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
} as const;

export type SourceNote = keyof typeof SOURCE_NOTES;

/** Исход выполненного вызова словами; незнакомый код слов не меняет. */
export function okOutcome(code: string | null | undefined): string {
  return code && Object.prototype.hasOwnProperty.call(SOURCE_NOTES, code) ? SOURCE_NOTES[code as SourceNote] : 'выполнено';
}
