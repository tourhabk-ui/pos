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
import { elevatedVolcanoes, loadVolcanoInput, type MergedVolcano } from '@/lib/kuzmich/volcano-tool';
import { cleanVolcanoName, normalizeVolcanoName } from '@/lib/services/safety/kvert-vona';
import { APPROACH_TITLE_RE } from '@/lib/services/safety/seismic-parser';
import { lastIngestAt } from '@/lib/safety/ingest-run';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';

export type EnScaleColor = 'yellow' | 'orange' | 'red' | 'green';

export interface EnVolcano {
  name: string;
  /** Код KVERT; null — кода нет. */
  kvert: EnScaleColor | null;
  /** Цвет сводки КФ ЕГС; null — вулкана в свежей сводке нет. */
  survey: EnScaleColor | null;
  ashKm: number | null;
}

export interface EnSafetyLive {
  /** `en` — запрет подходить к известному вулкану; null — заголовок только по-русски. Весь список null — не прочитался. */
  alerts: { ru: string; en: string | null }[] | null;
  volcanoes: { items: EnVolcano[]; complete: boolean } | null;
  snapshotAt: string | null;
}

const COLORS: readonly string[] = ['green', 'yellow', 'orange', 'red'];
const color = (v: string | null | undefined): EnScaleColor | null => (v && COLORS.includes(v) ? (v as EnScaleColor) : null);
const capWords = (s: string) => s.replace(/(^|[\s-])([a-z])/g, (_, p: string, c: string) => `${p === '-' ? ' ' : p}${c.toUpperCase()}`);

/** Латинское имя вулкана: словарь KVERT, иначе латиница источника, иначе имя как есть. */
export function enVolcanoName(m: Pick<MergedVolcano, 'name' | 'aliases'>): string {
  const names = [...m.aliases, m.name];
  for (const n of names) {
    const known = normalizeVolcanoName(n);
    if (known) return capWords(known.slug);
  }
  const latin = names.find((n) => /^[\x20-\x7e]+$/.test(n));
  return latin ? capWords(cleanVolcanoName(latin)) : m.name;
}

/** «Вулкан X: не приближаться» и «…: не ближе N км к вершине» — по-английски; иное — null. */
export function enApproachBan(title: string): string | null {
  const t = title.trim();
  if (!APPROACH_TITLE_RE.test(t)) return null;
  const known = normalizeVolcanoName(t.slice(0, t.indexOf(':')).replace(/^Вулкан\s+/u, ''));
  if (!known) return null;
  const km = /не ближе (\d+(?:,\d+)?) км/u.exec(t)?.[1].replace(',', '.');
  return `${capWords(known.slug)} volcano: ${km ? `stay at least ${km} km from the summit` : 'do not approach'}`;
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
  const v = input && (input.kvert || input.kfegs) ? elevatedVolcanoes(input, now.getTime()) : null;
  return {
    alerts: status?.feedTitles?.map((ru) => ({ ru, en: enApproachBan(ru) })) ?? null,
    volcanoes: v && {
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
