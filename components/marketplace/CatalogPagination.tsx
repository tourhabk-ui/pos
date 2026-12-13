import Link from 'next/link';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Пагинация каталога туров: одна строка «‹ 1 2 3 4 ›» настоящими ссылками
 * (Эскиз 13.12, шаг 5). Вместо бесконечного хвоста из текстовых туров под
 * карточками — страницы /catalog?page=N: у каждого тура остаётся ссылка в HTML,
 * а страница не растягивается на 24 000 px.
 *
 * Ссылки, а не кнопки: поисковик ходит по href, rel="prev"/"next" называет
 * соседей, aria-current="page" — текущую. Цель нажатия не меньше 44×44 px.
 * Строка не переносится: при многих страницах номера сжимаются в окно вокруг
 * текущей с первой и последней страницами («1 … 4 5 6 … 17»).
 */
export type PageSlot = number | 'gap';

/** Номера для строки: все, пока их не больше 5, иначе первая, окно ±1 и последняя. */
export function compactPageSlots(page: number, pages: number): PageSlot[] {
  if (pages <= 1) return [];
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = new Set<number>([1, pages, page - 1, page, page + 1]);
  const sorted = [...set].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out: PageSlot[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) out.push('gap');
    out.push(p);
  });
  return out;
}

const CELL =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border px-2 text-sm font-medium tabular-nums transition-colors';
const CELL_IDLE = 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]';
const CELL_ON = 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]';
const CELL_OFF = 'border-[var(--border)] text-[var(--text-muted)] opacity-50';

export function CatalogPagination({
  page,
  pages,
  hrefFor,
  onSelect,
}: {
  page: number;
  pages: number;
  /** Адрес страницы N: страница 1 — голый /catalog. */
  hrefFor: (n: number) => string;
  /** Выбор без перезагрузки (отфильтрованная выдача живёт в клиенте); без него — обычный переход по ссылке. */
  onSelect?: (n: number) => void;
}) {
  if (pages <= 1) return null;
  const click = (n: number) =>
    onSelect
      ? (e: ReactMouseEvent<HTMLAnchorElement>) => {
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onSelect(n);
        }
      : undefined;
  return (
    <nav aria-label="Страницы каталога" data-testid="catalog-pagination" className="mt-8 flex flex-nowrap items-center justify-center gap-1.5">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} rel="prev" aria-label="Предыдущая страница" onClick={click(page - 1)} className={CELL + ' ' + CELL_IDLE}>
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </Link>
      ) : (
        <span aria-hidden className={CELL + ' ' + CELL_OFF}><ChevronLeft className="h-4 w-4" /></span>
      )}
      {compactPageSlots(page, pages).map((slot, i) =>
        slot === 'gap' ? (
          <span key={'gap' + i} aria-hidden className="px-0.5 text-[var(--text-muted)]">…</span>
        ) : slot === page ? (
          <Link key={slot} href={hrefFor(slot)} aria-current="page" aria-label={'Страница ' + slot + ', текущая'} onClick={click(slot)} className={CELL + ' ' + CELL_ON}>
            {slot}
          </Link>
        ) : (
          <Link key={slot} href={hrefFor(slot)} aria-label={'Страница ' + slot} onClick={click(slot)} className={CELL + ' ' + CELL_IDLE}>
            {slot}
          </Link>
        ),
      )}
      {page < pages ? (
        <Link href={hrefFor(page + 1)} rel="next" aria-label="Следующая страница" onClick={click(page + 1)} className={CELL + ' ' + CELL_IDLE}>
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      ) : (
        <span aria-hidden className={CELL + ' ' + CELL_OFF}><ChevronRight className="h-4 w-4" /></span>
      )}
    </nav>
  );
}
