'use client';

/** «С турами» в панелях фильтров карты: сужает и список, и точки (#4941). */
export function MapToursToggle({ on, count, onChange }: { on: boolean; count: number; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`w-full min-h-[44px] px-3 rounded-lg border text-xs font-semibold tabular-nums transition-colors ${
        on
          ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
          : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      {`С турами · ${count}`}
    </button>
  );
}
