import Link from 'next/link';
import { groupOffersByCompany, offerDatesPhrase, offersSummary, OFFER_ORDER_NOTE_GROUPED_RU } from '@/lib/tours/offer-order';
import {
  AVACH_QUIETER,
  AVACH_ROAD,
  AVACH_WHAT_TO_BRING,
  AVACH_WHEN_TO_GO,
  MCHS_REGISTRATION,
} from '@/lib/places/place-first-sample';

const blockCls =
  'mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4 scroll-mt-[calc(var(--header-bottom)+8px)]';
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
        {AVACH_ROAD.nowNote} <Link href={AVACH_ROAD.nowLink.href} className="text-[var(--ocean)] underline">{AVACH_ROAD.nowLink.label}</Link>.
      </p>
      <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]" data-place-first="when">
        <b className="text-[var(--text-primary)]">Когда ехать. </b>
        {AVACH_WHEN_TO_GO.text} <Source label={AVACH_WHEN_TO_GO.source.label} url={AVACH_WHEN_TO_GO.source.url} />
      </p>
    </div>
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
