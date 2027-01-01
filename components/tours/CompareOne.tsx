'use client';

import Link from 'next/link';
import { X } from 'lucide-react';
import type { CompareTableData } from '@/lib/tours/compare-page';
import { comparePath } from '@/lib/tours/compare-page';
import { photoSrc } from '@/lib/images/variant';
import { removeCompareTours } from '@/lib/tours/compare-selection';
import { CompareClear } from '@/components/tours/CompareClear';

/** В сравнении один тур: его карточка, место для второго и путь в каталог. */
export function CompareOne({ data }: { data: CompareTableData }) {
  const c = data.columns[0];
  const none = <span><span aria-hidden>—</span><span className="sr-only">не записано</span></span>;
  const cell = (key: string) => {
    const r = data.rows.find((x) => String(x.key) === key);
    const v = r?.cells[0];
    if (!v || v.missing) return none;
    return v.items ? v.items.join(', ') : v.text;
  };
  const operator = c.operatorName ?? none;
  return (
    <div data-testid="compare-one">
      <div className="mb-4 flex items-center gap-3"><p className="max-w-2xl text-[var(--text-secondary)]">Пока выбран один тур. Добавьте ещё один — и они встанут рядом.</p><CompareClear /></div>
      <div className="grid grid-cols-2 gap-3 lg:max-w-2xl">
        <div className="relative flex flex-col rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3">
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-[var(--bg-hover)]">
            {c.photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoSrc(c.photo, 640)} alt="" className="h-full w-full object-cover" />
            )}
          </div>
          <Link
            href={comparePath([])}
            replace
            onClick={() => removeCompareTours([c.id])}
            aria-label={`Убрать из сравнения: ${c.title}`}
            className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
          >
            <X className="w-4 h-4" aria-hidden />
          </Link>
          <Link href={c.href} className="mt-2 text-sm font-semibold leading-snug text-[var(--text-primary)]">{c.title}</Link>
        </div>
        <div className="grid min-h-[180px] place-items-center rounded-lg border-2 border-dashed border-[var(--border)] p-3 text-center text-sm text-[var(--text-secondary)]">
          Место для второго тура
        </div>
      </div>
      <dl className="mt-3 space-y-1 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-4 text-sm lg:max-w-2xl">
        <div className="flex gap-2"><dt className="font-semibold">Цена</dt><dd>{cell('price')}</dd></div>
        <div className="flex gap-2"><dt className="font-semibold">Длительность</dt><dd>{cell('duration')}</dd></div>
        <div className="flex gap-2"><dt className="font-semibold">Оператор</dt><dd>{operator}</dd></div>
      </dl>
      <Link href="/catalog" className="ds-btn ds-btn-primary mt-4 w-full justify-center lg:w-auto">Выбрать ещё тур в каталоге</Link>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">На странице любого тура нажмите «Сравнить» под ценой.</p>
    </div>
  );
}
