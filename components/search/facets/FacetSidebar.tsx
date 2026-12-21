'use client';

import type { ReactNode } from 'react';
import type { FacetEvaluation, FacetSpec, FacetState } from '@/lib/search/facets';
import { FacetSections, type PriceChipDef } from '@/components/search/facets/FacetSections';

interface FacetSidebarProps<T> {
  id?: string;
  specs: readonly FacetSpec<T>[];
  state: FacetState;
  evaluation: FacetEvaluation<T>;
  onChange: (next: FacetState) => void;
  onReset: () => void;
  priceChips?: readonly PriceChipDef[];
  /** Компактная верхняя карточка (например «Кто и как едет»). */
  topSlot?: ReactNode;
}

/**
 * Десктопная левая колонка фильтров (288 px, всегда открыта рядом с карточками на lg+).
 * Общий компонент UI-кита для /catalog, /places, /routes, /fish и /search.
 */
export function FacetSidebar<T>({
  id = 'catalog-facets-sidebar',
  specs,
  state,
  evaluation,
  onChange,
  onReset,
  priceChips,
  topSlot,
}: FacetSidebarProps<T>) {
  return (
    <aside
      id={id}
      tabIndex={-1}
      aria-label="Фильтры подбора"
      className="hidden lg:block w-[288px] shrink-0 outline-none"
    >
      <div className="sticky top-[72px] max-h-[calc(100dvh-88px)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
          <span className="text-[15px] font-bold text-[var(--text-primary)]">
            Фильтры{evaluation.activeCount > 0 ? ` · ${evaluation.activeCount}` : ''}
          </span>
          {evaluation.activeCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="text-xs font-medium text-[var(--accent)] hover:underline min-h-[32px] px-1"
            >
              Сбросить всё
            </button>
          )}
        </div>
        {topSlot && <div className="mt-2.5">{topSlot}</div>}
        <div className="mt-2">
          <FacetSections
            specs={specs}
            state={state}
            evaluation={evaluation}
            onChange={onChange}
            priceChips={priceChips}
            variant="sidebar"
          />
        </div>
      </div>
    </aside>
  );
}
