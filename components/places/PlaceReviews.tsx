'use client';

import { Star, MessageSquarePlus } from 'lucide-react';
import type { PlaceReview } from './types';

interface Props {
  placeId: string;
  /** Последние отзывы для показа (до десяти). */
  reviews: PlaceReview[];
  /** Сводка по всем отзывам места; нет — считается по показанным. */
  summary?: { total: number; avg: number | null; unverified?: number | null };
}

function StarRating({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <Star
          key={i}
          className={`w-3.5 h-3.5 ${i <= rating ? 'fill-[var(--warning)] text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}
        />
      ))}
    </div>
  );
}

export default function PlaceReviews({ placeId, reviews, summary }: Props) {
  const total = summary?.total ?? reviews.length;
  // Оговорка о непроверенных — по всем видимым отзывам, из которых считается
  // «оценка · число», а не только по десяти показанным. Число неизвестно, а
  // показаны не все — оговорка остаётся: «не знаю» не равно «все проверены».
  const hasUnverified = reviews.some(r => !r.isVerified)
    || (summary?.unverified != null ? summary.unverified > 0 : total > reviews.length);
  const avgRating = summary
    ? summary.avg
    : reviews.length
      ? Math.round(reviews.reduce((s, r) => s + r.rating, 0) / reviews.length * 10) / 10
      : null;

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2
          className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2"
          style={{ fontFamily: 'var(--font-playfair)' }}
        >
          <Star className="w-5 h-5 text-[var(--warning)]" />
          Отзывы о месте
          {avgRating != null && total > 0 && (
            <span className="text-base font-normal text-[var(--text-secondary)] ml-1">
              {avgRating} · {total}
            </span>
          )}
        </h2>
        <a
          href={`/places/${placeId}/review`}
          className="ds-btn ds-btn-secondary text-xs py-1.5 px-3 inline-flex items-center gap-1.5"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
          Оставить отзыв
        </a>
      </div>

      {/* Ссылки «Все отзывы» нет намеренно: страницы /places/[id]/reviews не
          существует, а прежняя ссылка появлялась ровно при 10 отзывах (лимит
          выдачи API) и вела в 404. Появится страница — вернётся и ссылка. */}
      {/* Как публикуются отзывы — сказано прямо (§0 «честность»). Новые
          отзывы выходят после завершённой поездки через Ведар или после
          проверки модератором; более ранние публиковались сразу, без проверки
          поездки, — это сказано отдельно и только когда такие отзывы есть. */}
      <p className="text-xs text-[var(--text-muted)]">
        Новые отзывы публикуются после завершённой поездки через Ведар или после проверки модератором.
        {hasUnverified && (
          <> Отзывы без отметки «Проверен» оставлены раньше, без проверки поездки, — это мнения посетителей, а не проверенные факты.</>
        )}
      </p>

      {reviews.length === 0 ? (
        <div className="ds-card p-6 text-center space-y-2">
          <p className="text-[var(--text-muted)] text-sm">Отзывов пока нет.</p>
          <p className="text-[var(--text-muted)] text-xs">Вы были здесь? Напишите отзыв — он появится после проверки.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {reviews.map(r => (
            <div key={r.id} className="ds-card p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-[var(--text-primary)]">
                  {r.authorName}
                  {r.isVerified && (
                    <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">Проверен</span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <StarRating rating={r.rating} />
                  <span className="text-xs text-[var(--text-muted)]">
                    {new Date(r.createdAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
                  </span>
                </div>
              </div>
              {r.comment && (
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{r.comment}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
