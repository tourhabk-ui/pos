'use client';

/**
 * «Сравнить с другим туром» на карточке тура и в избранном (#5021). Выбор
 * лежит на устройстве (lib/tours/compare-selection), вход не нужен.
 */
import Link from 'next/link';
import { Check, Scale } from 'lucide-react';
import { useCompareTours } from '@/hooks/use-compare-tours';
import { toggleCompareTour } from '@/lib/tours/compare-selection';
import { COMPARE_MAX_TOURS, COMPARE_MIN_TOURS } from '@/lib/tours/compare-input';
import { comparePath } from '@/lib/tours/compare-page';
import { plural } from '@/lib/home/data-freshness';

export const toursCount = (n: number): string => `${n} ${plural(n, 'тур', 'тура', 'туров')}`;

export function CompareToggle({ tourId, hint = true, className = '' }: {
  tourId: number;
  /** Строка о следующем шаге под кнопкой; там, где стоит CompareBar, она лишняя. */
  hint?: boolean;
  className?: string;
}) {
  const ids = useCompareTours();
  const on = ids.includes(tourId);
  const full = !on && ids.length >= COMPARE_MAX_TOURS;
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => toggleCompareTour(tourId)}
        aria-pressed={on}
        disabled={full}
        className="ds-btn ds-btn-secondary w-full justify-center text-sm disabled:opacity-60"
      >
        {on ? <Check className="w-4 h-4" aria-hidden /> : <Scale className="w-4 h-4" aria-hidden />}
        {on ? 'В сравнении' : 'Добавить к сравнению'}
      </button>
      {hint && (
        <p className="mt-2 text-xs text-center text-[var(--text-secondary)] empty:hidden" aria-live="polite">
          {full ? `В сравнении уже ${toursCount(ids.length)}, больше не помещается. ` : ''}
          {(on || full) && ids.length >= COMPARE_MIN_TOURS && (
            <Link href={comparePath(ids)} className="inline-flex min-h-[44px] items-center font-medium text-[var(--accent)] underline underline-offset-2">
              Сравнить {toursCount(ids.length)}
            </Link>
          )}
          {on && ids.length < COMPARE_MIN_TOURS && 'Откройте ещё один тур и добавьте его тоже.'}
        </p>
      )}
    </div>
  );
}
