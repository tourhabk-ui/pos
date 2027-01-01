/**
 * «Спрашивали — не нашли»: что ИИ-агенты искали в Ведаре и не получили (#5019).
 *
 * С 01.01.2027 журнал MCP отличает пустой ответ от полного: у инструментов из
 * `EMPTY_AWARE_TOOLS` пустота пишется кодом `nothing_found`
 * (lib/mcp/nothing-found.ts, #4947), рядом — главный аргумент вызова
 * (`arg_key`, `arg_value`, lib/mcp/call-reason.ts). Здесь эти строки сводятся
 * в короткий список работы: какое место описать, какой вид тура спросить у
 * партнёров, о чём написать страницу. Референс — Mindtrip Answer Intelligence
 * (21.07.2026): туристическим офисам показывают, что путешественники
 * спрашивают у ИИ и где в их материалах пробел.
 *
 * Правила счёта:
 * - спрашивающие, а не вызовы: один агент в цикле зовёт одно и то же десятки
 *   раз. Ключ журнала `caller_hash` суточный (152-ФЗ), поэтому «спрашивающий»
 *   здесь — пара (ключ, сутки), и это сказано словами в выводе;
 * - свои вызовы (`is_self`) и пробы (`probeCallSql`, lib/mcp/probe-clients) —
 *   не спрос и не считаются;
 * - значение уже очищено при записи (телефон, почта и ключ заявки там не
 *   пишутся); здесь вторая граница — маска ПД и отказ от `[скрыто]`, чтобы в
 *   Telegram не ушло ничего похожего на контакт человека;
 * - одинаковые запросы склеиваются по регистру, ё/е и пробелам.
 *
 * Отказ чтения — исключение: дайджест ловит его и пишет «не прочитано» с
 * именем и SQLSTATE в логе, а не пустой список: «пробелов нет» и «журнал не
 * прочитался» — разные исходы (§4.0).
 */
import { pool } from '@/lib/db-pool';
import { PROBE_PARAMS, probeCallSql } from '@/lib/mcp/probe-clients';
import { HIDDEN_VALUE } from '@/lib/mcp/call-reason';
import { NOTHING_FOUND } from '@/lib/mcp/source-note';
import { redactPII } from '@/lib/security/pii-redact';

/** За сколько суток сводка. */
export const ASKED_NOT_FOUND_DAYS = 7;

/** Сколько строк называется поимённо; остальные — числом. */
export const ASKED_NOT_FOUND_SHOWN = 10;

/** Короче этого запрос ничего не называет («а», «ok»). */
const MIN_VALUE_LENGTH = 3;

/**
 * Пустые ответы за окно: $1–$3 — параметры правила проб, $4 — суток назад,
 * $5 — код пустого ответа. Строка — (инструмент, запрос, спрашивающий, сутки):
 * склеивать написания и считать разных спрашивающих надо после склейки, в
 * коде, иначе «дайвинг» и «Дайвинг» от одного агента посчитались бы дважды.
 */
export const ASKED_NOT_FOUND_SQL = `
  SELECT t.tool, t.arg_key, t.arg_value,
         COALESCE(t.caller_hash, '') AS caller_hash,
         t.created_at::date::text AS day,
         COUNT(*)::int AS calls
    FROM mcp_tool_calls t
   WHERE t.ok = TRUE
     AND t.error_code = $5::text
     AND t.is_self = FALSE
     AND t.arg_value IS NOT NULL
     AND t.created_at >= NOW() - ($4::int * INTERVAL '1 day')
     AND NOT ${probeCallSql('t', '$1', '$2', '$3')}
   GROUP BY t.tool, t.arg_key, t.arg_value, t.caller_hash, t.created_at::date`;

export interface AskedNotFoundRow {
  tool: string;
  arg_key: string | null;
  arg_value: string;
  /** Суточный ключ вызывающего; '' — не записан. */
  caller_hash: string;
  /** Сутки вызова, YYYY-MM-DD. */
  day: string;
  calls: number;
}

/** Что делать с пробелом — по инструменту, без модели. */
export type GapAction = 'place' | 'tour_kind' | 'tour' | 'page';

export interface AskedNotFoundItem {
  /** Запрос, как его написал агент (первое встретившееся написание). */
  value: string;
  action: GapAction;
  /** Спрашивающих: пар (суточный ключ, сутки). */
  askers: number;
  calls: number;
}

export interface AskedNotFoundSummary {
  /** Строк всего после склейки и фильтров. */
  total: number;
  items: AskedNotFoundItem[];
}

export const GAP_ACTION_WORDS: Readonly<Record<GapAction, string>> = {
  place: 'проверить место в базе и описать',
  tour_kind: 'такого вида туров нет — спросить партнёров',
  tour: 'тура или компании нет в каталоге',
  page: 'тема для страницы или статьи',
};

const TOOL_ACTION: Readonly<Record<string, GapAction>> = {
  get_place_info: 'place',
  get_guardian_context: 'place',
  get_tours: 'tour_kind',
  get_tour_details: 'tour',
  search: 'page',
};

/** Ключ склейки: регистр, ё/е, пробелы и знаки по краям. */
export function gapKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'«».,!?-]+|[\s"'«».,!?-]+$/g, '');
}

/** Значение годится в сводку: не скрытое, не короткое и без признаков ПД. */
export function gapValueShown(value: string): boolean {
  const s = value.trim();
  if (s === '' || s === HIDDEN_VALUE || gapKey(s).length < MIN_VALUE_LENGTH) return false;
  return redactPII(s) === s;
}

/**
 * Строки журнала → список пробелов: склейка по (действие, запрос), сортировка
 * по числу спрашивающих, затем вызовов, затем по алфавиту — чтобы порядок не
 * зависел от порядка строк базы.
 */
export function summarizeAskedNotFound(
  rows: readonly AskedNotFoundRow[],
  limit: number = ASKED_NOT_FOUND_SHOWN,
): AskedNotFoundSummary {
  const groups = new Map<string, { value: string; action: GapAction; askers: Set<string>; calls: number }>();
  for (const r of rows) {
    const action = TOOL_ACTION[r.tool];
    if (!action || !gapValueShown(r.arg_value)) continue;
    const key = `${action}\u0000${gapKey(r.arg_value)}`;
    const asker = `${r.caller_hash}|${r.day}`;
    const g = groups.get(key);
    if (g) {
      g.askers.add(asker);
      g.calls += r.calls;
    } else {
      groups.set(key, { value: r.arg_value.trim(), action, askers: new Set([asker]), calls: r.calls });
    }
  }
  const all = [...groups.values()]
    .map((g): AskedNotFoundItem => ({ value: g.value, action: g.action, askers: g.askers.size, calls: g.calls }))
    .sort((a, b) => b.askers - a.askers || b.calls - a.calls || a.value.localeCompare(b.value, 'ru'));
  return { total: all.length, items: all.slice(0, limit) };
}

/** Параметры ASKED_NOT_FOUND_SQL в их порядке. */
export function askedNotFoundParams(days: number = ASKED_NOT_FOUND_DAYS): unknown[] {
  return [...PROBE_PARAMS, days, NOTHING_FOUND];
}

/** Чтение за окно; отказ базы — исключение (его ловит вызывающий). */
export async function queryAskedNotFound(days: number = ASKED_NOT_FOUND_DAYS): Promise<AskedNotFoundSummary> {
  const r = await pool.query<AskedNotFoundRow>(ASKED_NOT_FOUND_SQL, askedNotFoundParams(days));
  return summarizeAskedNotFound(r.rows);
}

/**
 * Строки для дайджеста (простой текст; экранирует вызывающий). null — журнал
 * не прочитался, пустой список — пустых ответов за окно не было.
 */
export function askedNotFoundLines(summary: AskedNotFoundSummary | null, unread: string): string[] {
  const head = `Спрашивали — не нашли (ИИ-агенты через MCP, ${ASKED_NOT_FOUND_DAYS} суток)`;
  if (summary === null) return [`${head}: ${unread}`];
  if (summary.total === 0) return [`${head}: пустых ответов не было`];
  const lines = [`${head}, спрашивающих считаем по суткам:`];
  summary.items.forEach((it, i) => {
    lines.push(`${i + 1}. «${it.value}» — ${it.askers} спраш., ${it.calls} выз.; ${GAP_ACTION_WORDS[it.action]}`);
  });
  const more = summary.total - summary.items.length;
  if (more > 0) lines.push(`и ещё ${more}`);
  return lines;
}
