#!/usr/bin/env node
/**
 * Что из правки чинильщика CI нельзя пушить без человека.
 *
 * Зовёт работа `deliver` в .github/workflows/ci-sweeper.yml: патч агента уже
 * лежит в индексе, на вход — файл с выводом
 * `git diff --cached --raw -z --no-renames --ignore-submodules=none HEAD`.
 * Скрипт берётся из main, а не из ветки, которую чинят.
 *
 * Запрещено:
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
 *  - сам этот сторож;
 *  - символические ссылки и подмодули: путь у них один, а ведут они в другое
 *    место, и .gitmodules с `ignore = all` прятал подмодуль от `--name-only`.
 *
 * Код выхода: 0 — можно; 3 — нельзя, причины напечатаны; прочее — проверка не
 * отработала, и это не «можно» (CLAUDE.md §4.0).
 * Сторож: tests/unit/agent-write-jobs.test.ts.
 */
import { readFileSync } from 'node:fs';
import { zonesOfFile } from './protected-zones.mjs';

const RECORD = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ [0-9a-f]+ [A-Z]$/;
const LINK_MODES = new Set(['120000', '160000']);
/** Имена — те же, что у AGENT_INSTRUCTION_BASENAMES (lib/agents/execution/code-change-paths); сторож сверяет. */
export const AGENT_RULES = new Set([
  'claude.md', 'claude.local.md', 'agents.md', 'agent.md', 'skill.md', 'gemini.md',
  'gemini-extension.json', 'skills-lock.json',
]);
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
 * Почему этот путь нельзя пушить роботу; null — можно.
 * @param {{ path: string; modes: string[] }} change
 * @returns {string | null}
 */
export function refusalFor({ path, modes }) {
  const zones = zonesOfFile(path);
  if (zones.length > 0) return `зона §7 «${zones[0].title}»`;
  if (path.startsWith('app/api/safety/sos') || path.startsWith('app/api/payments/')) return 'SOS и приём оплаты';
  // NFKC и регистр: «ＳＫＩＬＬ.md» на диске у человека станет тем же файлом инструкций.
  const names = path.normalize('NFKC').toLowerCase().split('/');
  if (names.some((n) => n.startsWith('.') || n === 'skills') || AGENT_RULES.has(names[names.length - 1]) || path === SELF) {
    return 'автоматика репозитория';
  }
  if (modes.some((m) => LINK_MODES.has(m))) return 'символическая ссылка или подмодуль';
  return null;
}

// Запуск — явным путём к файлу; импорт из сторожа ничего не исполняет.
const at = process.argv.indexOf('--raw');
if (at > 0) {
  const refused = parseRaw(readFileSync(process.argv[at + 1], 'utf8'))
    .flatMap((c) => { const why = refusalFor(c); return why ? [`${JSON.stringify(c.path)} — ${why}`] : []; });
  const shown = refused.slice(0, 5);
  if (refused.length > shown.length) shown.push(`и ещё ${refused.length - shown.length}`);
  if (refused.length > 0) {
    process.stdout.write(`${shown.join('; ')}\n`);
    process.exitCode = 3;
  }
}
