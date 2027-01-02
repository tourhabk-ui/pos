/**
 * «Нужен ли Ведар» — неделя к неделе (#4949). По понедельникам блок в утреннем
 * дайджесте: живые люди, доля с полезным действием, возврат, ИИ-программы и
 * источник, из которого возвращаются. Итог закрытой недели лежит в `need_weeks`
 * и переживает уборку журналов.
 *
 * Считают те же функции, что стоят в дайджесте (`source-quality`, `returning`),
 * за ту же неделю с понедельника по воскресенье. Итоги недельные, а не суточные:
 * автоматику они судят по повторам во всём окне, и сумма семи суток разошлась
 * бы с числом за неделю.
 *
 * «Пульс» и «полярную звезду» этот модуль не трогает: их меняет владелец.
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaDate, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { readReturning } from '@/lib/analytics/returning';
import { readSourceQuality } from '@/lib/analytics/source-quality';
import { SOURCE_GROUP_LABEL, type SourceGroup } from '@/lib/analytics/visit-sources';
import { AGENT_WINDOW_DAYS, loadAgentClients, type AgentClientsReport } from '@/lib/mcp/agent-clients';

type Exec = Pick<typeof pool, 'query'>;

/** Первая полная неделя с отметками возврата (#4945) и полезных действий (#4946). */
export const MARKS_FROM_WEEK = '2027-01-04';
/**
 * Журналы целы 90 суток. Начало 11-й недели назад — не старше 83 суток в любой
 * день недели; у 12-й к воскресенью первый день уже почищен, и итог был бы занижен.
 */
const WEEKS_BACK = 11;
/** Недель за один прогон: первый запуск досчитывает прошлое за три утра. */
const WEEKS_PER_RUN = 4;
/** Сколько недель в строке «Люди по неделям». */
const TREND_WEEKS = 8;
/** Меньше посещений — о доле вернувшихся из источника говорить рано. */
export const MIN_SOURCE_VISITS = 10;

interface WeekSource { group: SourceGroup; visits: number; useful: number | null; returned: number | null }
export interface NeedWeek {
  week_start: string;
  people: number;
  useful: number | null;
  visits: number | null;
  back_1_7: number | null; back_8_30: number | null; back_later: number | null; back_unknown: number | null;
  sources: WeekSource[];
}

/** Понедельник камчатской недели, в которой лежит `now`. */
export function weekStart(now: Date): string {
  const day = kamchatkaDate(now);
  return shiftDate(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export const isNeedDay = (now: Date): boolean => weekStart(now) === kamchatkaDate(now);

/** Одна закрытая неделя; источник не прочитался — бросает, чтобы ноль не записался вместо «не знаю». */
export async function countWeek(start: string, exec: Exec = pool): Promise<NeedWeek> {
  const from = kamchatkaDayStart(start);
  const to = kamchatkaDayStart(shiftDate(start, 7));
  const quality = await readSourceQuality(from, to, exec as never);
  if (!quality.ok) throw new Error('источники визитов не прочитаны');
  const people = quality.value.reduce((n, s) => n + s.visits, 0);
  const marked = start >= MARKS_FROM_WEEK;
  const back = marked ? await readReturning(from, to, exec as never) : null;
  if (back && !back.ok) throw new Error('возврат не прочитан');
  const by = back?.ok ? back.value.by : null;
  return {
    week_start: start, people,
    useful: marked ? quality.value.reduce((n, s) => n + s.useful, 0) : null,
    visits: back?.ok ? back.value.visits : null,
    back_1_7: by?.d1_7 ?? null, back_8_30: by?.d8_30 ?? null, back_later: by?.d30_plus ?? null, back_unknown: by?.unknown ?? null,
    sources: quality.value.map((s) => ({ group: s.group, visits: s.visits, useful: marked ? s.useful : null, returned: marked ? s.returned : null })),
  };
}

export const SAVE_WEEK_SQL = `
  INSERT INTO need_weeks (week_start, people, useful, visits, back_1_7, back_8_30, back_later, back_unknown, sources)
  VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
  ON CONFLICT (week_start) DO NOTHING`;

/** Досчитать закрытые недели, которых в итоге нет; сначала последнюю, затем самые старые: их журналы уберут раньше. Число упавших. */
export async function rollupNeedWeeks(now: Date, exec: Exec = pool): Promise<{ counted: number; failed: number }> {
  const current = weekStart(now);
  const { rows } = await exec.query<{ week: string }>(
    `SELECT to_char(week_start, 'YYYY-MM-DD') AS week FROM need_weeks WHERE week_start >= $1::date`, [shiftDate(current, -7 * WEEKS_BACK)]);
  const have = new Set(rows.map((r) => r.week));
  const last = shiftDate(current, -7);
  const older = Array.from({ length: WEEKS_BACK - 1 }, (_, i) => shiftDate(current, -7 * (WEEKS_BACK - i)));
  const missing = [last, ...older].filter((w) => !have.has(w));
  const result = { counted: 0, failed: 0 };
  for (const start of missing.slice(0, WEEKS_PER_RUN)) {
    try {
      const w = await countWeek(start, exec);
      await exec.query(SAVE_WEEK_SQL, [w.week_start, w.people, w.useful, w.visits, w.back_1_7, w.back_8_30, w.back_later, w.back_unknown, JSON.stringify(w.sources)]);
      result.counted += 1;
    } catch (err) {
      const code = (err as { code?: string })?.code ?? 'нет SQLSTATE';
      console.error(`[need-weeks] неделя ${start} не посчитана:`, code, err instanceof Error ? err.message.slice(0, 200) : '');
      result.failed += 1;
    }
  }
  return result;
}

/** Закрытые недели, новые первыми. */
export async function loadNeedWeeks(now: Date, limit = TREND_WEEKS, exec: Exec = pool): Promise<NeedWeek[]> {
  const { rows } = await exec.query<NeedWeek>(
    `SELECT to_char(week_start, 'YYYY-MM-DD') AS week_start, people, useful, visits, back_1_7, back_8_30, back_later, back_unknown, sources
       FROM need_weeks WHERE week_start < $1::date ORDER BY week_start DESC LIMIT $2`, [weekStart(now), limit]);
  return rows;
}

const ddmm = (day: string): string => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const percent = (part: number, of: number): string => (of === 0 ? '—' : `${Math.round((part / of) * 100)} %`);
const NOT_COUNTED = 'не посчитано';

/** Вернулись в другой день; null — отметок ещё не было. */
const returnedOf = (w: NeedWeek): number | null =>
  w.back_1_7 === null || w.back_8_30 === null || w.back_later === null ? null : w.back_1_7 + w.back_8_30 + w.back_later;

/** «12 из 60 — 20 % (неделей раньше 15 %)». */
function share(part: number | null, of: number | null, prevPart: number | null, prevOf: number | null): string {
  if (part === null || of === null) return NOT_COUNTED;
  const before = prevPart === null || prevOf === null ? NOT_COUNTED : percent(prevPart, prevOf);
  return `${part} из ${of} — ${percent(part, of)} (неделей раньше ${before})`;
}

/** Источник, из которого возвращаются чаще: доля среди тех, где посещений хватает. */
function bestSource(w: NeedWeek): string {
  const known = w.sources.filter((s): s is WeekSource & { returned: number } => s.returned !== null && s.group !== 'internal' && s.visits >= MIN_SOURCE_VISITS);
  if (w.useful === null) return NOT_COUNTED;
  const best = known.sort((a, b) => b.returned / b.visits - a.returned / a.visits || b.visits - a.visits)[0];
  if (!best) return `рано судить: ни из одного источника нет ${MIN_SOURCE_VISITS} посещений`;
  if (best.returned === 0) return 'вернувшихся пока нет ни из одного источника';
  return `${SOURCE_GROUP_LABEL[best.group]} — ${best.returned} из ${best.visits}, ${percent(best.returned, best.visits)}`;
}

/** Блок дайджеста. `weeks` — новые первыми; null — таблица не прочиталась. */
export function needLines(weeks: readonly NeedWeek[] | null, agents: AgentClientsReport | null, now: Date): string[] {
  const title = 'Нужен ли Ведар';
  const last = shiftDate(weekStart(now), -7);
  const w = weeks?.[0]?.week_start === last ? weeks[0] : null;
  if (!weeks) return [`${title}: не прочитано`];
  if (!w) return [`${title}: неделя ${ddmm(last)}–${ddmm(shiftDate(last, 6))} ${NOT_COUNTED}`];
  const prev = weeks[1]?.week_start === shiftDate(last, -7) ? weeks[1] : null;
  const back = returnedOf(w);
  const split = back ? `; через 1–7 дней ${w.back_1_7}, 8–30 — ${w.back_8_30}, позже — ${w.back_later}` : '';
  // Пропущенная неделя названа: без неё стрелка соединила бы несоседние.
  const byWeek = new Map(weeks.map((x) => [x.week_start, x.people]));
  const row = Array.from({ length: TREND_WEEKS }, (_, i) => byWeek.get(shiftDate(last, -7 * i)) ?? null);
  while (row.length > 0 && row[row.length - 1] === null) row.pop();
  const trend = row.length > 2 ? [`Люди по неделям: ${row.reverse().map((n) => n ?? NOT_COUNTED).join(' → ')}`] : [];
  const partial = agents && agents.days_counted < AGENT_WINDOW_DAYS ? ` (посчитано суток: ${agents.days_counted}, числа неполные)` : '';
  const unknown = [
    ...(w.back_unknown ? [`у ${w.back_unknown} посещений отметки возврата не узнать`] : []),
    'возврат — нижняя оценка: другой телефон или очищенный браузер выглядит новым человеком',
  ];
  return [
    `${title} — неделя ${ddmm(last)}–${ddmm(shiftDate(last, 6))}`,
    `Живые люди: ${w.people}, неделей раньше ${prev ? prev.people : NOT_COUNTED} (человек за день — одно посещение)`,
    `Сделали полезное — погода, карта, рейсы, SOS: ${share(w.useful, w.people, prev?.useful ?? null, prev?.people ?? null)}`,
    `Вернулись в другой день: ${share(back, w.visits, prev && returnedOf(prev), prev?.visits ?? null)}${split}`,
    `Чаще возвращаются из: ${bestSource(w)}`,
    agents && agents.days_counted > 0
      ? `ИИ-программы за ${AGENT_WINDOW_DAYS} дней${partial}: ${agents.named}, вернулись ${agents.returned}; их ссылок открыли люди ${agents.bridge.links_opened} из ${agents.bridge.links}`
      : `ИИ-программы за ${AGENT_WINDOW_DAYS} дней: ${agents ? NOT_COUNTED : 'не прочитано'}`,
    ...trend,
    `Чего не знаем: ${unknown.join('; ')}.`,
  ];
}

/** Досчитать недели и, если сегодня понедельник, отдать блок. Не бросает: сбой назван в строках и в `unread`. */
export async function needDigest(now: Date): Promise<{ lines: string[] | null; unread: string[] }> {
  const unread: string[] = [];
  const attempt = async <T,>(name: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (err) {
      console.error(`[need-weeks] ${name}:`, (err as { code?: string })?.code ?? 'нет SQLSTATE');
      unread.push(name);
      return null;
    }
  };
  const rolled = await attempt('итоги недель', () => rollupNeedWeeks(now));
  if (rolled?.failed) unread.push('итоги недель');
  if (!isNeedDay(now)) return { lines: null, unread };
  const weeks = await attempt('недели «Нужен ли Ведар»', () => loadNeedWeeks(now));
  const agents = await attempt('ИИ-программы', () => loadAgentClients(now));
  return { lines: needLines(weeks, agents, now), unread };
}
