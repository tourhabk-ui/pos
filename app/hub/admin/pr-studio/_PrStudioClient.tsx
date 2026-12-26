'use client';

/**
 * /hub/admin/pr-studio — очередь одобрения, черновик с живой проверкой правил
 * и реестр публикаций. Данные — /api/admin/pr-studio/*. Модель зовётся только
 * по нажатию кнопки помощника; проверка текста идёт кодом.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MaterialList, PrMaterial } from '@/lib/pr-studio/materials';
import { api } from './_api';
import Draft from './_Draft';
import Queue from './_Queue';
import Registry from './_Registry';

export type StudioTab = 'queue' | 'draft' | 'registry';

const TABS: ReadonlyArray<{ id: StudioTab; label: string }> = [
  { id: 'queue', label: 'Очередь одобрения' },
  { id: 'draft', label: 'Новый черновик' },
  { id: 'registry', label: 'Реестр и UTM' },
];

export default function PrStudioClient({ initialTab }: { initialTab: StudioTab }) {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [pending, setPending] = useState<number | null>(null);
  const [editing, setEditing] = useState<PrMaterial | null>(null);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((text: string) => {
    setToast(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Реестр очередь не читает: число у вкладки берём одним запросом, чтобы оно
  // не пропадало при входе по ссылке ?tab=registry. Не прочиталось — числа нет.
  useEffect(() => {
    if (initialTab !== 'registry') return;
    let alive = true;
    void api<MaterialList>('materials?view=queue').then((res) => { if (alive && res.ok) setPending(res.data.pending); });
    return () => { alive = false; };
  }, [initialTab]);

  const go = useCallback((next: StudioTab) => {
    setTab(next);
    window.history.replaceState(null, '', `?tab=${next}`);
  }, []);

  return (
    <div className="ds-page">
      {/* Колонка minmax(0,1fr): широкая таблица прокручивается в своей карточке и не растягивает страницу. */}
      <div className="mx-auto grid w-full max-w-[1440px] grid-cols-[minmax(0,1fr)] px-4 pb-16 sm:px-6">
        <header className="pt-2">
          <h1 className="ds-h1">PR-студия</h1>
          <p className="mt-2 max-w-3xl text-[var(--text-secondary)]">
            Публикации для внешних площадок: факты из базы, проверка правил кодом, одобрение и реестр с переходами.
          </p>
        </header>

        <nav aria-label="Разделы PR-студии" className="mt-8 flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <a
                key={t.id}
                href={`?tab=${t.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => { e.preventDefault(); go(t.id); }}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]'
                    : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {t.label}
                {t.id === 'queue' && pending !== null && (
                  <span className="tabular-nums" aria-label={`ждут одобрения: ${pending}`}>[{pending}]</span>
                )}
              </a>
            );
          })}
        </nav>

        <div className="mt-8">
          {tab === 'queue' && (
            <Queue
              onPending={setPending}
              onEdit={(m) => { setEditing(m); go('draft'); }}
              say={say}
            />
          )}
          {tab === 'draft' && (
            <Draft
              key={editing?.id ?? 'new'}
              editing={editing}
              onDone={(queued) => { setEditing(null); if (queued) go('queue'); }}
              onOpen={setEditing}
              onPending={setPending}
              say={say}
            />
          )}
          {tab === 'registry' && <Registry say={say} />}
        </div>
      </div>

      <p
        role="status"
        aria-live="polite"
        className={`fixed bottom-4 left-1/2 z-50 w-[min(92vw,560px)] -translate-x-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-4 py-3 text-sm text-[var(--text-primary)] shadow-lg transition-opacity duration-200 ${toast ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        {toast}
      </p>
    </div>
  );
}
