/**
 * Текст ответа — ещё и полем `text` в structuredContent (01.01.2027).
 *
 * Клиент, получивший `structuredContent`, бывает показывает модели только его,
 * а `content` не показывает вовсе. Так делает Claude: на get_guardian_context
 * по вулкану Горелый модель увидела цвет места и заголовки предупреждений, а
 * опасностей, кодов KVERT и КФ ЕГС, условий парка и ссылки на Ведар в её
 * ответе не было — они стояли только в тексте. У заявок так же терялись слова,
 * что заявка ещё не отправлена и что человеку дать.
 *
 * Поэтому всё, что сказано текстом, лежит и в полях. У search, fetch, статуса
 * и отмены заявки текст — это сам JSON тех же полей, повторять его незачем.
 *
 * Чистый модуль. Сторож: tests/unit/mcp-place-status.test.ts.
 */
import { CONNECTOR_TOOL_NAMES } from '@/lib/mcp/connector-tools';
import { REQUEST_STATUS_TOOL_NAME } from '@/lib/mcp/request-status';
import { resolveToolAliasDetailed } from '@/lib/mcp/unknown-tool';
import { CHANGE_REQUEST_TOOL_NAME } from '@/lib/mcp/change-request';

const textIsSameJson = (tool: string): boolean =>
  CONNECTOR_TOOL_NAMES.has(tool) || tool === REQUEST_STATUS_TOOL_NAME || tool === CHANGE_REQUEST_TOOL_NAME;

/** Поля ответа вместе с его текстом; `parts` — все элементы `content` по порядку. */
export function withAnswerText(
  tool: string,
  structured: Record<string, unknown>,
  parts: ReadonlyArray<{ text: string }>,
): Record<string, unknown> {
  // Имя приходит как его назвал клиент: «vedar:fetch» — тот же fetch.
  if (textIsSameJson(resolveToolAliasDetailed(tool)?.name ?? tool)) return structured;
  return { ...structured, text: parts.map((p) => p.text).join('') };
}
