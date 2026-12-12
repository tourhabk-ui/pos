/**
 * Разворот HTML-сущностей в тексте тревоги — при чтении, один проход.
 *
 * Кавычки из сводок МЧС иногда приезжают сущностями: в RSS-заголовке
 * `&quot;поселок Палана&quot;`, а в `yandex:full-text` после одного
 * разворота экранированной разметки остаётся `&quot;` (исходное
 * `&amp;quot;`). Такие строки уже лежат в `external_alerts` и в
 * `location_real_time_status.active_alerts`. Prod-данные не переписываем
 * и миграцию не гоняем: разворачиваем при чтении, перед показом человеку,
 * агенту, пушу или MCP.
 *
 * React в тексте экранирует `&` ещё раз, и без разворота на экране видно
 * буквальное `&quot;`. `dangerouslySetInnerHTML` не используем.
 *
 * Разворот — общий `decodeHtmlEntities` (один проход). Уже чистая строка
 * не меняется. `&amp;lt;` остаётся строкой `&lt;`, а не тегом.
 */
import { decodeHtmlEntities } from '@/lib/html/entities';

export function decodeAlertText(s: string): string {
  return decodeHtmlEntities(s);
}

export function decodeAlertTextOpt(s: string | null | undefined): string | null {
  if (s == null) return null;
  return decodeHtmlEntities(s);
}

export function decodeAlertLines(lines: readonly string[] | null | undefined): string[] {
  if (!lines) return [];
  return lines.map(decodeAlertText);
}
