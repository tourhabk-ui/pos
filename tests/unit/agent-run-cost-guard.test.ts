// @vitest-environment node
/**
 * Стоимость агентского прогона задаётся явно (разбор расходов 06.09).
 *
 * Выгрузка за сутки: $36.4, и это не «много мелочи», а три десятка агентских
 * прогонов на раннере. Два места, где деньги уходили молча, лечатся одинаково
 * — тем, что цена названа в файле, а не досталась по умолчанию:
 *
 *   1. Прогон без `--model` стоит столько, сколько решит умолчание экшена.
 *      У руки и летописца модель названа, у свипера её не было — обновление
 *      пина экшена меняло бы и модель, и счёт, ничего об этом не сказав.
 *   2. Прогон без `--max-turns` не имеет верхней границы вовсе. Прогон 550
 *      ушёл на 70 ходов и 17 минут, и результат был выброшен целиком.
 *
 * Третье правило — про полный набор тестов внутри агента. Он встречался
 * ДВАЖДЫ: в руке (убран утром) и в свипере (найден вечером). Девять тысяч
 * тестов — шесть минут, весь вывод оседает в контексте агента и оплачивается
 * как запись кэша, а ровно то же самое CI прогоняет на пуше второй раз и
 * бесплатно. Сторож нужен именно потому, что формулировка «обязательно
 * прогони npx vitest run» выглядит добросовестной и переписывается снова.
 *
 * Сторож НЕ замораживает выбор модели: какая именно — решение владельца
 * (замороженная строка — в `issue-hand-model-pinned.test.ts`). Здесь
 * проверяется только то, что выбор СДЕЛАН и записан.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

const WF_DIR = join(process.cwd(), '.github/workflows');

interface AgentStep { uses?: string; with?: { claude_args?: string; prompt?: string } }
interface WorkflowShape { jobs?: Record<string, { steps?: AgentStep[] }> }

/**
 * Шаги запуска агента — из разобранного YAML, а не поиском по тексту файла
 * (ревью безопасности на #4305, 11.12): в `claude.yml` над аргументами стоит
 * комментарий «# --max-turns 60 …», и первое совпадение по всему файлу
 * находило его, а не аргумент. Правка одного аргумента проходила сторож.
 */
function agentSteps(src: string): AgentStep[] {
  const doc = load(src) as WorkflowShape;
  return Object.values(doc.jobs ?? {})
    .flatMap((j) => j.steps ?? [])
    .filter((s) => (s.uses ?? '').startsWith('anthropics/claude-code-action'));
}

const agentWorkflows = readdirSync(WF_DIR)
  .filter((f) => f.endsWith('.yml'))
  .map((f) => ({ name: f, src: readFileSync(join(WF_DIR, f), 'utf-8') }))
  .filter((w) => w.src.includes('anthropics/claude-code-action'))
  .map((w) => ({ ...w, steps: agentSteps(w.src) }));

/**
 * Предел потолка: сотня ходов, а у руки — 120 (слово владельца 25.12 «1 да»:
 * на 60 шесть прогонов подряд оборвались, не открыв PR).
 */
const TURNS_LIMIT: Readonly<Record<string, number>> = { 'claude.yml': 120 };
const turnsLimit = (name: string) => TURNS_LIMIT[name] ?? 100;

/** Все значения `--max-turns` в аргументах запуска шага. */
const turnsArgs = (step: AgentStep) =>
  [...(step.with?.claude_args ?? '').matchAll(/--max-turns\s+(\S+)/g)].map((m) => m[1]);

describe('агентские прогоны: цена названа, а не досталась по умолчанию', () => {
  it('такие workflow вообще есть — иначе сторож охраняет пустоту', () => {
    expect(agentWorkflows.length).toBeGreaterThan(0);
  });

  for (const { name, src, steps } of agentWorkflows) {
    it(`${name}: шаг запуска агента найден разбором YAML`, () => {
      expect(steps.length, 'строка экшена есть, а шага с ним разбор не нашёл').toBeGreaterThan(0);
    });

    it(`${name}: модель названа явно`, () => {
      for (const step of steps) {
        expect(
          step.with?.claude_args ?? '',
          'нет --model: цену определяет умолчание экшена, и смена пина экшена молча меняет счёт',
        ).toMatch(/--model\s+\S+/);
      }
    });

    it(`${name}: потолок ходов задан`, () => {
      for (const step of steps) {
        const turns = turnsArgs(step);
        // Ровно один: второй аргумент перекрыл бы первый, и сторож судил бы не тот.
        expect(turns, 'нет --max-turns или он задан не один раз').toHaveLength(1);
        // Потолок — граница на случай закружившегося агента, а не бюджет,
        // который надо освоить. Сотня ходов — это уже не граница.
        expect(Number(turns[0]), 'потолок не число или выше разрешённого').toBeLessThanOrEqual(turnsLimit(name));
      }
    });

    it(`${name}: агенту назван тот же потолок ходов, что стоит в запуске`, () => {
      // Аудит инструкций 11.12, п. 2 (слово владельца «карт бланш по всем»):
      // агент, не знающий своего предела, обрывается на середине и не успевает
      // сдать законченную часть. Число в промпте сверяется с аргументом
      // --max-turns того же шага: поменяли одно — краснеет, пока не поменяют
      // другое. Комментарии файла не участвуют — читаются аргументы и промпт.
      for (const step of steps) {
        const limit = turnsArgs(step)[0];
        const named = [...(step.with?.prompt ?? '').matchAll(/не больше (\d+) ходов/g)].map((x) => x[1]);
        expect(named, 'промпт не называет агенту его потолок ходов').not.toEqual([]);
        expect(new Set(named), 'число ходов в промпте расходится с --max-turns').toEqual(new Set([limit]));
      }
    });

    it(`${name}: агенту не поручен полный набор тестов`, () => {
      // Ищем `vitest run` БЕЗ пути после него — то есть весь набор.
      // `npx vitest run tests/unit/foo.test.ts` правилу не противоречит.
      const offenders = src
        .split('\n')
        .filter((l) => /vitest\s+run\s*(?:$|[^\S\n]*(?:и|&&|;|\.)?\s*$)/.test(l.trim()));
      expect(
        offenders,
        `полный vitest внутри агента: ${offenders.map((l) => l.trim()).join(' | ')}`,
      ).toEqual([]);
    });
  }
});

describe('ревью по метке срабатывает только на СВОЮ метку', () => {
  /**
   * `labeled` приходит на любую метку. Триаж вешает `triaged`, `size-L`,
   * `type-infra`, `evo` — без отбора по имени экономия на `synchronize`
   * обернулась бы ростом числа прогонов.
   */
  const withLabeled = readdirSync(WF_DIR)
    .filter((f) => f.endsWith('.yml'))
    .map((f) => ({ name: f, src: readFileSync(join(WF_DIR, f), 'utf-8') }))
    .filter((w) => /types:\s*\[[^\]]*labeled/.test(w.src))
    // Кто слушает и `synchronize`, и `labeled`, метку использует не как
    // способ перезапуска, а как часть решения (у merge gate ярлык меняет
    // вердикт). Правило адресовано другому случаю: метка вместо
    // `synchronize`, где без отбора по имени экономия обернулась бы ростом.
    .filter((w) => !/types:\s*\[[^\]]*synchronize/.test(w.src));

  for (const { name, src } of withLabeled) {
    it(`${name}: есть отбор по имени метки`, () => {
      expect(
        src,
        'триггер labeled без проверки github.event.label.name запускает работу на каждый ярлык',
      ).toMatch(/github\.event\.label\.name\s*==/);
    });
  }
});

/**
 * Свипер не чинит одну ветку в несколько заходов (разбор расходов 07.09).
 *
 * Замер утра 06.09: шесть свипов подряд, все на `main`, 112 минут агента —
 * около 40% дневного счёта. Очередь их не экономила, а растягивала: каждый
 * следующий стартовал после предыдущего и чинил состояние, которое тот,
 * возможно, уже починил.
 */
describe('свипер CI: побеждает последнее падение', () => {
  const SWEEPER = readFileSync(join(WF_DIR, 'ci-sweeper.yml'), 'utf-8');

  it('группа конкурентности — по ветке', () => {
    expect(SWEEPER).toMatch(/group:\s*ci-sweep-\$\{\{\s*github\.event\.workflow_run\.head_branch/);
  });

  it('перекрытый свип отменяется, а не встаёт в очередь', () => {
    expect(
      SWEEPER,
      'cancel-in-progress: false выстраивает свипы в очередь — то же по деньгам, только дольше',
    ).toMatch(/group:\s*ci-sweep-[^\n]*\n\s*cancel-in-progress:\s*true/);
  });
});
