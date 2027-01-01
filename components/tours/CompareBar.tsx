'use client';

/** Плашка «В сравнении 2 тура» внизу каталога и избранного — пока что-то отмечено (#5021). */
import { useRef } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { useCompareTours } from '@/hooks/use-compare-tours';
import { useLiftAboveConsent } from '@/hooks/useLiftAboveConsent';
import { clearCompareTours } from '@/lib/tours/compare-selection';
import { COMPARE_MIN_TOURS } from '@/lib/tours/compare-input';
import { comparePath } from '@/lib/tours/compare-page';
import { toursCount } from '@/components/tours/CompareToggle';

export function CompareBar() {
  const ids = useCompareTours();
  const barRef = useRef<HTMLDivElement>(null);
  const lift = useLiftAboveConsent(barRef, ids.length > 0, { anchor: 'element', gap: 8 });
  if (ids.length === 0) return null;
  const ready = ids.length >= COMPARE_MIN_TOURS;
  return (
    <>
    {/* Место под плашку: последние кнопки списка и подвал прокручиваются выше неё. */}
    <div aria-hidden className="h-20" />
    <div
      ref={barRef}
      role="region"
      aria-label="Сравнение туров"
      className="fixed left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-40 flex items-center gap-3 py-2 pl-4 pr-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] shadow-lg text-sm text-[var(--text-primary)]"
      style={{ bottom: `calc(var(--bottom-nav-h, 0px) + ${12 + lift}px)` }}
    >
      <p className="flex-1 min-w-0 leading-snug">
        В сравнении {toursCount(ids.length)}
        {!ready && <span className="block text-xs text-[var(--text-secondary)]">Добавьте ещё один, чтобы сравнить</span>}
      </p>
      {ready && <Link href={comparePath(ids)} className="ds-btn ds-btn-primary shrink-0 text-sm">Сравнить</Link>}
      <button
        type="button"
        onClick={clearCompareTours}
        aria-label="Очистить сравнение"
        className="w-11 h-11 shrink-0 grid place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </div>
    </>
  );
}
