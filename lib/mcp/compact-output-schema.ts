/**
 * lib/mcp/compact-output-schema.ts — схема ответа инструмента в tools/list без
 * описаний полей (#4238).
 *
 * Замер 08.12: `tools/list` весил 83,5 тыс. символов, и половина — схемы ответа
 * (`outputSchema`): одна и та же схема заявки шесть раз по 4,3 тыс., схема
 * статуса заявки 9 тыс. Хост кладёт список в контекст каждого разговора.
 * Клиенту схема ответа нужна, чтобы знать поля и проверять `structuredContent`:
 * для этого хватает типов, `required` и `enum`, а смысл полей сказан текстом
 * ответа и в `instructions`.
 *
 * Поэтому наружу схема уходит без `description` у полей — кроме тех, где
 * пометка несёт правило, которое агент обязан знать, даже если текст ответа
 * он не прочитал (`OUTPUT_FIELD_NOTES_KEPT`): ссылку отдать человеку и не
 * публиковать, ссылку не открывать за человека, места не обещать, ключ
 * подписи хранить. Набор полей, типы и обязательность не меняются: ответ,
 * верный старой схеме, верен и сжатой.
 *
 * Сами схемы в коде остаются с описаниями — это документация полей для того,
 * кто пишет исполнителя; сжатие — одно правило при выдаче наружу.
 */

/** Поля, чья пометка уходит наружу: в ней правило, а не пересказ поля. */
export const OUTPUT_FIELD_NOTES_KEPT: ReadonlySet<string> = new Set([
  // Страница заявки: отдать человеку, не публиковать (WRITE_OUTPUT_SCHEMA, статус заявки).
  'status_page',
  'page',
  // Ссылка подключить MAX: отдать человеку, не публиковать.
  'max_link',
  // Черновик заявки: ссылку не открывать за человека.
  'url',
  // Дату открыл Ведар, а не оператор: места не обещать.
  'seats_origin',
  // Ключ подписи уведомлений: показан один раз, хранить, не публиковать.
  'signing_secret',
  // Согласие отметили на странице заявки, а кто отметил — не проверено (§0:
  // чего не знаем — так и говорим). В тексте ответа этой оговорки нет —
  // ревью безопасности #4252.
  'consent',
  // Черновик, не бронь: внешняя модель читала outcome "accepted" как подтверждение (issue #5002).
  'outcome',
  'is_confirmed_booking',
  'human_action_required',
  'accepted',
]);

function compact(node: unknown, field: string | null): unknown {
  if (Array.isArray(node)) return node.map((x) => compact(x, null));
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'description') {
      if (field !== null && OUTPUT_FIELD_NOTES_KEPT.has(field)) out[key] = value;
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([name, sub]) => [name, compact(sub, name)]),
      );
      continue;
    }
    out[key] = compact(value, null);
  }
  return out;
}

/** Схема ответа для tools/list: без описаний полей, кроме несущих правило. */
export function compactOutputSchema(schema: unknown): unknown {
  return compact(schema, null);
}
