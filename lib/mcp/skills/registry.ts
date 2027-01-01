/**
 * lib/mcp/skills/registry.ts — навыки публичного MCP по расширению
 * Skills over MCP (`io.modelcontextprotocol/skills`).
 *
 * Источники (прочитаны 29.11):
 *   · SEP-2640 (Final) — modelcontextprotocol.io/seps/2640-skills-extension;
 *   · действующая спека — github.com/modelcontextprotocol/ext-skills,
 *     specification/beta/skills.mdx; формат SKILL.md — agentskills.io/specification.
 *
 * Что сервер обязан, объявив расширение, и что здесь сделано:
 *   · `capabilities.extensions["io.modelcontextprotocol/skills"]` — `{}`:
 *     `resources/directory/read` (directoryRead) не объявляем и не делаем;
 *   · вместе с ним — `capabilities.resources`: файлы навыка читаются обычным
 *     `resources/read`, а ресурсы без объявления спека не разрешает;
 *   · `skills/list` и `skills/get` — запись навыка: uri SKILL.md, шапка
 *     дословно, полный манифест файлов с sha256 и размером в байтах;
 *   · неизвестный uri у `skills/get` и `resources/read` — -32602.
 * В modern-эпохе (2026-07-28) у результатов ещё `ttlMs`/`cacheScope`
 * (CacheableResult) — их добавляет роут, как у tools/list; в legacy этих
 * полей нет (их нет в ревизиях до 2026-07-28).
 *
 * Клиент без расширения `skills/*` не зовёт (спека: только после объявления),
 * инструменты и их список не меняются ничем из этого модуля.
 *
 * Откат: MCP_SKILLS_ENABLED = false — capabilities и ответы как до навыков
 * (новые методы снова -32601); полный — revert PR одним коммитом.
 *
 * Модуль чистый — без базы.
 */
import { createHash } from 'node:crypto';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { TOUR_PICK_SKILL_NAME, tourPickFrontmatter, tourPickSkillBody } from '@/lib/mcp/skills/tour-pick';
import { ROUTE_SAFETY_SKILL_NAME, routeSafetyFrontmatter, routeSafetySkillBody } from '@/lib/mcp/skills/route-safety';
import { MCP_APP_MIME, MCP_APP_RESOURCES, MCP_APPS_EXTENSION_ID } from '@/lib/mcp/apps/tours-app';
import { getPublicBaseUrl } from '@/lib/config';

/** Выключатель навыков MCP. false — сервер как до них, байт в байт. */
export const MCP_SKILLS_ENABLED = true;

export const SKILLS_EXTENSION_ID = 'io.modelcontextprotocol/skills';

/** Агент Skills: a-z, 0-9 и дефис; 1–64; без дефиса по краям и двух подряд. */
export const SKILL_NAME_RE = /^(?!-)(?!.*--)[a-z0-9-]{1,64}(?<!-)$/;

export interface SkillResourceEntry { uri: string; digest: string; size: number }
export interface SkillEntry {
  uri: string;
  frontmatter: Record<string, unknown>;
  resources: SkillResourceEntry[];
}

interface SkillFile { uri: string; mimeType: string; text: string }
interface SkillDef { name: string; description: string; frontmatter: Record<string, unknown>; files: SkillFile[] }

/** Значение шапки в YAML: строка — в двойных кавычках по JSON (JSON — подмножество YAML 1.2). */
function yamlLines(obj: Record<string, unknown>, indent = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out.push(`${indent}${k}: ${JSON.stringify(v)}`);
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(`${indent}${k}:`);
      out.push(...yamlLines(v as Record<string, unknown>, `${indent}  `));
    } else throw new Error(`frontmatter ${k}: поддержаны только строки и вложенные объекты`);
  }
  return out;
}

export function skillMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${yamlLines(frontmatter).join('\n')}\n---\n\n${body}`;
}

export function skillUri(name: string, file = 'SKILL.md'): string {
  return `skill://${name}/${file}`;
}

function skillDef(name: string, frontmatter: Record<string, unknown>, body: string): SkillDef {
  return {
    name,
    description: String(frontmatter.description),
    frontmatter,
    files: [{
      uri: skillUri(name),
      mimeType: 'text/markdown',
      text: skillMarkdown(frontmatter, body),
    }],
  };
}

function buildSkills(acceptsPayments: boolean): SkillDef[] {
  // Порядок стабильный: сначала подбор тура, затем проверка маршрута.
  return [
    skillDef(TOUR_PICK_SKILL_NAME, tourPickFrontmatter(), tourPickSkillBody(acceptsPayments)),
    skillDef(ROUTE_SAFETY_SKILL_NAME, routeSafetyFrontmatter(), routeSafetySkillBody()),
  ];
}

const SKILLS: SkillDef[] = buildSkills(platformAcceptsPayments());

function digestOf(text: string): { digest: string; size: number } {
  const bytes = Buffer.from(text, 'utf8');
  return { digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, size: bytes.length };
}

function entryOf(def: SkillDef): SkillEntry {
  return {
    uri: skillUri(def.name),
    frontmatter: def.frontmatter,
    resources: def.files.map((f) => ({ uri: f.uri, ...digestOf(f.text) })),
  };
}

/** Возможности сервера для initialize и server/discover. */
export function serverCapabilities(enabled: boolean = MCP_SKILLS_ENABLED): Record<string, unknown> {
  if (!enabled) return { tools: {} };
  // MCP Apps (#5018): карточки ответов — ресурсы ui:// того же resources/*.
  return { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION_ID]: {}, [MCP_APPS_EXTENSION_ID]: { mimeTypes: [MCP_APP_MIME] } } };
}

/** Карточки навыков для манифеста /.well-known/mcp.json — тот же состав, что skills/list. */
export function publicSkillCards(enabled: boolean = MCP_SKILLS_ENABLED): Array<{
  name: string; description: string; uri: string; extension: string;
}> {
  if (!enabled) return [];
  return SKILLS.map((s) => ({
    name: s.name,
    description: s.description,
    uri: skillUri(s.name),
    extension: SKILLS_EXTENSION_ID,
  }));
}

/** Методы, которые появляются вместе с навыками. */
export const SKILL_METHODS: ReadonlySet<string> = new Set([
  'skills/list', 'skills/get', 'resources/list', 'resources/read', 'resources/templates/list',
]);

export type SkillMethodOutcome =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: number; message: string };

const INVALID_PARAMS = -32602;

function findFile(uri: string): SkillFile | null {
  for (const s of SKILLS) for (const f of s.files) if (f.uri === uri) return f;
  return null;
}

/**
 * Ответ на метод навыков — без обёртки эпохи (resultType, ttlMs, cacheScope
 * добавляет роут для modern). null — метод не наш или навыки выключены:
 * роут отвечает -32601, как до навыков.
 */
export function handleSkillMethod(
  method: string,
  params: Record<string, unknown>,
  enabled: boolean = MCP_SKILLS_ENABLED,
): SkillMethodOutcome | null {
  if (!enabled || !SKILL_METHODS.has(method)) return null;
  const uri = typeof params.uri === 'string' ? params.uri : '';
  switch (method) {
    case 'skills/list':
      // Навыков меньше страницы — курсор не нужен; чужой курсор не ошибка.
      return { ok: true, result: { skills: SKILLS.map(entryOf) } };
    case 'skills/get': {
      const def = SKILLS.find((s) => skillUri(s.name) === uri);
      if (!def) return { ok: false, code: INVALID_PARAMS, message: `Invalid params: навыка ${uri.slice(0, 120) || '(пустой uri)'} нет` };
      return { ok: true, result: { skill: entryOf(def) } };
    }
    case 'resources/list':
      return {
        ok: true,
        result: {
          resources: [
            ...SKILLS.flatMap((s) => s.files.map((f) => ({
              uri: f.uri,
              name: s.name,
              description: s.description,
              mimeType: f.mimeType,
              size: digestOf(f.text).size,
            }))),
            ...MCP_APP_RESOURCES.map((a) => ({
              uri: a.uri, name: a.name, description: a.description, mimeType: a.mimeType, _meta: a.meta,
            })),
          ],
        },
      };
    case 'resources/templates/list':
      return { ok: true, result: { resourceTemplates: [] } };
    case 'resources/read': {
      const app = MCP_APP_RESOURCES.find((a) => a.uri === uri);
      if (app) {
        return { ok: true, result: { contents: [{ uri: app.uri, mimeType: app.mimeType, text: app.html(getPublicBaseUrl()), _meta: app.meta }] } };
      }
      const file = findFile(uri);
      if (!file) return { ok: false, code: INVALID_PARAMS, message: `Invalid params: ресурса ${uri.slice(0, 120) || '(пустой uri)'} нет` };
      return { ok: true, result: { contents: [{ uri: file.uri, mimeType: file.mimeType, text: file.text }] } };
    }
    default:
      return null;
  }
}

/** Для сторожа: навыки при обоих положениях выключателя оплаты. */
export function __skillsForTest(acceptsPayments: boolean): Array<{ entry: SkillEntry; files: SkillFile[] }> {
  return buildSkills(acceptsPayments).map((d) => ({ entry: entryOf(d), files: d.files }));
}
