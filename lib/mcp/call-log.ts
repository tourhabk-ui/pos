/**
 * Журнал вызовов MCP-инструментов (Рост-6 — наблюдаемость MCP-канала).
 *
 * Пишет ФАКТ вызова: инструмент, исход, длительность, суточный hash
 * вызывающего. Аргументы инструментов сюда не попадают by construction —
 * в заявочных лежат имя и телефон туриста (152-ФЗ), а журналу они не нужны:
 * вопрос наблюдаемости — «зовут ли, что зовут, ломается ли», не «кто».
 *
 * Fire-and-forget: сбой журнала не должен ломать ответ агенту — но пишется
 * в лог (lib/mcp/log-failure): молчащий журнал сторож молчания MCP читает как
 * «никто не звал».
 */

import { pool } from '@/lib/db-pool';
import { logMcpFailure } from '@/lib/mcp/log-failure';
import { visitorHash, currentDay } from '@/lib/analytics/visitor-hash';
import { CALLABLE_MCP_TOOL_NAMES } from '@/lib/mcp/public-tools';
import type { ToolAliasKind } from '@/lib/mcp/unknown-tool';
import type { SourceNote } from '@/lib/mcp/source-note';
import { normalizeClientName, normalizeClientVersion, uaFamily } from '@/lib/mcp/client-id';

/**
 * `refused` — отказ ПО ВХОДУ, написанный для агента (McpUserError): кривой
 * телефон, нет согласия, слишком пустая заявка, не те аргументы. До 02.10 он
 * писался как `execution`, и панель MCP показывала «инструмент упал» там, где
 * инструмент сработал правильно и отказал. Два create_lead «с ошибкой» за
 * месяц были неотличимы от двух падений.
 */
export type McpErrorKind = 'rate_limited' | 'unknown_tool' | 'execution' | 'refused';

/**
 * Отказ — инструмент ответил, а не упал: агент передал не то (`refused`),
 * спросил несуществующее (`unknown_tool`) или упёрся в лимит
 * (`rate_limited`). Сбой — всё прочее, и строка без рода тоже: «не знаю»
 * считается против нас, а не в нашу пользу (§4.0).
 *
 * Владелец 08.10 прислал панель: у get_place_info 16 ошибок, у
 * get_tour_details 8. Из 36 внешних ошибок месяца сбоем после 04.10 не было
 * ни одной — красная колонка складывала падения с отказами по входу, и
 * чинить было нечего, а выглядело как поломка. Одно правило на панель и
 * перепись.
 */
export const REFUSAL_KINDS: readonly McpErrorKind[] = ['refused', 'unknown_tool', 'rate_limited'];

export interface McpCallLogEntry {
  tool: string;
  ok: boolean;
  errorKind?: McpErrorKind;
  durationMs?: number;
  ip: string;
  userAgent: string;
  /** Имя, которое просил клиент, когда инструмента нет (unknown_tool). */
  requestedTool?: string;
  /**
   * Имя пришло алиасом (21.11): род пишется в requested_tool как
   * `алиас: префикс` / `алиас: написание` / `алиас: старое имя` (#4293) — без самого текста, без миграции.
   * Панель неизвестных имён читает только error_kind = 'unknown_tool', поэтому
   * эти строки туда не попадают.
   */
  aliasKind?: ToolAliasKind | null;
  /** Свой клиент: метка владельца в адресе коннектора (self-visit, 02.10). */
  self?: boolean;
  /** Причина ошибки машинным кодом (1143): no_consent, pg:42P08, timeout… */
  errorCode?: string;
  /** Вызов выполнен, но источник инструмента не ответил (lib/mcp/source-note): код у `ok = true`. */
  sourceNote?: SourceNote;
  /** Главный аргумент: имя всегда, значение — только у читающих (lib/mcp/call-reason). */
  argKey?: string | null;
  argValue?: string | null;
}

/**
 * Имя инструмента в журнале — только из реестра. Произвольную строку от
 * внешнего клиента в БД не пишем: мусорная кардинальность и попытки
 * инъекций в дашборд остаются одной строкой 'unknown'.
 */
export function safeToolName(name: string): string {
  return CALLABLE_MCP_TOOL_NAMES.has(name) ? name : 'unknown';
}

/**
 * Запрошенное имя для колонки requested_tool (миграция 1141): только если
 * похоже на идентификатор — латиница, цифры, `_ . -`, до 40 знаков. Всё
 * прочее — 'не-идентификатор: <род>' (род — nonIdentifierKind): факт запроса
 * виден, мусор в панель не идёт.
 * Панель 02.10: 21 запрос несуществующих инструментов одной строкой 'unknown',
 * и какие имена просили — неизвестно.
 */
/** Значение колонки requested_tool: имя при unknown_tool, род алиаса у остальных, иначе null. */
export function requestedToolColumn(entry: Pick<McpCallLogEntry, 'errorKind' | 'requestedTool' | 'aliasKind'>): string | null {
  if (entry.errorKind === 'unknown_tool') return entry.requestedTool ? safeRequestedName(entry.requestedTool) : null;
  return entry.aliasKind ? `алиас: ${entry.aliasKind}` : null;
}

export function safeRequestedName(name: string): string {
  if (/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(name)) return name;
  return `не-идентификатор: ${nonIdentifierKind(name)}`;
}

/**
 * Род «не-идентификатора» (21.11). Панель 20.11 показала 18 таких запросов за
 * день одной строкой — и понять, ЧТО клиент слал (пустое имя, фразу, имя с
 * префиксом сервера, иероглифы), было нельзя. Сам текст по-прежнему не пишется
 * (мусор и инъекции в панель не идут), пишется только род — короткое слово из
 * закрытого списка, до 40 знаков вместе с меткой.
 */
export type NonIdentifierKind = 'пусто' | 'длиннее 40' | 'фраза' | 'не латиница' | 'префикс' | 'символы';

export function nonIdentifierKind(name: string): NonIdentifierKind {
  if (name.trim() === '') return 'пусто';
  if (/\s/.test(name.trim())) return 'фраза';
  if (/[^\x00-\x7F]/.test(name)) return 'не латиница';
  if (name.length > 40) return 'длиннее 40';
  if (/^[A-Za-z0-9_.-]+([:/][A-Za-z0-9_.-]+)+$/.test(name)) return 'префикс';
  return 'символы';
}

/**
 * Суточный hash звонившего — В ОДНОМ месте.
 *
 * Соль и состав входа обязаны совпадать у журнала вызовов и у записи
 * рукопожатия: иначе `mcp_clients` и `mcp_tool_calls` не соединятся, и вопрос
 * «кто звал» останется без ответа при полном журнале. Два вычисления одного
 * hash — это два разных hash, вопрос времени.
 */
export function mcpCallerHash(ip: string, userAgent: string): string {
  return visitorHash(ip, userAgent, currentDay(), process.env.CRON_SECRET ?? 'vedar');
}

/**
 * Запомнить, КТО звал: имя из `initialize`, род — из заголовка на подхвате.
 *
 * Пишется по суточному ключу, тому же, что у журнала вызовов. Имя клиента —
 * это имя ПРОГРАММЫ, не человека; 152-ФЗ оно не касается, а суточная граница
 * сохраняется, то есть длинного профиля по-прежнему не строится.
 *
 * `last_seen` обновляется, имя — только когда оно есть: клиент мог сначала
 * представиться, а потом слать вызовы без рукопожатия, и затирать известное
 * пустотой нельзя.
 */
export function logMcpClient(entry: {
  ip: string;
  userAgent: string;
  clientInfo?: unknown;
}): void {
  const info = (entry.clientInfo ?? {}) as { name?: unknown; version?: unknown };
  void pool
    .query(
      `INSERT INTO mcp_clients (caller_hash, day, client_name, client_version, ua_family)
       VALUES ($1, CURRENT_DATE, $2, $3, $4)
       ON CONFLICT (caller_hash, day) DO UPDATE
          SET client_name    = COALESCE(EXCLUDED.client_name, mcp_clients.client_name),
              client_version = COALESCE(EXCLUDED.client_version, mcp_clients.client_version),
              ua_family      = COALESCE(EXCLUDED.ua_family, mcp_clients.ua_family),
              last_seen      = NOW()`,
      [
        mcpCallerHash(entry.ip, entry.userAgent),
        normalizeClientName(info.name),
        normalizeClientVersion(info.version),
        uaFamily(entry.userAgent),
      ],
    )
    .catch((err: unknown) => logMcpFailure('запись клиента mcp_clients', err));
}

export function logMcpToolCall(entry: McpCallLogEntry): void {
  void insertCall(entry);
}

/** Окно, за которое отказы по лимиту с одного адреса складываются в одну строку. */
export const CUT_WINDOW_MS = 60_000;
const cutWindows = new Map<string, number>();

/**
 * Отказ по лимиту: одна строка в минуту на адрес, а в ней — сколько вызовов
 * срезано (`cut_calls`, 1601). Строка пишется сразу, с первым отказом; число
 * дописывается, когда минута прошла. Процесс перезапустился раньше — строка
 * остаётся без числа, и перепись считает её за один отказ. Инструмент в строке
 * — тот, которому отказали первым.
 */
export function logRateLimited(entry: Omit<McpCallLogEntry, 'ok' | 'errorKind' | 'errorCode'>): void {
  const seen = cutWindows.get(entry.ip);
  if (seen !== undefined) {
    cutWindows.set(entry.ip, seen + 1);
    return;
  }
  cutWindows.set(entry.ip, 1);
  const row = insertCall({ ...entry, ok: false, errorKind: 'rate_limited', errorCode: 'rate_limited' });
  const timer = setTimeout(() => {
    const cut = cutWindows.get(entry.ip) ?? 1;
    cutWindows.delete(entry.ip);
    if (cut > 1) void row.then((id) => (id === null ? undefined : writeCut(id, cut)));
  }, CUT_WINDOW_MS);
  timer.unref();
}

async function writeCut(id: string, cut: number): Promise<void> {
  try {
    await pool.query('UPDATE mcp_tool_calls SET cut_calls = $2 WHERE id = $1', [id, cut]);
  } catch (err: unknown) {
    logMcpFailure('число срезанных вызовов mcp_tool_calls', err);
  }
}

/** Номер строки журнала; null — записать не вышло (в логе) или база номера не вернула. */
function insertCall(entry: McpCallLogEntry): Promise<string | null> {
  const hash = mcpCallerHash(entry.ip, entry.userAgent);
  return pool
    .query<{ id: string }>(
      `INSERT INTO mcp_tool_calls (tool, ok, error_kind, duration_ms, caller_hash, requested_tool, is_self, error_code, arg_key, arg_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        safeToolName(entry.tool),
        entry.ok,
        entry.errorKind ?? null,
        entry.durationMs ?? null,
        hash,
        requestedToolColumn(entry),
        entry.self === true,
        entry.ok ? entry.sourceNote ?? null : (entry.errorCode ?? entry.errorKind ?? null)?.slice(0, 40) ?? null,
        entry.argKey?.slice(0, 40) ?? null,
        entry.argValue?.slice(0, 40) ?? null,
      ],
    )
    .then((res) => res?.rows?.[0]?.id ?? null)
    .catch((err: unknown) => logMcpFailure('запись вызова mcp_tool_calls', err))
    .then((id) => id ?? null);
}
