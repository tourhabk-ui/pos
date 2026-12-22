#!/usr/bin/env node
/**
 * Мутации списком: сломать правило в одном месте, прогнать тест, вернуть файл.
 * Одна строка на мутацию — RED (тест поймал), GREEN(!) (не поймал),
 * NO-MATCH (строки в файле нет), NO-TESTS (vitest не нашёл ни одного теста),
 * NO-LOAD (файл теста не загрузился), BASE-RED (тест красный и без мутации).
 * Полный вывод теста — в лог, не в консоль.
 *
 * NO-TESTS (01.12): до этого дня `test` уходил в vitest одним аргументом.
 * Два файла или `-t "имя"` в одной строке vitest читал как один фильтр,
 * не находил тестов, выходил с кодом 1 — и скрипт писал RED. Отчёты
 * «мутации N из N» в нескольких PR были не подтверждены. Теперь строка
 * делится на аргументы с учётом кавычек, а «тестов не найдено» — не поимка.
 *
 * NO-LOAD и BASE-RED (22.12): поломка, от которой модуль не собирается, роняет
 * файл теста целиком — правило при этом никто не проверил. А тест, красный и
 * без поломки, «ловит» любую: так в один день вышли две ложные поимки. Поэтому
 * каждый набор тестов сначала прогоняется на целом коде, один раз на список.
 *
 * Зачем скриптом: раньше каждая мутация — отдельный вызов модели с полным
 * выводом vitest (статья arXiv 2611.10022: механические шаги дешевле
 * программой, модель — только для суждения; слово владельца 20.11).
 *
 *   node scripts/session/mutate.mjs list.json
 *   list.json: [{ "name", "file", "old", "new", "test" }] или "cmd": [...]
 *   "test": "tests/a.test.ts tests/b.test.ts -t \"имя теста\"" — несколько
 *   файлов и фильтр в одной строке, кавычки держат пробелы.
 *
 * Файл возвращается всегда — и при падении теста, и при Ctrl+C.
 * Код выхода 1, если есть что угодно, кроме RED.
 */
import { readFileSync, writeFileSync, mkdtempSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/**
 * Строка аргументов → массив, как её разобрал бы shell: пробелы делят,
 * двойные и одинарные кавычки держат пробелы внутри и снимаются.
 */
export function splitArgs(line) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has) { out.push(cur); cur = ''; has = false; }
    } else {
      cur += ch;
      has = true;
    }
  }
  if (quote) throw new Error(`незакрытая кавычка в «${line}»`);
  if (has) out.push(cur);
  return out;
}

/**
 * vitest не нашёл ни одного теста: файл не тот или фильтр мимо. Фраза
 * должна стоять без итоговой строки «Tests N …»: падающий тест может сам
 * напечатать её в диффе ожидания, и это поимка, а не пустой прогон.
 */
const NO_TESTS_RE = /No test files found|No test found in suite|No tests found/i;
const TESTS_RAN_RE = /^\s*Tests\s+\d+/m;
export function noTestsRan(output) {
  return NO_TESTS_RE.test(output) && !TESTS_RAN_RE.test(output);
}

/**
 * Файл теста не загрузился: vitest пишет у него «(0 test)», а в итоге — ни одного
 * упавшего теста. Упавший тест рядом — поимка. Упавший beforeAll — тоже: файл
 * загружен, тесты в нём названы и пропущены (Bugbot, #4494).
 */
export function notLoaded(output) {
  return /^\s*(?:❯|FAIL).*\(0 test\)|^\s*Tests\s+no tests/m.test(output) && !/^\s*Tests\s+\d+ failed/m.test(output);
}

const commandOf = (m) => (Array.isArray(m.cmd) && m.cmd.length > 0
  ? m.cmd
  : ['npx', 'vitest', 'run', ...(Array.isArray(m.test) ? m.test : splitArgs(String(m.test ?? '')))]);

/** Прогон каждого набора на целом коде: набор → вывод красного прогона или null. */
export function baselineOf(list, run) {
  const seen = new Map();
  for (const m of list) {
    const cmd = commandOf(m);
    const key = JSON.stringify(cmd);
    if (seen.has(key)) continue;
    const r = run(cmd);
    seen.set(key, r.status === 0 ? null : r.output);
  }
  return (m) => seen.get(JSON.stringify(commandOf(m))) ?? null;
}

/** Одна мутация. `run(cmd)` — исполнитель, подменяемый в тесте. */
export function mutateOnce(m, run) {
  const original = readFileSync(m.file, 'utf8');
  if (!original.includes(m.old)) return { name: m.name, verdict: 'NO-MATCH', detail: '' };
  let restored = false;
  const restore = () => {
    if (!restored) { writeFileSync(m.file, original); restored = true; }
  };
  const onSignal = () => { restore(); process.exit(130); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    // Функцией: в строке замены «$'» и «$&» — подстановки, и файл портился бы не так.
    writeFileSync(m.file, original.replace(m.old, () => m.new));
    const r = run(commandOf(m));
    if (noTestsRan(r.output)) return { name: m.name, verdict: 'NO-TESTS', detail: 'тестов не найдено', output: r.output };
    if (notLoaded(r.output)) return { name: m.name, verdict: 'NO-LOAD', detail: 'файл теста не загрузился', output: r.output };
    const failed = /Tests\s+(\d+ failed[^\n]*)/.exec(r.output)?.[1] ?? '';
    return { name: m.name, verdict: r.status === 0 ? 'GREEN(!)' : 'RED', detail: failed, output: r.output };
  } finally {
    restore();
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }
}

function spawnRun(cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // Без цвета: коды ANSI стоят внутри итоговых строк vitest, и ни одно правило выше их не узнало бы.
  return { status: r.status ?? 1, output: stripVTControlCharacters(`${r.stdout ?? ''}${r.stderr ?? ''}`) };
}

function main() {
  const listPath = process.argv[2];
  if (!listPath) {
    console.error('Нужен список мутаций: node scripts/session/mutate.mjs list.json');
    process.exit(2);
  }
  const list = JSON.parse(readFileSync(listPath, 'utf8'));
  const log = join(mkdtempSync(join(tmpdir(), 'mutate-')), 'mutate.log');
  let bad = 0;
  const baseRed = baselineOf(list, spawnRun);
  for (const m of list) {
    const base = baseRed(m);
    const res = base === null
      ? mutateOnce(m, spawnRun)
      : { name: m.name, verdict: 'BASE-RED', detail: 'тест красный и без мутации', output: base };
    if (res.verdict !== 'RED') bad += 1;
    appendFileSync(log, `=== ${res.name}: ${res.verdict}\n${res.output ?? ''}\n`);
    console.log(`${res.verdict.padEnd(9)} ${res.name}${res.detail ? ` — ${res.detail}` : ''}`);
  }
  console.log(`итог: ${list.length - bad} из ${list.length} пойманы; лог ${log}`);
  process.exit(bad > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main();
