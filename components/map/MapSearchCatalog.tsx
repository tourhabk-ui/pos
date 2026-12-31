'use client';

/** Туры и маршруты к запросу на карте; «не искали» названо словами (§4.0). */
import Link from 'next/link';
import { Compass, Route } from 'lucide-react';
import type { CatalogHit, CatalogSearch } from '@/hooks/use-map-catalog-search';

const NOTE = 'px-1 py-2 text-xs text-[var(--text-secondary)]';

const NOT_YET = {
  loading: 'Ищу туры и маршруты…',
  offline: 'Без интернета ищу по сохранённым местам: туров и маршрутов в поиске нет.',
  failed: 'Туры и маршруты сейчас не искались: поиск сайта не ответил.',
} as const;

function Group({ title, items, Icon }: { title: string; items: readonly CatalogHit[]; Icon: typeof Compass }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="px-1 pt-2 text-xs font-semibold text-[var(--text-secondary)]">{title}</h3>
      <ul>
        {items.map((it) => (
          <li key={it.id}>
            <Link href={it.href} className="flex min-h-[44px] items-center gap-3 px-1 py-2 hover:bg-[var(--bg-hover)]">
              <Icon className="w-4 h-4 shrink-0 text-[var(--ocean)]" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[var(--text-primary)]">{it.title}</span>
                {it.subtitle && <span className="block text-xs text-[var(--text-muted)]">{it.subtitle}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MapSearchCatalog({ catalog }: { catalog: CatalogSearch }) {
  if (catalog.state !== 'ok') return catalog.state === 'idle' ? null : <p className={NOTE}>{NOT_YET[catalog.state]}</p>;
  const { tours, routes, missing, readAs } = catalog;
  return (
    <div>
      {readAs && <p className={NOTE}>Туры и маршруты ищу по слову «{readAs}».</p>}
      <Group title="Туры" items={tours} Icon={Compass} />
      <Group title="Маршруты" items={routes} Icon={Route} />
      {missing.length > 0 && (
        <p className={NOTE}>
          {missing.length === 2 ? 'Туры и маршруты' : missing[0] === 'tours' ? 'Туры' : 'Маршруты'} сейчас не искались: это сбой, а не пустой ответ.
        </p>
      )}
      {missing.length === 0 && tours.length === 0 && routes.length === 0 && <p className={NOTE}>Туров и маршрутов по этому запросу нет.</p>}
    </div>
  );
}
