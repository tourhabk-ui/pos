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
import type { LandingBlockTour } from '@/lib/landings/tours';

export const KLYUCHEVSKAYA_FALLBACK_DATE = '2026-12-19';
export const KLYUCHEVSKAYA_FALLBACK_OBSERVED = '13.11.2026';
export const KLYUCHEVSKAYA_KVERT_URL = 'http://kvert.febras.net/volc?lang=ru&name=Klyuchevskoy';
export const KLYUCHEVSKAYA_VAN_URL = 'http://kvert.febras.net/van/index?n=2026-116';

export type KvertCodeColor = 'green' | 'yellow' | 'orange' | 'red';

export interface KlyuchevskayaNeighbor {
  name: string;
  level: 'yellow' | 'orange' | 'red';
  summary: string;
}

export interface KlyuchevskayaStatus {
  code: KvertCodeColor;
  codeWord: string;
  observedDate: string;
  hasLiveKvert: boolean;
  polledAtIso: string | null;
  polledAtLabel: string | null;
  dateModified: string;
  neighbors: KlyuchevskayaNeighbor[];
}

const KAMCHATKA_OFFSET_MS = 12 * 3600_000;
const RU_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const KLYUCHEVSKOY_RE = /ключевск|klyuchevsk/i;
const PRIORITY_NEIGHBOR_RE = /шивелуч|sheveluch|shiveluch|безымян|bezymian/i;

function toCodeColor(acc: string | undefined): KvertCodeColor {
  if (acc === 'yellow' || acc === 'orange' || acc === 'red') return acc;
  return 'green';
}

function codeWordRu(code: KvertCodeColor): string {
  const meta = ACC_META[code as AccColor];
  return meta ? meta.short.toLowerCase() : 'зелёный';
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
    parts.push(codeWordRu(accLevel));
    if (v.kvert?.ash_height_m && v.kvert.ash_height_m > 0) {
      const km = Math.round(v.kvert.ash_height_m / 100) / 10;
      parts.push(`пепел до ${km} км`);
    }
  } else if (kfLevel) {
    const w = scaleColorWord(kfLevel);
    if (w) parts.push(`КФ ЕГС: ${w}`);
  }
  const summary = parts.length > 0 ? `${v.name} (${parts.join(', ')})` : v.name;
  return { name: v.name, level, summary };
}

export function buildKlyuchevskayaStatus(input: VolcanoInput | null, nowMs: number = Date.now()): KlyuchevskayaStatus {
  const kRow = findKlyuchevskoy(input?.kvert);
  const code = kRow ? toCodeColor(kRow.acc) : 'green';
  const observedDate =
    (kRow?.observed_at ? volcanoObservationDate(kRow.observed_at) : null) ?? KLYUCHEVSKAYA_FALLBACK_OBSERVED;
  const polledAtIso = input?.kvert ? latestSnapshotIso(...input.kvert.map((r) => r.polled_at)) : null;
  const polledAtLabel = formatKamchatkaPollStamp(polledAtIso);
  const dateModified = polledAtIso ?? KLYUCHEVSKAYA_FALLBACK_DATE;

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
    codeWord: codeWordRu(code),
    observedDate,
    hasLiveKvert: kRow !== null,
    polledAtIso,
    polledAtLabel,
    dateModified,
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
    priceLabel: '320 000 ₽',
  },
  {
    slug: 'volcanoesland-treking-podnozhie-klyuchevskoy',
    href: '/catalog/tours/volcanoesland-treking-podnozhie-klyuchevskoy',
    title: 'Трекинг к подножию вулкана Ключевская Сопка',
    operatorName: 'Край Вулканов',
    daysLabel: '14 дней',
    difficultyLabel: 'Сложный',
    seasonLabel: '1 мая — 1 окт 2027',
    priceLabel: '180 000 ₽',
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

function formatRubles(priceRaw: string | null | undefined): string | null {
  const n = Number(priceRaw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
}

/**
 * Берём живые поля из каталога (если БД ответила), иначе — проверенные
 * каталожные факты. Размер группы и слово «бесплатно» не выводятся.
 */
export function resolveKlyuchevskayaTours(liveTours: LandingBlockTour[] | null): KlyuchevskayaTourCard[] {
  const bySlug = new Map((liveTours ?? []).filter((t) => t.slug).map((t) => [t.slug!, t]));
  return KLYUCHEVSKAYA_TOUR_DEFAULTS.map((def) => {
    const live = bySlug.get(def.slug);
    if (!live) return def;
    return {
      slug: def.slug,
      href: def.href,
      title: live.title || def.title,
      operatorName: live.operator_name || def.operatorName,
      daysLabel: formatDaysRu(live.duration_hours) ?? def.daysLabel,
      difficultyLabel: formatDifficultyRu(live.difficulty) ?? def.difficultyLabel,
      seasonLabel: formatSeasonRangeRu(live.season_start, live.season_end) ?? def.seasonLabel,
      priceLabel: formatRubles(live.base_price) ?? def.priceLabel,
    };
  });
}
