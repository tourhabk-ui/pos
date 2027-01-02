'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Protected } from '@/components/auth/Protected';
import { Check, History, Loader2, X } from 'lucide-react';

interface Signal { kind: string; detail: string }
interface Item {
  id: string; placeId: string; placeName: string | null; sourceKey: string; sourceTitle: string | null;
  locator: string; sourceVersion: string | null; scanUrl: string | null; originalText: string;
  translatedText: string | null; model: string | null; line: string | null; observedYear: number | null;
  nameInSource: string | null; signals: Signal[]; status: string; rejectReason: string | null;
  blocker: string | null; isBook: boolean; oldNames?: string[];
}
interface Count { status: string; n: number }
interface Problem { id: string; reason: string }

const STATUS_LABEL: Record<string, string> = {
  pending: 'Ждёт проверки', approved: 'Одобрено', rejected: 'Отклонено', unmatched: 'Не сопоставлено',
};
const SIGNAL_LABEL: Record<string, string> = {
  name: 'имя', distance: 'расстояние', neighbors: 'соседи в тексте', bearing: 'направление', catalog_id: 'номер в каталоге',
};

/**
 * Проверка свидетельств о местах из старых источников (миграция 1611, #4778).
 * На сайт выписка попадает только отсюда, решением человека. Одобрить можно
 * при двух признаках совпадения разного рода; кнопка у остальных выключена,
 * и причина написана рядом.
 */
/** Столько мест отдаёт одна страница списка (`PLACES_PER_PAGE` маршрута). */
const PLACES_PER_PAGE = 25;

export default function HistoryReviewClient() {
  const [items, setItems] = useState<Item[]>([]);
  const [counts, setCounts] = useState<Count[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [placesTotal, setPlacesTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<Problem[]>([]);
  const [acting, setActing] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  // Номер последнего запроса списка: ответ на более старый (другая страница,
  // другой режим) на экран не кладётся (Bugbot к #5147).
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    let redirected = false;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ page: String(page) });
      if (showAll) qs.set('status', 'all');
      const res = await fetch(`/api/admin/history-attestations?${qs.toString()}`);
      const json = await res.json().catch(() => null) as {
        success?: boolean; error?: string; data?: { items: Item[]; counts: Count[]; truncated: boolean; placesTotal: number };
      } | null;
      if (seq !== loadSeq.current) return;
      if (!res.ok || !json?.success || !json.data) throw new Error(json?.error ?? `HTTP ${res.status}`);
      // После решения места уходят из ждущих, и эта страница может опустеть,
      // хотя на прежних ещё есть работа. Тогда — на последнюю непустую страницу,
      // а не «ждущих нет» (Bugbot к #5147).
      const lastPage = Math.max(0, Math.ceil((Number(json.data.placesTotal) || 0) / PLACES_PER_PAGE) - 1);
      if (json.data.items.length === 0 && page > lastPage) {
        // Старые строки убираются сразу и экран остаётся в загрузке до ответа
        // на новую страницу: иначе прежний список был бы виден и нажимаем под
        // чужим номером страницы (Bugbot к #5147).
        redirected = true;
        setItems([]);
        setCounts(json.data.counts);
        setPlacesTotal(json.data.placesTotal);
        setTruncated(false);
        setPage(lastPage);
        return;
      }
      setItems(json.data.items);
      setCounts(json.data.counts);
      setTruncated(json.data.truncated);
      setPlacesTotal(json.data.placesTotal);
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Список не загрузился');
    } finally {
      if (seq === loadSeq.current && !redirected) setLoading(false);
    }
  }, [showAll, page]);

  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const it of items) {
      // Книга и хроника извержений одного места — разные карточки: признаки
      // совпадения у них разные, а решение по книге — по одному отрывку.
      const key = `${it.placeId}|${it.sourceKey}`;
      const list = map.get(key) ?? [];
      list.push(it);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [items]);

  /**
   * Решение по выпискам: по номерам или по месту целиком. Место решается на
   * сервере по всем его ждущим выпискам, а не по тем, что видны на экране.
   */
  async function decide(
    key: string,
    target: { ids: string[] } | { placeId: string; sourceKey?: string },
    action: 'approve' | 'reject' | 'unmatched',
    reason?: string,
  ) {
    setActing(key);
    setError('');
    setProblems([]);
    try {
      const res = await fetch('/api/admin/history-attestations/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, action, reason }),
      });
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; problems?: Problem[] } | null;
      if (!res.ok || !json?.success) {
        setProblems(json?.problems ?? []);
        throw new Error(json?.error ?? `HTTP ${res.status}`);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Решение не записалось');
    } finally {
      setActing(null);
    }
  }

  return (
    <Protected roles={['admin']}>
      <main className="space-y-8 p-4 md:p-6">
        <header className="space-y-2">
          <h1 className="ds-h1 flex items-center gap-2"><History className="w-6 h-6" /> История мест: проверка выписок</h1>
          <p className="text-sm text-[var(--text-secondary)] max-w-3xl">
            Выписки из старых источников о местах каталога. Пока выписка не одобрена здесь, её нет ни на сайте, ни в
            ответах агентам. Одобрить можно только при двух признаках совпадения разного рода: одно совпадение имени
            не доказывает, что речь о нашем месте. Отклонить можно только с причиной.
          </p>
          <div className="flex flex-wrap gap-2 text-sm">
            {counts.map((c) => (
              <span key={c.status} className="ds-badge">{STATUS_LABEL[c.status] ?? c.status}: {c.n}</span>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 min-h-[44px] text-sm text-[var(--text-primary)]">
            <input type="checkbox" checked={showAll} disabled={acting !== null} onChange={(e) => { setShowAll(e.target.checked); setPage(0); }} className="accent-[var(--accent)]" />
            Показывать и рассмотренные
          </label>
        </header>

        {error && (
          <div role="alert" className="text-sm text-[var(--danger)] space-y-1">
            <p>{error}</p>
            {problems.length > 0 && (
              <ul className="list-disc pl-5">
                {problems.map((p) => <li key={p.id}>Выписка {p.id}: {p.reason}</li>)}
              </ul>
            )}
          </div>
        )}
        {(truncated || page > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p className="text-[var(--warning)]">
              Места {Math.min(page * PLACES_PER_PAGE + 1, placesTotal)}–{Math.min((page + 1) * PLACES_PER_PAGE, placesTotal)} из {placesTotal}, каждое со всеми выписками.
              Места, где есть что решать, идут первыми.
            </p>
            <button type="button" disabled={loading || acting !== null || page === 0} onClick={() => setPage((n) => Math.max(0, n - 1))} className="ds-btn ds-btn-secondary">
              Предыдущие места
            </button>
            <button type="button" disabled={loading || acting !== null || !truncated} onClick={() => setPage((n) => n + 1)} className="ds-btn ds-btn-secondary">
              Следующие места
            </button>
          </div>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-[var(--text-secondary)]"><Loader2 className="w-4 h-4 animate-spin" /> Загружаю…</p>
        ) : groups.length === 0 ? (
          <p className="text-[var(--text-secondary)]">Выписок, ждущих проверки, нет.</p>
        ) : (
          <div className="space-y-8">
            {groups.map(([groupKey, list]) => {
              const pendingRows = list.filter((it) => it.status === 'pending');
              const blocked = pendingRows.filter((it) => it.blocker).length;
              const reason = reasons[groupKey] ?? '';
              // Кнопки карточки решают на сервере все ждущие выписки этого места
              // и этого источника, а не только загруженные строки (Bugbot к #4785).
              const scope = { placeId: list[0].placeId, sourceKey: list[0].sourceKey };
              return (
                <section key={groupKey} className="ds-card p-4 space-y-4">
                  <div className="space-y-1">
                    <h2 className="ds-h2">{list[0].placeName ?? 'Места с таким id в каталоге нет'}</h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {list[0].sourceTitle ?? list[0].sourceKey}
                      {list[0].nameInSource ? ` · в источнике: «${list[0].nameInSource}»` : ''}
                      {` · выписок: ${list.length}`}
                    </p>
                    <ul className="text-xs text-[var(--text-secondary)]">
                      {list[0].signals.map((s, i) => (
                        <li key={i}>Признак — {SIGNAL_LABEL[s.kind] ?? s.kind}: {s.detail}</li>
                      ))}
                    </ul>
                  </div>
                  {pendingRows.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {list[0].isBook ? (
                        <p className="w-full text-sm text-[var(--text-secondary)]">
                          Отрывки книги одобряют по одному: прочитайте, об этом ли месте речь.
                        </p>
                      ) : (
                        <button
                          type="button" disabled={acting !== null || blocked > 0}
                          onClick={() => decide(groupKey, scope, 'approve')}
                          className="ds-btn ds-btn-primary inline-flex items-center gap-1"
                          title={blocked > 0 ? `${blocked} выписок одобрить нельзя — причина у каждой` : undefined}
                        >
                          <Check className="w-4 h-4" /> Одобрить все ждущие ({pendingRows.length})
                        </button>
                      )}
                      <button
                        type="button" disabled={acting !== null}
                        onClick={() => decide(groupKey, scope, 'unmatched')}
                        className="ds-btn ds-btn-secondary"
                      >
                        Не наше место
                      </button>
                      <input
                        value={reason}
                        onChange={(e) => setReasons((r) => ({ ...r, [groupKey]: e.target.value }))}
                        placeholder="Причина отказа"
                        className="ds-input text-sm min-h-[44px] flex-1 min-w-[12rem]"
                      />
                      <button
                        type="button" disabled={acting !== null || reason.trim().length === 0}
                        onClick={() => decide(groupKey, scope, 'reject', reason.trim())}
                        className="ds-btn ds-btn-danger inline-flex items-center gap-1"
                      >
                        <X className="w-4 h-4" /> Отклонить все
                      </button>
                    </div>
                  )}
                  <ul className="space-y-2">
                    {list.map((it) => (
                      <li key={it.id} className="text-sm border-t border-[var(--border)] pt-2 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="ds-badge">{STATUS_LABEL[it.status] ?? it.status}</span>
                          <span className="text-[var(--text-primary)]">{it.line ?? 'Запись источника не разобралась — посмотрите оригинал'}</span>
                        </div>
                        {it.isBook && (
                          <p className="text-xs text-[var(--text-secondary)]">
                            {it.locator}
                            {it.oldNames?.length ? `. Старое имя для поиска: ${it.oldNames.map((n) => `«${n}»`).join(', ')}` : ''}
                          </p>
                        )}
                        {it.blocker && <p className="text-xs text-[var(--warning)]">Одобрить нельзя: {it.blocker}</p>}
                        {it.rejectReason && <p className="text-xs text-[var(--text-secondary)]">Причина отказа: {it.rejectReason}</p>}
                        <details className="text-xs text-[var(--text-secondary)]">
                          <summary className="cursor-pointer">Оригинал{it.scanUrl ? ' и ссылка на источник' : ''}</summary>
                          {it.scanUrl && (
                            <a href={it.scanUrl} target="_blank" rel="noopener noreferrer" className="underline">{it.scanUrl}</a>
                          )}
                          <pre className="whitespace-pre-wrap break-all font-mono">{it.originalText}</pre>
                          {it.sourceVersion && <p>{it.sourceVersion} · {it.locator}</p>}
                        </details>
                        {it.status === 'pending' && (
                          <div className="flex gap-2">
                            <button
                              type="button" disabled={acting !== null || it.blocker !== null}
                              onClick={() => decide(it.id, { ids: [it.id] }, 'approve')}
                              className="ds-btn ds-btn-secondary inline-flex items-center gap-1"
                            >
                              <Check className="w-4 h-4" /> Одобрить
                            </button>
                            <button
                              type="button" disabled={acting !== null || reason.trim().length === 0}
                              onClick={() => decide(it.id, { ids: [it.id] }, 'reject', reason.trim())}
                              className="ds-btn ds-btn-danger inline-flex items-center gap-1"
                            >
                              <X className="w-4 h-4" /> Отклонить
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </Protected>
  );
}
