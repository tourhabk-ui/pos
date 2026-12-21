'use client';

import { useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import type { FacetEvaluation, FacetSpec, FacetState } from '@/lib/search/facets';
import {
  toggleBooleanValue,
  toggleExcludeValue,
  toggleMultiValue,
  toggleSingleValue,
} from '@/lib/search/facets';

export interface PriceChipDef {
  label: string;
  max: number;
}

interface FacetSectionsProps<T> {
  specs: readonly FacetSpec<T>[];
  state: FacetState;
  evaluation: FacetEvaluation<T>;
  onChange: (next: FacetState) => void;
  priceChips?: readonly PriceChipDef[];
  /** 'sidebar' — разделители внутри одной карточки; 'drawer' — отдельные белые карточки-аккордеоны. */
  variant: 'sidebar' | 'drawer';
}

export function FacetSections<T>({
  specs,
  state,
  evaluation,
  onChange,
  priceChips = [],
  variant,
}: FacetSectionsProps<T>) {
  const [openMap, setOpenMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const s of specs) initial[s.id] = s.defaultOpen ?? true;
    return initial;
  });

  const toggleSection = (id: string) => {
    setOpenMap((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  // Группируем boolean has_availability внутрь секции month («Сезон и даты»),
  // если оба присутствуют в specs — как в утверждённом макете.
  const hasMonthSpec = specs.some((s) => s.id === 'month');
  const availabilitySpec = specs.find((s) => s.id === 'has_availability');

  const sectionShell =
    variant === 'drawer'
      ? 'rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-3'
      : 'border-b border-[var(--border)] py-3.5 last:border-b-0 first:pt-1';

  return (
    <div className={variant === 'drawer' ? 'space-y-2.5' : ''}>
      {specs.map((spec) => {
        if (spec.hiddenInSections) return null;
        if (spec.id === 'has_availability' && hasMonthSpec) return null;

        const isOpen = openMap[spec.id] ?? true;
        const options = evaluation.resolvedOptions[spec.id] ?? [];

        // Краткая сводка в свёрнутом состоянии
        let collapsedHint = '';
        if (!isOpen) {
          if (spec.id === 'difficulty') collapsedHint = 'Лёгкий · Средний · Сложный';
          else if (spec.id === 'operator') collapsedHint = `${options.length} операторов`;
          else if (spec.id === 'exclude') collapsedHint = options.map((o) => o.label).join(' · ');
        }

        return (
          <section key={spec.id} className={sectionShell} data-facet-section={spec.id}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggleSection(spec.id)}
              className="flex w-full items-center justify-between gap-2 text-left min-h-[32px]"
            >
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                {spec.label}
              </span>
              <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                {isOpen && spec.kind === 'multi' && (spec.id === 'location_type' || spec.id === 'activity_type') && (
                  <span className="text-[11px] text-[var(--text-secondary)]">мультивыбор</span>
                )}
                {!isOpen && collapsedHint && (
                  <span className="truncate max-w-[165px] text-[11px] text-[var(--text-secondary)]">
                    {collapsedHint}
                  </span>
                )}
                <ChevronDown
                  size={16}
                  aria-hidden
                  className={`shrink-0 text-[var(--text-secondary)] transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                />
              </span>
            </button>

            {isOpen && (
              <div className="mt-2.5">
                {spec.kind === 'range' && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 min-h-[40px] focus-within:border-[var(--accent)]">
                        <span className="text-xs text-[var(--text-secondary)] shrink-0">От</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1000}
                          aria-label="Цена от, ₽"
                          placeholder="0"
                          value={state.priceMin ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const n = raw === '' ? null : Number(raw);
                            onChange({
                              ...state,
                              priceMin: n != null && Number.isFinite(n) && n >= 0 ? Math.round(n) : null,
                            });
                          }}
                          className="w-full min-w-0 bg-transparent text-right text-sm font-medium text-[var(--text-primary)] outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 min-h-[40px] focus-within:border-[var(--accent)]">
                        <span className="text-xs text-[var(--text-secondary)] shrink-0">До</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1000}
                          aria-label="Цена до, ₽"
                          placeholder="любая"
                          value={state.priceMax ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            const n = raw === '' ? null : Number(raw);
                            onChange({
                              ...state,
                              priceMax: n != null && Number.isFinite(n) && n >= 0 ? Math.round(n) : null,
                            });
                          }}
                          className="w-full min-w-0 bg-transparent text-right text-sm font-medium text-[var(--text-primary)] outline-none"
                        />
                      </label>
                    </div>
                    {priceChips.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {priceChips.map((chip) => {
                          const active = state.priceMax === chip.max && state.priceMin == null;
                          return (
                            <button
                              key={chip.max}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                onChange(
                                  active
                                    ? { ...state, priceMax: null }
                                    : { ...state, priceMin: null, priceMax: chip.max },
                                )
                              }
                              className={`min-h-[44px] lg:min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                                  : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              {chip.label}
                            </button>
                          );
                        })}
                        {(state.priceMin != null || state.priceMax != null) && (
                          <button
                            type="button"
                            onClick={() => onChange({ ...state, priceMin: null, priceMax: null })}
                            className="min-h-[44px] lg:min-h-[34px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          >
                            Любая
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {spec.kind === 'multi' && (spec.id === 'included' || spec.id === 'operator') && (
                  <div
                    className={
                      spec.id === 'included' && variant === 'drawer'
                        ? 'grid grid-cols-2 gap-x-3 gap-y-1.5'
                        : 'space-y-1.5'
                    }
                  >
                    {options.map((opt) => {
                      const active = (state.multi[spec.id] ?? []).includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="checkbox"
                          aria-checked={active}
                          onClick={() => onChange(toggleMultiValue(state, spec.id, opt.value))}
                          className="flex w-full items-center justify-between gap-2 rounded-lg py-1 px-1 text-left text-[13px] min-h-[36px] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              aria-hidden
                              className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
                                active
                                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]'
                                  : 'bg-[var(--bg-card)] border-[var(--border-strong)]'
                              }`}
                            >
                              {active && <Check size={12} strokeWidth={3} />}
                            </span>
                            <span className="truncate text-[var(--text-primary)]">{opt.label}</span>
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-[var(--text-secondary)]">
                            {opt.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {spec.kind === 'multi' && spec.id !== 'included' && spec.id !== 'operator' && (
                  <div className="flex flex-wrap gap-1.5">
                    {options.map((opt) => {
                      const active = (state.multi[spec.id] ?? []).includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChange(toggleMultiValue(state, spec.id, opt.value))}
                          className={`inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                              : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span
                            className={`tabular-nums text-[11px] ${
                              active ? 'opacity-85' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {opt.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {spec.kind === 'single' && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {options
                        .filter((opt) => opt.count > 0 || state.single[spec.id] === opt.value)
                        .map((opt) => {
                          const active = state.single[spec.id] === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => onChange(toggleSingleValue(state, spec.id, opt.value))}
                              className={`inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                                  : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <span
                                className={`tabular-nums text-[11px] ${
                                  active ? 'opacity-85' : 'text-[var(--text-secondary)]'
                                }`}
                              >
                                {opt.count}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                    {spec.note && (
                      <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                        {spec.note}
                      </p>
                    )}
                    {spec.id === 'month' && availabilitySpec && (
                      <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-[var(--text-primary)]">
                          {availabilitySpec.label}{' '}
                          <span className="text-xs font-normal tabular-nums text-[var(--text-secondary)]">
                            ({evaluation.booleanCounts[availabilitySpec.id] ?? 0})
                          </span>
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(state.booleans[availabilitySpec.id])}
                          aria-label={availabilitySpec.label}
                          onClick={() => onChange(toggleBooleanValue(state, availabilitySpec.id))}
                          className={`relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full border transition-colors ${
                            state.booleans[availabilitySpec.id]
                              ? 'bg-[var(--accent)] border-[var(--accent)]'
                              : 'bg-[var(--bg-secondary)] border-[var(--border-strong)]'
                          }`}
                        >
                          <span
                            aria-hidden
                            className={`inline-block h-[20px] w-[20px] rounded-full bg-[var(--bg-card)] shadow-sm transition-transform ${
                              state.booleans[availabilitySpec.id] ? 'translate-x-[22px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {spec.kind === 'boolean' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] text-[var(--text-primary)]">
                      {spec.label}{' '}
                      <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                        ({evaluation.booleanCounts[spec.id] ?? 0})
                      </span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(state.booleans[spec.id])}
                      aria-label={spec.label}
                      onClick={() => onChange(toggleBooleanValue(state, spec.id))}
                      className={`relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full border transition-colors ${
                        state.booleans[spec.id]
                          ? 'bg-[var(--accent)] border-[var(--accent)]'
                          : 'bg-[var(--bg-secondary)] border-[var(--border-strong)]'
                      }`}
                    >
                      <span
                        aria-hidden
                        className={`inline-block h-[20px] w-[20px] rounded-full bg-[var(--bg-card)] shadow-sm transition-transform ${
                          state.booleans[spec.id] ? 'translate-x-[22px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </button>
                  </div>
                )}

                {spec.kind === 'exclude' && (
                  <div className="flex flex-wrap gap-1.5">
                    {options.map((opt) => {
                      const active = state.exclude.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChange(toggleExcludeValue(state, opt.value))}
                          className={`inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                              : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span
                            className={`tabular-nums text-[11px] ${
                              active ? 'opacity-85' : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            {opt.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
