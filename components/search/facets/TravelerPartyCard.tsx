'use client';

import Link from 'next/link';
import type { FacetEvaluation, FacetState } from '@/lib/search/facets';
import {
  toggleBooleanValue,
  toggleMultiValue,
  toggleSingleValue,
} from '@/lib/search/facets';
import { PARTY_SIZE_OPTIONS } from '@/lib/search/catalog-facets';

interface CatalogTravelerPartyCardProps<T> {
  state: FacetState;
  evaluation: FacetEvaluation<T>;
  onChange: (next: FacetState) => void;
}

/**
 * Компактная карточка «Кто и как едет» для /catalog (~108 px высоты):
 * - сегментный ряд [ 1 ] [ 2 ] [ 3–4 ] [ 5+ ] по обезличенным серверным бакетам;
 * - чип «С детьми» + честная подпись «возраст уточнит оператор»;
 * - строка-мостик «Еду сам, без тура → Места и маршруты».
 */
export function CatalogTravelerPartyCard<T>({
  state,
  evaluation,
  onChange,
}: CatalogTravelerPartyCardProps<T>) {
  const activeParty = state.single.party ?? '';
  const kidsActive = Boolean(state.booleans.kids);
  const kidsCount = evaluation.booleanCounts.kids ?? 0;

  return (
    <section
      aria-label="Кто и как едет"
      data-traveler-party-card="catalog"
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-2.5"
    >
      <h3 className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">
        Кто и как едет
      </h3>

      <div
        role="group"
        aria-label="Число участников"
        className="grid grid-cols-4 gap-1"
      >
        {PARTY_SIZE_OPTIONS.map((opt) => {
          const active = activeParty === opt.value;
          const count = evaluation.optionCounts.party?.[opt.value] ?? 0;
          const disabled = !active && count === 0;
          const cls = [
            'min-h-[34px] rounded-lg border text-[13px] font-semibold tabular-nums transition-colors',
            active
              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
              : disabled
                ? 'bg-[var(--bg-card)] text-[var(--text-secondary)] border-[var(--border)] opacity-45 cursor-not-allowed'
                : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]',
          ].join(' ');
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(toggleSingleValue(state, 'party', opt.value))}
              className={cls}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex items-center gap-2 flex-wrap">
        <button
          type="button"
          aria-pressed={kidsActive}
          onClick={() => onChange(toggleBooleanValue(state, 'kids'))}
          className={[
            'inline-flex items-center gap-1.5 min-h-[32px] rounded-full border px-2.5 text-xs font-medium transition-colors',
            kidsActive
              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
              : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]',
          ].join(' ')}
        >
          <span>С детьми</span>
          {kidsCount > 0 && (
            <span
              className={[
                'tabular-nums text-[11px]',
                kidsActive ? 'opacity-85' : 'text-[var(--text-secondary)]',
              ].join(' ')}
            >
              {kidsCount}
            </span>
          )}
        </button>
        <span className="text-[11px] leading-tight text-[var(--text-secondary)]">
          возраст уточнит оператор
        </span>
      </div>

      <div className="mt-2 pt-2 border-t border-[var(--border)]">
        <Link
          href="/places?self_guided=1"
          rel="nofollow"
          className="flex items-center justify-between gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline"
        >
          <span>Еду сам, без тура</span>
          <span className="shrink-0">→ Места и маршруты</span>
        </Link>
      </div>
    </section>
  );
}

interface PlacesTravelerPartyCardProps<T> {
  state: FacetState;
  evaluation: FacetEvaluation<T>;
  onChange: (next: FacetState) => void;
}

/**
 * Компактная карточка «Кто и как едет» для /places:
 * - чипы «Сам, без тура» и «С детьми» с честными счётчиками;
 * - компактный фасет «Как добраться» (только непустые варианты).
 */
export function PlacesTravelerPartyCard<T>({
  state,
  evaluation,
  onChange,
}: PlacesTravelerPartyCardProps<T>) {
  const selfGuidedActive = Boolean(state.booleans.self_guided);
  const selfGuidedCount = evaluation.booleanCounts.self_guided ?? 0;
  const kidsActive = Boolean(state.booleans.kids);
  const kidsCount = evaluation.booleanCounts.kids ?? 0;

  const selectedAccess = state.multi.access ?? [];
  const accessOptions = (evaluation.resolvedOptions.access ?? []).filter(
    (opt) => opt.count > 0 || selectedAccess.includes(opt.value),
  );

  return (
    <section
      aria-label="Кто и как едет"
      data-traveler-party-card="places"
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-2.5"
    >
      <h3 className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">
        Кто и как едет
      </h3>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Формат поездки">
        <button
          type="button"
          aria-pressed={selfGuidedActive}
          onClick={() => onChange(toggleBooleanValue(state, 'self_guided'))}
          className={[
            'inline-flex items-center gap-1.5 min-h-[34px] rounded-full border px-2.5 text-xs font-medium transition-colors',
            selfGuidedActive
              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
              : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]',
          ].join(' ')}
        >
          <span>Сам, без тура</span>
          <span
            className={[
              'tabular-nums text-[11px]',
              selfGuidedActive ? 'opacity-85' : 'text-[var(--text-secondary)]',
            ].join(' ')}
          >
            {selfGuidedCount}
          </span>
        </button>

        <button
          type="button"
          aria-pressed={kidsActive}
          onClick={() => onChange(toggleBooleanValue(state, 'kids'))}
          className={[
            'inline-flex items-center gap-1.5 min-h-[34px] rounded-full border px-2.5 text-xs font-medium transition-colors',
            kidsActive
              ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
              : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]',
          ].join(' ')}
        >
          <span>С детьми</span>
          <span
            className={[
              'tabular-nums text-[11px]',
              kidsActive ? 'opacity-85' : 'text-[var(--text-secondary)]',
            ].join(' ')}
          >
            {kidsCount}
          </span>
        </button>
      </div>

      {accessOptions.length > 0 && (
        <div className="mt-2 pt-2 border-t border-[var(--border)]">
          <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
            Как добраться
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Как добраться">
            {accessOptions.map((opt) => {
              const active = selectedAccess.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(toggleMultiValue(state, 'access', opt.value))}
                  className={[
                    'inline-flex items-center gap-1 min-h-[30px] rounded-lg border px-2 text-xs font-medium transition-colors',
                    active
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]',
                  ].join(' ')}
                >
                  <span>{opt.label}</span>
                  <span
                    className={[
                      'tabular-nums text-[11px]',
                      active ? 'opacity-85' : 'text-[var(--text-secondary)]',
                    ].join(' ')}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
