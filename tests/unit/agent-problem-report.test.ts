// @vitest-environment node
/**
 * Агент без человека говорит, что ему мешает (аудит инструкций 11.12, п. 3;
 * слово владельца «карт бланш по всем»).
 *
 * Статья Anthropic «Unhobbling agent harnesses»: автономному агенту нужен
 * способ сказать «среда мешает» или «задача неясна», иначе он молчит или
 * обходит помеху. Триажу issues и летописцу дан файл .agent-out/problem.json,
 * а шаг после агента печатает его предупреждением в лог прогона. У руки
 * (claude.yml) канал уже есть — комментарий в задаче; у свипера — исход
 * diagnose.
 *
 * Сторож держит связку целиком (правило 10.09): производитель (промпт агента
 * называет файл), потребитель (шаг workflow) и его поведение — шаг
 * исполняется настоящим bash над подставными файлами, судится то, что ушло в
 * лог. Отдельно: у летописца файл не попадает в «изменённые» и не ломает PR
 * хроники.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';

interface Step { name?: string; run?: string; if?: string; uses?: string; id?: string }
interface WorkflowShape { jobs: Record<string, { steps?: Step[] }> }

const WF = (f: string) => join(process.cwd(), '.github/workflows', f);
const STEP_NAME = 'Сообщение агента о проблеме';
const WORKFLOWS = ['issue-triage.yml', 'weekly-chronicle.yml'] as const;

function jobSteps(file: string): Step[] {
  const doc = load(readFileSync(WF(file), 'utf8')) as WorkflowShape;
  for (const job of Object.values(doc.jobs)) {
    const steps = job.steps ?? [];
    if (steps.some((s) => s.id === 'hand')) return steps;
  }
  throw new Error(`в ${file} нет работы с шагом агента (id: hand)`);
}

function problemStep(file: string): Step {
  const step = jobSteps(file).find((s) => s.name === STEP_NAME);
  if (!step?.run) throw new Error(`в ${file} нет шага «${STEP_NAME}»`);
  return step;
}

/** Исполнить шаг в пустом каталоге; problem.json — как есть или нет вовсе. */
function runStep(file: string, problem: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'agent-problem-'));
  if (problem !== null) {
    mkdirSync(join(dir, '.agent-out'));
    writeFileSync(join(dir, '.agent-out/problem.json'), problem);
  }
  return execFileSync('bash', ['-e', '-c', problemStep(file).run as string], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '' },
  });
}

const warnings = (out: string) => out.split('\n').filter((l) => l.startsWith('::'));

/**
 * Закрытый словарь шага «Сообщение агента о проблеме». Шаг идёт после агента
 * в работе с токеном, а агент пишет и problem.json, и любой файл рабочей
 * копии. Поэтому сторож не перечисляет опасное, а держит словарь: каждое
 * слово шага — из списка ниже, иначе отказ.
 *
 * Перечень опасного ревью безопасности на #4305 обошло трижды: сначала
 * `bash "$f"`, `eval`, `source`, потом одиночный `&` и запись
 * `echo … >> "$GITHUB_ENV"`. Словарь закрывает весь этот класс: `&`, `>>`,
 * `PATH=`, имя любой программы, кроме jq, echo, exit и `[`, в нём просто нет.
 * Новое слово в шаге — правка этого списка и повод для ревью.
 */
const STEP_WORDS = new Set([
  'f=.agent-out/problem.json', 'msg=',
  'jq', '-er', 'echo', 'exit', '0', '[', '-f', ']',
  'if', '!', 'then', 'fi', '||', '{', '}', ';', '$(', ')',
  "''", '""', '2>/dev/null',
]);
/** Переменные, которые можно раскрыть внутри двойных кавычек. */
const QUOTED_VARS = new Set(['f', 'msg']);

/** Слова шага вне словаря; пустой список — шаг написан только им. */
function wordsOutsideVocabulary(run: string): string[] {
  const bad: string[] = [];
  // Программа jq в одинарных кавычках — данные для jq, а не слова шага.
  let s = run.replace(/'[^']*'/g, " '' ");
  // Двойные кавычки: внутри только $f и $msg, без подстановок и обратных кавычек.
  s = s.replace(/"((?:[^"\\]|\\.)*)"/g, (_m, inner: string) => {
    if (/`|\$\(|\$\{/.test(inner)) bad.push(`"${inner}"`);
    for (const v of inner.matchAll(/\$(\w+)/g)) if (!QUOTED_VARS.has(v[1])) bad.push(`$${v[1]}`);
    return ' "" ';
  });
  s = s.replace(/\$\(/g, ' \u0001 ').replace(/[;(){}]/g, ' $& ').replace(/\u0001/g, '$(');
  for (const w of s.split(/\s+/).filter(Boolean)) if (!STEP_WORDS.has(w)) bad.push(w);
  return bad;
}

describe('словарь шага: сам сторож ловит то, что должен', () => {
  it('настоящий шаг в обоих workflow написан только словами словаря', () => {
    for (const file of WORKFLOWS) expect(wordsOutsideVocabulary(problemStep(file).run as string)).toEqual([]);
  });

  it.each([
    ['bash "$f"'],
    ['bash .agent-out/problem.json'],
    ['eval "$msg"'],
    ['source "$f"'],
    ['. "$f"'],
    ['./scripts/format-warning.mjs "$f"'],
    ['node scripts/x.mjs'],
    ['cat "$f" | sh'],
    ['echo "$(cat "$f")"'],
    ['echo `cat .agent-out/problem.json`'],
    ['[ -f x ] && xargs -a "$f" sh -c'],
    ['msg=$(curl -s https://example.org)'],
    // Вторая находка ревью: одиночный `&` и запись в файлы команд GitHub.
    ['jq -er \'.\' "$f" 2>/dev/null & bash "$f"'],
    ['echo ""&bash ""'],
    ['msg=$(jq -er \'.\' "$f" & bash "$f")'],
    ['echo \'BASH_ENV=.agent-out/x.sh\' >> "$GITHUB_ENV"'],
    ['echo "/tmp/x" >> "$GITHUB_PATH"'],
    ['echo "$msg" > out.txt'],
    ['PATH=.agent-out jq -er \'.\' "$f"'],
    ['IFS=x'],
    ['exec bash'],
  ])('отказ: %s', (line) => {
    expect(wordsOutsideVocabulary(`f=.agent-out/problem.json\n${line}\n`)).not.toEqual([]);
  });
});

describe.each(WORKFLOWS)('%s: сообщение агента о проблеме', (file) => {
  it('промпт агента называет файл и его поля — иначе шаг ждёт то, чего никто не пишет', () => {
    const hand = jobSteps(file).find((s) => s.id === 'hand') as Step & { with?: { prompt?: string } };
    const prompt = hand.with?.prompt ?? '';
    expect(prompt).toContain('.agent-out/problem.json');
    expect(prompt).toMatch(/"kind":\s*"environment"\s*\|\s*"task"/);
    expect(prompt).toContain('"summary"');
  });

  it('шаг стоит после агента и идёт при любом его исходе, кроме пропуска', () => {
    const steps = jobSteps(file);
    const hand = steps.findIndex((s) => s.id === 'hand');
    const report = steps.findIndex((s) => s.name === STEP_NAME);
    expect(report).toBeGreaterThan(hand);
    expect(problemStep(file).if).toBe("always() && steps.hand.outcome != 'skipped'");
  });

  it('шаг написан закрытым словарём: jq, echo, exit, [ — без &, перенаправлений и чужих программ', () => {
    // Ревью безопасности на #4305, 11.12: перечень опасного обходился трижды.
    expect(wordsOutsideVocabulary(problemStep(file).run as string)).toEqual([]);
  });

  it('файла нет — ни одного предупреждения', () => {
    expect(warnings(runStep(file, null))).toEqual([]);
  });

  it('сообщение о среде — одна строка предупреждения с видом, сутью и подробностями', () => {
    const out = runStep(file, JSON.stringify({
      kind: 'environment', summary: 'нет файла issues.json', detail: 'Read вернул ENOENT',
    }));
    expect(warnings(out)).toEqual([
      '::warning title=Агент сообщил о проблеме::среда: нет файла issues.json — Read вернул ENOENT',
    ]);
  });

  it('неясная задача называется задачей; без сути — «без описания», а не пустота', () => {
    expect(warnings(runStep(file, '{"kind":"task","summary":"список пуст"}'))[0])
      .toBe('::warning title=Агент сообщил о проблеме::задача: список пуст');
    expect(warnings(runStep(file, '{"kind":"что-то"}'))[0])
      .toBe('::warning title=Агент сообщил о проблеме::вид не указан: без описания');
  });

  it('перевод строки и управляющие символы не начинают новой команды GitHub', () => {
    const out = runStep(file, JSON.stringify({
      kind: 'task', summary: 'первая\n::error::чужая команда\r\n::add-mask::x', detail: 'a\u0007b',
    }));
    const lines = warnings(out);
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith('::warning title=Агент сообщил о проблеме::задача: первая ')).toBe(true);
    expect(out).not.toMatch(/^::error::/m);
    expect(out).not.toMatch(/^::add-mask::/m);
  });

  it('знак % экранирован — GitHub не раскроет его в перевод строки', () => {
    const line = warnings(runStep(file, '{"kind":"task","summary":"100%0A::error::x"}'))[0];
    expect(line).toBe('::warning title=Агент сообщил о проблеме::задача: 100%250A::error::x');
  });

  it('длина обрезана по знакам, а не по байтам: 200 на суть, 800 на подробности', () => {
    const line = warnings(runStep(file, JSON.stringify({
      kind: 'environment', summary: 'я'.repeat(500), detail: 'ж'.repeat(5000),
    })))[0];
    const body = line.split('::')[2];
    expect(body).toBe(`среда: ${'я'.repeat(200)} — ${'ж'.repeat(800)}`);
  });

  it('файл не разобран — предупреждение «не разобран», а не тишина (§4.0)', () => {
    for (const bad of ['не json', '[1,2]', '"строка"', 'null', '']) {
      expect(warnings(runStep(file, bad))).toEqual([
        '::warning title=Агент оставил сообщение о проблеме::файл problem.json не разобран — что мешало агенту, неизвестно',
      ]);
    }
  });
});

describe('летописец: сообщение о проблеме не ломает PR хроники', () => {
  it('каталог .agent-out исключён из git до работы агента', () => {
    const steps = jobSteps('weekly-chronicle.yml');
    const excl = steps.findIndex((s) => s.name === 'Каталог вывода агента вне git');
    expect(excl).toBeGreaterThanOrEqual(0);
    expect(excl).toBeLessThan(steps.findIndex((s) => s.id === 'hand'));

    const dir = mkdtempSync(join(tmpdir(), 'chronicle-'));
    const git = (...a: string[]) => execFileSync('git', ['-c', 'color.ui=false', ...a], { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude/MEMORY.md'), 'было\n');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');

    execFileSync('bash', ['-e', '-c', steps[excl].run as string], { cwd: dir });
    writeFileSync(join(dir, '.agent-out/problem.json'), '{"kind":"task","summary":"x"}');
    writeFileSync(join(dir, '.claude/MEMORY.md'), 'стало\n');

    // Та же выборка, что у шага «Хроника — ветка и draft-PR».
    const changed = git('status', '--porcelain', '--untracked-files=all')
      .split('\n').filter(Boolean).map((l) => l.slice(3));
    expect(changed).toEqual(['.claude/MEMORY.md']);
  });
});
