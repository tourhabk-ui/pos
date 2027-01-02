'use client';
/**
 * Строка экрана «На маршруте»: человек стоит внутри заповедника или парка, и
 * туда нужно разрешение (#5038). Спокойная и без звука: это правило места, а
 * не опасность. Границы — те же, что на карте, и читаются из памяти телефона.
 *
 * Молчит, когда сказать нечего: положение неизвестно или слишком грубое,
 * границы не прочитались, человек вне нанесённых территорий. «Разрешение не
 * нужно» она не говорит никогда: на слое отмечены не все территории.
 */
import { useMemo } from 'react';
import { Trees } from 'lucide-react';
import { useProtectedAreas } from '@/hooks/use-protected-areas';
import { protectedAreaAt } from '@/lib/map/protected-areas';

/** Грубее этого положение не говорит, по какую сторону границы человек. */
const MAX_ACCURACY_M = 1000;

export function ProtectedAreaHere({ at }: { at: { lat: number; lng: number; accuracyM: number | null } | null }) {
  const sure = at !== null && at.accuracyM !== null && at.accuracyM <= MAX_ACCURACY_M;
  const { data } = useProtectedAreas(sure);
  const lat = sure ? at.lat : null;
  const lng = sure ? at.lng : null;
  const area = useMemo(
    () => (data && lat !== null && lng !== null ? protectedAreaAt(data, lng, lat) : null),
    [data, lat, lng],
  );
  if (!area) return null;
  return (
    <div data-field-protected-area className="w-full rounded-lg px-3.5 py-2.5 flex items-start gap-2.5"
      style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
      <Trees className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--success)' }} aria-hidden="true" />
      <div className="min-w-0 text-sm" style={{ color: 'var(--text-primary)' }}>
        <p className="font-semibold">Вы на территории: {area.title}</p>
        <p>{area.visit}</p>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Граница примерная, по OpenStreetMap.</p>
      </div>
    </div>
  );
}
