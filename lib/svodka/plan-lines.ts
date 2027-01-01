/**
 * lib/svodka/plan-lines.ts — очищенный список «Что меняет планы» для /svodka (#4591).
 *
 * Страница /svodka и текст «Переслать группе или коллегам» берут строки отсюда,
 * поэтому обе проекции показывают один и тот же список. Общий статус
 * (getCurrentSafetyStatus) не меняется: его читают главная, MCP и Кузьмич.
 *
 * Что убирается:
 *  1. Предупреждение, у которого в тексте явно назван последний день
 *     («до 21 декабря включительно», «с 19 по 21 декабря»), если сегодня по
 *     Камчатке этот день уже прошёл. В сам последний день строка ещё видна.
 *     Голое «до N месяца» без «включительно» сроком не считается (решение
 *     01.12: чаще это срок работ). Дата не распознана — строка остаётся.
 *  2. Голый ярлык явления без места, дат и подробностей («Лавинная опасность»,
 *     «Внимание: лавинная опасность»): он ничего не добавляет ни рядом с
 *     развёрнутым предупреждением, ни сам по себе.
 *  3. Дорожное закрытие, в котором дорога не названа («Движение закрыто в связи
 *     с ограниченной видимостью…»). Само закрытие остаётся в ленте сайта и в
 *     мини-приложении с пометкой «Дорога в сообщении не названа».
 *
 *  4. Открытие без названия дороги («Открытие участка дороги»): это не
 *     ограничение, и куда теперь можно ехать, из строки не узнать.
 *
 * Что уходит в конец: сообщения о снятом ограничении («возобновлено движение на
 * участке…»). 01.01 две такие строки стояли выше ураганного ветра и лавин.
 * Строка, где названо и ограничение, остаётся на месте.
 *
 * Что собирается в одну строку: «Вулкан X: не приближаться» у нескольких
 * вулканов — «Не приближаться к вулканам: X, Y». 01.01 пять таких строк подряд
 * занимали на телефоне треть списка. Граница «не ближе N км к вершине» и
 * запрет со своим основанием остаются отдельными строками.
 */

import { isRoadLimit, isUnnamedRoadClosure } from '@/lib/safety/unnamed-road-closure';
import type { AlertBasis } from '@/lib/safety/alert-basis';
import { reopenedLater } from '@/lib/safety/reopened-later';
import { isLiftedNotice } from '@/lib/safety/ticker-compact';

const MONTHS: Record<string, number> = {
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
  июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
};
const UNTIL_INCLUSIVE_RE = /(?:^|[^а-яё])до\s+(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?(?:\s*(?:г\.?|года))?\s*\(?включительно/g;

/** «с 19 по 21 декабря», «с 30 декабря по 2 января», «с 19 декабря по 3 января 2027». */
const RANGE_RE = /(?:^|[^а-яё])с\s+(\d{1,2})(?:\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря))?(?:\s+(\d{4})(?:\s*(?:г\.?|года))?)?\s+по\s+(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?/g;

interface Day { y: number; m: number; d: number }

function kamchatkaDay(now: Date): Day {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kamchatka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

const dayNumber = (x: Day) => Date.UTC(x.y, x.m - 1, x.d) / 86_400_000;

function validDay(y: number, m: number, d: number): boolean {
  if (d < 1 || d > 31 || m < 1 || m > 12) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Год не назван — берётся тот из соседних лет, где конец ближе всего к
 * сегодняшнему дню. Так «до 31 декабря включительно» 1 января — это вчера,
 * а «по 2 января» 30 декабря — через три дня.
 */
function resolveYear(day: number, month: number, yearWord: string | undefined, today: Day): Day | null {
  if (yearWord) {
    const y = Number(yearWord);
    return validDay(y, month, day) ? { y, m: month, d: day } : null;
  }
  let best: Day | null = null;
  for (const y of [today.y - 1, today.y, today.y + 1]) {
    if (!validDay(y, month, day)) continue;
    const cand = { y, m: month, d: day };
    if (best === null || Math.abs(dayNumber(cand) - dayNumber(today)) < Math.abs(dayNumber(best) - dayNumber(today))) best = cand;
  }
  return best;
}

/**
 * Последний день действия, названный в тексте. Несколько сроков
 * («продлена до 23 декабря включительно») — берётся самый поздний.
 * Срока нет — null.
 */
export function explicitEndDay(title: string, now: Date): Day | null {
  const today = kamchatkaDay(now);
  const text = title.toLowerCase().replace(/ё/g, 'е');
  const ends: Day[] = [];
  for (const m of text.matchAll(UNTIL_INCLUSIVE_RE)) {
    const end = resolveYear(Number(m[1]), MONTHS[m[2]!]!, m[3], today);
    if (end) ends.push(end);
  }
  for (const m of text.matchAll(RANGE_RE)) {
    const end = resolveYear(Number(m[4]), MONTHS[m[5]!]!, m[6], today);
    if (end) ends.push(end);
  }
  if (ends.length === 0) return null;
  return ends.reduce((a, b) => (dayNumber(b) > dayNumber(a) ? b : a));
}

/** Сегодня по Камчатке позже названного последнего дня. */
export function isExpiredByExplicitDate(title: string, now: Date): boolean {
  const end = explicitEndDay(title, now);
  if (!end) return false;
  return dayNumber(kamchatkaDay(now)) > dayNumber(end);
}

const BARE_RE = /^(?:внимание\s+)?(?:лавинн\p{L}*\s+опасност\p{L}*|пеплов\p{L}*\s+выброс\p{L}*|выброс\p{L}*\s+пепл\p{L}*|штормов\p{L}*\s+предупреждени\p{L}*|экстренн\p{L}*\s+предупреждени\p{L}*)$/iu;

/** Строка — только общий ярлык явления, без места, дат и подробностей. */
export function isBareHazardLabel(title: string): boolean {
  const words = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!words) return false;
  if (words.split(' ').length > 4) return false;
  return BARE_RE.test(words);
}

const BARE_OPENING_RE = /^(?:внимание\s+)?открыти\p{L}*\s+(?:участк\p{L}*\s+)?(?:авто)?(?:дорог|трасс|движени|проезд)\p{L}*$/iu;

/** Открыли дорогу или движение, а где — не сказано. */
export function isBareRoadOpening(title: string): boolean {
  return BARE_OPENING_RE.test(title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
}

/** «Сняты ограничения», «запрет отменён» — ограничение здесь названо снятым, а не действующим. */
const LIFTED_LIMIT_RE = /(?:снят|отмен[её]н|отменил)[а-яё]*\s+(?:все\s+)?(?:ограничени|запрет|режим|закрыти)[а-яё]*|(?:ограничени|запрет|режим|закрыти)[а-яё]*\s+(?:был[аои]?\s+)?(?:снят|отмен[её]н)[а-яё]*/gi;

/** Снятые ограничения — после действующих; порядок внутри каждой части прежний. */
function liftedLast(plan: { titles: string[]; basis: (AlertBasis | null)[]; reopened: boolean[] }) {
  const lifted = plan.titles.map((title) => isLiftedNotice({ title }) && !isRoadLimit(title.replace(LIFTED_LIMIT_RE, ' ')));
  const order = plan.titles.map((_, i) => i).sort((a, b) => Number(lifted[a]) - Number(lifted[b]) || a - b);
  return {
    titles: order.map((i) => plan.titles[i]!),
    basis: order.map((i) => plan.basis[i] ?? null),
    reopened: order.map((i) => plan.reopened[i] ?? false),
  };
}

const VOLCANO_BAN_RE = /^Вулкан (\p{Lu}[\p{L} -]*): не приближаться$/u;

/** Запреты без основания — одной строкой на месте первого; один запрет остаётся как есть. */
function joinVolcanoBans(plan: { titles: string[]; basis: (AlertBasis | null)[]; reopened: boolean[] }) {
  const names = plan.titles.map((t, i) => (plan.basis[i] ? null : VOLCANO_BAN_RE.exec(t.trim())?.[1] ?? null));
  const bans = names.filter((n) => n !== null);
  if (bans.length < 2) return plan;
  const first = names.findIndex((n) => n !== null);
  const keep = plan.titles.map((_, i) => i).filter((i) => names[i] === null || i === first);
  return {
    titles: keep.map((i) => (i === first ? `Не приближаться к вулканам: ${bans.join(', ')}` : plan.titles[i]!)),
    basis: keep.map((i) => plan.basis[i] ?? null),
    reopened: keep.map((i) => plan.reopened[i] ?? false),
  };
}

export interface PlanFeed {
  feedTitles: string[] | null;
  feedBasis?: (AlertBasis | null)[] | null;
  feedWhen?: ({ createdAt: string | null } | null)[] | null;
}

export interface PlanLines {
  titles: string[] | null;
  basis: (AlertBasis | null)[] | null;
  /** Закрытие, после которого пришло сообщение о возобновлении движения (lib/safety/reopened-later). */
  reopened: boolean[];
  /** Убрано действующих строк без места или без названия дороги (просроченные не в счёт). */
  vague: number;
}

/** Один очищенный список для блока «Что меняет планы» и текста пересылки. */
export function svodkaPlanLines(safety: PlanFeed, now: Date): PlanLines {
  if (safety.feedTitles === null) return { titles: null, basis: null, reopened: [], vague: 0 };
  const titles: string[] = [];
  const basis: (AlertBasis | null)[] = [];
  const when: ({ createdAt: string | null } | null)[] = [];
  let vague = 0;
  safety.feedTitles.forEach((title, i) => {
    if (isExpiredByExplicitDate(title, now) || isBareRoadOpening(title)) return;
    if (isBareHazardLabel(title) || isUnnamedRoadClosure(title)) {
      vague += 1;
      return;
    }
    titles.push(title);
    basis.push(safety.feedBasis?.[i] ?? null);
    when.push(safety.feedWhen?.[i] ?? null);
  });
  return { ...liftedLast(joinVolcanoBans({ titles, basis, reopened: reopenedLater(titles, when) })), vague };
}

/**
 * Что сказать, когда после очистки показать нечего (25.12). «Предупреждений
 * нет» — только если их нет: убранная строка без названия дороги остаётся
 * действующим закрытием, а лента длиннее первых строк, которые сюда приходят.
 */
export function emptyPlanNote(plan: PlanLines, safety: PlanFeed & { feedCount?: number | null }): string {
  if (plan.vague > 0) {
    return 'Есть действующие предупреждения, но место или дорога в них не названы. Уточните в МЧС до выезда.';
  }
  if ((safety.feedCount ?? 0) > (safety.feedTitles?.length ?? 0)) {
    return 'В ленте есть и другие предупреждения, здесь они не показаны. Смотрите раздел «Безопасность».';
  }
  return 'Предупреждений, меняющих планы, нет.';
}
