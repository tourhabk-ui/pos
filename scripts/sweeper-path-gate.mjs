#!/usr/bin/env node
/**
 * Что из правки чинильщика CI нельзя пушить без человека.
 *
 * Зовёт работа `deliver` в .github/workflows/ci-sweeper.yml: патч агента уже
 * лежит в индексе, на вход — файл с выводом
 * `git diff --cached --raw -z --no-renames --ignore-submodules=none HEAD`.
 * Скрипт берётся из main, а не из ветки, которую чинят.
 *
 * Можно править только то, что разом:
 *  1. тест (tests/) или публичная презентация — страницы и компоненты без
 *     серверной логики. Что это, решает общее для всех агентов правило
 *     judgeCodeChangePath (lib/agents/execution/code-change-paths): список
 *     разрешённого, зоны §7 и все имена, под которыми Next прочтёт путь;
 *  2. файл, который был до упавшей правки и меняется ею: в PR — его файлы, на
 *     main — файлы упавшего коммита (`--scope`: имя и статус строками JSON от
 *     GitHub). Их человек уже читает.
 * Нужен другой файл — чинильщик называет его и правку человеку.
 *
 * Названо то, что можно, а не то, чего нельзя. Девять ревью подряд находили
 * рядом с закрытым файлом открытого соседа или двойника под другим именем
 * (#4485). Замер 22.12: в ответы чужим агентам через импорты попадают 678 из
 * 1983 файлов lib/, и правка любого из них по чужому логу CI дошла бы до них.
 *
 * Сверх общего правила закрыто:
 *  - страницы и компоненты, которые собраны для чужих агентов (PUBLISHED).
 *    Полноту держит сторож: идёт по импортам от самих входов. Предел назван в
 *    нём же: фильтры и плашки, общие со страницами для людей, открыты;
 *  - инструкции агентам, всё, что начинается с точки, каталоги skills/;
 *  - новый файл и удаление любого файла;
 *  - имя, которое на диске у человека может стать другим файлом: невидимый
 *    символ, «\\», «:», «~1», точка или пробел в конце куска пути;
 *  - символические ссылки и подмодули: путь у них один, а ведут они в другое
 *    место, и .gitmodules с `ignore = all` прятал подмодуль от `--name-only`.
 *
 * Код выхода: 0 — можно; 3 — нельзя, причины напечатаны; прочее — проверка не
 * отработала, и это не «можно» (CLAUDE.md §4.0).
 * Сторож: tests/unit/agent-write-jobs.test.ts.
 */
import { readFileSync } from 'node:fs';
import { judgeCodeChangePath } from '../lib/agents/execution/code-change-paths.ts';
import { PROTECTED_ZONES, zonesOfFile } from './protected-zones.mjs';

const RECORD = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ [0-9a-f]+ [A-Z]$/;
const LINK_MODES = new Set(['120000', '160000']);
/** Режим «файла нет»: слева — файл создан, справа — удалён. */
const ABSENT = '000000';
/** Имена — те же, что у AGENT_INSTRUCTION_BASENAMES (lib/agents/execution/code-change-paths); сторож сверяет. */
export const AGENT_RULES = new Set([
  'claude.md', 'claude.local.md', 'agents.md', 'agent.md', 'skill.md', 'gemini.md',
  'gemini-extension.json', 'skills-lock.json', 'mcp.json', 'server.json',
]);
/** Тесты общее правило агентам закрывает; чинильщику они открыты: их правка и бывает починкой. */
const TEST = /^tests\/(.+\/)?[^/]+\.tsx?$/;
/**
 * Страницы и компоненты для чужих агентов: каталог с таким именем, где бы он ни
 * лежал (seo — разметка, которую человек на экране не видит), и формы, которые
 * сами объявляют инструменты WebMCP.
 */
const PUBLISHED = [
  /^(app|components)\/(.+\/)?(mcp|webmcp|a2a|crm|zh|oauth|agent-market|kuzmich|seo)\//,
  /^components\/(shared\/webmcptools|marketplace\/marketplaceclient)\./,
];
/** Зоны §7 в нижнем регистре: путь сверяется уже сведённым к одному виду. */
const ZONES = PROTECTED_ZONES.map((z) => ({ ...z, paths: z.paths.map((p) => p.toLowerCase()) }));
/** Git такое имя запишет, а диск человека может прочесть его как другой файл. */
const ALIAS = /[\p{C}\p{Zl}\p{Zp}\\:]|~\d|[. ](?:\/|$)/u;

/**
 * @param {string} raw вывод `git diff --raw -z --no-renames`
 * @returns {{ path: string; modes: string[] }[]}
 */
export function parseRaw(raw) {
  const parts = raw.split('\0');
  if (parts.pop() !== '') throw new Error('список изменений оборван');
  if (parts.length % 2 !== 0) throw new Error('список изменений не разобран: нечётное число полей');
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = RECORD.exec(parts[i]);
    if (!m || parts[i + 1] === '') throw new Error(`запись не разобрана: ${JSON.stringify(parts[i])}`);
    out.push({ path: parts[i + 1], modes: [m[1], m[2]] });
  }
  return out;
}

/**
 * Почему этот путь нельзя пушить роботу; null — можно.
 * @param {{ path: string; modes: string[] }} change modes — до и после правки
 * @returns {string | null}
 */
export function refusalFor({ path, modes }) {
  // NFKC и регистр: «ＳＫＩＬＬ.md» и «Middleware.ts» на диске у человека станут теми же файлами.
  const folded = path.normalize('NFKC').toLowerCase();
  const zones = zonesOfFile(folded, ZONES);
  if (zones.length > 0) return `зона §7 «${zones[0].title}»`;
  const names = folded.split('/');
  if (names.some((n) => n.startsWith('.') || n === 'skills') || AGENT_RULES.has(names[names.length - 1])) {
    return 'автоматика репозитория';
  }
  if (PUBLISHED.some((re) => re.test(folded))) return 'то, что читают чужие агенты';
  // Общее правило открывает в lib/ тексты лендингов; здесь каталог закрыт целиком.
  if (names[0] === 'lib') return 'код в lib/ правит человек';
  if (ALIAS.test(folded)) return 'имя, которое на диске может стать другим файлом';
  if (!TEST.test(folded)) {
    const verdict = judgeCodeChangePath(path);
    if (!verdict.ok) return verdict.reason;
  }
  if (modes.some((m) => LINK_MODES.has(m))) return 'символическая ссылка или подмодуль';
  if (modes[1] === ABSENT) return 'удаление файла';
  if (modes[0] === ABSENT) return 'новый файл';
  return null;
}

/**
 * Файлы упавшей правки: строки JSON `["имя","статус"]`. Пустой список — не
 * «ничего не меняла», а не прочитанный ответ: правка без файлов CI не роняет.
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function parseScope(text) {
  const rows = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const row = (r) => Array.isArray(r) && r.length === 2 && r.every((v) => typeof v === 'string' && v !== '');
  if (rows.length === 0 || !rows.every(row)) throw new Error('список файлов упавшей правки не разобран');
  return new Map(rows);
}

/**
 * Почему файл — не дело чинильщика; null — его дело.
 * @param {string} path
 * @param {Map<string, string>} scope
 * @returns {string | null}
 */
export function outOfScope(path, scope) {
  if (!scope.has(path)) return 'упавшая правка этот файл не меняла';
  return scope.get(path) === 'modified' ? null : 'этого файла до упавшей правки не было';
}

/** Значение аргумента; нет его — проверка не отработала, а не «можно». */
function arg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`нет аргумента ${name}`);
  return process.argv[i + 1];
}

// Запуск — явным путём к файлу; импорт из сторожа ничего не исполняет.
if (process.argv.includes('--raw')) {
  const scope = parseScope(readFileSync(arg('--scope'), 'utf8'));
  const refused = parseRaw(readFileSync(arg('--raw'), 'utf8'))
    .flatMap((c) => { const why = refusalFor(c) ?? outOfScope(c.path, scope); return why ? [`${JSON.stringify(c.path)} — ${why}`] : []; });
  const shown = refused.slice(0, 5);
  if (refused.length > shown.length) shown.push(`и ещё ${refused.length - shown.length}`);
  if (refused.length > 0) {
    process.stdout.write(`${shown.join('; ')}\n`);
    process.exitCode = 3;
  }
}
