#!/usr/bin/env node
/**
 * Суточный предел запусков руки (claude.yml) — план самоулучшения, шаг
 * «замки на руку», слово владельца 04.12 «согласен делай».
 *
 * До 04.12 у руки был один потолок — 60 ходов на прогон. Числа прогонов в
 * сутки не ограничивало ничего: 30.11 рука запускалась 18 раз. Каждый запуск
 * платный, и прежде чем «Пульс» начнёт сам заводить ей задачи, у руки должен
 * быть предел, который она сама снять не может: шаг идёт ДО агента, скрипт —
 * из ветки по умолчанию.
 *
 * Правило. Считаются запуски, в которых рука была ПУЩЕНА, за последние 24
 * часа. Пущенная рука перед работой оставляет отметку — артефакт
 * `claude-hand-run` (шаг «Отметка запуска руки» в claude.yml, хранится сутки).
 * Отметок в окне не меньше предела — рука не запускается.
 *
 * Почему отметка, а не «все прогоны со статусом успех или отказ». Прогон,
 * остановленный пределом, сам кончается успехом. Считай его — и каждая
 * отбитая попытка продлевала бы запрет ещё на сутки: предел, раз сработав, не
 * отпускал бы, пока задачи продолжают приходить. Отметку оставляет только
 * пущенная рука. Общий артефакт расхода `hand-usage` для счёта не годится:
 * его под тем же именем пишут пять других workflow.
 *
 * Отметка ставится до запуска агента и без права на отказ: не поставилась —
 * рука не запускается, иначе запуск остался бы несчитанным.
 *
 * Три исхода, не два (§4.0): «можно», «предел исчерпан», «не смог посчитать».
 * Третий не равен первому: ограничитель, который не смог посчитать, не
 * пускает — прогон красный, причина названа. Повторить можно комментарием
 * с упоминанием руки. Самого упоминания в словах исхода нет: комментарий с
 * ними под задачей не должен читаться как новая просьба руке.
 *
 * Предел — переменная репозитория HAND_DAILY_RUNS_MAX; не задана или не
 * целое число от 1 — HAND_DAILY_RUNS_DEFAULT.
 *
 * Сторож: tests/unit/hand-daily-cap.test.ts.
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Отметка пущенной руки: имя артефакта, который пишет claude.yml. */
export const HAND_RUN_MARK = 'claude-hand-run';
export const HAND_DAILY_RUNS_DEFAULT = 12;
/** Больше страницы отметок не читаем: предел выше неё не имеет смысла. */
export const HAND_DAILY_RUNS_CEILING = 100;
export const WINDOW_HOURS = 24;

/** Предел из переменной: целое от 1 до потолка; иначе — по умолчанию. */
export function limitOf(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,4}$/.test(text)) return HAND_DAILY_RUNS_DEFAULT;
  const n = Number(text);
  if (n < 1) return HAND_DAILY_RUNS_DEFAULT;
  return Math.min(n, HAND_DAILY_RUNS_CEILING);
}

/**
 * Сколько отметок поставлено в окне другими прогонами. Не та форма ответа —
 * null («не смог посчитать»), а не ноль.
 */
export function marksInWindow(body, sinceMs, selfRunId) {
  if (typeof body !== 'object' || body === null || !Array.isArray(body.artifacts)) return null;
  let n = 0;
  for (const a of body.artifacts) {
    if (typeof a !== 'object' || a === null) return null;
    const at = typeof a.created_at === 'string' ? Date.parse(a.created_at) : NaN;
    if (!Number.isFinite(at)) return null;
    if (a.name !== HAND_RUN_MARK || at < sinceMs) continue;
    if (selfRunId && String(a.workflow_run?.id ?? '') === String(selfRunId)) continue;
    n += 1;
  }
  return n;
}

/** Решение по числу отметок. Не число — «не смог посчитать». */
export function decideHandCap(marks, limit) {
  if (!Number.isInteger(marks) || marks < 0) return { outcome: 'unknown', reason: 'запуски за сутки не прочитаны' };
  return marks >= limit ? { outcome: 'exhausted', used: marks, limit } : { outcome: 'allowed', used: marks, limit };
}

/** Посчитать и решить. Не бросает: отказ счёта — исход `unknown`. */
export async function checkHandCap({ env, fetchImpl = fetch, nowMs = Date.now() }) {
  const limit = limitOf(env.HAND_DAILY_RUNS_MAX);
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) return { outcome: 'unknown', reason: 'нет GITHUB_REPOSITORY или GITHUB_TOKEN', limit };
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  let body;
  try {
    const res = await fetchImpl(
      `${api}/repos/${repo}/actions/artifacts?name=${HAND_RUN_MARK}&per_page=${HAND_DAILY_RUNS_CEILING}`,
      {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return { outcome: 'unknown', reason: `GitHub ответил HTTP ${res.status} на список отметок`, limit };
    body = await res.json();
  } catch (err) {
    return { outcome: 'unknown', reason: err instanceof Error ? `${err.name}: список отметок не получен` : 'список отметок не получен', limit };
  }
  const marks = marksInWindow(body, nowMs - WINDOW_HOURS * 3_600_000, env.GITHUB_RUN_ID);
  if (marks === null) return { outcome: 'unknown', reason: 'список отметок не разобран', limit };
  return { ...decideHandCap(marks, limit), limit };
}

/** Слова исхода — для аннотации прогона и комментария в задаче. */
export function capWords(result) {
  if (result.outcome === 'allowed') {
    return `Рука запускается: за ${WINDOW_HOURS} часа было ${result.used} запусков, предел ${result.limit}.`;
  }
  if (result.outcome === 'exhausted') {
    return `Рука не запущена: суточный предел исчерпан — ${result.used} запусков за ${WINDOW_HOURS} часа при пределе ${result.limit}. `
      + 'Задача не взята. Запустить снова можно комментарием с упоминанием руки, когда старые запуски выйдут из окна; '
      + 'предел меняет переменная репозитория HAND_DAILY_RUNS_MAX.';
  }
  return `Рука не запущена: суточный предел посчитать не удалось (${result.reason}). `
    + 'Ограничитель, который не смог посчитать, не пускает. Повторить — комментарием с упоминанием руки.';
}

async function main() {
  const result = await checkHandCap({ env: process.env });
  const words = capWords(result);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `allowed=${result.outcome === 'allowed'}\noutcome=${result.outcome}\n`);
    // Многострочного вывода нет: слова — одной строкой.
    appendFileSync(process.env.GITHUB_OUTPUT, `words=${words.replace(/\r?\n/g, ' ')}\n`);
  }
  if (result.outcome === 'allowed') {
    console.log(words);
    return 0;
  }
  console.log(`::${result.outcome === 'unknown' ? 'error' : 'warning'}::${words}`);
  // «Предел исчерпан» — не поломка: прогон зелёный, рука пропущена.
  // «Не смог посчитать» — красный прогон: молчаливый пропуск читался бы как «задач не было».
  return result.outcome === 'unknown' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code));
}
