/**
 * GET /api/admin/analytics/mcp/export?from=ГГГГ-ММ-ДД&to=ГГГГ-ММ-ДД — журнал
 * вызовов MCP файлом за выбранные дни (lib/admin/journal-export).
 *
 * Род вызова (внешний, свой, проверка) и отказ против сбоя считаются тем же
 * правилом, что числа страницы (probeCallSql, REFUSAL_KINDS). Из аргументов в
 * журнале только главный: значение — у читающих инструментов, с вычищенными
 * телефоном и почтой; у заявок — одно имя аргумента. Старше 90 суток уборка
 * стирает связь с программой и значение: такие строки идут как «не известно».
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { exportJournal, type JournalSource } from '@/lib/admin/journal-export';
import { REFUSAL_KINDS } from '@/lib/mcp/call-log';
import { okOutcome } from '@/lib/mcp/source-note';
import { PROBE_PARAMS, probeCallSql } from '@/lib/mcp/probe-clients';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface Row extends Record<string, unknown> { ok: boolean; is_self: boolean; is_probe: boolean; error_kind: string | null; error_code?: string | null }

const REFUSALS: readonly (string | null)[] = REFUSAL_KINDS;

const CALLS: JournalSource<Row> = {
  name: 'mcp',
  table: 'mcp_tool_calls',
  sql: `SELECT to_char(t.created_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI:SS') AS at,
               COALESCE(c.client_name, c.ua_family, 'не известно') AS client, c.client_version,
               t.is_self, ${probeCallSql('t', '$4', '$5', '$6')} AS is_probe,
               t.tool, t.requested_tool, t.arg_key, t.arg_value, t.ok, t.error_kind, t.error_code, t.duration_ms
          FROM mcp_tool_calls t
          LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
         WHERE t.created_at >= $1::timestamptz AND t.created_at < $2::timestamptz
         ORDER BY t.created_at, t.id LIMIT $3::int`,
  params: PROBE_PARAMS,
  headers: {
    at: 'Время по Камчатке', client: 'Программа', client_version: 'Версия программы', origin: 'Кто это',
    tool: 'Инструмент', requested_tool: 'Запрошенное имя', arg_key: 'Главный аргумент', arg_value: 'Значение аргумента',
    outcome: 'Исход', error_kind: 'Род ошибки', error_code: 'Код ошибки', duration_ms: 'Длительность, мс',
  },
  toFileRow: (r) => ({
    ...r,
    origin: r.is_self ? 'свой' : r.is_probe ? 'проверка' : 'внешний',
    outcome: r.ok ? okOutcome(r.error_code) : REFUSALS.includes(r.error_kind) ? 'отказ' : 'сбой',
  }),
};

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  return exportJournal(request, () => CALLS);
}
