/**
 * Сторож оценки faithfulness Кузьмича: прогон обязан помещаться в отведённое
 * время и судить ответ по тому, чем ответ обоснован.
 *
 * ── Что случилось (замер 11.09 по прогонам 03.08 - 07.09) ──────────────────
 *
 * Workflow `cron-kuzmich-eval.yml` был красным ДЕСЯТЬ раз из десяти, успешных
 * прогонов в истории не было ни одного, и Watchdog четвёртые сутки повторял
 * «2 прогона подряд с отказом». Причин оказалось две, и обе не про качество
 * ответов Кузьмича:
 *
 *  1. АРИФМЕТИКА. Вопросы шли последовательно, по 14,5 с каждый (замер живого
 *     шага 07.09: 145 с на десять). Двадцать вопросов фикстуры — около 290 с
 *     при `curl --max-time 280`. Шаг падал с кодом 28 всегда, не иногда.
 *
 *  2. СУДЬЯ ПРОТИВ ПУСТОТЫ. В контекст судье уходил только поиск мест,
 *     маршрутов и законов. Ни подборка туров, ни выводы инструментов
 *     агент-цикла туда не попадали — а именно оттуда Кузьмич берёт факты
 *     безопасности. Судья по каждому вопросу писал «контекст пуст», ставил 1-2
 *     балла ХОРОШИМ ответам, pass_rate выходил 0.5, и в Telegram уходила
 *     тревога о деградации, которой не было.
 *
 * Прибор, который врёт в обе стороны, опаснее отсутствующего: он и будит зря,
 * и, если по его подсказке «починить» Кузьмича, испортит настоящие ответы.
 *
 * Сторож держит ровно эти две вещи и связывает числа между собой: вырастет
 * фикстура — арифметика покраснеет до того, как покраснеет прод.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import questionsFixture from '@/lib/agents/eval/kuzmich-eval-questions.json';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const EVAL = read('lib/agents/eval/kuzmich-faithfulness.ts');
const CORE = read('lib/kuzmich/core.ts');
const WF = read('.github/workflows/cron-kuzmich-eval.yml');

/** Замер 07.09: живой шаг отработал 10 вопросов за 145 с. */
const SEC_PER_QUESTION = 14.5;

function num(src: string, re: RegExp, what: string): number {
  const m = src.match(re);
  expect(m, `не нашёл ${what}`).toBeTruthy();
  return Number(m![1].replace(/_/g, ''));
}

describe('прогон помещается в отведённое время', () => {
  const concurrency = num(EVAL, /export const EVAL_CONCURRENCY = (\d+)/, 'EVAL_CONCURRENCY');

  it('вопросы идут пачками, а не по одному', () => {
    expect(concurrency).toBeGreaterThan(1);
    // Верхняя граница не из вкуса: прод живёт на двух ядрах (§6.1), и десятки
    // одновременных агент-циклов упрутся в провайдера и в память.
    expect(concurrency).toBeLessThanOrEqual(6);
    expect(EVAL).toMatch(/mapWithConcurrency\(questions, EVAL_CONCURRENCY/);
  });

  it('потолок ожидания больше худшего случая, а не вровень с ним', () => {
    const waits = [...WF.matchAll(/--max-time (\d+)/g)].map((m) => Number(m[1]));
    expect(waits.length, 'шаги эвала исчезли из workflow').toBeGreaterThanOrEqual(2);

    const worstCaseSec = (questionsFixture.length * SEC_PER_QUESTION) / concurrency;
    for (const w of waits) {
      // Полуторный запас: 14,5 с — средняя по одному замеру, а не гарантия.
      expect(w, `потолок ${w} с при худшем случае ${Math.round(worstCaseSec)} с`)
        .toBeGreaterThan(worstCaseSec * 1.5);
    }
  });

  it('роут объявляет бюджет не меньше, чем ждёт workflow', () => {
    const route = read('app/api/cron/kuzmich-eval/route.ts');
    const maxDuration = num(route, /maxDuration = (\d+)/, 'maxDuration роута');
    const maxWait = Math.max(...[...WF.matchAll(/--max-time (\d+)/g)].map((m) => Number(m[1])));
    expect(maxDuration).toBeGreaterThanOrEqual(maxWait);
  });
});

describe('судья видит то, чем обоснован ответ', () => {
  it('эвал собирает журнал вызовов инструментов', () => {
    expect(CORE).toMatch(/aiChatAgentLoop\(question, systemContent, \[\.\.\.priorTurns\], \[\{ role: 'user', content: question \}\], toolRuns\)/);
  });

  it('в контекст идут туры, поиск и выводы инструментов', () => {
    const fn = CORE.slice(CORE.indexOf('export async function askKuzmichForEval'));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toMatch(/const context = \[toolContext, dynamic, tourContext \|\| ''\]/);
    // #1883: ответ идёт через stripUngroundedDistanceClaims (guard на
    // придуманный километраж) ПЕРЕД возвратом — но context, которым судья
    // меряет заземление, остаётся тем же полным составом, не урезанным.
    expect(body).toMatch(/stripUngroundedDistanceClaims\(cleanedAnswer, context\)/);
    // Строка безопасности маршрута (route-safety) — то, что видит турист; её
    // источник и блок МЧС идут судье впереди полного контекста.
    expect(body).toMatch(/appendRouteSafety\(distanceGuard\.cleaned, question, mchsBlock\)/);
    expect(body).toMatch(/return \{ answer: routed, context: \[mchsBlock, routeSource, context\]/);
  });

  it('при обрезке первым страдает каталог туров, а не выводы инструментов', () => {
    // Судья видит начало контекста. Поставь каталог вперёд — и обрезка съест
    // ровно то, чем обоснованы факты безопасности.
    const fn = CORE.slice(CORE.indexOf('export async function askKuzmichForEval'));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    const order = body.match(/const context = \[([^\]]+)\]/);
    expect(order, 'сборка контекста исчезла').toBeTruthy();
    expect(order![1].indexOf('toolContext')).toBeLessThan(order![1].indexOf('tourContext'));
  });

  it('инструмент без данных основанием не считается', () => {
    // «Спросили и получили пусто» ничего не обосновывает: выдать это за
    // контекст значило бы заземлить ответ отсутствием данных (§4.0).
    const fn = CORE.slice(CORE.indexOf('export async function askKuzmichForEval'));
    expect(fn.slice(0, fn.indexOf('\n}\n'))).toMatch(/\.filter\(r => r\.producedData && r\.output\)/);
  });

  // «Вывод инструмента сохраняется обрезанным» проверялся здесь текстом
  // исходника — и пропустил главное: потолок в две тысячи перестал покрывать
  // ответ инструмента места, и судья (прогон 22, 14.10) ставил единицы за
  // факты, стоявшие в выводе дословно. Теперь это держит вызов настоящего
  // цикла: tests/unit/kuzmich-tool-journal.test.ts.

  it('заземление судится по факту, а не по содержимому вывода', () => {
    // assessGrounding обязан остаться при своём: имя инструмента и
    // producedData. Начни он читать текст вывода — это была бы вторая,
    // расходящаяся оценка того же.
    const grounding = read('lib/agents/eval/grounding.ts');
    const fn = grounding.slice(grounding.indexOf('export function assessGrounding'));
    expect(fn.slice(0, 1500)).not.toMatch(/\.output/);
  });
});

describe('обрезка контекста не выдаётся за выдумку Кузьмича', () => {
  it('потолок контекста больше измеренного контекста, а не выдуман', () => {
    // Замер прогона 11 (11.09): контекст 25 317 - 28 487 символов у всех
    // тридцати вопросов. Потолок ниже этого означает, что судья постоянно
    // видит половину материала и штрафует Кузьмича за нашу обрезку.
    const limit = num(EVAL, /const JUDGE_CONTEXT_LIMIT = ([\d_]+)/, 'JUDGE_CONTEXT_LIMIT');
    const MEASURED_MAX = 28_487;
    expect(limit).toBeGreaterThan(MEASURED_MAX);
  });

  it('сработавшая обрезка называется судье вслух', () => {
    expect(EVAL).toMatch(/КОНТЕКСТ ОБРЕЗАН нами/);
    expect(EVAL).toMatch(/Обрезка — наше ограничение, не выдумка Кузьмича/);
  });

  it('пустой контекст назван честно: ни поиск, ни инструменты', () => {
    expect(EVAL).toMatch(/ни поиск, ни инструменты ничего не принесли/);
  });
});

describe('эвал можно перезапустить, не дожидаясь понедельника', () => {
  it('маркер заведён и workflow на него смотрит', () => {
    const marker = JSON.parse(read('.github/triggers/kuzmich-eval.json')) as { run?: number };
    expect(typeof marker.run).toBe('number');
    expect(WF).toMatch(/\.github\/triggers\/kuzmich-eval\.json/);
  });

  it('расписание при этом сохранено: маркер — ручной запуск, а не второй крон', () => {
    expect(WF).toMatch(/- cron: '0 5 \* \* 1'/);
  });
});

describe('судья видит хвост ответа и источник дописки туров', () => {
  it('ответ судье — до 4000 символов, дописка туров пишется в журнал', async () => {
    const fs = await import('node:fs');
    const f = fs.readFileSync('lib/agents/eval/kuzmich-faithfulness.ts', 'utf8');
    expect(f).toMatch(/JUDGE_ANSWER_LIMIT = 4_000/);
    expect(f).toContain('answer.slice(0, JUDGE_ANSWER_LIMIT)');
    const c = fs.readFileSync('lib/kuzmich/core.ts', 'utf8');
    // Дописка вынесена в completeAnswerTours (17.11): источник считает она, журнал пишет цикл.
    expect(c).toMatch(/completionSources\(answer, text/);
    expect(c).toMatch(/if \(done\.source\) toolRuns\?\.push\(\{ name: 'get_tours', producedData: true, output: done\.source \}\)/);
  });
});
