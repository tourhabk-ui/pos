/**
 * Блок «Туры по запросу» на /routes (аудит П7, решение владельца 24.09 №9).
 *
 * Поиск героя главной на обоих деревьях ведёт на /routes?q=… — выдачу мест и
 * маршрутов. Туров там не было вовсе: «рыбалка» при семи рыболовных турах в
 * продаже отвечала «Ничего не найдено». Владелец оставил поиск на /routes
 * (поиск мест сохраняется), а туры по тому же запросу показываются здесь,
 * над выдачей мест, через движок ПОИСК (`lib/search/tour-query-match`).
 *
 * Три исхода, не два (§4.0):
 *   - `ok` с турами   — список, цена «от N ₽» только из настоящей цены;
 *   - `ok` без туров  — одна строка «туров не нашлось» и ссылка на каталог;
 *   - `unavailable`   — «туры сейчас не ищутся»: отказ БД не выдаётся за
 *                       «туров нет».
 *
 * Серверный компонент без состояния: данные приходят из RSC-страницы.
 * Значок у строки — тип активности (lib/tours/activity-icons), решение
 * владельца 12.10: джип-тур узнаётся машиной, а не общим билетом.
 */
import Link from 'next/link';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { activityLabel } from '@/lib/tours/labels';
import { activityIcon } from '@/lib/tours/activity-icons';
import { tourPriceFrom } from '@/lib/search/tour-query-match';
import { tourPath } from '@/lib/tours/tour-url';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { plural } from '@/lib/home/data-freshness';

export interface ToursForQueryItem {
  id: number | string;
  slug?: string | null;
  title: string;
  operator_name: string | null;
  operator_slug?: string | null;
  operator_public?: boolean | null;
  activity_type: string | null;
  base_price: number | string | null;
}

export type ToursForQueryState =
  /** total — сколько совпало всего; null — точного числа нет; нет поля — не считалось. */
  | { status: 'ok'; tours: ToursForQueryItem[]; total?: number | null }
  | { status: 'unavailable' };

/**
 * Как выстроен блок (ревью 29.10): правило 1в работает внутри групп,
 * поэтому группы названы, а подпись кончается словами §0. С #3988 выдача
 * каталога внутри ступени идёт кругом компаний — подпись это называет.
 */
export const TOURS_FOR_QUERY_ORDER_NOTE =
  'Сначала туры, совпавшие названием или главным местом, затем — описанием, затем — видом занятия; внутри каждой группы — сначала со свободными местами, затем в любой день сезона, остальные по жребию дня; компании идут по очереди, по одному туру. Место в списке не продаётся.';

/**
 * collapsed — решение владельца 19.12 («Оставить туры сверху, но свернуть в
 * компактную строку»): на вкладке «Места», когда места нашлись, список туров
 * свёрнут в одну строку <details>; карточки остаются в SSR HTML.
 */
export function ToursForQuery({ q, state, collapsed = false }: { q: string; state: ToursForQueryState; collapsed?: boolean }) {
  const catalogHref = `/catalog?search=${encodeURIComponent(q)}`;

  if (state.status === 'unavailable') {
    return (
      <section aria-label="Туры по запросу" data-tours-for-query="unavailable" className="mb-6 ds-card p-4">
        <p className="text-sm text-[var(--text-primary)]">
          Туры по запросу сейчас не ищутся — это сбой у нас, а не пустой каталог.
        </p>
        <Link href="/catalog" className="mt-2 inline-flex items-center min-h-[44px] gap-1 text-sm font-semibold text-[var(--accent)]">
          Открыть каталог туров <ArrowRight size={14} aria-hidden />
        </Link>
      </section>
    );
  }

  if (state.tours.length === 0) {
    return (
      <p data-tours-for-query="empty" className="mb-5 text-sm text-[var(--text-secondary)]">
        Туров по «{q}» не нашлось.{' '}
        <Link href="/catalog" className="inline-flex items-center min-h-[44px] font-semibold text-[var(--accent)]">Все туры в продаже</Link>
      </p>
    );
  }

  const list = (
    <>
      {(() => {
        const shown = state.tours.length;
        const total = state.total;
        const count = typeof total === 'number' && total > shown
          ? `Показано ${shown} из ${total} ${plural(total, 'тура', 'туров', 'туров')} — остальные в каталоге.`
          : total === null
            ? `Показано ${shown} — сколько совпало всего, здесь не посчитано; все — в каталоге.`
            : null;
        if (!count && shown < 2) return null;
        return (
          <div className="mb-3 space-y-1 text-xs text-[var(--text-secondary)]" data-tours-for-query-note>
            {count && <p>{count}</p>}
            {shown > 1 && <p>{TOURS_FOR_QUERY_ORDER_NOTE}</p>}
          </div>
        );
      })()}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {state.tours.map(t => {
          const price = tourPriceFrom(t.base_price);
          const kind = activityLabel(t.activity_type);
          // Значок — по типу активности (владелец 12.10: «в турах, наверное,
          // иконку активностей — в данном случае это джип-тур»), не билет.
          const Icon = activityIcon(t.activity_type);
          return (
            <li key={String(t.id)} className="min-w-0">
              {/* Ссылка на тур — слоем под содержимым, имя оператора — своей
                  ссылкой поверх (владелец 13.10): <a> в <a> недопустим. */}
              <div className="ds-card relative flex items-center gap-3 p-3 min-h-[64px] transition-all duration-200 hover:border-[var(--accent)]">
                <Link href={tourPath(t)} className="absolute inset-0 z-[1] rounded-lg" aria-label={t.title} />
                <span
                  className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))' }}
                  aria-hidden
                >
                  <Icon size={18} className="text-[var(--accent)]" />
                </span>
                <span className="flex-1 min-w-0 relative z-[2] pointer-events-none">
                  <span className="block text-sm font-semibold text-[var(--text-primary)] line-clamp-2">{t.title}</span>
                  <span className="block text-xs text-[var(--text-secondary)] truncate">
                    {kind}
                    {kind && t.operator_name ? ' · ' : ''}
                    {t.operator_name && (
                      <OperatorNameLink name={t.operator_name} slug={t.operator_slug} isPublic={t.operator_public} className="pointer-events-auto" />
                    )}
                  </span>
                </span>
                {price && (
                  <span className="text-sm font-bold text-[var(--text-primary)] shrink-0 whitespace-nowrap relative z-[2] pointer-events-none">{price}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );

  if (collapsed) {
    const shownN = state.tours.length;
    // Bugbot 19.12: цена «от» и число — честные. Минимум по превью верен,
    // только когда превью — вся выдача; при total === null число не точное.
    const exactAll = state.total === undefined || (typeof state.total === 'number' && state.total <= shownN);
    const prices = state.tours
      .map(t => Number(t.base_price))
      .filter(n => Number.isFinite(n) && n > 0);
    const minPrice = exactAll && prices.length ? tourPriceFrom(Math.min(...prices)) : null;
    const count = typeof state.total === 'number' && state.total > shownN ? state.total : shownN;
    const countLabel = state.total === null
      ? shownN + '+ ' + plural(shownN, 'тура', 'туров', 'туров')
      : count + ' ' + plural(count, 'тур', 'тура', 'туров');
    return (
      <details data-tours-for-query="ok" data-tours-for-query-collapsed className="group mb-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)]">
        <summary className="flex items-center gap-2 min-h-[48px] px-4 py-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <span className="flex-1 min-w-0 truncate text-sm font-semibold text-[var(--text-primary)]">Туры по запросу</span>
          <span className="shrink-0 text-xs text-[var(--text-secondary)] whitespace-nowrap">
            {countLabel}{minPrice ? ' · ' + minPrice : ''}
          </span>
          <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
        </summary>
        <section aria-label="Туры по запросу" className="px-3 pb-3">
          <div className="flex justify-end">
            <Link href={catalogHref} className="text-sm font-semibold text-[var(--accent)] inline-flex items-center min-h-[44px] gap-1">
              В каталоге <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
          {list}
        </section>
      </details>
    );
  }

  return (
    <section aria-label="Туры по запросу" data-tours-for-query="ok" className="mb-8">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 className="ds-h2">Туры по запросу</h2>
        <Link href={catalogHref} className="text-sm font-semibold text-[var(--accent)] inline-flex items-center min-h-[44px] gap-1 shrink-0">
          В каталоге <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      {list}
    </section>
  );
}
