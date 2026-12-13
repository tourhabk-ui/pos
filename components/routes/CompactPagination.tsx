'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { compactPageItems } from '@/lib/seo/catalog-paging';

/*
 * Пагинация каталога /places в одну строку: «‹ 1 2 3 … 17 ›» (слово владельца
 * 13.12 через Эскиза). Все цели касания — не меньше 44×44 px, строка не
 * переносится (flex-nowrap) и на телефоне 360 px занимает не больше семи
 * элементов: соседей текущей страницы там заменяют стрелки, см.
 * compactPageItems. Номера и стрелки — настоящие ссылки (SEO-обход, как и
 * раньше); клик перехватывает клиент каталога. Текущая страница —
 * aria-current="page" и не ссылка.
 */
const TAP = 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-sm';

export default function CompactPagination({
  page, pages, pageHref, onPage,
}: {
  page: number;
  pages: number;
  pageHref: (p: number) => string;
  onPage: (p: number) => void;
}) {
  if (pages <= 1) return null;
  const items = compactPageItems(page, pages);
  const go = (p: number) => (e: React.MouseEvent) => { e.preventDefault(); onPage(p); };

  return (
    <nav
      aria-label="Страницы каталога"
      className="mt-8 flex flex-nowrap items-center justify-center gap-0.5"
      data-testid="places-pagination"
    >
      {page > 1 ? (
        <Link href={pageHref(page - 1)} onClick={go(page - 1)} aria-label="Предыдущая страница" rel="prev"
          className={TAP + ' text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
      ) : (
        <span aria-hidden="true" className={TAP + ' text-[var(--text-muted)] opacity-40'}>
          <ChevronLeft className="h-5 w-5" />
        </span>
      )}

      {items.map((it, i) => {
        if (it.kind === 'gap') {
          const vis = it.show === 'wide' ? 'hidden min-[480px]:inline-flex' : 'inline-flex min-[480px]:hidden';
          return (
            <span key={`gap-${i}`} aria-hidden="true" className={vis + ' min-h-[44px] w-5 items-center justify-center text-sm text-[var(--text-muted)]'}>…</span>
          );
        }
        const vis = it.show === 'wide' ? 'hidden min-[480px]:inline-flex' : 'inline-flex';
        const base = vis + ' min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-sm';
        return it.n === page ? (
          <span key={it.n} aria-current="page" aria-label={`Страница ${it.n}, текущая`}
            className={base + ' bg-[var(--accent)] font-semibold text-[var(--on-accent)]'}>
            {it.n}
          </span>
        ) : (
          <Link key={it.n} href={pageHref(it.n)} onClick={go(it.n)} aria-label={`Страница ${it.n}`}
            className={base + ' text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}>
            {it.n}
          </Link>
        );
      })}

      {page < pages ? (
        <Link href={pageHref(page + 1)} onClick={go(page + 1)} aria-label="Следующая страница" rel="next"
          className={TAP + ' text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </Link>
      ) : (
        <span aria-hidden="true" className={TAP + ' text-[var(--text-muted)] opacity-40'}>
          <ChevronRight className="h-5 w-5" />
        </span>
      )}
    </nav>
  );
}
