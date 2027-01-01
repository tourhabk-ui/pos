import { moreExcursionsLabel, tripsterDatesLine, tripsterMetaLine, type PlaceTripsterBlockData } from '@/lib/integrations/tripster-place-excursions';
import { tripsterPhotoProxyPath } from '@/lib/integrations/tripster-photo-url';

/**
 * Блок «Экскурсии на Tripster» на странице места — компактные карточки
 * в стиле Ведара с превью-фото (одобрено владельцем 19.12.2026:
 * «да согласен с твоим планом по трипстеру»).
 *
 * Серверный компонент без JS: раскрытие — нативные <details>. Весь список,
 * включая свёрнутое содержимое и экскурсии под «Ещё N экскурсий к этому
 * месту», есть в серверном HTML.
 *
 * Отдельная секция после «Маршруты и места рядом» и перед «Вопросы и
 * ответы». Блок «Туры к этому месту» не меняется.
 * Ссылки на общий каталог Tripster нет.
 * Маркировка — строка из ответа партнёрского API; без неё блок не рисуется.
 */

const cardLink =
  'group flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-2.5 no-underline transition-colors duration-200 hover:bg-[var(--bg-hover)]';

function ExcursionCard({ item }: { item: PlaceTripsterBlockData['items'][number] }) {
  const cleanTitle = item.title.replace(/\u00a0/g, ' ');
  const meta = tripsterMetaLine(item);
  const dates = tripsterDatesLine(item.dates);
  const photoUrl = tripsterPhotoProxyPath(item.photoUrl);
  return (
    <li className="list-none">
      <a href={item.url} target="_blank" rel="sponsored nofollow noopener noreferrer" className={cardLink}>
        {photoUrl && (
          /* eslint-disable-next-line @next/next/no-img-element -- превью экскурсии Tripster через same-origin /api/images/tripster */
          <img
            src={photoUrl}
            alt=""
            width={88}
            height={68}
            loading="lazy"
            decoding="async"
            className="h-[68px] w-[88px] shrink-0 rounded-lg bg-[var(--bg-muted,var(--bg-hover))] object-cover"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-3 block text-[14px] font-semibold leading-[1.3] text-[var(--ocean)] [overflow-wrap:anywhere] group-hover:underline">
            {cleanTitle}
          </span>
          {meta && <span className="mt-1 block text-[12px] leading-[1.35] text-[var(--text-secondary)]">{meta}</span>}
          {dates && (
            <span className="mt-0.5 block text-[11px] leading-[1.35] text-[var(--text-secondary)]" data-tripster-dates>
              {dates}
            </span>
          )}
        </span>
        <span aria-hidden="true" className="mt-0.5 shrink-0 text-[16px] leading-none text-[var(--text-muted)]">↗</span>
      </a>
    </li>
  );
}

export default function PlaceTripsterExcursions({ data, embedded = false }: { data: PlaceTripsterBlockData | null | undefined; /** Внутри колонки чтения, сразу после туров: без полей карточки места. */ embedded?: boolean }) {
  if (!data || data.items.length === 0 || !data.disclosure || !/erid:\s*\S+/.test(data.disclosure)) return null;
  const [first, ...rest] = data.items;
  return (
    <section
      id="place-tripster"
      data-place-block="tripster"
      aria-label="Экскурсии на Tripster, реклама"
      className={`${embedded ? '' : 'mx-4 mt-3 '}overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-card)] scroll-mt-[calc(var(--header-bottom)+8px)]`}
    >
      <details className="group/tripster">
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
          <span className="text-[17px] font-bold leading-[1.25] text-[var(--text-primary)]">Экскурсии на Tripster</span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="rounded border border-[var(--border)] px-1.5 py-px text-[12px] text-[var(--text-secondary)]">Реклама</span>
            <span aria-hidden="true" className="text-[18px] leading-none text-[var(--text-muted)] group-open/tripster:hidden">›</span>
            <span aria-hidden="true" className="hidden text-[18px] leading-none text-[var(--text-muted)] group-open/tripster:inline">⌃</span>
          </span>
        </summary>
        <div className="border-t border-[var(--border)] p-3">
          <ul className="m-0 list-none p-0">
            <ExcursionCard item={first} />
          </ul>
          {rest.length > 0 && (
            <details className="group/more mt-2">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1 px-1 text-[14px] text-[var(--text-secondary)] [&::-webkit-details-marker]:hidden">
                {moreExcursionsLabel(rest.length)}
                <span aria-hidden="true" className="group-open/more:hidden">›</span>
                <span aria-hidden="true" className="hidden group-open/more:inline">⌃</span>
              </summary>
              <ul className="m-0 mt-1 list-none space-y-2.5 p-0">
                {rest.map(item => <ExcursionCard key={item.id} item={item} />)}
              </ul>
            </details>
          )}
          <p className="m-0 px-1 pt-2.5 text-[11px] leading-[1.4] text-[var(--text-secondary)]" data-tripster-disclosure>
            {data.disclosure}
          </p>
        </div>
      </details>
    </section>
  );
}
