/**
 * Живой статус Ключевской сопки и соседних активных вулканов для
 * /klyuchevskaya-sopka-izverzhenie (объединённый бриф Сыщика и Эскиза, 19.12.2026).
 *
 * Источник — тот же серверный слой KVERT/КФ ЕГС, что работает на /svodka и
 * /places/vulkan-klyuchevskaya-sopka (loadVolcanoInput + elevatedVolcanoes),
 * с честным фолбэком на последний проверенный бюллетень VAN 2026-116 от 13.11.2026.
 */
import {
  elevatedVolcanoes,
  loadVolcanoInput,
  type KvertRow,
  type MergedVolcano,
  type VolcanoInput,
} from '@/lib/kuzmich/volcano-tool';
import { ACC_META, volcanoObservationDate, type AccColor } from '@/lib/services/safety/kvert-vona';
import { scaleColorWord } from '@/lib/services/safety/volcano-scales';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { liveDataNote, type LandingLiveData } from '@/lib/landings/live-data-note';
import { recordDateIso } from '@/lib/seo/record-modified';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import type { LandingBlockTour } from '@/lib/landings/tours';

export const KLYUCHEVSKAYA_FALLBACK_DATE = '2026-12-19';
export const KLYUCHEVSKAYA_FALLBACK_OBSERVED = '13.11.2026';
export const KLYUCHEVSKAYA_KVERT_URL = 'http://kvert.febras.net/volc?lang=ru&name=Klyuchevskoy';
export const KLYUCHEVSKAYA_VAN_URL = 'http://kvert.febras.net/van/index?n=2026-116';

export type KvertCodeColor = 'green' | 'yellow' | 'orange' | 'red' | 'unassigned';

export interface KlyuchevskayaNeighbor {
  name: string;
  level: 'yellow' | 'orange' | 'red';
  summary: string;
}

export interface KlyuchevskayaStatus {
  code: KvertCodeColor;
  codeLabel: string;
  observedDate: string | null;
  hasLiveKvert: boolean;
  polledAtIso: string | null;
  polledAtLabel: string | null;
  dateModified: string;
  /** Живые источники, которые ответили, и их время; null — ни один. */
  liveData: LandingLiveData | null;
  neighbors: KlyuchevskayaNeighbor[];
}

const KAMCHATKA_OFFSET_MS = 12 * 3600_000;
const RU_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const KLYUCHEVSKOY_RE = /ключевск|klyuchevsk/i;
const PRIORITY_NEIGHBOR_RE = /шивелуч|sheveluch|shiveluch|безымян|bezymian/i;

function toCodeColor(acc: string | undefined): KvertCodeColor {
  if (acc === 'green' || acc === 'yellow' || acc === 'orange' || acc === 'red') return acc;
  return 'unassigned';
}

function codeLabelRu(code: KvertCodeColor): string {
  if (code === 'unassigned') return 'код не назначен';
  const meta = ACC_META[code as AccColor];
  return meta ? `${meta.short.toLowerCase()} код` : 'код не назначен';
}

function codeWordRu(code: 'green' | 'yellow' | 'orange' | 'red'): string {
  const meta = ACC_META[code as AccColor];
  return meta ? meta.short.toLowerCase() : code;
}

/** ДД.ММ ЧЧ:ММ КМЧ без Intl/toLocaleString — одинаково на сервере и в браузере. */
export function formatKamchatkaPollStamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const k = new Date(ms + KAMCHATKA_OFFSET_MS);
  const dd = String(k.getUTCDate()).padStart(2, '0');
  const mm = String(k.getUTCMonth() + 1).padStart(2, '0');
  const hh = String(k.getUTCHours()).padStart(2, '0');
  const mi = String(k.getUTCMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${mi} КМЧ`;
}

function findKlyuchevskoy(rows: KvertRow[] | null | undefined): KvertRow | null {
  if (!rows || rows.length === 0) return null;
  return rows.find((r) => KLYUCHEVSKOY_RE.test(r.place_name ?? '') || KLYUCHEVSKOY_RE.test(r.name)) ?? null;
}

function formatNeighbor(v: MergedVolcano): KlyuchevskayaNeighbor {
  const acc = v.kvert?.acc;
  const accLevel: 'yellow' | 'orange' | 'red' | null =
    acc === 'red' || acc === 'orange' || acc === 'yellow' ? acc : null;
  const kfLevel: 'yellow' | 'orange' | 'red' | null =
    v.kfegs?.color === 'red' || v.kfegs?.color === 'orange' || v.kfegs?.color === 'yellow'
      ? v.kfegs.color
      : null;
  const rank = (c: string | null) => (c === 'red' ? 3 : c === 'orange' ? 2 : c === 'yellow' ? 1 : 0);
  const level = (rank(accLevel) >= rank(kfLevel) ? accLevel : kfLevel) ?? 'yellow';

  const parts: string[] = [];
  if (accLevel) {
    parts.push(`KVERT: ${codeWordRu(accLevel)}`);
    if (v.kvert?.ash_height_m && v.kvert.ash_height_m > 0) {
      const km = Math.round(v.kvert.ash_height_m / 100) / 10;
      parts.push(`пепел до ${km} км`);
    }
  }
  if (kfLevel && (!accLevel || rank(kfLevel) > rank(accLevel))) {
    const w = scaleColorWord(kfLevel);
    if (w) parts.push(`КФ ЕГС: ${w}`);
  }
  const summary = parts.length > 0 ? `${v.name} (${parts.join(', ')})` : v.name;
  return { name: v.name, level, summary };
}

export function buildKlyuchevskayaStatus(input: VolcanoInput | null, nowMs: number = Date.now()): KlyuchevskayaStatus {
  const kRow = findKlyuchevskoy(input?.kvert);
  const hasLiveKvert = kRow !== null;
  const code: KvertCodeColor = kRow ? toCodeColor(kRow.acc) : 'green';
  const observedDate = kRow
    ? (kRow.observed_at ? volcanoObservationDate(kRow.observed_at) : null)
    : KLYUCHEVSKAYA_FALLBACK_OBSERVED;
  const kRowPolledAt = kRow?.polled_at ?? null;
  const polledAtIso = latestSnapshotIso(kRowPolledAt);
  const polledAtLabel = formatKamchatkaPollStamp(polledAtIso);
  const anyKvertPollIso = input?.kvert ? latestSnapshotIso(...input.kvert.map((r) => r.polled_at)) : null;
  const fallbackIso = recordDateIso(KLYUCHEVSKAYA_FALLBACK_DATE);
  const dateModified =
    latestSnapshotIso(fallbackIso, anyKvertPollIso) ?? KLYUCHEVSKAYA_FALLBACK_DATE;

  const neighbors: KlyuchevskayaNeighbor[] = [];
  if (input) {
    const elevated = elevatedVolcanoes(input, nowMs).items.filter(
      (v) => !KLYUCHEVSKOY_RE.test(v.name) && !v.aliases.some((a) => KLYUCHEVSKOY_RE.test(a)),
    );
    const prioritized = [...elevated].sort((a, b) => {
      const pa = PRIORITY_NEIGHBOR_RE.test(a.name) || a.aliases.some((x) => PRIORITY_NEIGHBOR_RE.test(x)) ? 1 : 0;
      const pb = PRIORITY_NEIGHBOR_RE.test(b.name) || b.aliases.some((x) => PRIORITY_NEIGHBOR_RE.test(x)) ? 1 : 0;
      return pb - pa;
    });
    for (const v of prioritized.slice(0, 2)) {
      neighbors.push(formatNeighbor(v));
    }
  }

  return {
    code,
    codeLabel: codeLabelRu(code),
    observedDate,
    hasLiveKvert,
    polledAtIso,
    polledAtLabel,
    dateModified,
    liveData: liveDataNote([{ name: 'коды KVERT', at: anyKvertPollIso }]),
    neighbors,
  };
}

export async function loadKlyuchevskayaStatus(nowMs: number = Date.now()): Promise<KlyuchevskayaStatus> {
  const input = await loadVolcanoInput().catch((err: unknown) => {
    console.error('[klyuchevskaya-status] KVERT не прочитан:', err instanceof Error ? err.message : err);
    return null;
  });
  return buildKlyuchevskayaStatus(input, nowMs);
}

export interface KlyuchevskayaTourCard {
  slug: string;
  href: string;
  title: string;
  operatorName: string;
  daysLabel: string;
  difficultyLabel: string;
  seasonLabel: string;
  priceLabel: string;
}

export const KLYUCHEVSKAYA_TOUR_DEFAULTS: readonly KlyuchevskayaTourCard[] = [
  {
    slug: 'volcanoesland-voskhozhdenie-klyuchevskaya-sopka',
    href: '/catalog/tours/volcanoesland-voskhozhdenie-klyuchevskaya-sopka',
    title: 'Восхождение на вулкан Ключевская Сопка',
    operatorName: 'Край Вулканов',
    daysLabel: '12 дней',
    difficultyLabel: 'Сложный',
    seasonLabel: '1 мая — 1 окт 2027',
    priceLabel: 'от 320 000 ₽ за человека',
  },
  {
    slug: 'volcanoesland-treking-podnozhie-klyuchevskoy',
    href: '/catalog/tours/volcanoesland-treking-podnozhie-klyuchevskoy',
    title: 'Трекинг к подножию вулкана Ключевская Сопка',
    operatorName: 'Край Вулканов',
    daysLabel: '14 дней',
    difficultyLabel: 'Сложный',
    seasonLabel: '1 мая — 1 окт 2027',
    priceLabel: 'от 180 000 ₽ за человека',
  },
];

function formatDaysRu(hoursRaw: string | null | undefined): string | null {
  const h = Number(hoursRaw);
  if (!Number.isFinite(h) || h < 24) return null;
  const d = Math.round(h / 24);
  const mod10 = d % 10;
  const mod100 = d % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'день' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'дня' : 'дней';
  return `${d} ${word}`;
}

function formatDifficultyRu(diff: string | null | undefined): string | null {
  if (!diff) return null;
  switch (diff.toLowerCase()) {
    case 'easy': return 'Лёгкий';
    case 'moderate':
    case 'medium': return 'Средний';
    case 'hard':
    case 'difficult':
    case 'extreme': return 'Сложный';
    default: return null;
  }
}

function formatSeasonRangeRu(start: string | null | undefined, end: string | null | undefined): string | null {
  const m1 = start ? /^(\d{4})-(\d{2})-(\d{2})/.exec(start) : null;
  const m2 = end ? /^(\d{4})-(\d{2})-(\d{2})/.exec(end) : null;
  if (!m1 || !m2) return null;
  const d1 = Number(m1[3]);
  const mo1 = Number(m1[2]);
  const d2 = Number(m2[3]);
  const mo2 = Number(m2[2]);
  const y2 = m2[1];
  if (mo1 < 1 || mo1 > 12 || mo2 < 1 || mo2 > 12) return null;
  return `${d1} ${RU_MONTHS_SHORT[mo1 - 1]} — ${d2} ${RU_MONTHS_SHORT[mo2 - 1]} ${y2}`;
}

/**
 * Если БД ответила (liveTours !== null), показываем только реально
 * опубликованные туры и их живые цены (с единицей цены; при отсутствии цены —
 * «цена по запросу»). Статический фолбэк используется только при отказе БД (null).
 */
export function resolveKlyuchevskayaTours(liveTours: LandingBlockTour[] | null): KlyuchevskayaTourCard[] {
  if (liveTours === null) return [...KLYUCHEVSKAYA_TOUR_DEFAULTS];
  const bySlug = new Map(liveTours.filter((t) => t.slug).map((t) => [t.slug!, t]));
  const result: KlyuchevskayaTourCard[] = [];
  for (const def of KLYUCHEVSKAYA_TOUR_DEFAULTS) {
    const live = bySlug.get(def.slug);
    if (!live) continue;
    result.push({
      slug: def.slug,
      href: def.href,
      title: live.title || def.title,
      operatorName: live.operator_name || def.operatorName,
      daysLabel: formatDaysRu(live.duration_hours) ?? def.daysLabel,
      difficultyLabel: formatDifficultyRu(live.difficulty) ?? def.difficultyLabel,
      seasonLabel: formatSeasonRangeRu(live.season_start, live.season_end) ?? def.seasonLabel,
      priceLabel: priceWithUnitWords(live.base_price, live.price_unit) ?? 'цена по запросу',
    });
  }
  return result;
}
