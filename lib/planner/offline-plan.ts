/**
 * lib/planner/offline-plan.ts — офлайн-копия активного плана в localStorage
 * (Планер Ведара 2.0, этап 2).
 *
 * Позволяет открыть собранный маршрут на Камчатке без связи:
 *  - автосохранение активного плана на /planner;
 *  - автосохранение открытой поездки в /hub/tourist/trips/[id];
 *  - восстановление в один тап при возврате без сети.
 */
import type { BudgetTier, DayPlan, TripWarning } from '@/app/planner/planner-types';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const OFFLINE_PLAN_KEY = 'vedar_planner_offline_v1';
export const OFFLINE_TRIP_PREFIX = 'vedar_trip_offline_v1:';

export interface OfflinePlanSnapshot {
  version: 1;
  savedAt: string;
  tripId: string | null;
  title: string;
  arrival: string;
  departure: string;
  adults: number;
  childAges: number[];
  budgetTier: BudgetTier;
  days: DayPlan[];
  warnings: TripWarning[];
}

export function serializeOfflinePlan(snapshot: OfflinePlanSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseOfflinePlan(raw: string | null | undefined): OfflinePlanSnapshot | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OfflinePlanSnapshot> | null;
    if (!parsed || parsed.version !== 1) return null;
    if (!Array.isArray(parsed.days) || parsed.days.length === 0) return null;
    if (typeof parsed.savedAt !== 'string') return null;
    const validDays = parsed.days.every(
      (d) => d && typeof d === 'object' && typeof d.day === 'number' && typeof d.title === 'string',
    );
    if (!validDays) return null;
    return {
      version: 1,
      savedAt: parsed.savedAt,
      tripId: typeof parsed.tripId === 'string' ? parsed.tripId : null,
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : 'Маршрут по Камчатке',
      arrival: typeof parsed.arrival === 'string' ? parsed.arrival : '',
      departure: typeof parsed.departure === 'string' ? parsed.departure : '',
      adults: typeof parsed.adults === 'number' && parsed.adults >= 1 ? parsed.adults : 2,
      childAges: Array.isArray(parsed.childAges) ? parsed.childAges.filter((a) => typeof a === 'number') : [],
      budgetTier: parsed.budgetTier === 'economy' || parsed.budgetTier === 'premium' ? parsed.budgetTier : 'comfort',
      days: parsed.days,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
    };
  } catch {
    return null;
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveOfflinePlan(snapshot: OfflinePlanSnapshot, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(OFFLINE_PLAN_KEY, serializeOfflinePlan(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function loadOfflinePlan(storage: StorageLike | null = defaultStorage()): OfflinePlanSnapshot | null {
  if (!storage) return null;
  try {
    return parseOfflinePlan(storage.getItem(OFFLINE_PLAN_KEY));
  } catch {
    return null;
  }
}

export function clearOfflinePlan(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(OFFLINE_PLAN_KEY);
  } catch (err) {
    logSwallowedFailure('planner-offline', 'стирание офлайн-копии плана', err);
  }
}

export function saveOfflineTripCopy(
  tripId: string,
  payload: { id: string; title: string; arrival_date: string | null; departure_date: string | null; days: unknown[]; savedAt: string },
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage || !tripId) return false;
  try {
    storage.setItem(`${OFFLINE_TRIP_PREFIX}${tripId}`, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}
