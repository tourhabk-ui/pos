'use client';

import type { FacetState } from '@/lib/search/facets';
import type { QuickPreset } from '@/lib/search/catalog-facets';

interface QuickPresetStripProps {
  presets: readonly QuickPreset[];
  state: FacetState;
  onChange: (next: FacetState) => void;
}

export function QuickPresetStrip({ presets, state, onChange }: QuickPresetStripProps) {
  return (
    <div
      className="relative flex items-center gap-2 overflow-x-auto max-w-full pb-1 mb-3 scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0"
      role="group"
      aria-label="Быстрый подбор"
      data-quick-presets=""
    >
      {presets.map((preset) => {
        const active = preset.isActive(state);
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(preset.toggle(state))}
            className={`shrink-0 min-h-[38px] rounded-full border px-3.5 text-sm font-medium transition-colors whitespace-nowrap ${
              active
                ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {preset.label}
          </button>
        );
      })}
    </div>
  );
}
