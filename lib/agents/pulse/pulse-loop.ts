/**
 * Петля самоулучшения: пять шагов и где она разорвана (слово владельца 04.12
 * «мне важно чтоб пульс показывал rsi»).
 *
 * Повод. 04.12 выяснилось, что рука (claude.yml) не запускалась успешно 14
 * дней, а проверка защищённых зон не запускалась вовсе полтора дня. Оба числа
 * были доступны, но страницу «Пульса» надо открыть, а про проверку зон не
 * говорила ни одна строка. Этот модуль сводит живость петли в один ответ:
 * замкнута, разорвана на шаге N или шаг N не прочитан.
 *
 * Пять шагов, по порядку хода правки:
 *  1. «Видит» — «Пульс» пишет суточный снимок чисел.
 *  2. «Заводит дело» — ночной разбор задач (issue-triage.yml) запускается.
 *  3. «Берёт рука» — рука (claude.yml) запускается успешно.
 *  4. «Правка под замком» — проверка защищённых зон запускается на PR.
 *  5. «Приговор» — правки с заявкой «Пульс: ключ» читаются и судятся.
 *
 * Что модуль НЕ утверждает. «Шаг жив» — это «механизм запускается», а не
 * «Ведар стал лучше»: сколько правок получили приговор «лучше», считает
 * приговор по правке (`pulse-edits.ts`, по всем авторам), а не этот файл.
 *
 * У шага три исхода (§4.0): жив, разорван, не прочитан. Третий не равен
 * первому: непрочитанный шаг называется в сводке с кодом отказа.
 *
 * Чистый модуль: ни базы, ни сети. Читатель — `pulse-loop-read.ts`,
 * потребители — утренняя сводка ядра (`lib/agents/kernel-digest.ts`) и блок
 * «Петля самоулучшения» в карточке «Пульса»
 * (`app/hub/admin/volcano/_PulseLoopSection.tsx`, роут
 * `/api/admin/agents/pulse/loop`).
 * Сторожа: tests/unit/pulse-loop.test.ts, tests/unit/pulse-loop-block.test.tsx.
 */
import type { SelfImprovements } from '@/lib/agents/pulse/pulse-edits';

/** Число или код отказа чтения. */
export type Counted = { n: number } | { code: string };

/** Проверка зон: сколько последних завершённых прогонов подряд не запустились и сколько прочитано. */
export type GateRead = { streak: number; read: number } | { code: string };

export type LoopStepKey = 'sees' | 'files' | 'takes' | 'gate' | 'verdict';
export type LoopStepState = 'ok' | 'broken' | 'unknown';

export interface LoopStep {
  /** Номер шага, с единицы. */
  n: number;
  key: LoopStepKey;
  title: string;
  state: LoopStepState;
  /** Что видно на шаге — словами, без разметки. */
  words: string;
}

export interface PulseLoop {
  steps: LoopStep[];
  /** Номера разорванных шагов по возрастанию. */
  broken: number[];
  /** Номера непрочитанных шагов по возрастанию. */
  unknown: number[];
}

export interface LoopInput {
  /** Сегодня по Камчатке, YYYY-MM-DD. */
  today: string;
  /** День последнего снимка «Пульса»; `date: null` — снимков нет вовсе. */
  last_snapshot: { date: string | null } | { code: string };
  /** Дней без успешного запуска ночного разбора задач. */
  triage_days: Counted;
  /** Дней без успешного запуска руки. */
  hand_days: Counted;
  /** Отказов руки за 7 дней. */
  hand_failed: Counted;
  gate: GateRead;
  /** Сколько влитых правок с заявкой прочитал приговор по правке. */
  edits: { claimed: number } | { code: string };
  /** Причина последнего разрыва шага 2 и шага 3, если её удалось прочитать. */
  triage_reason?: string | null;
  hand_reason?: string | null;
}

/** Снимок пишется раз в сутки: позавчерашний и старше — «Пульс» не видит. */
export const SEES_BROKEN_DAYS = 2;
/** Ночной разбор идёт каждую ночь: двое суток без успеха — пропущена ночь. */
export const TRIAGE_BROKEN_DAYS = 2;
/** Рука упала и двое суток не поднялась — разрыв. */
export const HAND_FAILING_BROKEN_DAYS = 2;
/** Неделя без единого успешного запуска руки — разрыв и без отказов. */
export const HAND_IDLE_BROKEN_DAYS = 7;
/** Один незапустившийся прогон бывает сбоем GitHub; три подряд — поломка. */
export const GATE_BROKEN_STREAK = 3;

/**
 * Код «успешных запусков нет в истории» (`pulse-github.ts`). Это ответ о
 * механизме, а не отказ чтения: шаг разорван, а не «не прочитан».
 */
export const NO_SUCCESS_CODE = 'no_success_in_history';

/**
 * Код «последние успешные прогоны руки пустые» (`pulse-github.ts`): агент в них
 * не начинал (сработал суточный предел), а был ли успех раньше — не проверено.
 */
export const HAND_RUNS_EMPTY_CODE = 'hand_runs_empty';

const TITLES: Readonly<Record<LoopStepKey, string>> = Object.freeze({
  sees: 'Видит',
  files: 'Заводит дело',
  takes: 'Берёт рука',
  gate: 'Правка под замком',
  verdict: 'Приговор',
});

/** Порядок шагов; номер шага — место в этом списке. */
export const LOOP_STEP_KEYS: readonly LoopStepKey[] = Object.freeze(['sees', 'files', 'takes', 'gate', 'verdict']);

const DAY_MS = 86_400_000;
const isDate = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`));
const ddmm = (date: string): string => `${date.slice(8, 10)}.${date.slice(5, 7)}`;

type Judged = { state: LoopStepState; words: string };

function seesStep(i: LoopInput): Judged {
  const s = i.last_snapshot;
  if ('code' in s) return { state: 'unknown', words: `память «Пульса» не прочитана (${s.code})` };
  if (s.date === null) return { state: 'broken', words: 'снимков «Пульса» нет' };
  if (!isDate(s.date) || !isDate(i.today)) return { state: 'unknown', words: 'день последнего снимка «Пульса» не разобран (compute_error)' };
  const age = Math.round((Date.parse(`${i.today}T00:00:00Z`) - Date.parse(`${s.date}T00:00:00Z`)) / DAY_MS);
  if (age >= SEES_BROKEN_DAYS) {
    return { state: 'broken', words: `последний снимок «Пульса» — за ${ddmm(s.date)}, это ${age} дн. назад` };
  }
  return { state: 'ok', words: `последний снимок «Пульса» — за ${ddmm(s.date)}` };
}

function filesStep(i: LoopInput): Judged {
  const t = i.triage_days;
  if ('code' in t) {
    return t.code === NO_SUCCESS_CODE
      ? { state: 'broken', words: 'успешных запусков ночного разбора задач нет в истории' }
      : { state: 'unknown', words: `ночной разбор задач не прочитан (${t.code})` };
  }
  if (t.n >= TRIAGE_BROKEN_DAYS) return { state: 'broken', words: `ночной разбор задач без успешного запуска ${t.n} дн.` };
  return { state: 'ok', words: `ночной разбор задач: успешный запуск ${t.n} дн. назад` };
}

function takesStep(i: LoopInput): Judged {
  const d = i.hand_days;
  const f = i.hand_failed;
  if ('code' in d) {
    if (d.code === HAND_RUNS_EMPTY_CODE) {
      return { state: 'unknown', words: 'в последних успешных запусках руки агент не начинал работу; был ли успех раньше — не проверено' };
    }
    return d.code === NO_SUCCESS_CODE
      ? { state: 'broken', words: 'успешных запусков руки нет в истории' }
      : { state: 'unknown', words: `запуски руки не прочитаны (${d.code})` };
  }
  const failed = 'code' in f ? `отказы за 7 дней не прочитаны (${f.code})` : `отказов за 7 дней: ${f.n}`;
  if (d.n >= HAND_IDLE_BROKEN_DAYS) return { state: 'broken', words: `у руки нет успешного запуска ${d.n} дн., ${failed}` };
  if (d.n >= HAND_FAILING_BROKEN_DAYS) {
    // Без числа отказов не отличить «рука упала» от «задач не приходило».
    if ('code' in f) return { state: 'unknown', words: `у руки нет успешного запуска ${d.n} дн., ${failed}` };
    if (f.n > 0) return { state: 'broken', words: `у руки нет успешного запуска ${d.n} дн., ${failed}` };
  }
  return { state: 'ok', words: `рука: успешный запуск ${d.n} дн. назад, ${failed}` };
}

function gateStep(i: LoopInput): Judged {
  const g = i.gate;
  if ('code' in g) return { state: 'unknown', words: `прогоны проверки защищённых зон не прочитаны (${g.code})` };
  if (g.streak >= GATE_BROKEN_STREAK) {
    // Все прочитанные прогоны не запустились — серия не короче прочитанного.
    const count = g.streak >= g.read ? `не меньше ${g.streak}` : String(g.streak);
    return { state: 'broken', words: `проверка защищённых зон не запускается: последних прогонов подряд — ${count}` };
  }
  return { state: 'ok', words: 'проверка защищённых зон запускается' };
}

function verdictStep(i: LoopInput): Judged {
  const e = i.edits;
  if ('code' in e) return { state: 'unknown', words: `приговор по правкам не прочитан (${e.code})` };
  return { state: 'ok', words: `приговор по правкам читается, правок с заявкой: ${e.claimed}` };
}

const JUDGES: Readonly<Record<LoopStepKey, (i: LoopInput) => Judged>> = Object.freeze({
  sees: seesStep, files: filesStep, takes: takesStep, gate: gateStep, verdict: verdictStep,
});

/** Пять шагов и номера разорванных и непрочитанных. */
export function judgeLoop(input: LoopInput): PulseLoop {
  const steps: LoopStep[] = LOOP_STEP_KEYS.map((key, idx) => ({ n: idx + 1, key, title: TITLES[key], ...JUDGES[key](input) }));
  // Причина разрыва — словами рядом с состоянием шага (01.01).
  const withReason = (key: LoopStepKey, reason: string | null | undefined, skippedAlive: boolean) => {
    if (!reason) return;
    const st = steps.find((x) => x.key === key);
    if (!st) return;
    if (st.state === 'ok' && skippedAlive) {
      st.state = 'broken';
      st.words = `${st.words}; ${reason}`;
    } else if (st.state === 'ok' && reason === 'причину последнего прогона прочитать не удалось') {
      st.words = st.words + '; ' + reason;
    } else if (st.state === 'broken') {
      st.words = `${st.words}; ${reason}`;
    }
  };
  withReason('files', input.triage_reason, /нет кредитов/.test(input.triage_reason ?? ''));
  withReason('takes', input.hand_reason, /нет кредитов/.test(input.hand_reason ?? ''));
  const pick = (state: LoopStepState) => steps.filter((s) => s.state === state).map((s) => s.n);
  return { steps, broken: pick('broken'), unknown: pick('unknown') };
}

/** Счёт правок с приговором за окно приговора по правке или код отказа его чтения. */
export type LoopSelf = ({ window_days: number } & SelfImprovements) | { code: string };

/** Ответ роута `/api/admin/agents/pulse/loop`. */
export type PulseLoopBody =
  | { success: true; measured_at: string; loop: PulseLoop; self: LoopSelf }
  | { success: false; error: string; code: string };

/** Одна фраза о петле для блока: где разорвана, что не прочитано или что замкнута. */
export function loopHeadline(loop: PulseLoop): { tone: 'broken' | 'unknown' | 'closed'; text: string } {
  const list = (ns: readonly number[]) => (ns.length === 1 ? `шаге ${ns[0]}` : `шагах ${ns.join(', ')}`);
  if (loop.broken.length > 0) {
    const unread = loop.unknown.length > 0 ? `; не прочитано на ${list(loop.unknown)}` : '';
    return { tone: 'broken', text: `Петля разорвана на ${list(loop.broken)}${unread}` };
  }
  if (loop.unknown.length > 0) return { tone: 'unknown', text: `Петля не прочитана на ${list(loop.unknown)}` };
  return { tone: 'closed', text: `Петля замкнута: все шаги живы (${loop.steps.length} из ${loop.steps.length})` };
}

const stepLine = (s: LoopStep): string => `шаг ${s.n} («${s.title}»): ${s.words}`;

/**
 * Строки для сводки, без разметки. Петля замкнута — пустой список: строка
 * появляется, только когда шаг разорван или не прочитан.
 */
export function loopDigestLines(loop: PulseLoop): string[] {
  const byN = new Map(loop.steps.map((s) => [s.n, s]));
  const broken = loop.broken.map((n) => byN.get(n)).filter((s): s is LoopStep => s !== undefined);
  const unknown = loop.unknown.map((n) => byN.get(n)).filter((s): s is LoopStep => s !== undefined);
  const lines: string[] = [];
  if (broken.length === 1) {
    lines.push(`Петля самоулучшения разорвана на шаге ${broken[0].n} («${broken[0].title}»): ${broken[0].words}`);
  } else if (broken.length > 1) {
    lines.push(`Петля самоулучшения разорвана на шагах ${broken.map((s) => s.n).join(', ')}:`);
    for (const s of broken) lines.push(`• ${stepLine(s)}`);
  }
  if (unknown.length > 0) {
    // Слова «Не прочитано:» в сводке уже заняты выборками базы — здесь начало своё.
    const head = broken.length > 0 ? 'Петля: не прочитано' : 'Петля самоулучшения: не прочитано';
    lines.push(`${head} — ${unknown.map(stepLine).join('; ')}`);
  }
  return lines;
}
