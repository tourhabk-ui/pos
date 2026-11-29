/**
 * lib/agents/cron-fruitless.ts
 *
 * Крон идёт, отчитывается — и не доводит дело до конца.
 *
 * Три вопроса о кроне уже заданы: `cron-liveness` — «запускался ли»,
 * `cron-idle` — «сделал ли работу», `cron-failing` — «отчитывается ли отказом
 * подряд». Между ними осталась щель, и в ней 23.08.2026 нашлись двадцать два
 * дня немоты разведчика.
 *
 * Разведчик каждое утро запускался (liveness зелёный), находил свежие
 * материалы в лентах — `items_processed` больше нуля, значит для `cron-idle`
 * он «сделал работу», — и не выпускал НИЧЕГО, потому что фактчек-судья не мог
 * ответить: провайдеры молчали. Статус таких прогонов `partial`, а
 * `cron-failing` считает только `failed`. Двадцать два прогона подряд не
 * подняли ни одной тревоги; владелец нашёл немоту сам, вручную.
 *
 * Здесь четвёртый вопрос: «когда крон в последний раз ДОВЁЛ дело до конца».
 * Судим по отсутствию `success` за окно, а не по одному прогону: `partial`
 * бывает и законным (нечего было выпускать), а вот две недели подряд — нет.
 *
 * Чистая функция: тестируется без БД и без сети.
 */
import type { CronEntry } from './cron-registry';
import { SKIP_REASON_LABELS } from './scout-skip-reasons';

/** Строка истории: чем закончился прогон и когда. */
export interface CronOutcomeRow {
  agent_id: string;
  status: string;
  ended_at: string;
  /** Причина пропуска, если крон её записал (scout-digest пишет). */
  skip_reason?: string | null;
  /**
   * Что именно молчит — словами и поимённо, если крон записал.
   *
   * 06.09 алерт говорил «чаще всего: no_signals», и по нему нельзя было
   * понять, что чинить. В том же прогоне лежало готовое: «travel_industry:
   * 1 из 5 лент ответили и пусты, 4 отказали». Класс беды у нас был, а
   * адрес починки — нет.
   */
  detail?: string | null;
}

export interface FruitlessCron {
  key: string;
  label: string;
  /** Сколько прогонов подряд закончились без успеха. */
  runs: number;
  /** Когда крон в последний раз довёл дело до конца (ISO) или null. */
  lastSuccessAt: string | null;
  /** Сколько суток прошло с последнего успеха; null — успеха не было в окне. */
  daysSinceSuccess: number | null;
  /** Самая частая причина пропуска за серию — с неё начинают разбор. */
  dominantReason: string | null;
  /** Подробность из самого свежего прогона серии: что именно молчит. */
  detail: string | null;
}

/**
 * Сколько бесплодных прогонов подряд считать поломкой.
 *
 * Три — потому что у суточной джобы это трое суток тишины: случайность такой
 * длины не бывает, а два дня подряд у разведчика случаются законно (выходные
 * без новостей).
 */
export const FRUITLESS_RUNS_THRESHOLD = 3;

/**
 * Пропуск по суточному стопу LLM (lib/agents/budget-stop-skip.ts, эвал
 * Кузьмича): прогон не успех и не отказ. О стопе владельцу уже сказал один
 * алерт за сутки (lib/agents/kernel/llm-budget.ts), и вторая тревога «крон
 * идёт, результата нет» назвала бы поломкой то, что сделано намеренно.
 */
const NEUTRAL_SKIP_REASON = 'daily_budget_stopped';

/**
 * Кроны, которые идут и не доводят дело до конца (чистая).
 *
 * @param entries записи реестра (обычно CRON_REGISTRY)
 * @param runs    история прогонов любого статуса, порядок значения не имеет
 * @param nowMs   текущее время — передаётся, чтобы функция осталась чистой
 */
export function findFruitlessCrons(
  entries: readonly CronEntry[],
  runs: readonly CronOutcomeRow[],
  nowMs: number,
  threshold = FRUITLESS_RUNS_THRESHOLD,
): FruitlessCron[] {
  const byAgent = new Map<string, CronOutcomeRow[]>();
  for (const r of runs) {
    const list = byAgent.get(r.agent_id);
    if (list) list.push(r);
    else byAgent.set(r.agent_id, [r]);
  }
  for (const list of byAgent.values()) {
    list.sort((a, b) => Date.parse(b.ended_at) - Date.parse(a.ended_at));
  }

  const out: FruitlessCron[] = [];

  for (const e of entries) {
    if (e.agentId === null) continue;
    // Пропуски по стопу LLM из истории убираются, как будто их не было:
    // серию они не продолжают и не обрывают.
    const history = (byAgent.get(e.agentId) ?? []).filter((r) => (r.skip_reason ?? '').trim() !== NEUTRAL_SKIP_REASON);
    // Пустая или короткая история — предмет liveness, не этой проверки.
    if (history.length < threshold) continue;

    // Серия без успеха с самого свежего прогона.
    let streak = 0;
    while (streak < history.length && history[streak].status !== 'success') streak++;
    if (streak < threshold) continue;

    // `failed` подряд уже ловит cron-failing: не дублируем тревогу, у неё
    // другой адрес разбора (упало) и другая формулировка.
    const window = history.slice(0, streak);
    if (window.every((r) => r.status === 'failed')) continue;

    const success = history.find((r) => r.status === 'success') ?? null;
    const daysSince = success === null
      ? null
      : Math.floor((nowMs - Date.parse(success.ended_at)) / 86_400_000);

    // Самая частая причина пропуска в серии. Одна и та же двадцать раз подряд
    // означает стену; разные — что молчат разные вещи, и разбор другой.
    const tally = new Map<string, number>();
    for (const r of window) {
      const reason = (r.skip_reason ?? '').trim();
      if (reason === '') continue;
      tally.set(reason, (tally.get(reason) ?? 0) + 1);
    }
    let dominant: string | null = null;
    let best = 0;
    for (const [reason, n] of tally) {
      if (n > best) { dominant = reason; best = n; }
    }

    // Подробность берём у САМОГО СВЕЖЕГО прогона серии: старая лента могла
    // ожить, и чинить надо то, что молчит сейчас.
    const freshDetail = window.map((r) => (r.detail ?? '').trim()).find((d) => d !== '') ?? null;

    out.push({
      key: e.key,
      label: e.label,
      runs: streak,
      lastSuccessAt: success?.ended_at ?? null,
      daysSinceSuccess: daysSince,
      dominantReason: dominant,
      detail: freshDetail,
    });
  }

  return out;
}

/** Человекочитаемая строка для Telegram. */
export function formatFruitlessCrons(list: readonly FruitlessCron[]): string {
  return list
    .map((c) => {
      const since = c.daysSinceSuccess === null
        ? 'успеха не было за всё окно'
        : `последний выпуск ${c.daysSinceSuccess} дн назад`;
      // Код причины переводится на человеческий, если он назван в словаре.
      // Голый `pass_rate_below_threshold` в Telegram значит для читателя
      // столько же, сколько молчание: чтобы понять, надо лезть в исходник.
      // Неизвестный код показывается как есть — сырой код честнее «неизвестно».
      const why = c.dominantReason === null
        ? 'причина пропуска не записана'
        : `чаще всего: ${SKIP_REASON_LABELS[c.dominantReason] ?? c.dominantReason}`;
      // Имя молчащего источника — то, ради чего алерт читают. Без него
      // «no_signals» отправляет разбираться во всю разведку сразу.
      const what = c.detail ? ` (${c.detail})` : '';
      return `${c.label} — ${c.runs} прогонов подряд без результата, ${since}, ${why}${what}`;
    })
    .join('; ');
}
