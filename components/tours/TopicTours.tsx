/**
 * Туры по теме внутри текста: статьи `/articles` и страницы рыб `/fish/[id]`
 * (слово владельца 27.12: «ненавязчиво, изящно, элегантно»).
 *
 * Это строки, а не карточки: тонкие линии вместо рамок, снимок 72 px, без
 * кнопок и ярлыков. Читатель узнаёт, что по теме есть туры, и читает дальше.
 * Порядок туров назван словами (CLAUDE.md §0), снимок — только свой у тура:
 * нет снимка — строка без него, чужой кадр не подставляется.
 */
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { photoSrc } from '@/lib/images/variant';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';

export interface TopicTour {
  id: string | number;
  title: string;
  /** Адрес карточки тура. */
  href: string;
  /** Свой снимок тура; нет — null. */
  cover: string | null;
  operatorName: string;
  operatorSlug: string | null;
  operatorPublic: boolean | null;
  /** Цена с единицей словами. */
  price: string;
  /** Длительность, сезон или дата — уже словами. */
  facts: ReadonlyArray<string | null>;
  /** Куда идёт тур, когда он не к самой странице, а к месту рядом. */
  where?: string;
}

export function TopicTours({ id, heading, tours, orderNote, note, allHref, allLabel, className = 'border-y border-[var(--border)] py-6' }: {
  /** Якорь блока и заголовка. */
  id: string;
  heading: string;
  tours: readonly TopicTour[];
  /** Чем решён порядок строк. */
  orderNote: string;
  note?: string;
  allHref: string;
  allLabel: string;
  /** Линии и поля блока: в тексте — две линии, на карточке места — её рамка. */
  className?: string;
}) {
  if (tours.length === 0) return null;
  const headingId = `h-${id}`;
  return (
    <section id={id} aria-labelledby={headingId} className={`scroll-mt-24 ${className}`} data-topic-tours="">
      <h2 id={headingId} className="text-base font-semibold text-balance text-[var(--text-primary)]">{heading}</h2>
      {note && <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]" data-tours-note="">{note}</p>}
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
      <Link href={allHref} className="mt-2 inline-flex min-h-11 items-center text-sm text-[var(--accent)] underline-offset-2 hover:underline">
        {allLabel}
      </Link>
      <p className="text-xs leading-relaxed text-[var(--text-muted)]" data-order-note="">{orderNote}</p>
    </section>
  );
}
