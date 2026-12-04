/**
 * lib/funnel/request-door.ts — дверь заявки для шага request_submitted (#3951).
 *
 * Дверь — тот же канал, что у лида (`leads.source_channel`, lib/leads/channel):
 * заявка через инструменты Ведара несёт записанный вход вызова (MCP, A2A, чат
 * Кузьмича — lib/leads/entry-context), и он весит больше двери, которую
 * назвал исполнитель: жильё из чата Кузьмича в Telegram — `telegram`, а не
 * `mcp`. Вне вызова инструмента — дверь исполнителя (форма сайта, планер).
 */
import { currentLeadEntry } from '@/lib/leads/entry-context';
import { normalizeLeadChannel } from '@/lib/leads/channel';

export function requestDoor(fallback: string): string {
  const ctx = currentLeadEntry();
  return ctx ? normalizeLeadChannel({ source_data: { entry: ctx.entry } }) : fallback;
}
