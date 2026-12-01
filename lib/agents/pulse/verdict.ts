/**
 * Приговор замера — четыре исхода (план самоулучшения 30.11, правило петли 1):
 * «лучше», «не лучше», «судить рано», «не смог проверить». «Судить рано» —
 * законный исход и не равен «лучше»; «не смог проверить» не равен ни одному
 * из трёх (§4.0).
 *
 * Правило петли 2: у каждого числа есть парное число-сторож. «Лучше»
 * невозможно, если пара ухудшилась: число проблем упало, потому что упал и
 * вход (туров на витрине меньше, исходов Кузьмича меньше), — это не польза.
 *
 * Меньше — лучше у всех судимых чисел: отказы, новые ошибки, непроверенные
 * статусы, туры без расписания, агенты без дела. Число «чем больше, тем
 * лучше» сюда подаётся дополнением («без ответа», а не «с ответом»).
 *
 * Два рода мерил:
 *  - `events` — счёт событий за окно в 7 дней при входе n (исходов, просмотров).
 *    Падение засчитывается, только если оно больше, чем даёт случай: точный
 *    биномиальный тест на нижний хвост, уровень VERDICT_ALPHA. При равном
 *    входе «лучше» возможно лишь с пяти событий: 5→0 — 0,031, 4→0 — 0,0625.
 *  - `census` — перепись состояния на момент замера. Случая в ней нет: любое
 *    падение при непросевшей паре — «лучше».
 *
 * Модуль чистый, без импортов: его зовёт «Пульс» (живое число против снимка
 * семь дней назад) и позже позовёт этап 5 (два снимка по краям правки).
 * Сторож: tests/unit/pulse-verdict.test.ts.
 */

export type VerdictOutcome = 'better' | 'not_better' | 'too_early' | 'cannot_check';

export const VERDICT_WORDS: Readonly<Record<VerdictOutcome, string>> = Object.freeze({
  better: 'лучше',
  not_better: 'не лучше',
  too_early: 'судить рано',
  cannot_check: 'не смог проверить',
});

/**
 * Почему у стороны нет числа.
 *  - `memory_young` — память моложе недели, сравнивать ещё не с чем (мягкий);
 *  - `row_new` — строки в том снимке не было, она появилась позже (мягкий);
 *  - `no_snapshot` — память старше недели, а снимка за тот день нет (жёсткий:
 *    писатель молчал, это отказ, а не «рано»);
 *  - `not_read` — источник в тот раз не прочитан (жёсткий, рядом код);
 *  - `memory_unread` — саму память прочитать не смогли (жёсткий).
 */
export type AbsentWhy = 'memory_young' | 'row_new' | 'no_snapshot' | 'not_read' | 'memory_unread';

/** Сторона сравнения; `date` — YYYY-MM-DD по Камчатке. */
export type VerdictSide =
  | { kind: 'measured'; date: string; k: number; n: number | null }
  | { kind: 'absent'; date: string; why: AbsentWhy; code: string | null };

/**
 * `events` — пара обязана не убыть (вход не просел).
 * `census` — `not_less`: пара не убыла (туров на витрине не меньше);
 * `not_more`: пара не выросла (агентов с серией отказов не больше).
 */
export type VerdictRule = { measure: 'events' } | { measure: 'census'; guard: 'not_less' | 'not_more' };

export type VerdictReason =
  | 'no_input'
  | 'now_unread'
  | 'then_unread'
  | 'no_snapshot'
  | 'memory_unread'
  | 'memory_young'
  | 'row_new'
  | 'windows_overlap'
  | 'zero_input'
  | 'zero_to_zero'
  | 'not_down'
  | 'guard_unread'
  | 'guard_worse'
  | 'down'
  | 'down_not_chance'
  | 'within_chance';

export const REASON_WORDS: Readonly<Record<VerdictReason, string>> = Object.freeze({
  no_input: 'перепись без входа — судить не о чем',
  now_unread: 'сейчас источник не прочитан',
  then_unread: 'тогда источник не прочитан',
  no_snapshot: 'снимка за тот день нет',
  memory_unread: 'память не прочитана',
  memory_young: 'памяти меньше недели',
  row_new: 'строки тогда ещё не было',
  windows_overlap: 'окна замеров перекрываются',
  zero_input: 'на входе ноль — судить не о чем',
  zero_to_zero: 'было 0 и стало 0',
  not_down: 'число не убыло',
  guard_unread: 'парное число не прочитано',
  guard_worse: 'парное число ухудшилось',
  down: 'число убыло, пара не ухудшилась',
  down_not_chance: 'убыло больше, чем даёт случай',
  within_chance: 'убыло в пределах случая',
});

export interface Verdict {
  outcome: VerdictOutcome;
  reason: VerdictReason;
  /** Сколько событий в обоих окнах вместе (k тогда + k сейчас) — только у теста событий. */
  events: number | null;
}

/** Окно счёта событий. Две стороны ближе — окна перекрываются. */
export const EVENTS_WINDOW_DAYS = 7;

/** Уровень теста событий (решение владельца 1, по умолчанию 1а): 0,05. */
export const VERDICT_ALPHA = 0.05;

/**
 * P(X ≤ x) при X ~ Binom(m, p), в логарифмах: при m в тысячи прямое
 * произведение степеней уходит в ноль раньше, чем сумма.
 */
export function binomLowerTail(x: number, m: number, p: number): number {
  if (x < 0) return 0;
  if (x >= m) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  const lq = Math.log1p(-p);
  const lp = Math.log(p);
  let term = m * lq;
  let acc = term;
  for (let i = 0; i < x; i++) {
    term += Math.log((m - i) / (i + 1)) + lp - lq;
    const hi = Math.max(acc, term);
    acc = hi + Math.log(Math.exp(acc - hi) + Math.exp(term - hi));
  }
  return Math.min(1, Math.exp(acc));
}

const DAY_MS = 86_400_000;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

const HARD: ReadonlySet<AbsentWhy> = new Set<AbsentWhy>(['not_read', 'no_snapshot', 'memory_unread']);

function hardReason(side: Extract<VerdictSide, { kind: 'absent' }>, now: boolean): VerdictReason {
  // «Перепись без входа» (туров на витрине нет, истории нет) — не отказ
  // чтения, и слова приговора не спорят с соседней ячейкой.
  if (side.why === 'not_read' && side.code === 'no_rows') return 'no_input';
  if (side.why === 'no_snapshot') return 'no_snapshot';
  if (side.why === 'memory_unread') return 'memory_unread';
  return now ? 'now_unread' : 'then_unread';
}

/**
 * Приговор переходу «тогда → сейчас». Первое подходящее правило решает:
 *  1–2. жёсткое отсутствие числа (сейчас, затем тогда) — «не смог проверить»;
 *  3. мягкое отсутствие — «судить рано»;
 *  4. даты наоборот — исключение: это ошибка вызывающего кода;
 *  5. события ближе окна — «судить рано»;
 *  6. события, вход ноль с любой стороны — «не смог проверить»;
 *  7. число не убыло — «не лучше» (0 → 0 — своей причиной);
 *  8. пара не прочитана — «не смог проверить»;
 *  9. пара ухудшилась — «не лучше»;
 *  10. перепись — «лучше»;
 *  11. события — «лучше», если падение не объясняется случаем, иначе «судить рано».
 */
export function judgeChange(before: VerdictSide, after: VerdictSide, rule: VerdictRule): Verdict {
  const v = (outcome: VerdictOutcome, reason: VerdictReason, events: number | null = null): Verdict =>
    ({ outcome, reason, events });

  if (after.kind === 'absent' && HARD.has(after.why)) return v('cannot_check', hardReason(after, true));
  if (before.kind === 'absent' && HARD.has(before.why)) return v('cannot_check', hardReason(before, false));
  if (before.kind === 'absent') return v('too_early', before.why === 'row_new' ? 'row_new' : 'memory_young');
  if (after.kind === 'absent') return v('too_early', after.why === 'row_new' ? 'row_new' : 'memory_young');

  const span = daysBetween(before.date, after.date);
  if (!(span > 0)) throw new Error(`даты сравнения наоборот: ${before.date} → ${after.date}`);
  if (rule.measure === 'events' && span < EVENTS_WINDOW_DAYS) return v('too_early', 'windows_overlap');

  const kb = before.k;
  const ka = after.k;
  const nb = before.n;
  const na = after.n;
  if (rule.measure === 'events' && (nb === 0 || na === 0)) return v('cannot_check', 'zero_input');
  if (ka >= kb) return v('not_better', kb === 0 && ka === 0 ? 'zero_to_zero' : 'not_down');
  if (nb === null || na === null) return v('cannot_check', 'guard_unread');

  const guardWorse = rule.measure === 'census' && rule.guard === 'not_more' ? na > nb : na < nb;
  if (guardWorse) return v('not_better', 'guard_worse');
  if (rule.measure === 'census') return v('better', 'down');

  const m = kb + ka;
  const tail = binomLowerTail(ka, m, na / (na + nb));
  return tail <= VERDICT_ALPHA ? v('better', 'down_not_chance', m) : v('too_early', 'within_chance', m);
}
