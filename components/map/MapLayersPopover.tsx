'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useOverlayEscape } from '@/hooks/use-modal-dialog';
import { Check } from 'lucide-react';
import {
  BASE_LAYER_OPTIONS,
  OVERLAY_OPTIONS,
  type MapBaseLayer,
  type MapOverlaysState,
} from '@/lib/map/map-layers';
import { AREAS_GAPS_RU } from '@/lib/map/protected-areas';

export interface MapLayersPopoverProps {
  open: boolean;
  onClose: () => void;
  baseLayer: MapBaseLayer;
  onBaseLayerChange: (base: MapBaseLayer) => void;
  overlays: MapOverlaysState;
  onToggleOverlay: (key: keyof MapOverlaysState) => void;
  satelliteNotice?: string | null;
  quakeCount?: number;
  closuresCount?: number;
  /** Границы территорий не прочитались: пустая карта без них не значит «заповедников нет». */
  areasFailed?: boolean;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}

/**
 * Единый поповер «Слои» для /map v2 (PR 3).
 *
 * - Основа (один вариант): Схема / Рельеф / Спутник.
 * - Поверх карты (переключатели): Закрытия / Землетрясения / Топ-16 МЧС / Заповедники и парки.
 * - На 390 px не перекрывает SOS · 112 и полосу безопасности (max-height + скролл).
 * - Все кнопки не ниже 44 px, закрывается по Escape и клику снаружи.
 */
export function MapLayersPopover({
  open,
  onClose,
  baseLayer,
  onBaseLayerChange,
  overlays,
  onToggleOverlay,
  satelliteNotice,
  quakeCount,
  closuresCount,
  areasFailed = false,
  triggerRef,
}: MapLayersPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const handleEscape = useCallback(() => {
    onClose();
    triggerRef?.current?.focus();
  }, [onClose, triggerRef]);

  useOverlayEscape(open, handleEscape);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Слои карты"
      data-testid="map-layers-popover"
      className="pointer-events-auto mb-1 w-[264px] sm:w-[280px] max-w-[calc(100vw-24px)] max-h-[max(160px,calc(100dvh-340px))] [@media(max-height:700px)]:max-lg:max-h-[max(160px,calc(100dvh-268px))] lg:max-h-[max(180px,calc(100dvh-430px))] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-3.5 shadow-xl text-[var(--text-primary)]"
    >
      <div className="text-[15px] font-bold leading-tight mb-2.5">Слои</div>

      <div role="radiogroup" aria-label="Основа карты">
        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1">
          Основа
        </div>
        <div className="space-y-0.5">
          {BASE_LAYER_OPTIONS.map((opt) => {
            const active = baseLayer === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`map-base-${opt.id}`}
                onClick={() => onBaseLayerChange(opt.id)}
                className="w-full min-h-[44px] px-2 -mx-2 rounded-xl flex items-center gap-3 text-left text-[15px] font-medium hover:bg-[var(--bg-hover)] transition-colors"
              >
                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    active
                      ? 'border-[var(--accent)]'
                      : 'border-[var(--text-muted)]'
                  }`}
                >
                  {active && (
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent)]" />
                  )}
                </span>
                <span className={active ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-primary)]'}>
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {satelliteNotice && (
        <p
          role="status"
          data-testid="map-satellite-notice"
          className="mt-2 rounded-lg border border-[var(--warning)] bg-[var(--bg-primary)] px-2.5 py-2 text-xs leading-snug text-[var(--text-primary)]"
        >
          {satelliteNotice}
        </p>
      )}

      <div className="my-2.5 border-t border-[var(--border)]" />

      <div role="group" aria-label="Поверх карты">
        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1">
          Поверх карты
        </div>
        <div className="space-y-0.5">
          {OVERLAY_OPTIONS.map((opt) => {
            const checked = overlays[opt.id];
            const badge =
              opt.id === 'earthquakes' && typeof quakeCount === 'number' && quakeCount > 0
                ? quakeCount
                : opt.id === 'mchsClosures' && typeof closuresCount === 'number' && closuresCount > 0
                  ? closuresCount
                  : null;
            return (
              <button
                key={opt.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                data-testid={`map-overlay-${opt.id}`}
                onClick={() => onToggleOverlay(opt.id)}
                className="w-full min-h-[44px] px-2 -mx-2 rounded-xl flex items-center justify-between gap-2 text-left text-[15px] font-medium hover:bg-[var(--bg-hover)] transition-colors"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                      checked
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                        : 'border-[var(--text-muted)] bg-transparent'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </span>
                  <span className="truncate">{opt.label}</span>
                </span>
                {badge !== null && (
                  <span className="text-xs font-semibold tabular-nums text-[var(--text-muted)] shrink-0">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!areasFailed && overlays.protectedAreas && (
          <p className="mt-1 text-xs leading-snug text-[var(--text-muted)]">{AREAS_GAPS_RU}</p>
        )}
        {areasFailed && overlays.protectedAreas && (
          <p role="status" className="mt-2 rounded-lg border border-[var(--warning)] bg-[var(--bg-primary)] px-2.5 py-2 text-xs leading-snug text-[var(--text-primary)]">
            Границы заповедников и парков не загрузились.
          </p>
        )}
      </div>
    </div>
  );
}
