/**
 * /catalog/compare?ids=61,70 — 2–4 тура рядом для человека (#5021).
 *
 * Факты и правило — те же, что у compare_tours Кузьмича: записанное рядом,
 * порядок выбрал человек, «лучшего» нет (§0). Вход не нужен. Туры только с
 * витрины; снятый назван словами, а не пропадает молча.
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { CatalogFooter } from '@/components/marketplace/CatalogFooter';
import { CompareForget } from '@/components/tours/CompareForget';
import { CompareTable } from '@/components/tours/CompareTable';
import { pageContainer } from '@/lib/layout/page-width';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { COMPARE_MAX_TOURS, COMPARE_MIN_TOURS } from '@/lib/tours/compare-input';
import { compareRowsOf, loadCompareFacts, loadComparePhotos } from '@/lib/tours/compare-load';
import {
  compareTable, parseCompareIds, parseComparePeople, type CompareTableData,
} from '@/lib/tours/compare-page';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Сравнение туров',
  // Сравнения произвольные: индексировать нечего.
  robots: { index: false, follow: true },
};

type Loaded = { data: CompareTableData; missing: number[] } | 'failed';

async function load(ids: readonly number[], people: number | null): Promise<Loaded> {
  try {
    const [facts, photos] = await Promise.all([
      loadCompareFacts(ids),
      loadComparePhotos(ids).catch((err: unknown) => {
        logSwallowedFailure('catalog-compare', 'снимки туров', err);
        return new Map<number, string>();
      }),
    ]);
    const today = kamchatkaToday();
    const kept = ids.flatMap((id) => facts.get(id) ?? []);
    const rows = await compareRowsOf(kept, { people, today, price: true, slot: true });
    return { data: compareTable(rows, { people, today, photos }), missing: ids.filter((id) => !facts.has(id)) };
  } catch (err) {
    logSwallowedFailure('catalog-compare', 'сравнение туров', err);
    return 'failed';
  }
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="ds-card p-6 max-w-2xl space-y-4">
      <p className="text-[var(--text-primary)]">{children}</p>
      <Link href="/catalog" className="ds-btn ds-btn-primary">Открыть каталог</Link>
    </div>
  );
}

export default async function CompareToursPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = (await props.searchParams) ?? {};
  const { ids, extra } = parseCompareIds(sp.ids);
  const people = parseComparePeople(sp.people);
  const loaded = ids.length > 0 ? await load(ids, people) : null;
  const ready = loaded !== null && loaded !== 'failed' && loaded.data.columns.length >= COMPARE_MIN_TOURS ? loaded : null;
  const missing = loaded !== null && loaded !== 'failed' ? loaded.missing : [];

  return (
    <div className="ds-page">
      <Header flat />
      <main className={`${pageContainer('card')} pt-4 pb-28`}>
        <nav aria-label="Хлебные крошки" className="text-sm text-[var(--text-secondary)]">
          <Link href="/catalog" className="inline-flex min-h-[44px] items-center underline underline-offset-2">Туры</Link>
        </nav>
        <h1 className="ds-h1 mb-3">Сравнение туров</h1>

        {missing.length > 0 && (
          <>
            <CompareForget ids={missing} />
            <p role="status" className="mb-4 text-sm text-[var(--text-secondary)]">
              {missing.length === 1
                ? `Тура № ${missing[0]} на витрине нет: его могли снять. В сравнение он не взят.`
                : `Туров № ${missing.join(', ')} на витрине нет: их могли снять. В сравнение они не взяты.`}
            </p>
          </>
        )}
        {extra > 0 && (
          <p className="mb-4 text-sm text-[var(--text-secondary)]">Рядом помещается не больше {COMPARE_MAX_TOURS} туров — показаны первые {COMPARE_MAX_TOURS}.</p>
        )}

        {ready ? (
          <>
            <p className="mb-4 max-w-2xl text-sm text-[var(--text-secondary)]">
              То, что записано о каждом туре, в порядке вашего выбора. Оценок Ведар не ставит.
            </p>
            <form action="/catalog/compare" className="mb-6 flex flex-wrap items-end gap-3">
              <input type="hidden" name="ids" value={ready.data.columns.map((c) => c.id).join(',')} />
              <label className="text-sm text-[var(--text-primary)]">
                <span className="mb-1 block">Сколько вас?</span>
                <select name="people" defaultValue={people ?? ''} key={people ?? 0} className="ds-input w-44">
                  <option value="">не важно</option>
                  {Array.from({ length: Math.max(12, people ?? 0) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <button type="submit" className="ds-btn ds-btn-secondary">Посчитать цену на всех</button>
            </form>
            <CompareTable data={ready.data} people={people} />
          </>
        ) : loaded === 'failed' ? (
          <Empty>Туры не загрузились. Это сбой у нас, а не отсутствие туров: обновите страницу через минуту.</Empty>
        ) : loaded !== null && loaded.data.columns.length === 1 ? (
          <Empty>
            Остался один тур: «{loaded.data.columns[0].title}». Откройте в каталоге ещё один и нажмите на его странице «Добавить к сравнению».
          </Empty>
        ) : (
          <Empty>Сравнить можно от двух до четырёх туров. Откройте тур в каталоге и нажмите «Добавить к сравнению», потом ещё один.</Empty>
        )}
      </main>
      <CatalogFooter />
      <BottomNav activePath="/catalog" />
    </div>
  );
}
