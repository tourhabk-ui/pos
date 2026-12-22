/**
 * Род агента A2A — правило без базы. Вынесено из lib/a2a/journal (аудит
 * 15.10, CN-quick): его читают и админ-срез, и перепись /api/cron/a2a-census,
 * а перепись не должна тянуть за правилом модуль с INSERT — иначе реестр
 * возможностей (cron-capability-registry) честно припишет ей db_write.
 * journal реэкспортирует отсюда же: правило одно.
 */
import { PROBE_CLIENT_NAMES, PROBE_NAME_PATTERN } from '@/lib/mcp/probe-clients';

/** Кто это: внешний агент, проверка реестра A2A, иная проверка (curl, пробы) или свой клиент. */
export type A2aAgentKind = 'external' | 'registry' | 'probe' | 'self';

/** Образец реестра A2A — общий для JS и PostgreSQL (`~*`), как PROBE_NAME_PATTERN. */
export const A2A_REGISTRY_PATTERN = '^A2A-Registry-';
const REGISTRY_RE = new RegExp(A2A_REGISTRY_PATTERN, 'i');
const PROBE_RE = new RegExp(PROBE_NAME_PATTERN, 'i');

/**
 * Проверки, известные по имени (lib/mcp/probe-clients). Перепись 12.11
 * (prod-check 174): образец ремесла их не узнаёт — `vedar-eval`, наш же
 * экзамен Кузьмича, числился внешним агентом A2A с 32 сообщениями. Список
 * один на MCP и A2A. Имя в журнале — самоназвание программы без версии
 * (agentLabel), поэтому сравнение — по имени целиком, без учёта регистра.
 */
const KNOWN_PROBE_NAMES: ReadonlySet<string> = new Set(PROBE_CLIENT_NAMES.map((n) => n.toLowerCase()));

/**
 * Отпечаток правила рода: меняется, когда меняется список проверок, образец
 * ремесла или образец реестра. Повод — прогоны prod-check 215 и 217 (22.12):
 * между ними влит #4487, пробы выросли с 7 агентов до 26 без смены трафика, а
 * ответ переписи не говорил, что считал по другому правилу. Разные отпечатки у
 * двух прогонов — разница по родам может быть от правила, а не от спроса (§4.0).
 * FNV-1a 32 бита: без node:crypto, чтобы модуль остался чистой функцией.
 */
export function agentKindRuleId(registryPattern: string, probePattern: string, probeNames: readonly string[]): string {
  const text = JSON.stringify([registryPattern, probePattern, [...probeNames].map((n) => n.toLowerCase()).sort()]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const A2A_AGENT_KIND_RULE_ID = agentKindRuleId(A2A_REGISTRY_PATTERN, PROBE_NAME_PATTERN, [...KNOWN_PROBE_NAMES]);

/** Параметры предиката a2aExternalSql — всегда в этом порядке: образец реестра, образец проб, имена проверок. */
export const A2A_EXTERNAL_PARAMS: [string, string, string[]] = [A2A_REGISTRY_PATTERN, PROBE_NAME_PATTERN, [...KNOWN_PROBE_NAMES]];

/**
 * То же правило, что a2aAgentKind(...) === 'external', — для счёта в SQL
 * (сводка суток на обзоре админки): число внешних агентов нельзя сложить из
 * групп по имени, если считать разных вызывающих. Совпадение с JS держит
 * tests/integration/admin-day-counts.pg.test.ts.
 */
export function a2aExternalSql(t: string, registryParam: string, probeParam: string, namesParam: string): string {
  return `(${t}.is_self = FALSE AND ${t}.agent !~* ${registryParam}::text AND ${t}.agent !~* ${probeParam}::text`
    + ` AND lower(${t}.agent) <> ALL(${namesParam}::text[]) AND COALESCE(${t}.ua_family, '') <> 'curl')`;
}

/**
 * Кто это — по самоназванию и метке, не по адресу. Реестр A2A раз в сутки
 * шлёт настоящий message/send (`A2A-Registry-TaskProbe/1.0`, при регистрации
 * `A2A-Registry-Smoke/1.0`) — это не турист и не чужой агент; прочие пробы —
 * по образцу ремесла, по списку имён из lib/mcp/probe-clients и по curl.
 */
export function a2aAgentKind(agent: string, family: string, isSelf: boolean): A2aAgentKind {
  if (isSelf) return 'self';
  if (REGISTRY_RE.test(agent)) return 'registry';
  if (PROBE_RE.test(agent) || KNOWN_PROBE_NAMES.has(agent.toLowerCase()) || family === 'curl') return 'probe';
  return 'external';
}
