/**
 * «Похожие туры» на карточке тура (слово владельца 07.12 «Да, делаем «Похожие
 * туры» … как у Эскиза»; разбор Эскиза 07.12) — чистый отбор, без базы.
 *
 * Зачем: карточка тура не ссылалась ни на один другой тур — тупик для
 * обходчика и для человека (проверка Сыщика 06.12). Блок даёт четыре обычные
 * ссылки на близкие туры.
 *
 * Правило (детерминированное, без модели):
 *   - кандидаты — туры витрины (`publicTourSql` в загрузчике), кроме самого тура;
 *     сезон не закончен: `catalogAvailability` ≠ `season_over` (как на витрине:
 *     дат нет, и поездка уже не вмещается в сезон; есть открытая дата —
 *     не отбрасываем, даже если дата конца сезона уже позади);
 *   - совпадение по убыванию: то же главное место (записанная связь
 *     `main_place_id`, не по имени и не по координатам) → тот же маршрут
 *     (`route_id`) → тот же вид активности (канонический ключ);
 *     ничего не совпало — не кандидат;
 *   - внутри уровня — пересечение записанного сезона с сезоном тура;
 *   - затем стабильно по id: туристу и роботу одни и те же ссылки, жребия дня
 *     здесь нет (решение владельца 07.12 по рекомендации Эскиза);
 *   - не больше двух туров одного оператора;
 *   - всего четыре; меньше двух — блока нет.
 * Цена, места и размер группы в отбор и в вывод не входят.
 *
 * Не путать с `lib/tours/similar-tours.ts`: тот — поиск дублей для модерации
 * (по названию и цене), туристу не показывается.
 */
import { canonicalActivity } from '@/lib/tours/labels';
import { catalogAvailability } from '@/lib/tours/catalog-availability';

export const RELATED_LIMIT = 4;
export const RELATED_PER_OPERATOR = 2;
export const RELATED_MIN = 2;

export interface RelatedCandidate {
  id: string;
  slug: string | null;
  title: string;
  partnerId: string | null;
  operatorName: string | null;
  activityType: string | null;
  mainPlaceId: string | null;
  routeId: string | null;
  seasonStart: string | null;
  seasonEnd: string | null;
  durationType?: string | null;
  multiDayCount?: number | null;
  durationHours?: string | number | null;
  /** Есть хотя бы одна свободная дата; без поля — как «не знаю» у витрины. */
  hasAvailability?: boolean | null;
}

/** Тур карточки. Сезон драйвер может отдать датой (`DATE` без ::text). */
export interface RelatedProbe {
  id: string;
  activityType: string | null;
  mainPlaceId: string | null;
  routeId: string | null;
  seasonStart: string | Date | null;
  seasonEnd: string | Date | null;
}

const norm = (v: string | null | undefined): string => (v ?? '').trim();

/** Уровень совпадения: 3 — место, 2 — маршрут, 1 — вид, 0 — не похож. */
export function relatedTier(probe: RelatedProbe, c: RelatedCandidate): number {
  const place = norm(probe.mainPlaceId);
  if (place && norm(c.mainPlaceId) === place) return 3;
  const route = norm(probe.routeId);
  if (route && norm(c.routeId) === route) return 2;
  const act = norm(probe.activityType);
  if (act && norm(c.activityType) && canonicalActivity(norm(c.activityType)) === canonicalActivity(act)) return 1;
  return 0;
}

function day(v: string | Date | null | undefined): number | null {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    // DATE из драйвера — полночь по часам сервера; берём календарный день.
    return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  }
  const s = norm(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(t) ? null : t;
}

/** 1 — записанные сезоны обоих туров пересекаются; 0 — нет или сезон не записан. */
export function seasonOverlap(probe: Pick<RelatedProbe, 'seasonStart' | 'seasonEnd'>, c: Pick<RelatedCandidate, 'seasonStart' | 'seasonEnd'>): number {
  const a0 = day(probe.seasonStart), a1 = day(probe.seasonEnd);
  const b0 = day(c.seasonStart), b1 = day(c.seasonEnd);
  if (a0 == null || a1 == null || b0 == null || b1 == null) return 0;
  return a0 <= b1 && b0 <= a1 ? 1 : 0;
}

/** Стабильный порядок id: числа — по величине, остальное — строкой. */
function compareId(a: string, b: string): number {
  const na = /^\d+$/.test(a) ? Number(a) : NaN;
  const nb = /^\d+$/.test(b) ? Number(b) : NaN;
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

function hours(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Сезон кандидата уже не вмещает поездку — то же правило, что у карточки каталога. */
export function relatedSeasonOver(c: RelatedCandidate, now: Date = new Date()): boolean {
  return catalogAvailability({
    has_availability: c.hasAvailability,
    season_start: c.seasonStart,
    season_end: c.seasonEnd,
    duration_type: c.durationType ?? null,
    multi_day_count: c.multiDayCount ?? null,
    duration_hours: hours(c.durationHours),
  }, now) === 'season_over';
}

/** Отбор «Похожих туров». Меньше `RELATED_MIN` — пустой массив (блока нет). */
export function pickRelatedTours<T extends RelatedCandidate>(probe: RelatedProbe, candidates: readonly T[], now: Date = new Date()): T[] {
  const self = norm(probe.id);
  const scored = candidates
    .filter((c) => norm(c.id) !== self && !relatedSeasonOver(c, now))
    .map((c) => ({ c, tier: relatedTier(probe, c), season: seasonOverlap(probe, c) }))
    .filter((x) => x.tier > 0)
    .sort((x, y) => (y.tier - x.tier) || (y.season - x.season) || compareId(norm(x.c.id), norm(y.c.id)));
  const perOperator = new Map<string, number>();
  const out: T[] = [];
  for (const { c } of scored) {
    const op = norm(c.partnerId) || `tour:${norm(c.id)}`;
    const n = perOperator.get(op) ?? 0;
    if (n >= RELATED_PER_OPERATOR) continue;
    perOperator.set(op, n + 1);
    out.push(c);
    if (out.length >= RELATED_LIMIT) break;
  }
  return out.length >= RELATED_MIN ? out : [];
}
