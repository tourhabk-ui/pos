/**
 * Приговор по правке (план самоулучшения, этап 5: «две стороны правки»).
 *
 * Правило петли 1: правка сделана, когда вынесен приговор замера, а не когда
 * закрыта задача. До 04.12 «Пульс» судил только ход недели — «было 7 дней
 * назад, стало сейчас». Какая правка его сдвинула и сдвинула ли, не говорил
 * никто: единственная таблица с исходом правки (`evo_feedback`) заполняется
 * руками.
 *
 * Как правка называет своё число. В описании PR — отдельная строка
 *   Пульс: kuzmich
 * (ключи строк «Пульса» латиницей, через запятую). Строка, где после
 * двоеточия стоит что-то кроме ключей, — проза, а не заявка: она не читается.
 * Ключ, которого в «Пульсе» нет, показывается как «строка не найдена»:
 * опечатка автора видна, а не пропадает.
 *
 * Две стороны — два суточных снимка памяти «Пульса» (`pulse-memory.ts`), новых
 * записей нет:
 *  - «до» — снимок за камчатский день влития. Он пишется в первый час суток
 *    и смотрит на семь суток назад, то есть целиком до правки. Нет снимка за
 *    этот день — берётся ближайший из двух предыдущих (EDIT_SIDE_SLACK_DAYS);
 *  - «после» — снимок за день влития плюс EDIT_AFTER_DAYS (8): его неделя
 *    начинается на следующий день после влития, когда правка уже выкачена.
 *    Нет снимка за этот день — ближайший из двух следующих.
 * Между сторонами не меньше восьми суток: окна событий не перекрываются.
 * Правило одно для событий и переписей — у правки одна дата приговора.
 *
 * Исходы — те же четыре, той же функцией `judgeChange` (`verdict.ts`). Свой
 * здесь один: «судить рано: замер после — ДД.ММ», пока день «после» не
 * наступил. Снимка «до» нет вовсе (память началась позже или писатель
 * молчал) — «не смог проверить», и ждать нечего. Строка «Пульса», которая не
 * судится (`PULSE_JUDGE`), приговора не получает и в счёт не идёт.
 *
 * Только числа: номер PR, ключ строки, даты, числа снимков и приговор. Ни
 * заголовка, ни текста описания, ни автора.
 *
 * Модуль чистый, без пула и без сети. Клиент панели берёт отсюда только типы
 * (`import type`): слова причины приходят готовыми в поле `words`. Значением
 * модуль в клиент не импортировать — через память «Пульса» он тянет серверный
 * код. Чтение — `pulse-edits-read.ts`.
 * Сторож: tests/unit/pulse-edits.test.ts.
 */
import { PULSE_JUDGE, type PulseKey } from '@/lib/agents/pulse/pulse';
import { parseSnapshot } from '@/lib/agents/pulse/pulse-memory';
import {
  judgeChange,
  REASON_WORDS,
  type AbsentWhy,
  type Verdict,
  type VerdictOutcome,
  type VerdictSide,
} from '@/lib/agents/pulse/verdict';

/** За сколько суток назад читаются влитые правки. */
export const EDIT_LOOKBACK_DAYS = 60;
/** Через сколько суток после дня влития берётся снимок «после». */
export const EDIT_AFTER_DAYS = 8;
/** На сколько суток сторона может отойти от своего дня, если снимка за него нет. */
export const EDIT_SIDE_SLACK_DAYS = 2;

const DAY_MS = 86_400_000;
const KEY_TOKEN = /^[a-z][a-z_]*$/;
const CLAIM_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Пульс(?:\*\*)?[ \t]*:(?:\*\*)?[ \t]*(.+?)[ \t]*$/gimu;

const isPulseKey = (key: string): key is PulseKey => Object.prototype.hasOwnProperty.call(PULSE_JUDGE, key);

/** YYYY-MM-DD плюс n суток. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Заявка правки из описания PR: ключи строк «Пульса» из строк вида
 * «Пульс: ключ, ключ». Строка с прозой после двоеточия заявкой не считается.
 */
export function parsePulseClaim(body: string): { keys: PulseKey[]; unknown: string[] } {
  const keys: PulseKey[] = [];
  const unknown: string[] = [];
  for (const m of body.matchAll(CLAIM_LINE)) {
    const tokens = (m[1] ?? '').replace(/`/g, '').split(/[,\s]+/).filter(Boolean);
    if (tokens.length === 0 || !tokens.every((t) => KEY_TOKEN.test(t))) continue;
    for (const t of tokens) {
      if (isPulseKey(t)) {
        if (!keys.includes(t)) keys.push(t);
      } else if (!unknown.includes(t)) {
        unknown.push(t);
      }
    }
  }
  return { keys, unknown };
}

/** Влитый PR с заявкой. `merged_date` — день влития по Камчатке. */
export interface ClaimedPr {
  number: number;
  merged_date: string;
  keys: PulseKey[];
  unknown: string[];
  /** PR открыла рука (claude.yml), а не человек и не сессия под его именем. */
  by_hand: boolean;
}

export interface EditSide {
  date: string;
  primary: number;
  guard: number | null;
}

export type EditVerdict =
  | Verdict
  /** День «после» ещё не наступил или его снимок ещё может быть записан. */
  | { outcome: 'too_early'; reason: 'after_pending'; events: null };

export interface PulseEdit {
  pr: number;
  /** Ключ, как его написал автор. */
  key: string;
  /** Есть ли в «Пульсе» строка с таким ключом. */
  known: boolean;
  merged_date: string;
  /** День, за который ждём снимок «после». */
  after_due: string;
  before: EditSide | null;
  after: EditSide | null;
  /** null — строка не судится или не найдена (`note` говорит почему). */
  verdict: EditVerdict | null;
  /** Почему приговора нет: причина из PULSE_JUDGE или «строка не найдена». */
  note: string | null;
  /** Причина словами — приговора или его отсутствия; у «после впереди» — с датой. */
  words: string | null;
  /** Правку написала рука. */
  by_hand: boolean;
}

export type PulseEditsTally = Record<VerdictOutcome, number>;

export interface PulseEditsResult {
  edits: PulseEdit[];
  tally: PulseEditsTally;
}

/** Снимки по датам: сырые `metadata` из журнала, как их отдал сервер. */
export type SnapshotsByDate = ReadonlyMap<string, unknown>;

type Picked = { side: VerdictSide; value: EditSide | null };

const absent = (date: string, why: AbsentWhy, code: string | null = null): Picked =>
  ({ side: { kind: 'absent', date, why, code }, value: null });

/** Сторона строки `key` из снимка за `date`. */
function sideFrom(key: PulseKey, date: string, raw: unknown): Picked {
  const snap = parseSnapshot(raw);
  if (!snap) return absent(date, 'not_read', 'compute_error');
  const entry = snap.signals[key];
  if (!entry) return absent(date, 'row_new');
  if ('code' in entry) return absent(date, 'not_read', entry.code);
  return {
    side: { kind: 'measured', date, k: entry.primary, n: entry.guard },
    value: { date, primary: entry.primary, guard: entry.guard },
  };
}

/** Первый день из `days`, за который есть снимок. */
function firstWithSnapshot(days: readonly string[], snapshots: SnapshotsByDate): string | null {
  return days.find((d) => snapshots.has(d)) ?? null;
}

function judgeOne(pr: ClaimedPr, key: PulseKey, snapshots: SnapshotsByDate, today: string): PulseEdit {
  const after_due = addDays(pr.merged_date, EDIT_AFTER_DAYS);
  const base = { pr: pr.number, key, known: true, merged_date: pr.merged_date, after_due, by_hand: pr.by_hand === true };
  const spec = PULSE_JUDGE[key];
  if (!spec.judged) {
    return finish({ ...base, before: null, after: null, verdict: null, note: `без приговора: ${spec.reason}` });
  }

  // «До»: день влития, иначе ближайший из предыдущих.
  const beforeDays = Array.from({ length: EDIT_SIDE_SLACK_DAYS + 1 }, (_, i) => addDays(pr.merged_date, -i));
  const beforeDay = firstWithSnapshot(beforeDays, snapshots);
  const before = beforeDay === null
    ? absent(pr.merged_date, 'no_snapshot')
    : sideFrom(key, beforeDay, snapshots.get(beforeDay));

  // «После»: день +8, иначе ближайший из следующих.
  const afterDays = Array.from({ length: EDIT_SIDE_SLACK_DAYS + 1 }, (_, i) => addDays(after_due, i));
  const afterDay = firstWithSnapshot(afterDays, snapshots);
  const lastAfterDay = afterDays[afterDays.length - 1]!;

  const pending = afterDay === null && today <= lastAfterDay;

  // «До» измерено, а день «после» ещё впереди — ждём его.
  if (before.side.kind === 'measured' && pending) {
    return finish({
      ...base, before: before.value, after: null, note: null,
      verdict: { outcome: 'too_early', reason: 'after_pending', events: null },
    });
  }
  const after = afterDay === null
    ? absent(after_due, 'no_snapshot')
    : sideFrom(key, afterDay, snapshots.get(afterDay));
  // Числа «до» нет — ждать «после» бесполезно, приговор выносится сразу: день
  // «после», который ещё впереди, подаётся мягким отсутствием, и решает «до».
  const afterSide: VerdictSide = pending
    ? { kind: 'absent', date: after_due, why: 'memory_young', code: null }
    : after.side;
  return finish({
    ...base, before: before.value, after: after.value, note: null,
    verdict: judgeChange(before.side, afterSide, spec.rule),
  });
}

/** Дописывает слова причины: клиент панели этот модуль значением не импортирует. */
function finish(edit: Omit<PulseEdit, 'words'>): PulseEdit {
  return { ...edit, words: editReasonWords(edit) };
}

/**
 * Приговор каждой заявленной строке каждого влитого PR. Порядок — свежие
 * влития первыми. `today` — сегодня по Камчатке.
 */
export function judgeEdits(prs: readonly ClaimedPr[], snapshots: SnapshotsByDate, today: string): PulseEditsResult {
  const edits: PulseEdit[] = [];
  const sorted = [...prs].sort((a, b) => (a.merged_date < b.merged_date ? 1 : a.merged_date > b.merged_date ? -1 : b.number - a.number));
  for (const pr of sorted) {
    for (const key of pr.keys) edits.push(judgeOne(pr, key, snapshots, today));
    for (const key of pr.unknown) {
      edits.push(finish({
        pr: pr.number, key, known: false, merged_date: pr.merged_date, by_hand: pr.by_hand === true,
        after_due: addDays(pr.merged_date, EDIT_AFTER_DAYS),
        before: null, after: null, verdict: null, note: 'строка «Пульса» с таким ключом не найдена',
      }));
    }
  }
  const tally: PulseEditsTally = { better: 0, not_better: 0, too_early: 0, cannot_check: 0 };
  for (const e of edits) if (e.verdict) tally[e.verdict.outcome] += 1;
  return { edits, tally };
}

/**
 * Счёт улучшений (петля самоулучшения, `pulse-loop.ts`). Улучшение — влитая
 * правка, которой вынесен приговор «лучше» хотя бы по одной заявленной строке.
 * Считаются PR, а не строки, и правки ВСЕХ авторов — сессий, людей и руки
 * (слово владельца 04.12 «действуй»): пока рука выключена, счёт только по ней
 * был бы вечным нулём и не отвечал на вопрос, стало ли от правок лучше.
 * Правки руки посчитаны и отдельно.
 *
 * Исход PR — лучший из исходов его строк: «лучше», иначе «не лучше», иначе
 * «судить рано»; PR, у которого ни одной строки с приговором («не смог
 * проверить», строка не судится или не найдена), в счёт приговоров не идёт.
 */
export interface EditCounts {
  /** PR с заявкой. */
  claimed: number;
  /** PR с вынесенным приговором: «лучше» или «не лучше». */
  judged: number;
  /** PR с приговором «лучше». */
  better: number;
  /** PR, по которым судить рано. */
  pending: number;
}

export interface SelfImprovements extends EditCounts {
  /** То же по правкам руки. */
  hand: EditCounts;
}

type PrOutcome = 'better' | 'not_better' | 'too_early' | 'none';
const OUTCOME_RANK: Readonly<Record<PrOutcome, number>> = Object.freeze({ none: 0, too_early: 1, not_better: 2, better: 3 });

export function selfImprovementsOf(edits: readonly PulseEdit[]): SelfImprovements {
  const prs = new Map<number, { outcome: PrOutcome; by_hand: boolean }>();
  for (const e of edits) {
    const o = e.verdict?.outcome;
    const row: PrOutcome = o === 'better' || o === 'not_better' || o === 'too_early' ? o : 'none';
    const seen = prs.get(e.pr);
    if (!seen) prs.set(e.pr, { outcome: row, by_hand: e.by_hand });
    else if (OUTCOME_RANK[row] > OUTCOME_RANK[seen.outcome]) seen.outcome = row;
  }
  const count = (list: ReadonlyArray<{ outcome: PrOutcome }>): EditCounts => ({
    claimed: list.length,
    judged: list.filter((p) => p.outcome === 'better' || p.outcome === 'not_better').length,
    better: list.filter((p) => p.outcome === 'better').length,
    pending: list.filter((p) => p.outcome === 'too_early').length,
  });
  const all = [...prs.values()];
  return { ...count(all), hand: count(all.filter((p) => p.by_hand)) };
}

/** Дни, за которые нужны снимки, чтобы судить эти PR. */
export function snapshotDaysFor(prs: readonly ClaimedPr[]): string[] {
  const days = new Set<string>();
  for (const pr of prs) {
    for (let i = 0; i <= EDIT_SIDE_SLACK_DAYS; i++) {
      days.add(addDays(pr.merged_date, -i));
      days.add(addDays(pr.merged_date, EDIT_AFTER_DAYS + i));
    }
  }
  return [...days].sort();
}

/** Причина приговора словами; у «после ещё не наступило» — с датой. */
export function editReasonWords(edit: Pick<PulseEdit, 'verdict' | 'note' | 'after_due'>): string | null {
  if (!edit.verdict) return edit.note;
  if (edit.verdict.reason === 'after_pending') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(edit.after_due);
    return `замер после — ${m ? `${m[3]}.${m[2]}` : edit.after_due}`;
  }
  return REASON_WORDS[edit.verdict.reason];
}

/** Ответ роута `/api/admin/agents/pulse/edits`. */
export type PulseEditsBody =
  | { success: true; measured_at: string; lookback_days: number; edits: PulseEdit[]; tally: PulseEditsTally }
  | { success: false; error: string; code: string };
