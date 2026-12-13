'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { compactPageSlots, narrowPageSlots, type PageSlot } from '@/lib/seo/catalog-paging';

/**
 * Пагинация каталога в одну строку «‹ 1 2 3 … 16 ›» (13.12, слово владельца
 * через Эскиза). Прежняя сетка из всех номеров занимала три строки на 16
 * страницах. Теперь:
 *  - кнопки не меньше 44×44 px, строка не переносится (flex-nowrap): на
 *    320 px — две стрелки и не больше трёх номеров (narrowPageSlots), с sm —
 *    не больше пяти слотов (compactPageSlots, lib/seo/catalog-paging);
 *  - номера — настоящие ссылки (<a href>): обходу и без JavaScript; клик
 *    человека перехватывается и остаётся в SPA-режиме;
 *  - `<nav aria-label>`, у текущей страницы `aria-current="page"`, у стрелок
 *    и номеров — подписи; недоступная стрелка — `aria-disabled`.
 * Общая для /places и /routes: один компонент, одна пагинация.
 */
export default function CatalogPagination({
  page,
  pages,
  hrefFor,
  onPage,
}: {
  page: number;
  pages: number;
  hrefFor: (page: number) => string;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  const slots = compactPageSlots(page, pages);
  const narrowSlots = narrowPageSlots(page, pages);
  // Без display: его задаёт набор (inline-flex / hidden sm:inline-flex), иначе `inline-flex` спорил бы с `hidden`.
  const btnBox = 'h-11 min-w-11 flex-none items-center justify-center rounded-lg px-2 text-sm';
  const btn = 'inline-flex ' + btnBox;
  const go = (target: number) => (e: React.MouseEvent) => { e.preventDefault(); onPage(target); };

  // Два набора номеров в одном <nav>: до sm — узкий (не больше трёх номеров,
  // narrowPageSlots), с sm — обычный. Скрытый набор — display:none, он не в
  // дереве доступности и не ловит фокус; ссылки обоих наборов есть в HTML.
  const renderSlots = (list: PageSlot[], visibility: string) => list.map((slot, i) =>
    slot === 'gap' ? (
      <span key={`${visibility}-gap-${i}`} className={`${visibility} h-11 w-5 flex-none items-center justify-center text-sm text-[var(--text-muted)]`} aria-hidden="true">…</span>
    ) : slot === page ? (
      <span key={`${visibility}-${slot}`} aria-current="page" aria-label={`Страница ${slot}, текущая`} className={visibility + ' ' + btnBox + ' bg-[var(--accent)] font-semibold text-[var(--on-accent)]'}>
        {slot}
      </span>
    ) : (
      <Link key={`${visibility}-${slot}`} href={hrefFor(slot)} onClick={go(slot)} aria-label={`Страница ${slot}`} className={visibility + ' ' + btnBox + ' text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'}>
        {slot}
      </Link>
    ),
  );

  return (
    <nav aria-label="Страницы каталога" className="mt-8 flex flex-nowrap items-center justify-center gap-0.5 sm:gap-1" data-testid="catalog-pagination">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} onClick={go(page - 1)} aria-label="Предыдущая страница" rel="prev" className={btn + ' border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : (
        <span aria-label="Предыдущая страница" aria-disabled="true" className={btn + ' border border-[var(--border)] opacity-40'}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
      {renderSlots(narrowSlots, 'inline-flex sm:hidden')}
      {renderSlots(slots, 'hidden sm:inline-flex')}
      {page < pages ? (
        <Link href={hrefFor(page + 1)} onClick={go(page + 1)} aria-label="Следующая страница" rel="next" className={btn + ' border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : (
        <span aria-label="Следующая страница" aria-disabled="true" className={btn + ' border border-[var(--border)] opacity-40'}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </span>
      )}
    </nav>
  );
}
