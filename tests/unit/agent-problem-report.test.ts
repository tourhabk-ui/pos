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

const isAgentRun = (s: Step) => (s.uses ?? '').startsWith('anthropics/claude-code-action');

/**
 * Работа, в которой запускается агент. Определяется по самому запуску
 * (`uses: anthropics/claude-code-action`), а не по «первой работе с id: hand»:
 * шестая находка ревью на #4305 — работа-приманка, объявленная раньше
 * настоящей, с шагом `id: hand` и копией эталона подменяла собой всё, что
 * сторож судит. Запуск агента в workflow ровно один, он и есть `id: hand`.
 */
function jobSteps(file: string): Step[] {
  const doc = load(readFileSync(WF(file), 'utf8')) as WorkflowShape;
  const withAgent = Object.values(doc.jobs).filter((j) => (j.steps ?? []).some(isAgentRun));
  if (withAgent.length !== 1) throw new Error(`в ${file} работ с запуском агента: ${withAgent.length}, а нужна одна`);
  const steps = withAgent[0].steps ?? [];
  // Запасной шаг xAI (id: hand_fb, 02.01) — тот же агент после лимита подписки.
  const runs = steps.filter(isAgentRun);
  if (runs.length !== 2 || runs[0].id !== 'hand' || runs[1].id !== 'hand_fb') throw new Error(`в ${file} запуск агента не один или не id: hand`);
  return steps;
}

/** Все шаги всех работ workflow — чтобы считать по всему файлу, а не по одной работе. */
function allSteps(file: string): Step[] {
  const doc = load(readFileSync(WF(file), 'utf8')) as WorkflowShape;
  return Object.values(doc.jobs).flatMap((j) => j.steps ?? []);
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
 * Эталон шага «Сообщение агента о проблеме» — в обоих workflow одинаковый.
 *
 * Шаг идёт после агента в работе с токеном, а агент пишет и problem.json, и
 * любой файл рабочей копии. Значит, шаг не должен исполнять ничего, кроме jq
 * над JSON. Судить это разбором shell регулярками не вышло: ревью
 * безопасности на #4305 (11.12) четыре раза находило обход — перечень
 * интерпретаторов («bash "$f"», «eval»), разбор по первому слову (одиночный
 * «&», «>> "$GITHUB_ENV"», «PATH=»), закрытый словарь (подстановка
 * «$(echo '…')» в позиции команды, сбитые кавычки «echo "a'b"»). Поэтому текст
 * шага сверяется с эталоном целиком: любая правка шага краснеет, пока эталон
 * не поправят в том же PR, на глазах у ревью. Поведение шага судят тесты
 * ниже — они исполняют его настоящим bash.
 */
const PINNED_STEP = String.raw`f=.agent-out/problem.json
[ -f "$f" ] || { echo "Агент о проблемах не сообщал"; exit 0; }
if ! msg=$(jq -er '
    def clean(n): tostring | gsub("[[:cntrl:]]"; " ") | .[0:n];
    if type != "object" then error("не объект") else . end
    | (if .kind == "environment" then "среда" elif .kind == "task" then "задача" else "вид не указан" end) as $k
    | ((.summary // "") | clean(200)) as $s
    | ((.detail // "") | clean(800)) as $d
    | "\($k): \(if $s == "" then "без описания" else $s end)\(if $d == "" then "" else " — " + $d end)"
    | gsub("%"; "%25")' "$f" 2>/dev/null); then
  echo "::warning title=Агент оставил сообщение о проблеме::файл problem.json не разобран — что мешало агенту, неизвестно"
  exit 0
fi
echo "::warning title=Агент сообщил о проблеме::$msg"
`;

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
    expect(problemStep(file).if).toBe("always() && (steps.hand_fb.outcome != 'skipped' && steps.hand_fb.outcome || steps.hand.outcome) != 'skipped'");
  });

  it('шаг целиком — эталон: имя, условие и текст, без env, shell и прочих ключей', () => {
    // Пятая находка ревью на #4305: эталон держал один текст команд, а
    // добавленный к шагу `env: BASH_ENV: …` или `shell:` исполнял бы файл агента
    // при неизменном тексте. Теперь шаг сверяется объектом целиком, и шаг с
    // этим именем в работе ровно один (иначе сторож судил бы первый, а
    // исполнялся бы второй).
    // По всему workflow, не по одной работе: копия шага в другой работе —
    // тоже повод краснеть (шестая находка ревью).
    expect(allSteps(file).filter((s) => s.name === STEP_NAME)).toHaveLength(1);
    expect(allSteps(file).filter((s) => s.id === 'hand')).toHaveLength(1);
    expect(allSteps(file).filter(isAgentRun).map((s) => s.id)).toEqual(['hand', 'hand_fb']);
    const same = jobSteps(file).filter((s) => s.name === STEP_NAME);
    expect(same).toHaveLength(1);
    expect(same[0]).toEqual({ name: STEP_NAME, if: "always() && (steps.hand_fb.outcome != 'skipped' && steps.hand_fb.outcome || steps.hand.outcome) != 'skipped'", run: PINNED_STEP });
  });

  it('у работы и workflow нет env, defaults, container и services', () => {
    // Тот же обход уровнем выше: `env`, `defaults.run.shell` или `container`
    // (его env и options) у работы или всего workflow действуют и на этот шаг
    // (пятая и седьмая находки ревью на #4305).
    //
    // Чего сторож НЕ судит, и это граница, а не забывчивость: запись в
    // $GITHUB_ENV или $GITHUB_PATH другим шагом той же работы. Кто правит
    // workflow, тот может вписать любую команду в любой шаг с токеном —
    // такую правку держит ревью PR, а не юнит-тест. Задача этого сторожа —
    // чтобы правка САМОГО шага сообщения, его ключей или настроек работы не
    // открыла исполнение файлов агента незаметно.
    const doc = load(readFileSync(WF(file), 'utf8')) as WorkflowShape & Record<string, unknown>;
    for (const key of ['env', 'defaults']) expect(doc[key] ?? null, `workflow: ${key}`).toBeNull();
    const job = Object.values(doc.jobs).find((j) => (j.steps ?? []).some(isAgentRun)) as Record<string, unknown>;
    for (const key of ['env', 'defaults', 'container', 'services']) expect(job[key] ?? null, `работа агента: ${key}`).toBeNull();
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
    expect(allSteps('weekly-chronicle.yml').filter((s) => s.name === 'Каталог вывода агента вне git')).toHaveLength(1);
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
    // Агент правит копию (22.12): файлов репозитория он не трогает вовсе.
    writeFileSync(join(dir, '.agent-out/MEMORY.md'), 'стало\n');

    // Та же выборка, что у шага «Вывод агента — к записи».
    const changed = git('status', '--porcelain', '--untracked-files=all')
      .split('\n').filter(Boolean).map((l) => l.slice(3));
    expect(changed).toEqual([]);
  });
});
