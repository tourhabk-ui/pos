'use client';

/**
 * /hub/admin/pr-studio — очередь одобрения, черновик с живой проверкой правил,
 * реестр публикаций и аналитика. Данные — /api/admin/pr-studio/*. Модель зовётся только
 * по нажатию кнопки помощника; проверка текста идёт кодом.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MaterialList, PrMaterial } from '@/lib/pr-studio/materials';
import { useSearchParams } from 'next/navigation';
import Analytics from './_Analytics';
import { api } from './_api';
import Draft from './_Draft';
import Queue from './_Queue';
import Registry from './_Registry';

export type StudioTab = 'queue' | 'draft' | 'registry' | 'analytics';

const TABS: ReadonlyArray<{ id: StudioTab; label: string }> = [
  { id: 'queue', label: 'Очередь одобрения' },
  { id: 'draft', label: 'Новый черновик' },
  { id: 'registry', label: 'Реестр и UTM' },
  { id: 'analytics', label: 'Аналитика' },
];

export default function PrStudioClient({ initialTab }: { initialTab: StudioTab }) {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [pending, setPending] = useState<number | null>(null);
  /** Форма черновика. key меняется, когда в неё открыли другой материал; сохранение key не меняет. */
  const formKey = useRef(0);
  const [form, setForm] = useState<{ key: number; material: PrMaterial | null }>({ key: 0, material: null });
  /**
   * Открытые вкладки остаются на странице скрытыми: несохранённый текст и действия,
   * по которым ждём ответ, не пропадают при переключении (ревью #4671).
   */
  const [opened, setOpened] = useState<ReadonlySet<StudioTab>>(() => new Set([initialTab]));
  const dirty = useRef(false);
  const openTab = useRef<StudioTab>(initialTab);
  /** Растёт, когда очередь открыли снова или в неё ушёл материал: список перечитывается. */
  const [queueVersion, setQueueVersion] = useState(0);
  const [analyticsVersion, setAnalyticsVersion] = useState(0);

  /**
   * Число «ждут одобрения» читают три запроса. Каждый берёт номер до отправки, и
   * ответ старого запроса не затирает число более нового (ревью #4671).
   */
  const asked = useRef(0);
  const applied = useRef(0);
  const askPending = useCallback(() => {
    const mine = ++asked.current;
    return (n: number) => { if (mine > applied.current) { applied.current = mine; setPending(n); } };
  }, []);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((text: string) => {
    setToast(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Реестр и аналитика очередь не читают: число у вкладки берём одним запросом,
  // чтобы оно не пропадало при входе по ссылке ?tab=registry. Не прочиталось — числа нет.
  useEffect(() => {
    if (initialTab !== 'registry' && initialTab !== 'analytics') return;
    const report = askPending();
    void api<MaterialList>('materials?view=queue').then((res) => { if (res.ok) report(res.data.pending); });
  }, [initialTab, askPending]);

  const go = useCallback((next: StudioTab) => {
    openTab.current = next;
    setTab(next);
    setOpened((all) => (all.has(next) ? all : new Set(all).add(next)));
    if (next === 'queue') setQueueVersion((v) => v + 1);
    if (next === 'analytics') setAnalyticsVersion((v) => v + 1);
    window.history.replaceState(null, '', `?tab=${next}`);
  }, []);

  // Пункт меню «Публикации» ведёт на ?tab=analytics этой же страницы: состояние
  // не сбрасывается, поэтому вкладку переключает смена адреса.
  const asksTab = useSearchParams().get('tab');
  const seenTab = useRef(asksTab);
  useEffect(() => {
    if (asksTab === seenTab.current) return;
    seenTab.current = asksTab;
    const next = TABS.find((t) => t.id === (asksTab ?? 'queue'));
    if (next && next.id !== openTab.current) go(next.id);
  }, [asksTab, go]);
  const onDirty = useCallback((v: boolean) => { dirty.current = v; }, []);

  /** Другой материал (или пустая форма) на место открытого; несохранённое — только с согласия. */
  const open = (material: PrMaterial | null) => {
    const same = material !== null && material.id === form.material?.id && material.updatedAt === form.material.updatedAt;
    if (!same) {
      if (dirty.current && !window.confirm('В форме есть несохранённый текст. Он пропадёт. Продолжить?')) return;
      setForm({ key: ++formKey.current, material });
    }
    go('draft');
  };

  /** Материал ушёл в очередь. Человек за это время открыл другое — его не уводим. */
  const queued = (key: number) => {
    setQueueVersion((v) => v + 1);
    if (key !== formKey.current) return;
    setForm({ key: ++formKey.current, material: null });
    if (openTab.current === 'draft') go('queue');
  };

  return (
    <div className="ds-page">
      {/* Колонка minmax(0,1fr): широкая таблица прокручивается в своей карточке и не растягивает страницу. */}
      <div className="mx-auto grid w-full max-w-[1440px] grid-cols-[minmax(0,1fr)] px-4 pb-16 sm:px-6">
        <header className="pt-2">
          <h1 className="ds-h1">PR-студия</h1>
          <p className="mt-2 max-w-3xl text-[var(--text-secondary)]">
            Публикации для внешних площадок: факты из базы, проверка правил кодом, одобрение, реестр и аналитика переходов.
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
                {t.id === 'draft' && form.material ? 'Правка материала' : t.label}
                {t.id === 'queue' && pending !== null && (
                  <span className="tabular-nums" aria-label={`ждут одобрения: ${pending}`}>[{pending}]</span>
                )}
              </a>
            );
          })}
        </nav>

        <div className="mt-8">
          {opened.has('queue') && (
            <div hidden={tab !== 'queue'}>
              <Queue version={queueVersion} askPending={askPending} onEdit={open} say={say} />
            </div>
          )}
          {opened.has('draft') && (
            <div hidden={tab !== 'draft'}>
              <Draft
                key={form.key}
                editing={form.material}
                onSaved={(m) => setForm((f) => (f.key === form.key ? { ...f, material: m } : f))}
                onQueued={() => queued(form.key)}
                onOpen={open}
                onDirty={onDirty}
                askPending={askPending}
                say={say}
              />
            </div>
          )}
          {opened.has('registry') && <div hidden={tab !== 'registry'}><Registry say={say} /></div>}
          {opened.has('analytics') && <div hidden={tab !== 'analytics'}><Analytics version={analyticsVersion} /></div>}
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
