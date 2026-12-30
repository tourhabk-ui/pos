/**
 * Никакой инструмент не переписывает исходники на проде.
 *
 * Находка аудита 08.09 (прогон 6). Инструмент «самоисцеления SQL» правил
 * `.ts`-файлы подстрочной заменой и сохранял их на диск. Три довода за
 * удаление, каждого хватило бы поодиночке:
 *
 * 1. ЯДРО УЖЕ ЗАПРЕЩАЛО ЭТО. `lib/agents/kernel/policy.ts`: «правка кода на
 *    проде мимо PR запрещена: код меняется только draft PR + merge человека».
 *    Запрет стоял на пути ядра, а `executeBoardTool` его не спрашивал —
 *    дверь заперли, окно оставили.
 *
 * 2. ЗАМЕНА БЕЗ ГРАНИЦ СЛОВА ЛОМАЛА ПРАВИЛЬНОЕ. В карте есть
 *    «WHERE status NOT IN» → «WHERE booking_status NOT IN», а в rescue-agency
 *    этой формой отбираются АКТИВНЫЕ SOS из `sos_events`, где колонки
 *    `booking_status` нет. Инструмент сломал бы сводку SOS — тот самый
 *    запрос, который накануне чинили, чтобы живой сигнал не терялся.
 *
 * 3. ДЕВЯТЬ ИЗ ОДИННАДЦАТИ целевых файлов удалены ещё в апреле.
 *
 * Сторож держит правило, а не этот случай: запись в файлы репозитория из
 * кода агентов запрещена целиком.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('агенты не пишут в исходники', () => {
  it('ни один файл под lib/agents не зовёт запись на диск', () => {
    const writers: string[] = [];
    for (const file of walk(join(ROOT, 'lib/agents'))) {
      const code = readFileSync(file, 'utf-8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/[^\n]*/gm, '$1');
      if (/\bwriteFileSync\(|\bfs\.promises\.writeFile\(|\bappendFileSync\(/.test(code)) {
        writers.push(relative(ROOT, file).split('\\').join('/'));
      }
    }
    expect(
      writers,
      `правка кода на проде запрещена ядром, но эти пишут: ${writers.join(', ')}`,
    ).toEqual([]);
  });

  it('исполнителя самоисцеления нет в реестре инициатив', () => {
    const EXEC = readFileSync('lib/agents/execution/initiative-executor.ts', 'utf-8');
    expect(EXEC).not.toMatch(/sql_query_fix:\s+executeSQLQueryFix/);
    expect(EXEC).not.toMatch(/^\s*'sql_query_fix',/m);
  });

  it('запрет ядра на месте — на нём и держится довод', () => {
    const POLICY = readFileSync('lib/agents/kernel/policy.ts', 'utf-8');
    expect(POLICY).toContain('правка кода на проде мимо PR запрещена');
  });
});
