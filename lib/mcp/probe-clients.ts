/**
 * Клиенты-проверки MCP: не спрос, а наши и чужие пробы (решение владельца 02.10).
 *
 * Журнал за 30 дней: из 1190 вызовов 416 — свой смоук деплоя, ещё десятки —
 * пробы аудита и сторонние верификаторы каталогов, плюс curl. Сидя в одной
 * таблице с Claude и браузером, они читались как спрос, которого нет
 * (create_lead за месяц звали дважды, оба раза с ошибкой).
 *
 * Имя клиента берётся из его самопредставления при рукопожатии
 * (mcp_clients.client_name); curl рукопожатия не делает и опознаётся по роду
 * заголовка. Список открытый: новая проба добавляется сюда, и сторож
 * требует, чтобы каждое имя из clientInfo в scripts/ здесь было.
 *
 * Тот же список читает род агента A2A (lib/a2a/agent-kind, 12.11): там имя —
 * самоназвание программы из User-Agent, и scripts/kuzmich-fact-exam.ts ходит
 * в A2A под тем же `vedar-eval`.
 */
export const PROBE_CLIENT_NAMES: readonly string[] = [
  'vedar-deploy-smoke',   // scripts/deploy-smoke.mjs — один вызов на деплой
  'vedar-audit-probe',    // пробы аудита MCP (29.09 и далее)
  'verifymcp-probe',      // сторонний верификатор каталога MCP
  'rokmcp-probe',         // сторонний верификатор каталога MCP
  'connectors-manager',   // проверка коннектора самим claude.ai, не человек (перепись run 78: 41 вызов)
  'claude-audit',         // наш аудит MCP 29.09 из сессии Claude Code
  'vedar-eval',           // scripts/kuzmich-fact-exam.ts — эталон для еженедельного экзамена
  'vedar-local-brain-probe', // scripts/local-brain-probe.ts — своя модель на своём железе ходит за фактами
  // Боты каталогов и проверяльщики, которых образец ремесла по имени не узнаёт.
  // Перепись 22.12 (prod-check 215, 7 суток) и слово владельца 22.12 «карт-бланш
  // пока мусор в A2A»: вместе давали большую часть «спроса» в сводке суток.
  'SealKeeperBot',        // A2A: 222 запроса, по кругу зовёт все инструменты, включая пишущие
  'SealKeeper',           // MCP: то же имя в рукопожатии
  'AgenstryBot',          // A2A: 28 одинаковых вопросов Кузьмичу, каталог агентов
  'DuamiBot',             // A2A: один вопрос в сутки, монитор
  'TreatyAgentsBot',      // A2A: только ошибки протокола
  'AgentNativeBot',       // A2A: только ошибки протокола
  'SERankingBacklinksBot', // SEO-сканер, читает визитку
  // Выгрузки журналов за 25.12: обе числились «внешним».
  'BrickBlueBot',         // A2A: метод brick/liveness-probe; MCP: версия 0.1-probe, вызовы без аргументов
  'StoaBot',              // A2A: метод stoa/conformance-check и нарочно неверная версия 99.0
];

/**
 * Образец имени проверки — для тех, кого список не знает заранее. Перепись
 * run 78 (02.10) нашла среди «внешних» katalir-readonly-verifier,
 * agent-index-prober, glama-mcp-inspector, mcphub-probe, vouch-census,
 * grok-audit, tendle-review, probe: верификаторы каталогов приходят новыми
 * каждую неделю, и список за ними не поспеет. Образец — по словам ремесла
 * (probe, verifier, inspector, audit, census, review, smoke, prober), не по
 * бренду: Tendle с 13 вызовами остаётся внешним, tendle-review — проверка.
 *
 * Перепись 22.12 (prod-check 215) добавила слова каталогов и мониторов:
 * crawler, indexer, harvest, liveness, monitor, observer, scanner, collector,
 * hunter, verify/verified/verification. `check` — только словом в конце или
 * перед разделителем (`LocalMarkProtocolCheck`, `evyAI MCP Check`,
 * `fansachat-check`), чтобы не задеть `checkin` и `checkout`; `index` — так же
 * (`mcp-index`, `agent-index`), чтобы не задеть `indexed-tours`.
 * Регистр не важен. Тот же образец уходит в SQL (`~*`), поэтому синтаксис —
 * общий для JS и PostgreSQL: без \\b и lookahead.
 */
export const PROBE_NAME_PATTERN =
  '(probe|prober|verifier|verify|verified|verification|inspector|audit|census|review|smoke|validator|checker|check$|check[- _]'
  + '|crawler|indexer|index$|harvest|liveness|monitor|observer|scanner|collector|hunter)';
const PROBE_NAME_RE = new RegExp(PROBE_NAME_PATTERN, 'i');

export const PROBE_UA_FAMILIES: readonly string[] = ['curl'];

export function isProbeClient(clientName: string | null, uaFamily: string | null): boolean {
  if (clientName && (PROBE_CLIENT_NAMES.includes(clientName) || PROBE_NAME_RE.test(clientName))) return true;
  if (!clientName && uaFamily && PROBE_UA_FAMILIES.includes(uaFamily)) return true;
  return false;
}

/**
 * Параметры предиката — всегда в этом порядке: имена, семейства заголовка,
 * образец имени. Один источник и для панели, и для переписи.
 */
export const PROBE_PARAMS: [string[], string[], string] = [
  PROBE_CLIENT_NAMES as string[], PROBE_UA_FAMILIES as string[], PROBE_NAME_PATTERN,
];

/** Отпечаток правила: FNV-1a 32 бита, без node:crypto — модуль остаётся чистым. */
export function ruleFingerprint(parts: readonly unknown[]): string {
  const text = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Отпечаток правила «проверка» у MCP. Свой, не общий с A2A: probeCallSql
 * сравнивает имена с учётом регистра и смотрит на семейства заголовка, а род
 * агента A2A — нет. Считается по тем же параметрам, что уходят в запрос.
 */
export function probeRuleId([names, families, pattern]: readonly [readonly string[], readonly string[], string]): string {
  return ruleFingerprint(['mcp', [...names].sort(), [...families].sort(), pattern]);
}

/**
 * SQL-предикат «вызов t — проверка»: соединение с mcp_clients по суточному
 * ключу журнала. Параметры — $names (text[]), $families (text[]), $pattern (text).
 */
export function probeCallSql(t: string, namesParam: string, familiesParam: string, patternParam: string): string {
  return `EXISTS (
    SELECT 1 FROM mcp_clients pc
     WHERE pc.caller_hash = ${t}.caller_hash
       AND pc.day = ${t}.created_at::date
       AND (pc.client_name = ANY(${namesParam}::text[])
            OR pc.client_name ~* ${patternParam}::text
            OR (pc.client_name IS NULL AND pc.ua_family = ANY(${familiesParam}::text[]))))`;
}
