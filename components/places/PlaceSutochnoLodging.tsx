import {
  formatRub,
  optionsCountLabel,
  placeLodgingMetaLine,
  type PlaceLodgingBlockData,
  type PlaceLodgingItem,
} from '@/lib/lodging/place-nearby';

/**
 * Компактный SSR-блок «Где остановиться рядом» (Суточно.ру) на странице места.
 *
 * Серверный компонент без JS: раскрытие — нативный <details>, свёрнутый по
 * умолчанию, чтобы не перегружать карточку места и не затмевать собственные
 * туры операторов Ведара (#tours). Все карточки, цены и ссылки уже в SSR HTML.
 *
 * Размещается строго ниже «Туры к этому месту» (#tours) и блока Tripster.
 * Без валидной маркировки (Реклама + erid) и без реальных вариантов рядом
 * блок не рендерится вовсе.
 */

const cardLink =
  'group flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-2.5 no-underline transition-colors duration-200 hover:bg-[var(--bg-hover)]';

function LodgingCard({ item }: { item: PlaceLodgingItem }) {
  const cleanTitle = item.title.replace(/\u00a0/g, ' ');
  const meta = placeLodgingMetaLine(item);
  const photoUrl = typeof item.photo === 'string' && item.photo.startsWith('https://') ? item.photo : null;

  return (
    <li className="list-none">
      <a
        href={item.href}
        target="_blank"
        rel="sponsored nofollow noopener noreferrer"
        className={cardLink}
      >
        {photoUrl && (
          /* eslint-disable-next-line @next/next/no-img-element -- внешнее превью с CDN Суточно.ру (разрешено Travelpayouts #260647), без проксирования */
          <img
            src={photoUrl}
            alt=""
            width={88}
            height={68}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-[68px] w-[88px] shrink-0 rounded-lg bg-[var(--bg-muted,var(--bg-hover))] object-cover"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block text-[14px] font-semibold leading-[1.3] text-[var(--ocean)] [overflow-wrap:anywhere] group-hover:underline">
            {cleanTitle}
          </span>
          {meta && (
            <span className="mt-1 block text-[12px] leading-[1.35] text-[var(--text-secondary)]">
              {meta}
            </span>
          )}
          <span className="mt-1 block text-[13px] font-semibold leading-[1.3] text-[var(--text-primary)] tabular-nums">
            от {formatRub(item.nightPrice)} / ночь
            <span className="ml-1.5 text-[11px] font-normal text-[var(--text-secondary)]">
              на {item.priceDate}
            </span>
          </span>
        </span>
        <span aria-hidden="true" className="mt-0.5 shrink-0 text-[16px] leading-none text-[var(--text-muted)]">↗</span>
      </a>
    </li>
  );
}

export default function PlaceSutochnoLodging({ data }: { data: PlaceLodgingBlockData | null | undefined }) {
  if (!data || data.items.length === 0 || !data.disclosure || !/erid:\s*\S+/.test(data.disclosure)) {
    return null;
  }

  return (
    <section
      id="place-sutochno"
      data-place-block="sutochno"
      aria-label="Где остановиться рядом, реклама"
      className="mx-4 mt-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-card)] scroll-mt-[calc(var(--header-bottom)+8px)]"
    >
      <details className="group/sutochno">
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block text-[17px] font-bold leading-[1.25] text-[var(--text-primary)]">
              Где остановиться рядом
            </span>
            <span className="mt-0.5 block text-[12px] leading-[1.3] text-[var(--text-secondary)] tabular-nums">
              {optionsCountLabel(data.items.length)} · от {formatRub(data.minPrice)}/ночь
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="rounded border border-[var(--border)] px-1.5 py-px text-[12px] text-[var(--text-secondary)]">
              Реклама
            </span>
            <span aria-hidden="true" className="text-[18px] leading-none text-[var(--text-muted)] group-open/sutochno:hidden">›</span>
            <span aria-hidden="true" className="hidden text-[18px] leading-none text-[var(--text-muted)] group-open/sutochno:inline">⌃</span>
          </span>
        </summary>
        <div className="border-t border-[var(--border)] p-3">
          <ul className="m-0 list-none space-y-2.5 p-0">
            {data.items.map((item) => (
              <LodgingCard key={item.id} item={item} />
            ))}
          </ul>
          <p
            className="m-0 px-1 pt-2.5 text-[11px] leading-[1.4] text-[var(--text-secondary)]"
            data-sutochno-disclosure
          >
            {data.disclosure}
          </p>
        </div>
      </details>
    </section>
  );
}
