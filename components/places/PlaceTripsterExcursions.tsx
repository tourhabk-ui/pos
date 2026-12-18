import { moreExcursionsLabel, tripsterDatesLine, tripsterMetaLine, type PlaceTripsterBlockData } from '@/lib/integrations/tripster-place-excursions';

/**
 * Блок «Экскурсии на Tripster» на странице места — по макету Эскиза,
 * одобренному владельцем 18.12.2026 («Да, одобряю такой блок Tripster на
 * страницах мест»).
 *
 * Серверный компонент без JS: раскрытие — нативные <details>. Весь список,
 * включая свёрнутое содержимое и экскурсии под «Ещё N экскурсий к этому
 * месту», есть в серверном HTML.
 *
 * Отдельная карточка после «Маршруты и места рядом» и перед «Вопросы и
 * ответы». Блок «Туры к этому месту» не меняется.
 * Без фото и без размера группы. Ссылки на общий каталог Tripster нет.
 * Маркировка — строка из ответа партнёрского API; без неё блок не рисуется.
 */

const rowLink = 'flex min-h-[56px] items-center justify-between gap-3 py-2.5 no-underline';

function Row({ item }: { item: PlaceTripsterBlockData['items'][number] }) {
  const meta = tripsterMetaLine(item);
  const dates = tripsterDatesLine(item.dates);
  return (
    <li className="border-b border-[var(--border)]">
      <a href={item.url} target="_blank" rel="sponsored nofollow noopener noreferrer" className={rowLink}>
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold leading-[1.3] text-[var(--ocean)] [overflow-wrap:anywhere]">
            {item.title.replace(/\u00a0/g, ' ')}
          </span>
          {meta && <span className="mt-[3px] block text-[13px] text-[var(--text-secondary)]">{meta}</span>}
          {dates && <span className="mt-[2px] block text-[12px] text-[var(--text-secondary)]" data-tripster-dates>{dates}</span>}
        </span>
        <span aria-hidden="true" className="shrink-0 text-[18px] text-[var(--text-muted)]">↗</span>
      </a>
    </li>
  );
}

export default function PlaceTripsterExcursions({ data }: { data: PlaceTripsterBlockData | null | undefined }) {
  if (!data || data.items.length === 0 || !data.disclosure || !/erid:\s*\S+/.test(data.disclosure)) return null;
  const [first, ...rest] = data.items;
  return (
    <section
      id="place-tripster"
      data-place-block="tripster"
      aria-label="Экскурсии на Tripster, реклама"
      className="mx-4 mt-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-card)] scroll-mt-[calc(var(--header-h)+8px)]"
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
        <div className="border-t border-[var(--border)]">
          <ul className="m-0 list-none px-4">
            <Row item={first} />
          </ul>
          {rest.length > 0 && (
            <details className="group/more px-4">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1 text-[14px] text-[var(--text-secondary)] [&::-webkit-details-marker]:hidden">
                {moreExcursionsLabel(rest.length)}
                <span aria-hidden="true" className="group-open/more:hidden">›</span>
                <span aria-hidden="true" className="hidden group-open/more:inline">⌃</span>
              </summary>
              <ul className="m-0 list-none border-t border-[var(--border)] p-0">
                {rest.map(item => <Row key={item.id} item={item} />)}
              </ul>
            </details>
          )}
          <p className="m-0 px-4 pb-2.5 pt-1 text-[11px] leading-[1.4] text-[var(--text-secondary)]" data-tripster-disclosure>
            {data.disclosure}
          </p>
        </div>
      </details>
    </section>
  );
}
