import Link from 'next/link';
import type { PlaceTour } from '@/components/places/types';
import { tourPath } from '@/lib/tours/tour-url';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { cardDuration } from '@/lib/tours/card-facts';
import { groupOffersByCompany, offerDatesPhrase, offersSummary, OFFER_ORDER_NOTE_GROUPED_RU } from '@/lib/tours/offer-order';
import { groupSizeWords } from '@/lib/places/place-first-group-words';
import type { TourGroupSize } from '@/lib/places/place-first-group-size';
import {
  AVACH_QUIETER,
  AVACH_ROAD,
  AVACH_WHAT_TO_BRING,
  AVACH_WHEN_TO_GO,
  MCHS_REGISTRATION,
} from '@/lib/places/place-first-sample';

const blockCls =
  'mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4 scroll-mt-[calc(var(--header-h)+8px)]';
const h2Cls = 'mb-2 text-[19px] font-bold leading-tight text-[var(--text-primary)]';
const srcCls = 'text-sm text-[var(--text-muted)] underline';

function Source({ label, url }: { label: string; url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={srcCls}>
      Источник: {label}
    </a>
  );
}

/** Дополнение к «О месте и как добраться»: дорога и когда ехать, с источниками. */
export function AvachHowAndWhen() {
  return (
    <div className="space-y-2" data-place-first="how-when">
      <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]">
        {AVACH_ROAD.text} <Source label={AVACH_ROAD.source.label} url={AVACH_ROAD.source.url} />
      </p>
      <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]">
        {AVACH_ROAD.laterNote} <Source label={AVACH_ROAD.laterSource.label} url={AVACH_ROAD.laterSource.url} />
      </p>
      <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]" data-place-first="when">
        <b className="text-[var(--text-primary)]">Когда ехать. </b>
        {AVACH_WHEN_TO_GO.text} <Source label={AVACH_WHEN_TO_GO.source.label} url={AVACH_WHEN_TO_GO.source.url} />
      </p>
    </div>
  );
}

type Row = PlaceTour & { partnerName: string };

/**
 * Сравнение туров к месту у разных операторов: цена, даты, размер группы.
 * Только туры, которые карточка места уже показывает в «Туры к этому месту»
 * (связь «к этому месту»), в том же порядке правила 1в.
 */
export function AvachTourCompare({
  tours,
  day,
  groups,
  placeName,
  failed = false,
}: {
  tours: PlaceTour[];
  day: string;
  groups: Record<string, TourGroupSize>;
  placeName: string;
  failed?: boolean;
}) {
  if (failed) {
    return (
      <section id="tours" className={blockCls} data-place-block="tour-compare" aria-label={`Туры к месту «${placeName}» у разных операторов`}>
        <h2 className={h2Cls}>Туры к этому месту: сравнение операторов</h2>
        <p className="text-sm text-[var(--warning)]">
          Туры к этому месту не загрузились — это сбой, а не «туров нет». Обновите страницу позже.
        </p>
      </section>
    );
  }
  const here = tours.filter((t) => t.linkKind === 'main_place' || t.linkKind === 'waypoint');
  if (here.length === 0) return null;
  const rows: Row[] = here.map((t) => ({ ...t, partnerName: t.operatorName }));
  const ordered = groupOffersByCompany(rows, { day }).flatMap((g) => g.tours);
  const companies = new Set(here.map((t) => t.partnerId)).size;

  const cells = (t: Row) => ({
    price: priceWithUnitWords(t.basePrice, t.priceUnit) ?? 'цена не указана',
    dates: offerDatesPhrase(
      {
        nearestFreeDate: t.nearestFreeDate,
        keepsSchedule: t.keepsSchedule,
        season_start: t.seasonStart,
        season_end: t.seasonEnd,
        duration_type: t.durationType,
        multi_day_count: t.multiDayCount,
        duration_hours: t.durationHours,
      },
      day,
      'ok',
    ),
    group: groupSizeWords(groups[t.id]),
    duration: cardDuration({ duration_type: t.durationType, multi_day_count: t.multiDayCount, duration_hours: t.durationHours }),
  });

  return (
    <section id="tours" className={blockCls} data-place-block="tour-compare" aria-label={`Туры к месту «${placeName}» у разных операторов`}>
      <h2 className={h2Cls}>Туры к этому месту: сравнение операторов</h2>
      <p className="text-sm text-[var(--text-secondary)]">{offersSummary(here.length, companies)}</p>
      <details className="group text-xs text-[var(--text-muted)]" data-order-note>
        <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 font-medium text-[var(--ocean)] [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px] leading-none">?</span>
          Как устроен список
        </summary>
        <p className="pb-1">{OFFER_ORDER_NOTE_GROUPED_RU}</p>
      </details>

      {/* Узкий экран: карточка на тур, факты подписаны. */}
      <ul className="mt-2 space-y-2 md:hidden" data-compare-cards>
        {ordered.map((t) => {
          const c = cells(t);
          return (
            <li key={t.id} className="rounded-lg border border-[var(--border)] px-3 py-2">
              <p className="text-xs font-semibold text-[var(--text-muted)]">{t.operatorName}</p>
              <a href={tourPath(t)} className="mt-0.5 flex min-h-[44px] items-center text-[15px] font-semibold text-[var(--ocean)]">
                {t.title}
              </a>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-[var(--text-secondary)]">Цена</dt>
                <dd className="font-semibold text-[var(--text-primary)]">{c.price}</dd>
                <dt className="text-[var(--text-secondary)]">Даты</dt>
                <dd className="text-[var(--text-primary)]">{c.dates}</dd>
                {c.group && (
                  <>
                    <dt className="text-[var(--text-secondary)]">Группа</dt>
                    <dd className="text-[var(--text-primary)]">{c.group}</dd>
                  </>
                )}
                {c.duration && (
                  <>
                    <dt className="text-[var(--text-secondary)]">Длительность</dt>
                    <dd className="text-[var(--text-primary)]">{c.duration}</dd>
                  </>
                )}
              </dl>
            </li>
          );
        })}
      </ul>

      {/* Широкий экран: таблица, операторы рядом. */}
      <div className="mt-2 hidden overflow-x-auto md:block" data-compare-table>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left text-[13px] text-[var(--text-muted)]">
              <th scope="col" className="py-2 pr-3 font-semibold">Оператор</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Тур</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Цена</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Даты</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Группа</th>
              <th scope="col" className="py-2 font-semibold">Длительность</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((t) => {
              const c = cells(t);
              return (
                <tr key={t.id} className="border-b border-[var(--border)] align-top last:border-0">
                  <td className="py-2 pr-3 font-semibold text-[var(--text-primary)]">{t.operatorName}</td>
                  <td className="py-2 pr-3">
                    <a href={tourPath(t)} className="font-medium text-[var(--ocean)] hover:underline">{t.title}</a>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap font-semibold text-[var(--text-primary)]">{c.price}</td>
                  <td className="py-2 pr-3 text-[var(--text-primary)]">{c.dates}</td>
                  <td className="py-2 pr-3 text-[var(--text-primary)]">{c.group ?? ''}</td>
                  <td className="py-2 text-[var(--text-primary)]">{c.duration ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--text-muted)]">
        Цены и даты — из карточек туров наших операторов. Итог и наличие мест подтверждает оператор.
      </p>
    </section>
  );
}

/** Забота о месте: правила, что взять, регистрация в МЧС. Закрытия самого места сейчас нет — блока закрытия нет. */
export function AvachPlaceCare({ rules }: { rules: string | null }) {
  const ruleLines = (rules ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  return (
    <section id="place-care" className={blockCls} data-place-block="place-care">
      <h2 className={h2Cls}>Как беречь это место</h2>
      {ruleLines.length > 0 && (
        <div data-place-care="rules">
          <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">Правила поведения</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-[var(--text-secondary)]">
            {ruleLines.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
      )}
      <div className="mt-3" data-place-care="bring">
        <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">Что взять с собой</h3>
        <p className="text-xs text-[var(--text-muted)]">По спискам операторов в карточках туров к этому месту.</p>
        <ul className="mt-1 space-y-2">
          {AVACH_WHAT_TO_BRING.map((b) => (
            <li key={b.href} className="text-sm leading-relaxed text-[var(--text-secondary)]">
              <a href={b.href} className="font-medium text-[var(--ocean)] hover:underline">{b.tour}</a>
              <span className="text-[var(--text-muted)]"> · {b.operator}</span>
              <span className="block">{b.items.join(', ')}.</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-3" data-place-care="mchs">
        <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">Регистрация группы в МЧС</h3>
        <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]">{MCHS_REGISTRATION.text}</p>
        <a href={MCHS_REGISTRATION.href} className="inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)]">
          Регистрация в МЧС ›
        </a>
      </div>
    </section>
  );
}

/** «Похожее, но спокойнее»: редкие места, у которых есть своя страница. */
export function AvachQuieter() {
  if (AVACH_QUIETER.length === 0) return null;
  return (
    <section id="quieter" className={blockCls} data-place-block="quieter">
      <h2 className={h2Cls}>Похожее, но спокойнее</h2>
      <p className="text-sm text-[var(--text-secondary)]">
        Горные места, куда из 20 крупных операторов Камчатки возят один–три.
      </p>
      <ul className="mt-1">
        {AVACH_QUIETER.map((p) => (
          <li key={p.slug}>
            <Link
              href={`/places/${p.slug}`}
              className="flex min-h-[44px] items-center justify-between gap-3 border-b border-[var(--border)] py-2 text-[15px] text-[var(--text-primary)] last:border-0 hover:text-[var(--ocean)]"
            >
              <span className="min-w-0 flex-1">{p.name}</span>
              <span className="shrink-0 text-xs text-[var(--text-muted)]">{p.note}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
