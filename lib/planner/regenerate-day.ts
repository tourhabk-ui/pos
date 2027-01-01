/**
 * lib/planner/regenerate-day.ts — «Пересобрать 1 день» (Планер Ведара 2.0, этап 2).
 *
 * Подменяет один день плана на следующую подходящую альтернативу (проверенный тур
 * или самостоятельное место из базы, которых ещё нет в поездке), без ломки
 * остальных дней. Повторное нажатие перебирает варианты по кругу; отмена
 * возвращает исходный день. Чистый модуль без сетевых вызовов.
 */
import { dayWithOption, isMultiDayTourDay, type CompareDay, type DayOption } from './day-options';
import type { SelfPlace } from './self-place-day';
import { normalizeActivity } from './constants';

export type RegenerateCandidate =
  | { kind: 'tour'; id: string; label: string; option: DayOption }
  | { kind: 'place'; id: string; label: string; place: SelfPlace };

export type RegenerateEligibility =
  | { ok: true }
  | { ok: false; reason: string };

const LOCKED_TYPES = new Set(['arrival', 'departure']);

function normText(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/** Можно ли пересобрать один день без разрыва поездки. */
export function canRegenerateDay<T extends CompareDay>(days: readonly T[], day: T): RegenerateEligibility {
  if (LOCKED_TYPES.has(day.type)) {
    return { ok: false, reason: 'День прилёта или вылета не пересобирается автоматически' };
  }
  if (isMultiDayTourDay(days, day)) {
    return { ok: false, reason: 'Многодневный тур заменяется целиком, чтобы не разорвать маршрут' };
  }
  return { ok: true };
}

/**
 * Собирает упорядоченный пул кандидатов для замены одного дня:
 *  1) проверенные туры в той же зоне (не использованные в других днях и не текущий тур);
 *  2) проверенные туры в других зонах;
 *  3) самостоятельные места из базы Ведара, которых ещё нет в плане.
 */
export function buildRegeneratePool<T extends CompareDay>(
  day: T,
  allDays: readonly T[],
  tourOptions: readonly DayOption[],
  selfPlaces: readonly SelfPlace[],
): RegenerateCandidate[] {
  const usedTourIds = new Set<string>();
  const usedHrefs = new Set<string>();
  const usedTitles = new Set<string>();

  for (const d of allDays) {
    if (d.realTour?.tourId) usedTourIds.add(d.realTour.tourId);
    if (d.placeHref) usedHrefs.add(d.placeHref.trim());
    const t = normText(d.title);
    if (t) usedTitles.add(t);
  }

  const sameZoneTours: RegenerateCandidate[] = [];
  const otherZoneTours: RegenerateCandidate[] = [];
  const seenTourIds = new Set<string>();

  for (const opt of tourOptions) {
    if (!opt.id || usedTourIds.has(opt.id) || seenTourIds.has(opt.id)) continue;
    seenTourIds.add(opt.id);
    const candidate: RegenerateCandidate = {
      kind: 'tour',
      id: `tour:${opt.id}`,
      label: opt.title,
      option: opt,
    };
    if (opt.otherZone) otherZoneTours.push(candidate);
    else sameZoneTours.push(candidate);
  }

  const placeCandidates: RegenerateCandidate[] = [];
  const seenPlaceHrefs = new Set<string>();

  for (const place of selfPlaces) {
    const href = place.href.trim();
    const titleNorm = normText(place.name);
    if (!href || !titleNorm) continue;
    if (usedHrefs.has(href) || usedTitles.has(titleNorm) || seenPlaceHrefs.has(href)) continue;
    seenPlaceHrefs.add(href);
    placeCandidates.push({
      kind: 'place',
      id: `place:${href}`,
      label: place.name,
      place,
    });
  }

  return [...sameZoneTours, ...otherZoneTours, ...placeCandidates];
}

export interface PickCandidateResult {
  candidate: RegenerateCandidate | null;
  nextSeenIds: string[];
  cycled: boolean;
}

/**
 * Выбирает следующего кандидата, ещё не показанного пользователю.
 * Когда пул исчерпан — начинает новый круг с первого варианта (`cycled: true`).
 */
export function pickNextCandidate(
  pool: readonly RegenerateCandidate[],
  seenIds: readonly string[],
): PickCandidateResult {
  if (pool.length === 0) {
    return { candidate: null, nextSeenIds: [...seenIds], cycled: false };
  }
  const seen = new Set(seenIds);
  const unseen = pool.find((c) => !seen.has(c.id));
  if (unseen) {
    return { candidate: unseen, nextSeenIds: [...seenIds, unseen.id], cycled: false };
  }
  const first = pool[0]!;
  return { candidate: first, nextSeenIds: [first.id], cycled: true };
}

/** Применяет выбранного кандидата к дню, не меняя номер дня и остальные дни плана. */
export function applyRegenerateCandidate<T extends CompareDay>(
  day: T,
  candidate: RegenerateCandidate,
  opts: { people: number; youngestChild?: number | null },
): T {
  if (candidate.kind === 'tour') {
    const applied = dayWithOption(day, candidate.option, opts.people, opts.youngestChild ?? null);
    return { ...applied, type: 'activity' };
  }

  const p = candidate.place;
  const next = { ...day } as T;
  delete next.realTour;
  delete next.realPrice;
  delete next.priceMissing;
  delete next.availability;
  delete next.availabilityCheckedAt;
  delete next.availableDate;
  delete next.slotsRemaining;
  delete next.vedarSeats;
  delete next.capacityWarning;
  delete next.routeId;

  next.type = 'activity';
  next.title = p.name;
  next.description = 'Самостоятельная прогулка без гида из базы Ведара. Вход и транспорт — по месту, без предварительной брони.';
  next.activityType = normalizeActivity(p.type || 'city');
  next.activityMode = 'self';
  next.placeHref = p.href;
  next.coords = [p.lat, p.lng];
  delete next.pointUnknown;
  delete next.weatherPoint;
  next.priceFrom = 0;
  next.priceTo = 0;
  next.dayWarnings = [];
  return next;
}
