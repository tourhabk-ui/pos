/**
 * Место, к которому своих туров на витрине нет (слово владельца 27.12).
 * Рядом есть — до трёх туров к соседним местам, каждый со своим местом и
 * расстоянием. Рядом нет, сбой или координата места угадана (расстояние от
 * неё было бы выдумкой) — одна строка и ссылка на каталог.
 */
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { photoSrc } from '@/lib/images/variant';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { nearbyTopicTour, type TopicTour } from '@/lib/tours/topic-tour';
import { NEARBY_TOURS_ORDER_NOTE, type NearbyPlaceTour } from '@/lib/places/nearby-tours';

const CARD = 'mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4';

/** Строки туров к соседним местам — вид карточки места, а не блок «Туры по теме». */
function NearbyTours({ tours }: { tours: readonly TopicTour[] }) {
  return (
    <section id="tours-nearby" aria-labelledby="h-tours-nearby" className={`scroll-mt-24 ${CARD}`} data-nearby-tours="">
      <h2 id="h-tours-nearby" className="text-base font-semibold text-balance text-[var(--text-primary)]">Туры к местам рядом</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]" data-tours-note="">К самому этому месту туров на Ведаре пока нет.</p>
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {tours.map((t) => {
          const facts = t.facts.filter((f): f is string => Boolean(f));
          return (
            <li key={t.id} className="group relative flex items-center gap-4 py-3" data-tour-id={t.id}>
              {t.cover && (
                <img
                  src={photoSrc(t.cover, 320)}
                  alt=""
                  width={72}
                  height={72}
                  loading="lazy"
                  decoding="async"
                  className="h-[72px] w-[72px] shrink-0 rounded-lg bg-[var(--bg-hover)] object-cover"
                  style={{ objectPosition: tourPhotoPosition(t.cover) }}
                />
              )}
              <div className="min-w-0 flex-1 text-sm">
                {/* Нажатие по всей строке ведёт на тур; имя компании — своя ссылка поверх. */}
                <Link
                  href={t.href}
                  className="font-medium leading-snug text-[var(--text-primary)] transition-colors duration-200 after:absolute after:inset-0 group-hover:text-[var(--accent)]"
                >
                  {t.title}
                </Link>
                {t.where && <p className="mt-0.5 text-[var(--text-secondary)]" data-tour-where="">{t.where}</p>}
                <p className="mt-0.5 text-[var(--text-secondary)]">{[t.price, ...facts].join(' · ')}</p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {t.cover ? 'Тур и фото: ' : 'Тур: '}
                  <OperatorNameLink name={t.operatorName} slug={t.operatorSlug} isPublic={t.operatorPublic} className="relative z-[1]" />
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors duration-200 group-hover:text-[var(--accent)]" aria-hidden="true" />
            </li>
          );
        })}
      </ul>
      <Link href="/catalog" className="mt-2 inline-flex min-h-11 items-center text-sm text-[var(--accent)] underline-offset-2 hover:underline">
        Все туры в каталоге
      </Link>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]" data-order-note="">{NEARBY_TOURS_ORDER_NOTE}</p>
    </section>
  );
}

export function PlaceNoTours({ nearby }: { nearby: readonly NearbyPlaceTour[] }) {
  if (nearby.length > 0) return <NearbyTours tours={nearby.map(nearbyTopicTour)} />;
  return (
    <p className={`${CARD} text-sm text-[var(--text-secondary)]`} data-place-no-tours="">
      К этому месту туров на Ведаре пока нет.{' '}
      <Link href="/catalog" className="inline-flex min-h-11 items-center text-[var(--accent)] underline-offset-2 hover:underline">Все туры по Камчатке</Link>
    </p>
  );
}
