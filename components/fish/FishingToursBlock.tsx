/** Блок «Туры на рыбалку» справочника рыб: /fish/[id] и /fish (20.11). */
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { OFFER_ORDER_NOTE } from '@/lib/tours/offer-order';
import { tourPath } from '@/lib/tours/tour-url';
import type { FishingTour } from '@/lib/fish/fishing-tours';
import { FishThumb } from '@/components/fish/FishThumb';

const SILHOUETTE = { id: 'golets', color: '#5B7C99', name: 'Рыбалка' } as const;

export function FishingToursBlock({
  tours,
  variant = 'stack',
  note,
  allToursHref = '/routes?activity_type=fishing',
}: {
  tours: readonly FishingTour[];
  variant?: 'stack' | 'rail' | 'compact';
  note?: string;
  allToursHref?: string;
}) {
  if (tours.length === 0) return null;

  if (variant === 'compact') {
    return (
      <section id="tury" aria-labelledby="h-tury" data-fishing-tours="compact">
        <h2
          id="h-tury"
          className="text-2xl font-bold text-[var(--text-primary)] mb-2"
          style={{ fontFamily: 'var(--font-playfair)' }}
        >
          Туры на рыбалку
        </h2>
        {note && (
          <p className="mb-3 text-sm leading-relaxed text-[var(--text-secondary)]" data-tours-note="">
            {note}
          </p>
        )}
        <p className="mb-4 text-xs leading-relaxed text-[var(--text-muted)]">{OFFER_ORDER_NOTE.ru}</p>
        <div className="space-y-2.5" role="list" aria-label="Туры на рыбалку">
          {tours.map((tour) => (
            <div
              key={tour.id}
              role="listitem"
              data-tour-id={tour.id}
              className="ds-card relative flex items-center justify-between gap-3 py-3 px-3.5 hover:shadow-sm transition-all duration-200 group"
            >
              <Link href={tourPath(tour)} className="absolute inset-0 z-[1] rounded-lg" aria-label={tour.title} />
              <div className="relative z-[2] pointer-events-none flex-1 min-w-0">
                <p className="font-semibold text-sm sm:text-base text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors leading-snug">
                  {tour.title}
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  <OperatorNameLink
                    name={tour.operator_name}
                    slug={tour.operator_slug}
                    isPublic={tour.operator_public}
                    className="pointer-events-auto"
                  />
                  {(tour.duration_hours ?? 0) > 0 && (
                    <>
                      {' · '}
                      {(tour.duration_hours ?? 0) >= 24
                        ? `${Math.round((tour.duration_hours ?? 0) / 24)} дн`
                        : `${tour.duration_hours} ч`}
                    </>
                  )}
                </p>
              </div>
              <div className="relative z-[2] pointer-events-none flex items-center gap-1.5 flex-shrink-0">
                <span className="font-bold text-sm sm:text-base text-[var(--text-primary)] whitespace-nowrap">
                  {tour.base_price.toLocaleString('ru-RU')} ₽
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] transition-colors" />
              </div>
            </div>
          ))}
        </div>
        <Link
          href={allToursHref}
          className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline min-h-11"
        >
          Все рыболовные туры →
        </Link>
      </section>
    );
  }

  if (variant === 'rail') {
    return (
      <section id="tury" aria-labelledby="h-tury">
        <h2 id="h-tury" className="text-2xl font-bold text-[var(--text-primary)] mb-4"
          style={{ fontFamily: 'var(--font-playfair)' }}>
          Туры на рыбалку
        </h2>
        <p className="-mt-2 mb-4 text-xs leading-relaxed text-[var(--text-secondary)]">{OFFER_ORDER_NOTE.ru}</p>
        <div className="fish-rail" role="list" aria-label="Туры на рыбалку">
          {tours.map(tour => (
            <div
              key={tour.id}
              className="fish-rc"
              role="listitem"
              data-tour-id={tour.id}
            >
              <Link href={tourPath(tour)} className="fish-rc-main" aria-label={tour.title}>
                <div className="fish-rc-im" aria-hidden="true">
                  <FishThumb species={SILHOUETTE} size={44} />
                </div>
                <div className="fish-rc-bd">
                  <p className="fish-rc-t">{tour.title}</p>
                  <p className="fish-rc-meta">
                    {(tour.duration_hours ?? 0) > 0 && (
                      <>
                        {(tour.duration_hours ?? 0) >= 24
                          ? `${Math.round((tour.duration_hours ?? 0) / 24)} дн`
                          : `${tour.duration_hours} ч`}
                        {' · '}
                      </>
                    )}
                    <span className="fish-rc-pr">{tour.base_price.toLocaleString('ru-RU')} ₽</span>
                  </p>
                  <div className="fish-rc-go">
                    <span>Открыть тур</span>
                  </div>
                </div>
              </Link>
              <div className="px-2.5 pb-2">
                <OperatorNameLink
                  name={tour.operator_name}
                  slug={tour.operator_slug}
                  isPublic={tour.operator_public}
                  className="fish-rc-op text-xs"
                />
              </div>
            </div>
          ))}
        </div>
        <Link
          href={allToursHref}
          className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline min-h-11"
        >
          Все рыболовные туры <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </section>
    );
  }

  return (
      <section>
        <h2 className="text-2xl font-bold text-[var(--text-primary)] mb-4"
          style={{ fontFamily: 'var(--font-playfair)' }}>
          Туры на рыбалку
        </h2>
        <p className="-mt-2 mb-4 text-xs leading-relaxed text-[var(--text-secondary)]">{OFFER_ORDER_NOTE.ru}</p>
        <div className="space-y-3">
          {tours.map(tour => (
            <div
              key={tour.id}
              className="ds-card relative flex items-center justify-between gap-4 hover:shadow-md transition-all duration-200 group"
            >
              {/* Ссылка на тур — слоем, имя оператора — своей ссылкой поверх (13.10). */}
              <Link href={tourPath(tour)} className="absolute inset-0 z-[1] rounded-lg" aria-label={tour.title} />
              <div className="relative z-[2] pointer-events-none flex-1 min-w-0">
                <p className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate">
                  {tour.title}
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  <OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto" />
                  {(tour.duration_hours ?? 0) > 0 && (
                    <> · {(tour.duration_hours ?? 0) >= 24
                      ? `${Math.round((tour.duration_hours ?? 0) / 24)} дн`
                      : `${tour.duration_hours} ч`}
                    </>
                  )}
                </p>
              </div>
              <div className="relative z-[2] pointer-events-none flex items-center gap-3 flex-shrink-0">
                <span className="font-bold text-[var(--text-primary)]">
                  {tour.base_price.toLocaleString('ru-RU')} ₽
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] transition-colors" />
              </div>
            </div>
          ))}
        </div>
        <Link
          href={allToursHref}
          className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline"
        >
          Все рыболовные туры <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </section>
  );
}
