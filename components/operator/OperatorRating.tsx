'use client';

import { Star, TrendingUp } from 'lucide-react';
import { plural } from '@/lib/home/data-freshness';

interface OperatorRatingProps {
  rating: number;
  reviewCount: number;
  size?: 'sm' | 'md' | 'lg';
  trend?: 'up' | 'down' | 'stable' | null;
}

export function OperatorRating({
  rating,
  reviewCount,
  size = 'md',
  trend,
}: OperatorRatingProps) {
  // Размеры звёзд и шрифта по вариантам
  const sizes = {
    sm: { star: 'w-3.5 h-3.5', rating: 'text-sm', label: 'text-xs' },
    md: { star: 'w-4 h-4', rating: 'text-base', label: 'text-sm' },
    lg: { star: 'w-5 h-5', rating: 'text-lg', label: 'text-base' },
  };

  const s = sizes[size];
  const hasRating = rating > 0;

  // Цвет в зависимости от рейтинга
  const ratingColor =
    rating >= 4.5
      ? 'var(--success)'
      : rating >= 4
        ? 'var(--ocean)'
        : rating >= 3.5
          ? 'var(--warning)'
          : 'var(--danger)';

  // Отзывов нет — нет и оценки (§0): пять пустых звёзд читаются как «ноль из пяти».
  if (reviewCount <= 0) {
    return <p className={`text-[var(--text-muted)] ${s.label}`}>Отзывов пока нет</p>;
  }

  return (
    <div className="space-y-2">
      {/* Header row: stars, rating, reviews */}
      <div className="flex items-center gap-3">
        {/* Star icon + rating value */}
        <div className="flex items-center gap-1.5">
          <div className="flex gap-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star
                key={i}
                className={`${s.star} transition-colors`}
                fill={i < Math.round(rating) ? ratingColor : 'none'}
                stroke={i < Math.round(rating) ? ratingColor : 'currentColor'}
                style={{
                  color:
                    i < Math.round(rating)
                      ? ratingColor
                      : 'var(--text-muted)',
                }}
              />
            ))}
          </div>
          <span
            className={`font-semibold ${s.rating}`}
            style={{ color: hasRating ? ratingColor : 'var(--text-muted)' }}
          >
            {hasRating ? rating.toFixed(1) : '—'}
          </span>
        </div>

        {/* Review count + trend */}
        <div className="flex items-center gap-1">
          <span className={`text-[var(--text-muted)] ${s.label}`}>
            {reviewCount} {plural(reviewCount, 'отзыв', 'отзыва', 'отзывов')}
          </span>
          {trend === 'up' && (
            <TrendingUp className="w-3.5 h-3.5 text-[var(--success)]" />
          )}
        </div>
      </div>

      {/* Visual rating bar (only for md/lg) */}
      {(size === 'md' || size === 'lg') && hasRating && (
        <div className="w-full bg-[var(--bg-hover)] rounded-full overflow-hidden h-2">
          <div
            className="h-full transition-all duration-500 rounded-full"
            style={{
              width: `${(rating / 5) * 100}%`,
              backgroundColor: ratingColor,
            }}
          />
        </div>
      )}
    </div>
  );
}
