/**
 * Туры по теме: статьи `/articles`, страницы рыб `/fish/[id]` и посадочные
 * (слова владельца 27.12 «ненавязчиво, изящно, элегантно» и макет 01.01.2027).
 *
 * Один белый список на всех: сначала не больше трёх туров, остальные — такими
 * же строками под «Ещё N туров». Ниже — ссылка на все туры темы и «Как
 * составлен порядок туров» (CLAUDE.md §0). Всё раскрытие — нативный
 * `<details>`: ссылки стоят в HTML сервера и доступны с клавиатуры.
 *
 * Снимок — только свой у тура: нет снимка — строка без него, чужой кадр не
 * подставляется. Автор — записанный; записи нет — компания, которая дала снимок.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { photoSrc } from '@/lib/images/variant';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { TOPIC_TOURS_VISIBLE, moreToursLabel, type TopicTour } from '@/lib/tours/topic-tour';

const NEAREST_PREFIX = 'Ближайшая дата: ';

/**
 * «Ближайшая дата: 2 янв 2027»: сама дата не рвётся посередине — если строка
 * не помещается, переносится целиком (Эскиз, 01.01).
 */
function factContent(f: string) {
  if (!f.startsWith(NEAREST_PREFIX)) return f;
  return <>{NEAREST_PREFIX}<span className="whitespace-nowrap">{f.slice(NEAREST_PREFIX.length)}</span></>;
}

const SUMMARY = 'flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-[var(--accent)] transition-colors duration-200 hover:underline underline-offset-2 [&::-webkit-details-marker]:hidden';

function TourRow({ t, eager }: { t: TopicTour; eager: boolean }) {
  const facts = t.facts.filter((f): f is string => Boolean(f));
  return (
    <li className="group relative flex items-start gap-3 p-3 max-[359px]:gap-1.5 max-[359px]:px-2 transition-colors duration-200 hover:bg-[var(--bg-hover)] sm:gap-4 sm:p-4" data-tour-id={t.id}>
      {/* На 320 px снимок меньше, чтобы цена с единицей помещалась в одну строку (#4991). С 360 px — прежние 104×84, с sm — 132×96. */}
      {t.cover && (
        <img
          src={photoSrc(t.cover, 320)}
          alt=""
          width={132}
          height={96}
          {...(eager ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })}
          decoding="async"
          className="h-[58px] w-[72px] shrink-0 rounded-lg bg-[var(--bg-hover)] object-cover min-[360px]:h-[84px] min-[360px]:w-[104px] sm:h-24 sm:w-[132px]"
          style={{ objectPosition: tourPhotoPosition(t.cover) }}
        />
      )}
      <div className="min-w-0 flex-1 text-sm leading-snug text-[var(--text-secondary)]">
        {/* Нажатие по всей строке ведёт на тур; имя компании — своя ссылка поверх. */}
        <Link href={t.href} className="font-semibold text-[var(--text-primary)] transition-colors duration-200 after:absolute after:inset-0 group-hover:text-[var(--accent)]">
          {t.title}
        </Link>
        {t.badge && <p className="mt-1 text-xs font-medium text-[var(--accent)]" data-tour-badge="">{t.badge}</p>}
        <p className="mt-1">
          <OperatorNameLink name={t.operatorName} slug={t.operatorSlug} isPublic={t.operatorPublic} className="relative z-[1] -my-1 inline-block py-1 underline underline-offset-2" />
        </p>
        {facts.map((f, i) => <p key={`${f}-${i}`} className="mt-1" data-tour-fact="">{factContent(f)}</p>)}
        <p className="mt-1 font-semibold tabular-nums text-[var(--text-primary)]" data-tour-price="">{t.price}</p>
        {t.cover && <p className="mt-1 text-xs text-[var(--text-muted)]" data-tour-photo-by="">Фото: {t.photoBy ?? t.operatorName}</p>}
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 self-center text-[var(--accent)]" aria-hidden="true" />
    </li>
  );
}

/** Список, «Ещё N туров», ссылка на все туры и порядок — без заголовка: у посадочной он свой. */
export function TopicToursList({ tours, visible = TOPIC_TOURS_VISIBLE, moreLabel, visibleHeading, orderNote, allHref, allLabel, eagerFirstCover = false }: {
  tours: readonly TopicTour[];
  /** Сколько строк видно сразу; больше трёх не бывает. */
  visible?: number;
  /** Слова раскрытия по числу скрытых туров. */
  moreLabel?: (hidden: number) => string;
  /** Подзаголовок видимых строк — когда они и скрытые о разном. */
  visibleHeading?: string;
  /** Чем решён порядок строк. */
  orderNote: string;
  allHref: string;
  allLabel: string;
  /** Страница без главного кадра: первый снимок списка грузится сразу. */
  eagerFirstCover?: boolean;
}) {
  const n = Math.min(Math.max(visible, 1), TOPIC_TOURS_VISIBLE);
  const shown = tours.slice(0, n);
  const hidden = tours.slice(n);
  const eagerId = eagerFirstCover ? shown.find((t) => t.cover)?.id : undefined;
  return (
    <div>
      {visibleHeading && <h3 className="mb-2 text-base font-semibold text-[var(--text-primary)]">{visibleHeading}</h3>}
      <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
        <ul className="divide-y divide-[var(--border)]" data-tours-shown="">
          {shown.map((t) => <TourRow key={t.id} t={t} eager={t.id === eagerId} />)}
        </ul>
        {hidden.length > 0 && (
          <details className="group/more border-t border-[var(--border)]" data-tours-more="">
            <summary className={`${SUMMARY} px-3 font-medium sm:px-4`}>
              {(moreLabel ?? moreToursLabel)(hidden.length)}
              <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open/more:rotate-180" aria-hidden="true" />
            </summary>
            <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
              {hidden.map((t) => <TourRow key={t.id} t={t} eager={false} />)}
            </ul>
          </details>
        )}
      </div>
      <div className="mt-2 flex flex-col sm:flex-row sm:flex-wrap sm:justify-between sm:gap-x-6">
        <Link href={allHref} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-sm font-medium text-[var(--accent)] underline-offset-2 hover:underline">
          {allLabel}<ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <details className="group/order sm:open:basis-full" data-order-note="">
          <summary className={SUMMARY}>
            Как составлен порядок туров
            <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open/order:rotate-180" aria-hidden="true" />
          </summary>
          <p className="max-w-prose pb-2 text-sm leading-relaxed text-[var(--text-secondary)]">{orderNote}</p>
        </details>
      </div>
    </div>
  );
}

/** Блок с заголовком — статьи и страницы рыб. */
export function TopicTours({ id, heading, note, ...list }: {
  /** Якорь блока и заголовка. */
  id: string;
  heading: string;
  note?: ReactNode;
} & Parameters<typeof TopicToursList>[0]) {
  if (list.tours.length === 0) return null;
  const headingId = `h-${id}`;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-24 space-y-3" data-topic-tours="">
      <h2 id={headingId} className="ds-h2" style={{ fontFamily: 'var(--font-playfair)' }}>{heading}</h2>
      {note && <p className="text-sm leading-relaxed text-[var(--text-secondary)]" data-tours-note="">{note}</p>}
      <TopicToursList {...list} />
    </section>
  );
}
