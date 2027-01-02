'use client';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/**
 * Лента «Недавно смотрели»: туры и места с этого устройства. Пусто — блока нет.
 * У карточки «×», у ленты «Очистить». На карточке тура — кнопка сравнения 44×44.
 * Работает без сети: список лежит в localStorage.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Scale, X } from 'lucide-react';
import {
  clearRecentViews, readRecentViews, removeRecentView, subscribeRecentViews, type RecentView,
} from '@/lib/recent/recent-views';
import { useCompareTours } from '@/hooks/use-compare-tours';
import { toggleCompareTour } from '@/lib/tours/compare-selection';
import { COMPARE_MAX_TOURS } from '@/lib/tours/compare-input';
import { photoSrc } from '@/lib/images/variant';

async function cachedPaths(views: readonly RecentView[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (typeof caches === 'undefined') return out;
  await Promise.all(views.map(async (v) => {
    try { if (await caches.match(v.href)) out.add(v.href); } catch (err) { logSwallowedFailure('recent-views', 'проверка копии в кэше', err); }
  }));
  return out;
}

function RecentPhoto({ view, offline }: { view: RecentView; offline: boolean }) {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const author = typeof view.photoAuthor === 'string' ? view.photoAuthor.trim() : '';

  const failed = Boolean(view.photo && failedPhoto === view.photo);
  const shown = Boolean(view.photo && author && !failed);
  const offlineCaption = offline && Boolean(view.photo) && !shown;

  return (
    <>
      <span
        data-testid={shown ? undefined : 'recent-photo-placeholder'}
        className={'flex aspect-[4/3] items-center justify-center bg-[var(--bg-hover)] ' + (shown ? '' : 'px-2 text-center')}
      >
        {shown && view.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoSrc(view.photo, 320)}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
            onError={() => setFailedPhoto(view.photo)}
          />
        ) : offlineCaption ? (
          <span className="text-[13px] leading-snug text-[var(--text-secondary)]">Фото без сети недоступно</span>
        ) : null}
      </span>
      {shown && (
        <span
          data-testid="recent-photo-credit"
          className="block px-2 pt-1"
          style={{ fontSize: 12, color: '#5A6B72', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          title={'Фото: ' + author}
        >
          Фото: {author}
        </span>
      )}
    </>
  );
}

export function RecentViews({ className = '' }: { className?: string }) {
  const [views, setViews] = useState<RecentView[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [onlineCount, setOnlineCount] = useState(0);
  const [cached, setCached] = useState<Set<string>>(new Set());
  const compare = useCompareTours();

  useEffect(() => {
    const load = () => setViews(readRecentViews());
    load();
    setOffline(navigator.onLine === false);
    const on = () => { setOffline(false); setOnlineCount((n) => n + 1); };
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const unsub = subscribeRecentViews(load);
    return () => {
      unsub();
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    if (!views || !offline) return;
    let live = true;
    cachedPaths(views).then((s) => { if (live) setCached(s); });
    return () => { live = false; };
  }, [views, offline]);

  if (!views || views.length === 0) return null;
  return (
    <section aria-labelledby="recent-views-title" data-testid="recent-views" className={`my-4 ${className}`}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h2 id="recent-views-title" className="text-lg font-bold text-[var(--text-primary)]">Недавно смотрели</h2>
        <button type="button" onClick={clearRecentViews} className="min-h-[44px] px-2 text-sm text-[var(--accent)] underline underline-offset-2">
          Очистить
        </button>
      </div>
      <ul className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 snap-x">
        {views.map((v) => {
          const tourId = v.kind === 'tour' ? v.tourId ?? Number(v.id) : null;
          const on = tourId !== null && compare.includes(tourId);
          const full = tourId !== null && !on && compare.length >= COMPARE_MAX_TOURS;
          return (
            <li key={`${v.kind}:${v.id}`} className="relative shrink-0 w-40 snap-start rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden">
              <Link href={v.href} className="block">
                <RecentPhoto key={onlineCount} view={v} offline={offline} />
                <span className="block px-2 pt-2 text-xs text-[var(--text-secondary)]">{v.kind === 'tour' ? 'Тур' : 'Место'}</span>
                <span className="block px-2 text-sm font-semibold leading-snug text-[var(--text-primary)] line-clamp-3">{v.title}</span>
                <span className="block px-2 pb-2 pt-1 text-xs text-[var(--text-secondary)]">
                  {offline && cached.has(v.href) ? 'Есть без сети' : v.meta ?? ''}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => removeRecentView(v.kind, v.id)}
                aria-label={`Убрать из недавно просмотренных: ${v.title}`}
                className="absolute left-1 top-1 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
              {tourId !== null && Number.isInteger(tourId) && tourId > 0 && (
                <button
                  type="button"
                  onClick={() => toggleCompareTour(tourId)}
                  aria-pressed={on}
                  disabled={full}
                  aria-label={on ? 'Убрать из сравнения' : 'Добавить к сравнению'}
                  className="absolute right-1 top-1 grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--accent)] disabled:opacity-50"
                >
                  {on ? <Check className="w-4 h-4" aria-hidden /> : <Scale className="w-4 h-4" aria-hidden />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
