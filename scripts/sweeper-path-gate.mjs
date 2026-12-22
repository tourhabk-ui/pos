#!/usr/bin/env node
/**
 * Что из правки чинильщика CI нельзя пушить без человека.
 *
 * Зовёт работа `deliver` в .github/workflows/ci-sweeper.yml: патч агента уже
 * лежит в индексе, на вход — файл с выводом
 * `git diff --cached --raw -z --no-renames --ignore-submodules=none HEAD`.
 * Скрипт берётся из main, а не из ветки, которую чинят.
 *
 * Разрешено только то, что упавшая правка и так меняет, — файлы PR, а на main
 * файлы упавшего коммита (`--scope`: имена строками JSON от GitHub). Эти файлы
 * человек уже читает. Тесты — на общих правах: переписать чужой — способ сделать
 * CI зелёным, не починив (ревью безопасности #4485). Прежде разрешалось всё, кроме перечня
 * ниже, и четыре ревью подряд находили рядом с закрытым файлом открытого
 * соседа: кнопку, которая копирует адрес MCP, next.config.js, сборщик карты
 * сайта (#4485). Нужна правка другого файла — чинильщик скажет о ней человеку.
 *
 * Запрещено и внутри этих файлов:
 *  - зоны §7 по реестру scripts/protected-zones.mjs. До 22.12 здесь стоял свой
 *    короткий список, и из зон он закрывал две (независимое ревью #4465);
 *  - всё, что начинается с точки, на любой глубине (.github, .claude, .agents,
 *    .husky, .mcp.json, .npmrc…), CLAUDE.md и AGENTS.md — автоматика
 *    репозитория: права, хуки, инструкции агентам. Правило, а не перечень:
 *    перечень из двух каталогов пропускал .husky/pre-commit, который
 *    исполнится у человека, и .agents/, куда ведёт ссылка из .claude/skills;
 *  - инструкции агентам под обычными именами: SKILL.md, AGENT.md, GEMINI.md на
 *    любой глубине, всё в каталогах skills/ и манифесты расширений. Корневой
 *    SKILL.md и skills/vedar-kamchatka раздаются наружу скиллом Ведара, и
 *    правку по чужому логу CI исполнил бы чужой агент (ревью безопасности #4465);
 *  - каталоги, из которых собирается текст для чужих агентов: lib/agent
 *    (скилл), lib/mcp и app/api/mcp (инструменты, правила, инструкция хосту),
 *    lib/a2a и app/api/a2a, lib/webmcp, integrations/, файлы llms* и openapi*,
 *    адреса сервера MCP в mcp.json и server.json. lib/kuzmich — целиком: там
 *    описания инструментов, которые MCP отдаёт чужому агенту (tool-schemas), и
 *    сами ответы (core); закрытые по одному agent-* их пропускали (ревью
 *    безопасности #4485). lib/crm — тоже: там инструменты партнёрского MCP, его
 *    ключи и вход; двери к ним — app/api/hub/crm и app/oauth, экран —
 *    components/crm. Адреса, куда
 *    ходят агенты (app/mcp, app/zh, robots*, sitemap*), сторож сверяет с
 *    реестром входов lib/analytics/agent-entry-paths. Каталогами, а не списком модулей: список из одного
 *    файла пропускал то, что в этот файл подставляется (Bugbot, #4485). Модули
 *    вне этих каталогов — поимённо, и сторож требует здесь каждый, где
 *    экспортирована константа *_AGENT, *_AGENT_NOTE или *_NOTE_AGENT*. Предел
 *    назван: строку в ответ агенту добавляет и обычный модуль (подпись поля
 *    формы брони, lib/leads/contact-verify). Такой файл открыт, если его меняет
 *    сама упавшая правка: до main её читает человек в PR;
 *  - двойник закрытого файла, даже если его завёл сам PR: путь сверяется во
 *    всех видах, под которыми его прочтёт Next или импорт без расширения —
 *    без групп `(g)` и слотов `@x`, из src/ и pages/, с другим расширением;
 *  - имя, которое на диске у человека может стать другим файлом: невидимый
 *    символ, «\\», «:», «~1», точка или пробел в конце куска пути. Регистр и
 *    ширина букв сводятся к одному виду до сверки, в том числе с зонами;
 *  - новый файл и удаление любого файла. Чинильщик правит то, что есть. Один
 *    адрес сайта Next собирает из разных путей: `app/(g)/api/payments` отвечает
 *    на /api/payments, а в реестре зон такого пути нет (ревью безопасности
 *    #4485). Импорт без расширения берёт .js раньше .ts, и новый файл встаёт на
 *    место готового — и в сайте, и в tests/helpers, на котором стоят сторожа
 *    (Bugbot, #4485). Разбирать каждую такую запись — снова перечень, а
 *    существующий файл уже стоит там, куда его поставил человек. Удалённый
 *    тест — способ сделать CI зелёным, не починив;
 *  - сам этот сторож;
 *  - символические ссылки и подмодули: путь у них один, а ведут они в другое
 *    место, и .gitmodules с `ignore = all` прятал подмодуль от `--name-only`.
 *
 * Код выхода: 0 — можно; 3 — нельзя, причины напечатаны; прочее — проверка не
 * отработала, и это не «можно» (CLAUDE.md §4.0).
 * Сторож: tests/unit/agent-write-jobs.test.ts.
 */
import { readFileSync } from 'node:fs';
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
/** Откуда под обычными именами читают чужие агенты: каталоги от корня, начало имени на любой глубине, модули с указаниями агенту. */
const PUBLISHED = {
  dirs: ['integrations/', 'lib/agent/', 'lib/mcp/', 'lib/a2a/', 'lib/webmcp/', 'lib/kuzmich/', 'lib/crm/', 'app/api/mcp/', 'app/api/a2a/', 'app/api/hub/crm/', 'components/crm/', 'app/mcp/', 'app/oauth/', 'app/zh/'],
  names: /^(llms|openapi|robots|sitemap)/,
  /** Страницы кабинетов, на которых стоит экран партнёрских ключей (components/crm/TasksScreen). */
  pages: /^app\/hub\/[^/]+\/tasks\//,
  files: new Set([
    'lib/tours/seats-origin.ts', 'lib/tours/price-label.ts', 'lib/transfers/charter-request.ts',
    'components/shared/webmcptools.tsx',
  ]),
};
/** Зоны §7 в нижнем регистре: путь сверяется уже сведённым к одному виду. */
const ZONES = PROTECTED_ZONES.map((z) => ({ ...z, paths: z.paths.map((p) => p.toLowerCase()) }));
/** Git такое имя запишет, а диск человека может прочесть его как другой файл. */
const ALIAS = /[\p{C}\p{Zl}\p{Zp}\\:]|~\d|[. ](?:\/|$)/u;
const SELF = 'scripts/sweeper-path-gate.mjs';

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
 * Все пути, под которыми этот файл могут прочесть: сам путь и его двойники.
 * @param {string} folded
 * @returns {string[]}
 */
function readAs(folded) {
  const plain = folded.split('/')
    .map((n) => n.replace(/^(\(\.+\))+/, ''))
    .filter((n) => n !== '' && !/^\([^)]*\)$/.test(n) && !n.startsWith('@'))
    .join('/')
    .replace(/^src\//, '');
  const forms = [folded, plain];
  const page = /^pages\/(.+?)(?:\/index)?\.[a-z]+$/.exec(plain);
  if (page) forms.push(`app/${page[1]}/route.ts`, `app/${page[1]}/page.tsx`);
  const code = /^(.+)\.(?:[cm]?[jt]s|[jt]sx|json)$/.exec(plain);
  if (code) for (const ext of ['ts', 'tsx', 'js', 'mjs']) forms.push(`${code[1]}.${ext}`);
  return [...new Set(forms)];
}

/**
 * Почему этот путь нельзя пушить роботу; null — можно.
 * @param {{ path: string; modes: string[] }} change modes — до и после правки
 * @returns {string | null}
 */
export function refusalFor({ path, modes }) {
  // NFKC и регистр: «ＳＫＩＬＬ.md» и «Middleware.ts» на диске у человека станут теми же файлами.
  const folded = path.normalize('NFKC').toLowerCase();
  const forms = readAs(folded);
  for (const form of forms) {
    const zones = zonesOfFile(form, ZONES);
    if (zones.length > 0) return `зона §7 «${zones[0].title}»`;
    if (form.startsWith('app/api/safety/sos') || form.startsWith('app/api/payments/')) return 'SOS и приём оплаты';
  }
  const names = folded.split('/');
  if (names.some((n) => n.startsWith('.') || n === 'skills') || AGENT_RULES.has(names[names.length - 1]) || forms.includes(SELF)) {
    return 'автоматика репозитория';
  }
  if (names.some((n) => PUBLISHED.names.test(n))
    || forms.some((f) => PUBLISHED.dirs.some((d) => f.startsWith(d)) || PUBLISHED.files.has(f) || PUBLISHED.pages.test(f))) {
    return 'то, что читают чужие агенты';
  }
  if (ALIAS.test(folded)) return 'имя, которое на диске может стать другим файлом';
  if (modes.some((m) => LINK_MODES.has(m))) return 'символическая ссылка или подмодуль';
  if (modes[1] === ABSENT) return 'удаление файла';
  if (modes[0] === ABSENT) return 'новый файл';
  return null;
}

/**
 * Файлы упавшей правки: имена строками JSON. Пустой список — не «ничего не
 * меняла», а не прочитанный ответ: правка без файлов CI не роняет.
 * @param {string} text
 * @returns {Set<string>}
 */
export function parseScope(text) {
  const names = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (names.length === 0 || names.some((n) => typeof n !== 'string' || n === '')) throw new Error('список файлов упавшей правки не разобран');
  return new Set(names);
}

/**
 * Почему файл — не дело чинильщика; null — его дело.
 * @param {string} path
 * @param {Set<string>} scope
 * @returns {string | null}
 */
export function outOfScope(path, scope) {
  return scope.has(path) ? null : 'упавшая правка этот файл не меняла';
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
