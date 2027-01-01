'use client';

import { useEffect, useState } from 'react';
import type { TaskRow } from '@/lib/seo-geo/types';
import { engineLabel, OWNER_LABEL, REASON_LABEL, TASK_OWNERS } from '@/lib/seo-geo/words';
import { dayRu, num, shortUrl } from './_words';

const target = (t: TaskRow) => (t.target_url ? shortUrl(t.target_url) : `«${t.target_query}»`);

const fact = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : 'не передано');

/** Числа, по которым задача заведена. */
function why(t: TaskRow): string | null {
  const d = t.details;
  if (t.reason === 'low_ctr' && typeof d.missed_clicks === 'number') {
    return `Недобор кликов: ${fact(d.missed_clicks)}; показы ${fact(d.impressions)}, клики ${fact(d.clicks)}, позиция ${fact(d.position)}`;
  }
  if (t.reason === 'ai_miss' && Array.isArray(d.questions)) {
    return `Спрашивали: ${d.questions.map((q) => `«${String(q)}»`).join(', ')}${d.brand_name === true ? '. Имя «Ведар» названо, сайта нет' : ''}`;
  }
  return null;
}

interface CommentRow { id: number; author: string; body: string; created_at: string; github_login?: string | null }

function Comments({ taskId }: { taskId: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CommentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [author, setAuthor] = useState<(typeof TASK_OWNERS)[number]>('syschik');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch(`/api/admin/seo-geo/tasks/${taskId}/comments`);
    const body = (await res.json().catch(() => null)) as { error?: string; data?: { comments: CommentRow[] } } | null;
    if (!res.ok) {
      setError(body?.error ?? 'Комментарии не прочитались');
      return;
    }
    setRows(body?.data?.comments ?? []);
    setError(null);
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/seo-geo/tasks/${taskId}/comments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author, body: text }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(body?.error ?? 'Комментарий не сохранён');
        return;
      }
      setText('');
      await load();
    } catch {
      setError('Нет связи: комментарий не сохранён');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <button type="button" className="ds-btn ds-btn-secondary" onClick={() => { setOpen((v) => !v); if (!rows) void load(); }}>
        Комментарии{rows ? ` (${rows.length})` : ''}
      </button>
      {open && (
        <div className="space-y-3">
          {rows?.length === 0 && <p className="text-sm text-[var(--text-muted)]">Комментариев нет.</p>}
          <ul className="space-y-2">
            {rows?.map((c) => (
              <li key={c.id} className="text-sm">
                <span className="font-semibold">{OWNER_LABEL[c.author as keyof typeof OWNER_LABEL] ?? c.author}</span>
                {c.github_login && <span className="text-[var(--text-muted)]"> · GitHub {c.github_login}</span>}
                <span className="text-[var(--text-muted)]"> {dayRu(c.created_at.slice(0, 10))}</span>
                <p className="whitespace-pre-wrap">{c.body}</p>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">Автор комментария
              <select className="ds-input mt-1 block text-base" value={author} disabled={busy} onChange={(e) => setAuthor(e.target.value as typeof author)}>
                {TASK_OWNERS.map((o) => <option key={o} value={o}>{OWNER_LABEL[o]}</option>)}
              </select>
            </label>
            <label className="text-xs grow">Текст
              <textarea className="ds-input mt-1 block w-full text-base" rows={2} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
            </label>
            <button type="button" className="ds-btn ds-btn-secondary" disabled={busy || !text.trim()} onClick={() => void send()}>Добавить комментарий</button>
          </div>
          {error && <p role="alert" className="text-sm">{error}</p>}
        </div>
      )}
    </div>
  );
}

function Task({ t, onChanged }: { t: TaskRow; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [by, setBy] = useState('');

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/seo-geo/tasks/${t.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) {
        const r = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(r?.error ?? 'Задача не изменена');
      } else await onChanged();
    } catch {
      setError('Нет связи: задача не изменена');
    } finally {
      setBusy(false);
    }
  }

  const reason = why(t);
  const issueHref = t.github_issue_number ? `https://github.com/tourhabk-ui/pos/issues/${t.github_issue_number}` : null;
  return (
    <li id={`task-${t.id}`} className="ds-card scroll-mt-4 space-y-3 p-4">
      <div>
        <p className="font-semibold break-words">
          {t.target_url ? <a href={t.target_url} className="text-[var(--ocean)] underline">{target(t)}</a> : target(t)}
        </p>
        <p className="text-sm">{REASON_LABEL[t.reason]}</p>
        {t.status === 'queued_for_claude' && (
          <p className="text-sm">Ждёт запуска Клода{t.github_dispatch_error ? `. ${t.github_dispatch_error}` : ''}</p>
        )}
        {t.owner === 'duet' && !t.github_issue_number && t.status === 'open' && (
          <p className="text-sm">Ждёт отправки в GitHub для Duet{t.github_dispatch_error ? `. ${t.github_dispatch_error}` : ''}</p>
        )}
        {issueHref && <p className="text-sm"><a href={issueHref} className="text-[var(--ocean)] underline">Задача на GitHub №{t.github_issue_number}</a></p>}
        {reason && <p className="text-sm text-[var(--text-secondary)]">{reason}</p>}
        {t.notes && <p className="text-sm whitespace-pre-wrap">{t.notes}</p>}
        <p className="text-xs text-[var(--text-muted)]">
          {t.engine && `${engineLabel(t.engine)} · `}Заведена {dayRu(t.created_on)}
          {t.check_after && ` · ${t.overdue ? 'пора проверить, срок был' : 'проверить после'} ${dayRu(t.check_after)}`}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">Исполнитель
          <select className="ds-input mt-1 block text-base" value={t.owner} disabled={busy} onChange={(e) => void patch({ owner: e.target.value })}>
            {TASK_OWNERS.map((o) => <option key={o} value={o}>{OWNER_LABEL[o]}</option>)}
          </select>
        </label>
        {t.reason === 'not_crawled' ? (
          <button type="button" className="ds-btn ds-btn-secondary" disabled={busy} onClick={() => void patch({ status: 'done' })}>Проверить обход и закрыть</button>
        ) : t.closers.length > 0 ? (
          <>
            <label className="text-xs">Замер после правки
              <select className="ds-input mt-1 block text-base" value={by} disabled={busy} onChange={(e) => setBy(e.target.value)}>
                <option value="">Выберите</option>
                {t.closers.map((m) => <option key={m.id} value={m.id}>{engineLabel(m.engine)}, {dayRu(m.measured_on)}, №{m.id}</option>)}
              </select>
            </label>
            <button type="button" className="ds-btn ds-btn-secondary" disabled={busy || !by}
              onClick={() => void patch({ status: 'done', closed_by_measurement_id: Number(by) })}>Готово</button>
          </>
        ) : <p className="text-sm text-[var(--text-muted)]">Закрыть можно будет после нового замера.</p>}
        <button type="button" className="ds-btn ds-btn-secondary" disabled={busy} onClick={() => void patch({ status: 'unchecked' })}>Снять без проверки</button>
      </div>
      {error && <p role="alert" className="text-sm">{error}</p>}
      <Comments taskId={t.id} />
    </li>
  );
}

export default function TaskQueue({ tasks, total, onChanged }: {
  tasks: TaskRow[]; total: number; onChanged: () => Promise<void>;
}) {
  useEffect(() => {
    const id = window.location.hash.replace('#', '');
    if (id.startsWith('task-')) document.getElementById(id)?.scrollIntoView();
  }, [tasks]);
  if (tasks.length === 0) {
    return <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">Открытых задач нет. Они появляются сами, когда рутина записывает замер.</p>;
  }
  return (
    <>
      <p className="ds-card border-[var(--accent)] p-4">
        <span className="font-semibold">Следующее действие:</span> {target(tasks[0])}. {REASON_LABEL[tasks[0].reason]}.
      </p>
      {total > tasks.length && <p className="text-sm">Показано {num(tasks.length)} из {num(total)}.</p>}
      <ul className="space-y-3">{tasks.map((t) => <Task key={t.id} t={t} onChanged={onChanged} />)}</ul>
    </>
  );
}
