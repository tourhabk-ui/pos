import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { Plate } from '@/app/_home/data';
import { tourPath } from '@/lib/tours/tour-url';
import { liveActivityLinks, moreTourMeta, moreTourPlates } from '@/lib/home/more-tours';

/**
 * «Ещё туры» — десктоп-дерево главной, после «Обстановки сегодня» и табло
 * вулканов, до Кузьмича (`DeskHelp`). Разбор Эскиза 07.12, вариант A + C:
 * обстановка и табло не сдвигаются, блок ниже них.
 *
 * Текстовые строки без миниатюр: название — ссылка `--accent` (#006CE4),
 * вторая строка «оператор · вид», без цен и размера группы. 1440 — две
 * колонки по две строки, 360/390 — одна колонка, название целиком. Справа —
 * «Все туры (N)» тем же счётчиком, что у «Можно поехать». Ниже — ряд ссылок
 * по видам, у которых сейчас есть живые туры. Подпись правила порядка — только
 * под «Можно поехать», здесь не повторяется.
 *
 * В телефонное дерево (`_HomeV8Client`) блок не ставится: там лента уже
 * показывает все восемь туров витрины и чипы видов.
 */
export function DeskMoreTours({ plates, total, byActivity }: {
  plates: readonly Plate[];
  total: number | null;
  byActivity?: readonly { activity_type: string; count: number }[] | null;
}) {
  const more = moreTourPlates(plates);
  if (more.length === 0) return null;
  const kinds = liveActivityLinks(byActivity);
  return (
    <section className="flex flex-col gap-6" aria-labelledby="desk-more-tours-title" data-testid="desk-more-tours">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <h2 id="desk-more-tours-title" className="font-playfair text-4xl font-bold tracking-[-0.01em] text-[var(--text-primary)]">Ещё туры</h2>
        <Link href="/catalog" className="group inline-flex min-h-[44px] items-center gap-1.5 text-base font-semibold text-[var(--ocean)] no-underline hover:no-underline">
          {total != null && total > 0 ? `Все туры (${total})` : 'Все туры'}
          <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
        </Link>
      </div>
      <ul className="grid grid-cols-1 border-t border-[var(--border)] lg:grid-cols-2 lg:gap-x-14 2xl:grid-cols-4 2xl:gap-x-10">
        {more.map((p) => {
          const meta = moreTourMeta(p);
          return (
            <li key={p.id} className="min-w-0 border-b border-[var(--border)]">
              <Link href={tourPath(p)} className="group flex min-h-[44px] flex-col justify-center gap-0.5 py-3 no-underline hover:no-underline">
                <span className="break-words text-[17px] font-semibold leading-snug text-[var(--accent)] group-hover:underline">{p.title}</span>
                {meta && <span className="text-sm text-[var(--text-secondary)]">{meta}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {kinds.length > 0 && (
        <nav aria-label="Туры по видам" className="flex flex-wrap gap-x-6 gap-y-1">
          {kinds.map((k) => (
            <Link key={k.key} href={k.href} className="inline-flex min-h-[44px] items-center text-[15px] font-semibold text-[var(--ocean)] underline underline-offset-4 hover:no-underline">
              {k.label}
            </Link>
          ))}
        </nav>
      )}
    </section>
  );
}
