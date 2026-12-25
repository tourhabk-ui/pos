/**
 * Живая обстановка для английской /en/safety. Своего счёта нет: предупреждения —
 * `getCurrentSafetyStatus`, вулканы — `elevatedVolcanoes`, те же, что у /svodka и
 * Кузьмича. Здесь только английские имена вулканов и цвета.
 *
 * По-английски говорится только запрет подходить к вулкану: его заголовок строит
 * наш разбор по одной форме (`APPROACH_TITLE_RE`). Прочие заголовки остаются на
 * русском, как опубликованы: перевода ведомства нет, а своего мы не выдумываем.
 * Не прочиталось — `null`, а не «спокойно» (§4.0).
 */
import { getCurrentSafetyStatus } from '@/lib/safety/current-status';
import { elevatedVolcanoes, KVERT_POLL_STALE_MS, loadVolcanoInput, type MergedVolcano, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import { cleanVolcanoName, isVolcanoObservationStale, normalizeVolcanoName } from '@/lib/services/safety/kvert-vona';
import { kfegsIsFresh } from '@/lib/services/safety/volcano-scales';
import { APPROACH_TITLE_RE } from '@/lib/safety/approach-title';
import { lastIngestAt } from '@/lib/safety/ingest-run';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';

export type EnScaleColor = 'yellow' | 'orange' | 'red' | 'green';

/** Чем кончилось чтение шкалы: `stale` — прочитана, но старая; `unread` — не прочиталась. */
export type EnScaleState = 'ok' | 'stale' | 'unread';

export interface EnVolcano {
  name: string;
  /** Код KVERT; null — кода нет либо шкала не прочитана (`kvertState`). */
  kvert: EnScaleColor | null;
  /** Цвет КФ ЕГС; null — вулкана в свежей сводке нет либо свежей сводки нет (`surveyState`). */
  survey: EnScaleColor | null;
  ashKm: number | null;
}

export interface EnSafetyLive {
  /** `en` — запрет подходить к известному вулкану; null — заголовок только по-русски. Весь список null — не прочитался. */
  alerts: { ru: string; en: string | null }[] | null;
  /** Сколько действующих предупреждений в список не вошло: чтение отдаёт первые восемь и все запреты подходить к вулканам. */
  alertsMore: number;
  volcanoes: { items: EnVolcano[]; complete: boolean; kvertState: EnScaleState; surveyState: EnScaleState } | null;
  snapshotAt: string | null;
}

const COLORS: readonly string[] = ['green', 'yellow', 'orange', 'red'];
const color = (v: string | null | undefined): EnScaleColor | null => (v && COLORS.includes(v) ? (v as EnScaleColor) : null);
const capWords = (s: string) => s.replace(/(^|[\s-])([a-z])/g, (_, p: string, c: string) => `${p === '-' ? ' ' : p}${c.toUpperCase()}`);

/** Имена из заголовков МЧС, которых нет в словаре KVERT: он знает только тех, кого называет KVERT. */
const MORE_NAMES: Record<string, string> = {
  крашенинникова: 'Krasheninnikov', козельский: 'Kozelsky', вилючинский: 'Vilyuchinsky', камень: 'Kamen', узон: 'Uzon',
};

function knownName(raw: string): string | null {
  const name = raw.replace(/^Вулкан\s+/u, '').trim();
  const known = normalizeVolcanoName(name);
  return known ? capWords(known.slug) : MORE_NAMES[name.toLowerCase()] ?? null;
}

/** Латинское имя вулкана: словарь KVERT, иначе латиница источника, иначе имя как есть. */
export function enVolcanoName(m: Pick<MergedVolcano, 'name' | 'aliases'>): string {
  const names = [...m.aliases, m.name];
  for (const n of names) {
    const known = knownName(n);
    if (known) return known;
  }
  const latin = names.find((n) => /^[\x20-\x7e]+$/.test(n));
  return latin ? capWords(cleanVolcanoName(latin)) : m.name;
}

/** «Вулкан X: не приближаться» и «…: не ближе N км к вершине» — по-английски; иное — null. */
export function enApproachBan(title: string): string | null {
  const t = title.trim();
  if (!APPROACH_TITLE_RE.test(t)) return null;
  const known = knownName(t.slice(0, t.indexOf(':')));
  if (!known) return null;
  const km = /не ближе (\d+(?:,\d+)?) км/u.exec(t)?.[1].replace(',', '.');
  return `${known} volcano: ${km ? `stay at least ${km} km from the summit` : 'do not approach'}`;
}

/** Свежесть шкал — те же пороги, что у строки источников сводки (`elevatedVolcanoes`). */
function scaleStates(input: VolcanoInput, nowMs: number): { kvertState: EnScaleState; surveyState: EnScaleState } {
  const newest = (xs: (string | null | undefined)[]) =>
    xs.filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop() ?? null;
  const observed = newest((input.kvert ?? []).map((k) => k.observed_at));
  const polled = newest((input.kvert ?? []).map((k) => k.polled_at));
  const kvertState = !observed ? 'unread'
    : isVolcanoObservationStale(observed, nowMs) || (polled !== null && nowMs - Date.parse(polled) > KVERT_POLL_STALE_MS) ? 'stale'
    : 'ok';
  const surveyState = !input.kfegs || !input.kfegsDate ? 'unread' : kfegsIsFresh(input.kfegsDate, nowMs) ? 'ok' : 'stale';
  return { kvertState, surveyState };
}

const told = (what: string) => (err: unknown) => {
  console.error(`[en/safety] ${what}:`, err instanceof Error ? err.message : err);
  return null;
};

export async function loadEnSafetyLive(now: Date = new Date()): Promise<EnSafetyLive> {
  const [status, input, intakeAt] = await Promise.all([
    getCurrentSafetyStatus().catch(told('обстановка не прочитана')),
    loadVolcanoInput().catch(told('вулканы не прочитаны')),
    lastIngestAt().catch(told('время приёма не прочитано')),
  ]);
  // Обе шкалы не прочитаны — сказать о вулканах нечего.
  const feed = status?.feedTitles ?? null;
  // Запрет подходить не должен теряться за пределом списка: он идёт сверх первых восьми.
  const titles = feed && [...new Set([...feed, ...(status?.approachBans ?? [])])];
  const v = input && (input.kvert || input.kfegs) ? elevatedVolcanoes(input, now.getTime()) : null;
  return {
    alerts: titles?.map((ru) => ({ ru, en: enApproachBan(ru) })) ?? null,
    alertsMore: titles ? Math.max(0, (status?.feedCount ?? 0) - titles.length) : 0,
    volcanoes: v && input && {
      ...scaleStates(input, now.getTime()),
      complete: v.complete,
      items: v.items.map((m) => ({
        name: enVolcanoName(m),
        kvert: color(m.kvert?.acc),
        survey: color(m.kfegs?.color),
        ashKm: m.kvert?.ash_height_m ? Math.round(m.kvert.ash_height_m / 100) / 10 : null,
      })),
    },
    snapshotAt: latestSnapshotIso(intakeAt, ...(input?.kvert ?? []).map((r) => r.polled_at)),
  };
}
