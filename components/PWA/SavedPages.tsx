'use client';

/**
 * «Что открывается без связи» — на экране, который человек видит вместо
 * страницы, не пришедшей без сети. Свёрнут: высота постоянная, и кнопки
 * экрана под пальцем не сдвигаются; память читается только по нажатию.
 */
import { useState } from 'react';
import { BookmarkCheck, ChevronDown } from 'lucide-react';
import { loadSavedPages, SAVED_PAGE_KIND_LABEL, type SavedPage } from '@/lib/offline/saved-pages';

type State = { kind: 'idle' | 'loading' | 'failed' } | { kind: 'ready'; pages: SavedPage[] };

const savedWords = (at: Date | null): string => (at
  ? `сохранено ${at.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
  : 'дата сохранения не записана');

export function SavedPages() {
  const [state, setState] = useState<State>({ kind: 'idle' });

  const onToggle = (open: boolean) => {
    if (!open || state.kind === 'loading' || state.kind === 'ready') return;
    setState({ kind: 'loading' });
    void loadSavedPages().then((pages) => setState(pages ? { kind: 'ready', pages } : { kind: 'failed' }));
  };

  return (
    <details
      className="group rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)]"
      onToggle={(e) => onToggle(e.currentTarget.open)}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2 text-sm font-semibold text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
        <BookmarkCheck className="h-5 w-5 shrink-0 text-[var(--ocean)]" aria-hidden="true" />
        <span className="flex-1">Что открывается без связи</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-[var(--border)] px-4 py-2 text-sm text-[var(--text-secondary)]" aria-live="polite">
        {state.kind === 'failed' && <p className="py-2">Посмотреть, что сохранено, не удалось.</p>}
        {(state.kind === 'idle' || state.kind === 'loading') && <p className="py-2">Смотрю, что сохранено в телефоне…</p>}
        {state.kind === 'ready' && state.pages.length === 0 && (
          <p className="py-2">Сохранённых карточек пока нет. При связи откройте маршрут, место или тур — они останутся в телефоне.</p>
        )}
        {state.kind === 'ready' && state.pages.length > 0 && (
          <ul className="divide-y divide-[var(--border)]">
            {state.pages.map((p) => (
              <li key={p.path}>
                {/* Обычная ссылка, не next/link: без сети переход нужен документом. */}
                <a href={p.path} className="flex min-h-12 flex-col justify-center py-2">
                  <span className="font-medium text-[var(--text-primary)]">{p.title}</span>
                  <span className="text-xs">{SAVED_PAGE_KIND_LABEL[p.kind]} · {savedWords(p.savedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
