'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useOverlayEscape } from '@/hooks/use-modal-dialog';
import type { FacetEvaluation, FacetSpec, FacetState } from '@/lib/search/facets';
import { FacetSections, type PriceChipDef } from '@/components/search/facets/FacetSections';

interface FacetDrawerProps<T> {
  open: boolean;
  onClose: () => void;
  specs: readonly FacetSpec<T>[];
  state: FacetState;
  evaluation: FacetEvaluation<T>;
  onChange: (next: FacetState) => void;
  onReset: () => void;
  priceChips?: readonly PriceChipDef[];
  /** Подпись главной кнопки внизу, например «Показать 11 туров». */
  applyLabel: string;
  /** Компактная верхняя карточка (например «Кто и как едет»). */
  topSlot?: ReactNode;
}

/**
 * Полноэкранная мобильная шторка фильтров (390 px, скрыта на lg+).
 * Живой расчёт счётчиков и «Показать N …» на клиенте <1 мс.
 */
export function FacetDrawer<T>({
  open,
  onClose,
  specs,
  state,
  evaluation,
  onChange,
  onReset,
  priceChips,
  applyLabel,
  topSlot,
}: FacetDrawerProps<T>) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useOverlayEscape(open, onClose, rootRef);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      ref={rootRef}
      id="catalog-filters"
      role="dialog"
      aria-modal="true"
      aria-label="Все фильтры"
      data-facet-drawer="open"
      className="fixed inset-0 z-[120] flex flex-col bg-[var(--bg-primary)] lg:hidden"
    >
      {/* Шапка шторки */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-card)] px-4 py-2.5 shrink-0">
        <h2 className="text-base font-bold text-[var(--text-primary)]">Все фильтры</h2>
        <div className="flex items-center gap-1">
          {evaluation.activeCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="min-h-[44px] px-2.5 text-sm font-medium text-[var(--accent)] hover:underline"
            >
              Сбросить ({evaluation.activeCount})
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть фильтры"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-full text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Тело с аккордеонами */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {topSlot && <div className="mb-2.5">{topSlot}</div>}
        <FacetSections
          specs={specs}
          state={state}
          evaluation={evaluation}
          onChange={onChange}
          priceChips={priceChips}
          variant="drawer"
        />
      </div>

      {/* Липкий футер с живой кнопкой «Показать N туров» */}
      <div className="flex items-center gap-2.5 border-t border-[var(--border)] bg-[var(--bg-card)] px-4 py-3 shrink-0 pb-[calc(12px+env(safe-area-inset-bottom,0px))]">
        <button
          type="button"
          onClick={onReset}
          className="min-h-[48px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          Сбросить
        </button>
        <button
          type="button"
          onClick={onClose}
          data-facet-apply=""
          className="flex-1 min-h-[48px] rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-4 text-sm font-semibold text-[var(--on-accent)] transition-colors"
        >
          {applyLabel}
        </button>
      </div>
    </div>
  );
}
