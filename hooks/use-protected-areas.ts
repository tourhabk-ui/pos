'use client';
/**
 * Границы охраняемых территорий для карты (#5038). Файл один на край, лежит в
 * прекэше воркера. Не прочитался — `failed`, и меню «Слои» говорит об этом:
 * карта без границ не должна читаться как «заповедников здесь нет» (§4.0).
 */
import { useEffect, useState } from 'react';
import { PROTECTED_AREAS_URL, isProtectedAreas, type ProtectedAreasData } from '@/lib/map/protected-areas';

export interface ProtectedAreasState { data: ProtectedAreasData | null; failed: boolean }

export function useProtectedAreas(enabled: boolean): ProtectedAreasState {
  const [state, setState] = useState<ProtectedAreasState>({ data: null, failed: false });
  const loaded = state.data !== null;
  useEffect(() => {
    if (!enabled || loaded) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(PROTECTED_AREAS_URL);
        const body: unknown = res.ok ? await res.json() : null;
        if (!isProtectedAreas(body)) throw new Error(`ответ ${res.status} — не границы`);
        if (!cancelled) setState({ data: body, failed: false });
      } catch (err) {
        console.error('[карта] границы территорий не прочитаны:', err instanceof Error ? err.message : String(err));
        if (!cancelled) setState({ data: null, failed: true });
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, loaded]);
  return state;
}
