/**
 * GET /api/cron/mcp-census — перепись журнала MCP с раннера. Только чтение.
 *
 * Владелец 02.10: «читать журнал как спрос нельзя: из 1190 вызовов за 30
 * дней 416 — свой смоук, ещё десятки — пробы и curl». Панель
 * /hub/admin/mcp закрыта admin-JWT и с раннера недостижима, а prod-check
 * умеет ходить только в /api/cron/* с CRON_SECRET. Эта перепись отдаёт то
 * же разделение, что панель (lib/mcp/probe-clients, is_self миграции 1142),
 * плюс то, чего панели не нужно на экране, а разбору нужно:
 *
 *  - вызовы по инструменту × род × ПРИЧИНА ошибки (1143) — только внешние;
 *  - каждый вызов пишущих инструментов за окно поимённо (без аргументов —
 *    их в журнале нет by construction): когда, чем кончился, причина, свой ли;
 *  - внешние ошибки по КЛИЕНТУ (08.10): двенадцать отказов `invalid_args`
 *    с пустыми аргументами нельзя было ни приписать, ни отличить от пробы —
 *    чей это мост, отвечает имя программы из рукопожатия;
 *  - язык запроса у внешних вызовов (#4483): доля китайского среди тех, где
 *    запрос вообще был текстом;
 *  - с какого дня стоят метки «свой», «причина» — до них разделения нет,
 *    и перепись это называет числом строк без метки, а не молчит.
 *
 * Ничего не пишет ни при каком аргументе — сторож tests/unit/mcp-census.test.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { PROBE_PARAMS, PROBE_CLIENT_NAMES, probeCallSql, probeRuleId } from '@/lib/mcp/probe-clients';
import { WRITE_TOOL_NAMES, CHANGE_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { clientRegion, CHINA_REGION_LABEL } from '@/lib/mcp/china-clients';
import { RU_REGION_LABEL } from '@/lib/mcp/ru-clients';
import { queryLangSql } from '@/lib/mcp/query-lang';
import { WRONG_TOOL_ERROR_CODES, buildFunnelSummary } from '@/lib/mcp/census-wrong-tool';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PROBE = probeCallSql('t', '$1', '$2', '$3');
const ORIGIN = `CASE WHEN t.is_self THEN 'self' WHEN ${PROBE} THEN 'probe' ELSE 'external' END`;

interface Measured<T> { value: T | null; failed: string | null }

async function measure<T>(name: string, fn: () => Promise<T>): Promise<Measured<T>> {
  try {
    return { value: await fn(), failed: null };
  } catch (err) {
    const e = err as { message?: string; code?: string };
    console.error(`[mcp-census] замер «${name}» не удался:`, e?.message ?? 'неизвестная ошибка', `SQLSTATE=${e?.code ?? 'нет'}`);
    return { value: null, failed: `${e?.code ?? 'ERR'}: ${e?.message ?? 'неизвестная ошибка'}` };
  }
}

export async function GET(req: NextRequest) {
  const secret = getCronSecret(req);
  if (!timingSafeCompare(secret, process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const daysRaw = Number(req.nextUrl.searchParams.get('days') ?? '30');
  const days = Number.isFinite(daysRaw) && daysRaw >= 1 && daysRaw <= 90 ? Math.floor(daysRaw) : 30;
  // Окно — $4; $1..$3 заняты реестром проверок. Запрос, которому реестр не
  // нужен (marks), параметры реестра НЕ получает: PostgreSQL не выводит тип
  // параметра, которого нет в тексте (42P18, run 78), а PREPARE с явными
  // типами на локальной базе эту ошибку не показал.
  const W = `t.created_at >= NOW() - ($4 || ' days')::interval`;
  const p = [...PROBE_PARAMS, String(days)];
  const startedAt = Date.now();

  const writeTools = [...WRITE_TOOL_NAMES];
  const [
    origins, byTool, errors, errorsByClient, requested, clients, writes, marks,
    funnelCallers, pendingTotals, neighborPairs, wrongTool, langs, cut,
  ] = await Promise.all([
    measure('origins', async () => (await pool.query<{ origin: string; calls: string; errors: string; caller_days: string }>(
      `SELECT ${ORIGIN} AS origin, COUNT(*) AS calls, COUNT(*) FILTER (WHERE NOT t.ok) AS errors,
              COUNT(DISTINCT t.caller_hash) AS caller_days
         FROM mcp_tool_calls t WHERE ${W} GROUP BY 1 ORDER BY 1`, p)).rows),

    measure('by_tool_external', async () => (await pool.query<{ tool: string; calls: string; errors: string; caller_days: string }>(
      `SELECT t.tool, COUNT(*) AS calls, COUNT(*) FILTER (WHERE NOT t.ok) AS errors, COUNT(DISTINCT t.caller_hash) AS caller_days
         FROM mcp_tool_calls t WHERE ${W} AND t.is_self = FALSE AND NOT ${PROBE}
        GROUP BY 1 ORDER BY COUNT(*) DESC`, p)).rows),

    measure('errors_external', async () => (await pool.query<{ tool: string; error_kind: string | null; error_code: string | null; arg_key: string | null; arg_value: string | null; n: string; last_at: string }>(
      `SELECT t.tool, t.error_kind, t.error_code, t.arg_key, t.arg_value, COUNT(*) AS n, to_char(MAX(t.created_at), 'YYYY-MM-DD HH24:MI') AS last_at
         FROM mcp_tool_calls t WHERE ${W} AND NOT t.ok AND t.is_self = FALSE AND NOT ${PROBE}
        GROUP BY 1, 2, 3, 4, 5 ORDER BY COUNT(*) DESC LIMIT 60`, p)).rows),

    // Чей вызов упал или получил отказ: имя программы из рукопожатия, иначе
    // род заголовка. Это имя клиента, не человека, — то же, что в «clients».
    measure('errors_by_client_external', async () => (await pool.query<{ client: string; tool: string; error_kind: string | null; error_code: string | null; n: string; last_at: string }>(
      `SELECT COALESCE(c.client_name, c.ua_family, 'не представился') AS client, t.tool, t.error_kind, t.error_code,
              COUNT(*) AS n, to_char(MAX(t.created_at), 'YYYY-MM-DD HH24:MI') AS last_at
         FROM mcp_tool_calls t
         LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
        WHERE ${W} AND NOT t.ok AND t.is_self = FALSE AND NOT ${PROBE}
        GROUP BY 1, 2, 3, 4 ORDER BY COUNT(*) DESC LIMIT 60`, p)).rows),

    measure('requested_unknown', async () => (await pool.query<{ requested_tool: string | null; origin: string; n: string }>(
      `SELECT t.requested_tool, ${ORIGIN} AS origin, COUNT(*) AS n
         FROM mcp_tool_calls t WHERE ${W} AND t.error_kind = 'unknown_tool'
        GROUP BY 1, 2 ORDER BY COUNT(*) DESC LIMIT 40`, p)).rows),

    measure('clients', async () => (await pool.query<{ client: string; origin: string; calls: string; caller_days: string; last_seen: string | null }>(
      `SELECT COALESCE(c.client_name, c.ua_family, 'не представился') AS client, ${ORIGIN} AS origin,
              COUNT(*) AS calls, COUNT(DISTINCT t.caller_hash) AS caller_days, to_char(MAX(c.last_seen), 'YYYY-MM-DD') AS last_seen
         FROM mcp_tool_calls t
         LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
        WHERE ${W} GROUP BY 1, 2 ORDER BY COUNT(*) DESC`, p)).rows),

    // Пишущие — поимённо: их за месяц единицы, и каждый стоит разбора.
    measure('write_calls', async () => (await pool.query<{ at: string; tool: string; ok: boolean; error_kind: string | null; error_code: string | null; arg_key: string | null; origin: string; duration_ms: number | null }>(
      `SELECT to_char(t.created_at, 'YYYY-MM-DD HH24:MI') AS at, t.tool, t.ok, t.error_kind, t.error_code, t.arg_key, ${ORIGIN} AS origin, t.duration_ms
         FROM mcp_tool_calls t WHERE ${W} AND t.tool = ANY($5::text[])
        ORDER BY t.created_at DESC LIMIT 100`, [...p, [...WRITE_TOOL_NAMES, ...CHANGE_TOOL_NAMES]])).rows),


    // refused_since — по всему журналу, не по окну: до первой строки рода
    // `refused` (#2191, 02.10) отказ по входу писался сбоем.
    measure('marks', async () => (await pool.query<{ self_since: string | null; code_since: string | null; refused_since: string | null; rows_total: string; rows_without_code: string; time_zone: string | null }>(
      `SELECT to_char(MIN(t.created_at) FILTER (WHERE t.is_self), 'YYYY-MM-DD') AS self_since,
              current_setting('TimeZone') AS time_zone,
              to_char(MIN(t.created_at) FILTER (WHERE t.error_code IS NOT NULL), 'YYYY-MM-DD') AS code_since,
              (SELECT to_char(MIN(r.created_at), 'YYYY-MM-DD HH24:MI') FROM mcp_tool_calls r WHERE r.error_kind = 'refused') AS refused_since,
              COUNT(*) AS rows_total,
              COUNT(*) FILTER (WHERE NOT t.ok AND t.error_code IS NULL) AS rows_without_code
         FROM mcp_tool_calls t WHERE t.created_at >= NOW() - ($1 || ' days')::interval`, [String(days)])).rows[0]),

    // Воронка по суточным клиентам (без проб и своих, #4292).
    // «С данными» — пишущий вызов хотя бы с одним аргументом: у заявок журнал
    // пишет имя главного аргумента (значение — никогда), а у пустого вызова
    // arg_key пуст. Пустой вызов заявки — не попытка её оставить (25.12).
    measure('funnel_callers', async () => (await pool.query<{ caller_days: string; write_caller_days: string; write_with_args_caller_days: string; external_calls: string }>(
      `SELECT COUNT(DISTINCT t.caller_hash) AS caller_days,
              COUNT(DISTINCT t.caller_hash) FILTER (WHERE t.tool = ANY($5::text[])) AS write_caller_days,
              COUNT(DISTINCT t.caller_hash) FILTER (WHERE t.tool = ANY($5::text[]) AND t.arg_key IS NOT NULL) AS write_with_args_caller_days,
              COUNT(*) AS external_calls
         FROM mcp_tool_calls t
        WHERE ${W} AND t.is_self = FALSE AND NOT ${PROBE}`, [...p, writeTools])).rows[0] ?? { caller_days: '0', write_caller_days: '0', write_with_args_caller_days: '0', external_calls: '0' }),

    // Итог черновиков за окно (#4292): живые строки mcp_pending_requests плюс
    // уже убранные из суточной таблицы mcp_pending_daily (без двойного счёта).
    measure('pending_totals', async () => (await pool.query<{ tool: string; created: string; opened: string; sent: string; expired: string }>(
      `SELECT tool,
              SUM(created) AS created,
              SUM(opened)  AS opened,
              SUM(sent)    AS sent,
              SUM(expired) AS expired
         FROM (
           SELECT r.tool,
                  1 AS created,
                  CASE WHEN r.opened_at IS NOT NULL THEN 1 ELSE 0 END AS opened,
                  CASE WHEN r.sent_at IS NOT NULL THEN 1 ELSE 0 END AS sent,
                  CASE WHEN r.sent_at IS NULL AND r.expires_at < NOW() THEN 1 ELSE 0 END AS expired
             FROM mcp_pending_requests r
            WHERE r.created_at >= NOW() - ($1 || ' days')::interval
              AND r.is_self = FALSE
              AND r.via = 'mcp'
              AND r.tool = ANY($2::text[])
           UNION ALL
           SELECT d.tool, d.created, d.opened, d.sent, d.expired
             FROM mcp_pending_daily d
            WHERE d.day >= ((NOW() - ($1 || ' days')::interval) AT TIME ZONE 'Asia/Kamchatka')::date
              AND d.is_self = FALSE
              AND d.via = 'mcp'
              AND d.tool = ANY($2::text[])
         ) s
        GROUP BY tool
        ORDER BY SUM(created) DESC, tool ASC`, [String(days), writeTools])).rows),

    // Сомнение в выборе (#4292): суточные клиенты (внешние), вызвавшие в
    // пределах суток оба соседних инструмента с одним аргументом, либо любые
    // два разных пишущих инструмента подряд.
    measure('neighbor_pairs', async () => (await pool.query<{ place_info_and_guardian: string; safety_and_volcano: string; consecutive_two_writes: string }>(
      `WITH ext AS (
         SELECT t.id, t.caller_hash, t.created_at, t.created_at::date AS day, t.tool,
                NULLIF(LOWER(TRIM(COALESCE(t.arg_value, ''))), '') AS norm_arg
           FROM mcp_tool_calls t
          WHERE ${W}
            AND t.is_self = FALSE
            AND NOT ${PROBE}
            AND t.caller_hash IS NOT NULL
       ),
       place_pair AS (
         SELECT COUNT(*) AS caller_days FROM (
           SELECT DISTINCT a.caller_hash, a.day
             FROM ext a
             JOIN ext b ON b.caller_hash = a.caller_hash AND b.day = a.day
            WHERE a.tool = 'get_place_info'
              AND b.tool = 'get_guardian_context'
              AND a.norm_arg IS NOT NULL
              AND b.norm_arg IS NOT NULL
              AND a.norm_arg <> '[скрыто]'
              AND b.norm_arg <> '[скрыто]'
              AND a.norm_arg = b.norm_arg
         ) x
       ),
       safety_pair AS (
         SELECT COUNT(*) AS caller_days FROM (
           SELECT DISTINCT a.caller_hash, a.day
             FROM ext a
             JOIN ext b ON b.caller_hash = a.caller_hash AND b.day = a.day
            WHERE a.tool = 'safety_status'
              AND b.tool = 'get_volcano_status'
              AND (
                a.norm_arg IS NULL
                OR b.norm_arg IS NULL
                OR (a.norm_arg <> '[скрыто]' AND b.norm_arg <> '[скрыто]' AND a.norm_arg = b.norm_arg)
              )
         ) x
       ),
       seq AS (
         SELECT caller_hash, day, tool,
                LAG(tool) OVER (PARTITION BY caller_hash, day ORDER BY created_at ASC, id ASC) AS prev_tool
           FROM ext
       ),
       write_seq AS (
         SELECT COUNT(*) AS caller_days FROM (
           SELECT DISTINCT caller_hash, day
             FROM seq
            WHERE prev_tool IS NOT NULL
              AND tool <> prev_tool
              AND tool = ANY($5::text[])
              AND prev_tool = ANY($5::text[])
         ) x
       )
       SELECT (SELECT caller_days FROM place_pair)  AS place_info_and_guardian,
              (SELECT caller_days FROM safety_pair) AS safety_and_volcano,
              (SELECT caller_days FROM write_seq)   AS consecutive_two_writes`, [...p, writeTools])).rows[0] ?? { place_info_and_guardian: '0', safety_and_volcano: '0', consecutive_two_writes: '0' }),

    // Заявка не того вида (#4292): отказы пишущих инструментов с кодом
    // «нужен другой инструмент» — отдельной строкой.
    measure('wrong_tool_refusals', async () => (await pool.query<{ tool: string; error_code: string; n: string; caller_days: string }>(
      `SELECT t.tool, t.error_code, COUNT(*) AS n, COUNT(DISTINCT t.caller_hash) AS caller_days
         FROM mcp_tool_calls t
        WHERE ${W}
          AND NOT t.ok
          AND t.is_self = FALSE
          AND NOT ${PROBE}
          AND t.tool = ANY($5::text[])
          AND t.error_code = ANY($6::text[])
        GROUP BY 1, 2
        ORDER BY COUNT(*) DESC, 1 ASC, 2 ASC`, [...p, writeTools, [...WRONG_TOOL_ERROR_CODES]])).rows),

    // На каком языке спрашивают (#4483). Сам текст запроса наружу не идёт:
    // только язык, число вызовов и суточных клиентов. У fetch аргумент — всегда
    // номер записи, языка у него нет.
    measure('query_langs_external', async () => (await pool.query<{ lang: string; calls: string; caller_days: string }>(
      `SELECT CASE WHEN t.tool = 'fetch' THEN 'no_text' ELSE ${queryLangSql('t.arg_value')} END AS lang,
              COUNT(*) AS calls, COUNT(DISTINCT t.caller_hash) AS caller_days
         FROM mcp_tool_calls t WHERE ${W} AND t.is_self = FALSE AND NOT ${PROBE}
        GROUP BY 1 ORDER BY COUNT(*) DESC, 1 ASC`, p)).rows),

    // Срезано лимитом (#4722): строка журнала — одна на адрес в минуту, а
    // вызовов за ней — cut_calls. NULL — один отказ либо строка до миграции
    // 1601, где число не записывалось: сумма — нижняя граница.
    measure('rate_limited_external', async () => (await pool.query<{ client: string; n: string; calls: string }>(
      `SELECT COALESCE(c.client_name, c.ua_family, 'не представился') AS client, COUNT(*) AS n, SUM(COALESCE(t.cut_calls, 1)) AS calls
         FROM mcp_tool_calls t
         LEFT JOIN mcp_clients c ON c.caller_hash = t.caller_hash AND c.day = t.created_at::date
        WHERE ${W} AND t.error_kind = 'rate_limited' AND t.is_self = FALSE AND NOT ${PROBE}
        GROUP BY 1 ORDER BY 3 DESC, 1 ASC`, p)).rows),
  ]);

  const failed = ([
    ['origins', origins], ['by_tool_external', byTool], ['errors_external', errors],
    ['errors_by_client_external', errorsByClient], ['requested_unknown', requested],
    ['clients', clients], ['write_calls', writes], ['marks', marks],
    ['funnel_callers', funnelCallers], ['pending_totals', pendingTotals],
    ['neighbor_pairs', neighborPairs], ['wrong_tool_refusals', wrongTool],
    ['query_langs_external', langs], ['rate_limited_external', cut],
  ] as const)
    .filter(([, m]) => m.failed !== null)
    .map(([name, m]) => ({ measure: name, error: m.failed }));

  const num = <T extends Record<string, unknown>>(rows: T[] | null) =>
    rows?.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^\d+$/.test(v) && ['calls', 'errors', 'caller_days', 'n', 'rows_total', 'rows_without_code'].includes(k) ? Number(v) : v]))) ?? null;

  return NextResponse.json({
    ok: failed.length === 0,
    window_days: days,
    generated_at: new Date().toISOString(),
    // Метки last_at / last_seen / at — to_char без зоны, то есть по зоне сеанса базы;
    // называем её из самой базы, а не угадываем (null — замер marks не прочитался).
    time_zone: marks.value?.time_zone ?? null,
    // Отпечаток правила «проверка / внешний» — по параметрам самого запроса.
    // Сравнивать прогоны по родам можно только при одном id (22.12, прогоны 215
    // и 217). С id переписи A2A он не совпадает: правило там другое.
    kind_rule: { id: probeRuleId(PROBE_PARAMS), probe_names: PROBE_CLIENT_NAMES.length },
    // Три числа, не одно: external — спрос, self — метка владельца, probe — смоук, пробы, curl.
    origins: num(origins.value),
    by_tool_external: num(byTool.value),
    errors_external: num(errors.value),
    errors_by_client_external: num(errorsByClient.value),
    requested_unknown: num(requested.value),
    clients: num(clients.value),
    // Клиенты из экосистемы КНР (владелец 13.10) — по самоназванию, из тех же
    // строк; null — перепись клиентов не прочиталась, а не «никого не было».
    clients_china: clients.value ? (() => {
      const rows = clients.value.filter((r) => clientRegion(r.client) === CHINA_REGION_LABEL);
      return {
        clients: rows.length,
        calls: rows.reduce((s, r) => s + Number(r.calls), 0),
        names: rows.map((r) => `${r.client} (${r.origin}, ${r.calls})`),
      };
    })() : null,
    // Клиенты из экосистемы РФ (владелец 13.10: «остались российские ИИ») —
    // тем же способом, своей меткой.
    clients_ru: clients.value ? (() => {
      const rows = clients.value.filter((r) => clientRegion(r.client) === RU_REGION_LABEL);
      return {
        clients: rows.length,
        calls: rows.reduce((s, r) => s + Number(r.calls), 0),
        names: rows.map((r) => `${r.client} (${r.origin}, ${r.calls})`),
      };
    })() : null,
    // Имя как у наших программ, а в списке проверок его нет (прогон 215, 22.12:
    // vedar-dataset-builder, 15 вызовов за день — чьё, не установлено). У A2A такая
    // строка есть с 12.11; здесь её не было, и вопрос остался без ответа. Род не
    // подменяется: в clients и origins они по-прежнему external.
    named_like_ours: clients.value ? (() => {
      const rows = clients.value.filter((r) => /^vedar/i.test(r.client) && r.origin === 'external');
      return {
        clients: rows.length,
        calls: rows.reduce((s, r) => s + Number(r.calls), 0),
        names: rows.map((r) => `${r.client} (${r.origin}, ${r.calls})`),
      };
    })() : null,
    query_langs_external: num(langs.value),
    // Сколько вызовов срезал лимит: calls — вызовы, n — минуты с отказами.
    rate_limited_external: cut.value ? { calls: cut.value.reduce((s, r) => s + Number(r.calls), 0), by_client: num(cut.value) } : null,
    write_calls: writes.value,
    funnel: funnelCallers.value && pendingTotals.value ? buildFunnelSummary({
      caller_days: Number(funnelCallers.value.caller_days),
      write_caller_days: Number(funnelCallers.value.write_caller_days),
      write_with_args_caller_days: Number(funnelCallers.value.write_with_args_caller_days),
      drafts_created: pendingTotals.value.reduce((s, r) => s + Number(r.created), 0),
      drafts_opened: pendingTotals.value.reduce((s, r) => s + Number(r.opened), 0),
      drafts_sent: pendingTotals.value.reduce((s, r) => s + Number(r.sent), 0),
      drafts_expired: pendingTotals.value.reduce((s, r) => s + Number(r.expired), 0),
    }, Number(funnelCallers.value.external_calls)) : null,
    pending_by_tool: pendingTotals.value ? pendingTotals.value.map((r) => ({
      tool: r.tool,
      created: Number(r.created),
      opened: Number(r.opened),
      sent: Number(r.sent),
      expired: Number(r.expired),
    })) : null,
    neighbor_pairs: neighborPairs.value ? {
      place_info_and_guardian: Number(neighborPairs.value.place_info_and_guardian),
      safety_and_volcano: Number(neighborPairs.value.safety_and_volcano),
      consecutive_two_writes: Number(neighborPairs.value.consecutive_two_writes),
    } : null,
    wrong_tool_refusals: wrongTool.value ? {
      total: wrongTool.value.reduce((s, r) => s + Number(r.n), 0),
      by_code: wrongTool.value.map((r) => ({
        tool: r.tool,
        error_code: r.error_code,
        n: Number(r.n),
        caller_days: Number(r.caller_days),
      })),
    } : null,
    marks: marks.value ? {
      self_since: marks.value.self_since,
      error_code_since: marks.value.code_since,
      refused_since: marks.value.refused_since,
      rows_total: Number(marks.value.rows_total),
      errors_without_code: Number(marks.value.rows_without_code),
    } : null,
    failed_measures: failed,
    note:
      'Только чтение. Разделение свой/проверка/внешний — то же, что в панели ' +
      '(is_self миграции 1142, реестр lib/mcp/probe-clients). До self_since свои ' +
      'вызовы неотличимы от внешних; до error_code_since у ошибок нет причины; ' +
      'до refused_since отказ по входу писался как execution. ' +
      'caller_days — человеко-дни суточного hash, не люди. ' +
      'query_langs_external: no_text — аргумента нет, значение скрыто или это номер записи, other — одни цифры и знаки; ' +
      'доля языка считается от ru + en + zh. Агент может перевести вопрос человека до вызова, а вид тура часто называет словом из схемы.',
    duration_ms: Date.now() - startedAt,
  });
}
