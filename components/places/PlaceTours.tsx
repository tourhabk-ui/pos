'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Clock, Compass, ChevronRight } from 'lucide-react';
import type { PlaceTour, PlaceToursState } from './types';
import { tourPath } from '@/lib/tours/tour-url';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { cardDuration } from '@/lib/tours/card-facts';
import { priceSum } from '@/lib/tours/price-label';
import { PlatePhoto } from '@/components/media/PlatePhoto';
import {
  groupOffersByCompany,
  offersSummary,
  OFFER_ORDER_NOTE_GROUPED_RU,
} from '@/lib/tours/offer-order';
import { longDay, requestWindow } from '@/lib/tours/request-window';

interface Props {
  tours: PlaceTour[];
  /** Исход чтения туров (§4.0): «не загрузились» ≠ «туров нет». */
  state: PlaceToursState;
  /** День правила порядка — тот же, по которому сервер расставил туры. */
  day: string;
  placeName: string;
}

type Row = PlaceTour & { partnerName: string };

const SHORT_MONTHS_GEN = [
  'янв', 'фев', 'мар', 'апр', 'мая', 'июня',
  'июля', 'авг', 'сен', 'окт', 'ноя', 'дек',
];

function validDayKey(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function formatCompactSeasonRange(from: string, to: string): string {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const mon1 = SHORT_MONTHS_GEN[(m1 ?? 1) - 1] ?? '';
  const mon2 = SHORT_MONTHS_GEN[(m2 ?? 1) - 1] ?? '';
  if (y1 === y2) return `${d1} ${mon1} — ${d2} ${mon2} ${y2}`;
  return `${d1} ${mon1} ${y1} — ${d2} ${mon2} ${y2}`;
}

interface TourDateView {
  isAvailable: boolean;
  compactLabel: string;
  carouselLabel: string;
}

function tourDateView(t: PlaceTour, day: string): TourDateView {
  const d = validDayKey(t.nearestFreeDate);
  if (d) {
    const label = longDay(d);
    return {
      isAvailable: true,
      compactLabel: label,
      carouselLabel: `Ближайшая: ${label}`,
    };
  }
  if (t.keepsSchedule === false) {
    const w = requestWindow({
      season_start: t.seasonStart,
      season_end: t.seasonEnd,
      duration_type: t.durationType,
      multi_day_count: t.multiDayCount,
      duration_hours: t.durationHours,
    }, day);
    if (w.kind === 'season') {
      const label = `По заявке · ${formatCompactSeasonRange(w.seasonStart, w.seasonEnd)}`;
      return { isAvailable: false, compactLabel: label, carouselLabel: label };
    }
    return { isAvailable: false, compactLabel: 'Дата по заявке', carouselLabel: 'Дата по заявке' };
  }
  if (t.keepsSchedule === true) {
    const label = 'На открытые даты мест нет';
    return { isAvailable: false, compactLabel: label, carouselLabel: label };
  }
  return { isAvailable: false, compactLabel: 'Дата по заявке', carouselLabel: 'Дата по заявке' };
}

type KnownPriceUnit = 'per_person' | 'per_tour' | 'per_day_per_person';

function knownUnit(u: string | null | undefined): KnownPriceUnit | null {
  if (u === 'per_person' || u === 'per_tour' || u === 'per_day_per_person') return u;
  return null;
}

function shortUnitLabel(u: KnownPriceUnit): string {
  if (u === 'per_person') return '/ чел.';
  if (u === 'per_tour') return '/ группу';
  return '/ чел. в день';
}

function minPricePill(tours: readonly PlaceTour[]): string | null {
  const priced = tours
    .map((t) => ({ price: t.basePrice, unit: knownUnit(t.priceUnit) }))
    .filter((x): x is { price: number; unit: KnownPriceUnit } =>
      typeof x.price === 'number' && Number.isFinite(x.price) && x.price > 0 && x.unit !== null,
    );
  if (priced.length === 0) return null;

  const units = new Set(priced.map((x) => x.unit));
  if (units.size === 1) {
    const [onlyUnit] = units;
    const min = Math.min(...priced.map((x) => x.price));
    const sum = priceSum(min);
    if (!sum) return null;
    return onlyUnit === 'per_person' ? `от ${sum}` : `от ${sum} ${shortUnitLabel(onlyUnit)}`;
  }

  const perPerson = priced.filter((x) => x.unit === 'per_person');
  if (perPerson.length === 0) return null;
  const min = Math.min(...perPerson.map((x) => x.price));
  const sum = priceSum(min);
  return sum ? `от ${sum} / чел.` : null;
}

function tourPriceParts(basePrice: number | null, priceUnit: string | null): { num: string; unit: string } | null {
  const num = priceSum(basePrice);
  if (!num) return null;
  const u = knownUnit(priceUnit);
  return { num, unit: u ? shortUnitLabel(u) : 'единица не указана' };
}

/**
 * Длительность — тем же правилом, что карточка тура и MCP (`cardDuration`, #3487).
 */
function durationWords(t: PlaceTour): string | null {
  return cardDuration({
    duration_type: t.durationType,
    multi_day_count: t.multiDayCount,
    duration_hours: t.durationHours,
  });
}

function operatorInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : 'В';
}

/**
 * Гибридный блок туров к месту на /places/[slug] (слово владельца 19.12):
 *  - 1–2 тура → Вариант А (компактное сравнение: превью 78×78, чипы, организатор + цена внизу);
 *  - 3+ туров → Вариант Б (горизонтальная карусель 264 px с подглядыванием и точками-индикаторами).
 *
 * Порядок туров — правило 1в (lib/tours/offer-order): сначала компании со
 * свободной датой по ближайшему выезду, затем «в любой день сезона», остальные
 * — жребий дня. Все реальные ссылки на туры (/catalog/tours/...) и операторов
 * (/operators/...) отдаются в SSR HTML без вложенных <a>.
 */
export default function PlaceTours({ tours, state, day, placeName }: Props) {
  if (state === 'failed') {
    return (
      <section id="tours" className="scroll-mt-20 space-y-3" aria-label={`Туры к месту «${placeName}»`}>
        <ListTitle title="Туры к этому месту" />
        <p className="text-sm text-[var(--warning)]">
          Туры к этому месту не загрузились — это сбой, а не «туров нет». Обновите страницу позже.
        </p>
      </section>
    );
  }
  if (state === 'empty' || tours.length === 0) return null;

  const goesHere = (t: PlaceTour) => t.linkKind === 'waypoint' || t.linkKind === 'main_place';
  const through = tours.filter(goesHere);
  const unmarked = tours.filter((t) => !goesHere(t));

  return (
    <section id="tours" className="scroll-mt-20 space-y-6" aria-label={`Туры к месту «${placeName}»`}>
      {through.length > 0 && <TourList title="Туры к этому месту" tours={through} day={day} withOrderNote />}
      {unmarked.length > 0 && (
        <TourList
          title={through.length > 0 ? 'Ещё туры по маршрутам, связанным с местом' : 'Туры по маршрутам, связанным с местом'}
          note="Проходит ли маршрут тура через само место, у нас не размечено — уточните у оператора."
          tours={unmarked}
          day={day}
          withOrderNote={through.length === 0}
        />
      )}
    </section>
  );
}

function ListTitle({ title }: { title: string }) {
  return (
    <h2
      className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2"
      style={{ fontFamily: 'var(--font-playfair)' }}
    >
      <Compass className="w-5 h-5 text-[var(--accent)] shrink-0" aria-hidden /> {title}
    </h2>
  );
}

function TourPhotoPlaceholder({ size }: { size: 'sm' | 'md' }) {
  return (
    <span
      aria-hidden
      className="flex h-full w-full items-center justify-center bg-[var(--bg-hover)] text-[var(--text-muted)]"
    >
      <Compass className={size === 'sm' ? 'h-6 w-6 opacity-50' : 'h-8 w-8 opacity-50'} />
    </span>
  );
}

function TourList({ title, note, tours, day, withOrderNote }: {
  title: string; note?: string; tours: PlaceTour[]; day: string; withOrderNote: boolean;
}) {
  const rows: Row[] = tours.map((t) => ({ ...t, partnerName: t.operatorName }));
  const groups = groupOffersByCompany(rows, { day });
  const ordered = groups.flatMap((g) => g.tours);
  const minPill = minPricePill(ordered);
  const isCarousel = ordered.length >= 3;

  return (
    <section className="space-y-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <ListTitle title={title} />
          {minPill && (
            <span
              data-min-price-pill
              className="inline-flex items-center rounded-full bg-[#1d4ed8]/[0.08] px-[9px] py-[3px] text-xs font-bold whitespace-nowrap text-[var(--ocean)] tabular-nums"
            >
              {minPill}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[28px]">
          <p className="m-0 text-xs text-[var(--text-secondary)]">{offersSummary(rows.length, groups.length)}</p>
          {/* Правило порядка — под компактным «? Как устроен список»: нативный <details>, текст в HTML. */}
          {withOrderNote && (
            <details className="group text-xs text-[var(--text-muted)] open:w-full" data-order-note>
              <summary className="inline-flex min-h-[28px] cursor-pointer list-none items-center gap-1 font-medium text-[var(--ocean)] whitespace-nowrap [&::-webkit-details-marker]:hidden">
                <span aria-hidden className="inline-flex h-[14px] w-[14px] items-center justify-center rounded-full border border-current text-[9.5px] leading-none">?</span>
                Как устроен список
              </summary>
              <p className="mt-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--bg-hover)] px-2.5 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                {OFFER_ORDER_NOTE_GROUPED_RU}
              </p>
            </details>
          )}
        </div>
      </div>
      {note && <p className="text-xs text-[var(--text-muted)]">{note}</p>}
      {isCarousel ? (
        <TourCarousel tours={ordered} day={day} />
      ) : (
        <div className="flex flex-col gap-2.5" data-tours-variant="compact">
          {ordered.map((t) => (
            <CompactTourCard key={t.id} t={t} day={day} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Вариант А (1–2 тура): компактное сравнение с превью 78×78 слева и ценой + организатором внизу. */
function CompactTourCard({ t, day }: { t: Row; day: string }) {
  const duration = durationWords(t);
  const dateInfo = tourDateView(t, day);
  const price = tourPriceParts(t.basePrice, t.priceUnit);
  const initial = operatorInitial(t.operatorName);

  return (
    <article
      className="relative rounded-[14px] border border-[var(--border)] bg-[var(--bg-card)] p-3 shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-colors hover:border-[var(--ocean)]/40"
      data-tour-card="compact"
      data-company={t.partnerId}
    >
      <Link href={tourPath(t)} className="absolute inset-0 z-[1] rounded-[14px]" aria-label={t.title} />
      <div className="relative z-[2] pointer-events-none flex items-start gap-[11px]">
        <div
          className="h-[78px] w-[78px] shrink-0 overflow-hidden rounded-[11px] bg-[var(--bg-hover)]"
          data-tour-photo={t.imageUrl ? '' : undefined}
        >
          {t.imageUrl ? (
            <PlatePhoto
              src={t.imageUrl}
              fallback={<TourPhotoPlaceholder size="sm" />}
              className="block h-full w-full object-cover object-center"
            />
          ) : (
            <TourPhotoPlaceholder size="sm" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-[7px]">
          <h3 className="m-0 line-clamp-3 text-[14.5px] font-bold leading-[1.24] text-[var(--text-primary)] [overflow-wrap:anywhere]">
            {t.title}
          </h3>
          <div className="flex flex-wrap items-center gap-[5px]">
            {duration && (
              <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#f1f5f9] px-[7px] py-[3px] text-[11.5px] font-semibold leading-[1.2] text-[#334155]">
                <Clock className="h-[11px] w-[11px] shrink-0" aria-hidden />
                {duration}
              </span>
            )}
            {dateInfo.isAvailable ? (
              <span className="inline-flex items-center gap-1 rounded-[7px] border border-[#bbf7d0] bg-[#f0fdf4] px-[7px] py-[3px] text-[11.5px] font-semibold leading-[1.2] text-[#166534]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#16a34a]" aria-hidden />
                {dateInfo.compactLabel}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-[7px] border border-[#e2e8f0] bg-[#f8fafc] px-[7px] py-[3px] text-[11.5px] font-medium leading-[1.2] text-[#475569]">
                {dateInfo.compactLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="relative z-[2] pointer-events-none mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-[9px]">
        <div className="inline-flex min-w-0 flex-1 items-center gap-1.5">
          <span
            aria-hidden
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d4ed8]/10 text-[10.5px] font-bold text-[var(--ocean)]"
          >
            {initial}
          </span>
          <span className="pointer-events-auto relative z-[3] min-w-0 truncate text-xs font-medium">
            <OperatorNameLink name={t.operatorName} slug={t.operatorSlug} isPublic={t.operatorPublic} className="text-[var(--ocean)] no-underline hover:underline" />
          </span>
        </div>
        <div className="inline-flex shrink-0 items-baseline gap-[3px]">
          {price ? (
            <>
              <span className="text-base font-extrabold leading-none text-[var(--text-primary)] tabular-nums">
                {price.num}
              </span>
              {price.unit && (
                <span className="text-[11.5px] text-[var(--text-secondary)]">{price.unit}</span>
              )}
            </>
          ) : (
            <span className="text-xs font-medium text-[var(--text-secondary)]">цена не указана</span>
          )}
          <ChevronRight className="ml-0.5 h-[15px] w-[15px] self-center text-[var(--ocean)]" aria-hidden />
        </div>
      </div>
    </article>
  );
}

/** Вариант Б (3+ туров): горизонтальная карусель 264 px с подглядыванием и точками-индикаторами. */
function TourCarousel({ tours, day }: { tours: Row[]; day: string }) {
  const railRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const handleScroll = () => {
    const rail = railRef.current;
    if (!rail) return;
    const cards = rail.querySelectorAll<HTMLElement>('[data-tour-card="carousel"]');
    if (cards.length === 0) return;
    const baseOffset = cards[0]?.offsetLeft ?? 0;
    const left = rail.scrollLeft;
    let best = 0;
    let bestDist = Infinity;
    cards.forEach((card, i) => {
      const dist = Math.abs((card.offsetLeft - baseOffset) - left);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    if (best !== activeIndex) setActiveIndex(best);
  };

  const scrollToCard = (idx: number) => {
    setActiveIndex(idx);
    const rail = railRef.current;
    if (!rail) return;
    const cards = rail.querySelectorAll<HTMLElement>('[data-tour-card="carousel"]');
    const card = cards[idx];
    if (!card) return;
    const baseOffset = cards[0]?.offsetLeft ?? 0;
    if (typeof rail.scrollTo === 'function') rail.scrollTo({ left: Math.max(0, card.offsetLeft - baseOffset), behavior: 'smooth' });
  };

  return (
    <div data-tours-variant="carousel">
      <div
        ref={railRef}
        onScroll={handleScroll}
        role="region"
        aria-label="Карусель туров"
        className="relative -mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1.5 pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tours.map((t) => {
          const duration = durationWords(t);
          const dateInfo = tourDateView(t, day);
          const price = tourPriceParts(t.basePrice, t.priceUnit);
          const credit = t.photoCredit?.trim() || null;

          return (
            <article
              key={t.id}
              className="relative flex w-[264px] flex-none snap-start flex-col overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--bg-card)] shadow-[0_2px_8px_rgba(15,23,42,0.05)]"
              data-tour-card="carousel"
              data-company={t.partnerId}
            >
              <Link href={tourPath(t)} className="absolute inset-0 z-[1] rounded-[14px]" aria-label={t.title} />
              <div
                className="relative h-[128px] w-full overflow-hidden bg-[var(--bg-hover)]"
                data-tour-photo={t.imageUrl ? '' : undefined}
              >
                {t.imageUrl ? (
                  <PlatePhoto
                    src={t.imageUrl}
                    fallback={<TourPhotoPlaceholder size="md" />}
                    className="block h-full w-full object-cover object-center"
                  />
                ) : (
                  <TourPhotoPlaceholder size="md" />
                )}
                {t.imageUrl && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[34px] bg-gradient-to-t from-[#0f172a]/50 to-transparent"
                  />
                )}
                {duration && (
                  <span className="pointer-events-none absolute left-2 top-2 z-[2] inline-flex items-center gap-1 rounded-full bg-[#0f172a]/75 px-2 py-[3px] text-[11px] font-semibold text-white backdrop-blur-sm">
                    <Clock className="h-[11px] w-[11px] shrink-0" aria-hidden />
                    {duration}
                  </span>
                )}
                {credit && (
                  <span
                    data-tour-photo-credit
                    className="pointer-events-none absolute bottom-1.5 right-2 z-[2] text-[9.5px] text-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]"
                  >
                    {credit}
                  </span>
                )}
              </div>

              <div className="relative z-[2] pointer-events-none flex flex-1 flex-col gap-1.5 p-[11px_12px_12px]">
                <h3 className="m-0 line-clamp-2 min-h-[38px] text-[15px] font-bold leading-[1.25] text-[var(--text-primary)] [overflow-wrap:anywhere]">
                  {t.title}
                </h3>
                <div className="truncate text-xs text-[var(--text-secondary)]">
                  <span className="pointer-events-auto relative z-[3]">
                    <OperatorNameLink name={t.operatorName} slug={t.operatorSlug} isPublic={t.operatorPublic} className="font-medium text-[var(--ocean)] no-underline hover:underline" />
                  </span>
                </div>
                <div
                  className={
                    dateInfo.isAvailable
                      ? 'inline-flex items-center gap-[5px] text-xs font-semibold leading-[1.25] text-[#166534]'
                      : 'inline-flex items-center gap-[5px] text-xs leading-[1.25] text-[var(--text-secondary)]'
                  }
                >
                  <span
                    aria-hidden
                    className={
                      dateInfo.isAvailable
                        ? 'h-1.5 w-1.5 shrink-0 rounded-full bg-[#16a34a]'
                        : 'h-1.5 w-1.5 shrink-0 rounded-full bg-[#94a3b8]'
                    }
                  />
                  {dateInfo.carouselLabel}
                </div>
                <div className="mt-auto flex items-baseline justify-between gap-2 border-t border-[var(--border)] pt-[9px]">
                  <div className="inline-flex items-baseline gap-0.5">
                    {price ? (
                      <>
                        <span className="text-lg font-extrabold leading-none text-[var(--text-primary)] tabular-nums">
                          {price.num}
                        </span>
                        {price.unit && (
                          <span className="text-[11.5px] text-[var(--text-secondary)]">{price.unit}</span>
                        )}
                      </>
                    ) : (
                      <span className="text-xs font-medium text-[var(--text-secondary)]">цена не указана</span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold text-[var(--ocean)]">
                    Подробнее
                    <ChevronRight className="h-[13px] w-[13px]" aria-hidden />
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="mt-1.5 flex items-center justify-center gap-[5px]" data-carousel-dots>
        {tours.map((t, idx) => {
          const active = idx === activeIndex;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => scrollToCard(idx)}
              aria-label={`Тур ${idx + 1} из ${tours.length}`}
              aria-current={active ? 'true' : undefined}
              className={
                active
                  ? 'h-1.5 w-[18px] rounded-full bg-[var(--ocean)] transition-all'
                  : 'h-1.5 w-1.5 rounded-full bg-[#cbd5e1] transition-all hover:bg-[#94a3b8]'
              }
            />
          );
        })}
      </div>
    </div>
  );
}
