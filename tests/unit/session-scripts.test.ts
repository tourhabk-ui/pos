/**
 * Команды сессии в scripts/session (слово владельца 20.11: «делай а то очень
 * быстро тает лимит»): механические шаги — программой, по строке на шаг,
 * а не вызовами модели с полным выводом в контексте.
 *
 * Проверки — исполнением:
 *  - prepush: план шагов по изменённым файлам (вызов planFor);
 *  - mutate: файл ломается, тест зовётся, файл возвращается — при любом исходе;
 *  - after-merge: настоящий bash на временных git-репозиториях — влитая
 *    ветка перезаписывается от main, невлитая работа — отказ, ветка цела.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { planFor } from '@/scripts/session/prepush.mjs';
import { baselineOf, mutateOnce, splitArgs } from '@/scripts/session/mutate.mjs';

const names = (p: ReturnType<typeof planFor>) => p.steps.map((s) => s.name);

describe('prepush: план по изменённым файлам', () => {
  it('код TypeScript — tsc, линтер по файлам, зависимые тесты; тест — сам тест', () => {
    const p = planFor(['lib/safety/mchs-bulletin.ts', 'tests/unit/mchs-row-words.test.ts', 'docs/x.md']);
    expect(names(p)).toEqual(['tsc', 'eslint', 'тесты изменённые', 'тесты зависимые']);
    expect(p.steps.find((s) => s.name === 'eslint')?.cmd).toEqual(['npx', 'eslint', 'lib/safety/mchs-bulletin.ts', 'tests/unit/mchs-row-words.test.ts']);
    expect(p.steps.find((s) => s.name === 'тесты зависимые')?.cmd.slice(-1)).toEqual(['lib/safety/mchs-bulletin.ts']);
  });

  it('только документы — шагов нет; миграция не линтуется', () => {
    expect(planFor(['docs/a.md', 'CLAUDE.md']).steps).toEqual([]);
    expect(names(planFor(['migrations/1471_x.sql'], { existing: [1470] }))).toEqual([]);
  });

  it('тест на базе — шаг при адресе базы, без него — сказано, что не прогнан', () => {
    const pg = 'tests/integration/alert-place-scope.pg.test.ts';
    expect(names(planFor([pg], { hasPg: true }))).toContain('тесты на базе');
    const off = planFor([pg]);
    expect(names(off)).not.toContain('тесты на базе');
    expect(off.notes.join('\n')).toContain(`тесты на базе не прогнаны (нет KERNEL_PG_TEST_URL): ${pg}`);
  });

  it('защищённая зона и занятый номер миграции названы', () => {
    const p = planFor(['middleware.ts', 'migrations/1470_dup.sql'], { existing: [1469, 1470] });
    expect(p.notes.join('\n')).toMatch(/защищённые зоны: middleware\.ts → middleware — в PR нужен раздел «## Слово владельца»/);
    expect(p.notes.join('\n')).toContain('номер 1470 уже есть в базе — перенумеровать (свободный 1471)');
    expect(planFor(['lib/x.ts']).notes).toContain('защищённых зон нет');
  });
});

describe('mutate: сломать, прогнать, вернуть', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'mut-'));
    const file = join(dir, 'rule.ts');
    writeFileSync(file, 'export const LIMIT = 10;\n');
    return file;
  };
  /** «Тест»: красный, если в файле нет исходной строки. */
  const check = (file: string) => ['node', '-e', `process.exit(require('fs').readFileSync(${JSON.stringify(file)},'utf8').includes('LIMIT = 10') ? 0 : 1)`];
  const run = (cmd: string[]) => {
    const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8' });
    return { status: r.status ?? 1, output: `${r.stdout}${r.stderr}` };
  };

  it('тест поймал — RED, файл возвращён', () => {
    const file = setup();
    const res = mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = 11', cmd: check(file) }, run);
    expect(res.verdict).toBe('RED');
    expect(readFileSync(file, 'utf8')).toBe('export const LIMIT = 10;\n');
  });

  it('тест не заметил — GREEN(!); строки нет — NO-MATCH; файл тот же', () => {
    const file = setup();
    const quiet = mutateOnce({ name: 'm', file, old: 'export', new: 'export /* x */', cmd: check(file) }, run);
    expect(quiet.verdict).toBe('GREEN(!)');
    expect(mutateOnce({ name: 'n', file, old: 'нет такой строки', new: 'x', cmd: check(file) }, run).verdict).toBe('NO-MATCH');
    expect(readFileSync(file, 'utf8')).toBe('export const LIMIT = 10;\n');
  });

  // 01.12: строка `test` уходила в vitest одним аргументом — два файла или
  // `-t "имя"` vitest читал как один фильтр, не находил тестов, выходил с 1,
  // и мутация считалась пойманной.
  it('строка test делится на аргументы с кавычками и уходит в vitest списком', () => {
    const file = setup();
    let seen: string[] = [];
    const spy = (cmd: string[]) => { seen = cmd; return { status: 1, output: ' Tests  1 failed | 3 passed (4)' }; };
    const res = mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = 11', test: 'tests/a.test.ts tests/b.test.ts -t "живая дописка"' }, spy);
    expect(seen).toEqual(['npx', 'vitest', 'run', 'tests/a.test.ts', 'tests/b.test.ts', '-t', 'живая дописка']);
    expect(res.verdict).toBe('RED');
    expect(splitArgs("a  'b c' \"d\"")).toEqual(['a', 'b c', 'd']);
    expect(() => splitArgs('a "b')).toThrow('незакрытая кавычка');
  });

  it('vitest не нашёл тестов — NO-TESTS, а не RED; файл возвращён', () => {
    const file = setup();
    const none = () => ({ status: 1, output: 'No test files found, exiting with code 1\n' });
    const res = mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = 11', test: 'tests/нет-такого.test.ts' }, none);
    expect(res.verdict).toBe('NO-TESTS');
    expect(readFileSync(file, 'utf8')).toBe('export const LIMIT = 10;\n');
  });

  it('фраза «No test files found» в выводе упавшего теста — это поимка, а не пустой прогон', () => {
    const file = setup();
    const failedWithText = () => ({ status: 1, output: "- Expected 'No test files found'\n Tests  1 failed | 11 passed (12)\n" });
    expect(mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = 11', test: 'tests/x.test.ts' }, failedWithText).verdict).toBe('RED');
  });

  it('замена вставляется как есть: «$\'» и «$&» — не подстановки', () => {
    const file = setup();
    let seen = '';
    mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: "LIMIT = '$' + '$&'", cmd: ['x'] }, () => { seen = readFileSync(file, 'utf8'); return { status: 1, output: '' }; });
    expect(seen).toBe("export const LIMIT = '$' + '$&';\n");
  });

  it('поломка не дала файлу теста загрузиться — NO-LOAD, а не поимка', () => {
    const file = setup();
    const verdict = (output: string) => mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = = 11', test: 'tests/x.test.ts' }, () => ({ status: 1, output })).verdict;
    expect(verdict(' ❯ |node| tests/x.test.ts (0 test)\n Test Files  1 failed (1)\n      Tests  no tests\n')).toBe('NO-LOAD');
    // Второй файл набора прошёл, а этот не собрался — правило всё равно не проверено.
    expect(verdict(' ❯ |node| tests/x.test.ts (0 test)\n ✓ |node| tests/y.test.ts (7 tests) 5ms\n Test Files  1 failed | 1 passed (2)\n      Tests  7 passed (7)\n')).toBe('NO-LOAD');
    // Файл загружен, упал beforeAll: тесты названы и пропущены — поломку заметили.
    expect(verdict(' ❯ |node| tests/x.test.ts (3 tests | 3 skipped) 5ms\n Test Files  1 failed (1)\n      Tests  3 skipped (3)\n')).toBe('RED');
    expect(verdict(' Test Files  2 failed (2)\n      Tests  1 failed | 7 passed (8)\n')).toBe('RED');
  });

  it('тест красный и без поломки — назван до мутаций; каждый набор на целом коде прогоняется раз', () => {
    const calls: string[] = [];
    const base = baselineOf(
      [{ test: 'tests/a.test.ts' }, { test: 'tests/a.test.ts' }, { test: 'tests/b.test.ts' }],
      (cmd: string[]) => { calls.push(cmd.at(-1)!); return cmd.at(-1) === 'tests/b.test.ts' ? { status: 1, output: 'красный' } : { status: 0, output: '' }; },
    );
    expect(calls).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
    expect(base({ test: 'tests/a.test.ts' })).toBeNull();
    expect(base({ test: 'tests/b.test.ts' })).toBe('красный');
  });

  it('список целиком: ложной поимки нет, код выхода 1, файл возвращён', () => {
    const file = setup();
    const list = join(mkdtempSync(join(tmpdir(), 'mut-list-')), 'list.json');
    const always = ['node', '-e', 'process.exit(1)'];
    writeFileSync(list, JSON.stringify([
      { name: 'ловится', file, old: 'LIMIT = 10', new: 'LIMIT = 11', cmd: check(file) },
      { name: 'красный всегда', file, old: 'LIMIT = 10', new: 'LIMIT = 11', cmd: always },
    ]));
    const r = spawnSync('node', [resolve('scripts/session/mutate.mjs'), list], { encoding: 'utf8' });
    expect(r.stdout).toMatch(/^RED\s+ловится$/m);
    expect(r.stdout).toMatch(/^BASE-RED\s+красный всегда — тест красный и без мутации$/m);
    expect(r.stdout).toContain('итог: 1 из 2 пойманы');
    expect(r.status).toBe(1);
    expect(readFileSync(file, 'utf8')).toBe('export const LIMIT = 10;\n');
  });

  it('вывод vitest с цветом: незагруженный файл — NO-LOAD, упавший beforeAll — RED', () => {
    const file = setup();
    const list = join(mkdtempSync(join(tmpdir(), 'mut-list-')), 'list.json');
    // Итоговые строки с кодами цвета, как их печатает vitest при FORCE_COLOR.
    const colored = (tests: string, files: string) => ['node', '-e',
      `const t=require('fs').readFileSync(${JSON.stringify(file)},'utf8');if(t.includes('LIMIT = 10'))process.exit(0);process.stdout.write(${JSON.stringify(`\u001b[31m❯\u001b[39m |node| tests/x.test.ts \u001b[2m(\u001b[22m${files}\u001b[2m)\u001b[22m\n\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[31m1 failed\u001b[39m\u001b[22m (1)\n\u001b[2m      Tests \u001b[22m ${tests}\n`)});process.exit(1)`];
    writeFileSync(list, JSON.stringify([
      { name: 'не загрузился', file, old: 'LIMIT = 10', new: 'LIMIT = 11', cmd: colored('no tests', '0 test') },
      { name: 'упал хук', file, old: 'LIMIT = 10', new: 'LIMIT = 11', cmd: colored('3 skipped (3)', '3 tests') },
    ]));
    const r = spawnSync('node', [resolve('scripts/session/mutate.mjs'), list], { encoding: 'utf8' });
    expect(r.stdout).toMatch(/^NO-LOAD\s+не загрузился/m);
    expect(r.stdout).toMatch(/^RED\s+упал хук/m);
  });

  it('прогон упал с исключением — файл всё равно возвращён', () => {
    const file = setup();
    expect(() => mutateOnce({ name: 'm', file, old: 'LIMIT = 10', new: 'LIMIT = 0', cmd: ['x'] }, () => { throw new Error('boom'); })).toThrow('boom');
    expect(readFileSync(file, 'utf8')).toBe('export const LIMIT = 10;\n');
  });
});

describe('after-merge: ветка заново от main', () => {
  const SCRIPT = resolve('scripts/session/after-merge.sh');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.org',
  };
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'color.ui=false', ...args], { cwd, env, encoding: 'utf8' }).trim();
  const commit = (cwd: string, file: string, text: string, msg: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-q', '-m', msg);
  };
  /** Сервер с main и веткой сессии `s`, в которой одна правка a.txt. */
  const world = () => {
    const root = mkdtempSync(join(tmpdir(), 'am-'));
    const origin = join(root, 'origin.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    const wc = join(root, 'wc');
    git(root, 'clone', '-q', origin, wc);
    git(wc, 'checkout', '-q', '-b', 'main');
    commit(wc, 'base.txt', 'base\n', 'base');
    git(wc, 'push', '-q', '-u', 'origin', 'main');
    git(wc, 'checkout', '-q', '-b', 's');
    commit(wc, 'a.txt', 'a\n', 'work');
    git(wc, 'push', '-q', '-u', 'origin', 's');
    return wc;
  };
  const squashIntoMain = (wc: string) => {
    git(wc, 'checkout', '-q', 'main');
    commit(wc, 'a.txt', 'a\n', 'squash of s');
    commit(wc, 'other.txt', 'other\n', 'someone else');
    git(wc, 'push', '-q', 'origin', 'main');
  };
  const runScript = (wc: string, branch: string) =>
    spawnSync('bash', [SCRIPT, branch], { cwd: wc, env, encoding: 'utf8' });

  it('ветка влита (squash) — перезаписана от main и запушена', () => {
    const wc = world();
    squashIntoMain(wc);
    const r = runScript(wc, 's');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^OK {4}s = /);
    expect(git(wc, 'ls-remote', 'origin', 'refs/heads/s').split('\t')[0]).toBe(git(wc, 'rev-parse', 'origin/main'));
    expect(git(wc, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('s');
  });

  it('на ветке невлитая правка — отказ, ветка на сервере не тронута', () => {
    const wc = world();
    squashIntoMain(wc);
    git(wc, 'checkout', '-q', 's');
    commit(wc, 'b.txt', 'b\n', 'not merged');
    git(wc, 'push', '-q', 'origin', 's');
    const before = git(wc, 'ls-remote', 'origin', 'refs/heads/s');
    const r = runScript(wc, 's');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ОТКАЗ: на origin\/s .* есть изменения, которых нет в main/);
    expect(git(wc, 'ls-remote', 'origin', 'refs/heads/s')).toBe(before);
  });

  it('ветки на сервере нет — создана от main', () => {
    const wc = world();
    git(wc, 'push', '-q', 'origin', '--delete', 's');
    const r = runScript(wc, 's');
    expect(r.status, r.stderr).toBe(0);
    expect(git(wc, 'ls-remote', 'origin', 'refs/heads/s').split('\t')[0]).toBe(git(wc, 'rev-parse', 'origin/main'));
  });
});
