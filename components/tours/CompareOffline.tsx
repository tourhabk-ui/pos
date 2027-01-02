'use client';

/**
 * Сравнение без сети. Service worker без сети отдаёт оболочку /catalog/compare
 * (копию страницы или запасную страницу /compare-offline.html) с пометкой
 * <meta name="vedar-offline-shell">. Тогда серверная часть страницы прячется, а
 * таблица собирается из снимков, сохранённых на устройстве при связи.
 * Если страница открыта при связи, но связь пропала позже, — то же самое.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CompareTable } from '@/components/tours/CompareTable';
import { COMPARE_MAX_TOURS } from '@/lib/tours/compare-input';
import type { CompareTableData } from '@/lib/tours/compare-page';
import { compareSelection } from '@/lib/tours/compare-selection';
import { readCompareSnapshots, tableFromSnapshots } from '@/lib/tours/compare-snapshots';

export const OFFLINE_BANNER = 'Нет сети · показаны данные, сохранённые на телефоне';

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function dayWords(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // День по Камчатке (UTC+12).
  const k = new Date(d.getTime() + 12 * 3600 * 1000);
  return `${k.getUTCDate()} ${MONTHS[k.getUTCMonth()]}`;
}

function requestedIds(): number[] {
  const raw = new URLSearchParams(window.location.search).get('ids');
  const fromUrl = (raw ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d{1,9}$/.test(x)).map(Number).filter((n) => n > 0);
  const ids = fromUrl.length > 0 ? fromUrl : [...compareSelection()];
  return [...new Set(ids)].slice(0, COMPARE_MAX_TOURS);
}

function isOfflineShell(): boolean {
  return Boolean(document.querySelector('meta[name="vedar-offline-shell"]')) || navigator.onLine === false;
}

interface View {
  data: CompareTableData;
  missing: number[];
  opened: Record<number, string | null>;
}

export function CompareOffline() {
  const [view, setView] = useState<View | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const build = () => {
      const ids = requestedIds();
      const t = tableFromSnapshots(ids, readCompareSnapshots(), { hideNearestDate: true });
      setView({ data: t.data, missing: t.missing, opened: Object.fromEntries(ids.map((id) => [id, t.savedAt[id] ? dayWords(t.savedAt[id]) : null])) });
      setOffline(true);
      document.querySelector('[data-compare-online]')?.setAttribute('hidden', '');
    };
    if (isOfflineShell()) build();
    const onOffline = () => build();
    // Связь вернулась, а страница открыта при связи — снова серверная таблица.
    const onOnline = () => {
      if (document.querySelector('meta[name="vedar-offline-shell"]')) return;
      setOffline(false);
      document.querySelector('[data-compare-online]')?.removeAttribute('hidden');
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  if (!offline || !view) return null;
  const n = view.data.columns.length;
  return (
    <section data-testid="compare-offline" aria-live="polite">
      <p role="status" className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] px-3 py-2 text-sm text-[var(--text-primary)]">
        {OFFLINE_BANNER}
      </p>
      {view.missing.length > 0 && (
        <p className="mb-4 text-sm text-[var(--text-secondary)]">
          {view.missing.length === 1
            ? `Тур № ${view.missing[0]} на этом телефоне не сохранялся — без сети его не показать.`
            : `Туры № ${view.missing.join(', ')} на этом телефоне не сохранялись — без сети их не показать.`}
        </p>
      )}
      {n > 0 ? (
        <>
          <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
            {view.data.columns.map((c) => view.opened[c.id] && (
              <li key={c.id}>«{c.title}» — открывался {view.opened[c.id]}</li>
            ))}
          </ul>
          <CompareTable data={view.data} offline />
          <p className="mt-3 text-xs text-[var(--text-secondary)]">
            Ближайшие даты без сети не обновляются, поэтому эта строка скрыта. Свежие данные подтянутся, когда появится связь.
          </p>
        </>
      ) : (
        <div className="ds-card p-6 max-w-2xl space-y-4">
          <p className="text-[var(--text-primary)]">
            Выбранные туры на этом телефоне не сохранялись. Откройте сравнение при связи — и оно останется доступно без сети.
          </p>
          <Link href="/catalog" className="ds-btn ds-btn-primary">Открыть каталог</Link>
        </div>
      )}
    </section>
  );
}
