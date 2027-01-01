'use client';

/**
 * Ряд «Сравнить · В избранное · Поделиться» под ценой на странице тура
 * (Эскиз, 01.01.2027). Раньше «Добавить к сравнению» стояло после формы
 * заявки, на 7-м экране телефона.
 */
import Link from 'next/link';
import { Check, Heart, Scale, Share2 } from 'lucide-react';
import { useCompareTours } from '@/hooks/use-compare-tours';
import { toggleCompareTour } from '@/lib/tours/compare-selection';
import { COMPARE_MAX_TOURS, COMPARE_MIN_TOURS } from '@/lib/tours/compare-input';
import { comparePath } from '@/lib/tours/compare-page';
import { toursCount } from '@/components/tours/CompareToggle';

const BTN = 'flex min-h-[56px] flex-1 basis-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-xs sm:text-sm leading-tight text-center transition-colors cursor-pointer disabled:opacity-60';

export function TourActionRow({ tourId, wishlisted, wishlistLoading, onWishlist, onShare, shareStatus, wishlistError, className = '' }: {
  tourId: number;
  wishlisted: boolean;
  wishlistLoading: boolean;
  onWishlist: () => void;
  onShare: () => void;
  shareStatus?: string | null;
  wishlistError?: string | null;
  className?: string;
}) {
  const ids = useCompareTours();
  const on = ids.includes(tourId);
  const full = !on && ids.length >= COMPARE_MAX_TOURS;
  return (
    <div className={className} data-testid="tour-action-row">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => toggleCompareTour(tourId)}
          aria-pressed={on}
          disabled={full}
          className={`${BTN} ${on ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-hover)]' : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]'}`}
        >
          {on ? <Check className="w-4 h-4" aria-hidden /> : <Scale className="w-4 h-4" aria-hidden />}
          {on ? 'В сравнении' : 'Сравнить'}
        </button>
        <button
          type="button"
          onClick={onWishlist}
          disabled={wishlistLoading}
          aria-pressed={wishlisted}
          className={`${BTN} border-[var(--border)] bg-[var(--bg-card)] disabled:opacity-50`}
          style={wishlisted ? { color: 'var(--danger)' } : { color: 'var(--text-primary)' }}
        >
          <Heart className={`w-4 h-4 ${wishlisted ? 'fill-current' : ''}`} aria-hidden />
          {wishlisted ? 'В избранном' : 'В избранное'}
        </button>
        <button type="button" onClick={onShare} className={`${BTN} border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]`}>
          <Share2 className="w-4 h-4" aria-hidden />
          Поделиться
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--text-secondary)] empty:hidden" aria-live="polite">
        {full ? `В сравнении уже ${toursCount(ids.length)}, больше не помещается. ` : ''}
        {(on || full) && ids.length >= COMPARE_MIN_TOURS && (
          <Link href={comparePath(ids)} className="inline-flex min-h-[44px] items-center font-medium text-[var(--accent)] underline underline-offset-2">
            Сравнить {toursCount(ids.length)}
          </Link>
        )}
        {on && ids.length < COMPARE_MIN_TOURS && 'Откройте ещё один тур и нажмите там «Сравнить».'}
      </p>
      {shareStatus && <p className="mt-1 text-xs text-[var(--text-secondary)]" aria-live="polite">{shareStatus}</p>}
      {wishlistError && <p className="mt-1 text-xs text-[var(--danger)]">{wishlistError}</p>}
    </div>
  );
}
