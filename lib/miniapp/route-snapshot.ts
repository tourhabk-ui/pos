/**
 * Лёгкий офлайн-снимок маршрута в localStorage для /m/route/[id] и /m/offline (P2).
 *
 * Строго БЕЗ персональных данных: хранятся только публичные поля маршрута и
 * его вердикта (id, slug, название, километраж, статус/причина, закрытия,
 * координаты старта и время обновления). Любые лишние поля отбрасываются
 * явным белым списком.
 */
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const ROUTE_SNAPSHOTS_KEY = 'vedar:miniapp:route-snapshots:v1';
export const ROUTE_SNAPSHOTS_MAX = 5;

export interface PublicRouteClosure {
  place: string;
  reason: string | null;
}

export interface PublicRouteSnapshot {
  id: string;
  slug: string | null;
  title: string;
  distanceKm: number | null;
  verdictStatus: 'go' | 'caution' | 'no';
  verdictCode: string;
  verdictTitle: string;
  verdictReason: string;
  closures: PublicRouteClosure[];
  startLat: number | null;
  startLng: number | null;
  checkedAt: number | null;
  savedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (err) {
    logSwallowedFailure('miniapp/route-snapshot', 'localStorage недоступен', err);
    return null;
  }
}

function isStatus(v: unknown): v is PublicRouteSnapshot['verdictStatus'] {
  return v === 'go' || v === 'caution' || v === 'no';
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Явный белый список публичных полей — чужие или ПД-поля не проходят. */
function sanitizeSnapshot(raw: unknown): PublicRouteSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.id)) return null;
  if (typeof r.title !== 'string' || !r.title.trim()) return null;
  if (!isStatus(r.verdictStatus)) return null;
  if (typeof r.verdictCode !== 'string' || typeof r.verdictTitle !== 'string' || typeof r.verdictReason !== 'string') return null;
  const savedAt = finiteOrNull(r.savedAt);
  if (savedAt === null) return null;
  const closures: PublicRouteClosure[] = Array.isArray(r.closures)
    ? r.closures
        .filter((c): c is { place: string; reason?: unknown } => Boolean(c && typeof c === 'object' && typeof (c as { place?: unknown }).place === 'string'))
        .slice(0, 10)
        .map((c) => ({
          place: c.place.slice(0, 160),
          reason: typeof c.reason === 'string' && c.reason.trim() ? c.reason.slice(0, 240) : null,
        }))
    : [];
  return {
    id: r.id,
    slug: typeof r.slug === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(r.slug) ? r.slug : null,
    title: r.title.slice(0, 200),
    distanceKm: finiteOrNull(r.distanceKm),
    verdictStatus: r.verdictStatus,
    verdictCode: r.verdictCode.slice(0, 64),
    verdictTitle: r.verdictTitle.slice(0, 120),
    verdictReason: r.verdictReason.slice(0, 400),
    closures,
    startLat: finiteOrNull(r.startLat),
    startLng: finiteOrNull(r.startLng),
    checkedAt: finiteOrNull(r.checkedAt),
    savedAt,
  };
}

export function loadPublicRouteSnapshots(storage: StorageLike | null = defaultStorage()): PublicRouteSnapshot[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(ROUTE_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeSnapshot)
      .filter((x): x is PublicRouteSnapshot => x !== null)
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, ROUTE_SNAPSHOTS_MAX);
  } catch (err) {
    logSwallowedFailure('miniapp/route-snapshot', 'не удалось прочитать снимки маршрутов', err);
    return [];
  }
}

export function savePublicRouteSnapshot(
  snapshot: PublicRouteSnapshot,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  const clean = sanitizeSnapshot(snapshot);
  if (!clean) return false;
  try {
    const prev = loadPublicRouteSnapshots(storage).filter((s) => s.id !== clean.id);
    const next = [clean, ...prev].slice(0, ROUTE_SNAPSHOTS_MAX);
    storage.setItem(ROUTE_SNAPSHOTS_KEY, JSON.stringify(next));
    return true;
  } catch (err) {
    logSwallowedFailure('miniapp/route-snapshot', 'не удалось сохранить снимок маршрута', err);
    return false;
  }
}
