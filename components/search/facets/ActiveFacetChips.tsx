'use client';

import { X } from 'lucide-react';
import type { ActiveChip } from '@/lib/search/facets';

interface ActiveFacetChipsProps {
  chips: readonly ActiveChip[];
  onRemove: (chip: ActiveChip) => void;
  onResetAll: () => void;
}

export function ActiveFacetChips({ chips, onRemove, onResetAll }: ActiveFacetChipsProps) {
  if (chips.length === 0) return null;

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 mb-3"
      role="region"
      aria-label="Активные фильтры"
      data-active-facet-chips=""
    >
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          onClick={() => onRemove(chip)}
          aria-label={`Убрать фильтр: ${chip.label}`}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <span>{chip.label}</span>
          <X size={16} aria-hidden className="text-[var(--text-secondary)]" />
        </button>
      ))}
      <button
        type="button"
        onClick={onResetAll}
        className="min-h-[44px] px-2 text-sm font-medium text-[var(--accent)] underline underline-offset-2 hover:text-[var(--accent-hover)]"
      >
        Сбросить
      </button>
    </div>
  );
}
