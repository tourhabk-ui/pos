/**
 * Лишнее поле в вызове внешнего агента — отказ с именами, а не тишина (#5112).
 *
 * До этого `price_override`, `auto_confirm` или опечатка в имени фильтра
 * отбрасывались молча, и агент считал, что его условие учтено: человек слышал
 * «нашёл туры до 10 000», хотя цены в вызове инструмент не видел.
 *
 * Правило стоит на двери MCP и A2A, а не в схемах: те же схемы читает модель
 * Кузьмича, и отказ там стоил бы туристу лишнего хода.
 *
 * Принимается то, что объявлено в tools/list, и то, что сервер читает под
 * другим именем: синонимы чтения берутся из самих схем, синонимы заявок — у
 * того кода, который их читает. Поля, которые сервер раньше знал, хосты держат
 * в старых списках: они названы поимённо и по-прежнему не мешают.
 *
 * Сторож: tests/unit/mcp-strict-args.test.ts.
 */
import { TOOL_REGISTRY } from '@/lib/kuzmich/tool-schemas';
import { TRIP_REQUEST_SYNONYMS } from '@/lib/agent/trip-request';
import { unknownFields } from '@/lib/mcp/input-refusal';
import { McpUserError } from '@/lib/mcp/jsonrpc';
import { CALLABLE_TOOL_INPUTS, WRITE_TOOL_NAMES } from '@/lib/mcp/public-tools';

/** Поля, которых в tools/list нет, а вызов с ними законен. */
const ALSO_READ: Readonly<Record<string, readonly string[]>> = {
  create_trip_request: TRIP_REQUEST_SYNONYMS,
  create_lead: ['participants'],
  // Места в машине продавались до 13.10: агент со старым списком получает прайс.
  search_transfers: ['from', 'to', 'date', 'seats'],
};
/** Код подтверждения проката (до 17.11): больше не читается, у старых агентов остался. */
const RETIRED_WRITE_ARGS = ['confirmation'] as const;

/** Имена полей, которые принимает zod-схема на входе: до `transform` и `refine`. */
function schemaFields(schema: unknown): string[] {
  let node = schema as { shape?: Record<string, unknown>; def?: { in?: unknown } } | undefined;
  while (node && !node.shape && node.def?.in) node = node.def.in as typeof node;
  return Object.keys(node?.shape ?? {});
}

/** Всё, что инструмент принимает, — с синонимами; null — такого инструмента нет. */
export function acceptedArgs(tool: string): string[] | null {
  const input = CALLABLE_TOOL_INPUTS.get(tool);
  if (!input) return null;
  return [...new Set([
    ...input.fields,
    ...schemaFields(TOOL_REGISTRY[tool]?.schema),
    ...(ALSO_READ[tool] ?? []),
    ...(WRITE_TOOL_NAMES.has(tool) ? RETIRED_WRITE_ARGS : []),
  ])];
}

/**
 * Отказ вызову с лишними полями; null — лишнего нет. Обязательные поля названы
 * тут же: лишнее поле чаще всего и есть обязательное под чужим именем, и второй
 * отказ «не хватает name» агенту не понадобится.
 */
export function extraArgsRefusal(tool: string, args: Readonly<Record<string, unknown>>): string | null {
  const accepted = acceptedArgs(tool);
  if (!accepted) return null;
  const known = new Set([...accepted, 'test']);
  if (Object.keys(args).every((k) => known.has(k))) return null;
  // Имя поля пишет агент: в ответ идёт только похожее на имя, остальное — словами.
  const named = unknownFields(args, accepted);
  const { fields, required } = CALLABLE_TOOL_INPUTS.get(tool)!;
  const optional = fields.filter((f) => !required.includes(f));
  const ru = [
    `Вызов ${tool} не выполнен: в запросе есть поля, которых у инструмента нет${named.length > 0 ? `: ${named.join(', ')}` : ''}. Уберите их или назовите по схеме и повторите вызов.`,
    required.length > 0 ? `Обязательные поля: ${required.join(', ')}.` : '',
    optional.length > 0 ? `Необязательные: ${optional.join(', ')}.` : required.length > 0 ? '' : 'Полей у инструмента нет: вызывайте без аргументов.',
  ];
  const en = [
    `${tool} was not run. Unknown fields in the request${named.length > 0 ? `: ${named.join(', ')}` : ''}. Remove or rename them per the schema and call again.`,
    required.length > 0 ? `Required: ${required.join(', ')}.` : '',
    optional.length > 0 ? `Optional: ${optional.join(', ')}.` : required.length > 0 ? '' : 'The tool takes no arguments.',
  ];
  return [...ru.filter(Boolean), '', ...en.filter(Boolean)].join('\n');
}

/** Отказ инструмента с припиской о лишних полях: агент чинит всё разом. Сбой — не отказ, идёт как есть. */
export function withExtraArgs(err: unknown, extra: string): unknown {
  return err instanceof McpUserError ? new McpUserError(`${err.message}\n\n${extra}`, err.code) : err;
}
