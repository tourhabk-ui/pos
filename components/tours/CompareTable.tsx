'use client';

/**
 * Таблица сравнения туров (#5021). Колонки — туры в порядке человека, строки —
 * записанные факты. «Лучшего» нет: отметка строки говорит только, совпало ли.
 *
 * На телефоне название строки стоит над клетками: так два тура видны целиком
 * без прокрутки вбок, а третий и четвёртый листаются внутри таблицы. Имена
 * туров едут за человеком вниз узкой полосой — иначе к «Условиям отмены» уже
 * не видно, где чей столбец.
 */
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import { COMPARE_FOLDED_LINES, comparePath, type CompareTableData } from '@/lib/tours/compare-page';
import { CompareClear } from '@/components/tours/CompareClear';
import { removeCompareTours } from '@/lib/tours/compare-selection';
import { photoSrc } from '@/lib/images/variant';

const ROW = 'grid grid-cols-[repeat(var(--n),minmax(0,1fr))] lg:grid-cols-[11rem_repeat(var(--n),minmax(0,1fr))]';

function CompareOfflinePhoto({ photo }: { photo: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  if (photo && !failed) {
    return <Image src={photoSrc(photo, 640)} alt="" fill className="object-cover" sizes="(max-width: 1024px) 50vw, 25vw" onError={() => setFailed(true)} />;
  }
  return (
    <span className="absolute inset-0 flex items-center justify-center px-2 text-center text-[13px] leading-snug text-[var(--text-secondary)]">
      Фото без сети недоступно
    </span>
  );
}

export function CompareTable({ data, offline = false }: { data: CompareTableData; offline?: boolean }) {
  const { columns, rows } = data;
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [stripShown, setStripShown] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const folded = (k: string) => (COMPARE_FOLDED_LINES as readonly string[]).includes(k);
  const sameCount = rows.filter((r) => r.same).length;
  const shown = (onlyDiff ? rows.filter((r) => !r.same) : rows).filter((r) => moreOpen || !folded(String(r.key)));
  const foldedCount = rows.filter((r) => folded(String(r.key))).length;

  useEffect(() => {
    const el = head.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setStripShown(!e.isIntersecting && e.boundingClientRect.top < 0), { rootMargin: '-64px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const syncStrip = () => {
    if (strip.current && scroller.current) strip.current.scrollLeft = scroller.current.scrollLeft;
  };
  useEffect(syncStrip, [stripShown]);

  const n = columns.length;
  // На телефоне при трёх турах: два столбца целиком и край третьего 64 px.
  const grid = { '--n': n, '--w': n > 2 ? `calc(${n} * (100% - 64px) / 2)` : '100%' } as CSSProperties;
  const inner = 'w-[var(--w)] lg:w-full';

  return (
    <div style={grid}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
      {sameCount > 0 && (
        <label className="inline-flex min-h-[44px] items-center gap-3 text-sm text-[var(--text-primary)] cursor-pointer">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} className="w-5 h-5 accent-[var(--accent)]" />
          Только отличия
        </label>
      )}
        <CompareClear />
      </div>
      {n > 2 && (
        <p className="mb-3 text-sm text-[var(--text-secondary)] lg:hidden" data-testid="compare-scroll-hint">
          Показаны 2 из {n} туров → листайте таблицу вбок
        </p>
      )}

      <div className="sticky top-[52px] z-20 h-0" aria-hidden>
        {stripShown && (
          <div ref={strip} className="overflow-hidden rounded-b-lg border border-t-0 border-[var(--border)] bg-[var(--bg-card)] shadow-sm" data-testid="compare-strip">
            <div className={`${ROW} ${inner}`}>
              <span className="hidden lg:block" />
              {columns.map((c) => (
                <span key={c.id} className="min-w-0 px-3 py-2">
                  <span className="line-clamp-2 text-xs font-semibold leading-snug text-[var(--text-primary)]">{c.title}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={syncStrip}
        className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-card)]"
        {...(n > 2 ? { tabIndex: 0, role: 'region', 'aria-label': 'Таблица сравнения, листается вбок' } : {})}
      >
        <div role="table" aria-label="Сравнение туров" className={inner}>
          <div role="rowgroup">
            <div role="row" ref={head} className={ROW}>
              <span role="columnheader" className="sr-only lg:not-sr-only lg:p-4 text-sm text-[var(--text-secondary)]">Тур</span>
              {columns.map((c) => {
                const rest = columns.filter((x) => x.id !== c.id).map((x) => x.id);
                return (
                  <div role="columnheader" key={c.id} className="flex flex-col gap-2 p-3 lg:p-4 min-w-0">
                    <div className="relative aspect-[4/3] lg:aspect-[16/9] overflow-hidden rounded-lg bg-[var(--bg-hover)]">
                      {offline ? <CompareOfflinePhoto key={c.photo ?? ''} photo={c.photo} /> : c.photo && (
                        <Image src={photoSrc(c.photo, 640)} alt="" fill className="object-cover" sizes="(max-width: 1024px) 50vw, 25vw" />
                      )}
                      <Link
                        href={comparePath(rest)}
                        replace
                        scroll={false}
                        onClick={() => removeCompareTours([c.id])}
                        aria-label={`Убрать из сравнения: ${c.title}`}
                        className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <X className="w-4 h-4" aria-hidden />
                      </Link>
                    </div>
                    <Link href={c.href} className="text-sm lg:text-base font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] text-balance break-words">
                      {c.title}
                    </Link>
                    <Link href={c.href} tabIndex={-1} aria-hidden className="ds-btn ds-btn-secondary mt-auto w-full justify-center px-2 text-sm">Открыть тур</Link>
                  </div>
                );
              })}
            </div>
          </div>

          <div role="rowgroup">
            {shown.map((r) => (
              <div role="row" key={r.key} data-row={r.key} className={`${ROW} border-t border-[var(--border)]`}>
                <div role="rowheader" className="col-span-full lg:col-span-1 bg-[var(--bg-hover)] lg:bg-transparent px-3 py-2 lg:p-4">
                  {/* Заголовок стоит на месте, пока столбцы листаются вбок. */}
                  <span className="sticky left-3 inline-block max-w-[calc(100vw-4rem)] lg:static lg:max-w-none">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">{r.heading}</span>
                    {r.mark && <span className="ml-2 lg:ml-0 lg:block text-xs text-[var(--text-secondary)]">{r.mark}</span>}
                    {r.note && <span className="block text-xs leading-snug text-[var(--text-secondary)]">{r.note}</span>}
                  </span>
                </div>
                {r.cells.map((cell, i) => (
                  <div role="cell" key={columns[i].id} className={`min-w-0 break-words px-3 py-3 lg:p-4 text-sm leading-relaxed ${cell.missing ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'} ${i > 0 ? 'border-l border-[var(--border)]' : 'lg:border-l lg:border-[var(--border)]'}`}>
                    {r.key === 'operator' && columns[i].operatorName && (
                      columns[i].operatorHref
                        ? <Link href={columns[i].operatorHref ?? ''} className="block font-medium text-[var(--ocean)] underline underline-offset-2">{columns[i].operatorName}</Link>
                        : <span className="block font-medium">{columns[i].operatorName}</span>
                    )}
                    {/* Оператор — только имя: без «проверен платформой» и реквизитов. */}
                    {r.key === 'operator' && columns[i].operatorName ? null : cell.items
                      ? <ul className="list-disc space-y-1 pl-4">{cell.items.map((x, k) => <li key={k}>{x}</li>)}</ul>
                      : cell.missing
                        ? <span><span aria-hidden>{cell.text === '—' ? '—' : cell.text}</span><span className="sr-only">не записано</span></span>
                        : <span className="whitespace-pre-line">{cell.text}</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      {foldedCount > 0 && (
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          className="mt-3 inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--accent)] underline underline-offset-2"
        >
          {moreOpen ? 'Свернуть: как попасть, программа и условия отмены' : 'Как попасть, программа и условия отмены ›'}
        </button>
      )}
      <p className="mt-2 text-xs text-[var(--text-secondary)]">«—» значит, что данных в карточке тура нет. Условия подтверждает оператор.</p>
    </div>
  );
}
